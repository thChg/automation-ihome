import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../lib/auth'
import { parseId } from '../lib/db'
import { readJson } from '../lib/http'
import { syncSiteWooCommerceProducts } from './catalog'
import {
  getPriceMonitorSchedule,
  savePriceMonitorSchedule,
  triggerPriceMonitorNow,
} from './schedule'
import {
  applyTrackedProductPrice,
  deleteCompetitorLink,
  getTrackedProductDetail,
  listTrackedProducts,
  scanTrackedProduct,
  updateTrackedProductSettings,
  upsertCompetitorLink,
} from './service'
import type { PriceScanMode } from './types'

export const pricingRoutes = new Hono<AppEnv>()

pricingRoutes.get('/products', async (context) => {
  const siteIdRaw = context.req.query('siteId')
  const siteId = siteIdRaw ? parseId(siteIdRaw) ?? undefined : undefined
  const search = context.req.query('search')
  const filter = context.req.query('filter')
  const limitRaw = context.req.query('limit')
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined

  const items = await listTrackedProducts(context.env.DB, {
    siteId,
    search,
    filter,
    ...(limit && Number.isFinite(limit) ? { limit } : {}),
  })
  return context.json(items)
})

pricingRoutes.post('/products/sync', async (context) => {
  const body = await readJson(context)
  const siteId = parseId(String(body.siteId ?? ''))
  if (!siteId) throw new HTTPException(400, { message: 'siteId không hợp lệ.' })
  const result = await syncSiteWooCommerceProducts(context.env, siteId)
  return context.json(result)
})

pricingRoutes.get('/products/:id/detail', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID sản phẩm không hợp lệ.' })
  const detail = await getTrackedProductDetail(context.env.DB, id)
  return context.json(detail)
})

pricingRoutes.patch('/products/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID sản phẩm không hợp lệ.' })
  const body = await readJson(context)
  const updated = await updateTrackedProductSettings(context.env.DB, id, {
    monitorEnabled: typeof body.monitorEnabled === 'boolean' ? body.monitorEnabled : undefined,
    alertThresholdPct:
      typeof body.alertThresholdPct === 'number' ? body.alertThresholdPct : undefined,
    alertThresholdVnd:
      typeof body.alertThresholdVnd === 'number' ? body.alertThresholdVnd : undefined,
    excludeMarketplaces:
      typeof body.excludeMarketplaces === 'boolean' ? body.excludeMarketplaces : undefined,
  })
  return context.json(updated)
})

pricingRoutes.post('/products/:id/scan', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID sản phẩm không hợp lệ.' })
  const raw = await context.req.text()
  let scanMode: PriceScanMode = 'DEEP'
  if (raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as { scanMode?: unknown }
      if (parsed?.scanMode === 'SHOPPING_ONLY') scanMode = 'SHOPPING_ONLY'
    } catch {
      throw new HTTPException(400, { message: 'Dữ liệu JSON không hợp lệ.' })
    }
  }
  const result = await scanTrackedProduct(context.env, id, {
    scanMode,
    triggerType: 'MANUAL',
  })
  return context.json(result)
})

pricingRoutes.put('/products/:id/competitor-links', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID sản phẩm không hợp lệ.' })
  const body = await readJson(context)
  const competitorDomain =
    typeof body.competitorDomain === 'string' ? body.competitorDomain.trim() : ''
  const productUrl = typeof body.productUrl === 'string' ? body.productUrl.trim() : ''
  if (!competitorDomain || !productUrl) {
    throw new HTTPException(400, { message: 'Vui lòng nhập tên miền đối thủ và URL sản phẩm.' })
  }
  const saved = await upsertCompetitorLink(context.env.DB, id, {
    competitorDomain,
    productUrl,
  })
  return context.json(saved)
})

pricingRoutes.delete('/products/:id/competitor-links/:domain', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID sản phẩm không hợp lệ.' })
  const domain = decodeURIComponent(context.req.param('domain') || '')
  const result = await deleteCompetitorLink(context.env.DB, id, domain)
  return context.json(result)
})

pricingRoutes.post('/products/:id/apply-price', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID sản phẩm không hợp lệ.' })
  const body = await readJson(context)
  const regularPrice = Number(body.regularPrice)
  const salePrice =
    body.salePrice === null || body.salePrice === undefined || body.salePrice === ''
      ? null
      : Number(body.salePrice)
  if (!Number.isFinite(regularPrice) || regularPrice <= 0) {
    throw new HTTPException(400, { message: 'Giá gốc không hợp lệ.' })
  }
  if (salePrice !== null && (!Number.isFinite(salePrice) || salePrice <= 0)) {
    throw new HTTPException(400, { message: 'Giá bán không hợp lệ.' })
  }
  const updated = await applyTrackedProductPrice(context.env, id, {
    regularPrice,
    salePrice,
  })
  return context.json(updated)
})

pricingRoutes.get('/schedule', async (context) => {
  const siteId = parseId(context.req.query('siteId') || '')
  if (!siteId) throw new HTTPException(400, { message: 'siteId không hợp lệ.' })
  const schedule = await getPriceMonitorSchedule(context.env.DB, siteId)
  return context.json(schedule)
})

pricingRoutes.put('/schedule', async (context) => {
  const body = await readJson(context)
  const siteId = parseId(String(body.siteId ?? ''))
  if (!siteId) throw new HTTPException(400, { message: 'siteId không hợp lệ.' })
  const cronExpression = typeof body.cronExpression === 'string' ? body.cronExpression : ''
  if (!cronExpression.trim()) {
    throw new HTTPException(400, { message: 'Biểu thức cron là bắt buộc.' })
  }
  const saved = await savePriceMonitorSchedule(context.env.DB, {
    siteId,
    enabled: Boolean(body.enabled),
    cronExpression,
    timezone: typeof body.timezone === 'string' ? body.timezone : undefined,
    defaultThresholdPct:
      typeof body.defaultThresholdPct === 'number' ? body.defaultThresholdPct : undefined,
    defaultThresholdVnd:
      typeof body.defaultThresholdVnd === 'number' ? body.defaultThresholdVnd : undefined,
    excludeMarketplaces:
      typeof body.excludeMarketplaces === 'boolean' ? body.excludeMarketplaces : undefined,
    maxProductsPerRun:
      typeof body.maxProductsPerRun === 'number' ? body.maxProductsPerRun : undefined,
  })
  return context.json(saved)
})

pricingRoutes.post('/schedule/run-now', async (context) => {
  const body = await readJson(context)
  const siteId = parseId(String(body.siteId ?? ''))
  if (!siteId) throw new HTTPException(400, { message: 'siteId không hợp lệ.' })
  const result = await triggerPriceMonitorNow(context.env, siteId)
  return context.json(result)
})
