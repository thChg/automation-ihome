import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import { integrationCredentials, saveIntegration } from '../src/integrations/service'
import type { CloudflareEnv } from '../src/lib/types'
import {
  renderPageWithCloudflareBrowser,
  resolveBrowserRenderingCredentials,
} from '../src/pricing/browser-rendering'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database, overrides: Partial<CloudflareEnv> = {}): CloudflareEnv {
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
    ...overrides,
  } as unknown as CloudflareEnv
}

async function setupAuthedTest(overrides: Partial<CloudflareEnv> = {}) {
  const { db, sqlite } = createTestD1()
  const env = makeEnv(db, overrides)
  const token = await createSessionToken(
    { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
    env.JWT_SECRET,
  )
  const cookie = `${SESSION_COOKIE}=${token}`

  sqlite.prepare(`
    INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
    VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', '{}', 1, 'ACTIVE', 1)
  `).run()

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

describe('Migration 0009_market_price_research.sql', () => {
  it('creates all 5 pricing/notification tables and enforces UNIQUE constraints', () => {
    const { sqlite } = createTestD1()
    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
      VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', '{}', 1, 'ACTIVE', 1)
    `).run()

    const tables = sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all() as Array<{ name: string }>
    const tableNames = tables.map((t) => t.name)

    expect(tableNames).toContain('price_tracked_products')
    expect(tableNames).toContain('price_competitor_links')
    expect(tableNames).toContain('price_scan_snapshots')
    expect(tableNames).toContain('system_notifications')
    expect(tableNames).toContain('price_monitor_schedules')

    // UNIQUE(site_id, wc_product_id)
    sqlite.prepare(`
      INSERT INTO price_tracked_products (site_id, wc_product_id, name) VALUES (1, 100, 'Ecovacs T90')
    `).run()
    expect(() =>
      sqlite.prepare(`
        INSERT INTO price_tracked_products (site_id, wc_product_id, name) VALUES (1, 100, 'Duplicate')
      `).run(),
    ).toThrow(/UNIQUE/i)

    // UNIQUE(tracked_product_id, competitor_domain)
    sqlite.prepare(`
      INSERT INTO price_competitor_links (tracked_product_id, competitor_domain, product_url, source)
      VALUES (1, 'cellphones.com.vn', 'https://cellphones.com.vn/t90.html', 'MANUAL')
    `).run()
    expect(() =>
      sqlite.prepare(`
        INSERT INTO price_competitor_links (tracked_product_id, competitor_domain, product_url, source)
        VALUES (1, 'cellphones.com.vn', 'https://cellphones.com.vn/t90-2.html', 'AUTO')
      `).run(),
    ).toThrow(/UNIQUE/i)

    // UNIQUE(dedupe_key) on system_notifications
    sqlite.prepare(`
      INSERT INTO system_notifications (site_id, category, severity, title, message, dedupe_key)
      VALUES (1, 'PRICE_ALERT', 'WARNING', 'Alert', 'Body', 'price-alert:1:2026-12-26:1000000')
    `).run()
    expect(() =>
      sqlite.prepare(`
        INSERT INTO system_notifications (site_id, category, severity, title, message, dedupe_key)
        VALUES (1, 'PRICE_ALERT', 'WARNING', 'Alert 2', 'Body 2', 'price-alert:1:2026-12-26:1000000')
      `).run(),
    ).toThrow(/UNIQUE/i)

    // UNIQUE(site_id) on price_monitor_schedules
    sqlite.prepare(`
      INSERT INTO price_monitor_schedules (site_id, enabled, cron_expression) VALUES (1, 1, '0 8 * * *')
    `).run()
    expect(() =>
      sqlite.prepare(`
        INSERT INTO price_monitor_schedules (site_id, enabled, cron_expression) VALUES (1, 0, '0 9 * * *')
      `).run(),
    ).toThrow(/UNIQUE/i)
  })
})

describe('BROWSER_RENDERING integration routes', () => {
  it('saves encrypted credentials with masked hint and clears credentials on disconnect', async () => {
    const { env, authedRequest } = await setupAuthedTest()
    const rawToken = 'cfut_super_secret_token_987654'

    const saveRes = await authedRequest('/api/automation/integrations/browser-rendering', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'b8b8989adf680bd0d3200f810ae515e7',
        apiToken: rawToken,
      }),
    })
    expect(saveRes.status).toBe(200)
    const saved = (await saveRes.json()) as {
      connected: boolean
      config: { accountId: string; tokenHint: string }
    }
    expect(saved.connected).toBe(true)
    expect(saved.config.accountId).toBe('b8b8989adf680bd0d3200f810ae515e7')
    expect(saved.config.tokenHint).toBe('cfut...7654')
    expect(JSON.stringify(saved)).not.toContain(rawToken)

    const decrypted = await integrationCredentials<{ accountId: string; apiToken: string }>(
      env,
      'BROWSER_RENDERING',
    )
    expect(decrypted).toEqual({
      accountId: 'b8b8989adf680bd0d3200f810ae515e7',
      apiToken: rawToken,
    })

    const discRes = await authedRequest(
      '/api/automation/integrations/browser-rendering/disconnect',
      { method: 'PATCH' },
    )
    expect(discRes.status).toBe(200)
    const discBody = (await discRes.json()) as { connected: boolean; status: string }
    expect(discBody.connected).toBe(false)
    expect(discBody.status).toBe('DISCONNECTED')
    expect(await integrationCredentials(env, 'BROWSER_RENDERING')).toBeNull()
  })
})

describe('Cloudflare Browser Rendering helper', () => {
  it('blocks SSRF URLs before invoking fetch', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, {
      CF_ACCOUNT_ID: 'acc-123',
      CF_BROWSER_RENDERING_TOKEN: 'tok-xyz',
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const result = await renderPageWithCloudflareBrowser(env, 'http://127.0.0.1/secret')
    expect(result.ok).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns clear unconfigured error when neither DB nor env credentials exist', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)
    expect(await resolveBrowserRenderingCredentials(env)).toBeNull()

    const result = await renderPageWithCloudflareBrowser(env, 'https://cellphones.com.vn/test.html')
    expect(result).toEqual({
      ok: false,
      reason: 'Chưa cấu hình Cloudflare Browser Rendering',
    })
  })

  it('posts to /browser-rendering/markdown with Bearer token and returns content', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)
    await saveIntegration(
      env,
      1,
      'BROWSER_RENDERING',
      'Cloudflare Browser Rendering',
      { accountId: 'acc-999', tokenHint: 'tok-...1111' },
      { accountId: 'acc-999', apiToken: 'tok-secret-1111' },
    )

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, result: '# Ecovacs T90\nGiá: 13.890.000₫' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const result = await renderPageWithCloudflareBrowser(env, 'https://cellphones.com.vn/t90.html', {
      mode: 'markdown',
    })
    expect(result).toEqual({
      ok: true,
      mode: 'markdown',
      content: '# Ecovacs T90\nGiá: 13.890.000₫',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc-999/browser-rendering/markdown',
    )
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer tok-secret-1111')
  })

  it('returns structured failure on HTTP 429/500 without throwing', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, {
      CF_ACCOUNT_ID: 'acc-123',
      CF_BROWSER_RENDERING_TOKEN: 'tok-xyz',
    })
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, errors: [{ message: 'Rate limited' }] }), {
        status: 429,
      }),
    )

    const result = await renderPageWithCloudflareBrowser(env, 'https://cellphones.com.vn/t90.html')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.status).toBe(429)
      expect(result.reason).toContain('429')
    }
  })
})
