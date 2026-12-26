import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import type { CloudflareEnv } from '../src/lib/types'
import { listNotifications } from '../src/notifications/service'
import { saveSiteWooCommerceCredentials } from '../src/seo/sites'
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
    SERPER_API_KEY: 'test-serper-key',
  } as unknown as CloudflareEnv
}

async function setupPricingTest() {
  const { db, sqlite } = createTestD1()
  const env = makeEnv(db)
  sqlite.prepare(`
    INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
    VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', ?, 1, 'ACTIVE', 1)
  `).run(
    JSON.stringify({
      brandName: 'iHome Store',
      domain: 'ihomestore.vn',
      competitorDomains: ['cellphones.com.vn', 'xlap.vn'],
    }),
  )
  await saveSiteWooCommerceCredentials(env, 1, {
    siteUrl: 'https://ihomestore.vn',
    consumerKey: 'ck_test',
    consumerSecret: 'cs_test',
  })

  sqlite.prepare(`
    INSERT INTO price_tracked_products (
      id, site_id, wc_product_id, name, sku, slug, permalink, wc_type, wc_status,
      current_regular_price, current_sale_price, monitor_enabled, alert_threshold_pct, alert_threshold_vnd
    ) VALUES
      (1, 1, 501, 'Rapido R6S', 'R6S', 'rapido-r6s', 'https://ihomestore.vn/r6s', 'simple', 'publish', 11176000, 9676000, 1, 5, 300000),
      (2, 1, 502, 'Ecovacs Variable', 'VAR1', 'var-1', 'https://ihomestore.vn/var', 'variable', 'publish', 20000000, 18000000, 0, 5, 300000)
  `).run()

  const token = await createSessionToken(
    { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
    env.JWT_SECRET,
  )
  const cookie = `${SESSION_COOKIE}=${token}`

  const authedRequest = (reqPath: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json')
    }
    return api.fetch(new Request(`http://localhost${reqPath}`, { ...init, headers }), env)
  }

  return { db, sqlite, env, authedRequest }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Pricing routes & competitor URL memory', () => {
  it('validates manual competitor link URL and hostname match', async () => {
    const { authedRequest } = await setupPricingTest()

    const badHostRes = await authedRequest('/api/automation/pricing/products/1/competitor-links', {
      method: 'PUT',
      body: JSON.stringify({
        competitorDomain: 'cellphones.com.vn',
        productUrl: 'https://xlap.vn/wrong-domain',
      }),
    })
    expect(badHostRes.status).toBe(400)

    const ssrfRes = await authedRequest('/api/automation/pricing/products/1/competitor-links', {
      method: 'PUT',
      body: JSON.stringify({
        competitorDomain: '127.0.0.1',
        productUrl: 'http://127.0.0.1/secret',
      }),
    })
    expect(ssrfRes.status).toBe(400)

    const okRes = await authedRequest('/api/automation/pricing/products/1/competitor-links', {
      method: 'PUT',
      body: JSON.stringify({
        competitorDomain: 'cellphones.com.vn',
        productUrl: 'https://cellphones.com.vn/rapido-r6s.html',
      }),
    })
    expect(okRes.status).toBe(200)
    const link = (await okRes.json()) as { competitorDomain: string; source: string; productUrl: string }
    expect(link).toMatchObject({
      competitorDomain: 'cellphones.com.vn',
      source: 'MANUAL',
      productUrl: 'https://cellphones.com.vn/rapido-r6s.html',
    })
  })

  it('scans tracked product, preserves MANUAL links while saving AUTO links, and triggers price alert', async () => {
    const { db, sqlite, authedRequest } = await setupPricingTest()

    // Seed manual link for cellphones.com.vn
    await authedRequest('/api/automation/pricing/products/1/competitor-links', {
      method: 'PUT',
      body: JSON.stringify({
        competitorDomain: 'cellphones.com.vn',
        productUrl: 'https://cellphones.com.vn/manual-r6s.html',
      }),
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(
          JSON.stringify({
            shopping: [
              { title: 'Rapido R6S', source: 'Vua Thiết Bị', price: '5.140.000 ₫', link: '' },
            ],
          }),
          { status: 200 },
        )
      }
      if (url === 'https://google.serper.dev/search') {
        return new Response(
          JSON.stringify({
            organic: [
              { title: 'Rapido R6S chính hãng', link: 'https://xlap.vn/rapido-r6s', snippet: 'Giá 5.200.000đ' },
            ],
          }),
          { status: 200 },
        )
      }
      if (url === 'https://cellphones.com.vn/manual-r6s.html') {
        return new Response(
          `<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":5490000,"priceCurrency":"VND"}}</script>`,
          { status: 200 },
        )
      }
      if (url === 'https://xlap.vn/rapido-r6s') {
        return new Response(
          `<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":5200000,"priceCurrency":"VND"}}</script>`,
          { status: 200 },
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const scanRes = await authedRequest('/api/automation/pricing/products/1/scan', {
      method: 'POST',
      body: JSON.stringify({ scanMode: 'DEEP' }),
    })
    expect(scanRes.status).toBe(200)

    const links = sqlite
      .prepare('SELECT competitor_domain, product_url, source, last_price FROM price_competitor_links WHERE tracked_product_id = 1 ORDER BY competitor_domain')
      .all() as Array<{ competitor_domain: string; product_url: string; source: string; last_price: number }>

    expect(links).toEqual([
      {
        competitor_domain: 'cellphones.com.vn',
        product_url: 'https://cellphones.com.vn/manual-r6s.html',
        source: 'MANUAL',
        last_price: 5_490_000,
      },
      {
        competitor_domain: 'xlap.vn',
        product_url: 'https://xlap.vn/rapido-r6s',
        source: 'AUTO',
        last_price: 5_200_000,
      },
    ])

    const alerts = await listNotifications(db, { unreadOnly: true })
    expect(alerts.unreadCount).toBe(1)
    expect(alerts.items[0].severity).toBe('CRITICAL')

    // Overpriced filter returns product 1
    const overRes = await authedRequest('/api/automation/pricing/products?siteId=1&filter=overpriced')
    expect(overRes.status).toBe(200)
    const overList = (await overRes.json()) as Array<{ id: number; lastOwnDiffPct: number }>
    expect(overList).toHaveLength(1)
    expect(overList[0].id).toBe(1)
    expect(overList[0].lastOwnDiffPct).toBeGreaterThan(80)

    // Apply price rejects variable product (id=2)
    const varRes = await authedRequest('/api/automation/pricing/products/2/apply-price', {
      method: 'POST',
      body: JSON.stringify({ regularPrice: 18_000_000, salePrice: 15_000_000 }),
    })
    expect(varRes.status).toBe(400)

    // Apply price updates simple product (id=1) and resolves its alert
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 501,
          regular_price: '7990000',
          sale_price: '5190000',
          permalink: 'https://ihomestore.vn/r6s',
        }),
        { status: 200 },
      ),
    )
    const applyRes = await authedRequest('/api/automation/pricing/products/1/apply-price', {
      method: 'POST',
      body: JSON.stringify({ regularPrice: 7_990_000, salePrice: 5_190_000 }),
    })
    expect(applyRes.status).toBe(200)
    expect((await listNotifications(db, { unreadOnly: true })).unreadCount).toBe(0)
  })
})
