import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../src/auth'
import { encryptCredentials } from '../src/integrations'
import { seoRoutes } from '../src/seo/routes'
import type { CloudflareEnv } from '../src/types'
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
