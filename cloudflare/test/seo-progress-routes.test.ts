import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../src/lib/auth'
import {
  buildFallbackRunProgress,
  enrichLiveRunProgress,
  extractRunProgress,
  markActiveRunStepCancelled,
  markActiveRunStepFailed,
  updateRunStepProgress,
} from '../src/seo/progress'
import { seoRoutes, STALE_RUN_TIMEOUT_MS } from '../src/seo/routes'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

describe('SEO progress helpers', () => {
  it('builds fallback progress for RUNNING, CANCELLED, FAILED, and SYNC_ONLY runs', () => {
    const running = buildFallbackRunProgress({
      status: 'RUNNING',
      mode: 'SYNC_AND_OPTIMIZE',
      totalUrls: 5,
      processedUrls: 2,
      appliedUrls: 0,
      pendingApprovalUrls: 2,
      failedUrls: 0,
      notifiedAt: null,
      startedAt: '2026-12-08T10:00:00Z',
      finishedAt: null,
      errorDetails: null,
    })
    expect(running.currentStep).toBe('PROCESS_URLS')
    expect(running.steps.find((s) => s.key === 'PROCESS_URLS')?.summary).toContain('2/5 URL')

    const syncOnly = buildFallbackRunProgress({
      status: 'COMPLETED',
      mode: 'SYNC_ONLY',
      totalUrls: 0,
      processedUrls: 0,
      appliedUrls: 0,
      pendingApprovalUrls: 0,
      failedUrls: 0,
      notifiedAt: null,
      startedAt: '2026-12-08T10:00:00Z',
      finishedAt: '2026-12-08T10:01:00Z',
      errorDetails: null,
    })
    expect(syncOnly.steps.find((s) => s.key === 'PROCESS_URLS')?.status).toBe('SKIPPED')
    expect(syncOnly.steps.find((s) => s.key === 'FINALIZE')?.status).toBe('COMPLETED')

    const cancelled = buildFallbackRunProgress({
      status: 'CANCELLED',
      mode: 'SYNC_AND_OPTIMIZE',
      totalUrls: 4,
      processedUrls: 1,
      appliedUrls: 0,
      pendingApprovalUrls: 1,
      failedUrls: 0,
      notifiedAt: null,
      startedAt: '2026-12-08T10:00:00Z',
      finishedAt: '2026-12-08T10:02:00Z',
      errorDetails: 'Stopped',
    })
    expect(cancelled.steps.find((s) => s.key === 'PROCESS_URLS')?.status).toBe('FAILED')
    expect(cancelled.steps.find((s) => s.key === 'FINALIZE')?.status).toBe('SKIPPED')
  })

  it('persists step updates, live enrichment, failure, and cancellation in automation_executions', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at)
      VALUES (1, 'SEO', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?)
    `).run(now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, output_summary)
      VALUES (1, 'e-prog-1', 1, 'RUNNING', 'MANUAL', '{}', '{}')
    `).run()

    const updated = await updateRunStepProgress(db, 1, {
      currentStep: 'SYNC_GSC',
      updates: {
        INIT: { status: 'COMPLETED', summary: 'Started' },
        SYNC_GSC: { status: 'RUNNING', summary: 'Fetching GSC' },
      },
      gscPeriod: {
        currentStart: '2026-11-01',
        currentEnd: '2026-11-28',
        prevStart: '2026-10-04',
        prevEnd: '2026-10-31',
      },
    })
    expect(updated.currentStep).toBe('SYNC_GSC')
    expect(updated.gscPeriod?.currentEnd).toBe('2026-11-28')

    const enriched = enrichLiveRunProgress(updated, 'RUNNING', [
      { url: 'https://ihomestore.vn/p1/', status: 'APPLIED', currentStep: 'APPLIED' },
      { url: 'https://ihomestore.vn/p2/', status: 'RUNNING', currentStep: 'AI_ANALYZING' },
    ])
    expect(enriched.currentStep).toBe('PROCESS_URLS')
    expect(enriched.steps.find((s) => s.key === 'PROCESS_URLS')?.summary).toContain('1/2 URL')

    await markActiveRunStepFailed(db, 1, 'GSC API error')
    const execAfterFail = sqlite.prepare('SELECT output_summary FROM automation_executions WHERE id = 1').get() as {
      output_summary: string
    }
    const parsedFail = extractRunProgress(execAfterFail.output_summary, {
      status: 'FAILED',
      mode: 'SYNC_AND_OPTIMIZE',
      totalUrls: 0,
      processedUrls: 0,
      appliedUrls: 0,
      pendingApprovalUrls: 0,
      failedUrls: 0,
      notifiedAt: null,
      startedAt: now,
      finishedAt: now,
      errorDetails: null,
    })
    expect(parsedFail.steps.find((s) => s.key === 'SYNC_GSC')?.status).toBe('FAILED')
    expect(parsedFail.steps.find((s) => s.key === 'SYNC_GSC')?.summary).toBe('GSC API error')

    await updateRunStepProgress(db, 1, {
      currentStep: 'PROCESS_URLS',
      updates: { PROCESS_URLS: { status: 'RUNNING', summary: 'Working' } },
    })
    await markActiveRunStepCancelled(db, 1, 'Cancelled by admin')
    const execAfterCancel = sqlite.prepare('SELECT output_summary FROM automation_executions WHERE id = 1').get() as {
      output_summary: string
    }
    const parsedCancel = JSON.parse(execAfterCancel.output_summary).progress as {
      steps: Array<{ key: string; status: string }>
    }
    expect(parsedCancel.steps.find((s) => s.key === 'PROCESS_URLS')?.status).toBe('FAILED')
    expect(parsedCancel.steps.find((s) => s.key === 'FINALIZE')?.status).toBe('SKIPPED')
  })
})

describe('additional SEO routes coverage', () => {
  function buildApp() {
    const { db, sqlite } = createTestD1()
    const workflowCreate = vi.fn(async () => ({ id: 'wf-1' }))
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
    return { app, env, db, sqlite, workflowCreate }
  }

  it('rejects pending tasks, blocks rejecting APPLIED tasks, and serves task logs, history, runs, and tracked articles', async () => {
    const { app, env, sqlite } = buildApp()
    const cfgRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const cfg = (await cfgRes.json()) as { jobId: number }

    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (1, 'e1', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(cfg.jobId, now, now)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, total_urls, processed_urls, pending_approval_urls, started_at)
      VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', 2, 2, 1, ?)
    `).run(now)
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, url, wp_post_id, post_type, issue_type, status, created_at, updated_at)
      VALUES
        (10, 1, 'https://ihomestore.vn/p1/', 101, 'post', 'LOW_CTR', 'PENDING_APPROVAL', ?, ?),
        (11, 1, 'https://ihomestore.vn/p2/', 102, 'post', 'LOW_CTR', 'APPLIED', ?, ?)
    `).run(now, now, now, now)
    sqlite.prepare(`
      INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata)
      VALUES (10, 'INFO', 'fetch-wp', 'Loaded post #101', '{"wpPostId":101}')
    `).run()
    sqlite.prepare(`
      INSERT INTO seo_optimization_history (task_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by)
      VALUES (11, 102, 'post', 'https://ihomestore.vn/p2/', 'META_ONLY', '{"title":"Before"}', '{"rankMath":{"seoTitle":"After"}}', '1')
    `).run()
    sqlite.prepare(`
      INSERT INTO seo_tracked_articles (execution_id, wp_post_id, url, title, focus_keyword, wp_status)
      VALUES (1, 200, 'https://ihomestore.vn/new-art/', 'New AI Article', 'robot hut bui', 'publish')
    `).run()
    sqlite.prepare(`
      INSERT INTO gsc_url_snapshots (run_id, site_url, url, period_end_date, clicks, impressions, ctr, position)
      VALUES (1, 'sc-domain:ihomestore.vn', 'https://ihomestore.vn/new-art/', '2026-11-28', 42, 800, 0.0525, 4.2)
    `).run()

    // Reject task 10
    const rejectRes = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/10/reject', { method: 'POST' }), env)
    expect(rejectRes.status).toBe(200)
    const rejected = (await rejectRes.json()) as { status: string; currentStep: string }
    expect(rejected.status).toBe('SKIPPED')
    expect(rejected.currentStep).toBe('REJECTED_BY_USER')

    const runAfterReject = sqlite.prepare('SELECT pending_approval_urls, skipped_urls FROM seo_optimization_runs WHERE id = 1').get() as {
      pending_approval_urls: number
      skipped_urls: number
    }
    expect(runAfterReject).toEqual({ pending_approval_urls: 0, skipped_urls: 1 })

    // Rejecting APPLIED task 11 must return 400
    const badReject = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/11/reject', { method: 'POST' }), env)
    expect(badReject.status).toBe(400)

    // Logs, runs, history, tracked articles
    const logsRes = await app.fetch(new Request('http://localhost/api/automation/seo/tasks/10/logs'), env)
    expect(logsRes.status).toBe(200)
    const logs = (await logsRes.json()) as Array<{ stepName: string }>
    expect(logs.map((l) => l.stepName)).toEqual(['fetch-wp', 'reject'])

    const runsRes = await app.fetch(new Request('http://localhost/api/automation/seo/runs'), env)
    expect(runsRes.status).toBe(200)
    expect((await runsRes.json()) as unknown[]).toHaveLength(1)

    const histRes = await app.fetch(new Request('http://localhost/api/automation/seo/history'), env)
    expect(histRes.status).toBe(200)
    expect((await histRes.json()) as unknown[]).toHaveLength(1)

    const artRes = await app.fetch(new Request('http://localhost/api/automation/seo/tracked-articles'), env)
    expect(artRes.status).toBe(200)
    const arts = (await artRes.json()) as Array<{ url: string; clicks: number; position: number }>
    expect(arts).toHaveLength(1)
    expect(arts[0].clicks).toBe(42)
    expect(arts[0].position).toBe(4.2)
  })

  it('auto-expires stale RUNNING runs (>2h) when starting a new run via POST /runs', async () => {
    const { app, env, sqlite, workflowCreate } = buildApp()
    const cfgRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const cfg = (await cfgRes.json()) as { jobId: number }

    const staleStart = new Date(Date.now() - STALE_RUN_TIMEOUT_MS - 30 * 60_000).toISOString()
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (1, 'stale-1', ?, 'RUNNING', 'MANUAL', '{}', ?, ?)
    `).run(cfg.jobId, staleStart, staleStart)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at)
      VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(staleStart)

    const runRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(runRes.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(1)

    const oldRun = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 1').get() as { status: string }
    expect(oldRun.status).toBe('FAILED')
  })

  it('expires stale RUNNING runs per site without touching active or stale runs on other sites', async () => {
    const { app, env, sqlite, workflowCreate } = buildApp()
    const s1 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 1', gscSiteUrl: 'sc-domain:s1.vn' }),
      }),
      env,
    )).json()) as { id: number }
    const s2 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 2', gscSiteUrl: 'sc-domain:s2.vn' }),
      }),
      env,
    )).json()) as { id: number }

    const job1 = sqlite.prepare('SELECT id FROM automation_jobs WHERE site_id = ?').get(s1.id) as { id: number }
    const staleStart = new Date(Date.now() - STALE_RUN_TIMEOUT_MS - 30 * 60_000).toISOString()
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (10, 'stale-s1', ?, 'RUNNING', 'MANUAL', '{}', ?, ?)
    `).run(job1.id, staleStart, staleStart)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES (10, 10, ?, 'sc-domain:s1.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(s1.id, staleStart)

    const runS2 = await app.fetch(
      new Request(`http://localhost/api/automation/seo/runs?siteId=${s2.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'SYNC_ONLY' }),
      }),
      env,
    )
    expect(runS2.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(1)

    // Site 1's stale run was not touched when Site 2 started a run
    const s1Run = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 10').get() as { status: string }
    expect(s1Run.status).toBe('RUNNING')
  })

  it('POST /tasks/:id/retry on legacy site_id IS NULL task does not expire stale RUNNING runs on other sites', async () => {
    const { app, env, sqlite, workflowCreate } = buildApp()
    const s1 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 1', gscSiteUrl: 'sc-domain:s1.vn' }),
      }),
      env,
    )).json()) as { id: number }
    const s2 = (await (await app.fetch(
      new Request('http://localhost/api/automation/seo/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Site 2', gscSiteUrl: 'sc-domain:s2.vn' }),
      }),
      env,
    )).json()) as { id: number }

    const job1 = sqlite.prepare('SELECT id FROM automation_jobs WHERE site_id = ?').get(s1.id) as { id: number }
    const job2 = sqlite.prepare('SELECT id FROM automation_jobs WHERE site_id = ?').get(s2.id) as { id: number }
    const now = new Date().toISOString()
    const staleStart = new Date(Date.now() - STALE_RUN_TIMEOUT_MS - 30 * 60_000).toISOString()

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (10, 'legacy-1', ?, 'SUCCESS', 'MANUAL', '{}', ?, ?),
        (20, 'stale-s2', ?, 'RUNNING', 'MANUAL', '{}', ?, ?)
    `).run(job1.id, now, now, job2.id, staleStart, staleStart)

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES
        (10, 10, NULL, 'sc-domain:s1.vn', 'SYNC_AND_OPTIMIZE', 1, 'PARTIAL_FAILED', ?),
        (20, 20, ?, 'sc-domain:s2.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(now, s2.id, staleStart)

    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, issue_type, status, created_at, updated_at)
      VALUES (100, 10, NULL, 'https://s1.vn/err/', 'LOW_CTR', 'FAILED', ?, ?)
    `).run(now, now)

    const retryRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/tasks/100/retry', { method: 'POST' }),
      env,
    )
    expect(retryRes.status).toBe(202)
    expect(workflowCreate).toHaveBeenCalledTimes(1)

    // Site 2's stale run must NOT have been expired by legacy task retry
    const s2Run = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 20').get() as { status: string }
    expect(s2Run.status).toBe('RUNNING')
  })
})
