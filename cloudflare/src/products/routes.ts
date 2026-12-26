import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../lib/auth'
import { parseId } from '../lib/db'
import { readJson } from '../lib/http'
import type { JsonRecord } from '../lib/types'
import { scrapeProductSourceUrl } from './scraper'
import {
  createProductDraft,
  deleteProductDraft,
  getProductDraftById,
  listProductDrafts,
  parsePositiveIntParam,
  parseProductDraftStatusFilter,
  publishProductDraft,
  regenerateProductDraft,
  scanProductPrices,
  updateProductDraft,
} from './service'

async function readOptionalJson(context: Context<AppEnv>): Promise<JsonRecord> {
  const raw = await context.req.text()
  if (!raw.trim()) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new HTTPException(400, { message: 'Dữ liệu JSON không hợp lệ.' })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HTTPException(400, { message: 'Request body phải là đối tượng JSON.' })
  }
  return parsed as JsonRecord
}

export const productsRoutes = new Hono<AppEnv>()

productsRoutes.post('/scrape-url', async (context) => {
  const body = await readJson(context)
  const url = typeof body.url === 'string' ? body.url.trim() : ''
  if (!url) {
    throw new HTTPException(400, { message: 'Vui lòng nhập URL sản phẩm cần quét.' })
  }
  const scraped = await scrapeProductSourceUrl(url)
  return context.json(scraped)
})

productsRoutes.post('/scan-prices', async (context) => {
  const body = await readJson(context)
  const result = await scanProductPrices(context.env, {
    productName: body.productName,
    siteId: body.siteId,
    ownDomain: body.ownDomain,
    referencePrice: body.referencePrice,
    scanMode: body.scanMode,
    excludeMarketplaces: body.excludeMarketplaces,
    trackedProductId: body.trackedProductId,
  })
  return context.json(result)
})

productsRoutes.get('/drafts', async (context) => {
  const siteIdRaw = context.req.query('siteId')
  const statusRaw = context.req.query('status')
  const limitRaw = context.req.query('limit')

  const siteId =
    siteIdRaw !== undefined && siteIdRaw.trim() !== ''
      ? parsePositiveIntParam(siteIdRaw, 'siteId')
      : undefined
  const status =
    statusRaw !== undefined && statusRaw.trim() !== ''
      ? parseProductDraftStatusFilter(statusRaw)
      : undefined
  const limit =
    limitRaw !== undefined && limitRaw.trim() !== ''
      ? parsePositiveIntParam(limitRaw, 'limit')
      : undefined

  const drafts = await listProductDrafts(context.env.DB, { siteId, status, limit })
  return context.json(drafts)
})

productsRoutes.get('/drafts/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp sản phẩm không hợp lệ.' })
  const draft = await getProductDraftById(context.env.DB, id)
  if (!draft) throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  return context.json(draft)
})

productsRoutes.post('/drafts', async (context) => {
  const body = await readJson(context)
  const created = await createProductDraft(context.env, context.get('user').id, {
    siteId: body.siteId,
    name: body.name,
    productName: body.productName,
    sourceUrl: body.sourceUrl,
    sourceContent: body.sourceContent,
    specs: body.specs,
    sourceSpecs: body.sourceSpecs,
    selectedImages: body.selectedImages,
    sourceImages: body.sourceImages,
    featuredImage: body.featuredImage,
    competitorPrices: body.competitorPrices,
    regularPrice: body.regularPrice,
    salePrice: body.salePrice,
    sku: body.sku,
    categoryIds: body.categoryIds,
    stockStatus: body.stockStatus,
    insertInlineImages: body.insertInlineImages,
    skillOverride: body.skillOverride,
  })
  return context.json(created, 201)
})

productsRoutes.patch('/drafts/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp sản phẩm không hợp lệ.' })
  const body = await readJson(context)
  const updated = await updateProductDraft(context.env.DB, id, {
    name: body.name,
    productName: body.productName,
    sku: body.sku,
    regularPrice: body.regularPrice,
    salePrice: body.salePrice,
    stockStatus: body.stockStatus,
    categoryIds: body.categoryIds,
    specs: body.specs,
    selectedImages: body.selectedImages,
    featuredImage: body.featuredImage,
    insertInlineImages: body.insertInlineImages,
    shortDescriptionHtml: body.shortDescriptionHtml,
    descriptionHtml: body.descriptionHtml,
    focusKeyword: body.focusKeyword,
    seoTitle: body.seoTitle,
    metaDescription: body.metaDescription,
    seoKeywords: body.seoKeywords,
    slug: body.slug,
    competitorPrices: body.competitorPrices,
    sourceUrl: body.sourceUrl,
    sourceContent: body.sourceContent,
  })
  return context.json(updated)
})

productsRoutes.post('/drafts/:id/regenerate', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp sản phẩm không hợp lệ.' })
  const body = await readOptionalJson(context)
  const updated = await regenerateProductDraft(context.env, id, {
    instruction: body.instruction,
    skillOverride: body.skillOverride,
  })
  return context.json(updated)
})

productsRoutes.post('/drafts/:id/publish', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp sản phẩm không hợp lệ.' })
  const body = await readOptionalJson(context)
  const published = await publishProductDraft(context.env, id, {
    status: body.status,
    publicationMode: body.publicationMode,
  })
  return context.json(published)
})

productsRoutes.delete('/drafts/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp sản phẩm không hợp lệ.' })
  const result = await deleteProductDraft(context.env.DB, id)
  return context.json(result)
})
