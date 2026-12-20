import type { WorkflowStep } from 'cloudflare:workers'
import { json, nowIso } from '../lib/db'
import { googleAccessToken, integrationConfig, integrationCredentials } from '../integrations/service'
import type { CompiledPromptResult } from '../skills/types'
import type { CloudflareEnv } from '../lib/types'
import { analyzeUrlWithAi, type AnalyzeUrlInput, type AnalyzeUrlOutput } from './ai'
import { applyTaskToWordPress, sendZaloRunSummary } from './apply'
import { addIsoDays, classifyAndRankCandidates, classifyUrlIssue, computeGscPeriods, computeGscPeriodsFromEndDate, fetchGscDailySiteMetrics, fetchGscPageMetrics, fetchGscTopQueriesForUrl, type GscDailyMetric, type GscPageMetric, type GscQueryMetric } from './gsc'
import { normalizeSeoUrl, validateSeoProposal } from './guardrails'
import { updateRunStepProgress } from './progress'
import { addSeoTaskLog, isRunCancelled } from './run-lock'
import { getSeoSiteById, resolveSeoSite, type SeoBrandProfile, type SeoSiteRecord } from './sites'
import { parseSeoJobConfig, type SeoIssueType, type SeoJobConfig, type SeoRunGscPeriod, type SeoTaskStatus, type SeoWorkflowParams } from './types'
import { createWordPressSeoAdapter, createWordPressSeoAdapterForSite, type WordPressSeoAdapter } from './wp-adapter'

export const WP_RETRY_OPTIONS = {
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
  createWpAdapter?: (env: CloudflareEnv, siteId?: number) => Promise<WordPressSeoAdapter>
  fetchDailyMetrics?: typeof fetchGscDailySiteMetrics
  fetchPageMetrics?: typeof fetchGscPageMetrics
  fetchTopQueries?: typeof fetchGscTopQueriesForUrl
  analyzeAi?: (env: CloudflareEnv, input: AnalyzeUrlInput) => Promise<AnalyzeUrlOutput>
  onAutoApply?: (env: CloudflareEnv, wpAdapter: WordPressSeoAdapter, taskId: number) => Promise<void>
  sendZaloSummary?: typeof sendZaloRunSummary
  now?: () => Date
}
export function parsePositiveSiteId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

export async function resolveWpAdapter(
  env: CloudflareEnv,
  deps: WorkflowDeps,
  siteId?: number | null,
): Promise<WordPressSeoAdapter> {
  if (deps.createWpAdapter) {
    return deps.createWpAdapter(env, siteId ?? undefined)
  }
  if (siteId !== undefined && siteId !== null && siteId > 0) {
    return createWordPressSeoAdapterForSite(env, siteId)
  }
  return createWordPressSeoAdapter(env)
}

export async function defaultGetGoogleToken(env: CloudflareEnv): Promise<string> {
  const credentials = await integrationCredentials<{ refreshToken: string }>(env, 'GOOGLE')
  if (!credentials?.refreshToken) throw new Error('Google integration is not connected')
  return googleAccessToken(env, credentials.refreshToken)
}

export async function loadExecutionAndRun(env: CloudflareEnv, params: SeoWorkflowParams) {
  const execRow = await env.DB.prepare(`
    SELECT e.id, e.execution_id, e.job_id, e.input_snapshot, j.job_config, j.site_id
    FROM automation_executions e
    JOIN automation_jobs j ON j.id = e.job_id
    WHERE e.id = ?
  `).bind(params.executionId).first<{
    id: number
    execution_id: string
    job_id: number
    input_snapshot: string
    job_config: string
    site_id: number | null
  }>()
  if (!execRow) throw new Error(`Execution ${params.executionId} not found`)

  const jobCfg = JSON.parse(execRow.job_config || '{}') as Record<string, unknown>
  const snapCfg = JSON.parse(execRow.input_snapshot || '{}') as Record<string, unknown>

  let runRow = params.runId
    ? await env.DB.prepare('SELECT id, site_id FROM seo_optimization_runs WHERE id = ?').bind(params.runId).first<{ id: number; site_id: number | null }>()
    : await env.DB.prepare('SELECT id, site_id FROM seo_optimization_runs WHERE execution_id = ?').bind(execRow.id).first<{ id: number; site_id: number | null }>()

  let requestedSiteId =
    parsePositiveSiteId(snapCfg.siteId)
    ?? parsePositiveSiteId(runRow?.site_id)
    ?? parsePositiveSiteId(execRow.site_id)
    ?? parsePositiveSiteId(jobCfg.siteId)

  if (requestedSiteId === null && params.retryTaskId) {
    const retryTaskRow = await env.DB.prepare('SELECT site_id FROM seo_url_tasks WHERE id = ?')
      .bind(params.retryTaskId)
      .first<{ site_id: number | null }>()
    requestedSiteId = parsePositiveSiteId(retryTaskRow?.site_id)
  }

  let site: SeoSiteRecord | null = null
  if (requestedSiteId !== null) {
    site = await getSeoSiteById(env.DB, requestedSiteId)
    if (!site) {
      throw new Error(`SEO site ${requestedSiteId} not found`)
    }
  } else {
    try {
      site = await resolveSeoSite(env.DB)
    } catch {
      site = null
    }
  }

  const googleCfg = site ? {} : await integrationConfig(env, 'GOOGLE')
  const explicitSnapUrl = typeof snapCfg.siteUrl === 'string' ? snapCfg.siteUrl.trim() : ''
  const explicitJobUrl = typeof jobCfg.siteUrl === 'string' ? jobCfg.siteUrl.trim() : ''
  const googleGscUrl = typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl.trim() : ''
  const resolvedSiteUrl = site
    ? (explicitSnapUrl || site.gscSiteUrl || explicitJobUrl)
    : (explicitSnapUrl || explicitJobUrl || googleGscUrl)

  const effectiveSiteId = site?.id ?? null
  const merged = parseSeoJobConfig({
    ...jobCfg,
    ...snapCfg,
    ...(effectiveSiteId !== null ? { siteId: effectiveSiteId } : {}),
    siteUrl: resolvedSiteUrl,
  })

  if (!runRow) {
    const ts = nowIso()
    runRow = await env.DB.prepare(`
      INSERT INTO seo_optimization_runs (execution_id, workflow_instance_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES (?, ?, ?, ?, ?, ?, 'RUNNING', ?)
      RETURNING id, site_id
    `).bind(execRow.id, execRow.execution_id, effectiveSiteId, merged.siteUrl, merged.mode, merged.dryRun ? 1 : 0, ts).first<{ id: number; site_id: number | null }>()
  } else {
    await env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = 'RUNNING', site_id = COALESCE(site_id, ?)
      WHERE id = ?
    `).bind(effectiveSiteId, runRow.id).run()
  }

  return {
    executionId: execRow.id,
    runId: runRow!.id,
    siteId: effectiveSiteId,
    site,
    config: merged,
  }
}

export async function syncGscAndCreateTasks(
  env: CloudflareEnv,
  executionId: number,
  runId: number,
  config: SeoJobConfig,
  deps: WorkflowDeps,
  site: SeoSiteRecord | null = null,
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
  const siteId = site?.id ?? config.siteId ?? null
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
          INSERT INTO gsc_daily_site_metrics (site_id, site_url, metric_date, clicks, impressions, ctr, position, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(site_url, metric_date) DO UPDATE SET
            site_id = excluded.site_id,
            clicks = excluded.clicks,
            impressions = excluded.impressions,
            ctr = excluded.ctr,
            position = excluded.position,
            updated_at = excluded.updated_at
        `).bind(siteId, config.siteUrl, m.date, m.clicks, m.impressions, m.ctr, m.position, ts, ts),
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
          (run_id, site_id, site_url, url, period_end_date, clicks, impressions, ctr, position,
           prev_clicks, prev_impressions, prev_ctr, prev_position, issue_type, opportunity_score, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(site_url, url, period_end_date) DO UPDATE SET
          run_id = excluded.run_id,
          site_id = excluded.site_id,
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
        siteId,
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
        AND (? IS NULL OR site_id = ?)
    `).bind(cooldownCutoff, siteId, siteId).all<{ url: string }>(),
    env.DB.prepare(`
      SELECT DISTINCT t.url FROM seo_url_tasks t
      JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE (? IS NULL OR COALESCE(t.site_id, r.site_id) = ?)
        AND (
          t.status = 'PENDING_APPROVAL'
          OR (t.status IN ('RUNNING', 'QUEUED') AND r.status = 'RUNNING')
        )
    `).bind(siteId, siteId).all<{ url: string }>(),
  ])

  const blockedUrls = new Set<string>([
    ...recentHistory.results.map((r) => r.url),
    ...activeTasks.results.map((r) => r.url),
  ])

  const candidates = classifyAndRankCandidates(
    currentPages,
    prevPages,
    config,
    blockedUrls,
    site?.brandProfile.excludedUrlPrefixes,
  )
  const taskIds: number[] = []

  for (const candidate of candidates) {
    const inserted = await env.DB.prepare(`
      INSERT INTO seo_url_tasks
        (run_id, site_id, url, issue_type, current_step, status, before_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'QUEUED', 'QUEUED', ?, ?, ?)
      RETURNING id
    `).bind(
      runId,
      siteId,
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

export const DEFAULT_GENERIC_BRAND_PROFILE: SeoBrandProfile = {
  brandName: '',
  domain: '',
  businessDescription: '',
  language: 'vi',
  allowedHotlines: [],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'post',
  mcpNamespace: '',
}

export async function processSingleUrlTask(
  env: CloudflareEnv,
  step: WorkflowStep,
  taskId: number,
  config: SeoJobConfig,
  periods: { currentStart: string; currentEnd: string },
  deps: WorkflowDeps,
  site: SeoSiteRecord | null = null,
  compiledPrompt?: CompiledPromptResult,
): Promise<void> {
  const effectiveSiteId = site?.id ?? config.siteId ?? null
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

      const wpAdapter = await resolveWpAdapter(env, deps, effectiveSiteId)
      const snapshot = await wpAdapter.resolveAndFetchByUrl(taskRow.url)
      if (!snapshot) {
        await env.DB.prepare(`
          UPDATE seo_url_tasks SET status = 'SKIPPED', current_step = 'SKIPPED_UNRESOLVED', error_message = ?, updated_at = ?
          WHERE id = ?
        `).bind('Không tìm thấy bài viết/sản phẩm tương ứng trên WordPress', nowIso(), taskId).run()
        await addSeoTaskLog(env.DB, taskId, 'INFO', 'fetch-wp', 'Bỏ qua URL vì không khớp post/product đang xuất bản')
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
      await addSeoTaskLog(env.DB, taskId, 'INFO', 'fetch-wp', `Đã tải ${fullSnapshot.postType} #${fullSnapshot.wpPostId} từ WordPress`, {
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
        ...(site ? { brandProfile: site.brandProfile, siteId: site.id } : effectiveSiteId ? { siteId: effectiveSiteId } : {}),
        ...(config.skillOverride ? { skillOverride: config.skillOverride } : {}),
        ...(compiledPrompt ? { compiledPrompt } : {}),
      })

      const validation = validateSeoProposal({
        postType: fetchResult.fullSnapshot.postType,
        hasFlatsome: fetchResult.fullSnapshot.hasFlatsomeShortcodes,
        hasExistingFaq: fetchResult.fullSnapshot.hasExistingFaq,
        focusKeyword: fetchResult.fullSnapshot.rankMath.focusKeyword,
        proposal: aiResult.proposal,
        minConfidenceScore: config.minConfidenceScore,
        ...(site ? { brandProfile: site.brandProfile } : {}),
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

      await addSeoTaskLog(env.DB, taskId, validation.passed ? 'INFO' : 'WARN', 'validate-guardrails', `Hoàn tất phân tích AI (${nextStatus})`, {
        confidenceScore: aiResult.proposal.confidence_score,
        effectiveScope: validation.effectiveScope,
        guardrailIssues: validation.issues,
        totalTokens: aiResult.tokenUsage.totalTokens,
      })

      return { shouldAutoApply: nextStatus === 'RUNNING' && nextStep === 'APPLYING_WP' }
    })

    if (aiStepResult.shouldAutoApply) {
      await step.do(`apply-wp-${taskId}`, WP_RETRY_OPTIONS, async () => {
        const wpAdapter = await resolveWpAdapter(env, deps, effectiveSiteId)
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
      await addSeoTaskLog(env.DB, taskId, 'ERROR', 'process-url', message.slice(0, 500))
    })
  }
}
