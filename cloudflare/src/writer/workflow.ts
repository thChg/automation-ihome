import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { requestAiChatJson } from '../ai-client'
import { json, nowIso } from '../db'
import { getSeoSiteById } from '../seo/sites'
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
import type { CloudflareEnv } from '../types'
import { getDraftById, type SeoDraftDetail } from './service'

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

function buildWriterUserContent(draft: SeoDraftDetail, fallbackLanguage: string): string {
  const lines = [
    `Keyword: ${draft.keyword}`,
    `Language: ${draft.language || fallbackLanguage || 'vi'}`,
    `Writing style: ${draft.writingStyle || 'professional'}`,
    `Article length: ${draft.articleLength || '1500-2500 words'}`,
  ]

  if (draft.brief.trim()) {
    lines.push(`Editorial brief / angle:\n${draft.brief.trim()}`)
  }

  if (draft.internalLinks.length > 0) {
    lines.push(
      `Naturally weave in these internal links where relevant: ${draft.internalLinks
        .map((link) => `${link.label} (${link.url})`)
        .join('; ')}`,
    )
  }

  lines.push(
    "Requirements: seoTitle 45-60 chars containing the primary focus keyword without '&'; metaDescription 130-155 chars containing the primary focus keyword without '&'; include focusKeyword equal to the primary keyword.",
  )
  lines.push(
    'Return JSON with seoTitle, h1, focusKeyword, sections, introduction, conclusion, metaDescription, seoKeywords, faq.',
  )

  return lines.join('\n')
}

function validateAndNormalizeArticle(
  article: GeneratedArticle,
  fallbackKeyword: string,
): GeneratedArticle {
  if (
    !article ||
    typeof article !== 'object' ||
    typeof article.seoTitle !== 'string' ||
    !article.seoTitle.trim() ||
    typeof article.h1 !== 'string' ||
    !article.h1.trim() ||
    typeof article.introduction !== 'string' ||
    !article.introduction.trim() ||
    typeof article.conclusion !== 'string' ||
    !article.conclusion.trim() ||
    typeof article.metaDescription !== 'string' ||
    !article.metaDescription.trim()
  ) {
    throw new Error('AI provider response is missing required SEO fields')
  }

  if (!Array.isArray(article.sections) || !Array.isArray(article.seoKeywords)) {
    throw new Error('AI provider response has invalid sections or keywords')
  }

  const seoKeywords = article.seoKeywords
    .map((item) => String(item ?? '').normalize('NFC').trim())
    .filter(Boolean)

  return {
    ...article,
    seoTitle: article.seoTitle.normalize('NFC').trim(),
    h1: article.h1.normalize('NFC').trim(),
    focusKeyword: (typeof article.focusKeyword === 'string' && article.focusKeyword.trim()
      ? article.focusKeyword
      : fallbackKeyword
    )
      .normalize('NFC')
      .trim(),
    metaDescription: article.metaDescription.normalize('NFC').trim(),
    seoKeywords,
    faq: Array.isArray(article.faq) ? article.faq : [],
  }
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

          const effectiveLanguage = draft.language || site.brandProfile.language || 'vi'
          const compiled = compileArticleWritingPrompt(
            { ...site.brandProfile, language: effectiveLanguage },
            bundle,
          )
          const userContent = buildWriterUserContent(draft, site.brandProfile.language || 'vi')

          const { data: rawArticle, tokenUsage } = await requestAiChatJson<GeneratedArticle>(this.env, {
            systemPrompt: compiled.systemPrompt,
            userContent,
            defaultModel: 'gpt-6-luna',
            temperature: 0.7,
            timeoutMs: 120_000,
            errorPrefix: 'AI provider request',
          })

          const article = validateAndNormalizeArticle(rawArticle, draft.keyword)
          const slug = buildEvergreenSlug(
            article.h1 || article.seoTitle || draft.keyword,
            site.brandProfile.slugPrefix || 'bai-viet',
          )
          const renderedHtml = renderGeneratedArticleHtml(article, {
            internalLinks: draft.internalLinks,
            brandName: site.brandProfile.brandName.trim() || site.name,
          })
          const appliedSkills = toAppliedSkillSnapshots(bundle)

          await this.env.DB.prepare(
            `UPDATE seo_article_drafts
             SET article_json = ?,
                 slug = ?,
                 rendered_html = ?,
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
