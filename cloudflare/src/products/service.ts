import { HTTPException } from 'hono/http-exception'
import type { AiTokenUsage } from '../ai-client'
import { json, nowIso } from '../db'
import {
  getSeoSiteById,
  getSiteWooCommerceCredentials,
  getSiteWordPressCredentials,
} from '../seo/sites'
import { buildEvergreenSlug } from '../seo/wp-publisher'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import {
  parseSkillOverride,
  type AppliedSkillSnapshot,
  type SkillOverride,
} from '../skills/types'
import type { CloudflareEnv } from '../types'
import { searchGoogleShoppingPrices, type CompetitorPriceItem, type CompetitorPriceScanResult } from './pricing'
import {
  WC_PRODUCT_DRAFT_STATUSES,
  type CreateProductDraftInput,
  type GeneratedWooProduct,
  type ListProductDraftsFilter,
  type ProductDraftDbRow,
  type ProductDraftImage,
  type PublishProductDraftInput,
  type RegenerateProductDraftInput,
  type UpdateProductDraftInput,
  type UploadedProductMedia,
  type WcProductDraftDetail,
  type WcProductDraftListItem,
  type WcProductDraftStatus,
  type WcStockStatus,
} from './types'
import {
  insertInlineImagesIntoHtml,
  publishProductToWooCommerce,
  uploadImageToWordPressMedia,
  type WooProductSpec,
} from './wc-client'

const VALID_DRAFT_STATUSES = new Set<string>(WC_PRODUCT_DRAFT_STATUSES)
const DEFAULT_DRAFT_LIMIT = 30
const MAX_DRAFT_LIMIT = 100
const MAX_PRODUCT_NAME_LENGTH = 300
const MAX_SPECS_COUNT = 80
const MAX_IMAGES_COUNT = 30

const PRODUCT_DRAFT_SELECT_COLUMNS = `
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

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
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

function normalizeManualSlug(value: string): string {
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

function parseOptionalPrice(raw: unknown, fieldLabel: string): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN
  if (!Number.isFinite(num) || num < 0) {
    throw new HTTPException(400, { message: `${fieldLabel} phải là số không âm hợp lệ.` })
  }
  if (num === 0) return null
  return Math.round(num)
}

function assertValidPrices(regularPrice: number | null, salePrice: number | null): void {
  if (regularPrice !== null && salePrice !== null && salePrice > regularPrice) {
    throw new HTTPException(400, {
      message: 'Giá ưu đãi (salePrice) không được lớn hơn giá gốc (regularPrice).',
    })
  }
}

function parseOptionalString(raw: unknown, fieldName: string, fallback = ''): string {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'string') {
    throw new HTTPException(400, { message: `Trường ${fieldName} phải là chuỗi văn bản.` })
  }
  return raw.normalize('NFC').trim()
}

function parseStockStatus(raw: unknown, fallback: WcStockStatus = 'instock'): WcStockStatus {
  if (raw === undefined || raw === null || raw === '') return fallback
  if (raw === 'instock' || raw === 'outofstock') return raw
  throw new HTTPException(400, {
    message: 'Trạng thái kho (stockStatus) chỉ chấp nhận instock hoặc outofstock.',
  })
}

function parseCategoryIds(raw: unknown): number[] {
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

function parseSpecsInput(raw: unknown): WooProductSpec[] {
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

function parseImagesInput(rawImages: unknown, rawFeatured?: unknown): ProductDraftImage[] {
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

function parseCompetitorPricesInput(raw: unknown): CompetitorPriceItem[] {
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
    result.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `comp-${idx + 1}`,
      title: typeof rec.title === 'string' ? rec.title.trim() : '',
      source: typeof rec.source === 'string' ? rec.source.trim() : '',
      link: typeof rec.link === 'string' ? rec.link.trim() : '',
      price: Math.round(price),
      rawPrice: typeof rec.rawPrice === 'string' ? rec.rawPrice.trim() : String(Math.round(price)),
      ...(typeof rec.thumbnail === 'string' && rec.thumbnail.trim() ? { thumbnail: rec.thumbnail.trim() } : {}),
      included: rec.included !== false,
      ...(typeof rec.excludedReason === 'string' && rec.excludedReason.trim()
        ? { excludedReason: rec.excludedReason.trim() }
        : {}),
    })
  }
  return result
}

function parseSkillOverrideInput(raw: unknown): SkillOverride {
  if (raw === undefined || raw === null) {
    return { mode: 'DEFAULT' }
  }
  const parsed = parseSkillOverride(raw)
  if (!parsed) {
    throw new HTTPException(400, { message: 'Cấu hình skillOverride không hợp lệ.' })
  }
  return parsed
}

function parseSeoKeywordsInput(raw: unknown): string[] {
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

export async function scanProductPrices(
  env: CloudflareEnv,
  input: {
    productName: unknown
    siteId?: unknown
    ownDomain?: unknown
    referencePrice?: unknown
  },
): Promise<CompetitorPriceScanResult> {
  const productName = parseOptionalString(input.productName, 'productName')
  if (!productName) {
    throw new HTTPException(400, { message: 'Vui lòng nhập tên sản phẩm cần quét giá.' })
  }

  let ownDomain = parseOptionalString(input.ownDomain, 'ownDomain') || null
  if (!ownDomain && input.siteId !== undefined && input.siteId !== null && input.siteId !== '') {
    const siteId = parsePositiveIntParam(input.siteId, 'siteId')
    const site = await getSeoSiteById(env.DB, siteId)
    if (site) {
      ownDomain = site.wpSiteUrl?.trim() || site.brandProfile.domain?.trim() || null
    }
  }

  const referencePrice = parseOptionalPrice(input.referencePrice, 'Giá tham khảo')

  return searchGoogleShoppingPrices(env, {
    productName,
    ownDomain,
    referencePrice,
  })
}

export async function listProductDrafts(
  db: D1Database,
  filter: ListProductDraftsFilter = {},
): Promise<WcProductDraftListItem[]> {
  const conditions: string[] = []
  const bindings: unknown[] = []

  if (filter.siteId !== undefined) {
    conditions.push('d.site_id = ?')
    bindings.push(filter.siteId)
  }
  if (filter.status !== undefined) {
    conditions.push('d.status = ?')
    bindings.push(filter.status)
  }

  const limit = Math.min(
    MAX_DRAFT_LIMIT,
    Math.max(1, filter.limit ?? DEFAULT_DRAFT_LIMIT),
  )
  bindings.push(limit)

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const { results } = await db
    .prepare(
      `SELECT ${PRODUCT_DRAFT_SELECT_COLUMNS}
       FROM wc_product_drafts d
       LEFT JOIN seo_sites s ON s.id = d.site_id
       ${whereSql}
       ORDER BY d.updated_at DESC, d.id DESC
       LIMIT ?`,
    )
    .bind(...bindings)
    .all<ProductDraftDbRow>()

  return results.map(mapProductDraftRowToListItem)
}

export async function getProductDraftById(
  db: D1Database,
  draftId: number,
): Promise<WcProductDraftDetail | null> {
  const row = await db
    .prepare(
      `SELECT ${PRODUCT_DRAFT_SELECT_COLUMNS}
       FROM wc_product_drafts d
       LEFT JOIN seo_sites s ON s.id = d.site_id
       WHERE d.id = ?
       LIMIT 1`,
    )
    .bind(draftId)
    .first<ProductDraftDbRow>()

  return row ? mapProductDraftRowToDetail(row) : null
}

export async function createProductDraft(
  env: CloudflareEnv,
  userId: number,
  input: CreateProductDraftInput,
): Promise<WcProductDraftDetail> {
  const siteId = parsePositiveIntParam(input.siteId, 'siteId')
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  const rawName = input.name !== undefined ? input.name : input.productName
  const name = parseOptionalString(rawName, 'name')
  if (!name) {
    throw new HTTPException(400, { message: 'Tên sản phẩm là bắt buộc.' })
  }
  if (name.length > MAX_PRODUCT_NAME_LENGTH) {
    throw new HTTPException(400, {
      message: `Tên sản phẩm tối đa ${MAX_PRODUCT_NAME_LENGTH} ký tự.`,
    })
  }

  const sourceUrl = parseOptionalString(input.sourceUrl, 'sourceUrl')
  const sourceContent = parseOptionalString(input.sourceContent, 'sourceContent')
  const specs = parseSpecsInput(input.specs !== undefined ? input.specs : input.sourceSpecs)
  const selectedImages = parseImagesInput(
    input.selectedImages !== undefined ? input.selectedImages : input.sourceImages,
    input.featuredImage,
  )
  const competitorPrices = parseCompetitorPricesInput(input.competitorPrices)
  const regularPrice = parseOptionalPrice(input.regularPrice, 'Giá gốc')
  const salePrice = parseOptionalPrice(input.salePrice, 'Giá ưu đãi')
  assertValidPrices(regularPrice, salePrice)

  const sku = parseOptionalString(input.sku, 'sku')
  const categoryIds = parseCategoryIds(input.categoryIds)
  const stockStatus = parseStockStatus(input.stockStatus, 'instock')
  const insertInlineImages =
    input.insertInlineImages === undefined ? true : Boolean(input.insertInlineImages)
  const skillOverride = parseSkillOverrideInput(input.skillOverride)

  // Pre-flight check skill bundle size BEFORE inserting row or starting workflow
  const bundle = await resolveSkillBundle(env.DB, {
    taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
    siteId: site.id,
    override: skillOverride,
  })
  assertWithinHardSkillLimit(bundle)

  const appliedSkills = toAppliedSkillSnapshots(bundle)
  const workflowInstanceId = `wc-product-${crypto.randomUUID()}`
  const timestamp = nowIso()
  const initialGenerated: Partial<GeneratedWooProduct> | null =
    bundle.warnings.length > 0 ? { warnings: bundle.warnings } : null

  const insertedRow = await env.DB.prepare(
    `INSERT INTO wc_product_drafts (
      site_id, source_url, product_name, source_content,
      source_specs_json, source_images_json, competitor_prices_json,
      regular_price, sale_price, sku, category_ids_json, stock_status,
      insert_inline_images, skill_override_mode, requested_skill_ids_json,
      applied_skills_json, generated_json, specs_json, status,
      workflow_instance_id, created_by, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?, ?)
    RETURNING *`,
  )
    .bind(
      site.id,
      sourceUrl,
      name,
      sourceContent,
      json(specs),
      json(selectedImages),
      json(competitorPrices),
      regularPrice,
      salePrice,
      sku,
      json(categoryIds),
      stockStatus,
      insertInlineImages ? 1 : 0,
      skillOverride.mode,
      json(skillOverride.mode === 'CUSTOM' ? skillOverride.skillIds ?? [] : []),
      json(appliedSkills),
      initialGenerated ? json(initialGenerated) : null,
      json(specs),
      workflowInstanceId,
      userId,
      timestamp,
      timestamp,
    )
    .first<ProductDraftDbRow>()

  if (!insertedRow) {
    throw new HTTPException(500, { message: 'Không thể khởi tạo bản nháp sản phẩm.' })
  }

  const draftId = Number(insertedRow.id)

  try {
    await env.WC_PRODUCT_WORKFLOW.create({
      id: workflowInstanceId,
      params: { draftId },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không thể kích hoạt luồng sinh nội dung sản phẩm AI.'
    await env.DB.prepare(
      `UPDATE wc_product_drafts
       SET status = 'FAILED', error_message = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(message, nowIso(), draftId)
      .run()
    throw new HTTPException(500, {
      message: `Không thể kích hoạt luồng sinh nội dung sản phẩm AI: ${message}`,
    })
  }

  return mapProductDraftRowToDetail({ ...insertedRow, site_name: site.name })
}

export async function updateProductDraft(
  db: D1Database,
  draftId: number,
  patch: UpdateProductDraftInput,
): Promise<WcProductDraftDetail> {
  const existing = await getProductDraftById(db, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }

  if (existing.status === 'GENERATING' || existing.status === 'PUBLISHING') {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý, không thể chỉnh sửa lúc này.',
    })
  }

  const rawName = patch.name !== undefined ? patch.name : patch.productName
  let nextName = existing.name
  if (rawName !== undefined) {
    const parsed = parseOptionalString(rawName, 'name')
    if (!parsed) {
      throw new HTTPException(400, { message: 'Tên sản phẩm không được để trống.' })
    }
    if (parsed.length > MAX_PRODUCT_NAME_LENGTH) {
      throw new HTTPException(400, {
        message: `Tên sản phẩm tối đa ${MAX_PRODUCT_NAME_LENGTH} ký tự.`,
      })
    }
    nextName = parsed
  }

  const nextSku = patch.sku !== undefined ? parseOptionalString(patch.sku, 'sku') : existing.sku
  const nextRegularPrice =
    patch.regularPrice !== undefined
      ? parseOptionalPrice(patch.regularPrice, 'Giá gốc')
      : existing.regularPrice
  const nextSalePrice =
    patch.salePrice !== undefined
      ? parseOptionalPrice(patch.salePrice, 'Giá ưu đãi')
      : existing.salePrice
  assertValidPrices(nextRegularPrice, nextSalePrice)

  const nextStockStatus =
    patch.stockStatus !== undefined
      ? parseStockStatus(patch.stockStatus, existing.stockStatus)
      : existing.stockStatus
  const nextCategoryIds =
    patch.categoryIds !== undefined ? parseCategoryIds(patch.categoryIds) : existing.categoryIds
  const nextSpecs = patch.specs !== undefined ? parseSpecsInput(patch.specs) : existing.specs

  let nextSelectedImages = existing.selectedImages
  if (patch.selectedImages !== undefined || patch.featuredImage !== undefined) {
    nextSelectedImages = parseImagesInput(
      patch.selectedImages !== undefined ? patch.selectedImages : existing.selectedImages,
      patch.featuredImage,
    )
  }

  const nextInsertInlineImages =
    patch.insertInlineImages !== undefined
      ? Boolean(patch.insertInlineImages)
      : existing.insertInlineImages

  const nextShortDescriptionHtml =
    patch.shortDescriptionHtml !== undefined
      ? typeof patch.shortDescriptionHtml === 'string'
        ? patch.shortDescriptionHtml
        : (() => {
            throw new HTTPException(400, { message: 'shortDescriptionHtml phải là chuỗi văn bản.' })
          })()
      : existing.shortDescriptionHtml

  const nextDescriptionHtml =
    patch.descriptionHtml !== undefined
      ? typeof patch.descriptionHtml === 'string'
        ? patch.descriptionHtml
        : (() => {
            throw new HTTPException(400, { message: 'descriptionHtml phải là chuỗi văn bản.' })
          })()
      : existing.descriptionHtml

  const nextFocusKeyword =
    patch.focusKeyword !== undefined
      ? parseOptionalString(patch.focusKeyword, 'focusKeyword')
      : existing.focusKeyword
  const nextSeoTitle =
    patch.seoTitle !== undefined
      ? parseOptionalString(patch.seoTitle, 'seoTitle')
      : existing.seoTitle
  const nextMetaDescription =
    patch.metaDescription !== undefined
      ? parseOptionalString(patch.metaDescription, 'metaDescription')
      : existing.metaDescription
  const nextSeoKeywords =
    patch.seoKeywords !== undefined
      ? parseSeoKeywordsInput(patch.seoKeywords)
      : existing.seoKeywords

  let nextSlug = existing.slug
  if (patch.slug !== undefined) {
    if (typeof patch.slug !== 'string') {
      throw new HTTPException(400, { message: 'Slug phải là chuỗi văn bản.' })
    }
    const sanitized = normalizeManualSlug(patch.slug)
    if (!sanitized) {
      throw new HTTPException(400, { message: 'Slug không hợp lệ hoặc đang trống.' })
    }
    nextSlug = sanitized
  }

  const nextCompetitorPrices =
    patch.competitorPrices !== undefined
      ? parseCompetitorPricesInput(patch.competitorPrices)
      : existing.competitorPrices
  const nextSourceUrl =
    patch.sourceUrl !== undefined
      ? parseOptionalString(patch.sourceUrl, 'sourceUrl')
      : existing.sourceUrl
  const nextSourceContent =
    patch.sourceContent !== undefined
      ? parseOptionalString(patch.sourceContent, 'sourceContent')
      : existing.sourceContent

  const timestamp = nowIso()
  const result = await db
    .prepare(
      `UPDATE wc_product_drafts
       SET product_name = ?,
           sku = ?,
           regular_price = ?,
           sale_price = ?,
           stock_status = ?,
           category_ids_json = ?,
           specs_json = ?,
           source_images_json = ?,
           insert_inline_images = ?,
           short_description_html = ?,
           description_html = ?,
           focus_keyword = ?,
           seo_title = ?,
           meta_description = ?,
           seo_keywords_json = ?,
           slug = ?,
           competitor_prices_json = ?,
           source_url = ?,
           source_content = ?,
           updated_at = ?
       WHERE id = ? AND status NOT IN ('GENERATING', 'PUBLISHING')`,
    )
    .bind(
      nextName,
      nextSku,
      nextRegularPrice,
      nextSalePrice,
      nextStockStatus,
      json(nextCategoryIds),
      json(nextSpecs),
      json(nextSelectedImages),
      nextInsertInlineImages ? 1 : 0,
      nextShortDescriptionHtml,
      nextDescriptionHtml,
      nextFocusKeyword,
      nextSeoTitle,
      nextMetaDescription,
      json(nextSeoKeywords),
      nextSlug,
      json(nextCompetitorPrices),
      nextSourceUrl,
      nextSourceContent,
      timestamp,
      draftId,
    )
    .run()

  if (Number(result.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý, không thể lưu chỉnh sửa lúc này.',
    })
  }

  const refreshed = await getProductDraftById(db, draftId)
  if (!refreshed) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }
  return refreshed
}

export async function regenerateProductDraft(
  env: CloudflareEnv,
  draftId: number,
  input: RegenerateProductDraftInput = {},
): Promise<WcProductDraftDetail> {
  const existing = await getProductDraftById(env.DB, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }

  if (existing.status === 'GENERATING' || existing.status === 'PUBLISHING') {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý, không thể viết lại lúc này.',
    })
  }

  const site = await getSeoSiteById(env.DB, existing.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  const instruction =
    input.instruction === undefined || input.instruction === null
      ? null
      : parseOptionalString(input.instruction, 'instruction') || null

  const nextSkillOverride =
    input.skillOverride !== undefined
      ? parseSkillOverrideInput(input.skillOverride)
      : existing.skillOverride

  const bundle = await resolveSkillBundle(env.DB, {
    taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
    siteId: site.id,
    override: nextSkillOverride,
  })
  assertWithinHardSkillLimit(bundle)

  const appliedSkills = toAppliedSkillSnapshots(bundle)
  const workflowInstanceId = `wc-product-regen-${draftId}-${crypto.randomUUID()}`
  const timestamp = nowIso()
  const previousStatus = existing.status

  const existingRow = await env.DB.prepare(`SELECT generated_json FROM wc_product_drafts WHERE id = ?`)
    .bind(draftId)
    .first<{ generated_json: string | null }>()
  const prevGenerated = safeJsonParse<Record<string, unknown>>(existingRow?.generated_json, {})
  const nextGenerated = {
    ...prevGenerated,
    regenerateInstruction: instruction,
    warnings: bundle.warnings,
  }

  const lockResult = await env.DB.prepare(
    `UPDATE wc_product_drafts
     SET skill_override_mode = ?,
         requested_skill_ids_json = ?,
         applied_skills_json = ?,
         generated_json = ?,
         status = 'QUEUED',
         error_message = NULL,
         workflow_instance_id = ?,
         updated_at = ?
     WHERE id = ? AND status NOT IN ('GENERATING', 'PUBLISHING')`,
  )
    .bind(
      nextSkillOverride.mode,
      json(nextSkillOverride.mode === 'CUSTOM' ? nextSkillOverride.skillIds ?? [] : []),
      json(appliedSkills),
      json(nextGenerated),
      workflowInstanceId,
      timestamp,
      draftId,
    )
    .run()

  if (Number(lockResult.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý, không thể viết lại lúc này.',
    })
  }

  try {
    await env.WC_PRODUCT_WORKFLOW.create({
      id: workflowInstanceId,
      params: { draftId },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không thể kích hoạt luồng viết lại sản phẩm AI.'
    await env.DB.prepare(
      `UPDATE wc_product_drafts
       SET status = ?, error_message = ?, updated_at = ?
       WHERE id = ? AND status = 'QUEUED'`,
    )
      .bind(previousStatus, message, nowIso(), draftId)
      .run()
    throw new HTTPException(500, {
      message: `Không thể kích hoạt luồng viết lại sản phẩm AI: ${message}`,
    })
  }

  const refreshed = await getProductDraftById(env.DB, draftId)
  if (!refreshed) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }
  return refreshed
}

function parsePublishMode(
  input: PublishProductDraftInput,
  defaultMode: 'DRAFT' | 'PUBLISH' = 'DRAFT',
): 'DRAFT' | 'PUBLISH' {
  const raw = input.status !== undefined ? input.status : input.publicationMode
  if (raw === undefined || raw === null || raw === '') return defaultMode
  if (typeof raw === 'string') {
    const upper = raw.trim().toUpperCase()
    if (upper === 'DRAFT' || upper === 'PUBLISH') return upper
  }
  throw new HTTPException(400, {
    message: 'Chế độ xuất bản không hợp lệ (chỉ chấp nhận DRAFT hoặc PUBLISH).',
  })
}

export async function publishProductDraft(
  env: CloudflareEnv,
  draftId: number,
  input: PublishProductDraftInput = {},
): Promise<WcProductDraftDetail> {
  const existing = await getProductDraftById(env.DB, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }

  const defaultMode: 'DRAFT' | 'PUBLISH' =
    existing.wcStatus === 'publish' ? 'PUBLISH' : 'DRAFT'
  const publicationMode = parsePublishMode(input, defaultMode)

  if (existing.status !== 'READY' && existing.status !== 'PUBLISHED') {
    throw new HTTPException(409, {
      message: 'Bản nháp chưa sẵn sàng hoặc đang được xử lý, không thể đẩy lên WooCommerce.',
    })
  }

  const site = await getSeoSiteById(env.DB, existing.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  const [wcCredentials, wpCredentials] = await Promise.all([
    getSiteWooCommerceCredentials(env, site.id),
    getSiteWordPressCredentials(env, site.id),
  ])

  if (!wcCredentials) {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WooCommerce REST API. Vui lòng cấu hình Consumer Key & Secret trong trang Cấu hình.',
    })
  }

  if (!wpCredentials) {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WordPress (cần để tải ảnh lên Media Library và đồng bộ Rank Math SEO).',
    })
  }

  if (!existing.name.trim()) {
    throw new HTTPException(400, { message: 'Tên sản phẩm đang trống, không thể đẩy lên WooCommerce.' })
  }

  if (!existing.descriptionHtml.trim()) {
    throw new HTTPException(400, { message: 'Mô tả chi tiết sản phẩm đang trống, không thể đẩy lên WooCommerce.' })
  }

  const previousStatus: 'READY' | 'PUBLISHED' = existing.status
  const previousUpdatedAt = existing.updatedAt
  const lockTimestamp = nowIso()

  // Atomic publish lock with TOCTOU ABA guard
  const lockResult = await env.DB.prepare(
    `UPDATE wc_product_drafts
     SET status = 'PUBLISHING', updated_at = ?
     WHERE id = ? AND status = ? AND updated_at = ?`,
  )
    .bind(lockTimestamp, draftId, previousStatus, previousUpdatedAt)
    .run()

  if (Number(lockResult.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được đẩy lên WooCommerce hoặc đã bị thay đổi đồng thời.',
    })
  }

  let mediaUploadedInAttempt = false
  let latestSelectedImages: ProductDraftImage[] | null = null
  let latestUploadedMedia: UploadedProductMedia[] | null = null

  try {
    const lockedDraft = await getProductDraftById(env.DB, draftId)
    if (!lockedDraft) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
    }

    const slug =
      lockedDraft.slug.trim() ||
      buildEvergreenSlug(lockedDraft.name, 'san-pham')

    // Order images: featured first, then gallery
    const orderedImages = [...lockedDraft.selectedImages].sort((a, b) => {
      if (Boolean(a.isFeatured) === Boolean(b.isFeatured)) return 0
      return a.isFeatured ? -1 : 1
    })

    const workingImages: ProductDraftImage[] = orderedImages.map((img, idx) => ({
      ...img,
      isFeatured: idx === 0,
    }))
    const uploadedMedia: UploadedProductMedia[] = []

    for (let idx = 0; idx < orderedImages.length; idx += 1) {
      const img = orderedImages[idx]
      const fallbackAlt = (img.altText?.trim() || `${lockedDraft.name} - ảnh ${idx + 1}`).slice(0, 125)

      if (img.wpMediaId && img.wpMediaUrl) {
        uploadedMedia.push({
          mediaId: img.wpMediaId,
          sourceUrl: img.wpMediaUrl,
          altText: fallbackAlt,
          isFeatured: idx === 0,
          ...(img.sourceUrl ? { originalUrl: img.sourceUrl } : {}),
        })
        workingImages[idx] = {
          ...img,
          altText: fallbackAlt,
          isFeatured: idx === 0,
        }
        continue
      }

      if (!img.base64Data && !img.sourceUrl) continue

      const uploaded = await uploadImageToWordPressMedia({
        wpCredentials,
        sourceUrl: img.sourceUrl,
        base64Data: img.base64Data,
        contentType: img.contentType,
        filenameSlug: slug || lockedDraft.name,
        index: idx + 1,
        altText: fallbackAlt,
      })

      uploadedMedia.push({
        mediaId: uploaded.mediaId,
        sourceUrl: uploaded.sourceUrl,
        altText: uploaded.altText || fallbackAlt,
        isFeatured: idx === 0,
        ...(img.sourceUrl ? { originalUrl: img.sourceUrl } : {}),
      })
      workingImages[idx] = {
        id: img.id,
        ...(img.sourceUrl ? { sourceUrl: img.sourceUrl } : {}),
        altText: uploaded.altText || fallbackAlt,
        isFeatured: idx === 0,
        wpMediaId: uploaded.mediaId,
        wpMediaUrl: uploaded.sourceUrl,
      }
      mediaUploadedInAttempt = true
      latestSelectedImages = workingImages
      latestUploadedMedia = uploadedMedia
    }

    const updatedSelectedImages = workingImages.filter(
      (img) => Boolean(img.wpMediaId || img.base64Data || img.sourceUrl),
    )

    const finalDescriptionHtml =
      lockedDraft.insertInlineImages && uploadedMedia.length > 0
        ? insertInlineImagesIntoHtml(
            lockedDraft.descriptionHtml,
            uploadedMedia.map((m) => ({ sourceUrl: m.sourceUrl, altText: m.altText })),
          )
        : lockedDraft.descriptionHtml

    const published = await publishProductToWooCommerce({
      site,
      wcCredentials,
      wpCredentials,
      name: lockedDraft.name,
      slug,
      shortDescriptionHtml: lockedDraft.shortDescriptionHtml,
      descriptionHtml: finalDescriptionHtml,
      regularPrice: lockedDraft.regularPrice,
      salePrice: lockedDraft.salePrice,
      sku: lockedDraft.sku,
      stockStatus: lockedDraft.stockStatus,
      categoryIds: lockedDraft.categoryIds,
      mediaIds: uploadedMedia.map((m) => m.mediaId),
      specs: lockedDraft.specs,
      publicationMode,
      existingWcProductId: lockedDraft.wcProductId,
      focusKeyword: lockedDraft.focusKeyword,
      seoKeywords: lockedDraft.seoKeywords,
      seoTitle: lockedDraft.seoTitle,
      metaDescription: lockedDraft.metaDescription,
    })

    const wcStatus: 'draft' | 'publish' = published.status === 'publish' ? 'publish' : 'draft'
    const publishedAt = nowIso()

    await env.DB.prepare(
      `UPDATE wc_product_drafts
       SET status = 'PUBLISHED',
           wc_product_id = ?,
           wc_url = ?,
           wc_status = ?,
           slug = ?,
           description_html = ?,
           source_images_json = ?,
           uploaded_media_json = ?,
           error_message = NULL,
           published_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        published.id,
        published.url,
        wcStatus,
        slug,
        finalDescriptionHtml,
        json(updatedSelectedImages),
        json(uploadedMedia),
        publishedAt,
        publishedAt,
        draftId,
      )
      .run()

    const refreshed = await getProductDraftById(env.DB, draftId)
    if (!refreshed) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
    }
    return refreshed
  } catch (error) {
    const errorMessage =
      error instanceof HTTPException
        ? error.message
        : error instanceof Error
          ? error.message
          : 'Đẩy sản phẩm lên WooCommerce thất bại.'

    if (mediaUploadedInAttempt && latestSelectedImages && latestUploadedMedia) {
      await env.DB.prepare(
        `UPDATE wc_product_drafts
         SET status = ?,
             error_message = ?,
             source_images_json = ?,
             uploaded_media_json = ?,
             updated_at = ?
         WHERE id = ? AND status = 'PUBLISHING'`,
      )
        .bind(
          previousStatus,
          errorMessage,
          json(latestSelectedImages),
          json(latestUploadedMedia),
          nowIso(),
          draftId,
        )
        .run()
    } else {
      await env.DB.prepare(
        `UPDATE wc_product_drafts
         SET status = ?, error_message = ?, updated_at = ?
         WHERE id = ? AND status = 'PUBLISHING'`,
      )
        .bind(previousStatus, errorMessage, nowIso(), draftId)
        .run()
    }

    if (error instanceof HTTPException) {
      throw error
    }
    throw new HTTPException(502, {
      message: `Không thể đẩy sản phẩm lên WooCommerce: ${errorMessage}`,
    })
  }
}

export async function deleteProductDraft(
  db: D1Database,
  draftId: number,
): Promise<{ deleted: true; id: number }> {
  const existing = await getProductDraftById(db, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }

  if (existing.status === 'GENERATING' || existing.status === 'PUBLISHING') {
    throw new HTTPException(409, {
      message: 'Không thể xóa bản nháp khi đang sinh nội dung hoặc đang đẩy lên WooCommerce.',
    })
  }

  const result = await db
    .prepare(`DELETE FROM wc_product_drafts WHERE id = ? AND status NOT IN ('GENERATING', 'PUBLISHING')`)
    .bind(draftId)
    .run()

  if (Number(result.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Không thể xóa bản nháp sản phẩm vào lúc này.',
    })
  }

  return { deleted: true, id: draftId }
}
