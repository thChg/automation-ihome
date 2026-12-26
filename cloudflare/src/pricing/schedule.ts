import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../lib/db'
import { calculateNextExecution } from '../lib/schedule'
import type { CloudflareEnv } from '../lib/types'
import { getSeoSiteById } from '../seo/sites'

export interface PriceMonitorScheduleRecord {
  siteId: number
  enabled: boolean
  cronExpression: string
  timezone: string
  defaultThresholdPct: number
  defaultThresholdVnd: number
  excludeMarketplaces: boolean
  maxProductsPerRun: number
  nextRunAt: string | null
  lastRunAt: string | null
  lastRunStatus: string | null
  lastRunSummary: Record<string, unknown> | null
  updatedAt: string | null
}

interface ScheduleDbRow {
  site_id: number
  enabled: number
  cron_expression: string
  timezone: string
  default_threshold_pct: number
  default_threshold_vnd: number
  exclude_marketplaces: number
  max_products_per_run: number
  next_run_at: string | null
  last_run_at: string | null
  last_run_status: string | null
  last_run_summary_json: string | null
  updated_at: string
}

function safeParseSummary(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // ignore malformed json
  }
  return null
}

function mapScheduleRow(row: ScheduleDbRow): PriceMonitorScheduleRecord {
  return {
    siteId: Number(row.site_id),
    enabled: Number(row.enabled) === 1,
    cronExpression: row.cron_expression,
    timezone: row.timezone,
    defaultThresholdPct: Number(row.default_threshold_pct),
    defaultThresholdVnd: Number(row.default_threshold_vnd),
    excludeMarketplaces: Number(row.exclude_marketplaces) === 1,
    maxProductsPerRun: Number(row.max_products_per_run),
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastRunStatus: row.last_run_status,
    lastRunSummary: safeParseSummary(row.last_run_summary_json),
    updatedAt: row.updated_at,
  }
}

export async function getPriceMonitorSchedule(
  db: D1Database,
  siteId: number,
): Promise<PriceMonitorScheduleRecord> {
  const row = await db
    .prepare('SELECT * FROM price_monitor_schedules WHERE site_id = ? LIMIT 1')
    .bind(siteId)
    .first<ScheduleDbRow>()
  if (!row) {
    return {
      siteId,
      enabled: false,
      cronExpression: '0 8 * * *',
      timezone: 'Asia/Ho_Chi_Minh',
      defaultThresholdPct: 5,
      defaultThresholdVnd: 300_000,
      excludeMarketplaces: true,
      maxProductsPerRun: 30,
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunSummary: null,
      updatedAt: null,
    }
  }
  return mapScheduleRow(row)
}

export async function savePriceMonitorSchedule(
  db: D1Database,
  input: {
    siteId: number
    enabled: boolean
    cronExpression: string
    timezone?: string
    defaultThresholdPct?: number
    defaultThresholdVnd?: number
    excludeMarketplaces?: boolean
    maxProductsPerRun?: number
  },
): Promise<PriceMonitorScheduleRecord> {
  const site = await getSeoSiteById(db, input.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website.' })
  }

  const cronExpression = input.cronExpression.trim()
  const timezone = (input.timezone || 'Asia/Ho_Chi_Minh').trim() || 'Asia/Ho_Chi_Minh'
  // Always validate cron expression even when disabled
  const nextRunAt = calculateNextExecution(
    { scheduleType: 'CRON', cronExpression, timezone },
    new Date(),
  )

  const defaultThresholdPct =
    typeof input.defaultThresholdPct === 'number' &&
    Number.isFinite(input.defaultThresholdPct) &&
    input.defaultThresholdPct >= 0
      ? input.defaultThresholdPct
      : 5
  const defaultThresholdVnd =
    typeof input.defaultThresholdVnd === 'number' &&
    Number.isFinite(input.defaultThresholdVnd) &&
    input.defaultThresholdVnd >= 0
      ? Math.round(input.defaultThresholdVnd)
      : 300_000
  const excludeMarketplaces = input.excludeMarketplaces === false ? 0 : 1
  const maxProductsPerRun =
    typeof input.maxProductsPerRun === 'number' && Number.isFinite(input.maxProductsPerRun)
      ? Math.max(1, Math.min(100, Math.round(input.maxProductsPerRun)))
      : 30

  const timestamp = nowIso()
  const saved = await db
    .prepare(
      `INSERT INTO price_monitor_schedules (
         site_id, enabled, cron_expression, timezone,
         default_threshold_pct, default_threshold_vnd, exclude_marketplaces, max_products_per_run,
         next_run_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(site_id) DO UPDATE SET
         enabled = excluded.enabled,
         cron_expression = excluded.cron_expression,
         timezone = excluded.timezone,
         default_threshold_pct = excluded.default_threshold_pct,
         default_threshold_vnd = excluded.default_threshold_vnd,
         exclude_marketplaces = excluded.exclude_marketplaces,
         max_products_per_run = excluded.max_products_per_run,
         next_run_at = excluded.next_run_at,
         updated_at = excluded.updated_at
       RETURNING *`,
    )
    .bind(
      input.siteId,
      input.enabled ? 1 : 0,
      cronExpression,
      timezone,
      defaultThresholdPct,
      defaultThresholdVnd,
      excludeMarketplaces,
      maxProductsPerRun,
      input.enabled ? nextRunAt : null,
      timestamp,
    )
    .first<ScheduleDbRow>()

  if (!saved) throw new HTTPException(500, { message: 'Không thể lưu lịch quét giá định kỳ.' })
  return mapScheduleRow(saved)
}

export async function triggerPriceMonitorNow(
  env: CloudflareEnv,
  siteId: number,
): Promise<{ workflowId: string; siteId: number }> {
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website.' })
  }
  const workflowId = `price-monitor-manual-${siteId}-${Date.now()}`
  await env.PRICE_MONITOR_WORKFLOW.create({
    id: workflowId,
    params: { siteId, trigger: 'MANUAL' },
  })
  return { workflowId, siteId }
}

export async function dispatchDuePriceMonitors(
  env: CloudflareEnv,
  scheduledTime = new Date(),
): Promise<number> {
  const now = scheduledTime.toISOString()
  const due = await env.DB.prepare(
    `SELECT site_id, cron_expression, timezone, next_run_at
     FROM price_monitor_schedules
     WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
     ORDER BY next_run_at ASC
     LIMIT 20`,
  )
    .bind(now)
    .all<{ site_id: number; cron_expression: string; timezone: string; next_run_at: string }>()

  let dispatched = 0
  for (const row of due.results) {
    const dueDate = new Date(row.next_run_at)
    const nextRunAt = calculateNextExecution(
      { scheduleType: 'CRON', cronExpression: row.cron_expression, timezone: row.timezone },
      dueDate > scheduledTime ? dueDate : scheduledTime,
    )
    const claim = await env.DB.prepare(
      `UPDATE price_monitor_schedules
       SET next_run_at = ?, updated_at = ?
       WHERE site_id = ? AND enabled = 1 AND next_run_at = ?`,
    )
      .bind(nextRunAt, now, row.site_id, row.next_run_at)
      .run()

    if ((claim.meta?.changes ?? 0) === 0) continue

    const workflowId = `price-monitor-${row.site_id}-${dueDate.getTime()}`
    await env.PRICE_MONITOR_WORKFLOW.create({
      id: workflowId,
      params: { siteId: Number(row.site_id), trigger: 'SCHEDULED' },
    })
    dispatched += 1
  }

  return dispatched
}
