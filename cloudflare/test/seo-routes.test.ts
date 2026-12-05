import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../src/auth'
import { seoRoutes } from '../src/seo/routes'
import type { CloudflareEnv } from '../src/types'
import { createTestD1 } from './helpers/d1-sqlite'

function buildTestApp(db: D1Database, workflowCreate = vi.fn(async () => ({ id: 'wf-1' }))) {
  const app = new Hono<AppEnv>()
  app.use('*', async (c, next) => {
    c.set('user', { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' })
    await next()
  })
  app.route('/api/automation/seo', seoRoutes)

  const env = {
    DB: db,
    SEO_OPT_WORKFLOW: { create: workflowCreate },
    JWT_SECRET: 'secret',
    INTEGRATION_ENCRYPTION_KEY: 'key',
  } as unknown as CloudflareEnv

  return { app, env, workflowCreate }
}

describe('SEO routes (Phase 1)', () => {
  it('GET /config auto-provisions one primary SEO_GSC_OPTIMIZATION job with safe defaults and reuses it', async () => {
    const { db } = createTestD1()
    const { app, env } = buildTestApp(db)

    const r1 = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    expect(r1.status).toBe(200)
    const body1 = (await r1.json()) as { jobId: number; status: string; timezone: string; config: { dryRun: boolean; autoApplyMeta: boolean; maxUrlsPerRun: number } }
    expect(body1.timezone).toBe('Asia/Ho_Chi_Minh')
    expect(body1.config.dryRun).toBe(true)
    expect(body1.config.autoApplyMeta).toBe(false)
    expect(body1.config.maxUrlsPerRun).toBe(15)

    const r2 = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const body2 = (await r2.json()) as { jobId: number }
    expect(body2.jobId).toBe(body1.jobId)
  })

  it('PATCH /config persists dryRun directly to primary job_config and clamps maxUrlsPerRun <= 20', async () => {
    const { db } = createTestD1()
    const { app, env } = buildTestApp(db)

    const patchRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dryRun: false, autoApplyMeta: true, maxUrlsPerRun: 50, siteUrl: 'sc-domain:ihomestore.vn' }),
      }),
      env,
    )
    expect(patchRes.status).toBe(200)
    const patched = (await patchRes.json()) as { config: { dryRun: boolean; autoApplyMeta: boolean; maxUrlsPerRun: number; siteUrl: string } }
    expect(patched.config.dryRun).toBe(false)
    expect(patched.config.autoApplyMeta).toBe(true)
    expect(patched.config.maxUrlsPerRun).toBe(20)
    expect(patched.config.siteUrl).toBe('sc-domain:ihomestore.vn')

    const getRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const fetched = (await getRes.json()) as { config: { dryRun: boolean } }
    expect(fetched.config.dryRun).toBe(false)
  })

  it('POST /runs returns 202 and triggers SEO_OPT_WORKFLOW when idle, and returns 409 when a run is already RUNNING', async () => {
    const { db } = createTestD1()
    const { app, env, workflowCreate } = buildTestApp(db)

    await app.fetch(
      new Request('http://localhost/api/automation/seo/config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: 'sc-domain:ihomestore.vn' }),
      }),
      env,
    )

    const run1 = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(run1.status).toBe(202)
    const created = (await run1.json()) as { runId: number; executionId: number }
    expect(created.runId).toBeGreaterThan(0)
    expect(workflowCreate).toHaveBeenCalledTimes(1)

    const run2 = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_AND_OPTIMIZE' }),
      }),
      env,
    )
    expect(run2.status).toBe(409)
  })

  it('GET /overview?days=28 returns zero KPIs cleanly when empty and accurate deltas when populated', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env } = buildTestApp(db)

    const emptyRes = await app.fetch(new Request('http://localhost/api/automation/seo/overview?days=28'), env)
    expect(emptyRes.status).toBe(200)
    const emptyBody = (await emptyRes.json()) as { kpis: { clicks: number; ctr: number; clicksDeltaPct: number } }
    expect(emptyBody.kpis.clicks).toBe(0)
    expect(Number.isFinite(emptyBody.kpis.clicksDeltaPct)).toBe(true)

    await app.fetch(
      new Request('http://localhost/api/automation/seo/config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: 'sc-domain:ihomestore.vn' }),
      }),
      env,
    )

    sqlite.prepare(`
      INSERT INTO gsc_daily_site_metrics (site_url, metric_date, clicks, impressions, ctr, position)
      VALUES
        ('sc-domain:ihomestore.vn', '2026-10-20', 50, 1000, 0.05, 8.0),
        ('sc-domain:ihomestore.vn', '2026-11-25', 80, 1600, 0.05, 6.0)
    `).run()

    const populatedRes = await app.fetch(new Request('http://localhost/api/automation/seo/overview?days=28'), env)
    const populated = (await populatedRes.json()) as { kpis: { clicks: number; impressions: number }; dailySeries: unknown[] }
    expect(populated.kpis.clicks).toBe(80)
    expect(populated.kpis.impressions).toBe(1600)
    expect(populated.dailySeries).toHaveLength(2)
  })
})
