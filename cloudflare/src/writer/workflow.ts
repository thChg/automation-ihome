import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { requestAiChatJson, type AiTokenUsage } from '../lib/ai-client'
import { json, nowIso } from '../lib/db'
import {
  discoverVerifiedProductLinks,
  type DiscoveredProductLinks,
} from '../products/wc-client'
import { detectOfficialBrandLinkFromSerper } from '../products/workflow-prompts'
import { ensureRankMathTocBlock } from '../products/workflow'
import { stripEditorialPlaceholders } from '../products/workflow-sanitize'
import {
  getSeoSiteById,
  getSiteWooCommerceCredentials,
  getSiteWordPressCredentials,
} from '../seo/sites'
import {
  fetchWordPressMediaCandidates,
  type ArticleInlineImageItem,
} from '../seo/wp-media'
import {
  buildEvergreenSlug,
  listWordPressCategories,
  renderGeneratedArticleHtml,
  type GeneratedArticle,
} from '../seo/wp-publisher'
import { compileArticleWritingPrompt } from '../skills/compiler'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import type { CloudflareEnv } from '../lib/types'
import { classifyArticleIntent, getArticleIntentMeta, selectStructuralBlueprint } from './intent'
import { publishDraft } from './publish'
import { getDraftById } from './service'
import {
  buildBlogRepairUserContent,
  buildWriterUserContent,
  fetchBlogSerperGrounding,
  fetchWooProductGrounding,
  mergeInternalLinks,
  resolveAutoBlogCategoryIds,
  upgradeBrandExternalLinksFromSerper,
  type RecentArticleContextItem,
} from './workflow-prompts'
import {
  auditGeneratedBlogSeo,
  ensureBlogExternalLink,
  injectInlineImagesIntoHtml,
  selectMediaForArticle,
  validateAndNormalizeArticle,
} from './workflow-sanitize'
import type { BlogSeoAuditIssue, BlogSeoAuditResult } from './workflow-sanitize'

export {
  auditGeneratedBlogSeo,
  fetchBlogSerperGrounding,
  injectInlineImagesIntoHtml,
}
export type { BlogSeoAuditIssue, BlogSeoAuditResult }

export interface SeoDraftWorkflowParams {
  draftIds: number[]
}

const AI_RETRY_OPTIONS = {
  retries: {
    limit: 2,
    delay: '5 seconds' as const,
    backoff: 'exponential' as const,
  },
}

function mergeTokenUsage(a: AiTokenUsage, b: AiTokenUsage): AiTokenUsage {
  return {
    promptTokens: (a.promptTokens || 0) + (b.promptTokens || 0),
    completionTokens: (a.completionTokens || 0) + (b.completionTokens || 0),
    totalTokens: (a.totalTokens || 0) + (b.totalTokens || 0),
  }
}

function normalizeDraftIds(rawIds: unknown): number[] {
  if (!Array.isArray(rawIds)) return []
  const seen = new Set<number>()
  const result: number[] = []
  for (const item of rawIds) {
    const id = Number(item)
    if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

export class SeoDraftWorkflow extends WorkflowEntrypoint<CloudflareEnv, SeoDraftWorkflowParams> {
  async run(event: WorkflowEvent<SeoDraftWorkflowParams>, step: WorkflowStep): Promise<void> {
    const draftIds = normalizeDraftIds(event.payload?.draftIds)

    for (const draftId of draftIds) {
      const marked = await step.do(`mark-generating-${draftId}`, async () => {
        const res = await this.env.DB.prepare(
          `UPDATE seo_article_drafts
           SET status = 'GENERATING', error_message = NULL, updated_at = ?
           WHERE id = ? AND status IN ('QUEUED', 'GENERATING')`,
        )
          .bind(nowIso(), draftId)
          .run()
        return Number(res.meta?.changes || 0) === 1
      })

      if (!marked) {
        continue
      }

      try {
        await step.do(`generate-article-${draftId}`, AI_RETRY_OPTIONS, async () => {
          const draft = await getDraftById(this.env.DB, draftId)
          if (!draft || (draft.status !== 'QUEUED' && draft.status !== 'GENERATING')) {
            return
          }

          const site = await getSeoSiteById(this.env.DB, draft.siteId)
          if (!site || site.status !== 'ACTIVE') {
            throw new Error('Website SEO không tồn tại hoặc đã lưu trữ.')
          }

          const bundle = await resolveSkillBundle(this.env.DB, {
            taskType: 'SEO_ARTICLE_WRITING',
            siteId: site.id,
            override: draft.skillOverride,
          })
          assertWithinHardSkillLimit(bundle)

          const ownOrigin =
            site.wpSiteUrl?.trim() ||
            (site.brandProfile.domain?.trim() ? `https://${site.brandProfile.domain.trim()}` : '')

          const intent = classifyArticleIntent(draft.keyword, draft.brief)
          const intentMeta = getArticleIntentMeta(intent)
          const blueprint = selectStructuralBlueprint(draft.id, intent)

          let recentArticles: RecentArticleContextItem[] = []
          try {
            const recentRows = await this.env.DB.prepare(
              `SELECT article_json
               FROM seo_article_drafts
               WHERE site_id = ? AND id != ? AND article_json IS NOT NULL
               ORDER BY id DESC
               LIMIT 6`,
            )
              .bind(site.id, draft.id)
              .all<{ article_json: string | null }>()
            recentArticles = recentRows.results
              .map((row): RecentArticleContextItem | null => {
                if (!row.article_json) return null
                try {
                  const parsed = JSON.parse(row.article_json) as GeneratedArticle
                  const seoTitle = String(parsed?.seoTitle ?? '').trim()
                  if (!seoTitle) return null
                  const h2s = Array.isArray(parsed?.sections)
                    ? parsed.sections
                      .filter((s) => s && s.level !== 3 && typeof s.heading === 'string')
                      .map((s) => s.heading.trim())
                      .filter(Boolean)
                    : []
                  return {
                    seoTitle,
                    ...(h2s.length > 0 ? { lastH2: h2s[h2s.length - 1] } : {}),
                  }
                } catch {
                  return null
                }
              })
              .filter((item): item is RecentArticleContextItem => item !== null)
          } catch {
            recentArticles = []
          }
          const recentTitles = recentArticles.map((item) => item.seoTitle)

          const [wpCredentials, wcCredentials] = await Promise.all([
            getSiteWordPressCredentials(this.env, site.id),
            getSiteWooCommerceCredentials(this.env, site.id),
          ])

          const discovered: DiscoveredProductLinks = ownOrigin
            ? await discoverVerifiedProductLinks({
              siteOrigin: ownOrigin,
              wpCredentials,
              wcCredentials,
              productName: draft.keyword,
              includeCategorySiblings: intentMeta.includeSiblingAlternatives,
            })
            : { internalLinks: [], externalLinks: [] }

          const [grounding, productGrounding] = await Promise.all([
            fetchBlogSerperGrounding(this.env, draft.keyword),
            fetchWooProductGrounding(wcCredentials, draft.keyword),
          ])
          if (discovered.externalLinks.length === 0 && grounding.snippets.length > 0) {
            const inferredBrandLink = detectOfficialBrandLinkFromSerper({
              ownOrigin,
              productName: draft.keyword,
              specs: productGrounding?.attributes ?? [],
              serperSnippets: grounding.snippets,
              competitorDomains: [],
            })
            if (inferredBrandLink) {
              discovered.externalLinks.push(inferredBrandLink)
            }
          } else if (discovered.externalLinks.length > 0 && grounding.snippets.length > 0) {
            discovered.externalLinks = upgradeBrandExternalLinksFromSerper(
              discovered.externalLinks,
              grounding.snippets,
              draft.keyword,
            )
          }
          const mergedInternalLinks = mergeInternalLinks(draft.internalLinks, discovered.internalLinks)

          const effectiveLanguage = draft.language || site.brandProfile.language || 'vi'
          const compiled = compileArticleWritingPrompt(
            { ...site.brandProfile, language: effectiveLanguage },
            bundle,
          )
          const userContent = buildWriterUserContent(draft, site.brandProfile.language || 'vi', {
            mergedInternalLinks,
            discoveredExternalLinks: discovered.externalLinks,
            grounding,
            productGrounding,
            intent,
            blueprint,
            recentArticles,
          })

          const { data: rawArticle, tokenUsage: initialTokenUsage } = await requestAiChatJson<GeneratedArticle>(this.env, {
            systemPrompt: compiled.systemPrompt,
            userContent,
            defaultModel: 'gpt-6-luna',
            temperature: 0.7,
            timeoutMs: 120_000,
            errorPrefix: 'AI provider request',
          })

          const brandName = site.brandProfile.brandName.trim() || site.name
          const renderWithInfrastructure = (candidate: GeneratedArticle): string => {
            const baseHtml = stripEditorialPlaceholders(
              renderGeneratedArticleHtml(candidate, {
                internalLinks: mergedInternalLinks,
                brandName,
              }),
            )
            const withExternal = ensureBlogExternalLink(baseHtml, ownOrigin, discovered.externalLinks)
            return ensureRankMathTocBlock(withExternal)
          }

          let article = validateAndNormalizeArticle(rawArticle, draft.keyword)
          let renderedHtml = renderWithInfrastructure(article)
          let tokenUsage = initialTokenUsage

          const initialAudit = auditGeneratedBlogSeo(article, renderedHtml, {
            ownOrigin,
            articleLength: draft.articleLength,
            availableInternalLinks: mergedInternalLinks.length,
            availableExternalLinks: discovered.externalLinks.length,
            intent,
            recentTitles,
          })
          if (!initialAudit.passed && initialAudit.issues.length > 0) {
            try {
              const { data: repairedRaw, tokenUsage: repairTokenUsage } = await requestAiChatJson<GeneratedArticle>(this.env, {
                systemPrompt: compiled.systemPrompt,
                userContent: buildBlogRepairUserContent(
                  article,
                  initialAudit.issues,
                  mergedInternalLinks,
                  discovered.externalLinks,
                ),
                defaultModel: 'gpt-6-luna',
                temperature: 0.4,
                timeoutMs: 120_000,
                errorPrefix: 'AI blog auto-repair',
              })
              article = validateAndNormalizeArticle(repairedRaw, draft.keyword)
              renderedHtml = renderWithInfrastructure(article)
              tokenUsage = mergeTokenUsage(initialTokenUsage, repairTokenUsage)

              const finalAudit = auditGeneratedBlogSeo(article, renderedHtml, {
                ownOrigin,
                articleLength: draft.articleLength,
                availableInternalLinks: mergedInternalLinks.length,
                availableExternalLinks: discovered.externalLinks.length,
                intent,
                recentTitles,
              })
              if (!finalAudit.passed) {
                article = {
                  ...article,
                  warnings: [
                    ...(bundle.warnings ?? []),
                    ...finalAudit.issues.map((issue) => `Kiểm tra SEO: ${issue.message}`),
                  ],
                }
              } else if (bundle.warnings.length > 0) {
                article = { ...article, warnings: [...bundle.warnings] }
              }
            } catch {
              article = {
                ...article,
                warnings: [
                  ...(bundle.warnings ?? []),
                  ...initialAudit.issues.map((issue) => `Kiểm tra SEO: ${issue.message}`),
                ],
              }
            }
          } else if (bundle.warnings.length > 0) {
            article = { ...article, warnings: [...bundle.warnings] }
          }

          let featuredMediaId: number | null = null
          let featuredMediaUrl: string | null = null
          let inlineImages: ArticleInlineImageItem[] = []

          if (wpCredentials) {
            try {
              const mediaCandidates = await fetchWordPressMediaCandidates(wpCredentials, draft.keyword, {
                limit: 40,
                timeoutMs: 12_000,
              })
              if (mediaCandidates.length > 0) {
                const selectedMedia = await selectMediaForArticle(this.env, {
                  article,
                  language: effectiveLanguage,
                  candidates: mediaCandidates,
                  wordCount: initialAudit.wordCount,
                })
                featuredMediaId = selectedMedia.featuredMediaId
                featuredMediaUrl = selectedMedia.featuredMediaUrl
                inlineImages = selectedMedia.inlineImages
                if (selectedMedia.tokenUsage) {
                  tokenUsage = mergeTokenUsage(tokenUsage, selectedMedia.tokenUsage)
                }
                if (inlineImages.length > 0) {
                  renderedHtml = injectInlineImagesIntoHtml(renderedHtml, inlineImages)
                }
              }
            } catch (mediaError) {
              console.warn(
                `WordPress media selection skipped for draft ${draftId}:`,
                mediaError instanceof Error ? mediaError.message : String(mediaError),
              )
            }
          }

          let resolvedCategoryIds = draft.categoryIds
          if (resolvedCategoryIds.length === 0 && wpCredentials) {
            try {
              const wpCategories = await listWordPressCategories(wpCredentials)
              resolvedCategoryIds = resolveAutoBlogCategoryIds(
                wpCategories,
                draft.keyword,
                article.h1,
              )
            } catch (catError) {
              console.warn(
                `WordPress category auto-resolution skipped for draft ${draftId}:`,
                catError instanceof Error ? catError.message : String(catError),
              )
            }
          }

          const slug = buildEvergreenSlug(
            article.seoTitle || article.h1 || draft.keyword,
            site.brandProfile.slugPrefix || 'bai-viet',
          )
          const appliedSkills = toAppliedSkillSnapshots(bundle)

          await this.env.DB.prepare(
            `UPDATE seo_article_drafts
             SET article_json = ?,
                 slug = ?,
                 rendered_html = ?,
                 category_ids_json = ?,
                 featured_media_id = ?,
                 featured_media_url = ?,
                 media_json = ?,
                 applied_skills_json = ?,
                 token_usage_json = ?,
                 status = 'READY',
                 error_message = NULL,
                 updated_at = ?
             WHERE id = ? AND status IN ('QUEUED', 'GENERATING')`,
          )
            .bind(
              json(article),
              slug,
              renderedHtml,
              json(resolvedCategoryIds),
              featuredMediaId,
              featuredMediaUrl,
              json(inlineImages),
              json(appliedSkills),
              json(tokenUsage),
              nowIso(),
              draftId,
            )
            .run()

          const hasSeoWarnings = Array.isArray(article.warnings) && article.warnings.some((w) => w.startsWith('Kiểm tra SEO:'))
          const canAutoSchedule =
            draft.autoPublishScheduled &&
            Boolean(draft.scheduledAt) &&
            site.wpStatus === 'CONNECTED' &&
            !hasSeoWarnings

          if (canAutoSchedule && draft.scheduledAt) {
            const targetMs = new Date(draft.scheduledAt).getTime()
            if (Number.isFinite(targetMs) && targetMs > Date.now() + 30_000) {
              return { shouldAutoSchedule: true, scheduledAt: draft.scheduledAt }
            }
          }
          return { shouldAutoSchedule: false, scheduledAt: null as string | null }
        })

        // Trigger WordPress FUTURE schedule in its own replay-safe Workflow step
        await step.do(`auto-schedule-${draftId}`, async () => {
          const current = await getDraftById(this.env.DB, draftId)
          if (
            !current ||
            current.status !== 'READY' ||
            !current.autoPublishScheduled ||
            !current.scheduledAt
          ) {
            return
          }
          const hasSeoWarnings =
            Array.isArray(current.articleJson?.warnings) &&
            current.articleJson.warnings.some((w) => w.startsWith('Kiểm tra SEO:'))
          if (hasSeoWarnings) {
            return
          }
          const targetMs = new Date(current.scheduledAt).getTime()
          if (!Number.isFinite(targetMs) || targetMs <= Date.now() + 30_000) {
            return
          }
          try {
            await publishDraft(this.env, draftId, {
              publicationMode: 'FUTURE',
              scheduledAt: current.scheduledAt,
            })
          } catch (scheduleError) {
            const warnMsg =
              scheduleError instanceof Error
                ? scheduleError.message
                : 'Không thể tự động hẹn giờ đăng lên WordPress.'
            const nextArticle = current.articleJson
              ? {
                ...current.articleJson,
                warnings: [
                  ...(current.articleJson.warnings ?? []),
                  `Tự động hẹn giờ thất bại: ${warnMsg}`,
                ],
              }
              : null
            if (nextArticle) {
              await this.env.DB.prepare(
                `UPDATE seo_article_drafts SET article_json = ?, updated_at = ? WHERE id = ? AND status = 'READY'`,
              )
                .bind(json(nextArticle), nowIso(), draftId)
                .run()
            }
          }
        })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Sinh bài viết SEO thất bại.'
        await step.do(`mark-failed-${draftId}`, async () => {
          await this.env.DB.prepare(
            `UPDATE seo_article_drafts
             SET status = 'FAILED', error_message = ?, updated_at = ?
             WHERE id = ? AND status IN ('QUEUED', 'GENERATING')`,
          )
            .bind(message, nowIso(), draftId)
            .run()
        })
      }
    }
  }
}
