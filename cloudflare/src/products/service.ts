import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'
import { getSeoSiteById } from '../seo/sites'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import type { CloudflareEnv } from '../lib/types'
import { searchGoogleShoppingPrices, type CompetitorPriceScanResult } from './pricing'
import {
  assertValidPrices,
  DEFAULT_DRAFT_LIMIT,
  mapProductDraftRowToDetail,
  mapProductDraftRowToListItem,
  MAX_DRAFT_LIMIT,
  MAX_PRODUCT_NAME_LENGTH,
  normalizeManualSlug,
  parseCategoryIds,
  parseCompetitorPricesInput,
  parseImagesInput,
  parseOptionalPrice,
  parseOptionalString,
  parsePositiveIntParam,
  parseSeoKeywordsInput,
  parseSkillOverrideInput,
  parseSpecsInput,
  parseStockStatus,
  PRODUCT_DRAFT_SELECT_COLUMNS,
  safeJsonParse,
} from './service-mappers'
import type {
  CreateProductDraftInput,
  GeneratedWooProduct,
  ListProductDraftsFilter,
  ProductDraftDbRow,
  RegenerateProductDraftInput,
  UpdateProductDraftInput,
  WcProductDraftDetail,
  WcProductDraftListItem,
} from './types'

export {
  mapProductDraftRowToDetail,
  mapProductDraftRowToListItem,
  parsePositiveIntParam,
  parseProductDraftStatusFilter,
} from './service-mappers'
export { publishProductDraft } from './publish'

export async function scanProductPrices(
  env: CloudflareEnv,
  input: {
    productName: unknown
    siteId?: unknown
    ownDomain?: unknown
    referencePrice?: unknown
    scanMode?: unknown
    excludeMarketplaces?: unknown
    trackedProductId?: unknown
  },
): Promise<CompetitorPriceScanResult> {
  const productName = parseOptionalString(input.productName, 'productName')
  if (!productName) {
    throw new HTTPException(400, { message: 'Vui lòng nhập tên sản phẩm cần quét giá.' })
  }

  let ownDomain = parseOptionalString(input.ownDomain, 'ownDomain') || null
  let ownBrandName: string | null = null
  let preferredDomains: string[] | undefined
  if (input.siteId !== undefined && input.siteId !== null && input.siteId !== '') {
    const siteId = parsePositiveIntParam(input.siteId, 'siteId')
    const site = await getSeoSiteById(env.DB, siteId)
    if (site) {
      if (!ownDomain) {
        ownDomain = site.wpSiteUrl?.trim() || site.brandProfile.domain?.trim() || null
      }
      ownBrandName = site.brandProfile.brandName?.trim() || site.name?.trim() || null
      if (site.brandProfile.competitorDomains && site.brandProfile.competitorDomains.length > 0) {
        preferredDomains = site.brandProfile.competitorDomains
      }
    }
  }

  let savedLinks: Array<{ domain: string; url: string; source: 'AUTO' | 'MANUAL' }> | undefined
  if (input.trackedProductId !== undefined && input.trackedProductId !== null && input.trackedProductId !== '') {
    const trackedId = parsePositiveIntParam(input.trackedProductId, 'trackedProductId')
    const { results } = await env.DB.prepare(
      'SELECT competitor_domain, product_url, source FROM price_competitor_links WHERE tracked_product_id = ?',
    )
      .bind(trackedId)
      .all<{ competitor_domain: string; product_url: string; source: string }>()
    if (results.length > 0) {
      savedLinks = results.map((r) => ({
        domain: r.competitor_domain,
        url: r.product_url,
        source: r.source === 'MANUAL' ? 'MANUAL' : 'AUTO',
      }))
    }
  }

  const referencePrice = parseOptionalPrice(input.referencePrice, 'Giá tham khảo')
  const scanMode = input.scanMode === 'SHOPPING_ONLY' ? 'SHOPPING_ONLY' : 'DEEP'
  const excludeMarketplaces =
    typeof input.excludeMarketplaces === 'boolean' ? input.excludeMarketplaces : true

  return searchGoogleShoppingPrices(env, {
    productName,
    ownDomain,
    ownBrandName,
    preferredDomains,
    savedLinks,
    referencePrice,
    scanMode,
    excludeMarketplaces,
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
