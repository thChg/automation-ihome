import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { requestAiChatJson } from '../ai-client'
import { json, nowIso } from '../db'
import { getSeoSiteById } from '../seo/sites'
import { buildEvergreenSlug } from '../seo/wp-publisher'
import { compileWooProductPrompt } from '../skills/compiler'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import type { CloudflareEnv } from '../types'
import { getProductDraftById } from './service'
import type {
  GeneratedWooProduct,
  WcProductDraftDetail,
  WcProductWorkflowParams,
} from './types'
import type { WooProductSpec } from './wc-client'

const AI_RETRY_OPTIONS = {
  retries: {
    limit: 2,
    delay: '5 seconds' as const,
    backoff: 'exponential' as const,
  },
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function sanitizeProductHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '<h2>$1</h2>')
    .trim()
}

function buildSpecsTableHtml(specs: WooProductSpec[]): string {
  if (specs.length === 0) return ''
  const rows = specs
    .map(
      (spec) =>
        `<tr><th>${escapeHtml(spec.name)}</th><td>${escapeHtml(spec.value)}</td></tr>`,
    )
    .join('\n')
  return `<h2>Thông số kỹ thuật</h2>\n<table>\n<tbody>\n${rows}\n</tbody>\n</table>`
}

function normalizeSpecsList(
  rawSpecs: unknown,
  fallbackSpecs: WooProductSpec[],
): WooProductSpec[] {
  const result: WooProductSpec[] = []
  if (Array.isArray(rawSpecs)) {
    for (const entry of rawSpecs) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const rec = entry as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.normalize('NFC').trim() : ''
      const value = rec.value !== undefined && rec.value !== null
        ? String(rec.value).normalize('NFC').trim()
        : ''
      if (name && value) {
        result.push({ name, value })
      }
    }
  }
  return result.length > 0 ? result : fallbackSpecs
}

function sanitizeRankMathMetaText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s*&\s*/g, ' và ')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`
}

function buildProductUserContent(draft: WcProductDraftDetail): string {
  const lines: string[] = [
    `Tên sản phẩm: ${draft.name}`,
  ]

  if (draft.sourceUrl.trim()) {
    lines.push(`URL nguồn tham khảo: ${draft.sourceUrl.trim()}`)
  }

  if (draft.sku.trim()) {
    lines.push(`Mã SKU: ${draft.sku.trim()}`)
  }

  if (draft.regularPrice !== null || draft.salePrice !== null) {
    const priceParts: string[] = []
    if (draft.regularPrice !== null) priceParts.push(`Giá gốc (regularPrice): ${formatVnd(draft.regularPrice)}`)
    if (draft.salePrice !== null) priceParts.push(`Giá ưu đãi (salePrice): ${formatVnd(draft.salePrice)}`)
    lines.push(`Giá bán chính thức (tuyệt đối không bịa giá khác): ${priceParts.join(' | ')}`)
  } else {
    lines.push('Giá bán: Chưa cung cấp (không nhắc tới con số giá cụ thể trong bài).')
  }

  const validCompetitors = draft.competitorPrices.filter((item) => item.included)
  if (validCompetitors.length > 0) {
    const prices = validCompetitors.map((item) => item.price)
    const minPrice = Math.min(...prices)
    const maxPrice = Math.max(...prices)
    lines.push(
      `Tham chiếu thị trường (${validCompetitors.length} cửa hàng hợp lệ): dao động ${formatVnd(minPrice)} – ${formatVnd(maxPrice)} (chỉ dùng để nắm phân khúc, KHÔNG tự ghi giá đối thủ vào mô tả).`,
    )
  }

  const effectiveSpecs = draft.specs.length > 0 ? draft.specs : draft.sourceSpecs
  if (effectiveSpecs.length > 0) {
    lines.push('Thông số kỹ thuật từ nguồn:')
    for (const spec of effectiveSpecs) {
      lines.push(`- ${spec.name}: ${spec.value}`)
    }
  }

  if (draft.sourceContent.trim()) {
    lines.push(`Nội dung bài viết nguồn (hãy paraphrase hoàn toàn, không sao chép nguyên văn):\n${draft.sourceContent.trim()}`)
  }

  if (draft.regenerateInstruction?.trim()) {
    lines.push(`Yêu cầu chỉnh sửa / nhấn mạnh thêm từ biên tập viên:\n${draft.regenerateInstruction.trim()}`)
  }

  lines.push(
    'Trả về DUY NHẤT JSON hợp lệ theo schema: { "shortDescriptionHtml": string, "descriptionHtml": string, "specs": Array<{ "name": string, "value": string }>, "focusKeyword": string, "seoTitle": string, "metaDescription": string, "seoKeywords": string[], "slug": string }.',
  )

  return lines.join('\n\n')
}

function validateAndNormalizeProductOutput(
  raw: GeneratedWooProduct,
  draft: WcProductDraftDetail,
  bundleWarnings: string[],
): GeneratedWooProduct {
  if (!raw || typeof raw !== 'object' || typeof raw.descriptionHtml !== 'string' || !raw.descriptionHtml.trim()) {
    throw new Error('AI không trả về descriptionHtml hợp lệ cho sản phẩm.')
  }

  const fallbackSpecs = draft.specs.length > 0 ? draft.specs : draft.sourceSpecs
  const specs = normalizeSpecsList(raw.specs, fallbackSpecs)

  let descriptionHtml = sanitizeProductHtml(raw.descriptionHtml)
  if (!descriptionHtml) {
    throw new Error('Nội dung descriptionHtml sau khi làm sạch bị rỗng.')
  }

  if (specs.length > 0 && !/<table\b/i.test(descriptionHtml)) {
    descriptionHtml = `${descriptionHtml}\n${buildSpecsTableHtml(specs)}`
  }

  let shortDescriptionHtml =
    typeof raw.shortDescriptionHtml === 'string'
      ? sanitizeProductHtml(raw.shortDescriptionHtml)
      : ''
  if (!shortDescriptionHtml) {
    const bulletItems = specs
      .slice(0, 4)
      .map((s) => `<li><strong>${escapeHtml(s.name)}:</strong> ${escapeHtml(s.value)}</li>`)
      .join('')
    shortDescriptionHtml = bulletItems
      ? `<p>${escapeHtml(draft.name)} chính hãng.</p><ul>${bulletItems}</ul>`
      : `<p>${escapeHtml(draft.name)} chính hãng, bảo hành đầy đủ.</p>`
  }

  const focusKeyword =
    (typeof raw.focusKeyword === 'string' && raw.focusKeyword.trim()
      ? raw.focusKeyword
      : draft.name
    )
      .normalize('NFC')
      .trim()

  const seoTitle =
    sanitizeRankMathMetaText(
      typeof raw.seoTitle === 'string' && raw.seoTitle.trim() ? raw.seoTitle : draft.name,
    ) || draft.name

  const metaDescription = sanitizeRankMathMetaText(
    typeof raw.metaDescription === 'string' && raw.metaDescription.trim()
      ? raw.metaDescription
      : `Mua ${focusKeyword} chính hãng, bảo hành đầy đủ và giao hàng nhanh toàn quốc.`,
  )

  const slug = buildEvergreenSlug(
    (typeof raw.slug === 'string' && raw.slug.trim() ? raw.slug : focusKeyword) || draft.name,
    'san-pham',
  )

  const seoKeywordsRaw = Array.isArray(raw.seoKeywords) ? raw.seoKeywords : []
  const seenKw = new Set<string>()
  const seoKeywords: string[] = []
  for (const kw of seoKeywordsRaw) {
    if (typeof kw !== 'string') continue
    const clean = kw.normalize('NFC').trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seenKw.has(key)) continue
    seenKw.add(key)
    seoKeywords.push(clean)
  }

  return {
    shortDescriptionHtml,
    descriptionHtml,
    specs,
    focusKeyword,
    seoTitle,
    metaDescription,
    seoKeywords,
    slug,
    warnings: bundleWarnings,
    regenerateInstruction: draft.regenerateInstruction,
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

        const compiled = compileWooProductPrompt(site.brandProfile, bundle)
        const userContent = buildProductUserContent(draft)

        const { data: rawProduct, tokenUsage } = await requestAiChatJson<GeneratedWooProduct>(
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

        const normalized = validateAndNormalizeProductOutput(rawProduct, draft, bundle.warnings)
        const appliedSkills = toAppliedSkillSnapshots(bundle)

        await this.env.DB.prepare(
          `UPDATE wc_product_drafts
           SET generated_json = ?,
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
