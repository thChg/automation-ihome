import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { json, nowIso } from '../db'
import { googleAccessToken, integrationConfig, integrationCredentials } from '../integrations'
import type { CloudflareEnv } from '../types'
import { analyzeUrlWithAi, type AnalyzeUrlInput, type AnalyzeUrlOutput } from './ai'
import { applyTaskToWordPress, sendZaloRunSummary } from './apply'
import {
  addIsoDays,
  classifyAndRankCandidates,
  classifyUrlIssue,
  computeGscPeriods,
  computeGscPeriodsFromEndDate,
  evaluateImpactStatus,
  fetchGscDailySiteMetrics,
  fetchGscPageMetrics,
  fetchGscTopQueriesForUrl,
  type GscDailyMetric,
  type GscPageMetric,
  type GscQueryMetric,
} from './gsc'
import { normalizeSeoUrl, validateSeoProposal } from './guardrails'
import {
  extractRunProgress,
  markActiveRunStepFailed,
  parseOutputSummaryObject,
  updateRunStepProgress,
} from './progress'
import {
  parseSeoJobConfig,
  type SeoIssueType,
  type SeoJobConfig,
  type SeoRunGscPeriod,
  type SeoTaskStatus,
  type SeoWorkflowParams,
} from './types'
import { createWordPressSeoAdapter, type WordPressSeoAdapter } from './wp-adapter'

export const STALE_RUN_TIMEOUT_MS = 2 * 60 * 60 * 1000

const WP_RETRY_OPTIONS = {
  retries: {
    limit: 3,
    delay: '15 seconds' as const,
    backoff: 'exponential' as const,
  },
}

const AI_RETRY_OPTIONS = {
  retries: {
    limit: 2,
    delay: '5 seconds' as const,
    backoff: 'exponential' as const,
  },
}

export interface WorkflowDeps {
  getGoogleToken?: (env: CloudflareEnv) => Promise<string>
  createWpAdapter?: (env: CloudflareEnv) => Promise<WordPressSeoAdapter>
  fetchDailyMetrics?: typeof fetchGscDailySiteMetrics
  fetchPageMetrics?: typeof fetchGscPageMetrics
  fetchTopQueries?: typeof fetchGscTopQueriesForUrl
  analyzeAi?: (env: CloudflareEnv, input: AnalyzeUrlInput) => Promise<AnalyzeUrlOutput>
  onAutoApply?: (env: CloudflareEnv, wpAdapter: WordPressSeoAdapter, taskId: number) => Promise<void>
  sendZaloSummary?: typeof sendZaloRunSummary
  now?: () => Date
}

async function defaultGetGoogleToken(env: CloudflareEnv): Promise<string> {
  const credentials = await integrationCredentials<{ refreshToken: string }>(env, 'GOOGLE')
  if (!credentials?.refreshToken) throw new Error('Google integration is not connected')
  return googleAccessToken(env, credentials.refreshToken)
}

async function addTaskLog(
  db: D1Database,
  taskId: number,
  level: 'INFO' | 'WARN' | 'ERROR',
  stepName: string,
  message: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await db.prepare(`
    INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(taskId, level, stepName, message, json(metadata), nowIso()).run()
}

export async function recordTrackedArticle(
  db: D1Database,
  input: {
    executionId: number | null
    wpPostId: number
    url: string
    title: string
    focusKeyword: string | null
    wpStatus: 'draft' | 'publish' | 'trash'
  },
): Promise<void> {
  const ts = nowIso()
  let normalized = input.url
  if (input.wpStatus === 'publish') {
    try {
      normalized = normalizeSeoUrl(input.url)
    } catch {
      normalized = input.url
    }
  }
  await db.prepare(`
    INSERT INTO seo_tracked_articles
      (execution_id, wp_post_id, url, title, focus_keyword, wp_status, last_synced_at, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(wp_post_id) DO UPDATE SET
      execution_id = COALESCE(excluded.execution_id, seo_tracked_articles.execution_id),
      url = excluded.url,
      title = excluded.title,
      focus_keyword = COALESCE(excluded.focus_keyword, seo_tracked_articles.focus_keyword),
      wp_status = excluded.wp_status,
      last_synced_at = excluded.last_synced_at
  `).bind(
    input.executionId,
    input.wpPostId,
    normalized,
    input.title,
    input.focusKeyword,
    input.wpStatus,
    ts,
    ts,
  ).run()
}

export async function syncDraftTrackedArticles(
  db: D1Database,
  wpAdapter: WordPressSeoAdapter,
  limit = 10,
): Promise<{ checked: number; promoted: number }> {
  const rows = await db.prepare(`
    SELECT id, wp_post_id, url, title
    FROM seo_tracked_articles
    WHERE wp_status != 'publish' AND wp_status != 'trash'
    ORDER BY COALESCE(last_synced_at, published_at) ASC, id ASC
    LIMIT ?
  `).bind(Math.min(20, Math.max(1, limit))).all<{ id: number; wp_post_id: number; url: string; title: string }>()

  let checked = 0
  let promoted = 0
  for (const row of rows.results) {
    checked += 1
    try {
      const live = await wpAdapter.resolvePostStatusById(row.wp_post_id)
      const ts = nowIso()
      if (!live) {
        await db.prepare(`UPDATE seo_tracked_articles SET last_synced_at = ? WHERE id = ?`).bind(ts, row.id).run()
        continue
      }
      if (live.status === 'publish') {
        let normalizedUrl = live.link
        try {
          normalizedUrl = normalizeSeoUrl(live.link)
        } catch {
          normalizedUrl = live.link
        }
        await db.prepare(`
          UPDATE seo_tracked_articles
          SET url = ?, title = COALESCE(NULLIF(?, ''), title), wp_status = 'publish', last_synced_at = ?, published_at = ?
          WHERE id = ?
        `).bind(normalizedUrl, live.title, ts, ts, row.id).run()
        promoted += 1
      } else {
        const nextStatus = live.status === 'trash' ? 'trash' : 'draft'
        await db.prepare(`
          UPDATE seo_tracked_articles SET wp_status = ?, last_synced_at = ? WHERE id = ?
        `).bind(nextStatus, ts, row.id).run()
      }
    } catch {
      // non-blocking per article so one WP error never aborts GSC sync
    }
  }

  return { checked, promoted }
}

function formatUtcIsoDate(date: Date): string {
  const yyyy = date.getUTCFullYear()
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(date.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export async function evaluatePending28DayImpacts(
  db: D1Database,
  accessToken: string,
  siteUrl: string,
  now = new Date(),
  fetchPagesFn: typeof fetchGscPageMetrics = fetchGscPageMetrics,
): Promise<{ evaluated: number; improved: number; declined: number; noChange: number }> {
  const cutoffIso = new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000).toISOString()
  const rows = await db.prepare(`
    SELECT id, url, applied_at, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position
    FROM seo_optimization_history
    WHERE is_rolled_back = 0 AND impact_evaluated_at IS NULL AND applied_at <= ?
    ORDER BY applied_at ASC
    LIMIT 30
  `).bind(cutoffIso).all<{
    id: number
    url: string
    applied_at: string
    baseline_clicks: number
    baseline_impressions: number
    baseline_ctr: number
    baseline_position: number
  }>()

  let evaluated = 0
  let improved = 0
  let declined = 0
  let noChange = 0
  const maxEnd = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)

  for (const row of rows.results) {
    const appliedDate = new Date(row.applied_at)
    const startDate = new Date(appliedDate.getTime() + 1 * 24 * 60 * 60 * 1000)
    const idealEnd = new Date(appliedDate.getTime() + 28 * 24 * 60 * 60 * 1000)
    const endDate = idealEnd < maxEnd ? idealEnd : maxEnd
    if (endDate <= startDate) continue

    const gscRows = await fetchPagesFn(
      accessToken,
      siteUrl,
      formatUtcIsoDate(startDate),
      formatUtcIsoDate(endDate),
      row.url,
    )
    const matched = gscRows.find((r) => {
      try {
        return normalizeSeoUrl(r.url) === normalizeSeoUrl(row.url)
      } catch {
        return r.url === row.url
      }
    }) || gscRows[0]

    const post28d = matched
      ? { clicks: matched.clicks, impressions: matched.impressions, ctr: matched.ctr, position: matched.position }
      : { clicks: 0, impressions: 0, ctr: 0, position: 0 }

    const status = evaluateImpactStatus(
      {
        clicks: Number(row.baseline_clicks || 0),
        impressions: Number(row.baseline_impressions || 0),
        ctr: Number(row.baseline_ctr || 0),
        position: Number(row.baseline_position || 0),
      },
      post28d,
    )

    await db.prepare(`
      UPDATE seo_optimization_history
      SET post_28d_clicks = ?, post_28d_impressions = ?, post_28d_ctr = ?, post_28d_position = ?,
          impact_status = ?, impact_evaluated_at = ?
      WHERE id = ?
    `).bind(
      post28d.clicks,
      post28d.impressions,
      post28d.ctr,
      post28d.position,
      status,
      now.toISOString(),
      row.id,
    ).run()

    evaluated += 1
    if (status === 'IMPROVED') improved += 1
    else if (status === 'DECLINED') declined += 1
    else noChange += 1
  }

  return { evaluated, improved, declined, noChange }
}

export async function acquireRunLock(
  db: D1Database,
  currentRunId: number,
  now = new Date(),
): Promise<{ acquired: boolean; expiredRunIds: number[] }> {
  const cutoffIso = new Date(now.getTime() - STALE_RUN_TIMEOUT_MS).toISOString()
  const staleRows = await db.prepare(`
    SELECT id, execution_id FROM seo_optimization_runs
    WHERE status = 'RUNNING' AND id != ? AND started_at < ?
  `).bind(currentRunId, cutoffIso).all<{ id: number; execution_id: number }>()

  const expiredRunIds = staleRows.results.map((r) => r.id)
  if (staleRows.results.length > 0) {
    const ts = now.toISOString()
    const statements = staleRows.results.flatMap((row) => [
      db.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, row.id),
      db.prepare(`
        UPDATE seo_url_tasks
        SET status = 'FAILED', current_step = 'FAILED_STALE_RUN', error_message = 'Đợt chạy bị timeout quá 2 giờ', updated_at = ?
        WHERE run_id = ? AND status IN ('QUEUED', 'RUNNING')
      `).bind(ts, row.id),
      db.prepare(`
        UPDATE automation_executions
        SET status = 'FAILED', completed_at = ?, error_details = 'SEO optimization run expired (>2h)', updated_at = ?
        WHERE id = ? AND status IN ('PENDING', 'RUNNING')
      `).bind(ts, ts, row.execution_id),
      db.prepare(`
        UPDATE automation_execution_queue
        SET status = 'FAILED', updated_at = ?
        WHERE execution_id = ? AND status IN ('PENDING', 'RUNNING')
      `).bind(ts, row.execution_id),
    ])
    await db.batch(statements)
  }

  const otherActive = await db.prepare(`
    SELECT id FROM seo_optimization_runs
    WHERE status = 'RUNNING' AND id != ?
    LIMIT 1
  `).bind(currentRunId).first<{ id: number }>()

  return { acquired: !otherActive, expiredRunIds }
}

async function loadExecutionAndRun(env: CloudflareEnv, params: SeoWorkflowParams) {
  const execRow = await env.DB.prepare(`
    SELECT e.id, e.execution_id, e.job_id, e.input_snapshot, j.job_config
    FROM automation_executions e
    JOIN automation_jobs j ON j.id = e.job_id
    WHERE e.id = ?
  `).bind(params.executionId).first<{
    id: number
    execution_id: string
    job_id: number
    input_snapshot: string
    job_config: string
  }>()
  if (!execRow) throw new Error(`Execution ${params.executionId} not found`)

  const jobCfg = JSON.parse(execRow.job_config || '{}') as Record<string, unknown>
  const snapCfg = JSON.parse(execRow.input_snapshot || '{}') as Record<string, unknown>
  const googleCfg = await integrationConfig(env, 'GOOGLE')
  const merged = parseSeoJobConfig({
    ...jobCfg,
    ...snapCfg,
    siteUrl: snapCfg.siteUrl || jobCfg.siteUrl || (typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl : ''),
  })

  let runRow = params.runId
    ? await env.DB.prepare('SELECT id FROM seo_optimization_runs WHERE id = ?').bind(params.runId).first<{ id: number }>()
    : await env.DB.prepare('SELECT id FROM seo_optimization_runs WHERE execution_id = ?').bind(execRow.id).first<{ id: number }>()

  if (!runRow) {
    const ts = nowIso()
    runRow = await env.DB.prepare(`
      INSERT INTO seo_optimization_runs (execution_id, workflow_instance_id, site_url, mode, dry_run, status, started_at)
      VALUES (?, ?, ?, ?, ?, 'RUNNING', ?)
      RETURNING id
    `).bind(execRow.id, execRow.execution_id, merged.siteUrl, merged.mode, merged.dryRun ? 1 : 0, ts).first<{ id: number }>()
  } else {
    await env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'RUNNING' WHERE id = ?`).bind(runRow.id).run()
  }

  return {
    executionId: execRow.id,
    runId: runRow!.id,
    config: merged,
  }
}

async function syncGscAndCreateTasks(
  env: CloudflareEnv,
  executionId: number,
  runId: number,
  config: SeoJobConfig,
  deps: WorkflowDeps,
): Promise<{
  taskIds: number[]
  currentStart: string
  currentEnd: string
  prevStart: string
  prevEnd: string
  anchoredToLatestData: boolean
  dailyCount: number
  currentPagesCount: number
}> {
  if (!config.siteUrl) {
    throw new Error('GSC siteUrl is not configured. Please select a Search Console property in Configuration.')
  }
  const now = deps.now ? deps.now() : new Date()
  let periods = computeGscPeriods(now)
  let anchoredToLatestData = false
  const accessToken = await (deps.getGoogleToken || defaultGetGoogleToken)(env)
  const fetchDaily = deps.fetchDailyMetrics || fetchGscDailySiteMetrics
  const fetchPages = deps.fetchPageMetrics || fetchGscPageMetrics

  const dailyStart = addIsoDays(periods.currentEnd, -111)
  let dailyMetrics: GscDailyMetric[] = await fetchDaily(accessToken, config.siteUrl, dailyStart, periods.currentEnd)
  const latestDailyDate = dailyMetrics.reduce<string | null>(
    (max, item) => (!max || item.date > max ? item.date : max),
    null,
  )
  if (latestDailyDate && latestDailyDate < periods.currentStart) {
    periods = computeGscPeriodsFromEndDate(latestDailyDate)
    anchoredToLatestData = true
    const anchoredDailyStart = addIsoDays(periods.currentEnd, -111)
    const backfilled = await fetchDaily(accessToken, config.siteUrl, anchoredDailyStart, periods.currentEnd)
    if (backfilled.length > 0) {
      dailyMetrics = backfilled
    }
  }

  const ts = nowIso()
  if (dailyMetrics.length > 0) {
    await env.DB.batch(
      dailyMetrics.map((m) =>
        env.DB.prepare(`
          INSERT INTO gsc_daily_site_metrics (site_url, metric_date, clicks, impressions, ctr, position, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(site_url, metric_date) DO UPDATE SET
            clicks = excluded.clicks,
            impressions = excluded.impressions,
            ctr = excluded.ctr,
            position = excluded.position,
            updated_at = excluded.updated_at
        `).bind(config.siteUrl, m.date, m.clicks, m.impressions, m.ctr, m.position, ts, ts),
      ),
    )
  }

  const currentPages: GscPageMetric[] = await fetchPages(accessToken, config.siteUrl, periods.currentStart, periods.currentEnd)
  const prevPages: GscPageMetric[] = await fetchPages(accessToken, config.siteUrl, periods.prevStart, periods.prevEnd)

  const prevByNorm = new Map<string, GscPageMetric>()
  for (const row of prevPages) {
    try {
      prevByNorm.set(normalizeSeoUrl(row.url), row)
    } catch {
      // ignore invalid URL
    }
  }

  const snapshotStmts = []
  for (const row of currentPages) {
    let norm: string
    try {
      norm = normalizeSeoUrl(row.url)
    } catch {
      continue
    }
    const prev = prevByNorm.get(norm) || { clicks: 0, impressions: 0, ctr: 0, position: 0 }
    const classified = classifyUrlIssue(row, prev, config)
    snapshotStmts.push(
      env.DB.prepare(`
        INSERT INTO gsc_url_snapshots
          (run_id, site_url, url, period_end_date, clicks, impressions, ctr, position,
           prev_clicks, prev_impressions, prev_ctr, prev_position, issue_type, opportunity_score, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(site_url, url, period_end_date) DO UPDATE SET
          run_id = excluded.run_id,
          clicks = excluded.clicks,
          impressions = excluded.impressions,
          ctr = excluded.ctr,
          position = excluded.position,
          prev_clicks = excluded.prev_clicks,
          prev_impressions = excluded.prev_impressions,
          prev_ctr = excluded.prev_ctr,
          prev_position = excluded.prev_position,
          issue_type = excluded.issue_type,
          opportunity_score = excluded.opportunity_score
      `).bind(
        runId,
        config.siteUrl,
        norm,
        periods.currentEnd,
        row.clicks,
        row.impressions,
        row.ctr,
        row.position,
        prev.clicks,
        prev.impressions,
        prev.ctr,
        prev.position,
        classified?.issueType ?? null,
        classified?.opportunityScore ?? 0,
        ts,
      ),
    )
  }
  for (let i = 0; i < snapshotStmts.length; i += 50) {
    await env.DB.batch(snapshotStmts.slice(i, i + 50))
  }

  const gscPeriod: SeoRunGscPeriod = {
    currentStart: periods.currentStart,
    currentEnd: periods.currentEnd,
    prevStart: periods.prevStart,
    prevEnd: periods.prevEnd,
    anchoredToLatestData,
  }
  const anchorSuffix = anchoredToLatestData ? ' · tự căn theo mốc GSC mới nhất' : ''

  if (config.mode === 'SYNC_ONLY') {
    await env.DB.prepare(`UPDATE seo_optimization_runs SET total_urls = 0 WHERE id = ?`).bind(runId).run()
    await updateRunStepProgress(env.DB, executionId, {
      currentStep: 'AUX_SYNC',
      gscPeriod,
      updates: {
        SYNC_GSC: {
          status: 'COMPLETED',
          summary: `Đồng bộ ${dailyMetrics.length} ngày & ${currentPages.length} URL (${periods.currentStart} → ${periods.currentEnd}${anchorSuffix}) · Chế độ chỉ đồng bộ GSC`,
        },
        AUX_SYNC: {
          status: 'RUNNING',
          summary: 'Đang kiểm tra bài nháp AI & đánh giá hiệu quả 28 ngày…',
        },
      },
    })
    return {
      taskIds: [],
      currentStart: periods.currentStart,
      currentEnd: periods.currentEnd,
      prevStart: periods.prevStart,
      prevEnd: periods.prevEnd,
      anchoredToLatestData,
      dailyCount: dailyMetrics.length,
      currentPagesCount: currentPages.length,
    }
  }

  const cooldownCutoff = new Date(now.getTime() - config.cooldownDays * 24 * 60 * 60 * 1000).toISOString()
  const [recentHistory, activeTasks] = await Promise.all([
    env.DB.prepare(`
      SELECT DISTINCT url FROM seo_optimization_history
      WHERE is_rolled_back = 0 AND applied_at >= ?
    `).bind(cooldownCutoff).all<{ url: string }>(),
    env.DB.prepare(`
      SELECT DISTINCT t.url FROM seo_url_tasks t
      JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE t.status = 'PENDING_APPROVAL'
         OR (t.status IN ('RUNNING', 'QUEUED') AND r.status = 'RUNNING')
    `).all<{ url: string }>(),
  ])

  const blockedUrls = new Set<string>([
    ...recentHistory.results.map((r) => r.url),
    ...activeTasks.results.map((r) => r.url),
  ])

  const candidates = classifyAndRankCandidates(currentPages, prevPages, config, blockedUrls)
  const taskIds: number[] = []

  for (const candidate of candidates) {
    const inserted = await env.DB.prepare(`
      INSERT INTO seo_url_tasks
        (run_id, url, issue_type, current_step, status, before_json, created_at, updated_at)
      VALUES (?, ?, ?, 'QUEUED', 'QUEUED', ?, ?, ?)
      RETURNING id
    `).bind(
      runId,
      candidate.url,
      candidate.issueType,
      json({
        gscBaseline: {
          clicks: candidate.clicks,
          impressions: candidate.impressions,
          ctr: candidate.ctr,
          position: candidate.position,
          prevClicks: candidate.prevClicks,
          prevImpressions: candidate.prevImpressions,
          prevCtr: candidate.prevCtr,
          prevPosition: candidate.prevPosition,
        },
      }),
      ts,
      ts,
    ).first<{ id: number }>()
    if (inserted) taskIds.push(inserted.id)
  }

  await env.DB.prepare(`UPDATE seo_optimization_runs SET total_urls = ? WHERE id = ?`).bind(taskIds.length, runId).run()
  const syncSummary = taskIds.length > 0
    ? `Đồng bộ ${dailyMetrics.length} ngày & ${currentPages.length} URL (${periods.currentStart} → ${periods.currentEnd}${anchorSuffix}) → chọn ${taskIds.length} URL cần tối ưu`
    : `Đồng bộ ${dailyMetrics.length} ngày & ${currentPages.length} URL (${periods.currentStart} → ${periods.currentEnd}${anchorSuffix}) → 0 URL đạt ngưỡng tối ưu (hoặc đang trong cooldown)`
  await updateRunStepProgress(env.DB, executionId, {
    currentStep: 'AUX_SYNC',
    gscPeriod,
    updates: {
      SYNC_GSC: { status: 'COMPLETED', summary: syncSummary },
      AUX_SYNC: { status: 'RUNNING', summary: 'Đang kiểm tra bài nháp AI & đánh giá hiệu quả 28 ngày…' },
    },
  })
  return {
    taskIds,
    currentStart: periods.currentStart,
    currentEnd: periods.currentEnd,
    prevStart: periods.prevStart,
    prevEnd: periods.prevEnd,
    anchoredToLatestData,
    dailyCount: dailyMetrics.length,
    currentPagesCount: currentPages.length,
  }
}

export async function processSingleUrlTask(
  env: CloudflareEnv,
  step: WorkflowStep,
  taskId: number,
  config: SeoJobConfig,
  periods: { currentStart: string; currentEnd: string },
  deps: WorkflowDeps,
): Promise<void> {
  try {
    const fetchResult = await step.do(`fetch-wp-${taskId}`, WP_RETRY_OPTIONS, async () => {
      const taskRow = await env.DB.prepare(`
        SELECT id, run_id, url, issue_type, before_json FROM seo_url_tasks WHERE id = ?
      `).bind(taskId).first<{ id: number; run_id: number; url: string; issue_type: SeoIssueType; before_json: string | null }>()
      if (!taskRow) return { found: false as const }

      const existingBefore = taskRow.before_json ? (JSON.parse(taskRow.before_json) as Record<string, unknown>) : {}
      const gscBaseline = (existingBefore.gscBaseline || {
        clicks: 0,
        impressions: 0,
        ctr: 0,
        position: 0,
        prevClicks: 0,
        prevImpressions: 0,
        prevCtr: 0,
        prevPosition: 0,
      }) as {
        clicks: number
        impressions: number
        ctr: number
        position: number
        prevClicks: number
        prevImpressions: number
        prevCtr: number
        prevPosition: number
      }

      await env.DB.prepare(`
        UPDATE seo_url_tasks SET status = 'RUNNING', current_step = 'FETCHING_WP', error_message = NULL, updated_at = ?
        WHERE id = ?
      `).bind(nowIso(), taskId).run()

      const wpAdapter = await (deps.createWpAdapter || createWordPressSeoAdapter)(env)
      const snapshot = await wpAdapter.resolveAndFetchByUrl(taskRow.url)
      if (!snapshot) {
        await env.DB.prepare(`
          UPDATE seo_url_tasks SET status = 'SKIPPED', current_step = 'SKIPPED_UNRESOLVED', error_message = ?, updated_at = ?
          WHERE id = ?
        `).bind('Không tìm thấy bài viết/sản phẩm tương ứng trên WordPress', nowIso(), taskId).run()
        await addTaskLog(env.DB, taskId, 'INFO', 'fetch-wp', 'Bỏ qua URL vì không khớp post/product đang xuất bản')
        return { found: true as const, skipped: true as const }
      }

      let topQueries: GscQueryMetric[] = []
      try {
        const accessToken = await (deps.getGoogleToken || defaultGetGoogleToken)(env)
        topQueries = await (deps.fetchTopQueries || fetchGscTopQueriesForUrl)(
          accessToken,
          config.siteUrl,
          taskRow.url,
          periods.currentStart,
          periods.currentEnd,
          10,
        )
      } catch {
        topQueries = []
      }

      const fullSnapshot = { ...snapshot, gscBaseline }
      await env.DB.prepare(`
        UPDATE seo_url_tasks
        SET wp_post_id = ?, post_type = ?, has_existing_faq = ?, current_step = 'AI_ANALYZING',
            top_queries_json = ?, before_json = ?, updated_at = ?
        WHERE id = ?
      `).bind(
        fullSnapshot.wpPostId,
        fullSnapshot.postType,
        fullSnapshot.hasExistingFaq ? 1 : 0,
        json(topQueries),
        json(fullSnapshot),
        nowIso(),
        taskId,
      ).run()
      await addTaskLog(env.DB, taskId, 'INFO', 'fetch-wp', `Đã tải ${fullSnapshot.postType} #${fullSnapshot.wpPostId} từ WordPress`, {
        wpPostId: fullSnapshot.wpPostId,
        postType: fullSnapshot.postType,
        hasFlatsomeShortcodes: fullSnapshot.hasFlatsomeShortcodes,
        hasExistingFaq: fullSnapshot.hasExistingFaq,
      })

      return {
        found: true as const,
        skipped: false as const,
        issueType: taskRow.issue_type,
        gscBaseline,
        fullSnapshot,
        topQueries,
      }
    })

    if (!fetchResult.found || fetchResult.skipped) return

    const aiStepResult = await step.do(`ai-analyze-${taskId}`, AI_RETRY_OPTIONS, async () => {
      const aiResult = await (deps.analyzeAi || analyzeUrlWithAi)(env, {
        snapshot: fetchResult.fullSnapshot,
        issueType: fetchResult.issueType,
        gscMetrics: {
          clicks: fetchResult.gscBaseline.clicks,
          impressions: fetchResult.gscBaseline.impressions,
          ctr: fetchResult.gscBaseline.ctr,
          position: fetchResult.gscBaseline.position,
          prevClicks: fetchResult.gscBaseline.prevClicks,
        },
        topQueries: fetchResult.topQueries,
      })

      const validation = validateSeoProposal({
        postType: fetchResult.fullSnapshot.postType,
        hasFlatsome: fetchResult.fullSnapshot.hasFlatsomeShortcodes,
        hasExistingFaq: fetchResult.fullSnapshot.hasExistingFaq,
        focusKeyword: fetchResult.fullSnapshot.rankMath.focusKeyword,
        proposal: aiResult.proposal,
        minConfidenceScore: config.minConfidenceScore,
      })

      let nextStatus: SeoTaskStatus
      let nextStep: string
      if (config.dryRun) {
        nextStatus = 'DRY_RUN_READY'
        nextStep = 'DRY_RUN_DONE'
      } else if (!validation.passed) {
        nextStatus = 'NEEDS_REVIEW'
        nextStep = 'GUARDRAIL_BLOCKED'
      } else if (validation.effectiveScope === 'META_ONLY' && config.autoApplyMeta) {
        nextStatus = 'RUNNING'
        nextStep = 'APPLYING_WP'
      } else {
        nextStatus = 'PENDING_APPROVAL'
        nextStep = 'AWAITING_APPROVAL'
      }

      await env.DB.prepare(`
        UPDATE seo_url_tasks
        SET action_scope = ?, confidence_score = ?, guardrail_issues = ?, proposal_json = ?,
            token_usage_json = ?, status = ?, current_step = ?, updated_at = ?
        WHERE id = ?
      `).bind(
        validation.effectiveScope,
        aiResult.proposal.confidence_score,
        json(validation.issues),
        json(aiResult.proposal),
        json(aiResult.tokenUsage),
        nextStatus,
        nextStep,
        nowIso(),
        taskId,
      ).run()

      await addTaskLog(env.DB, taskId, validation.passed ? 'INFO' : 'WARN', 'validate-guardrails', `Hoàn tất phân tích AI (${nextStatus})`, {
        confidenceScore: aiResult.proposal.confidence_score,
        effectiveScope: validation.effectiveScope,
        guardrailIssues: validation.issues,
        totalTokens: aiResult.tokenUsage.totalTokens,
      })

      return { shouldAutoApply: nextStatus === 'RUNNING' && nextStep === 'APPLYING_WP' }
    })

    if (aiStepResult.shouldAutoApply) {
      await step.do(`apply-wp-${taskId}`, WP_RETRY_OPTIONS, async () => {
        const wpAdapter = await (deps.createWpAdapter || createWordPressSeoAdapter)(env)
        if (deps.onAutoApply) {
          await deps.onAutoApply(env, wpAdapter, taskId)
        } else {
          await applyTaskToWordPress(env, wpAdapter, {
            taskId,
            appliedBy: 'AUTO',
            minConfidenceScore: config.minConfidenceScore,
          })
        }
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await step.do(`mark-failed-${taskId}`, async () => {
      await env.DB.prepare(`
        UPDATE seo_url_tasks SET status = 'FAILED', current_step = 'FAILED', error_message = ?, updated_at = ?
        WHERE id = ?
      `).bind(message.slice(0, 500), nowIso(), taskId).run()
      await addTaskLog(env.DB, taskId, 'ERROR', 'process-url', message.slice(0, 500))
    })
  }
}

async function isRunCancelled(db: D1Database, runId: number): Promise<boolean> {
  const row = await db.prepare('SELECT status FROM seo_optimization_runs WHERE id = ?')
    .bind(runId)
    .first<{ status: string }>()
  return row?.status === 'CANCELLED'
}

async function refreshRunCountersAndFinalize(
  env: CloudflareEnv,
  executionId: number,
  runId: number,
): Promise<{
  status: 'COMPLETED' | 'PARTIAL_FAILED' | 'CANCELLED'
  totalUrls: number
  processed: number
  applied: number
  pendingApproval: number
  skipped: number
  failed: number
  totalTokens: number
}> {
  const currentRunStatus = await env.DB.prepare('SELECT status FROM seo_optimization_runs WHERE id = ?')
    .bind(runId)
    .first<{ status: string }>()
  if (currentRunStatus?.status === 'CANCELLED') {
    return {
      status: 'CANCELLED',
      totalUrls: 0,
      processed: 0,
      applied: 0,
      pendingApproval: 0,
      skipped: 0,
      failed: 0,
      totalTokens: 0,
    }
  }
  const rows = await env.DB.prepare(`
    SELECT status, token_usage_json FROM seo_url_tasks WHERE run_id = ?
  `).bind(runId).all<{ status: string; token_usage_json: string | null }>()

  let processed = 0
  let applied = 0
  let pendingApproval = 0
  let skipped = 0
  let failed = 0
  let totalTokens = 0

  for (const row of rows.results) {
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

  const finalStatus: 'COMPLETED' | 'PARTIAL_FAILED' = failed > 0 ? 'PARTIAL_FAILED' : 'COMPLETED'
  const ts = nowIso()

  const execRow = await env.DB.prepare('SELECT output_summary FROM automation_executions WHERE id = ?')
    .bind(executionId)
    .first<{ output_summary: string | null }>()
  const runMeta = await env.DB.prepare('SELECT mode, started_at, notified_at FROM seo_optimization_runs WHERE id = ?')
    .bind(runId)
    .first<{ mode: string; started_at: string; notified_at: string | null }>()
  const existingSummary = parseOutputSummaryObject(execRow?.output_summary)
  const existingProgress = extractRunProgress(existingSummary, {
    status: finalStatus,
    mode: runMeta?.mode || 'SYNC_AND_OPTIMIZE',
    totalUrls: rows.results.length,
    processedUrls: processed,
    appliedUrls: applied,
    pendingApprovalUrls: pendingApproval,
    failedUrls: failed,
    notifiedAt: runMeta?.notified_at ?? null,
    startedAt: runMeta?.started_at || ts,
    finishedAt: ts,
    errorDetails: null,
  })
  const finalSteps = existingProgress.steps.map((stepItem) => {
    if (stepItem.key === 'PROCESS_URLS' && rows.results.length > 0) {
      return {
        ...stepItem,
        status: (failed > 0 && applied === 0 && pendingApproval === 0 ? 'FAILED' : 'COMPLETED') as 'FAILED' | 'COMPLETED',
        startedAt: stepItem.startedAt ?? ts,
        finishedAt: ts,
        summary: `Hoàn tất ${processed}/${rows.results.length} URL (${applied} áp dụng · ${pendingApproval} chờ duyệt · ${skipped} bỏ qua · ${failed} lỗi)`,
      }
    }
    if (stepItem.key === 'FINALIZE') {
      return {
        ...stepItem,
        status: 'COMPLETED' as const,
        startedAt: stepItem.startedAt ?? ts,
        finishedAt: ts,
        summary: rows.results.length > 0
          ? `Đã chốt kết quả: ${applied} áp dụng · ${pendingApproval} chờ duyệt · ${failed} lỗi · ${totalTokens.toLocaleString('en-US')} tokens`
          : 'Đã chốt kết quả đồng bộ (0 URL tối ưu)',
      }
    }
    return stepItem
  })
  const finalProgress = {
    ...existingProgress,
    currentStep: 'FINALIZE' as const,
    currentStepLabel: 'Tổng kết & Thông báo Zalo',
    steps: finalSteps,
  }

  await env.DB.batch([
    env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = ?, total_urls = ?, processed_urls = ?, applied_urls = ?,
          pending_approval_urls = ?, skipped_urls = ?, failed_urls = ?,
          total_tokens = ?, finished_at = ?
      WHERE id = ?
    `).bind(finalStatus, rows.results.length, processed, applied, pendingApproval, skipped, failed, totalTokens, ts, runId),
    env.DB.prepare(`
      UPDATE automation_executions
      SET status = ?, completed_at = ?, output_summary = ?, error_details = ?, updated_at = ?
      WHERE id = ?
    `).bind(
      failed > 0 && applied === 0 && pendingApproval === 0 && rows.results.length > 0 ? 'FAILED' : 'SUCCESS',
      ts,
      json({ ...existingSummary, runId, totalUrls: rows.results.length, processed, applied, pendingApproval, skipped, failed, totalTokens, progress: finalProgress }),
      failed > 0 ? `${failed} URL thất bại trong đợt chạy SEO` : null,
      ts,
      executionId,
    ),
    env.DB.prepare(`
      UPDATE automation_execution_queue SET status = ?, updated_at = ? WHERE execution_id = ?
    `).bind('COMPLETED', ts, executionId),
  ])

  return {
    status: finalStatus,
    totalUrls: rows.results.length,
    processed,
    applied,
    pendingApproval,
    skipped,
    failed,
    totalTokens,
  }
}

export async function executeSeoOptimizationRun(
  env: CloudflareEnv,
  params: SeoWorkflowParams,
  step: WorkflowStep,
  deps: WorkflowDeps = {},
): Promise<void> {
  const ctx = await step.do('load-execution-and-run', () => loadExecutionAndRun(env, params))
  const lock = await step.do('acquire-run-lock', () => acquireRunLock(env.DB, ctx.runId, deps.now ? deps.now() : new Date()))
  if (!lock.acquired) {
    const ts = nowIso()
    await step.do('mark-lock-conflict', async () => {
      await markActiveRunStepFailed(env.DB, ctx.executionId, 'Bỏ qua vì đang có một đợt chạy SEO khác hoạt động')
      await env.DB.batch([
        env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, ctx.runId),
        env.DB.prepare(`
          UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ?
          WHERE id = ?
        `).bind(ts, 'Skipped because another SEO optimization run is currently RUNNING', ts, ctx.executionId),
        env.DB.prepare(`UPDATE automation_execution_queue SET status = 'FAILED', updated_at = ? WHERE execution_id = ?`).bind(ts, ctx.executionId),
      ])
    })
    return
  }

  await step.do('mark-execution-running', async () => {
    const ts = nowIso()
    await env.DB.prepare(`
      UPDATE automation_executions SET status = 'RUNNING', started_at = COALESCE(started_at, ?), updated_at = ?
      WHERE id = ?
    `).bind(ts, ts, ctx.executionId).run()
    if (params.retryTaskId) {
      await updateRunStepProgress(env.DB, ctx.executionId, {
        currentStep: 'PROCESS_URLS',
        updates: {
          INIT: { status: 'COMPLETED', summary: `Thử lại Task #${params.retryTaskId}` },
          SYNC_GSC: { status: 'SKIPPED', summary: 'Giữ nguyên dữ liệu GSC từ đợt gốc' },
          AUX_SYNC: { status: 'SKIPPED', summary: 'Bỏ qua khi thử lại từng URL' },
          PROCESS_URLS: { status: 'RUNNING', summary: `Đang chạy lại Task #${params.retryTaskId}…` },
        },
      })
    } else {
      await updateRunStepProgress(env.DB, ctx.executionId, {
        currentStep: 'SYNC_GSC',
        updates: {
          INIT: { status: 'COMPLETED', summary: `Đã khởi động Workflow (${ctx.config.mode === 'SYNC_ONLY' ? 'Chỉ đồng bộ GSC' : ctx.config.dryRun ? 'Dry-Run' : 'Live'})` },
          SYNC_GSC: { status: 'RUNNING', summary: 'Đang gọi Google Search Console API để tải dữ liệu 112 ngày & danh sách URL…' },
        },
      })
    }
  })

  try {
    let taskIds: number[] = []
    let periods = computeGscPeriods(deps.now ? deps.now() : new Date())

    if (params.retryTaskId) {
      taskIds = [params.retryTaskId]
    } else {
      const synced = await step.do('gsc-sync-and-filter', WP_RETRY_OPTIONS, () =>
        syncGscAndCreateTasks(env, ctx.executionId, ctx.runId, ctx.config, deps),
      )
      taskIds = synced.taskIds
      periods = { ...periods, currentStart: synced.currentStart, currentEnd: synced.currentEnd }

      // Step 2: Resolve pending draft articles from SeoArticleWorkflow (deterministic step)
      const draftStats = await step.do('resolve-draft-tracked-articles', async () => {
        try {
          const draftCount = await env.DB.prepare(`
            SELECT COUNT(*) AS cnt FROM seo_tracked_articles WHERE wp_status != 'publish' AND wp_status != 'trash'
          `).first<{ cnt: number }>()
          if (Number(draftCount?.cnt || 0) === 0) return { checked: 0, promoted: 0 }
          const wpAdapter = await (deps.createWpAdapter || createWordPressSeoAdapter)(env)
          return await syncDraftTrackedArticles(env.DB, wpAdapter, 10)
        } catch {
          return { checked: 0, promoted: 0 }
        }
      })

      // Step 3: Evaluate 28-day impacts on eligible history records
      let impactStats = { evaluated: 0, improved: 0, declined: 0, noChange: 0 }
      if (ctx.config.siteUrl) {
        impactStats = await step.do('evaluate-28d-impacts', async () => {
          try {
            const token = await (deps.getGoogleToken || defaultGetGoogleToken)(env)
            return await evaluatePending28DayImpacts(
              env.DB,
              token,
              ctx.config.siteUrl,
              deps.now ? deps.now() : new Date(),
              deps.fetchPageMetrics || fetchGscPageMetrics,
            )
          } catch {
            return { evaluated: 0, improved: 0, declined: 0, noChange: 0 }
          }
        })
      }

      await step.do('update-aux-progress', async () => {
        const auxSummary = `Kiểm tra ${draftStats.checked} bài nháp (${draftStats.promoted} đã xuất bản) · Đánh giá ${impactStats.evaluated} lịch sử đủ 28d`
        if (taskIds.length > 0) {
          await updateRunStepProgress(env.DB, ctx.executionId, {
            currentStep: 'PROCESS_URLS',
            updates: {
              AUX_SYNC: { status: 'COMPLETED', summary: auxSummary },
              PROCESS_URLS: { status: 'RUNNING', summary: `Đang bắt đầu phân tích 0/${taskIds.length} URL…` },
            },
          })
        } else {
          await updateRunStepProgress(env.DB, ctx.executionId, {
            currentStep: 'FINALIZE',
            updates: {
              AUX_SYNC: { status: 'COMPLETED', summary: auxSummary },
              PROCESS_URLS: {
                status: 'SKIPPED',
                summary: ctx.config.mode === 'SYNC_ONLY'
                  ? 'Bỏ qua (chế độ chỉ đồng bộ GSC)'
                  : 'Không có URL nào cần tối ưu trong đợt này',
              },
              FINALIZE: { status: 'RUNNING', summary: 'Đang tổng kết đợt chạy…' },
            },
          })
        }
      })
    }

    if (taskIds.length > 0) {
      if (await isRunCancelled(env.DB, ctx.runId)) return

      const wpPreflight = await step.do('preflight-wordpress', async () => {
        try {
          await (deps.createWpAdapter || createWordPressSeoAdapter)(env)
          return { ok: true as const }
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : String(err)
          const friendly = rawMsg.includes('WordPress integration is not connected')
            ? 'Chưa kết nối WordPress. Vui lòng vào Cấu hình → WordPress để kết nối trước khi chạy phân tích & tối ưu.'
            : rawMsg
          const ts = nowIso()
          await env.DB.prepare(`
            UPDATE seo_url_tasks
            SET status = 'SKIPPED', current_step = 'SKIPPED_NO_WP', error_message = ?, updated_at = ?
            WHERE run_id = ? AND status IN ('QUEUED', 'RUNNING')
          `).bind(friendly.slice(0, 500), ts, ctx.runId).run()
          return { ok: false as const, error: friendly }
        }
      })
      if (!wpPreflight.ok) {
        throw new Error(wpPreflight.error)
      }
    }

    for (const taskId of taskIds) {
      if (await isRunCancelled(env.DB, ctx.runId)) return
      await processSingleUrlTask(env, step, taskId, ctx.config, periods, deps)
      if (await isRunCancelled(env.DB, ctx.runId)) return
      await step.sleep(`pace-${taskId}`, '3 seconds')
    }

    if (await isRunCancelled(env.DB, ctx.runId)) return
    const finalized = await step.do('finalize-run', () => refreshRunCountersAndFinalize(env, ctx.executionId, ctx.runId))
    if (finalized.status === 'CANCELLED') return

    if (!params.retryTaskId && ctx.config.mode === 'SYNC_AND_OPTIMIZE' && ctx.config.notifyZaloGroupIds.length > 0) {
      await step.do('notify-zalo', async () => {
        try {
          const sender = deps.sendZaloSummary || sendZaloRunSummary
          const sent = await sender(env, {
            runId: ctx.runId,
            dryRun: ctx.config.dryRun,
            totalUrls: finalized.totalUrls,
            appliedUrls: finalized.applied,
            pendingApprovalUrls: finalized.pendingApproval,
            failedUrls: finalized.failed,
            totalTokens: finalized.totalTokens,
            groupIds: ctx.config.notifyZaloGroupIds,
          })
          if (sent.sent > 0) {
            await env.DB.prepare(`UPDATE seo_optimization_runs SET notified_at = ? WHERE id = ?`).bind(nowIso(), ctx.runId).run()
            await updateRunStepProgress(env.DB, ctx.executionId, {
              currentStep: 'FINALIZE',
              updates: {
                FINALIZE: {
                  status: 'COMPLETED',
                  summary: `Đã chốt kết quả (${finalized.applied} áp dụng · ${finalized.pendingApproval} chờ duyệt · ${finalized.failed} lỗi) & gửi Zalo OA (${sent.sent} nhóm)`,
                },
              },
            })
          }
        } catch (notifyErr) {
          console.warn('Zalo SEO summary notification failed (non-blocking):', notifyErr instanceof Error ? notifyErr.message : String(notifyErr))
        }
      })
    }
  } catch (error) {
    if (await isRunCancelled(env.DB, ctx.runId)) return
    const message = error instanceof Error ? error.message : String(error)
    await step.do('mark-run-failed', async () => {
      if (await isRunCancelled(env.DB, ctx.runId)) return
      const ts = nowIso()
      await markActiveRunStepFailed(env.DB, ctx.executionId, message)
      await env.DB.batch([
        env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, ctx.runId),
        env.DB.prepare(`
          UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ?
          WHERE id = ?
        `).bind(ts, message.slice(0, 500), ts, ctx.executionId),
        env.DB.prepare(`UPDATE automation_execution_queue SET status = 'FAILED', updated_at = ? WHERE execution_id = ?`).bind(ts, ctx.executionId),
      ])
    })
    throw error
  }
}

export class SeoOptimizationRunWorkflow extends WorkflowEntrypoint<CloudflareEnv, SeoWorkflowParams> {
  async run(event: WorkflowEvent<SeoWorkflowParams>, step: WorkflowStep): Promise<void> {
    await executeSeoOptimizationRun(this.env, event.payload, step)
  }
}
