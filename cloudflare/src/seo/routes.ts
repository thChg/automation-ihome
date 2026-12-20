import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../auth'
import { json, nowIso, parseId, serializeRow, serializeRows } from '../db'
import { readJson, requiredString } from '../http'
import { integrationConfig } from '../integrations'
import { dispatchExecution } from '../queue'
import { calculateNextExecution } from '../schedule'
import { parseSkillOverride } from '../skills/types'
import type { CloudflareEnv, JsonRecord } from '../types'
import { applyTaskToWordPress, GuardrailViolationError, rollbackHistoryRecord } from './apply'
import { addIsoDays, computeGscPeriods } from './gsc'
import {
  enrichLiveRunProgress,
  extractRunProgress,
  markActiveRunStepCancelled,
  parseOutputSummaryObject,
  summarizeRunTaskRows,
} from './progress'
import { expireStaleSeoRuns, findActiveSeoRun, STALE_RUN_TIMEOUT_MS } from './run-lock'
import {
  createSeoSite,
  ensureDefaultSeoSite,
  getSeoSiteById,
  getSiteWooCommerceCredentials,
  listSeoSites,
  resolveSeoSite,
  saveSiteWooCommerceCredentials,
  saveSiteWordPressCredentials,
  syncSiteGscJobs,
  updateSeoSite,
  type SeoBrandProfile,
  type SeoSiteRecord,
} from './sites'
import {
  listWooCommerceCategories,
  verifyWooCommerceConnection,
} from '../products/wc-client'
import {
  createInitialRunProgress,
  DEFAULT_SEO_JOB_CONFIG,
  parseSeoJobConfig,
  type SeoJobConfig,
  type SeoRunMode,
} from './types'
import {
  createWordPressSeoAdapter,
  createWordPressSeoAdapterForSite,
  verifyWordPressConnection,
} from './wp-adapter'

export { STALE_RUN_TIMEOUT_MS }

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

const PRIMARY_SEO_JOB_COLUMNS = `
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

function extractOptionalSiteId(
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

async function resolveTargetSite(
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

function siteScopeClause(columnExpr: string, site: SeoSiteRecord): { sql: string; bindings: [number, number] } {
  return {
    sql: `(${columnExpr} = ? OR (? = 1 AND ${columnExpr} IS NULL))`,
    bindings: [site.id, site.isDefault ? 1 : 0],
  }
}

async function findActiveRunForSiteRecord(db: D1Database, site: SeoSiteRecord) {
  if (site.isDefault) {
    // Attach legacy unattached RUNNING rows to the default site so stale-run expiration and conflict detection stay consistent.
    await db.prepare(`
      UPDATE seo_optimization_runs
      SET site_id = ?
      WHERE site_id IS NULL AND status = 'RUNNING'
    `).bind(site.id).run()
  }
  return findActiveSeoRun(db, { siteId: site.id })
}

async function assertSiteCanArchive(db: D1Database, site: SeoSiteRecord): Promise<void> {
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

async function resolveWordPressAdapterForSiteId(env: CloudflareEnv, siteId: number | null) {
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

async function syncRunTaskCounters(db: D1Database, runId: number): Promise<void> {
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

function formatPrimaryConfigResponse(row: PrimarySeoJobRow, site: SeoSiteRecord) {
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

export const seoRoutes = new Hono<AppEnv>()

seoRoutes.get('/sites', async (context) => {
  let sites = await listSeoSites(context.env.DB)
  if (sites.length === 0) {
    const hasAnySiteRow = await context.env.DB.prepare('SELECT 1 AS present FROM seo_sites LIMIT 1').first()
    if (!hasAnySiteRow) {
      const hasLegacy = await context.env.DB.prepare(`
        SELECT 1 AS present
        WHERE EXISTS (SELECT 1 FROM automation_integrations WHERE integration_type IN ('WORDPRESS', 'GOOGLE'))
           OR EXISTS (SELECT 1 FROM automation_jobs WHERE job_type IN ('SEO_GSC_OPTIMIZATION', 'SEO_ARTICLE_GENERATION'))
           OR EXISTS (SELECT 1 FROM seo_optimization_runs)
           OR EXISTS (SELECT 1 FROM seo_tracked_articles)
      `).first()
      if (hasLegacy) {
        await ensureDefaultSeoSite(context.env, context.get('user').id)
        sites = await listSeoSites(context.env.DB)
      }
    }
  }

  if (sites.length === 0) {
    return context.json([])
  }

  await expireStaleSeoRuns(context.env.DB)

  const [pendingRows, activeRunRows, jobRows] = await Promise.all([
    context.env.DB.prepare(`
      SELECT COALESCE(t.site_id, r.site_id) AS resolved_site_id, COUNT(*) AS cnt
      FROM seo_url_tasks t
      LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE t.status IN ('PENDING_APPROVAL', 'NEEDS_REVIEW', 'DRY_RUN_READY')
      GROUP BY COALESCE(t.site_id, r.site_id)
    `).all<{ resolved_site_id: number | null; cnt: number }>(),
    context.env.DB.prepare(`
      SELECT id, site_id
      FROM seo_optimization_runs
      WHERE status = 'RUNNING'
      ORDER BY id DESC
    `).all<{ id: number; site_id: number | null }>(),
    context.env.DB.prepare(`
      SELECT site_id, next_execution_at
      FROM automation_jobs
      WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND status = 'ACTIVE'
      ORDER BY id ASC
    `).all<{ site_id: number | null; next_execution_at: string }>(),
  ])

  const pendingBySite = new Map<number | null, number>()
  for (const row of pendingRows.results) {
    pendingBySite.set(row.resolved_site_id ?? null, Number(row.cnt || 0))
  }

  const enriched = sites.map((site) => {
    const pendingReviewCount =
      (pendingBySite.get(site.id) ?? 0) + (site.isDefault ? (pendingBySite.get(null) ?? 0) : 0)
    const activeRun = activeRunRows.results.find(
      (r) => r.site_id === site.id || (site.isDefault && r.site_id === null),
    )
    const job = jobRows.results.find(
      (j) => j.site_id === site.id || (site.isDefault && j.site_id === null),
    )
    return {
      ...site,
      pendingReviewCount,
      activeRunId: activeRun?.id ?? null,
      nextExecutionAt: job?.next_execution_at ?? null,
    }
  })

  return context.json(enriched)
})

seoRoutes.post('/sites', async (context) => {
  const body = await readJson(context)
  const name = requiredString(body.name, 'name')

  if (body.slug !== undefined && typeof body.slug !== 'string') {
    throw new HTTPException(400, { message: 'slug phải là chuỗi' })
  }
  if (body.gscSiteUrl !== undefined && typeof body.gscSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'gscSiteUrl phải là chuỗi' })
  }
  if (body.wpSiteUrl !== undefined && typeof body.wpSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'wpSiteUrl phải là chuỗi' })
  }
  if (body.brandProfile !== undefined && (!body.brandProfile || typeof body.brandProfile !== 'object' || Array.isArray(body.brandProfile))) {
    throw new HTTPException(400, { message: 'brandProfile phải là object' })
  }
  if (body.isDefault !== undefined && typeof body.isDefault !== 'boolean') {
    throw new HTTPException(400, { message: 'isDefault phải là boolean' })
  }

  const userId = context.get('user').id
  const site = await createSeoSite(context.env, userId, {
    name,
    slug: typeof body.slug === 'string' ? body.slug : undefined,
    gscSiteUrl: typeof body.gscSiteUrl === 'string' ? body.gscSiteUrl : undefined,
    wpSiteUrl: typeof body.wpSiteUrl === 'string' ? body.wpSiteUrl : undefined,
    brandProfile: body.brandProfile as Partial<SeoBrandProfile> | undefined,
    isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
  })
  const job = await ensureSeoJobForSite(context.env, site.id, userId)

  return context.json(
    {
      ...site,
      pendingReviewCount: 0,
      activeRunId: null,
      nextExecutionAt: job.next_execution_at,
    },
    201,
  )
})

seoRoutes.patch('/sites/:siteId', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const existing = await getSeoSiteById(context.env.DB, siteId)
  if (!existing) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  const body = await readJson(context)
  if (body.name !== undefined && typeof body.name !== 'string') {
    throw new HTTPException(400, { message: 'name phải là chuỗi' })
  }
  if (body.slug !== undefined && typeof body.slug !== 'string') {
    throw new HTTPException(400, { message: 'slug phải là chuỗi' })
  }
  if (body.gscSiteUrl !== undefined && typeof body.gscSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'gscSiteUrl phải là chuỗi' })
  }
  if (body.wpSiteUrl !== undefined && typeof body.wpSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'wpSiteUrl phải là chuỗi' })
  }
  if (body.brandProfile !== undefined && (!body.brandProfile || typeof body.brandProfile !== 'object' || Array.isArray(body.brandProfile))) {
    throw new HTTPException(400, { message: 'brandProfile phải là object' })
  }
  if (body.isDefault !== undefined && typeof body.isDefault !== 'boolean') {
    throw new HTTPException(400, { message: 'isDefault phải là boolean' })
  }
  if (body.status !== undefined && body.status !== 'ACTIVE' && body.status !== 'ARCHIVED') {
    throw new HTTPException(400, { message: 'Trạng thái website không hợp lệ' })
  }

  if (body.status === 'ARCHIVED' && existing.status !== 'ARCHIVED') {
    await assertSiteCanArchive(context.env.DB, existing)
  }

  const updated = await updateSeoSite(context.env, siteId, {
    name: typeof body.name === 'string' ? body.name : undefined,
    slug: typeof body.slug === 'string' ? body.slug : undefined,
    gscSiteUrl: typeof body.gscSiteUrl === 'string' ? body.gscSiteUrl : undefined,
    wpSiteUrl: typeof body.wpSiteUrl === 'string' ? body.wpSiteUrl : undefined,
    brandProfile: body.brandProfile as Partial<SeoBrandProfile> | undefined,
    isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
    status: body.status === 'ACTIVE' || body.status === 'ARCHIVED' ? body.status : undefined,
  })

  if (updated.gscSiteUrl !== existing.gscSiteUrl) {
    await syncSiteGscJobs(context.env.DB, siteId, updated.gscSiteUrl, updated.isDefault || existing.isDefault)
  }

  if (updated.status === 'ARCHIVED') {
    await context.env.DB.prepare(`
      UPDATE automation_jobs SET status = 'DISABLED', updated_at = ? WHERE site_id = ?
    `).bind(nowIso(), siteId).run()
  }

  return context.json(updated)
})

seoRoutes.post('/sites/:siteId/wordpress', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const body = await readJson(context)
  const siteUrl = requiredString(body.siteUrl, 'siteUrl')
  const username = requiredString(body.username, 'username')
  const applicationPassword = requiredString(body.applicationPassword, 'applicationPassword')

  await verifyWordPressConnection({ siteUrl, username, applicationPassword })

  const saved = await saveSiteWordPressCredentials(context.env, siteId, {
    siteUrl,
    username,
    applicationPassword,
  })
  return context.json(saved)
})

seoRoutes.post('/sites/:siteId/woocommerce', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const body = await readJson(context)
  const consumerKey = requiredString(body.consumerKey, 'consumerKey')
  const consumerSecret = requiredString(body.consumerSecret, 'consumerSecret')
  const rawSiteUrl = typeof body.siteUrl === 'string' && body.siteUrl.trim()
    ? body.siteUrl.trim()
    : site.wpSiteUrl
  if (!rawSiteUrl) {
    throw new HTTPException(400, { message: 'Website chưa cấu hình WordPress site URL' })
  }

  const categories = await verifyWooCommerceConnection({
    siteUrl: rawSiteUrl,
    consumerKey,
    consumerSecret,
  })

  const saved = await saveSiteWooCommerceCredentials(context.env, siteId, {
    siteUrl: rawSiteUrl,
    consumerKey,
    consumerSecret,
  })
  return context.json({
    ...saved,
    categories,
  })
})

seoRoutes.get('/sites/:siteId/woocommerce/categories', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const creds = await getSiteWooCommerceCredentials(context.env, siteId)
  if (!creds) {
    throw new HTTPException(400, { message: 'Website chưa kết nối WooCommerce REST API' })
  }

  const categories = await listWooCommerceCategories(creds)
  return context.json({ categories })
})

seoRoutes.delete('/sites/:siteId', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  if (site.status === 'ARCHIVED') {
    await context.env.DB.prepare(`
      UPDATE automation_jobs SET status = 'DISABLED', updated_at = ? WHERE site_id = ? AND status != 'DISABLED'
    `).bind(nowIso(), siteId).run()
    return context.json(site)
  }

  await assertSiteCanArchive(context.env.DB, site)

  const archived = await updateSeoSite(context.env, siteId, { status: 'ARCHIVED' })
  await context.env.DB.prepare(`
    UPDATE automation_jobs SET status = 'DISABLED', updated_at = ? WHERE site_id = ?
  `).bind(nowIso(), siteId).run()

  return context.json(archived)
})

seoRoutes.get('/config', async (context) => {
  const userId = context.get('user').id
  const site = await resolveTargetSite(context.env, userId, context.req.query('siteId'))
  const job = await ensureSeoJobForSite(context.env, site.id, userId)
  return context.json(formatPrimaryConfigResponse(job, site))
})

seoRoutes.patch('/config', async (context) => {
  const userId = context.get('user').id
  const body = await readJson(context)
  const rawSiteId = extractOptionalSiteId(context.req.query('siteId'), body.siteId)
  let site = await resolveTargetSite(context.env, userId, rawSiteId)
  const job = await ensureSeoJobForSite(context.env, site.id, userId)

  const currentConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const hasSkillOverrideField = Object.prototype.hasOwnProperty.call(body, 'skillOverride')
  const nextSkillOverride = !hasSkillOverrideField
    ? currentConfig.skillOverride
    : body.skillOverride === null
      ? undefined
      : (parseSkillOverride(body.skillOverride) ?? currentConfig.skillOverride)
  const mergedConfig = parseSeoJobConfig({
    ...currentConfig,
    ...body,
    siteId: site.id,
    skillOverride: nextSkillOverride,
    rules: body.rules && typeof body.rules === 'object' && !Array.isArray(body.rules)
      ? {
        ...currentConfig.rules,
        ...(body.rules as Record<string, unknown>),
      }
      : currentConfig.rules,
  })

  if (typeof body.siteUrl === 'string' && mergedConfig.siteUrl !== site.gscSiteUrl) {
    site = await updateSeoSite(context.env, site.id, { gscSiteUrl: mergedConfig.siteUrl })
  }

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
    RETURNING ${PRIMARY_SEO_JOB_COLUMNS}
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
  return context.json(formatPrimaryConfigResponse(updated, site))
})

seoRoutes.post('/runs', async (context) => {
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

seoRoutes.get('/overview', async (context) => {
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

seoRoutes.get('/runs', async (context) => {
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

  const taskMeta = await context.env.DB.prepare(`
    SELECT t.id, t.run_id, COALESCE(t.site_id, r.site_id) AS site_id
    FROM seo_url_tasks t
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE t.id = ?
  `).bind(id).first<{ id: number; run_id: number; site_id: number | null }>()
  if (!taskMeta) throw new HTTPException(404, { message: 'SEO task not found' })

  let body: JsonRecord = {}
  const contentType = context.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    body = await readJson(context)
  }

  const wpAdapter = await resolveWordPressAdapterForSiteId(context.env, taskMeta.site_id)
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

    await syncRunTaskCounters(context.env.DB, taskMeta.run_id)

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
    SELECT t.id, t.run_id, COALESCE(t.site_id, r.site_id) AS site_id, t.status, r.execution_id
    FROM seo_url_tasks t
    JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE t.id = ?
  `).bind(id).first<{ id: number; run_id: number; site_id: number | null; status: string; execution_id: number }>()
  if (!task) throw new HTTPException(404, { message: 'SEO task not found' })
  if (task.status !== 'FAILED') {
    throw new HTTPException(400, { message: 'Chỉ có thể chạy lại các URL đang ở trạng thái FAILED' })
  }

  const targetSite = task.site_id !== null
    ? await getSeoSiteById(context.env.DB, task.site_id)
    : await resolveTargetSite(context.env, context.get('user').id)
  const activeRun = targetSite
    ? await findActiveRunForSiteRecord(context.env.DB, targetSite)
    : await findActiveSeoRun(context.env.DB, { siteId: task.site_id as number })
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
  const task = await context.env.DB.prepare('SELECT id, run_id, status FROM seo_url_tasks WHERE id = ?')
    .bind(id).first<{ id: number; run_id: number; status: string }>()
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
  await syncRunTaskCounters(context.env.DB, task.run_id)
  return context.json(serializeRow(updated!))
})

seoRoutes.get('/history', async (context) => {
  const site = await resolveTargetSite(context.env, context.get('user').id, context.req.query('siteId'))
  const historySiteScope = siteScopeClause('COALESCE(h.site_id, t.site_id, r.site_id)', site)
  const rows = await context.env.DB.prepare(`
    SELECT h.*
    FROM seo_optimization_history h
    LEFT JOIN seo_url_tasks t ON t.id = h.task_id
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE ${historySiteScope.sql}
    ORDER BY h.applied_at DESC, h.id DESC
    LIMIT 100
  `).bind(...historySiteScope.bindings).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

seoRoutes.post('/history/:id/rollback', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid history id' })
  const historyMeta = await context.env.DB.prepare(`
    SELECT h.id, COALESCE(h.site_id, t.site_id, r.site_id) AS site_id
    FROM seo_optimization_history h
    LEFT JOIN seo_url_tasks t ON t.id = h.task_id
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE h.id = ?
  `).bind(id).first<{ id: number; site_id: number | null }>()
  if (!historyMeta) throw new HTTPException(404, { message: 'Không tìm thấy bản ghi lịch sử tối ưu' })

  const wpAdapter = await resolveWordPressAdapterForSiteId(context.env, historyMeta.site_id)
  const result = await rollbackHistoryRecord(context.env, wpAdapter, id, context.get('user').id)
  return context.json(result)
})

seoRoutes.get('/tracked-articles', async (context) => {
  const site = await resolveTargetSite(context.env, context.get('user').id, context.req.query('siteId'))
  const articleSiteScope = siteScopeClause('a.site_id', site)
  const snapshotSiteScope = siteScopeClause('s2.site_id', site)
  const rows = await context.env.DB.prepare(`
    SELECT
      a.id, a.site_id, a.execution_id, a.wp_post_id, a.url, a.title, a.focus_keyword,
      a.wp_status, a.last_synced_at, a.published_at,
      s.clicks, s.impressions, s.ctr, s.position, s.period_end_date
    FROM seo_tracked_articles a
    LEFT JOIN gsc_url_snapshots s
      ON s.id = (
        SELECT s2.id FROM gsc_url_snapshots s2
        WHERE s2.url = a.url
          AND ${snapshotSiteScope.sql}
        ORDER BY s2.period_end_date DESC, s2.id DESC
        LIMIT 1
      )
    WHERE ${articleSiteScope.sql}
    ORDER BY a.published_at DESC, a.id DESC
    LIMIT 100
  `).bind(...snapshotSiteScope.bindings, ...articleSiteScope.bindings).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})
