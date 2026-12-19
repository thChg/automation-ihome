import { HTTPException } from 'hono/http-exception'
import { json, nowIso, serializeRow } from '../../lib/db'
import { integrationConfig } from '../../integrations/service'
import { calculateNextExecution } from '../../lib/schedule'
import type { CloudflareEnv, JsonRecord } from '../../lib/types'
import {
  enrichLiveRunProgress,
  extractRunProgress,
  parseOutputSummaryObject,
  summarizeRunTaskRows,
} from '../progress'
import { findActiveSeoRun } from '../run-lock'
import {
  ensureDefaultSeoSite,
  getSeoSiteById,
  listSeoSites,
  resolveSeoSite,
  type SeoSiteRecord,
} from '../sites'
import {
  DEFAULT_SEO_JOB_CONFIG,
  parseSeoJobConfig,
  type SeoJobConfig,
} from '../types'
import {
  createWordPressSeoAdapter,
  createWordPressSeoAdapterForSite,
} from '../wp-adapter'

export interface PrimarySeoJobRow {
  id: number
  site_id: number | null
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

export const PRIMARY_SEO_JOB_COLUMNS = `
  id, site_id, name, status, schedule_type, cron_expression, timezone, schedule_config,
  job_config, next_execution_at, last_execution_at, updated_at
`

function parsePositiveSiteIdInput(value: unknown): number {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value > 0) return value
    throw new HTTPException(400, { message: 'siteId không hợp lệ' })
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed)
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
    }
  }
  throw new HTTPException(400, { message: 'siteId không hợp lệ' })
}

export function extractOptionalSiteId(
  querySiteId: string | undefined,
  bodySiteId?: unknown,
): number | string | undefined {
  const hasQuery = querySiteId !== undefined && querySiteId.trim() !== ''
  const hasBody = bodySiteId !== undefined && bodySiteId !== null && !(typeof bodySiteId === 'string' && bodySiteId.trim() === '')
  if (hasQuery && hasBody) {
    const qId = parsePositiveSiteIdInput(querySiteId)
    const bId = parsePositiveSiteIdInput(bodySiteId)
    if (qId !== bId) {
      throw new HTTPException(400, { message: 'siteId trong query và body không khớp' })
    }
    return qId
  }
  if (hasQuery) return querySiteId
  if (hasBody) {
    if (typeof bodySiteId !== 'number' && typeof bodySiteId !== 'string') {
      throw new HTTPException(400, { message: 'siteId không hợp lệ' })
    }
    return bodySiteId
  }
  return undefined
}

export async function resolveTargetSite(
  env: CloudflareEnv,
  userId: number,
  siteIdRaw?: number | string | null,
): Promise<SeoSiteRecord> {
  if (siteIdRaw !== undefined && siteIdRaw !== null && !(typeof siteIdRaw === 'string' && siteIdRaw.trim() === '')) {
    if (typeof siteIdRaw !== 'number' && typeof siteIdRaw !== 'string') {
      throw new HTTPException(400, { message: 'siteId không hợp lệ' })
    }
    const site = await resolveSeoSite(env.DB, siteIdRaw)
    if (site.status !== 'ACTIVE') {
      throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
    }
    return site
  }

  try {
    return await resolveSeoSite(env.DB)
  } catch (error) {
    if (error instanceof HTTPException && error.status === 404) {
      const site = await ensureDefaultSeoSite(env, userId)
      if (site.status !== 'ACTIVE') {
        throw new HTTPException(404, { message: 'Chưa có website SEO nào đang hoạt động' })
      }
      return site
    }
    throw error
  }
}

export function siteScopeClause(columnExpr: string, site: SeoSiteRecord): { sql: string; bindings: [number, number] } {
  return {
    sql: `(${columnExpr} = ? OR (? = 1 AND ${columnExpr} IS NULL))`,
    bindings: [site.id, site.isDefault ? 1 : 0],
  }
}

export async function findActiveRunForSiteRecord(db: D1Database, site: SeoSiteRecord) {
  if (site.isDefault) {
    await db.prepare(`
      UPDATE seo_optimization_runs
      SET site_id = ?
      WHERE site_id IS NULL AND status = 'RUNNING'
    `).bind(site.id).run()
  }
  return findActiveSeoRun(db, { siteId: site.id })
}

export async function assertSiteCanArchive(db: D1Database, site: SeoSiteRecord): Promise<void> {
  const activeRun = await findActiveRunForSiteRecord(db, site)
  if (activeRun) {
    throw new HTTPException(409, {
      message: `Đợt chạy SEO #${activeRun.id} đang hoạt động trên website này. Vui lòng đợi hoàn tất hoặc dừng trước.`,
    })
  }
  const activeSites = await listSeoSites(db)
  if (activeSites.length <= 1 && activeSites.some((s) => s.id === site.id)) {
    throw new HTTPException(409, {
      message: 'Không thể lưu trữ website SEO đang hoạt động duy nhất.',
    })
  }
}

export async function resolveWordPressAdapterForSiteId(env: CloudflareEnv, siteId: number | null) {
  try {
    return siteId
      ? await createWordPressSeoAdapterForSite(env, siteId)
      : await createWordPressSeoAdapter(env)
  } catch (error) {
    if (error instanceof Error && error.message === 'WordPress integration is not connected') {
      throw new HTTPException(400, { message: 'Website SEO chưa kết nối WordPress' })
    }
    throw error
  }
}

export async function syncRunTaskCounters(db: D1Database, runId: number): Promise<void> {
  const rows = await db.prepare(`
    SELECT status, token_usage_json FROM seo_url_tasks WHERE run_id = ?
  `).bind(runId).all<{ status: string; token_usage_json: string | null }>()
  const summary = summarizeRunTaskRows(rows.results)
  await db.prepare(`
    UPDATE seo_optimization_runs
    SET applied_urls = ?, pending_approval_urls = ?, skipped_urls = ?
    WHERE id = ?
  `).bind(summary.applied, summary.pendingApproval, summary.skipped, runId).run()
}

export async function ensureSeoJobForSite(
  env: CloudflareEnv,
  siteId: number,
  userId: number,
): Promise<PrimarySeoJobRow> {
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site) {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const findExisting = () => env.DB.prepare(`
    SELECT ${PRIMARY_SEO_JOB_COLUMNS}
    FROM automation_jobs
    WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND site_id = ?
    ORDER BY id ASC
    LIMIT 1
  `).bind(siteId).first<PrimarySeoJobRow>()

  const existing = await findExisting()
  if (existing) return existing

  if (site.isDefault) {
    await env.DB.prepare(`
      UPDATE automation_jobs
      SET site_id = ?, updated_at = ?
      WHERE id = (
        SELECT id FROM automation_jobs
        WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND site_id IS NULL
        ORDER BY id ASC
        LIMIT 1
      )
        AND NOT EXISTS (
          SELECT 1 FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND site_id = ?
        )
    `).bind(siteId, nowIso(), siteId).run()

    const adopted = await findExisting()
    if (adopted) return adopted
  }

  let defaultSiteUrl = site.gscSiteUrl
  if (!defaultSiteUrl && site.isDefault) {
    const googleCfg = await integrationConfig(env, 'GOOGLE')
    if (typeof googleCfg.gscSiteUrl === 'string') {
      defaultSiteUrl = googleCfg.gscSiteUrl.trim()
    }
  }

  const scheduleConfig = { weekday: 1, hour: 2, minute: 0 }
  const timezone = 'Asia/Ho_Chi_Minh'
  const nextExecutionAt = calculateNextExecution({
    scheduleType: 'WEEKLY',
    timezone,
    scheduleConfig,
  })
  const initialConfig: SeoJobConfig = {
    ...DEFAULT_SEO_JOB_CONFIG,
    siteId: site.id,
    siteUrl: defaultSiteUrl,
  }
  const timestamp = nowIso()
  const domainOrName = site.brandProfile.domain || site.name

  await env.DB.prepare(`
    INSERT INTO automation_jobs
      (site_id, name, description, job_type, status, schedule_type, cron_expression, timezone, schedule_config,
       job_config, retry_limit, timeout_seconds, created_by, next_execution_at, created_at, updated_at)
    SELECT ?, ?, ?, 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', NULL, ?, ?, ?, 3, 1800, ?, ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1 FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND site_id = ?
    )
  `).bind(
    site.id,
    `GSC SEO Auto-Optimization — ${site.name}`,
    `Đồng bộ dữ liệu Search Console, phân tích và tối ưu Rank Math cho ${domainOrName}`,
    timezone,
    json(scheduleConfig),
    json(initialConfig),
    userId,
    nextExecutionAt,
    timestamp,
    timestamp,
    site.id,
  ).run()

  const created = await findExisting()
  if (!created) throw new Error('Failed to create SEO optimization job for site')
  return created
}

export async function ensurePrimarySeoJob(env: CloudflareEnv, userId: number): Promise<PrimarySeoJobRow> {
  const site = await ensureDefaultSeoSite(env, userId)
  return ensureSeoJobForSite(env, site.id, userId)
}

export function formatPrimaryConfigResponse(row: PrimarySeoJobRow, site: SeoSiteRecord) {
  const parsedConfig = parseSeoJobConfig(JSON.parse(row.job_config))
  const resolvedSiteUrl = site.gscSiteUrl || parsedConfig.siteUrl
  return {
    siteId: site.id,
    jobId: row.id,
    name: row.name,
    status: row.status,
    scheduleType: row.schedule_type,
    timezone: row.timezone,
    scheduleConfig: JSON.parse(row.schedule_config) as JsonRecord,
    nextExecutionAt: row.next_execution_at,
    lastExecutionAt: row.last_execution_at,
    config: {
      ...parsedConfig,
      siteId: site.id,
      siteUrl: resolvedSiteUrl,
    },
    updatedAt: row.updated_at,
  }
}

export function formatRunWithProgress(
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

  const parsedOutputSummary = parseOutputSummaryObject(rawOutputSummary)
  const appliedSkills = Array.isArray(parsedOutputSummary.appliedSkills)
    ? parsedOutputSummary.appliedSkills
    : []

  return {
    ...serialized,
    errorDetails,
    currentStep: progress.currentStep,
    currentStepLabel: progress.currentStepLabel,
    steps: progress.steps,
    gscPeriod: progress.gscPeriod ?? null,
    appliedSkills,
  }
}
