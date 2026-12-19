import { HTTPException } from 'hono/http-exception'
import type { AiTokenUsage } from '../lib/ai-client'
import type { AppliedSkillSnapshot, SkillOverride } from '../skills/types'
import { parseSkillOverride } from '../skills/types'
import type { CompetitorPriceItem } from './pricing'
import {
  WC_PRODUCT_DRAFT_STATUSES,
  type GeneratedWooProduct,
  type ProductDraftDbRow,
  type ProductDraftImage,
  type UploadedProductMedia,
  type WcProductDraftDetail,
  type WcProductDraftListItem,
  type WcProductDraftStatus,
  type WcStockStatus,
} from './types'
import type { WooProductSpec } from './wc-client'

export const VALID_DRAFT_STATUSES = new Set<string>(WC_PRODUCT_DRAFT_STATUSES)
export const DEFAULT_DRAFT_LIMIT = 30
export const MAX_DRAFT_LIMIT = 100
export const MAX_PRODUCT_NAME_LENGTH = 300
export const MAX_SPECS_COUNT = 80
export const MAX_IMAGES_COUNT = 30

export const PRODUCT_DRAFT_SELECT_COLUMNS = `
  d.id, d.site_id, s.name AS site_name, d.source_url, d.product_name,
  d.source_content, d.source_specs_json, d.source_images_json, d.competitor_prices_json,
  d.regular_price, d.sale_price, d.sku, d.category_ids_json, d.stock_status,
  d.insert_inline_images, d.skill_override_mode, d.requested_skill_ids_json,
  d.applied_skills_json, d.generated_json, d.short_description_html, d.description_html,
  d.specs_json, d.slug, d.focus_keyword, d.seo_title, d.meta_description,
  d.seo_keywords_json, d.status, d.error_message, d.token_usage_json,
  d.wc_product_id, d.wc_url, d.wc_status, d.uploaded_media_json,
  d.workflow_instance_id, d.created_by, d.created_at, d.updated_at, d.published_at
`

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function parsePositiveIntParam(raw: unknown, fieldName: string): number {
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw > 0) return raw
    throw new HTTPException(400, { message: `${fieldName} không hợp lệ.` })
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim())
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  throw new HTTPException(400, { message: `${fieldName} không hợp lệ.` })
}

export function parseProductDraftStatusFilter(raw: string): WcProductDraftStatus {
  const normalized = raw.trim().toUpperCase()
  if (!VALID_DRAFT_STATUSES.has(normalized)) {
    throw new HTTPException(400, { message: 'Trạng thái bản nháp sản phẩm không hợp lệ.' })
  }
  return normalized as WcProductDraftStatus
}

export function normalizeManualSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '')
}

export function parseOptionalPrice(raw: unknown, fieldLabel: string): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN
  if (!Number.isFinite(num) || num < 0) {
    throw new HTTPException(400, { message: `${fieldLabel} phải là số không âm hợp lệ.` })
  }
  if (num === 0) return null
  return Math.round(num)
}

export function assertValidPrices(regularPrice: number | null, salePrice: number | null): void {
  if (regularPrice !== null && salePrice !== null && salePrice > regularPrice) {
    throw new HTTPException(400, {
      message: 'Giá ưu đãi (salePrice) không được lớn hơn giá gốc (regularPrice).',
    })
  }
}

export function parseOptionalString(raw: unknown, fieldName: string, fallback = ''): string {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'string') {
    throw new HTTPException(400, { message: `Trường ${fieldName} phải là chuỗi văn bản.` })
  }
  return raw.normalize('NFC').trim()
}

export function parseStockStatus(raw: unknown, fallback: WcStockStatus = 'instock'): WcStockStatus {
  if (raw === undefined || raw === null || raw === '') return fallback
  if (raw === 'instock' || raw === 'outofstock') return raw
  throw new HTTPException(400, {
    message: 'Trạng thái kho (stockStatus) chỉ chấp nhận instock hoặc outofstock.',
  })
}

export function parseCategoryIds(raw: unknown): number[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Danh sách danh mục (categoryIds) phải là một mảng.' })
  }
  const seen = new Set<number>()
  const result: number[] = []
  for (const item of raw) {
    const id = Number(item)
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new HTTPException(400, { message: 'ID danh mục sản phẩm không hợp lệ.' })
    }
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

export function parseSpecsInput(raw: unknown): WooProductSpec[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Thông số kỹ thuật (specs) phải là một mảng.' })
  }
  const result: WooProductSpec[] = []
  for (const entry of raw) {
    if (result.length >= MAX_SPECS_COUNT) break
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.normalize('NFC').trim() : ''
    const value = rec.value !== undefined && rec.value !== null
      ? String(rec.value).normalize('NFC').trim()
      : ''
    if (!name || !value) continue
    result.push({ name, value })
  }
  return result
}

function normalizeImageItem(raw: unknown, index: number): ProductDraftImage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  const sourceUrl =
    typeof rec.sourceUrl === 'string' && rec.sourceUrl.trim()
      ? rec.sourceUrl.trim()
      : typeof rec.url === 'string' && rec.url.trim()
        ? rec.url.trim()
        : undefined
  const base64Data =
    typeof rec.base64Data === 'string' && rec.base64Data.trim()
      ? rec.base64Data.trim()
      : undefined
  const wpMediaId =
    typeof rec.wpMediaId === 'number' && Number.isSafeInteger(rec.wpMediaId) && rec.wpMediaId > 0
      ? rec.wpMediaId
      : undefined
  const wpMediaUrl =
    typeof rec.wpMediaUrl === 'string' && rec.wpMediaUrl.trim()
      ? rec.wpMediaUrl.trim()
      : undefined

  if (!sourceUrl && !base64Data && !wpMediaId) return null

  const altText =
    typeof rec.altText === 'string'
      ? rec.altText.normalize('NFC').trim()
      : typeof rec.alt === 'string'
        ? rec.alt.normalize('NFC').trim()
        : ''

  return {
    id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `img-${index + 1}`,
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(base64Data ? { base64Data } : {}),
    ...(typeof rec.contentType === 'string' && rec.contentType.trim()
      ? { contentType: rec.contentType.trim() }
      : {}),
    altText,
    isFeatured: Boolean(rec.isFeatured),
    ...(wpMediaId ? { wpMediaId } : {}),
    ...(wpMediaUrl ? { wpMediaUrl } : {}),
  }
}

export function parseImagesInput(rawImages: unknown, rawFeatured?: unknown): ProductDraftImage[] {
  const images: ProductDraftImage[] = []
  if (rawImages !== undefined && rawImages !== null) {
    if (!Array.isArray(rawImages)) {
      throw new HTTPException(400, { message: 'Danh sách hình ảnh (selectedImages) phải là một mảng.' })
    }
    for (const [idx, entry] of rawImages.entries()) {
      if (images.length >= MAX_IMAGES_COUNT) break
      const normalized = normalizeImageItem(entry, idx)
      if (normalized) images.push(normalized)
    }
  }

  if (rawFeatured !== undefined && rawFeatured !== null) {
    const featured = normalizeImageItem(rawFeatured, 0)
    if (featured) {
      featured.isFeatured = true
      const matchIdx = images.findIndex(
        (item) =>
          (featured.wpMediaId && item.wpMediaId === featured.wpMediaId) ||
          (featured.sourceUrl && item.sourceUrl === featured.sourceUrl) ||
          (featured.id && item.id === featured.id),
      )
      for (const item of images) item.isFeatured = false
      if (matchIdx >= 0) {
        images[matchIdx] = { ...images[matchIdx], ...featured, isFeatured: true }
      } else {
        images.unshift(featured)
      }
    }
  }

  if (images.length > 0 && !images.some((item) => item.isFeatured)) {
    images[0].isFeatured = true
  }

  return images
}

export function parseCompetitorPricesInput(raw: unknown): CompetitorPriceItem[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Danh sách giá đối thủ (competitorPrices) phải là một mảng.' })
  }
  const result: CompetitorPriceItem[] = []
  for (const [idx, entry] of raw.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const price = Number(rec.price)
    if (!Number.isFinite(price) || price <= 0) continue
    const regularPriceNum = Number(rec.regularPrice)
    const rawSource = typeof rec.extractionSource === 'string' ? rec.extractionSource.trim() : ''
    const extractionSource =
      rawSource === 'json-ld' || rawSource === 'meta' || rawSource === 'snippet' || rawSource === 'shopping'
        ? rawSource
        : undefined
    result.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `comp-${idx + 1}`,
      title: typeof rec.title === 'string' ? rec.title.trim() : '',
      source: typeof rec.source === 'string' ? rec.source.trim() : '',
      link: typeof rec.link === 'string' ? rec.link.trim() : '',
      price: Math.round(price),
      rawPrice: typeof rec.rawPrice === 'string' ? rec.rawPrice.trim() : String(Math.round(price)),
      ...(Number.isFinite(regularPriceNum) && regularPriceNum > 0
        ? { regularPrice: Math.round(regularPriceNum) }
        : {}),
      ...(typeof rec.thumbnail === 'string' && rec.thumbnail.trim() ? { thumbnail: rec.thumbnail.trim() } : {}),
      ...(extractionSource ? { extractionSource } : {}),
      included: rec.included !== false,
      ...(typeof rec.excludedReason === 'string' && rec.excludedReason.trim()
        ? { excludedReason: rec.excludedReason.trim() }
        : {}),
    })
  }
  return result
}

export function parseSkillOverrideInput(raw: unknown): SkillOverride {
  if (raw === undefined || raw === null) {
    return { mode: 'DEFAULT' }
  }
  const parsed = parseSkillOverride(raw)
  if (!parsed) {
    throw new HTTPException(400, { message: 'Cấu hình skillOverride không hợp lệ.' })
  }
  return parsed
}

export function parseSeoKeywordsInput(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Danh sách từ khóa phụ (seoKeywords) phải là một mảng.' })
  }
  const seen = new Set<string>()
  const cleaned: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new HTTPException(400, { message: 'Mỗi từ khóa phụ phải là chuỗi văn bản.' })
    }
    const trimmed = item.normalize('NFC').trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    cleaned.push(trimmed)
  }
  return cleaned
}

function parseTokenUsage(raw: string | null): AiTokenUsage | null {
  if (!raw) return null
  const parsed = safeJsonParse<Record<string, unknown> | null>(raw, null)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return {
    promptTokens: Number(parsed.promptTokens || 0),
    completionTokens: Number(parsed.completionTokens || 0),
    totalTokens: Number(parsed.totalTokens || 0),
  }
}

function pickFeaturedImage(images: ProductDraftImage[]): ProductDraftImage | null {
  if (images.length === 0) return null
  return images.find((img) => img.isFeatured) ?? images[0]
}

export function mapProductDraftRowToListItem(row: ProductDraftDbRow): WcProductDraftListItem {
  const categoryIds = safeJsonParse<number[]>(row.category_ids_json, [])
  const selectedImages = safeJsonParse<ProductDraftImage[]>(row.source_images_json, [])
  const requestedSkillIds = safeJsonParse<number[]>(row.requested_skill_ids_json, [])
  const appliedSkills = safeJsonParse<AppliedSkillSnapshot[]>(row.applied_skills_json, [])
  const seoKeywords = safeJsonParse<string[]>(row.seo_keywords_json, [])
  const skillOverride: SkillOverride =
    row.skill_override_mode === 'CUSTOM'
      ? { mode: 'CUSTOM', skillIds: Array.isArray(requestedSkillIds) ? requestedSkillIds : [] }
      : { mode: 'DEFAULT' }
  const wcStatus =
    row.wc_status === 'publish' || row.wc_status === 'draft' ? row.wc_status : null

  return {
    id: Number(row.id),
    siteId: Number(row.site_id),
    siteName: row.site_name ?? null,
    sourceUrl: String(row.source_url ?? ''),
    name: String(row.product_name ?? ''),
    regularPrice:
      row.regular_price === null || row.regular_price === undefined ? null : Number(row.regular_price),
    salePrice:
      row.sale_price === null || row.sale_price === undefined ? null : Number(row.sale_price),
    sku: String(row.sku ?? ''),
    categoryIds: Array.isArray(categoryIds) ? categoryIds : [],
    stockStatus: row.stock_status === 'outofstock' ? 'outofstock' : 'instock',
    insertInlineImages: Boolean(row.insert_inline_images),
    featuredImage: pickFeaturedImage(Array.isArray(selectedImages) ? selectedImages : []),
    skillOverride,
    appliedSkills: Array.isArray(appliedSkills) ? appliedSkills : [],
    slug: String(row.slug ?? ''),
    focusKeyword: String(row.focus_keyword ?? ''),
    seoTitle: String(row.seo_title ?? ''),
    metaDescription: String(row.meta_description ?? ''),
    seoKeywords: Array.isArray(seoKeywords) ? seoKeywords : [],
    status: (VALID_DRAFT_STATUSES.has(row.status) ? row.status : 'QUEUED') as WcProductDraftStatus,
    errorMessage: row.error_message ?? null,
    tokenUsage: parseTokenUsage(row.token_usage_json),
    wcProductId:
      row.wc_product_id === null || row.wc_product_id === undefined ? null : Number(row.wc_product_id),
    wcProductUrl: row.wc_url ?? null,
    wcStatus,
    workflowInstanceId: row.workflow_instance_id ?? null,
    createdBy:
      row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    publishedAt: row.published_at ?? null,
  }
}

export function mapProductDraftRowToDetail(row: ProductDraftDbRow): WcProductDraftDetail {
  const sourceSpecs = safeJsonParse<WooProductSpec[]>(row.source_specs_json, [])
  const specsRaw = safeJsonParse<WooProductSpec[]>(row.specs_json, [])
  const specs = Array.isArray(specsRaw) && specsRaw.length > 0
    ? specsRaw
    : Array.isArray(sourceSpecs)
      ? sourceSpecs
      : []
  const selectedImages = safeJsonParse<ProductDraftImage[]>(row.source_images_json, [])
  const uploadedMedia = safeJsonParse<UploadedProductMedia[]>(row.uploaded_media_json, [])
  const competitorPrices = safeJsonParse<CompetitorPriceItem[]>(row.competitor_prices_json, [])
  const generated = safeJsonParse<Partial<GeneratedWooProduct> | null>(row.generated_json, null)
  const warnings = Array.isArray(generated?.warnings)
    ? generated.warnings.filter((w): w is string => typeof w === 'string')
    : []
  const regenerateInstruction =
    typeof generated?.regenerateInstruction === 'string' && generated.regenerateInstruction.trim()
      ? generated.regenerateInstruction.trim()
      : null

  return {
    ...mapProductDraftRowToListItem(row),
    sourceContent: String(row.source_content ?? ''),
    sourceSpecs: Array.isArray(sourceSpecs) ? sourceSpecs : [],
    specs,
    selectedImages: Array.isArray(selectedImages) ? selectedImages : [],
    uploadedMedia: Array.isArray(uploadedMedia) ? uploadedMedia : [],
    competitorPrices: Array.isArray(competitorPrices) ? competitorPrices : [],
    shortDescriptionHtml: String(row.short_description_html ?? ''),
    descriptionHtml: String(row.description_html ?? ''),
    warnings,
    regenerateInstruction,
  }
}
