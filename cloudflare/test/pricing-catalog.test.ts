import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { syncSiteWooCommerceProducts } from '../src/pricing/catalog'
import {
  listWooCommerceProducts,
  updateWooCommerceProductPrice,
} from '../src/products/wc-client'
import { saveSiteWooCommerceCredentials } from '../src/seo/sites'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: { create: async () => ({ id: 'wf-draft' }) },
    WC_PRODUCT_WORKFLOW: { create: async () => ({ id: 'wf-wc-product' }) },
    PRICE_MONITOR_WORKFLOW: { create: async () => ({ id: 'wf-price-monitor' }) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
  } as unknown as CloudflareEnv
}

const CREDS = {
  siteUrl: 'https://ihomestore.vn',
  consumerKey: 'ck_test',
  consumerSecret: 'cs_test',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('updateWooCommerceProductPrice', () => {
  it('sends PUT with strictly regular_price and sale_price only', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 42,
          regular_price: '16990000',
          sale_price: '13890000',
          permalink: 'https://ihomestore.vn/san-pham/ecovacs-t90',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await updateWooCommerceProductPrice(CREDS, 42, {
      regularPrice: 16_990_000,
      salePrice: 13_890_000,
    })

    expect(result).toEqual({
      id: 42,
      regularPrice: 16_990_000,
      salePrice: 13_890_000,
      permalink: 'https://ihomestore.vn/san-pham/ecovacs-t90',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://ihomestore.vn/wp-json/wc/v3/products/42')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({
      regular_price: '16990000',
      sale_price: '13890000',
    })
  })

  it('clears sale_price with empty string when salePrice is null', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 42,
          regular_price: '16990000',
          sale_price: '',
          permalink: 'https://ihomestore.vn/san-pham/ecovacs-t90',
        }),
        { status: 200 },
      ),
    )

    await updateWooCommerceProductPrice(CREDS, 42, {
      regularPrice: 16_990_000,
      salePrice: null,
    })
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      regular_price: '16990000',
      sale_price: '',
    })
  })

  it('rejects invalid prices (regularPrice <= 0 or salePrice >= regularPrice) with HTTP 400', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(
      updateWooCommerceProductPrice(CREDS, 42, { regularPrice: 0, salePrice: null }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
    await expect(
      updateWooCommerceProductPrice(CREDS, 42, { regularPrice: 10_000_000, salePrice: 10_000_000 }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
    await expect(
      updateWooCommerceProductPrice(CREDS, 42, { regularPrice: 10_000_000, salePrice: 12_000_000 }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('listWooCommerceProducts & syncSiteWooCommerceProducts', () => {
  it('paginates across 2 pages and preserves monitor settings & manual competitor links on re-sync', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)
    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
      VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', '{}', 1, 'ACTIVE', 1)
    `).run()
    await saveSiteWooCommerceCredentials(env, 1, CREDS)

    // Pre-seed product 101 with user monitor settings and manual competitor link
    sqlite.prepare(`
      INSERT INTO price_tracked_products (site_id, wc_product_id, name, current_regular_price, current_sale_price, monitor_enabled, alert_threshold_pct)
      VALUES (1, 101, 'Old Name', 15000000, 14000000, 1, 8.5)
    `).run()
    sqlite.prepare(`
      INSERT INTO price_competitor_links (tracked_product_id, competitor_domain, product_url, source)
      VALUES (1, 'cellphones.com.vn', 'https://cellphones.com.vn/p101.html', 'MANUAL')
    `).run()

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('page=1')) {
        return new Response(
          JSON.stringify([
            {
              id: 101,
              name: 'Ecovacs T90 Pro Omni (Updated)',
              slug: 'ecovacs-t90-pro-omni',
              sku: 'T90-PRO',
              permalink: 'https://ihomestore.vn/san-pham/t90',
              type: 'simple',
              status: 'publish',
              regular_price: '28900000',
              sale_price: '16290000',
              images: [{ src: 'https://ihomestore.vn/img/t90.jpg' }],
            },
          ]),
          {
            status: 200,
            headers: { 'x-wp-total': '2', 'x-wp-totalpages': '2' },
          },
        )
      }
      return new Response(
        JSON.stringify([
          {
            id: 102,
            name: 'Rapido R6S',
            slug: 'rapido-r6s',
            sku: 'R6S',
            permalink: 'https://ihomestore.vn/san-pham/r6s',
            type: 'simple',
            status: 'publish',
            regular_price: '11176000',
            sale_price: '9676000',
            images: [],
          },
        ]),
        {
          status: 200,
          headers: { 'x-wp-total': '2', 'x-wp-totalpages': '2' },
        },
      )
    })

    const directPage = await listWooCommerceProducts(CREDS, { page: 1, perPage: 1 })
    expect(directPage.total).toBe(2)
    expect(directPage.totalPages).toBe(2)
    expect(directPage.items[0].regularPrice).toBe(28_900_000)

    const summary = await syncSiteWooCommerceProducts(env, 1)
    expect(summary).toEqual({
      synced: 2,
      created: 1,
      updated: 1,
      totalRemote: 2,
    })

    const row101 = sqlite
      .prepare('SELECT name, current_regular_price, current_sale_price, monitor_enabled, alert_threshold_pct FROM price_tracked_products WHERE wc_product_id = 101')
      .get() as Record<string, unknown>
    expect(row101.name).toBe('Ecovacs T90 Pro Omni (Updated)')
    expect(row101.current_regular_price).toBe(28_900_000)
    expect(row101.current_sale_price).toBe(16_290_000)
    expect(row101.monitor_enabled).toBe(1)
    expect(row101.alert_threshold_pct).toBe(8.5)

    const link = sqlite
      .prepare('SELECT product_url, source FROM price_competitor_links WHERE tracked_product_id = 1')
      .get() as Record<string, unknown>
    expect(link).toEqual({
      product_url: 'https://cellphones.com.vn/p101.html',
      source: 'MANUAL',
    })
  })
})
