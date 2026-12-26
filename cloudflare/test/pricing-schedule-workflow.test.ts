import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown
    constructor(_ctx: unknown, env: unknown) {
      this.env = env
    }
  },
}))

import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import type { CloudflareEnv } from '../src/lib/types'
import { dispatchDuePriceMonitors } from '../src/pricing/schedule'
import { runPriceMonitorForSite } from '../src/pricing/workflow'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(
  db: D1Database,
  createMock: (opts: { id: string; params: { siteId: number; trigger: 'SCHEDULED' | 'MANUAL' } }) => Promise<unknown> = async () => ({ id: 'wf-pm' }),
): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: { create: async () => ({ id: 'wf-draft' }) },
    WC_PRODUCT_WORKFLOW: { create: async () => ({ id: 'wf-wc-product' }) },
    PRICE_MONITOR_WORKFLOW: { create: createMock },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    SERPER_API_KEY: 'test-serper-key',
  } as unknown as CloudflareEnv
}

async function setupScheduleTest(
  createMock?: (opts: { id: string; params: { siteId: number; trigger: 'SCHEDULED' | 'MANUAL' } }) => Promise<unknown>,
) {
  const { db, sqlite } = createTestD1()
  const env = makeEnv(db, createMock)
  sqlite.prepare(`
    INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
    VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', ?, 1, 'ACTIVE', 1)
  `).run(JSON.stringify({ brandName: 'iHome Store', domain: 'ihomestore.vn' }))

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

describe('Price monitor schedule & dispatcher', () => {
  it('returns default disabled schedule, validates cron on PUT, and dispatches due schedule only once', async () => {
    const createdWorkflows: Array<{ id: string; params: { siteId: number; trigger: string } }> = []
    const { sqlite, env, authedRequest } = await setupScheduleTest(async (opts) => {
      createdWorkflows.push(opts)
      return { id: opts.id }
    })

    // Default disabled schedule
    const getRes = await authedRequest('/api/automation/pricing/schedule?siteId=1')
    expect(getRes.status).toBe(200)
    const def = (await getRes.json()) as { enabled: boolean; cronExpression: string }
    expect(def.enabled).toBe(false)
    expect(def.cronExpression).toBe('0 8 * * *')

    // Reject invalid cron
    const badRes = await authedRequest('/api/automation/pricing/schedule', {
      method: 'PUT',
      body: JSON.stringify({ siteId: 1, enabled: true, cronExpression: 'not-a-cron' }),
    })
    expect(badRes.status).toBe(400)

    // Save valid schedule
    const saveRes = await authedRequest('/api/automation/pricing/schedule', {
      method: 'PUT',
      body: JSON.stringify({
        siteId: 1,
        enabled: true,
        cronExpression: '0 8 * * *',
        timezone: 'Asia/Ho_Chi_Minh',
        defaultThresholdPct: 7,
        defaultThresholdVnd: 500_000,
        maxProductsPerRun: 25,
      }),
    })
    expect(saveRes.status).toBe(200)
    const saved = (await saveRes.json()) as { enabled: boolean; nextRunAt: string }
    expect(saved.enabled).toBe(true)
    expect(saved.nextRunAt).toBeTruthy()

    // Move next_run_at into the past so it is due
    const dueIso = '2026-12-26T01:00:00.000Z'
    sqlite
      .prepare('UPDATE price_monitor_schedules SET next_run_at = ? WHERE site_id = 1')
      .run(dueIso)

    const now = new Date('2026-12-26T01:05:00.000Z')
    const firstCount = await dispatchDuePriceMonitors(env, now)
    const secondCount = await dispatchDuePriceMonitors(env, now)

    expect(firstCount).toBe(1)
    expect(secondCount).toBe(0)
    expect(createdWorkflows).toHaveLength(1)
    expect(createdWorkflows[0].id).toBe(`price-monitor-1-${new Date(dueIso).getTime()}`)
    expect(createdWorkflows[0].params).toEqual({ siteId: 1, trigger: 'SCHEDULED' })

    // Run-now endpoint triggers MANUAL workflow
    const runNowRes = await authedRequest('/api/automation/pricing/schedule/run-now', {
      method: 'POST',
      body: JSON.stringify({ siteId: 1 }),
    })
    expect(runNowRes.status).toBe(200)
    expect(createdWorkflows).toHaveLength(2)
    expect(createdWorkflows[1].params.trigger).toBe('MANUAL')
  })

  it('isolates per-product errors in runPriceMonitorForSite and records summary', async () => {
    const { sqlite, env } = await setupScheduleTest()
    sqlite.prepare(`
      INSERT INTO price_tracked_products (id, site_id, wc_product_id, name, current_regular_price, current_sale_price, monitor_enabled, alert_threshold_pct, alert_threshold_vnd)
      VALUES
        (1, 1, 11, 'Fail Product', 10000000, 9000000, 1, 5, 300000),
        (2, 1, 12, 'OK Product', 10000000, 9500000, 1, 5, 300000)
    `).run()

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as { q?: string }
      if (body.q === 'Fail Product') {
        return new Response('Server Error', { status: 500 })
      }
      return new Response(
        JSON.stringify({
          shopping: [
            { title: 'OK Product', source: 'Shop A', price: '8.000.000 ₫', link: '' },
          ],
        }),
        { status: 200 },
      )
    })

    const fakeStep = {
      do: async <T>(_name: string, fn: () => Promise<T>): Promise<T> => fn(),
    }

    const summary = await runPriceMonitorForSite(env, fakeStep, { siteId: 1, trigger: 'SCHEDULED' })
    expect(summary.scanned).toBe(1)
    expect(summary.failed).toBe(1)
    expect(summary.alertsCreated).toBe(1)

    const sched = sqlite
      .prepare('SELECT last_run_status, last_run_summary_json FROM price_monitor_schedules WHERE site_id = 1')
      .get() as { last_run_status: string; last_run_summary_json: string }
    expect(sched.last_run_status).toBe('PARTIAL')
    expect(JSON.parse(sched.last_run_summary_json)).toMatchObject({
      scanned: 1,
      failed: 1,
      alertsCreated: 1,
    })
  })
})
