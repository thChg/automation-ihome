import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../auth'
import { json, nowIso, parseId, serializeRow, serializeRows } from '../db'
import { integrationConfig } from '../integrations'
import { dispatchExecution } from '../queue'
import { calculateNextExecution } from '../schedule'
import type { CloudflareEnv, JsonRecord } from '../types'
import { computeGscPeriods } from './gsc'
import { applyTaskToWordPress, GuardrailViolationError, rollbackHistoryRecord } from './apply'
import { enrichLiveRunProgress, extractRunProgress, markActiveRunStepCancelled } from './progress'
import {
  createInitialRunProgress,
  DEFAULT_SEO_JOB_CONFIG,
  parseSeoJobConfig,
  type SeoJobConfig,
  type SeoRunMode,
} from './types'
import { createWordPressSeoAdapter } from './wp-adapter'

export const STALE_RUN_TIMEOUT_MS = 2 * 60 * 60 * 1000

export interface PrimarySeoJobRow {
  id: number
  name: string
  status: string
  schedule_type: string
  cron_expression: string | null
  timezone: string
  schedule_config: string
  job_config: string
  next_execution_at: string
  last_execution_at: string | null
  updated_at: string
}

async function readJsonBody(context: Context<AppEnv>): Promise<JsonRecord> {
  try {
    const body: unknown = await context.req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HTTPException(400, { message: 'Request body must be a JSON object' })
    }
    return body as JsonRecord
  } catch (error) {
    if (error instanceof HTTPException) throw error
    throw new HTTPException(400, { message: 'Invalid JSON request body' })
  }
}

export async function ensurePrimarySeoJob(env: CloudflareEnv, userId: number): Promise<PrimarySeoJobRow> {
  const existing = await env.DB.prepare(`
    SELECT id, name, status, schedule_type, cron_expression, timezone, schedule_config,
           job_config, next_execution_at, last_execution_at, updated_at
    FROM automation_jobs
    WHERE job_type = 'SEO_GSC_OPTIMIZATION'
    ORDER BY id ASC
    LIMIT 1
  `).first<PrimarySeoJobRow>()
  if (existing) return existing

  const googleCfg = await integrationConfig(env, 'GOOGLE')
  const defaultSiteUrl = typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl : ''
  const scheduleConfig = { weekday: 1, hour: 2, minute: 0 }
  const timezone = 'Asia/Ho_Chi_Minh'
  const nextExecutionAt = calculateNextExecution({
    scheduleType: 'WEEKLY',
    timezone,
    scheduleConfig,
  })
  const initialConfig: SeoJobConfig = {
    ...DEFAULT_SEO_JOB_CONFIG,
    siteUrl: defaultSiteUrl,
  }
  const timestamp = nowIso()

  await env.DB.prepare(`
    INSERT INTO automation_jobs
      (name, description, job_type, status, schedule_type, cron_expression, timezone, schedule_config,
       job_config, retry_limit, timeout_seconds, created_by, next_execution_at, created_at, updated_at)
    SELECT ?, ?, 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', NULL, ?, ?, ?, 3, 1800, ?, ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1 FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION'
    )
  `).bind(
    'GSC SEO Auto-Optimization',
    'Đồng bộ dữ liệu Search Console, phân tích và tối ưu Rank Math cho ihomestore.vn',
    timezone,
    json(scheduleConfig),
    json(initialConfig),
    userId,
    nextExecutionAt,
    timestamp,
    timestamp,
  ).run()

  const created = await env.DB.prepare(`
    SELECT id, name, status, schedule_type, cron_expression, timezone, schedule_config,
           job_config, next_execution_at, last_execution_at, updated_at
    FROM automation_jobs
    WHERE job_type = 'SEO_GSC_OPTIMIZATION'
    ORDER BY id ASC
    LIMIT 1
  `).first<PrimarySeoJobRow>()
  if (!created) throw new Error('Failed to create primary SEO optimization job')
  return created
}

function formatPrimaryConfigResponse(row: PrimarySeoJobRow) {
  return {
    jobId: row.id,
    name: row.name,
    status: row.status,
    scheduleType: row.schedule_type,
    timezone: row.timezone,
    scheduleConfig: JSON.parse(row.schedule_config) as JsonRecord,
    nextExecutionAt: row.next_execution_at,
    lastExecutionAt: row.last_execution_at,
    config: parseSeoJobConfig(JSON.parse(row.job_config)),
    updatedAt: row.updated_at,
  }
}

export async function findActiveSeoRun(env: CloudflareEnv): Promise<{ id: number; started_at: string } | null> {
  const cutoffIso = new Date(Date.now() - STALE_RUN_TIMEOUT_MS).toISOString()
  const staleRuns = await env.DB.prepare(`
    SELECT id, execution_id FROM seo_optimization_runs
    WHERE status = 'RUNNING' AND started_at < ?
  `).bind(cutoffIso).all<{ id: number; execution_id: number }>()

  if (staleRuns.results.length > 0) {
    const ts = nowIso()
    await env.DB.batch(
      staleRuns.results.flatMap((row) => [
        env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, row.id),
        env.DB.prepare(`
          UPDATE seo_url_tasks
          SET status = 'FAILED', current_step = 'FAILED_STALE_RUN', error_message = 'Đợt chạy bị timeout quá 2 giờ', updated_at = ?
          WHERE run_id = ? AND status IN ('QUEUED', 'RUNNING')
        `).bind(ts, row.id),
        env.DB.prepare(`
          UPDATE automation_executions
          SET status = 'FAILED', completed_at = ?, error_details = 'SEO optimization run expired (>2h)', updated_at = ?
          WHERE id = ? AND status IN ('PENDING', 'RUNNING')
        `).bind(ts, ts, row.execution_id),
        env.DB.prepare(`
          UPDATE automation_execution_queue
          SET status = 'FAILED', updated_at = ?
          WHERE execution_id = ? AND status IN ('PENDING', 'RUNNING')
        `).bind(ts, row.execution_id),
      ]),
    )
  }

  return env.DB.prepare(`
    SELECT id, started_at FROM seo_optimization_runs
    WHERE status = 'RUNNING'
    ORDER BY id DESC
    LIMIT 1
  `).first<{ id: number; started_at: string }>()
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days))
  const yyyy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function formatRunWithProgress(
  row: Record<string, unknown>,
  liveTasks?: JsonRecord[],
): JsonRecord {
  const { exec_output_summary: rawOutputSummary, exec_error_details: rawErrorDetails, ...runOnly } = row
  const serialized = serializeRow<JsonRecord>(runOnly)
  const errorDetails = typeof rawErrorDetails === 'string' && rawErrorDetails.trim().length > 0
    ? rawErrorDetails
    : null

  let progress = extractRunProgress(rawOutputSummary, {
    status: String(serialized.status || ''),
    mode: String(serialized.mode || 'SYNC_AND_OPTIMIZE'),
    totalUrls: Number(serialized.totalUrls || 0),
    processedUrls: Number(serialized.processedUrls || 0),
    appliedUrls: Number(serialized.appliedUrls || 0),
    pendingApprovalUrls: Number(serialized.pendingApprovalUrls || 0),
    failedUrls: Number(serialized.failedUrls || 0),
    notifiedAt: typeof serialized.notifiedAt === 'string' ? serialized.notifiedAt : null,
    startedAt: String(serialized.startedAt || ''),
    finishedAt: typeof serialized.finishedAt === 'string' ? serialized.finishedAt : null,
    errorDetails,
  })

  if (liveTasks && serialized.status === 'RUNNING') {
    progress = enrichLiveRunProgress(progress, String(serialized.status), liveTasks)
  }

  return {
    ...serialized,
    errorDetails,
    currentStep: progress.currentStep,
    currentStepLabel: progress.currentStepLabel,
    steps: progress.steps,
    gscPeriod: progress.gscPeriod ?? null,
  }
}

export const seoRoutes = new Hono<AppEnv>()

seoRoutes.get('/config', async (context) => {
  const job = await ensurePrimarySeoJob(context.env, context.get('user').id)
  return context.json(formatPrimaryConfigResponse(job))
})

seoRoutes.patch('/config', async (context) => {
  const job = await ensurePrimarySeoJob(context.env, context.get('user').id)
  const body = await readJsonBody(context)
  const currentConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const mergedConfig = parseSeoJobConfig({
    ...currentConfig,
    ...body,
    rules: body.rules && typeof body.rules === 'object'
      ? {
        ...currentConfig.rules,
        ...(body.rules as Record<string, unknown>),
      }
      : currentConfig.rules,
  })

  const status = body.status === 'ACTIVE' || body.status === 'DISABLED' ? body.status : job.status
  const scheduleType = typeof body.scheduleType === 'string' && ['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'].includes(body.scheduleType)
    ? body.scheduleType
    : job.schedule_type
  const scheduleConfig = body.scheduleConfig && typeof body.scheduleConfig === 'object' && !Array.isArray(body.scheduleConfig)
    ? (body.scheduleConfig as JsonRecord)
    : (JSON.parse(job.schedule_config) as JsonRecord)
  const nextExecutionAt = calculateNextExecution({
    scheduleType,
    cronExpression: job.cron_expression,
    timezone: job.timezone,
    scheduleConfig,
  })

  const updated = await context.env.DB.prepare(`
    UPDATE automation_jobs
    SET status = ?, schedule_type = ?, schedule_config = ?, job_config = ?, next_execution_at = ?, updated_at = ?
    WHERE id = ?
    RETURNING id, name, status, schedule_type, cron_expression, timezone, schedule_config,
              job_config, next_execution_at, last_execution_at, updated_at
  `).bind(
    status,
    scheduleType,
    json(scheduleConfig),
    json(mergedConfig),
    nextExecutionAt,
    nowIso(),
    job.id,
  ).first<PrimarySeoJobRow>()
  if (!updated) throw new Error('Failed to update primary SEO job')
  return context.json(formatPrimaryConfigResponse(updated))
})

seoRoutes.post('/runs', async (context) => {
  const job = await ensurePrimarySeoJob(context.env, context.get('user').id)
  const activeRun = await findActiveSeoRun(context.env)
  if (activeRun) {
    throw new HTTPException(409, { message: `Đợt chạy SEO #${activeRun.id} đang hoạt động. Vui lòng đợi hoàn tất.` })
  }

  let body: JsonRecord = {}
  const contentType = context.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    body = await readJsonBody(context)
  }

  const jobConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const googleCfg = await integrationConfig(context.env, 'GOOGLE')
  const siteUrl = jobConfig.siteUrl || (typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl : '')
  const mode: SeoRunMode = body.mode === 'SYNC_ONLY' ? 'SYNC_ONLY' : 'SYNC_AND_OPTIMIZE'
  const effectiveConfig: SeoJobConfig = { ...jobConfig, siteUrl, mode }

  const timestamp = nowIso()
  const initialProgress = createInitialRunProgress(timestamp, 'Đang chờ Cloudflare Workflow khởi chạy…')
  const executionIdStr = `manual-seo-${job.id}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
  const execRow = await context.env.DB.prepare(`
    INSERT INTO automation_executions (execution_id, job_id, status, trigger_type, input_snapshot, output_summary, created_at, updated_at)
    VALUES (?, ?, 'PENDING', 'MANUAL', ?, ?, ?, ?)
    RETURNING id, execution_id
  `).bind(executionIdStr, job.id, json(effectiveConfig), json({ progress: initialProgress }), timestamp, timestamp).first<{ id: number; execution_id: string }>()
  if (!execRow) throw new Error('Failed to create execution record')

  const runRow = await context.env.DB.prepare(`
    INSERT INTO seo_optimization_runs (execution_id, workflow_instance_id, site_url, mode, dry_run, status, started_at)
    VALUES (?, ?, ?, ?, ?, 'RUNNING', ?)
    RETURNING id
  `).bind(execRow.id, executionIdStr, siteUrl, mode, effectiveConfig.dryRun ? 1 : 0, timestamp).first<{ id: number }>()
  if (!runRow) throw new Error('Failed to create seo_optimization_runs record')

  await context.env.DB.prepare(`
    INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
    VALUES (?, 'PENDING', ?, ?, ?, ?)
  `).bind(execRow.id, timestamp, executionIdStr, timestamp, timestamp).run()

  try {
    await dispatchExecution(context.env, execRow.id)
  } catch (dispatchError) {
    const failTs = nowIso()
    const errMsg = dispatchError instanceof Error ? dispatchError.message : String(dispatchError)
    await context.env.DB.batch([
      context.env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(failTs, runRow.id),
      context.env.DB.prepare(`UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ? WHERE id = ?`).bind(failTs, errMsg.slice(0, 500), failTs, execRow.id),
      context.env.DB.prepare(`UPDATE automation_execution_queue SET status = 'FAILED', updated_at = ? WHERE execution_id = ?`).bind(failTs, execRow.id),
    ])
    throw dispatchError
  }

  return context.json(
    {
      runId: runRow.id,
      executionId: execRow.id,
      workflowInstanceId: executionIdStr,
      mode,
      dryRun: effectiveConfig.dryRun,
    },
    202,
  )
})

seoRoutes.get('/overview', async (context) => {
  const job = await ensurePrimarySeoJob(context.env, context.get('user').id)
  const jobConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const googleCfg = await integrationConfig(context.env, 'GOOGLE')
  const siteUrl = jobConfig.siteUrl || (typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl : '')
  const daysParam = Number(context.req.query('days') || 28)
  const days = Number.isFinite(daysParam) ? Math.min(90, Math.max(7, Math.round(daysParam))) : 28

  const latestDateRow = siteUrl
    ? await context.env.DB.prepare(`
      SELECT MAX(metric_date) AS max_date FROM gsc_daily_site_metrics WHERE site_url = ?
    `).bind(siteUrl).first<{ max_date: string | null }>()
    : null

  const anchorEnd = latestDateRow?.max_date || computeGscPeriods().currentEnd
  const currentStart = addDaysToIsoDate(anchorEnd, -(days - 1))
  const prevEnd = addDaysToIsoDate(currentStart, -1)
  const prevStart = addDaysToIsoDate(prevEnd, -(days - 1))

  const dailyRows = siteUrl
    ? await context.env.DB.prepare(`
      SELECT metric_date, clicks, impressions, ctr, position
      FROM gsc_daily_site_metrics
      WHERE site_url = ? AND metric_date >= ? AND metric_date <= ?
      ORDER BY metric_date ASC
    `).bind(siteUrl, prevStart, anchorEnd).all<{
      metric_date: string
      clicks: number
      impressions: number
      ctr: number
      position: number
    }>()
    : { results: [] }

  const aggregate = (rows: typeof dailyRows.results) => {
    const clicks = rows.reduce((sum, r) => sum + Number(r.clicks || 0), 0)
    const impressions = rows.reduce((sum, r) => sum + Number(r.impressions || 0), 0)
    const ctr = impressions > 0 ? clicks / impressions : 0
    const weightedPos = rows.reduce((sum, r) => sum + Number(r.position || 0) * Math.max(1, Number(r.impressions || 0)), 0)
    const totalWeight = rows.reduce((sum, r) => sum + Math.max(1, Number(r.impressions || 0)), 0)
    const position = rows.length > 0 ? weightedPos / totalWeight : 0
    return { clicks, impressions, ctr, position }
  }

  const currentRows = dailyRows.results.filter((r) => r.metric_date >= currentStart)
  const prevRows = dailyRows.results.filter((r) => r.metric_date < currentStart)
  const cur = aggregate(currentRows)
  const prev = aggregate(prevRows)

  const pctDelta = (c: number, p: number) => (p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : c > 0 ? 100 : 0)

  const [pendingCounts, impactCounts, latestRun] = await Promise.all([
    context.env.DB.prepare(`
      SELECT COUNT(*) AS count FROM seo_url_tasks
      WHERE status IN ('PENDING_APPROVAL', 'NEEDS_REVIEW', 'DRY_RUN_READY')
    `).first<{ count: number }>(),
    context.env.DB.prepare(`
      SELECT
        COUNT(*) AS evaluated,
        SUM(CASE WHEN impact_status = 'IMPROVED' THEN 1 ELSE 0 END) AS improved,
        SUM(CASE WHEN impact_status = 'DECLINED' THEN 1 ELSE 0 END) AS declined,
        SUM(CASE WHEN impact_status = 'NO_CHANGE' THEN 1 ELSE 0 END) AS no_change
      FROM seo_optimization_history
      WHERE is_rolled_back = 0 AND impact_evaluated_at IS NOT NULL
    `).first<{ evaluated: number; improved: number; declined: number; no_change: number }>(),
    context.env.DB.prepare(`
      SELECT r.*, e.output_summary AS exec_output_summary, e.error_details AS exec_error_details
      FROM seo_optimization_runs r
      LEFT JOIN automation_executions e ON e.id = r.execution_id
      ORDER BY r.id DESC
      LIMIT 1
    `).first<Record<string, unknown>>(),
  ])

  return context.json({
    siteUrl,
    period: { currentStart, currentEnd: anchorEnd, prevStart, prevEnd, days },
    kpis: {
      clicks: cur.clicks,
      prevClicks: prev.clicks,
      clicksDeltaPct: pctDelta(cur.clicks, prev.clicks),
      impressions: cur.impressions,
      prevImpressions: prev.impressions,
      impressionsDeltaPct: pctDelta(cur.impressions, prev.impressions),
      ctr: Math.round(cur.ctr * 10000) / 10000,
      prevCtr: Math.round(prev.ctr * 10000) / 10000,
      ctrDeltaPct: Math.round((cur.ctr - prev.ctr) * 10000) / 100,
      position: Math.round(cur.position * 10) / 10,
      prevPosition: Math.round(prev.position * 10) / 10,
      positionDelta: Math.round((cur.position - prev.position) * 10) / 10,
    },
    pendingReviewCount: Number(pendingCounts?.count || 0),
    impactSummary: {
      evaluated: Number(impactCounts?.evaluated || 0),
      improved: Number(impactCounts?.improved || 0),
      declined: Number(impactCounts?.declined || 0),
      noChange: Number(impactCounts?.no_change || 0),
    },
    latestRun: latestRun ? formatRunWithProgress(latestRun) : null,
    dailySeries: dailyRows.results.map((r) => ({
      date: r.metric_date,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
      period: r.metric_date >= currentStart ? 'current' : 'previous',
    })),
  })
})

seoRoutes.get('/runs', async (context) => {
  const rows = await context.env.DB.prepare(`
    SELECT r.*, e.output_summary AS exec_output_summary, e.error_details AS exec_error_details
    FROM seo_optimization_runs r
    LEFT JOIN automation_executions e ON e.id = r.execution_id
    ORDER BY r.id DESC
    LIMIT 20
  `).all<Record<string, unknown>>()
  return context.json(rows.results.map((row) => formatRunWithProgress(row)))
})

seoRoutes.get('/runs/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid run id' })
  const run = await context.env.DB.prepare(`
    SELECT r.*, e.output_summary AS exec_output_summary, e.error_details AS exec_error_details
    FROM seo_optimization_runs r
    LEFT JOIN automation_executions e ON e.id = r.execution_id
    WHERE r.id = ?
  `).bind(id).first<Record<string, unknown>>()
  if (!run) throw new HTTPException(404, { message: 'SEO run not found' })
  const tasks = await context.env.DB.prepare(`
    SELECT * FROM seo_url_tasks WHERE run_id = ? ORDER BY id ASC
  `).bind(id).all<Record<string, unknown>>()
  const serializedTasks = serializeRows<JsonRecord>(tasks.results)
  const formattedRun = formatRunWithProgress(run, serializedTasks)

  if (formattedRun.status === 'RUNNING') {
    let processedUrls = 0
    let appliedUrls = 0
    let pendingApprovalUrls = 0
    let skippedUrls = 0
    let failedUrls = 0
    let totalTokens = 0
    for (const task of serializedTasks) {
      const st = String(task.status || '')
      if (st !== 'QUEUED' && st !== 'RUNNING') processedUrls += 1
      if (st === 'APPLIED') appliedUrls += 1
      if (st === 'PENDING_APPROVAL' || st === 'NEEDS_REVIEW' || st === 'DRY_RUN_READY') pendingApprovalUrls += 1
      if (st === 'SKIPPED') skippedUrls += 1
      if (st === 'FAILED') failedUrls += 1
      const usage = task.tokenUsageJson as { totalTokens?: number } | null
      totalTokens += Number(usage?.totalTokens || 0)
    }
    formattedRun.totalUrls = serializedTasks.length || formattedRun.totalUrls
    formattedRun.processedUrls = processedUrls
    formattedRun.appliedUrls = appliedUrls
    formattedRun.pendingApprovalUrls = pendingApprovalUrls
    formattedRun.skippedUrls = skippedUrls
    formattedRun.failedUrls = failedUrls
    formattedRun.totalTokens = totalTokens

    const instanceId = typeof formattedRun.workflowInstanceId === 'string' ? formattedRun.workflowInstanceId : ''
    if (instanceId && context.env.SEO_OPT_WORKFLOW && typeof context.env.SEO_OPT_WORKFLOW.get === 'function') {
      try {
        const instance = await context.env.SEO_OPT_WORKFLOW.get(instanceId)
        const wfStatus = await instance.status()
        formattedRun.workflowEngineStatus = wfStatus.status
      } catch {
        formattedRun.workflowEngineStatus = null
      }
    }
  }

  return context.json({
    ...formattedRun,
    tasks: serializedTasks,
  })
})

seoRoutes.post('/runs/:id/cancel', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid run id' })

  const run = await context.env.DB.prepare(`
    SELECT id, execution_id, workflow_instance_id, status
    FROM seo_optimization_runs
    WHERE id = ?
  `).bind(id).first<{
    id: number
    execution_id: number
    workflow_instance_id: string | null
    status: string
  }>()
  if (!run) throw new HTTPException(404, { message: 'SEO run not found' })
  if (run.status !== 'RUNNING') {
    throw new HTTPException(409, { message: `Đợt chạy SEO #${id} đã kết thúc (${run.status}), không thể dừng.` })
  }

  let terminatedEngine = false
  if (run.workflow_instance_id && context.env.SEO_OPT_WORKFLOW && typeof context.env.SEO_OPT_WORKFLOW.get === 'function') {
    try {
      const instance = await context.env.SEO_OPT_WORKFLOW.get(run.workflow_instance_id)
      if (typeof instance.terminate === 'function') {
        await instance.terminate()
        terminatedEngine = true
      }
    } catch {
      // Best-effort termination; D1 cancellation below guarantees workflow exits cleanly
    }
  }

  const ts = nowIso()
  const cancelReason = 'Đợt chạy đã bị dừng bởi người dùng'

  await context.env.DB.prepare(`
    UPDATE seo_url_tasks
    SET status = 'SKIPPED', current_step = 'CANCELLED_BY_USER', error_message = ?, updated_at = ?
    WHERE run_id = ? AND status IN ('QUEUED', 'RUNNING')
  `).bind('Đã dừng bởi người dùng', ts, id).run()

  const taskRows = await context.env.DB.prepare(`
    SELECT status, token_usage_json FROM seo_url_tasks WHERE run_id = ?
  `).bind(id).all<{ status: string; token_usage_json: string | null }>()

  let processed = 0
  let applied = 0
  let pendingApproval = 0
  let skipped = 0
  let failed = 0
  let totalTokens = 0
  for (const row of taskRows.results) {
    if (row.status !== 'QUEUED' && row.status !== 'RUNNING') processed += 1
    if (row.status === 'APPLIED') applied += 1
    if (row.status === 'PENDING_APPROVAL' || row.status === 'NEEDS_REVIEW' || row.status === 'DRY_RUN_READY') pendingApproval += 1
    if (row.status === 'SKIPPED') skipped += 1
    if (row.status === 'FAILED') failed += 1
    if (row.token_usage_json) {
      try {
        const usage = JSON.parse(row.token_usage_json) as { totalTokens?: number }
        totalTokens += Number(usage.totalTokens || 0)
      } catch {
        // ignore
      }
    }
  }

  await markActiveRunStepCancelled(context.env.DB, run.execution_id, cancelReason)

  await context.env.DB.batch([
    context.env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = 'CANCELLED', total_urls = ?, processed_urls = ?, applied_urls = ?,
          pending_approval_urls = ?, skipped_urls = ?, failed_urls = ?,
          total_tokens = ?, finished_at = ?
      WHERE id = ?
    `).bind(taskRows.results.length, processed, applied, pendingApproval, skipped, failed, totalTokens, ts, id),
    context.env.DB.prepare(`
      UPDATE automation_executions
      SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ?
      WHERE id = ?
    `).bind(ts, cancelReason, ts, run.execution_id),
    context.env.DB.prepare(`
      UPDATE automation_execution_queue SET status = 'FAILED', updated_at = ? WHERE execution_id = ?
    `).bind(ts, run.execution_id),
  ])

  return context.json({
    runId: id,
    status: 'CANCELLED',
    terminatedEngine,
  })
})

seoRoutes.get('/tasks/:id/logs', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })
  const rows = await context.env.DB.prepare(`
    SELECT * FROM seo_task_logs WHERE task_id = ? ORDER BY id ASC
  `).bind(id).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

seoRoutes.post('/tasks/:id/approve', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })

  let body: JsonRecord = {}
  const contentType = context.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    body = await readJsonBody(context)
  }

  const wpAdapter = await createWordPressSeoAdapter(context.env)
  try {
    const result = await applyTaskToWordPress(context.env, wpAdapter, {
      taskId: id,
      appliedBy: String(context.get('user').id),
      overrides: {
        seoTitle: typeof body.seoTitle === 'string' ? body.seoTitle : undefined,
        seoDescription: typeof body.seoDescription === 'string' ? body.seoDescription : undefined,
        applyFaq: typeof body.applyFaq === 'boolean' ? body.applyFaq : undefined,
        replaceExistingFaq: typeof body.replaceExistingFaq === 'boolean' ? body.replaceExistingFaq : undefined,
        faqHtml: typeof body.faqHtml === 'string' ? body.faqHtml : undefined,
      },
    })

    const taskRow = await context.env.DB.prepare('SELECT run_id FROM seo_url_tasks WHERE id = ?').bind(id).first<{ run_id: number }>()
    if (taskRow) {
      const counts = await context.env.DB.prepare(`
        SELECT
          SUM(CASE WHEN status = 'APPLIED' THEN 1 ELSE 0 END) AS applied,
          SUM(CASE WHEN status IN ('PENDING_APPROVAL', 'NEEDS_REVIEW', 'DRY_RUN_READY') THEN 1 ELSE 0 END) AS pending
        FROM seo_url_tasks WHERE run_id = ?
      `).bind(taskRow.run_id).first<{ applied: number; pending: number }>()
      await context.env.DB.prepare(`
        UPDATE seo_optimization_runs SET applied_urls = ?, pending_approval_urls = ? WHERE id = ?
      `).bind(Number(counts?.applied || 0), Number(counts?.pending || 0), taskRow.run_id).run()
    }

    return context.json(result)
  } catch (error) {
    if (error instanceof GuardrailViolationError) {
      return context.json({ message: error.message, guardrailIssues: error.issues }, 400)
    }
    throw error
  }
})

seoRoutes.post('/tasks/:id/retry', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })

  const task = await context.env.DB.prepare(`
    SELECT t.id, t.run_id, t.status, r.execution_id
    FROM seo_url_tasks t
    JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE t.id = ?
  `).bind(id).first<{ id: number; run_id: number; status: string; execution_id: number }>()
  if (!task) throw new HTTPException(404, { message: 'SEO task not found' })
  if (task.status !== 'FAILED') {
    throw new HTTPException(400, { message: 'Chỉ có thể chạy lại các URL đang ở trạng thái FAILED' })
  }

  const activeRun = await findActiveSeoRun(context.env)
  if (activeRun) {
    throw new HTTPException(409, { message: `Đợt chạy SEO #${activeRun.id} đang hoạt động. Vui lòng đợi hoàn tất.` })
  }

  const ts = nowIso()
  const workflowInstanceId = `seo-retry-${task.id}-${Date.now()}`
  await context.env.DB.batch([
    context.env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = 'RUNNING', workflow_instance_id = ?, started_at = ?, finished_at = NULL
      WHERE id = ?
    `).bind(workflowInstanceId, ts, task.run_id),
    context.env.DB.prepare(`
      UPDATE automation_executions
      SET status = 'RUNNING', completed_at = NULL, updated_at = ?
      WHERE id = ?
    `).bind(ts, task.execution_id),
    context.env.DB.prepare(`
      UPDATE seo_url_tasks SET status = 'QUEUED', current_step = 'QUEUED', error_message = NULL, updated_at = ? WHERE id = ?
    `).bind(ts, task.id),
  ])

  try {
    await context.env.SEO_OPT_WORKFLOW.create({
      id: workflowInstanceId,
      params: {
        executionId: task.execution_id,
        runId: task.run_id,
        retryTaskId: task.id,
      },
    })
  } catch (workflowError) {
    const failTs = nowIso()
    const errMsg = workflowError instanceof Error ? workflowError.message : String(workflowError)
    await context.env.DB.batch([
      context.env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(failTs, task.run_id),
      context.env.DB.prepare(`UPDATE seo_url_tasks SET status = 'FAILED', current_step = 'FAILED', error_message = ?, updated_at = ? WHERE id = ?`).bind(errMsg.slice(0, 500), failTs, task.id),
      context.env.DB.prepare(`UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ? WHERE id = ?`).bind(failTs, errMsg.slice(0, 500), failTs, task.execution_id),
    ])
    throw workflowError
  }

  return context.json({ taskId: task.id, runId: task.run_id, workflowInstanceId }, 202)
})

seoRoutes.post('/tasks/:id/reject', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })
  const task = await context.env.DB.prepare('SELECT id, status FROM seo_url_tasks WHERE id = ?')
    .bind(id).first<{ id: number; status: string }>()
  if (!task) throw new HTTPException(404, { message: 'SEO task not found' })
  if (task.status === 'APPLIED') {
    throw new HTTPException(400, { message: 'Task đã được áp dụng, hãy dùng Rollback thay vì Reject' })
  }
  const timestamp = nowIso()
  const updated = await context.env.DB.prepare(`
    UPDATE seo_url_tasks SET status = 'SKIPPED', current_step = 'REJECTED_BY_USER', updated_at = ?
    WHERE id = ? RETURNING *
  `).bind(timestamp, id).first<Record<string, unknown>>()
  await context.env.DB.prepare(`
    INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
    VALUES (?, 'INFO', 'reject', 'Người dùng đã bỏ qua đề xuất này', ?, ?)
  `).bind(id, json({ userId: context.get('user').id }), timestamp).run()
  return context.json(serializeRow(updated!))
})

seoRoutes.get('/history', async (context) => {
  const rows = await context.env.DB.prepare(`
    SELECT * FROM seo_optimization_history ORDER BY applied_at DESC, id DESC LIMIT 100
  `).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

seoRoutes.post('/history/:id/rollback', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid history id' })
  const wpAdapter = await createWordPressSeoAdapter(context.env)
  const result = await rollbackHistoryRecord(context.env, wpAdapter, id, context.get('user').id)
  return context.json(result)
})

seoRoutes.get('/tracked-articles', async (context) => {
  const rows = await context.env.DB.prepare(`
    SELECT
      a.id, a.execution_id, a.wp_post_id, a.url, a.title, a.focus_keyword,
      a.wp_status, a.last_synced_at, a.published_at,
      s.clicks, s.impressions, s.ctr, s.position, s.period_end_date
    FROM seo_tracked_articles a
    LEFT JOIN gsc_url_snapshots s
      ON s.id = (
        SELECT s2.id FROM gsc_url_snapshots s2
        WHERE s2.url = a.url
        ORDER BY s2.period_end_date DESC, s2.id DESC
        LIMIT 1
      )
    ORDER BY a.published_at DESC, a.id DESC
    LIMIT 100
  `).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})
