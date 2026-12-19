import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { requestAiChatJson, type AiTokenUsage } from '../lib/ai-client'
import { json, nowIso } from '../lib/db'
import {
  discoverVerifiedProductLinks,
  type DiscoveredProductLinks,
} from '../products/wc-client'
import { ensureRankMathTocBlock } from '../products/workflow'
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
import { getDraftById } from './service'
import {
  buildBlogRepairUserContent,
  buildWriterUserContent,
  fetchBlogSerperGrounding,
  mergeInternalLinks,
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
            })
            : { internalLinks: [], externalLinks: [] }

          const grounding = await fetchBlogSerperGrounding(this.env, draft.keyword)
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
            const baseHtml = renderGeneratedArticleHtml(candidate, {
              internalLinks: mergedInternalLinks,
              brandName,
            })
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
            } catch {
              // Keep initial normalized article & rendered HTML if repair fails
            }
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

          const slug = buildEvergreenSlug(
            article.h1 || article.seoTitle || draft.keyword,
            site.brandProfile.slugPrefix || 'bai-viet',
          )
          const appliedSkills = toAppliedSkillSnapshots(bundle)

          await this.env.DB.prepare(
            `UPDATE seo_article_drafts
             SET article_json = ?,
                 slug = ?,
                 rendered_html = ?,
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
              featuredMediaId,
              featuredMediaUrl,
              json(inlineImages),
              json(appliedSkills),
              json(tokenUsage),
              nowIso(),
              draftId,
            )
            .run()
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
