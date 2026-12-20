import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { requestAiChatJson, type AiTokenUsage } from '../lib/ai-client'
import { json, nowIso } from '../lib/db'
import {
  getSeoSiteById,
  getSiteWooCommerceCredentials,
  getSiteWordPressCredentials,
} from '../seo/sites'
import { compileWooProductPrompt } from '../skills/compiler'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import type { CloudflareEnv } from '../lib/types'
import { getProductDraftById } from './service'
import type { GeneratedWooProduct, WcProductWorkflowParams } from './types'
import { discoverVerifiedProductLinks } from './wc-client'
import {
  auditGeneratedProductSeo,
  countPlainTextWords,
  resolveProductMinWordCount,
} from './workflow-audit'
import type { ProductSeoAuditIssue, ProductSeoAuditResult } from './workflow-audit'
import {
  buildProductUserContent,
  buildRepairUserContent,
  detectOfficialBrandLinkFromSerper,
  fetchSerperSpecGrounding,
  shouldRunSerperSpecGrounding,
} from './workflow-prompts'
import {
  ensureRankMathTocBlock,
  extractCompetitorDomains,
  stripEditorialPlaceholders,
  validateAndNormalizeProductOutput,
} from './workflow-sanitize'

export {
  auditGeneratedProductSeo,
  countPlainTextWords,
  detectOfficialBrandLinkFromSerper,
  ensureRankMathTocBlock,
  resolveProductMinWordCount,
  shouldRunSerperSpecGrounding,
  stripEditorialPlaceholders,
}
export type { ProductSeoAuditIssue, ProductSeoAuditResult }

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

export class WcProductWorkflow extends WorkflowEntrypoint<CloudflareEnv, WcProductWorkflowParams> {
  async run(event: WorkflowEvent<WcProductWorkflowParams>, step: WorkflowStep): Promise<void> {
    const draftId = Number(event.payload?.draftId)
    if (!Number.isSafeInteger(draftId) || draftId <= 0) {
      return
    }

    const marked = await step.do(`mark-product-generating-${draftId}`, async () => {
      const res = await this.env.DB.prepare(
        `UPDATE wc_product_drafts
         SET status = 'GENERATING', error_message = NULL, updated_at = ?
         WHERE id = ? AND status IN ('QUEUED', 'GENERATING')`,
      )
        .bind(nowIso(), draftId)
        .run()
      return Number(res.meta?.changes || 0) === 1
    })

    if (!marked) {
      return
    }

    try {
      await step.do(`generate-product-copy-${draftId}`, AI_RETRY_OPTIONS, async () => {
        const draft = await getProductDraftById(this.env.DB, draftId)
        if (!draft || (draft.status !== 'QUEUED' && draft.status !== 'GENERATING')) {
          return
        }

        const site = await getSeoSiteById(this.env.DB, draft.siteId)
        if (!site || site.status !== 'ACTIVE') {
          throw new Error('Website SEO không tồn tại hoặc đã lưu trữ.')
        }

        const bundle = await resolveSkillBundle(this.env.DB, {
          taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
          siteId: site.id,
          override: draft.skillOverride,
        })
        assertWithinHardSkillLimit(bundle)

        const [wpCredentials, wcCredentials] = await Promise.all([
          getSiteWordPressCredentials(this.env, site.id),
          getSiteWooCommerceCredentials(this.env, site.id),
        ])

        const ownOrigin =
          site.wpSiteUrl?.trim() ||
          (site.brandProfile.domain?.trim() ? `https://${site.brandProfile.domain.trim()}` : '')
        const competitorDomains = extractCompetitorDomains(draft)
        const effectiveSpecs = draft.specs.length > 0 ? draft.specs : draft.sourceSpecs

        const discovered = await discoverVerifiedProductLinks({
          siteOrigin: ownOrigin,
          wpCredentials,
          wcCredentials,
          productName: draft.name,
          specs: effectiveSpecs,
          categoryIds: draft.categoryIds,
          sourceUrl: draft.sourceUrl,
          competitorDomains,
        })

        const needsSerperGrounding = shouldRunSerperSpecGrounding(
          draft.name,
          effectiveSpecs,
          draft.sourceContent,
        )
        const serperSnippets = needsSerperGrounding
          ? await fetchSerperSpecGrounding(this.env, draft.name, competitorDomains)
          : []

        if (discovered.externalLinks.length === 0 && serperSnippets.length > 0) {
          const inferredBrandLink = detectOfficialBrandLinkFromSerper({
            ownOrigin,
            productName: draft.name,
            specs: effectiveSpecs,
            serperSnippets,
            competitorDomains,
          })
          if (inferredBrandLink) {
            discovered.externalLinks.push(inferredBrandLink)
          }
        }

        const compiled = compileWooProductPrompt(site.brandProfile, bundle)
        const userContent = buildProductUserContent(draft, discovered, serperSnippets)

        const { data: rawProduct, tokenUsage: initialTokenUsage } = await requestAiChatJson<GeneratedWooProduct>(
          this.env,
          {
            systemPrompt: compiled.systemPrompt,
            userContent,
            defaultModel: 'gpt-6-luna',
            temperature: 0.7,
            timeoutMs: 120_000,
            errorPrefix: 'AI product generation',
          },
        )

        let { normalized, resolvedProductName, updatedImages } = validateAndNormalizeProductOutput(
          rawProduct,
          draft,
          bundle.warnings,
          {
            ownOrigin,
            brandName: site.brandProfile.brandName?.trim() || site.name,
            discovered,
            competitorDomains,
          },
        )
        let tokenUsage = initialTokenUsage

        const minWordCount = resolveProductMinWordCount(normalized.specs, draft.sourceContent)
        const initialAudit = auditGeneratedProductSeo(normalized, {
          ownOrigin,
          discovered,
          minWordCount,
        })
        if (!initialAudit.passed && initialAudit.issues.length > 0) {
          try {
            const { data: repairedRaw, tokenUsage: repairTokenUsage } = await requestAiChatJson<GeneratedWooProduct>(
              this.env,
              {
                systemPrompt: compiled.systemPrompt,
                userContent: buildRepairUserContent(normalized, initialAudit.issues, discovered),
                defaultModel: 'gpt-6-luna',
                temperature: 0.4,
                timeoutMs: 120_000,
                errorPrefix: 'AI product auto-repair',
              },
            )
            const repaired = validateAndNormalizeProductOutput(
              repairedRaw,
              draft,
              bundle.warnings,
              {
                ownOrigin,
                brandName: site.brandProfile.brandName?.trim() || site.name,
                discovered,
                competitorDomains,
              },
            )
            normalized = repaired.normalized
            resolvedProductName = repaired.resolvedProductName
            updatedImages = repaired.updatedImages
            tokenUsage = mergeTokenUsage(initialTokenUsage, repairTokenUsage)

            const finalAudit = auditGeneratedProductSeo(normalized, {
              ownOrigin,
              discovered,
            })
            if (!finalAudit.passed) {
              normalized.warnings = [
                ...(normalized.warnings ?? []),
                ...finalAudit.issues.map((item) => `Kiểm tra SEO: ${item.message}`),
              ]
            }
          } catch {
            normalized.warnings = [
              ...(normalized.warnings ?? []),
              ...initialAudit.issues.map((item) => `Kiểm tra SEO: ${item.message}`),
            ]
          }
        }

        const appliedSkills = toAppliedSkillSnapshots(bundle)

        await this.env.DB.prepare(
          `UPDATE wc_product_drafts
           SET product_name = ?,
               source_images_json = ?,
               generated_json = ?,
               short_description_html = ?,
               description_html = ?,
               specs_json = ?,
               slug = ?,
               focus_keyword = ?,
               seo_title = ?,
               meta_description = ?,
               seo_keywords_json = ?,
               applied_skills_json = ?,
               token_usage_json = ?,
               status = 'READY',
               error_message = NULL,
               updated_at = ?
           WHERE id = ? AND status IN ('QUEUED', 'GENERATING')`,
        )
          .bind(
            resolvedProductName,
            json(updatedImages),
            json(normalized),
            normalized.shortDescriptionHtml,
            normalized.descriptionHtml,
            json(normalized.specs),
            normalized.slug,
            normalized.focusKeyword,
            normalized.seoTitle,
            normalized.metaDescription,
            json(normalized.seoKeywords),
            json(appliedSkills),
            json(tokenUsage),
            nowIso(),
            draftId,
          )
          .run()
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Sinh nội dung sản phẩm WooCommerce thất bại.'
      await step.do(`mark-product-failed-${draftId}`, async () => {
        await this.env.DB.prepare(
          `UPDATE wc_product_drafts
           SET status = 'FAILED', error_message = ?, updated_at = ?
           WHERE id = ? AND status IN ('QUEUED', 'GENERATING')`,
        )
          .bind(message, nowIso(), draftId)
          .run()
      })
    }
  }
}
