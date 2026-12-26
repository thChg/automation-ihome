import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../lib/db'
import type { CloudflareEnv } from '../lib/types'
import { listWooCommerceProducts } from '../products/wc-client'
import { getSeoSiteById, getSiteWooCommerceCredentials } from '../seo/sites'

export interface SyncCatalogResult {
  synced: number
  created: number
  updated: number
  totalRemote: number
}

export async function syncSiteWooCommerceProducts(
  env: CloudflareEnv,
  siteId: number,
  options?: { maxPages?: number },
): Promise<SyncCatalogResult> {
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website.' })
  }

  const wcCreds = await getSiteWooCommerceCredentials(env, siteId)
  if (!wcCreds) {
    throw new HTTPException(400, {
      message: 'Website này chưa kết nối WooCommerce REST API v3. Vui lòng cấu hình trong trang Tích hợp.',
    })
  }

  const maxPages = Math.max(1, Math.min(20, options?.maxPages ?? 10))
  const existingRows = await env.DB.prepare(
    'SELECT wc_product_id FROM price_tracked_products WHERE site_id = ?',
  )
    .bind(siteId)
    .all<{ wc_product_id: number }>()
  const existingIds = new Set(existingRows.results.map((r) => Number(r.wc_product_id)))

  const timestamp = nowIso()
  let synced = 0
  let created = 0
  let updated = 0
  let totalRemote = 0
  let totalPages = 1

  for (let page = 1; page <= Math.min(totalPages, maxPages); page += 1) {
    const res = await listWooCommerceProducts(wcCreds, { page, perPage: 50, status: 'publish' })
    totalRemote = res.total
    totalPages = Math.max(1, res.totalPages)
    if (res.items.length === 0) break

    const statements = res.items.map((item) => {
      if (existingIds.has(item.id)) {
        updated += 1
      } else {
        created += 1
        existingIds.add(item.id)
      }
      synced += 1
      return env.DB.prepare(`
        INSERT INTO price_tracked_products (
          site_id, wc_product_id, name, sku, slug, permalink, image_url,
          wc_type, wc_status, current_regular_price, current_sale_price,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(site_id, wc_product_id) DO UPDATE SET
          name = excluded.name,
          sku = excluded.sku,
          slug = excluded.slug,
          permalink = excluded.permalink,
          image_url = excluded.image_url,
          wc_type = excluded.wc_type,
          wc_status = excluded.wc_status,
          current_regular_price = excluded.current_regular_price,
          current_sale_price = excluded.current_sale_price,
          updated_at = excluded.updated_at
      `).bind(
        siteId,
        item.id,
        item.name,
        item.sku,
        item.slug,
        item.permalink,
        item.imageUrl,
        item.type,
        item.status,
        item.regularPrice,
        item.salePrice,
        timestamp,
        timestamp,
      )
    })

    await env.DB.batch(statements)
  }

  return { synced, created, updated, totalRemote }
}
