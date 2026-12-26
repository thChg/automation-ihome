import { describe, expect, it } from 'vitest'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import type { CloudflareEnv } from '../src/lib/types'
import {
  evaluateAndCreatePriceAlert,
  listNotifications,
  resolveProductPriceAlerts,
} from '../src/notifications/service'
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

async function setupWithSite() {
  const { db, sqlite } = createTestD1()
  const env = makeEnv(db)
  sqlite.prepare(`
    INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
    VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', '{}', 1, 'ACTIVE', 1)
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

describe('evaluateAndCreatePriceAlert', () => {
  it('creates CRITICAL alert when own price exceeds market min by >= 15% and deduplicates same-day repeats', async () => {
    const { db } = await setupWithSite()
    const now = new Date('2026-12-26T01:00:00.000Z')

    const first = await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 7,
      productName: 'Rapido R6S',
      ownRegularPrice: 11_176_000,
      ownSalePrice: 9_676_000,
      marketMinPrice: 4_850_000,
      lowestCompetitorName: 'Điện Máy Cát Tường',
      thresholdPct: 5,
      thresholdVnd: 300_000,
      now,
    })
    expect(first.created).toBe(true)

    const duplicate = await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 7,
      productName: 'Rapido R6S',
      ownRegularPrice: 11_176_000,
      ownSalePrice: 9_676_000,
      marketMinPrice: 4_850_000,
      lowestCompetitorName: 'Điện Máy Cát Tường',
      thresholdPct: 5,
      thresholdVnd: 300_000,
      now,
    })
    expect(duplicate.created).toBe(false)

    const list = await listNotifications(db)
    expect(list.unreadCount).toBe(1)
    expect(list.items[0].severity).toBe('CRITICAL')
    expect(list.items[0].actionUrl).toBe('/pricing?productId=7')
    expect(list.items[0].title).toContain('Rapido R6S')
  })

  it('skips creating alert when own price is competitive or below both thresholds', async () => {
    const { db } = await setupWithSite()

    const lower = await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 1,
      productName: 'Ecovacs T90',
      ownRegularPrice: 15_000_000,
      ownSalePrice: 13_500_000,
      marketMinPrice: 13_990_000,
      thresholdPct: 5,
      thresholdVnd: 300_000,
    })
    expect(lower.created).toBe(false)

    const tinyDiff = await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 2,
      productName: 'Ecovacs T90',
      ownRegularPrice: 15_000_000,
      ownSalePrice: 14_100_000,
      marketMinPrice: 14_000_000,
      thresholdPct: 5,
      thresholdVnd: 300_000,
    })
    expect(tinyDiff.created).toBe(false)
  })
})

describe('Notifications API routes', () => {
  it('lists notifications, marks one read, marks all read, and resolves alerts by productId', async () => {
    const { db, authedRequest } = await setupWithSite()
    await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 10,
      productName: 'SP A',
      ownRegularPrice: 10_000_000,
      ownSalePrice: 9_000_000,
      marketMinPrice: 8_000_000,
      thresholdPct: 5,
      thresholdVnd: 300_000,
    })
    await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 11,
      productName: 'SP B',
      ownRegularPrice: 10_000_000,
      ownSalePrice: 9_000_000,
      marketMinPrice: 8_000_000,
      thresholdPct: 5,
      thresholdVnd: 300_000,
    })

    const listRes = await authedRequest('/api/automation/notifications')
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as {
      items: Array<{ id: number; isRead: boolean }>
      unreadCount: number
    }
    expect(listBody.unreadCount).toBe(2)

    const markOneRes = await authedRequest(
      `/api/automation/notifications/${listBody.items[0].id}/read`,
      { method: 'PATCH' },
    )
    expect(markOneRes.status).toBe(200)
    const markOneBody = (await markOneRes.json()) as { isRead: boolean }
    expect(markOneBody.isRead).toBe(true)

    const afterOne = await listNotifications(db, { unreadOnly: true })
    expect(afterOne.unreadCount).toBe(1)

    const markAllRes = await authedRequest('/api/automation/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify({ category: 'PRICE_ALERT' }),
    })
    expect(markAllRes.status).toBe(200)
    const markAllBody = (await markAllRes.json()) as { updated: number }
    expect(markAllBody.updated).toBe(1)

    // Test resolveProductPriceAlerts
    await evaluateAndCreatePriceAlert(db, {
      siteId: 1,
      trackedProductId: 99,
      productName: 'SP C',
      ownRegularPrice: 12_000_000,
      ownSalePrice: 11_000_000,
      marketMinPrice: 9_000_000,
      thresholdPct: 5,
      thresholdVnd: 300_000,
    })
    const resolved = await resolveProductPriceAlerts(db, 99)
    expect(resolved).toBe(1)
    expect((await listNotifications(db)).unreadCount).toBe(0)
  })
})
