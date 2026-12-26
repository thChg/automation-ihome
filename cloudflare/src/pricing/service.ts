import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'
import { assertSafeExternalUrl } from '../lib/safe-fetch'
import type { CloudflareEnv } from '../lib/types'
import {
  evaluateAndCreatePriceAlert,
  resolveProductPriceAlerts,
} from '../notifications/service'
import { updateWooCommerceProductPrice } from '../products/wc-client'
import { getSeoSiteById, getSiteWooCommerceCredentials } from '../seo/sites'
import { normalizeDomain } from './competitor-aliases'
import { scanMarketPrices } from './engine'
import type {
  CompetitorDomainStatus,
  CompetitorPriceItem,
  CompetitorPriceScanResult,
  PriceScanMode,
} from './types'

export interface TrackedProductRecord {
  id: number
  siteId: number
  wcProductId: number
  name: string
  sku: string
  slug: string
  permalink: string
  imageUrl: string
  wcType: string
  wcStatus: string
  currentRegularPrice: number | null
  currentSalePrice: number | null
  monitorEnabled: boolean
  alertThresholdPct: number
  alertThresholdVnd: number
  excludeMarketplaces: boolean
  lastScannedAt: string | null
  lastMarketMinPrice: number | null
  lastMarketMedianPrice: number | null
  lastOwnDiffPct: number | null
  lastScanStatus: string
  createdAt: string
  updatedAt: string
}

export interface CompetitorLinkRecord {
  id: number
  trackedProductId: number
  competitorDomain: string
  productUrl: string
  source: 'AUTO' | 'MANUAL'
  lastStatus: string
  lastPrice: number | null
  lastRegularPrice: number | null
  lastExtractionSource: string | null
  lastCheckedAt: string | null
  updatedAt: string
}

export interface PriceScanSnapshotSummary {
  id: number
  trackedProductId: number
  triggerType: 'MANUAL' | 'SCHEDULED'
  scanMode: PriceScanMode
  ownRegularPrice: number | null
  ownSalePrice: number | null
  marketMinPrice: number | null
  marketMedianPrice: number | null
  marketMaxPrice: number | null
  validCount: number
  createdAt: string
}

export interface PriceScanSnapshotDetail extends PriceScanSnapshotSummary {
  competitorStatuses: CompetitorDomainStatus[]
  items: CompetitorPriceItem[]
  warnings: string[]
}

export interface TrackedProductDetailResult {
  product: TrackedProductRecord
  competitorDomains: string[]
  competitorLinks: CompetitorLinkRecord[]
  latestSnapshot: PriceScanSnapshotDetail | null
  history: PriceScanSnapshotSummary[]
}

interface TrackedProductDbRow {
  id: number
  site_id: number
  wc_product_id: number
  name: string
  sku: string
  slug: string
  permalink: string
  image_url: string
  wc_type: string
  wc_status: string
  current_regular_price: number | null
  current_sale_price: number | null
  monitor_enabled: number
  alert_threshold_pct: number
  alert_threshold_vnd: number
  exclude_marketplaces: number
  last_scanned_at: string | null
  last_market_min_price: number | null
  last_market_median_price: number | null
  last_own_diff_pct: number | null
  last_scan_status: string
  created_at: string
  updated_at: string
}

interface CompetitorLinkDbRow {
  id: number
  tracked_product_id: number
  competitor_domain: string
  product_url: string
  source: string
  last_status: string
  last_price: number | null
  last_regular_price: number | null
  last_extraction_source: string | null
  last_checked_at: string | null
  updated_at: string
}

interface SnapshotDbRow {
  id: number
  tracked_product_id: number
  trigger_type: string
  scan_mode: string
  own_regular_price: number | null
  own_sale_price: number | null
  market_min_price: number | null
  market_median_price: number | null
  market_max_price: number | null
  valid_count: number
  competitor_statuses_json?: string
  items_json?: string
  warnings_json?: string
  created_at: string
}

function safeJsonArray<T>(raw: string | undefined): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function mapTrackedProduct(row: TrackedProductDbRow): TrackedProductRecord {
  return {
    id: Number(row.id),
    siteId: Number(row.site_id),
    wcProductId: Number(row.wc_product_id),
    name: row.name,
    sku: row.sku,
    slug: row.slug,
    permalink: row.permalink,
    imageUrl: row.image_url,
    wcType: row.wc_type,
    wcStatus: row.wc_status,
    currentRegularPrice: row.current_regular_price === null ? null : Number(row.current_regular_price),
    currentSalePrice: row.current_sale_price === null ? null : Number(row.current_sale_price),
    monitorEnabled: Number(row.monitor_enabled) === 1,
    alertThresholdPct: Number(row.alert_threshold_pct),
    alertThresholdVnd: Number(row.alert_threshold_vnd),
    excludeMarketplaces: Number(row.exclude_marketplaces) === 1,
    lastScannedAt: row.last_scanned_at,
    lastMarketMinPrice: row.last_market_min_price === null ? null : Number(row.last_market_min_price),
    lastMarketMedianPrice:
      row.last_market_median_price === null ? null : Number(row.last_market_median_price),
    lastOwnDiffPct: row.last_own_diff_pct === null ? null : Number(row.last_own_diff_pct),
    lastScanStatus: row.last_scan_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapCompetitorLink(row: CompetitorLinkDbRow): CompetitorLinkRecord {
  return {
    id: Number(row.id),
    trackedProductId: Number(row.tracked_product_id),
    competitorDomain: row.competitor_domain,
    productUrl: row.product_url,
    source: row.source === 'MANUAL' ? 'MANUAL' : 'AUTO',
    lastStatus: row.last_status,
    lastPrice: row.last_price === null ? null : Number(row.last_price),
    lastRegularPrice: row.last_regular_price === null ? null : Number(row.last_regular_price),
    lastExtractionSource: row.last_extraction_source,
    lastCheckedAt: row.last_checked_at,
    updatedAt: row.updated_at,
  }
}

function mapSnapshotSummary(row: SnapshotDbRow): PriceScanSnapshotSummary {
  return {
    id: Number(row.id),
    trackedProductId: Number(row.tracked_product_id),
    triggerType: row.trigger_type === 'SCHEDULED' ? 'SCHEDULED' : 'MANUAL',
    scanMode: row.scan_mode === 'SHOPPING_ONLY' ? 'SHOPPING_ONLY' : 'DEEP',
    ownRegularPrice: row.own_regular_price === null ? null : Number(row.own_regular_price),
    ownSalePrice: row.own_sale_price === null ? null : Number(row.own_sale_price),
    marketMinPrice: row.market_min_price === null ? null : Number(row.market_min_price),
    marketMedianPrice: row.market_median_price === null ? null : Number(row.market_median_price),
    marketMaxPrice: row.market_max_price === null ? null : Number(row.market_max_price),
    validCount: Number(row.valid_count),
    createdAt: row.created_at,
  }
}

function computeOwnDiffPct(
  ownRegularPrice: number | null,
  ownSalePrice: number | null,
  marketMinPrice: number | null,
): number | null {
  const ownEffective = ownSalePrice ?? ownRegularPrice
  if (!ownEffective || ownEffective <= 0 || !marketMinPrice || marketMinPrice <= 0) return null
  return Number((((ownEffective - marketMinPrice) / marketMinPrice) * 100).toFixed(1))
}

export async function getTrackedProductRow(
  db: D1Database,
  id: number,
): Promise<TrackedProductDbRow | null> {
  return db
    .prepare('SELECT * FROM price_tracked_products WHERE id = ? LIMIT 1')
    .bind(id)
    .first<TrackedProductDbRow>()
}

export async function listTrackedProducts(
  db: D1Database,
  filter?: { siteId?: number; search?: string; filter?: string; limit?: number },
): Promise<TrackedProductRecord[]> {
  const conditions: string[] = []
  const bindings: unknown[] = []

  if (filter?.siteId) {
    conditions.push('site_id = ?')
    bindings.push(filter.siteId)
  }
  if (filter?.search?.trim()) {
    const q = `%${filter.search.trim()}%`
    conditions.push('(name LIKE ? OR sku LIKE ?)')
    bindings.push(q, q)
  }
  if (filter?.filter === 'overpriced') {
    conditions.push('last_own_diff_pct IS NOT NULL AND last_own_diff_pct > 0')
  } else if (filter?.filter === 'monitored') {
    conditions.push('monitor_enabled = 1')
  } else if (filter?.filter === 'never_scanned') {
    conditions.push('last_scanned_at IS NULL')
  }

  const limit = Math.max(1, Math.min(200, filter?.limit ?? 100))
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const { results } = await db
    .prepare(
      `SELECT * FROM price_tracked_products
       ${whereSql}
       ORDER BY
         CASE WHEN last_own_diff_pct IS NULL THEN 1 ELSE 0 END ASC,
         last_own_diff_pct DESC,
         updated_at DESC
       LIMIT ?`,
    )
    .bind(...bindings, limit)
    .all<TrackedProductDbRow>()

  return results.map(mapTrackedProduct)
}

export async function getTrackedProductDetail(
  db: D1Database,
  id: number,
): Promise<TrackedProductDetailResult> {
  const row = await getTrackedProductRow(db, id)
  if (!row) throw new HTTPException(404, { message: 'Không tìm thấy sản phẩm theo dõi.' })

  const [site, linksRes, latestRes, historyRes] = await Promise.all([
    getSeoSiteById(db, row.site_id),
    db
      .prepare(
        'SELECT * FROM price_competitor_links WHERE tracked_product_id = ? ORDER BY competitor_domain ASC',
      )
      .bind(id)
      .all<CompetitorLinkDbRow>(),
    db
      .prepare(
        `SELECT * FROM price_scan_snapshots
         WHERE tracked_product_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
      )
      .bind(id)
      .first<SnapshotDbRow>(),
    db
      .prepare(
        `SELECT id, tracked_product_id, trigger_type, scan_mode, own_regular_price, own_sale_price,
                market_min_price, market_median_price, market_max_price, valid_count, created_at
         FROM price_scan_snapshots
         WHERE tracked_product_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 30`,
      )
      .bind(id)
      .all<SnapshotDbRow>(),
  ])

  const latestSnapshot: PriceScanSnapshotDetail | null = latestRes
    ? {
        ...mapSnapshotSummary(latestRes),
        competitorStatuses: safeJsonArray<CompetitorDomainStatus>(
          latestRes.competitor_statuses_json,
        ),
        items: safeJsonArray<CompetitorPriceItem>(latestRes.items_json),
        warnings: safeJsonArray<string>(latestRes.warnings_json),
      }
    : null

  return {
    product: mapTrackedProduct(row),
    competitorDomains: site?.brandProfile.competitorDomains ?? [],
    competitorLinks: linksRes.results.map(mapCompetitorLink),
    latestSnapshot,
    history: historyRes.results.map(mapSnapshotSummary),
  }
}

export async function updateTrackedProductSettings(
  db: D1Database,
  id: number,
  patch: {
    monitorEnabled?: boolean
    alertThresholdPct?: number
    alertThresholdVnd?: number
    excludeMarketplaces?: boolean
  },
): Promise<TrackedProductRecord> {
  const existing = await getTrackedProductRow(db, id)
  if (!existing) throw new HTTPException(404, { message: 'Không tìm thấy sản phẩm theo dõi.' })

  const monitorEnabled =
    patch.monitorEnabled !== undefined ? (patch.monitorEnabled ? 1 : 0) : existing.monitor_enabled
  const alertThresholdPct =
    patch.alertThresholdPct !== undefined &&
    Number.isFinite(patch.alertThresholdPct) &&
    patch.alertThresholdPct >= 0
      ? Number(patch.alertThresholdPct)
      : existing.alert_threshold_pct
  const alertThresholdVnd =
    patch.alertThresholdVnd !== undefined &&
    Number.isFinite(patch.alertThresholdVnd) &&
    patch.alertThresholdVnd >= 0
      ? Math.round(patch.alertThresholdVnd)
      : existing.alert_threshold_vnd
  const excludeMarketplaces =
    patch.excludeMarketplaces !== undefined
      ? patch.excludeMarketplaces
        ? 1
        : 0
      : existing.exclude_marketplaces

  const timestamp = nowIso()
  const updated = await db
    .prepare(
      `UPDATE price_tracked_products
       SET monitor_enabled = ?, alert_threshold_pct = ?, alert_threshold_vnd = ?,
           exclude_marketplaces = ?, updated_at = ?
       WHERE id = ?
       RETURNING *`,
    )
    .bind(monitorEnabled, alertThresholdPct, alertThresholdVnd, excludeMarketplaces, timestamp, id)
    .first<TrackedProductDbRow>()

  if (!updated) throw new HTTPException(404, { message: 'Không tìm thấy sản phẩm theo dõi.' })
  return mapTrackedProduct(updated)
}

export async function upsertCompetitorLink(
  db: D1Database,
  trackedProductId: number,
  input: { competitorDomain: string; productUrl: string },
): Promise<CompetitorLinkRecord> {
  const product = await getTrackedProductRow(db, trackedProductId)
  if (!product) throw new HTTPException(404, { message: 'Không tìm thấy sản phẩm theo dõi.' })

  const domain = normalizeDomain(input.competitorDomain)
  if (!domain) {
    throw new HTTPException(400, { message: 'Tên miền đối thủ không hợp lệ.' })
  }

  const parsedUrl = assertSafeExternalUrl(input.productUrl)
  const urlHost = normalizeDomain(parsedUrl.hostname)
  if (!urlHost || (urlHost !== domain && !urlHost.endsWith(`.${domain}`))) {
    throw new HTTPException(400, {
      message: `URL phải thuộc tên miền đối thủ ${domain}.`,
    })
  }

  const timestamp = nowIso()
  const row = await db
    .prepare(
      `INSERT INTO price_competitor_links
         (tracked_product_id, competitor_domain, product_url, source, last_status, created_at, updated_at)
       VALUES (?, ?, ?, 'MANUAL', 'PENDING', ?, ?)
       ON CONFLICT(tracked_product_id, competitor_domain) DO UPDATE SET
         product_url = excluded.product_url,
         source = 'MANUAL',
         updated_at = excluded.updated_at
       RETURNING *`,
    )
    .bind(trackedProductId, domain, parsedUrl.toString(), timestamp, timestamp)
    .first<CompetitorLinkDbRow>()

  if (!row) throw new HTTPException(500, { message: 'Không thể lưu URL đối thủ.' })
  return mapCompetitorLink(row)
}

export async function deleteCompetitorLink(
  db: D1Database,
  trackedProductId: number,
  rawDomain: string,
): Promise<{ deleted: true; domain: string }> {
  const domain = normalizeDomain(rawDomain)
  if (!domain) throw new HTTPException(400, { message: 'Tên miền đối thủ không hợp lệ.' })

  await db
    .prepare(
      'DELETE FROM price_competitor_links WHERE tracked_product_id = ? AND competitor_domain = ?',
    )
    .bind(trackedProductId, domain)
    .run()

  return { deleted: true, domain }
}

export async function scanTrackedProduct(
  env: CloudflareEnv,
  trackedProductId: number,
  options: { scanMode: PriceScanMode; triggerType: 'MANUAL' | 'SCHEDULED' },
): Promise<{
  scan: CompetitorPriceScanResult
  detail: TrackedProductDetailResult
  alertCreated: boolean
}> {
  const row = await getTrackedProductRow(env.DB, trackedProductId)
  if (!row) throw new HTTPException(404, { message: 'Không tìm thấy sản phẩm theo dõi.' })

  const [site, linksRes] = await Promise.all([
    getSeoSiteById(env.DB, row.site_id),
    env.DB.prepare(
      'SELECT * FROM price_competitor_links WHERE tracked_product_id = ?',
    )
      .bind(trackedProductId)
      .all<CompetitorLinkDbRow>(),
  ])

  const savedLinks = linksRes.results.map((link) => ({
    domain: link.competitor_domain,
    url: link.product_url,
    source: (link.source === 'MANUAL' ? 'MANUAL' : 'AUTO') as 'AUTO' | 'MANUAL',
  }))

  const ownDomain = site?.wpSiteUrl?.trim() || site?.brandProfile.domain?.trim() || null
  const ownBrandName = site?.brandProfile.brandName?.trim() || site?.name?.trim() || null
  const preferredDomains = site?.brandProfile.competitorDomains ?? []
  const referencePrice = row.current_regular_price ?? row.current_sale_price

  const scan = await scanMarketPrices(env, {
    productName: row.name,
    ownDomain,
    ownBrandName,
    preferredDomains,
    savedLinks,
    referencePrice,
    scanMode: options.scanMode,
    excludeMarketplaces: Number(row.exclude_marketplaces) === 1,
  })

  const timestamp = nowIso()
  const statements: D1PreparedStatement[] = []

  // Persist discovered links without overwriting MANUAL links
  for (const discovered of scan.discoveredLinks) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO price_competitor_links (
           tracked_product_id, competitor_domain, product_url, source,
           last_status, last_price, last_regular_price, last_extraction_source,
           last_checked_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'AUTO', ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tracked_product_id, competitor_domain) DO UPDATE SET
           product_url = CASE
             WHEN price_competitor_links.source = 'MANUAL' THEN price_competitor_links.product_url
             ELSE excluded.product_url
           END,
           last_status = excluded.last_status,
           last_price = excluded.last_price,
           last_regular_price = excluded.last_regular_price,
           last_extraction_source = excluded.last_extraction_source,
           last_checked_at = excluded.last_checked_at,
           updated_at = excluded.updated_at`,
      ).bind(
        trackedProductId,
        discovered.domain,
        discovered.url,
        discovered.status,
        discovered.price,
        discovered.regularPrice ?? null,
        discovered.extractionSource ?? null,
        timestamp,
        timestamp,
        timestamp,
      ),
    )
  }

  const validItems = scan.items.filter((item) => item.included)
  const diffPct = computeOwnDiffPct(
    row.current_regular_price,
    row.current_sale_price,
    scan.lowestValidPrice,
  )
  const scanStatus = validItems.length > 0 ? 'OK' : 'NO_DATA'

  statements.push(
    env.DB.prepare(
      `INSERT INTO price_scan_snapshots (
         tracked_product_id, site_id, trigger_type, scan_mode,
         own_regular_price, own_sale_price, market_min_price, market_median_price, market_max_price,
         valid_count, competitor_statuses_json, items_json, warnings_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      trackedProductId,
      row.site_id,
      options.triggerType,
      scan.scanMode,
      row.current_regular_price,
      row.current_sale_price,
      scan.lowestValidPrice,
      scan.marketMedianPrice,
      scan.highestValidPrice,
      validItems.length,
      json(scan.competitorStatuses),
      json(scan.items),
      json(scan.warnings),
      timestamp,
    ),
  )

  statements.push(
    env.DB.prepare(
      `UPDATE price_tracked_products
       SET last_scanned_at = ?, last_market_min_price = ?, last_market_median_price = ?,
           last_own_diff_pct = ?, last_scan_status = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      timestamp,
      scan.lowestValidPrice,
      scan.marketMedianPrice,
      diffPct,
      scanStatus,
      timestamp,
      trackedProductId,
    ),
  )

  await env.DB.batch(statements)

  const lowestItem = validItems.reduce<CompetitorPriceItem | null>(
    (best, cur) => (!best || cur.price < best.price ? cur : best),
    null,
  )

  const alertRes = await evaluateAndCreatePriceAlert(env.DB, {
    siteId: row.site_id,
    trackedProductId,
    productName: row.name,
    ownRegularPrice: row.current_regular_price,
    ownSalePrice: row.current_sale_price,
    marketMinPrice: scan.lowestValidPrice,
    lowestCompetitorName: lowestItem?.source ?? null,
    thresholdPct: Number(row.alert_threshold_pct),
    thresholdVnd: Number(row.alert_threshold_vnd),
  })

  const detail = await getTrackedProductDetail(env.DB, trackedProductId)
  return { scan, detail, alertCreated: alertRes.created }
}

export async function applyTrackedProductPrice(
  env: CloudflareEnv,
  trackedProductId: number,
  input: { regularPrice: number; salePrice: number | null },
): Promise<TrackedProductRecord> {
  const row = await getTrackedProductRow(env.DB, trackedProductId)
  if (!row) throw new HTTPException(404, { message: 'Không tìm thấy sản phẩm theo dõi.' })

  if (row.wc_type !== 'simple') {
    throw new HTTPException(400, {
      message: 'Hiện chỉ hỗ trợ cập nhật giá trực tiếp cho sản phẩm đơn giản (simple). Sản phẩm biến thể cần cập nhật trực tiếp trên WooCommerce.',
    })
  }

  const wcCreds = await getSiteWooCommerceCredentials(env, row.site_id)
  if (!wcCreds) {
    throw new HTTPException(400, {
      message: 'Website này chưa kết nối WooCommerce REST API v3.',
    })
  }

  const updatedRemote = await updateWooCommerceProductPrice(wcCreds, row.wc_product_id, input)
  const newDiffPct = computeOwnDiffPct(
    updatedRemote.regularPrice,
    updatedRemote.salePrice,
    row.last_market_min_price,
  )
  const timestamp = nowIso()

  const updatedRow = await env.DB.prepare(
    `UPDATE price_tracked_products
     SET current_regular_price = ?, current_sale_price = ?, last_own_diff_pct = ?, updated_at = ?
     WHERE id = ?
     RETURNING *`,
  )
    .bind(updatedRemote.regularPrice, updatedRemote.salePrice, newDiffPct, timestamp, trackedProductId)
    .first<TrackedProductDbRow>()

  await resolveProductPriceAlerts(env.DB, trackedProductId)

  if (!updatedRow) throw new HTTPException(500, { message: 'Không thể cập nhật trạng thái giá trong D1.' })
  return mapTrackedProduct(updatedRow)
}
