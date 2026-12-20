import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../src/lib/auth'
import { encryptCredentials } from '../src/integrations/service'
import { integrationRoutes } from '../src/integrations/routes'
import { ensureSeoJobForSite, seoRoutes } from '../src/seo/routes'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function buildTestApp(db: D1Database, workflowCreate = vi.fn(async () => ({ id: 'wf-1' }))) {
  const app = new Hono<AppEnv>()
  app.use('*', async (c, next) => {
    c.set('user', { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' })
    await next()
  })
  app.route('/api/automation/seo', seoRoutes)
  app.route('/api/automation/integrations', integrationRoutes)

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

  it('concurrent GET /config and GET /overview on an empty DB only provision a single SEO_GSC_OPTIMIZATION job', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env } = buildTestApp(db)

    const [cfgRes, ovRes] = await Promise.all([
      app.fetch(new Request('http://localhost/api/automation/seo/config'), env),
      app.fetch(new Request('http://localhost/api/automation/seo/overview?days=28'), env),
    ])
    expect(cfgRes.status).toBe(200)
    expect(ovRes.status).toBe(200)

    const countRow = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION'`).get() as { cnt: number }
    expect(countRow.cnt).toBe(1)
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

  it('POST /tasks/:id/approve validates guardrail overrides, applies to WP, and POST /history/:id/rollback restores original', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env } = buildTestApp(db)

    const encryptedWp = await encryptCredentials(env, {
      siteUrl: 'https://ihomestore.vn',
      username: 'bot',
      applicationPassword: 'pw',
    })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('WORDPRESS', 'WP', 'CONNECTED', '{}', ?, 1)
    `).run(encryptedWp)

    const cfgRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const cfg = (await cfgRes.json()) as { jobId: number }
    const now = new Date().toISOString()
    sqlite.prepare(`INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at) VALUES (1, 'e1', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?)`).run(cfg.jobId, now, now)
    sqlite.prepare(`INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at) VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?)`).run(now)
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, url, wp_post_id, post_type, issue_type, action_scope, status, before_json, proposal_json, created_at, updated_at)
      VALUES (10, 1, 'https://ihomestore.vn/p1/', 77, 'post', 'LOW_CTR', 'META_ONLY', 'PENDING_APPROVAL', ?, ?, ?, ?)
    `).run(
      JSON.stringify({
        wpPostId: 77,
        postType: 'post',
        slug: 'p1',
        link: 'https://ihomestore.vn/p1/',
        status: 'publish',
        title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
        content: '<p>Original body</p>',
        excerpt: '',
        rankMath: { focusKeyword: 'máy tăm nước', seoTitle: 'Old Title', description: 'Old Desc' },
        hasFlatsomeShortcodes: false,
        hasExistingFaq: false,
      }),
      JSON.stringify({
        reason: 'Low CTR',
        action_scope: 'META_ONLY',
        new_rank_math_title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
        new_rank_math_description:
          'So sánh các dòng máy tăm nước chính hãng được ưa chuộng nhất, hướng dẫn chọn mua theo nhu cầu và bảo hành tận nơi tại iHome Store.',
        suggested_faq_html: null,
        content_recommendations: [],
        confidence_score: 90,
      }),
      now,
      now,
    )

    const badApprove = await app.fetch(
      new Request('http://localhost/api/automation/seo/tasks/10/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          seoDescription:
            'So sánh các dòng máy tăm nước chính hãng & hướng dẫn chọn mua theo nhu cầu và chính sách bảo hành chính hãng tận nơi tại iHome Store.',
        }),
      }),
      env,
    )
    expect(badApprove.status).toBe(400)
    const badBody = (await badApprove.json()) as { guardrailIssues: string[] }
    expect(badBody.guardrailIssues.some((i) => i.includes('&'))).toBe(true)

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { content: [{ type: 'text', text: '{"ok":true}' }] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )

    const okApprove = await app.fetch(
      new Request('http://localhost/api/automation/seo/tasks/10/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env,
    )
    expect(okApprove.status).toBe(200)
    const applied = (await okApprove.json()) as { historyId: number }
    expect(applied.historyId).toBeGreaterThan(0)

    const rbRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/history/${applied.historyId}/rollback`, { method: 'POST' }),
      env,
    )
    expect(rbRes.status).toBe(200)
    const rbBody = (await rbRes.json()) as { historyId: number; wpPostId: number; restoredContent: boolean }
    expect(rbBody).toEqual({ historyId: applied.historyId, wpPostId: 77, restoredContent: false })
  })

  it('POST /tasks/:id/retry validates FAILED status, blocks on active run with 409, and launches workflow when valid', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env, workflowCreate } = buildTestApp(db)

    const cfgRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const cfg = (await cfgRes.json()) as { jobId: number }
    const now = new Date().toISOString()
    sqlite.prepare(`INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at) VALUES (1, 'e1', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?)`).run(cfg.jobId, now, now)
    sqlite.prepare(`INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at) VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 1, 'PARTIAL_FAILED', ?)`).run(now)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, created_at, updated_at) VALUES (20, 1, 'https://ihomestore.vn/ok/', 'LOW_CTR', 'DRY_RUN_READY', ?, ?)`).run(now, now)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, created_at, updated_at) VALUES (21, 1, 'https://ihomestore.vn/err/', 'LOW_CTR', 'FAILED', ?, ?)`).run(now, now)

    const notFailed = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/20/retry', { method: 'POST' }), env)
    expect(notFailed.status).toBe(400)

    const okRetry = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/21/retry', { method: 'POST' }), env)
    expect(okRetry.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(1)
    const callArg = workflowCreate.mock.calls[0][0] as { id: string; params: { retryTaskId: number } }
    expect(callArg.id).toMatch(/^seo-retry-21-/)
    expect(callArg.params.retryTaskId).toBe(21)

    // While run 1 is now RUNNING, a second retry must return 409
    sqlite.prepare(`UPDATE seo_url_tasks SET status = 'FAILED' WHERE id = 21`).run()
    const conflictRetry = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/21/retry', { method: 'POST' }), env)
    expect(conflictRetry.status).toBe(409)
  })

  it('POST /tasks/:id/retry resets started_at on old run, rolls back to FAILED if workflow launch throws, and GET /runs/:id computes live counters while RUNNING', async () => {
    const { db, sqlite } = createTestD1()
    const failingCreate = vi.fn(async () => {
      throw new Error('Workflow binding unavailable')
    })
    const { app, env } = buildTestApp(db, failingCreate)

    const cfgRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const cfg = (await cfgRes.json()) as { jobId: number }
    const oldStart = new Date(Date.now() - 5 * 60 * 60_000).toISOString()
    sqlite.prepare(`INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at) VALUES (1, 'e1', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?)`).run(cfg.jobId, oldStart, oldStart)
    sqlite.prepare(`INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, total_urls, processed_urls, total_tokens, started_at) VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 1, 'PARTIAL_FAILED', 2, 0, 0, ?)`).run(oldStart)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, token_usage_json, created_at, updated_at) VALUES (30, 1, 'https://ihomestore.vn/done/', 'LOW_CTR', 'DRY_RUN_READY', '{"totalTokens":550}', ?, ?)`).run(oldStart, oldStart)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, created_at, updated_at) VALUES (31, 1, 'https://ihomestore.vn/fail/', 'LOW_CTR', 'FAILED', ?, ?)`).run(oldStart, oldStart)

    const failRes = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/31/retry', { method: 'POST' }), env)
    expect(failRes.status).toBe(500)
    const rolledBackRun = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 1').get() as { status: string }
    expect(rolledBackRun.status).toBe('FAILED')

    failingCreate.mockResolvedValueOnce({ id: 'wf-ok' })
    sqlite.prepare(`UPDATE seo_url_tasks SET status = 'FAILED' WHERE id = 31`).run()
    const okRes = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/31/retry', { method: 'POST' }), env)
    expect(okRes.status).toBe(202)
    const activeRun = sqlite.prepare('SELECT started_at FROM seo_optimization_runs WHERE id = 1').get() as { started_at: string }
    expect(Date.now() - new Date(activeRun.started_at).getTime()).toBeLessThan(60_000)

    const liveDetailRes = await app.fetch(new Request('http://localhost/api/automation/seo/runs/1'), env)
    const liveDetail = (await liveDetailRes.json()) as {
      processedUrls: number
      totalTokens: number
      currentStep: string
      steps: Array<{ key: string; status: string }>
    }
    expect(liveDetail.processedUrls).toBe(1)
    expect(liveDetail.totalTokens).toBe(550)
    expect(liveDetail.currentStep).toBe('PROCESS_URLS')
    expect(liveDetail.steps.length).toBe(5)
  })

  it('POST /runs initializes step progress and GET /runs/:id exposes errorDetails on failed runs', async () => {
    const { db, sqlite } = createTestD1()
    const wfCreate = vi.fn(async () => ({ id: 'wf-init' }))
    const { app, env } = buildTestApp(db, wfCreate)

    const createRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_AND_OPTIMIZE' }),
      }),
      env,
    )
    expect(createRes.status).toBe(202)
    const created = (await createRes.json()) as { runId: number; executionId: number }

    const initialDetailRes = await app.fetch(new Request(`http://localhost/api/automation/seo/runs/${created.runId}`), env)
    const initialDetail = (await initialDetailRes.json()) as {
      currentStep: string
      currentStepLabel: string
      steps: Array<{ key: string; status: string }>
      errorDetails: string | null
    }
    expect(initialDetail.currentStep).toBe('INIT')
    expect(initialDetail.steps[0].status).toBe('RUNNING')
    expect(initialDetail.errorDetails).toBeNull()

    sqlite.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED' WHERE id = ?`).run(created.runId)
    sqlite.prepare(`UPDATE automation_executions SET status = 'FAILED', error_details = 'Google token expired' WHERE id = ?`).run(created.executionId)

    const failedDetailRes = await app.fetch(new Request(`http://localhost/api/automation/seo/runs/${created.runId}`), env)
    const failedDetail = (await failedDetailRes.json()) as { errorDetails: string | null }
    expect(failedDetail.errorDetails).toBe('Google token expired')
  })

  it('POST /runs/:id/cancel terminates workflow, marks run CANCELLED, skips pending tasks, and unblocks new runs', async () => {
    const { db, sqlite } = createTestD1()
    const terminate = vi.fn(async () => {})
    const wfCreate = vi.fn(async () => ({ id: 'wf-cancel' }))
    const { app, env } = buildTestApp(db, wfCreate)
    env.SEO_OPT_WORKFLOW.get = vi.fn(async () => ({
      status: async () => ({ status: 'running' }),
      terminate,
    }))

    const createRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_AND_OPTIMIZE' }),
      }),
      env,
    )
    const created = (await createRes.json()) as { runId: number }
    const ts = new Date().toISOString()
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, current_step, created_at, updated_at) VALUES (51, ?, 'https://ihomestore.vn/p1/', 'LOW_CTR', 'RUNNING', 'FETCHING_WP', ?, ?)`).run(created.runId, ts, ts)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, current_step, created_at, updated_at) VALUES (52, ?, 'https://ihomestore.vn/p2/', 'LOW_CTR', 'QUEUED', 'QUEUED', ?, ?)`).run(created.runId, ts, ts)

    const cancelRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/runs/${created.runId}/cancel`, { method: 'POST' }),
      env,
    )
    expect(cancelRes.status).toBe(200)
    const cancelBody = (await cancelRes.json()) as { status: string; terminatedEngine: boolean }
    expect(cancelBody.status).toBe('CANCELLED')
    expect(cancelBody.terminatedEngine).toBe(true)
    expect(terminate).toHaveBeenCalledTimes(1)

    const tasks = sqlite.prepare('SELECT status, current_step FROM seo_url_tasks WHERE run_id = ?').all(created.runId) as Array<{ status: string; current_step: string }>
    expect(tasks.every((t) => t.status === 'SKIPPED' && t.current_step === 'CANCELLED_BY_USER')).toBe(true)

    // Second cancel returns 409
    const secondCancel = await app.fetch(
      new Request(`http://localhost/api/automation/seo/runs/${created.runId}/cancel`, { method: 'POST' }),
      env,
    )
    expect(secondCancel.status).toBe(409)

    // Starting a new run now succeeds (not blocked by 409)
    const nextRun = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(nextRun.status).toBe(202)
  })
})

describe('Multi-site SEO routes & legacy integration compatibility', () => {
  it('GET /sites returns empty when no sites or legacy data exist, migrates legacy integrations when present, and POST /sites provisions per-site SEO job atomically', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env } = buildTestApp(db)

    // Fresh DB without legacy data -> []
    const emptySitesRes = await app.fetch(new Request('http://localhost/api/automation/seo/sites'), env)
    expect(emptySitesRes.status).toBe(200)
    expect(await emptySitesRes.json()).toEqual([])

    // Create Site 1 and Site 2 via POST /sites
    const create1Res = await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'iHome Store',
          gscSiteUrl: 'sc-domain:ihomestore.vn',
          wpSiteUrl: 'https://ihomestore.vn',
          brandProfile: {
            brandName: 'iHome Store',
            allowedHotlines: ['0901111111'],
            mcpNamespace: 'ihome',
          },
        }),
      }),
      env,
    )
    expect(create1Res.status).toBe(201)
    const site1 = (await create1Res.json()) as { id: number; slug: string; isDefault: boolean }
    expect(site1.isDefault).toBe(true)

    const create2Res = await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Bếp Xanh',
          gscSiteUrl: 'sc-domain:bepxanh.vn',
          wpSiteUrl: 'https://bepxanh.vn',
          brandProfile: {
            brandName: 'Bếp Xanh',
            allowedHotlines: ['0902222222'],
            mcpNamespace: 'bepxanh',
          },
        }),
      }),
      env,
    )
    expect(create2Res.status).toBe(201)
    const site2 = (await create2Res.json()) as { id: number; slug: string; isDefault: boolean }
    expect(site2.id).not.toBe(site1.id)
    expect(site2.isDefault).toBe(false)

    // Both sites have an SEO_GSC_OPTIMIZATION job with matching site_id and job_config.siteUrl
    const jobs = sqlite
      .prepare(`SELECT id, site_id, job_config FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION' ORDER BY site_id ASC`)
      .all() as Array<{ id: number; site_id: number; job_config: string }>
    expect(jobs).toHaveLength(2)
    expect(jobs[0].site_id).toBe(site1.id)
    expect(JSON.parse(jobs[0].job_config)).toMatchObject({ siteId: site1.id, siteUrl: 'sc-domain:ihomestore.vn' })
    expect(jobs[1].site_id).toBe(site2.id)
    expect(JSON.parse(jobs[1].job_config)).toMatchObject({ siteId: site2.id, siteUrl: 'sc-domain:bepxanh.vn' })

    // Concurrent ensureSeoJobForSite stays atomic (still 1 job for site2)
    const [jA, jB] = await Promise.all([
      ensureSeoJobForSite(env, site2.id, 1),
      ensureSeoJobForSite(env, site2.id, 1),
    ])
    expect(jA.id).toBe(jB.id)

    // Enrich GET /sites with pendingReviewCount, activeRunId, nextExecutionAt
    const now = new Date().toISOString()
    sqlite.prepare(`INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at) VALUES (1, 'e-s2', ?, 'RUNNING', 'MANUAL', '{}', ?, ?)`).run(jobs[1].id, now, now)
    sqlite.prepare(`INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at) VALUES (5, 1, ?, 'sc-domain:bepxanh.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)`).run(site2.id, now)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, site_id, url, issue_type, status, created_at, updated_at) VALUES (50, 5, ?, 'https://bepxanh.vn/p1/', 'LOW_CTR', 'PENDING_APPROVAL', ?, ?)`).run(site2.id, now, now)

    const listRes = await app.fetch(new Request('http://localhost/api/automation/seo/sites'), env)
    expect(listRes.status).toBe(200)
    const listed = (await listRes.json()) as Array<{
      id: number
      pendingReviewCount: number
      activeRunId: number | null
      nextExecutionAt: string | null
    }>
    expect(listed).toHaveLength(2)
    expect(listed.find((s) => s.id === site1.id)).toMatchObject({
      pendingReviewCount: 0,
      activeRunId: null,
    })
    expect(listed.find((s) => s.id === site2.id)).toMatchObject({
      pendingReviewCount: 1,
      activeRunId: 5,
    })
    expect(listed.every((s) => typeof s.nextExecutionAt === 'string' && s.nextExecutionAt.length > 0)).toBe(true)
  })

  it('GET /sites auto-creates default site when legacy WP/Google integration exists, and PATCH/POST wordpress/DELETE enforce site lifecycle rules', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env } = buildTestApp(db)

    const encryptedWp = await encryptCredentials(env, {
      siteUrl: 'https://ihomestore.vn',
      username: 'legacy-bot',
      applicationPassword: 'legacy-password',
    })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES
        ('GOOGLE', 'Google', 'CONNECTED', '{"gscSiteUrl":"sc-domain:ihomestore.vn"}', NULL, 1),
        ('WORDPRESS', 'WordPress', 'CONNECTED', '{"siteUrl":"https://ihomestore.vn","username":"legacy-bot"}', ?, 1)
    `).run(encryptedWp)

    const migratedRes = await app.fetch(new Request('http://localhost/api/automation/seo/sites'), env)
    expect(migratedRes.status).toBe(200)
    const migratedSites = (await migratedRes.json()) as Array<{ id: number; gscSiteUrl: string; wpStatus: string; isDefault: boolean }>
    expect(migratedSites).toHaveLength(1)
    expect(migratedSites[0]).toMatchObject({
      gscSiteUrl: 'sc-domain:ihomestore.vn',
      wpStatus: 'CONNECTED',
      isDefault: true,
    })

    const site1Id = migratedSites[0].id

    // Sole active site cannot be deleted -> 409
    const delSoleRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site1Id}`, { method: 'DELETE' }),
      env,
    )
    expect(delSoleRes.status).toBe(409)

    // Create Site 2
    const create2Res = await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 2', gscSiteUrl: 'sc-domain:site2.vn' }),
      }),
      env,
    )
    expect(create2Res.status).toBe(201)
    const site2 = (await create2Res.json()) as { id: number }

    // PATCH /sites/:siteId syncs gscSiteUrl to SEO_GSC_OPTIMIZATION job
    const patchRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site2.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gscSiteUrl: 'https://site2.vn/' }),
      }),
      env,
    )
    expect(patchRes.status).toBe(200)
    const job2 = sqlite
      .prepare(`SELECT job_config FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND site_id = ?`)
      .get(site2.id) as { job_config: string }
    expect(JSON.parse(job2.job_config).siteUrl).toBe('https://site2.vn/')

    // POST /sites/:siteId/wordpress validates URL, tests WP REST, and saves encrypted credentials
    const badWpRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site2.id}/wordpress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          siteUrl: 'https://user:pass@site2.vn',
          username: 'wp2',
          applicationPassword: 'pw2',
        }),
      }),
      env,
    )
    expect(badWpRes.status).toBe(400)

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: 1 }]), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    const okWpRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site2.id}/wordpress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          siteUrl: 'https://site2.vn',
          username: 'wp2',
          applicationPassword: 'secret-pw-2',
        }),
      }),
      env,
    )
    expect(okWpRes.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith(
      'https://site2.vn/wp-json/wp/v2/posts?per_page=1',
      expect.objectContaining({
        headers: { authorization: `Basic ${btoa('wp2:secret-pw-2')}` },
      }),
    )
    const wpSaved = (await okWpRes.json()) as { wpStatus: string; wpUsername: string; encryptedWpCredentials?: unknown }
    expect(wpSaved.wpStatus).toBe('CONNECTED')
    expect(wpSaved.wpUsername).toBe('wp2')
    expect(wpSaved.encryptedWpCredentials).toBeUndefined()

    // DELETE /sites/:siteId returns 409 if an active RUNNING run exists on that site
    const now = new Date().toISOString()
    const job2Row = sqlite
      .prepare(`SELECT id FROM automation_jobs WHERE site_id = ? LIMIT 1`)
      .get(site2.id) as { id: number }
    sqlite.prepare(`INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at) VALUES (20, 'e-20', ?, 'RUNNING', 'MANUAL', '{}', ?, ?)`).run(job2Row.id, now, now)
    sqlite.prepare(`INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at) VALUES (20, 20, ?, 'https://site2.vn/', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)`).run(site2.id, now)

    const delActiveRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site2.id}`, { method: 'DELETE' }),
      env,
    )
    expect(delActiveRes.status).toBe(409)

    // Mark run completed -> DELETE archives site and disables its automation_jobs
    sqlite.prepare(`UPDATE seo_optimization_runs SET status = 'COMPLETED', finished_at = ? WHERE id = 20`).run(now)
    const delOkRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site2.id}`, { method: 'DELETE' }),
      env,
    )
    expect(delOkRes.status).toBe(200)
    const deletedSite = (await delOkRes.json()) as { status: string }
    expect(deletedSite.status).toBe('ARCHIVED')

    const job2After = sqlite.prepare(`SELECT status FROM automation_jobs WHERE id = ?`).get(job2Row.id) as { status: string }
    expect(job2After.status).toBe('DISABLED')

    // Archived site is hidden from GET /sites and rejected with 404 when queried via ?siteId=
    const activeListRes = await app.fetch(new Request('http://localhost/api/automation/seo/sites'), env)
    expect((await activeListRes.json()) as Array<{ id: number }>).toHaveLength(1)

    const archivedOverviewRes = await app.fetch(new Request(`http://localhost/api/automation/seo/overview?siteId=${site2.id}`), env)
    expect(archivedOverviewRes.status).toBe(404)
  })

  it('scopes GET /overview, GET /runs, GET /history, GET /tracked-articles, GET/PATCH /config, and POST /runs strictly by siteId', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env, workflowCreate } = buildTestApp(db)

    // Create Site 1 & Site 2
    const s1 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 1', gscSiteUrl: 'sc-domain:site1.vn' }),
      }),
      env,
    )).json()) as { id: number }
    const s2 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 2', gscSiteUrl: 'sc-domain:site2.vn' }),
      }),
      env,
    )).json()) as { id: number }

    // PATCH /config?siteId=2 only updates Site 2
    const patchCfg2 = await app.fetch(
      new Request(`http://localhost/api/automation/seo/config?siteId=${s2.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dryRun: false, maxUrlsPerRun: 7 }),
      }),
      env,
    )
    expect(patchCfg2.status).toBe(200)
    const cfg2Body = (await patchCfg2.json()) as { siteId: number; config: { dryRun: boolean; maxUrlsPerRun: number } }
    expect(cfg2Body.siteId).toBe(s2.id)
    expect(cfg2Body.config.dryRun).toBe(false)
    expect(cfg2Body.config.maxUrlsPerRun).toBe(7)

    const cfg1Body = (await (await app.fetch(new Request(`http://localhost/api/automation/seo/config?siteId=${s1.id}`), env)).json()) as {
      siteId: number
      config: { dryRun: boolean; maxUrlsPerRun: number }
    }
    expect(cfg1Body.siteId).toBe(s1.id)
    expect(cfg1Body.config.dryRun).toBe(true)
    expect(cfg1Body.config.maxUrlsPerRun).toBe(15)

    // Seed GSC metrics, runs, tasks, history, and tracked articles for BOTH Site 1 and Site 2
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO gsc_daily_site_metrics (site_id, site_url, metric_date, clicks, impressions, ctr, position)
      VALUES
        (?, 'sc-domain:site1.vn', '2026-11-25', 900, 9000, 0.10, 3.0),
        (?, 'sc-domain:site2.vn', '2026-11-25', 45, 500, 0.09, 5.0)
    `).run(s1.id, s2.id)

    const job1 = sqlite.prepare(`SELECT id FROM automation_jobs WHERE site_id = ?`).get(s1.id) as { id: number }
    const job2 = sqlite.prepare(`SELECT id FROM automation_jobs WHERE site_id = ?`).get(s2.id) as { id: number }

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (1, 'e-1', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?),
        (2, 'e-2', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(job1.id, now, now, job2.id, now, now)

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES
        (1, 1, ?, 'sc-domain:site1.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?),
        (2, 2, ?, 'sc-domain:site2.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?)
    `).run(s1.id, now, s2.id, now)

    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, wp_post_id, post_type, issue_type, status, created_at, updated_at)
      VALUES
        (10, 1, ?, 'https://site1.vn/a/', 101, 'post', 'LOW_CTR', 'PENDING_APPROVAL', ?, ?),
        (11, 1, ?, 'https://site1.vn/b/', 102, 'post', 'LOW_CTR', 'NEEDS_REVIEW', ?, ?),
        (20, 2, ?, 'https://site2.vn/c/', 201, 'post', 'LOW_CTR', 'PENDING_APPROVAL', ?, ?)
    `).run(s1.id, now, now, s1.id, now, now, s2.id, now, now)

    sqlite.prepare(`
      INSERT INTO seo_optimization_history
        (id, task_id, site_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, impact_status, impact_evaluated_at)
      VALUES
        (1, 10, ?, 101, 'post', 'https://site1.vn/a/', 'META_ONLY', '{}', '{}', '1', 'DECLINED', ?),
        (2, 20, ?, 201, 'post', 'https://site2.vn/c/', 'META_ONLY', '{}', '{}', '1', 'IMPROVED', ?)
    `).run(s1.id, now, s2.id, now)

    sqlite.prepare(`
      INSERT INTO seo_tracked_articles (site_id, execution_id, wp_post_id, url, title, wp_status)
      VALUES
        (?, 1, 1001, 'https://site1.vn/art-1/', 'Site 1 Article', 'publish'),
        (?, 2, 2001, 'https://site2.vn/art-2/', 'Site 2 Article', 'publish')
    `).run(s1.id, s2.id)

    sqlite.prepare(`
      INSERT INTO gsc_url_snapshots (run_id, site_id, site_url, url, period_end_date, clicks, impressions, ctr, position)
      VALUES
        (1, ?, 'sc-domain:site1.vn', 'https://site1.vn/art-1/', '2026-11-25', 999, 9999, 0.1, 1.5),
        (2, ?, 'sc-domain:site2.vn', 'https://site2.vn/art-2/', '2026-11-25', 33, 400, 0.0825, 4.4)
    `).run(s1.id, s2.id)

    // Verify GET /overview?siteId=2 returns strictly Site 2 data
    const ov2Res = await app.fetch(new Request(`http://localhost/api/automation/seo/overview?siteId=${s2.id}&days=28`), env)
    expect(ov2Res.status).toBe(200)
    const ov2 = (await ov2Res.json()) as {
      siteId: number
      siteUrl: string
      kpis: { clicks: number; impressions: number }
      pendingReviewCount: number
      impactSummary: { evaluated: number; improved: number; declined: number; noChange: number }
      latestRun: { id: number; siteId: number } | null
      dailySeries: Array<{ clicks: number }>
    }
    expect(ov2.siteId).toBe(s2.id)
    expect(ov2.siteUrl).toBe('sc-domain:site2.vn')
    expect(ov2.kpis.clicks).toBe(45)
    expect(ov2.kpis.impressions).toBe(500)
    expect(ov2.pendingReviewCount).toBe(1)
    expect(ov2.impactSummary).toEqual({ evaluated: 1, improved: 1, declined: 0, noChange: 0 })
    expect(ov2.latestRun?.id).toBe(2)
    expect(ov2.latestRun?.siteId).toBe(s2.id)
    expect(ov2.dailySeries).toHaveLength(1)

    // Verify GET /runs?siteId=2, GET /history?siteId=2, GET /tracked-articles?siteId=2
    const runs2 = (await (await app.fetch(new Request(`http://localhost/api/automation/seo/runs?siteId=${s2.id}`), env)).json()) as Array<{ id: number }>
    expect(runs2.map((r) => r.id)).toEqual([2])

    const hist2 = (await (await app.fetch(new Request(`http://localhost/api/automation/seo/history?siteId=${s2.id}`), env)).json()) as Array<{ id: number; url: string }>
    expect(hist2.map((h) => h.id)).toEqual([2])

    const arts2 = (await (await app.fetch(new Request(`http://localhost/api/automation/seo/tracked-articles?siteId=${s2.id}`), env)).json()) as Array<{ url: string; clicks: number }>
    expect(arts2).toHaveLength(1)
    expect(arts2[0]).toMatchObject({ url: 'https://site2.vn/art-2/', clicks: 33 })

    // Running Site 1 does NOT block POST /runs?siteId=2
    const runS1 = await app.fetch(
      new Request(`http://localhost/api/automation/seo/runs?siteId=${s1.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(runS1.status).toBe(202)

    const runS2 = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteId: s2.id, mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(runS2.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(2)

    // Second run on Site 2 returns 409
    const dupRunS2 = await app.fetch(
      new Request(`http://localhost/api/automation/seo/runs?siteId=${s2.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(dupRunS2.status).toBe(409)
  })

  it('POST /tasks/:id/approve, /tasks/:id/retry, and /history/:id/rollback resolve site_id from DB row and ignore ?siteId= query', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env, workflowCreate } = buildTestApp(db)

    // Create Site 1 & Site 2 with distinct WP credentials & brandProfile
    const s1 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Site 1',
          gscSiteUrl: 'sc-domain:site1.vn',
          wpSiteUrl: 'https://wp-one.vn',
          brandProfile: {
            brandName: 'Site One',
            allowedHotlines: ['0901111111'],
            mcpNamespace: 'nsone',
          },
        }),
      }),
      env,
    )).json()) as { id: number }

    const s2 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Site 2',
          gscSiteUrl: 'sc-domain:site2.vn',
          wpSiteUrl: 'https://wp-two.vn',
          brandProfile: {
            brandName: 'Site Two',
            allowedHotlines: ['0902222222'],
            mcpNamespace: 'nstwo',
          },
        }),
      }),
      env,
    )).json()) as { id: number }

    // Connect distinct WP credentials on both sites
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([{ id: 1 }]), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${s1.id}/wordpress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: 'https://wp-one.vn', username: 'user1', applicationPassword: 'pw1' }),
      }),
      env,
    )
    await app.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${s2.id}/wordpress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: 'https://wp-two.vn', username: 'user2', applicationPassword: 'pw2' }),
      }),
      env,
    )
    vi.restoreAllMocks()

    const now = new Date().toISOString()
    const job1 = sqlite.prepare(`SELECT id FROM automation_jobs WHERE site_id = ?`).get(s1.id) as { id: number }
    const job2 = sqlite.prepare(`SELECT id FROM automation_jobs WHERE site_id = ?`).get(s2.id) as { id: number }
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (1, 'e1', ?, 'RUNNING', 'MANUAL', '{}', ?, ?),
        (2, 'e2', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(job1.id, now, now, job2.id, now, now)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES
        (1, 1, ?, 'sc-domain:site1.vn', 'SYNC_AND_OPTIMIZE', 0, 'RUNNING', ?),
        (2, 2, ?, 'sc-domain:site2.vn', 'SYNC_AND_OPTIMIZE', 0, 'PARTIAL_FAILED', ?)
    `).run(s1.id, now, s2.id, now)

    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, wp_post_id, post_type, issue_type, action_scope, status, before_json, proposal_json, created_at, updated_at)
      VALUES
        (100, 2, ?, 'https://wp-two.vn/bep-tu/', 88, 'post', 'LOW_CTR', 'META_ONLY', 'PENDING_APPROVAL', ?, ?, ?, ?),
        (101, 2, ?, 'https://wp-two.vn/may-hut-mui/', 89, 'post', 'LOW_CTR', 'META_ONLY', 'FAILED', NULL, NULL, ?, ?)
    `).run(
      s2.id,
      JSON.stringify({
        wpPostId: 88,
        postType: 'post',
        slug: 'bep-tu',
        link: 'https://wp-two.vn/bep-tu/',
        status: 'publish',
        title: 'Đánh giá bếp từ đôi tiết kiệm điện',
        content: '<p>Nội dung bếp từ</p>',
        excerpt: '',
        rankMath: { focusKeyword: 'bếp từ đôi', seoTitle: 'Old Title', description: 'Old Desc' },
        hasFlatsomeShortcodes: false,
        hasExistingFaq: false,
      }),
      JSON.stringify({
        reason: 'Tối ưu CTR',
        action_scope: 'META_ONLY',
        new_rank_math_title: 'Đánh giá bếp từ đôi chính hãng tại Site Two',
        new_rank_math_description:
          'Mua bếp từ đôi chính hãng bảo hành dài lâu tại Site Two, liên hệ ngay hotline 0902222222 để nhận tư vấn và ưu đãi giao lắp tận nơi.',
        suggested_faq_html: null,
        content_recommendations: [],
        confidence_score: 92,
      }),
      now,
      now,
      s2.id,
      now,
      now,
    )

    // Even with ?siteId=1, approving task 100 validates against Site 2's brandProfile (rejects Site 1's hotline)
    const wrongHotlineRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/tasks/100/approve?siteId=${s1.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          seoDescription:
            'Mua bếp từ đôi chính hãng bảo hành dài lâu tại Site Two, liên hệ ngay hotline 0901111111 để nhận tư vấn và ưu đãi giao lắp tận nơi.',
        }),
      }),
      env,
    )
    expect(wrongHotlineRes.status).toBe(400)

    const wpCalls: Array<{ url: string; auth: string | null; abilityName?: string }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      const headers = new Headers(init?.headers)
      const bodyText = typeof init?.body === 'string' ? init.body : ''
      const parsedBody = bodyText ? (JSON.parse(bodyText) as { params?: { arguments?: { ability_name?: string } } }) : {}
      wpCalls.push({
        url,
        auth: headers.get('authorization'),
        abilityName: parsedBody.params?.arguments?.ability_name,
      })
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { content: [{ type: 'text', text: '{"ok":true}' }] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    // Approve task 100 while passing misleading ?siteId=1 -> must use Site 2's WP URL, Basic Auth, and mcpNamespace
    const approveRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/tasks/100/approve?siteId=${s1.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env,
    )
    expect(approveRes.status).toBe(200)
    const approved = (await approveRes.json()) as { historyId: number }

    expect(wpCalls.length).toBeGreaterThan(0)
    expect(wpCalls.every((c) => c.url.startsWith('https://wp-two.vn/'))).toBe(true)
    expect(wpCalls.every((c) => c.auth === `Basic ${btoa('user2:pw2')}`)).toBe(true)
    expect(wpCalls.some((c) => c.abilityName === 'nstwo/update-post-seo')).toBe(true)

    // Rollback history while passing misleading ?siteId=1 -> must also use Site 2's WP credentials & namespace
    wpCalls.length = 0
    const rollbackRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/history/${approved.historyId}/rollback?siteId=${s1.id}`, {
        method: 'POST',
      }),
      env,
    )
    expect(rollbackRes.status).toBe(200)
    expect(wpCalls.length).toBeGreaterThan(0)
    expect(wpCalls.every((c) => c.url.startsWith('https://wp-two.vn/'))).toBe(true)
    expect(wpCalls.every((c) => c.auth === `Basic ${btoa('user2:pw2')}`)).toBe(true)
    expect(wpCalls.some((c) => c.abilityName === 'nstwo/update-post-seo')).toBe(true)

    // Retry task 101 on Site 2 succeeds even though Site 1 (run 1) is RUNNING
    const retryRes = await app.fetch(
      new Request(`http://localhost/api/automation/seo/tasks/101/retry?siteId=${s1.id}`, { method: 'POST' }),
      env,
    )
    expect(retryRes.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(1)

    // Retrying again while Site 2 run 2 is now RUNNING returns 409
    sqlite.prepare(`UPDATE seo_url_tasks SET status = 'FAILED' WHERE id = 101`).run()
    const conflictRetryRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/tasks/101/retry', { method: 'POST' }),
      env,
    )
    expect(conflictRetryRes.status).toBe(409)
  })

  it('POST /tasks/:id/retry on legacy site_id IS NULL task resolves default site lock and is not blocked by Site 2 active run', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env, workflowCreate } = buildTestApp(db)

    // Create Site 1 (default) & Site 2
    const s1 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 1', gscSiteUrl: 'sc-domain:site1.vn' }),
      }),
      env,
    )).json()) as { id: number }

    const s2 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 2', gscSiteUrl: 'sc-domain:site2.vn' }),
      }),
      env,
    )).json()) as { id: number }

    const now = new Date().toISOString()
    const job1 = sqlite.prepare(`SELECT id FROM automation_jobs WHERE site_id = ?`).get(s1.id) as { id: number }
    const job2 = sqlite.prepare(`SELECT id FROM automation_jobs WHERE site_id = ?`).get(s2.id) as { id: number }

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (1, 'e-legacy', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?),
        (2, 'e-site2', ?, 'RUNNING', 'MANUAL', '{}', ?, ?)
    `).run(job1.id, now, now, job2.id, now, now)

    // Legacy run (site_id = NULL, PARTIAL_FAILED) & active Site 2 run (site_id = s2.id, RUNNING)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES
        (1, 1, NULL, 'sc-domain:site1.vn', 'SYNC_AND_OPTIMIZE', 1, 'PARTIAL_FAILED', ?),
        (2, 2, ?, 'sc-domain:site2.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(now, s2.id, now)

    // Legacy FAILED task with site_id = NULL
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, issue_type, status, created_at, updated_at)
      VALUES (100, 1, NULL, 'https://site1.vn/legacy-fail/', 'LOW_CTR', 'FAILED', ?, ?)
    `).run(now, now)

    // Retrying legacy task must NOT be blocked by Site 2's active run
    const retryRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/tasks/100/retry', { method: 'POST' }),
      env,
    )
    expect(retryRes.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(1)

    // Subsequent retry while legacy run is RUNNING on default site returns 409
    sqlite.prepare(`UPDATE seo_url_tasks SET status = 'FAILED' WHERE id = 100`).run()
    const conflictRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/tasks/100/retry', { method: 'POST' }),
      env,
    )
    expect(conflictRes.status).toBe(409)
  })

  it('legacy integrations endpoints sync WordPress credentials and GSC property to the target siteId or default site', async () => {
    const { db, sqlite } = createTestD1()
    const { app, env } = buildTestApp(db)

    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, created_by)
      VALUES ('GOOGLE', 'Google', 'CONNECTED', '{}', 1)
    `).run()

    // Connect legacy WP without siteId -> creates/syncs default site & automation_integrations
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: 1 }]), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    const wpDefaultRes = await app.fetch(
      new Request('http://localhost/api/automation/integrations/wordpress/wordpress', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: 'https://ihomestore.vn', username: 'u1', applicationPassword: 'p1' }),
      }),
      env,
    )
    expect(wpDefaultRes.status).toBe(200)

    // Create Site 2
    const s2 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 2', wpSiteUrl: 'https://site2.vn' }),
      }),
      env,
    )).json()) as { id: number }

    // Connect WP for Site 2 via legacy route with siteId -> updates Site 2 without overwriting global WORDPRESS integration
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: 2 }]), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    const wpSite2Res = await app.fetch(
      new Request('http://localhost/api/automation/integrations/wordpress/wordpress', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteId: s2.id, siteUrl: 'https://site2.vn', username: 'u2', applicationPassword: 'p2' }),
      }),
      env,
    )
    expect(wpSite2Res.status).toBe(200)

    const globalWp = sqlite.prepare(`SELECT config FROM automation_integrations WHERE integration_type = 'WORDPRESS'`).get() as { config: string }
    expect(JSON.parse(globalWp.config).siteUrl).toBe('https://ihomestore.vn')

    const site2Row = sqlite.prepare(`SELECT wp_site_url, wp_username, wp_status FROM seo_sites WHERE id = ?`).get(s2.id) as {
      wp_site_url: string
      wp_username: string
      wp_status: string
    }
    expect(site2Row).toEqual({ wp_site_url: 'https://site2.vn', wp_username: 'u2', wp_status: 'CONNECTED' })

    // Set GSC property on Site 2 -> updates Site 2 & Site 2 job only, without clobbering GOOGLE integration gscSiteUrl
    const gscDefaultRes = await app.fetch(
      new Request('http://localhost/api/automation/integrations/google/gsc-property', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: 'sc-domain:ihomestore.vn' }),
      }),
      env,
    )
    expect(gscDefaultRes.status).toBe(200)

    const gscSite2Res = await app.fetch(
      new Request('http://localhost/api/automation/integrations/google/gsc-property', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteId: s2.id, siteUrl: 'sc-domain:site2.vn' }),
      }),
      env,
    )
    expect(gscSite2Res.status).toBe(200)

    const globalGoogle = sqlite.prepare(`SELECT config FROM automation_integrations WHERE integration_type = 'GOOGLE'`).get() as { config: string }
    expect(JSON.parse(globalGoogle.config).gscSiteUrl).toBe('sc-domain:ihomestore.vn')

    const site2After = sqlite.prepare(`SELECT gsc_site_url FROM seo_sites WHERE id = ?`).get(s2.id) as { gsc_site_url: string }
    expect(site2After.gsc_site_url).toBe('sc-domain:site2.vn')

    const job2After = sqlite.prepare(`SELECT job_config FROM automation_jobs WHERE site_id = ?`).get(s2.id) as { job_config: string }
    expect(JSON.parse(job2After.job_config).siteUrl).toBe('sc-domain:site2.vn')
  })
})
