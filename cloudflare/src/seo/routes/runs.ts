import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../../lib/auth'
import { json, nowIso, parseId, serializeRows } from '../../lib/db'
import { readJson } from '../../lib/http'
import { integrationConfig } from '../../integrations/service'
import { dispatchExecution } from '../../integrations/queue'
import type { JsonRecord } from '../../lib/types'
import { addIsoDays, computeGscPeriods } from '../gsc'
import { markActiveRunStepCancelled, summarizeRunTaskRows } from '../progress'
import {
  createInitialRunProgress,
  parseSeoJobConfig,
  type SeoJobConfig,
  type SeoRunMode,
} from '../types'
import {
  ensureSeoJobForSite,
  extractOptionalSiteId,
  findActiveRunForSiteRecord,
  formatRunWithProgress,
  resolveTargetSite,
  siteScopeClause,
} from './helpers'

export const seoRunRoutes = new Hono<AppEnv>()

seoRunRoutes.post('/runs', async (context) => {
  let body: JsonRecord = {}
  const contentType = context.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    body = await readJson(context)
  }

  const userId = context.get('user').id
  const rawSiteId = extractOptionalSiteId(context.req.query('siteId'), body.siteId)
  const site = await resolveTargetSite(context.env, userId, rawSiteId)
  const job = await ensureSeoJobForSite(context.env, site.id, userId)

  const activeRun = await findActiveRunForSiteRecord(context.env.DB, site)
  if (activeRun) {
    throw new HTTPException(409, { message: `Đợt chạy SEO #${activeRun.id} đang hoạt động. Vui lòng đợi hoàn tất.` })
  }

  const jobConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const googleCfg = !site.gscSiteUrl && !jobConfig.siteUrl && site.isDefault
    ? await integrationConfig(context.env, 'GOOGLE')
    : {}
  const siteUrl = site.gscSiteUrl || jobConfig.siteUrl || (typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl : '')
  const mode: SeoRunMode = body.mode === 'SYNC_ONLY' ? 'SYNC_ONLY' : 'SYNC_AND_OPTIMIZE'
  const effectiveConfig: SeoJobConfig = { ...jobConfig, siteId: site.id, siteUrl, mode }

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
    INSERT INTO seo_optimization_runs (execution_id, workflow_instance_id, site_id, site_url, mode, dry_run, status, started_at)
    VALUES (?, ?, ?, ?, ?, ?, 'RUNNING', ?)
    RETURNING id
  `).bind(execRow.id, executionIdStr, site.id, siteUrl, mode, effectiveConfig.dryRun ? 1 : 0, timestamp).first<{ id: number }>()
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
      siteId: site.id,
      mode,
      dryRun: effectiveConfig.dryRun,
    },
    202,
  )
})

seoRunRoutes.get('/overview', async (context) => {
  const userId = context.get('user').id
  const site = await resolveTargetSite(context.env, userId, context.req.query('siteId'))
  const job = await ensureSeoJobForSite(context.env, site.id, userId)
  const jobConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const googleCfg = !site.gscSiteUrl && !jobConfig.siteUrl && site.isDefault
    ? await integrationConfig(context.env, 'GOOGLE')
    : {}
  const siteUrl = site.gscSiteUrl || jobConfig.siteUrl || (typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl : '')
  const daysParam = Number(context.req.query('days') || 28)
  const days = Number.isFinite(daysParam) ? Math.min(90, Math.max(7, Math.round(daysParam))) : 28

  const metricsSiteScope = siteScopeClause('site_id', site)
  const latestDateRow = siteUrl
    ? await context.env.DB.prepare(`
      SELECT MAX(metric_date) AS max_date
      FROM gsc_daily_site_metrics
      WHERE site_url = ? AND ${metricsSiteScope.sql}
    `).bind(siteUrl, ...metricsSiteScope.bindings).first<{ max_date: string | null }>()
    : null

  const anchorEnd = latestDateRow?.max_date || computeGscPeriods().currentEnd
  const currentStart = addIsoDays(anchorEnd, -(days - 1))
  const prevEnd = addIsoDays(currentStart, -1)
  const prevStart = addIsoDays(prevEnd, -(days - 1))

  const dailyRows = siteUrl
    ? await context.env.DB.prepare(`
      SELECT metric_date, clicks, impressions, ctr, position
      FROM gsc_daily_site_metrics
      WHERE site_url = ? AND ${metricsSiteScope.sql} AND metric_date >= ? AND metric_date <= ?
      ORDER BY metric_date ASC
    `).bind(siteUrl, ...metricsSiteScope.bindings, prevStart, anchorEnd).all<{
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

  const pendingSiteScope = siteScopeClause('COALESCE(t.site_id, r.site_id)', site)
  const historySiteScope = siteScopeClause('COALESCE(h.site_id, t.site_id, r.site_id)', site)
  const runSiteScope = siteScopeClause('r.site_id', site)

  const [pendingCounts, impactCounts, latestRun] = await Promise.all([
    context.env.DB.prepare(`
      SELECT COUNT(*) AS count
      FROM seo_url_tasks t
      LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE t.status IN ('PENDING_APPROVAL', 'NEEDS_REVIEW', 'DRY_RUN_READY')
        AND ${pendingSiteScope.sql}
    `).bind(...pendingSiteScope.bindings).first<{ count: number }>(),
    context.env.DB.prepare(`
      SELECT
        COUNT(*) AS evaluated,
        SUM(CASE WHEN h.impact_status = 'IMPROVED' THEN 1 ELSE 0 END) AS improved,
        SUM(CASE WHEN h.impact_status = 'DECLINED' THEN 1 ELSE 0 END) AS declined,
        SUM(CASE WHEN h.impact_status = 'NO_CHANGE' THEN 1 ELSE 0 END) AS no_change
      FROM seo_optimization_history h
      LEFT JOIN seo_url_tasks t ON t.id = h.task_id
      LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE h.is_rolled_back = 0
        AND h.impact_evaluated_at IS NOT NULL
        AND ${historySiteScope.sql}
    `).bind(...historySiteScope.bindings).first<{ evaluated: number; improved: number; declined: number; no_change: number }>(),
    context.env.DB.prepare(`
      SELECT r.*, e.output_summary AS exec_output_summary, e.error_details AS exec_error_details
      FROM seo_optimization_runs r
      LEFT JOIN automation_executions e ON e.id = r.execution_id
      WHERE ${runSiteScope.sql}
      ORDER BY r.id DESC
      LIMIT 1
    `).bind(...runSiteScope.bindings).first<Record<string, unknown>>(),
  ])

  return context.json({
    siteId: site.id,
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

seoRunRoutes.get('/runs', async (context) => {
  const site = await resolveTargetSite(context.env, context.get('user').id, context.req.query('siteId'))
  const runSiteScope = siteScopeClause('r.site_id', site)
  const rows = await context.env.DB.prepare(`
    SELECT r.*, e.output_summary AS exec_output_summary, e.error_details AS exec_error_details
    FROM seo_optimization_runs r
    LEFT JOIN automation_executions e ON e.id = r.execution_id
    WHERE ${runSiteScope.sql}
    ORDER BY r.id DESC
    LIMIT 20
  `).bind(...runSiteScope.bindings).all<Record<string, unknown>>()
  return context.json(rows.results.map((row) => formatRunWithProgress(row)))
})

seoRunRoutes.get('/runs/:id', async (context) => {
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
    const summary = summarizeRunTaskRows(serializedTasks)
    formattedRun.totalUrls = summary.totalUrls || formattedRun.totalUrls
    formattedRun.processedUrls = summary.processed
    formattedRun.appliedUrls = summary.applied
    formattedRun.pendingApprovalUrls = summary.pendingApproval
    formattedRun.skippedUrls = summary.skipped
    formattedRun.failedUrls = summary.failed
    formattedRun.totalTokens = summary.totalTokens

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

seoRunRoutes.post('/runs/:id/cancel', async (context) => {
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

  const summary = summarizeRunTaskRows(taskRows.results)

  await markActiveRunStepCancelled(context.env.DB, run.execution_id, cancelReason)

  await context.env.DB.batch([
    context.env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = 'CANCELLED', total_urls = ?, processed_urls = ?, applied_urls = ?,
          pending_approval_urls = ?, skipped_urls = ?, failed_urls = ?,
          total_tokens = ?, finished_at = ?
      WHERE id = ?
    `).bind(
      summary.totalUrls,
      summary.processed,
      summary.applied,
      summary.pendingApproval,
      summary.skipped,
      summary.failed,
      summary.totalTokens,
      ts,
      id,
    ),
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
