import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../lib/auth'
import { json, nowIso, parseId, serializeRow, serializeRows } from '../lib/db'
import { asRecord, parseDbJson, readJson, requiredString } from '../lib/http'
import { dispatchExecution } from '../integrations/queue'
import { calculateNextExecution } from '../lib/schedule'
import { getSeoSiteById } from '../seo/sites'
import type { JsonRecord } from '../lib/types'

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

type SiteIdDirective =
  | { mode: 'omit' }
  | { mode: 'clear' }
  | { mode: 'set'; siteId: number }

function extractSiteIdDirective(bodySiteId: unknown, configSiteId: unknown): SiteIdDirective {
  const hasBody = bodySiteId !== undefined
  const hasConfig = configSiteId !== undefined
  if (!hasBody && !hasConfig) return { mode: 'omit' }

  const bodyIsNull = bodySiteId === null
  const configIsNull = configSiteId === null

  if (bodyIsNull && (!hasConfig || configIsNull)) return { mode: 'clear' }
  if (configIsNull && !hasBody) return { mode: 'clear' }
  if (bodyIsNull || configIsNull) {
    throw new HTTPException(400, { message: 'siteId trong body và jobConfig không khớp' })
  }

  const parsedBody = hasBody ? parsePositiveSiteIdInput(bodySiteId) : null
  const parsedConfig = hasConfig ? parsePositiveSiteIdInput(configSiteId) : null
  if (parsedBody !== null && parsedConfig !== null && parsedBody !== parsedConfig) {
    throw new HTTPException(400, { message: 'siteId trong body và jobConfig không khớp' })
  }

  return { mode: 'set', siteId: (parsedBody ?? parsedConfig)! }
}

function parseStoredSiteId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function syncJobConfigSiteId(jobConfig: JsonRecord, siteId: number | null, removeWhenNull: boolean): JsonRecord {
  if (siteId !== null) {
    return { ...jobConfig, siteId }
  }
  if (removeWhenNull && 'siteId' in jobConfig) {
    const { siteId: _removed, ...rest } = jobConfig
    return rest
  }
  return jobConfig
}

async function resolvePersistedJobSiteId(
  db: D1Database,
  jobType: string,
  directive: SiteIdDirective,
  existingSiteId: number | null = null,
): Promise<number | null> {
  if (jobType === 'ZALO_MESSAGING' || directive.mode === 'clear') {
    return null
  }
  if (directive.mode === 'omit') {
    return existingSiteId
  }
  const site = await getSeoSiteById(db, directive.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }
  return site.id
}

export const jobRoutes = new Hono<AppEnv>()

jobRoutes.get('/jobs/dashboard', async (context) => {
  const db = context.env.DB
  const [jobCounts, executionCounts, latestFailed, recent, upcoming] = await Promise.all([
    db.prepare(`
      SELECT COUNT(*) AS total_jobs,
        SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active_jobs,
        SUM(CASE WHEN status = 'DISABLED' THEN 1 ELSE 0 END) AS disabled_jobs
      FROM automation_jobs
    `).first<Record<string, number>>(),
    db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'RUNNING' THEN 1 ELSE 0 END) AS running_executions,
        SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS successful_executions,
        SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed_executions
      FROM automation_executions
    `).first<Record<string, number>>(),
    db.prepare(`
      SELECT COUNT(*) AS failed_jobs FROM (
        SELECT status, ROW_NUMBER() OVER (PARTITION BY job_id ORDER BY created_at DESC, id DESC) AS position
        FROM automation_executions
      ) WHERE position = 1 AND status = 'FAILED'
    `).first<{ failed_jobs: number }>(),
    db.prepare('SELECT * FROM automation_executions ORDER BY created_at DESC LIMIT 10').all<Record<string, unknown>>(),
    db.prepare("SELECT * FROM automation_jobs WHERE status = 'ACTIVE' ORDER BY next_execution_at ASC LIMIT 10").all<Record<string, unknown>>(),
  ])
  return context.json({
    totalJobs: jobCounts?.total_jobs || 0,
    activeJobs: jobCounts?.active_jobs || 0,
    disabledJobs: jobCounts?.disabled_jobs || 0,
    runningExecutions: executionCounts?.running_executions || 0,
    successfulExecutions: executionCounts?.successful_executions || 0,
    failedExecutions: executionCounts?.failed_executions || 0,
    failedJobs: latestFailed?.failed_jobs || 0,
    recentExecutions: serializeRows(recent.results),
    upcomingJobs: serializeRows(upcoming.results),
  })
})

jobRoutes.get('/jobs', async (context) => {
  const result = await context.env.DB.prepare('SELECT * FROM automation_jobs ORDER BY updated_at DESC').all<Record<string, unknown>>()
  return context.json(serializeRows(result.results))
})

jobRoutes.get('/jobs/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const row = await context.env.DB.prepare('SELECT * FROM automation_jobs WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!row) throw new HTTPException(404, { message: 'Job not found' })
  return context.json(serializeRow(row))
})

jobRoutes.post('/jobs', async (context) => {
  const body = await readJson(context)
  const name = requiredString(body.name, 'name')
  const jobType = requiredString(body.jobType, 'jobType')
  const scheduleType = requiredString(body.scheduleType, 'scheduleType')
  if (!['SEO_ARTICLE_GENERATION', 'ZALO_MESSAGING', 'SEO_GSC_OPTIMIZATION'].includes(jobType)) throw new HTTPException(400, { message: 'Unsupported job type' })
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'].includes(scheduleType)) throw new HTTPException(400, { message: 'Unsupported schedule type' })
  const scheduleConfig = asRecord(body.scheduleConfig)
  const rawJobConfig = asRecord(body.jobConfig)
  const directive = extractSiteIdDirective(body.siteId, rawJobConfig.siteId)
  const siteId = await resolvePersistedJobSiteId(context.env.DB, jobType, directive, null)
  const jobConfig = syncJobConfigSiteId(rawJobConfig, siteId, jobType === 'ZALO_MESSAGING' || directive.mode === 'clear')
  const timezone = typeof body.timezone === 'string' ? body.timezone : 'Asia/Ho_Chi_Minh'
  const cronExpression = typeof body.cronExpression === 'string' ? body.cronExpression : null
  const nextExecutionAt = calculateNextExecution({ scheduleType, cronExpression, timezone, scheduleConfig })
  const status = body.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE'
  const retryLimit = Number.isInteger(body.retryLimit) && Number(body.retryLimit) >= 0 && Number(body.retryLimit) <= 10 ? Number(body.retryLimit) : 3
  const timeoutSeconds = Number.isInteger(body.timeoutSeconds) && Number(body.timeoutSeconds) > 0 && Number(body.timeoutSeconds) <= 86400 ? Number(body.timeoutSeconds) : 900
  const timestamp = nowIso()
  const result = await context.env.DB.prepare(`
    INSERT INTO automation_jobs
      (site_id, name, description, job_type, status, schedule_type, cron_expression, timezone, schedule_config,
       job_config, retry_limit, timeout_seconds, created_by, next_execution_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `).bind(
    siteId,
    name,
    typeof body.description === 'string' ? body.description.trim() || null : null,
    jobType,
    status,
    scheduleType,
    cronExpression,
    timezone,
    json(scheduleConfig),
    json(jobConfig),
    retryLimit,
    timeoutSeconds,
    context.get('user').id,
    nextExecutionAt,
    timestamp,
    timestamp,
  ).first<Record<string, unknown>>()
  return context.json(serializeRow(result!), 201)
})

jobRoutes.patch('/jobs/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const old = await context.env.DB.prepare('SELECT * FROM automation_jobs WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!old) throw new HTTPException(404, { message: 'Job not found' })
  const body = await readJson(context)
  const jobType = typeof body.jobType === 'string' ? body.jobType : String(old.job_type)
  const scheduleType = typeof body.scheduleType === 'string' ? body.scheduleType : String(old.schedule_type)
  if (!['SEO_ARTICLE_GENERATION', 'ZALO_MESSAGING', 'SEO_GSC_OPTIMIZATION'].includes(jobType)) throw new HTTPException(400, { message: 'Unsupported job type' })
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'].includes(scheduleType)) throw new HTTPException(400, { message: 'Unsupported schedule type' })
  const cronExpression = typeof body.cronExpression === 'string' ? body.cronExpression : body.cronExpression === null ? null : old.cron_expression as string | null
  const timezone = typeof body.timezone === 'string' ? body.timezone : String(old.timezone)
  const scheduleConfig = body.scheduleConfig ? asRecord(body.scheduleConfig) : parseDbJson<JsonRecord>(String(old.schedule_config))
  const bodyJobConfig = body.jobConfig ? asRecord(body.jobConfig) : undefined
  const directive = extractSiteIdDirective(body.siteId, bodyJobConfig?.siteId)
  const siteId = await resolvePersistedJobSiteId(context.env.DB, jobType, directive, parseStoredSiteId(old.site_id))
  const baseJobConfig = bodyJobConfig ?? parseDbJson<JsonRecord>(String(old.job_config))
  const jobConfig = syncJobConfigSiteId(baseJobConfig, siteId, jobType === 'ZALO_MESSAGING' || directive.mode === 'clear')
  const nextExecutionAt = calculateNextExecution({ scheduleType, cronExpression, timezone, scheduleConfig })
  const result = await context.env.DB.prepare(`
    UPDATE automation_jobs
    SET site_id = ?, name = ?, description = ?, job_type = ?, status = ?, schedule_type = ?, cron_expression = ?,
        timezone = ?, schedule_config = ?, job_config = ?, retry_limit = ?, timeout_seconds = ?,
        next_execution_at = ?, updated_at = ?
    WHERE id = ? RETURNING *
  `).bind(
    siteId,
    typeof body.name === 'string' ? body.name.trim() : old.name,
    typeof body.description === 'string' ? body.description.trim() || null : old.description,
    jobType,
    body.status === 'ACTIVE' || body.status === 'DISABLED' ? body.status : old.status,
    scheduleType,
    cronExpression,
    timezone,
    json(scheduleConfig),
    json(jobConfig),
    Number.isInteger(body.retryLimit) ? body.retryLimit : old.retry_limit,
    Number.isInteger(body.timeoutSeconds) ? body.timeoutSeconds : old.timeout_seconds,
    nextExecutionAt,
    nowIso(),
    id,
  ).first<Record<string, unknown>>()
  return context.json(serializeRow(result!))
})

jobRoutes.patch('/jobs/:id/status', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const body = await readJson(context)
  if (body.status !== 'ACTIVE' && body.status !== 'DISABLED') throw new HTTPException(400, { message: 'Invalid job status' })
  const result = await context.env.DB.prepare(`
    UPDATE automation_jobs SET status = ?, updated_at = ? WHERE id = ? RETURNING *
  `).bind(body.status, nowIso(), id).first<Record<string, unknown>>()
  if (!result) throw new HTTPException(404, { message: 'Job not found' })
  return context.json(serializeRow(result))
})

jobRoutes.delete('/jobs/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const result = await context.env.DB.prepare('DELETE FROM automation_jobs WHERE id = ? RETURNING *')
    .bind(id).first<Record<string, unknown>>()
  if (!result) throw new HTTPException(404, { message: 'Job not found' })
  return context.json(serializeRow(result))
})

jobRoutes.post('/jobs/:id/run', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const job = await context.env.DB.prepare('SELECT * FROM automation_jobs WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!job) throw new HTTPException(404, { message: 'Job not found' })
  const executionId = `manual-${id}-${Date.now()}-${crypto.randomUUID()}`
  const result = await context.env.DB.prepare(`
    INSERT INTO automation_executions (execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
    VALUES (?, ?, 'PENDING', 'MANUAL', ?, ?, ?) RETURNING *
  `).bind(executionId, id, String(job.job_config), nowIso(), nowIso()).first<Record<string, unknown>>()
  if (!result) throw new Error('Failed to create execution')
  await context.env.DB.prepare(`
    INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
    VALUES (?, 'PENDING', ?, ?, ?, ?)
  `).bind(result.id, nowIso(), executionId, nowIso(), nowIso()).run()
  await dispatchExecution(context.env, Number(result.id))
  return context.json(serializeRow(result), 202)
})

jobRoutes.get('/executions', async (context) => {
  const result = await context.env.DB.prepare('SELECT * FROM automation_executions ORDER BY created_at DESC').all<Record<string, unknown>>()
  return context.json(serializeRows(result.results))
})

jobRoutes.get('/executions/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid execution id' })
  const result = await context.env.DB.prepare('SELECT * FROM automation_executions WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!result) throw new HTTPException(404, { message: 'Execution not found' })
  return context.json(serializeRow(result))
})

jobRoutes.get('/executions/:id/logs', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid execution id' })
  const result = await context.env.DB.prepare('SELECT * FROM automation_execution_logs WHERE execution_id = ? ORDER BY created_at')
    .bind(id).all<Record<string, unknown>>()
  return context.json(serializeRows(result.results))
})
