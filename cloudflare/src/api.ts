import { compare, hash } from 'bcryptjs'
import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { createSessionToken, getSessionUser, requireAdmin, requireUser, setSessionCookie, clearSessionCookie } from './auth'
import { json, nowIso, parseId, serializeRow, serializeRows } from './db'
import {
  googleAccessToken,
  integrationCredentials,
  saveIntegration,
  saveRotatedCredentials,
} from './integrations'
import { calculateNextExecution } from './schedule'
import { dispatchExecution } from './queue'
import { listGscSites } from './seo/gsc'
import { seoRoutes } from './seo/routes'
import type { AppEnv } from './auth'
import type { CloudflareEnv, JsonRecord } from './types'

export const api = new Hono<AppEnv>()

async function readJson(context: Context<AppEnv>): Promise<JsonRecord> {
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

function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new HTTPException(400, { message: `${name} is required` })
  return value.trim()
}

function asRecord(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as JsonRecord
}

function parseDbJson<T>(value: string): T {
  return JSON.parse(value) as T
}

async function getIntegrationRow(env: CloudflareEnv, type: string) {
  return env.DB.prepare('SELECT * FROM automation_integrations WHERE integration_type = ? LIMIT 1')
    .bind(type).first<Record<string, unknown>>()
}

function integrationPublic(row: Record<string, unknown>): JsonRecord {
  const { encrypted_credentials: _credentials, ...publicRow } = row
  return {
    ...serializeRow<JsonRecord>(publicRow),
    connected: row.status === 'CONNECTED',
  }
}

api.onError((error, context) => {
  if (error instanceof HTTPException) {
    return context.json({
      message: error.message,
      error: error.status >= 500 ? 'Internal Server Error' : 'Request Error',
      statusCode: error.status,
    }, error.status)
  }
  console.error('Unhandled API error', error)
  return context.json({ message: 'Internal server error', error: 'Internal Server Error', statusCode: 500 }, 500)
})

api.get('/api/health', (context) => context.json({ status: 'ok' }))

api.post('/api/auth/register', async (context) => {
  const body = await readJson(context)
  const email = requiredString(body.email, 'email').toLowerCase()
  const password = requiredString(body.password, 'password')
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HTTPException(400, { message: 'Email không hợp lệ' })
  if (password.length < 8) throw new HTTPException(400, { message: 'Mật khẩu phải có ít nhất 8 ký tự' })

  const existing = await context.env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first()
  if (existing) throw new HTTPException(409, { message: 'Email đã được sử dụng' })
  const result = await context.env.DB.prepare(`
    INSERT INTO users (email, password_hash, role, status, created_at, updated_at)
    VALUES (?, ?, 'user', 'pending', ?, ?)
    RETURNING id, email, role, status
  `).bind(email, await hash(password, 12), nowIso(), nowIso()).first<Record<string, unknown>>()
  if (!result) throw new Error('Failed to create user')
  return context.json(serializeRow(result), 201)
})

api.post('/api/auth/login', async (context) => {
  const body = await readJson(context)
  const email = requiredString(body.email, 'email').toLowerCase()
  const password = requiredString(body.password, 'password')
  const row = await context.env.DB.prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
    .bind(email).first<Record<string, unknown> & { password_hash: string; status: string }>()
  if (!row || !(await compare(password, row.password_hash))) {
    throw new HTTPException(401, { message: 'Email hoặc mật khẩu không đúng' })
  }
  if (row.status !== 'active') {
    throw new HTTPException(401, {
      message: row.status === 'pending'
        ? 'Tài khoản đang chờ quản trị viên phê duyệt'
        : 'Tài khoản không được phép đăng nhập',
    })
  }

  const user = { id: Number(row.id), email: String(row.email), role: String(row.role), status: row.status }
  const token = await createSessionToken(user, context.env.JWT_SECRET)
  await setSessionCookie(context, token)
  return context.json({ user: { id: user.id, email: user.email, role: user.role } })
})

api.get('/api/auth/me', async (context) => {
  const user = await getSessionUser(context.req.raw, context.env)
  if (!user) throw new HTTPException(401, { message: 'Unauthorized' })
  return context.json({ id: user.id, email: user.email, role: user.role })
})

api.post('/api/auth/logout', (context) => {
  clearSessionCookie(context)
  return context.body(null, 204)
})

api.use('/api/users', requireUser)
api.use('/api/users/*', requireUser)
api.use('/api/automation/*', requireUser)
api.route('/api/automation/seo', seoRoutes)

api.get('/api/users', requireAdmin, async (context) => {
  const rows = await context.env.DB.prepare(`
    SELECT id, email, role, status, approved_at, approved_by, created_at, updated_at
    FROM users ORDER BY created_at
  `).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

api.patch('/api/users/:id/approve', requireAdmin, async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<{ id: number; role: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(403, { message: 'Không thể thay đổi tài khoản admin' })
  const result = await context.env.DB.prepare(`
    UPDATE users SET status = 'active', approved_at = ?, approved_by = ?, updated_at = ?
    WHERE id = ? RETURNING id, email, role, status
  `).bind(nowIso(), context.get('user').id, nowIso(), id).first<Record<string, unknown>>()
  return context.json(serializeRow(result!))
})

api.patch('/api/users/:id/admin', requireAdmin, async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role, status FROM users WHERE id = ?').bind(id)
    .first<{ id: number; role: string; status: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(400, { message: 'Người dùng đã là admin' })
  if (target.status !== 'active') throw new HTTPException(400, { message: 'Người dùng phải ở trạng thái active' })
  const currentUserId = context.get('user').id
  if (id === currentUserId) throw new HTTPException(400, { message: 'Tài khoản đã là admin' })
  const timestamp = nowIso()
  await context.env.DB.batch([
    context.env.DB.prepare("UPDATE users SET role = 'user', updated_at = ? WHERE id = ?").bind(timestamp, currentUserId),
    context.env.DB.prepare(`
      UPDATE users SET role = 'admin', status = 'active', approved_at = ?, approved_by = ?, updated_at = ?
      WHERE id = ?
    `).bind(timestamp, currentUserId, timestamp, id),
  ])
  const promoted = await context.env.DB.prepare(`
    SELECT id, email, role, status, approved_at, approved_by, created_at, updated_at
    FROM users WHERE id = ?
  `).bind(id).first<Record<string, unknown>>()
  return context.json(serializeRow(promoted!))
})

api.patch('/api/users/:id/reject', requireAdmin, async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<{ id: number; role: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(403, { message: 'Không thể thay đổi tài khoản admin' })
  const result = await context.env.DB.prepare(`
    UPDATE users SET status = 'rejected', updated_at = ? WHERE id = ?
    RETURNING id, email, role, status
  `).bind(nowIso(), id).first<Record<string, unknown>>()
  return context.json(serializeRow(result!))
})

api.delete('/api/users/:id', requireAdmin, async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<{ id: number; role: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(403, { message: 'Không thể xóa tài khoản admin' })
  if (id === context.get('user').id) throw new HTTPException(403, { message: 'Không thể xóa tài khoản của chính mình' })
  await context.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run()
  return context.body(null, 204)
})

api.get('/api/automation/jobs/dashboard', async (context) => {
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

api.get('/api/automation/jobs', async (context) => {
  const result = await context.env.DB.prepare('SELECT * FROM automation_jobs ORDER BY updated_at DESC').all<Record<string, unknown>>()
  return context.json(serializeRows(result.results))
})

api.get('/api/automation/jobs/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const row = await context.env.DB.prepare('SELECT * FROM automation_jobs WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!row) throw new HTTPException(404, { message: 'Job not found' })
  return context.json(serializeRow(row))
})

api.post('/api/automation/jobs', async (context) => {
  const body = await readJson(context)
  const name = requiredString(body.name, 'name')
  const jobType = requiredString(body.jobType, 'jobType')
  const scheduleType = requiredString(body.scheduleType, 'scheduleType')
  if (!['SEO_ARTICLE_GENERATION', 'ZALO_MESSAGING', 'SEO_GSC_OPTIMIZATION'].includes(jobType)) throw new HTTPException(400, { message: 'Unsupported job type' })
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'].includes(scheduleType)) throw new HTTPException(400, { message: 'Unsupported schedule type' })
  const scheduleConfig = asRecord(body.scheduleConfig)
  const timezone = typeof body.timezone === 'string' ? body.timezone : 'Asia/Ho_Chi_Minh'
  const cronExpression = typeof body.cronExpression === 'string' ? body.cronExpression : null
  const nextExecutionAt = calculateNextExecution({ scheduleType, cronExpression, timezone, scheduleConfig })
  const status = body.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE'
  const retryLimit = Number.isInteger(body.retryLimit) && Number(body.retryLimit) >= 0 && Number(body.retryLimit) <= 10 ? Number(body.retryLimit) : 3
  const timeoutSeconds = Number.isInteger(body.timeoutSeconds) && Number(body.timeoutSeconds) > 0 && Number(body.timeoutSeconds) <= 86400 ? Number(body.timeoutSeconds) : 900
  const timestamp = nowIso()
  const result = await context.env.DB.prepare(`
    INSERT INTO automation_jobs
      (name, description, job_type, status, schedule_type, cron_expression, timezone, schedule_config,
       job_config, retry_limit, timeout_seconds, created_by, next_execution_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `).bind(
    name,
    typeof body.description === 'string' ? body.description.trim() || null : null,
    jobType,
    status,
    scheduleType,
    cronExpression,
    timezone,
    json(scheduleConfig),
    json(asRecord(body.jobConfig)),
    retryLimit,
    timeoutSeconds,
    context.get('user').id,
    nextExecutionAt,
    timestamp,
    timestamp,
  ).first<Record<string, unknown>>()
  return context.json(serializeRow(result!), 201)
})

api.patch('/api/automation/jobs/:id', async (context) => {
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
  const jobConfig = body.jobConfig ? asRecord(body.jobConfig) : parseDbJson<JsonRecord>(String(old.job_config))
  const nextExecutionAt = calculateNextExecution({ scheduleType, cronExpression, timezone, scheduleConfig })
  const result = await context.env.DB.prepare(`
    UPDATE automation_jobs
    SET name = ?, description = ?, job_type = ?, status = ?, schedule_type = ?, cron_expression = ?,
        timezone = ?, schedule_config = ?, job_config = ?, retry_limit = ?, timeout_seconds = ?,
        next_execution_at = ?, updated_at = ?
    WHERE id = ? RETURNING *
  `).bind(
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

api.patch('/api/automation/jobs/:id/status', async (context) => {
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

api.delete('/api/automation/jobs/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid job id' })
  const result = await context.env.DB.prepare('DELETE FROM automation_jobs WHERE id = ? RETURNING *')
    .bind(id).first<Record<string, unknown>>()
  if (!result) throw new HTTPException(404, { message: 'Job not found' })
  return context.json(serializeRow(result))
})

api.post('/api/automation/jobs/:id/run', async (context) => {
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

api.get('/api/automation/executions', async (context) => {
  const result = await context.env.DB.prepare('SELECT * FROM automation_executions ORDER BY created_at DESC').all<Record<string, unknown>>()
  return context.json(serializeRows(result.results))
})

api.get('/api/automation/executions/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid execution id' })
  const result = await context.env.DB.prepare('SELECT * FROM automation_executions WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!result) throw new HTTPException(404, { message: 'Execution not found' })
  return context.json(serializeRow(result))
})

api.get('/api/automation/executions/:id/logs', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid execution id' })
  const result = await context.env.DB.prepare('SELECT * FROM automation_execution_logs WHERE execution_id = ? ORDER BY created_at')
    .bind(id).all<Record<string, unknown>>()
  return context.json(serializeRows(result.results))
})

api.get('/api/automation/integrations', async (context) => {
  const result = await context.env.DB.prepare('SELECT * FROM automation_integrations ORDER BY id').all<Record<string, unknown>>()
  return context.json(result.results.map(integrationPublic))
})

api.post('/api/automation/integrations/:type/wordpress', async (context) => {
  const type = context.req.param('type')
  if (type !== 'wordpress') throw new HTTPException(400, { message: 'Unsupported integration type' })
  const body = await readJson(context)
  const siteUrl = requiredString(body.siteUrl, 'siteUrl')
  const username = requiredString(body.username, 'username')
  const applicationPassword = requiredString(body.applicationPassword, 'applicationPassword')
  const base = new URL(siteUrl)
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new HTTPException(400, { message: 'Invalid WordPress site URL' })
  }
  const auth = btoa(`${username}:${applicationPassword}`)
  const response = await fetch(`${base.origin}/wp-json/wp/v2/posts?per_page=1`, {
    headers: { authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new HTTPException(400, { message: 'WordPress connection test failed' })
  const saved = await saveIntegration(context.env, context.get('user').id, 'WORDPRESS',
    typeof body.name === 'string' ? body.name : 'WordPress', { siteUrl, username },
    { siteUrl, username, applicationPassword })
  return context.json(saved)
})

api.post('/api/automation/integrations/:type/ai', async (context) => {
  if (context.req.param('type') !== 'ai') throw new HTTPException(400, { message: 'Unsupported integration type' })
  const body = await readJson(context)
  return context.json(await saveIntegration(
    context.env, context.get('user').id, 'AI',
    typeof body.name === 'string' ? body.name : 'AI Provider',
    { baseUrl: body.baseUrl, model: body.model }, null,
  ))
})

api.patch('/api/automation/integrations/:type/disconnect', async (context) => {
  const type = context.req.param('type').toUpperCase()
  if (!['GOOGLE', 'AI', 'WORDPRESS', 'ZALO'].includes(type)) throw new HTTPException(400, { message: 'Unsupported integration type' })
  const row = await context.env.DB.prepare(`
    UPDATE automation_integrations SET status = 'DISCONNECTED', encrypted_credentials = ?, updated_at = ?
    WHERE integration_type = ? RETURNING *
  `).bind(null, nowIso(), type).first<Record<string, unknown>>()
  if (!row) throw new HTTPException(404, { message: `${type} integration is not configured` })
  return context.json(integrationPublic(row))
})

api.get('/api/automation/integrations/google/authorize', async (context) => {
  const user = context.get('user')
  if (!context.env.GOOGLE_CLIENT_ID || !context.env.GOOGLE_CLIENT_SECRET || !context.env.GOOGLE_REDIRECT_URI) {
    throw new HTTPException(503, { message: 'Google OAuth environment variables are not configured' })
  }
  const state = crypto.randomUUID()
  await context.env.DB.prepare(`
    INSERT INTO automation_o_auth_states (provider, state, created_by, expires_at, created_at)
    VALUES ('GOOGLE', ?, ?, ?, ?)
  `).bind(state, user.id, new Date(Date.now() + 10 * 60_000).toISOString(), nowIso()).run()
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: context.env.GOOGLE_CLIENT_ID,
    redirect_uri: context.env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/webmasters.readonly',
    state,
  }).toString()
  return context.json({ url: url.toString() })
})

api.get('/api/automation/integrations/google/callback', async (context) => {
  const code = context.req.query('code')
  const state = context.req.query('state')
  if (!code || !state) throw new HTTPException(400, { message: 'Google OAuth callback is incomplete' })
  const user = context.get('user')
  const oauthState = await context.env.DB.prepare(`
    DELETE FROM automation_o_auth_states
    WHERE provider = 'GOOGLE' AND state = ? AND created_by = ? AND expires_at > ?
    RETURNING id
  `).bind(state, user.id, nowIso()).first()
  if (!oauthState) throw new HTTPException(400, { message: 'OAuth state is invalid or expired' })
  if (!context.env.GOOGLE_CLIENT_ID || !context.env.GOOGLE_CLIENT_SECRET || !context.env.GOOGLE_REDIRECT_URI) {
    throw new HTTPException(503, { message: 'Google OAuth environment variables are not configured' })
  }
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: context.env.GOOGLE_CLIENT_ID,
      client_secret: context.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: context.env.GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
  })
  const tokens = await tokenResponse.json() as { refresh_token?: string; error_description?: string; expires_in?: number }
  if (!tokenResponse.ok || !tokens.refresh_token) {
    throw new HTTPException(400, { message: tokens.error_description || 'Google did not return a refresh token' })
  }
  const existingRow = await getIntegrationRow(context.env, 'GOOGLE')
  const existingConfig = existingRow && typeof existingRow.config === 'string'
    ? parseDbJson<JsonRecord>(existingRow.config)
    : {}
  return context.json(await saveIntegration(context.env, user.id, 'GOOGLE', 'Google Workspace & Search Console', {
    ...existingConfig,
    scopes: ['spreadsheets', 'webmasters.readonly'],
  }, {
    refreshToken: tokens.refresh_token,
    expiryDate: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null,
  }))
})

api.get('/api/automation/integrations/google/gsc-sites', async (context) => {
  const credentials = await integrationCredentials<{ refreshToken: string }>(context.env, 'GOOGLE')
  if (!credentials?.refreshToken) throw new HTTPException(400, { message: 'Google integration is not connected' })
  const token = await googleAccessToken(context.env, credentials.refreshToken)
  try {
    const sites = await listGscSites(token)
    return context.json({ sites })
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Could not load Search Console sites'
    throw new HTTPException(502, { message: msg })
  }
})

api.post('/api/automation/integrations/google/gsc-property', async (context) => {
  const body = await readJson(context)
  const siteUrl = requiredString(body.siteUrl, 'siteUrl')
  const row = await getIntegrationRow(context.env, 'GOOGLE')
  if (!row) throw new HTTPException(404, { message: 'Google integration is not configured' })
  const currentConfig = typeof row.config === 'string' ? parseDbJson<JsonRecord>(row.config) : {}
  const updated = await context.env.DB.prepare(`
    UPDATE automation_integrations SET config = ?, updated_at = ?
    WHERE integration_type = 'GOOGLE' RETURNING *
  `).bind(json({ ...currentConfig, gscSiteUrl: siteUrl }), nowIso()).first<Record<string, unknown>>()
  if (!updated) throw new HTTPException(404, { message: 'Google integration is not configured' })

  const seoJobs = await context.env.DB.prepare(`
    SELECT id, job_config FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION'
  `).all<{ id: number; job_config: string }>()
  const ts = nowIso()
  for (const job of seoJobs.results) {
    const jobCfg = parseDbJson<JsonRecord>(job.job_config)
    await context.env.DB.prepare(`
      UPDATE automation_jobs SET job_config = ?, updated_at = ? WHERE id = ?
    `).bind(json({ ...jobCfg, siteUrl }), ts, job.id).run()
  }

  return context.json(integrationPublic(updated))
})

api.post('/api/automation/integrations/google/sheets', async (context) => {
  const body = await readJson(context)
  const spreadsheetId = requiredString(body.spreadsheetId, 'spreadsheetId')
  const credentials = await integrationCredentials<{ refreshToken: string }>(context.env, 'GOOGLE')
  if (!credentials) throw new HTTPException(400, { message: 'Google integration is not connected' })
  const token = await googleAccessToken(context.env, credentials.refreshToken)
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`, {
    headers: { authorization: `Bearer ${token}` },
  })
  if (!response.ok) throw new HTTPException(502, { message: 'Could not load Google Sheets metadata' })
  const data = await response.json() as { sheets?: Array<{ properties?: { title?: string; sheetId?: number } }> }
  return context.json((data.sheets || []).map((sheet) => ({
    title: sheet.properties?.title,
    sheetId: sheet.properties?.sheetId,
  })).filter((sheet) => sheet.title))
})

api.post('/api/automation/integrations/google/preview', async (context) => {
  const body = await readJson(context)
  const spreadsheetId = requiredString(body.spreadsheetId, 'spreadsheetId')
  const range = requiredString(body.range, 'range')
  const credentials = await integrationCredentials<{ refreshToken: string }>(context.env, 'GOOGLE')
  if (!credentials) throw new HTTPException(400, { message: 'Google integration is not connected' })
  const token = await googleAccessToken(context.env, credentials.refreshToken)
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    { headers: { authorization: `Bearer ${token}` } },
  )
  if (!response.ok) throw new HTTPException(502, { message: 'Could not read Google Sheet range' })
  const data = await response.json() as { values?: unknown[][] }
  return context.json(data.values || [])
})

api.get('/api/automation/integrations/zalo/authorize', async (context) => {
  if (!context.env.ZALO_APP_ID) throw new HTTPException(503, { message: 'ZALO_APP_ID is not configured' })
  if (!context.env.ZALO_REDIRECT_URI) throw new HTTPException(503, { message: 'ZALO_REDIRECT_URI is not configured' })
  const codeVerifier = encodeBase64Url(crypto.getRandomValues(new Uint8Array(48)))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier)))
  const challenge = encodeBase64Url(digest)
  const state = crypto.randomUUID()
  await context.env.DB.prepare(`
    INSERT INTO automation_o_auth_states (provider, state, code_verifier, created_by, expires_at, created_at)
    VALUES ('ZALO', ?, ?, ?, ?, ?)
  `).bind(state, codeVerifier, context.get('user').id, new Date(Date.now() + 10 * 60_000).toISOString(), nowIso()).run()
  return context.json({
    codeChallenge: challenge,
    state,
    appId: context.env.ZALO_APP_ID,
    redirectUri: context.env.ZALO_REDIRECT_URI,
    limitation: 'Zalo authorization URL and exact OAuth scope names must be supplied from the current official Zalo developer console/documentation.',
  })
})

api.get('/api/automation/integrations/zalo/callback', async (context) => {
  const code = context.req.query('code')
  const state = context.req.query('state')
  if (!code || !state) throw new HTTPException(400, { message: 'Zalo OAuth callback is incomplete' })
  const stateRow = await context.env.DB.prepare(`
    DELETE FROM automation_o_auth_states
    WHERE provider = 'ZALO' AND state = ? AND created_by = ? AND expires_at > ?
    RETURNING code_verifier
  `).bind(state, context.get('user').id, nowIso()).first<{ code_verifier: string | null }>()
  if (!stateRow?.code_verifier) throw new HTTPException(400, { message: 'OAuth state is invalid or expired' })
  if (!context.env.ZALO_APP_ID || !context.env.ZALO_SECRET_KEY) throw new HTTPException(503, { message: 'Zalo app credentials are not configured' })
  const tokenResponse = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
    method: 'POST',
    headers: { secret_key: context.env.ZALO_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      app_id: context.env.ZALO_APP_ID,
      code_verifier: stateRow.code_verifier,
    }),
  })
  const tokens = await tokenResponse.json() as { access_token?: string; refresh_token?: string }
  if (!tokenResponse.ok || !tokens.access_token) throw new HTTPException(502, { message: 'Zalo did not return an access token' })
  return context.json(await saveIntegration(context.env, context.get('user').id, 'ZALO', 'Zalo Official Account', { oaId: null }, {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
  }))
})

api.post('/api/automation/integrations/zalo', async (context) => {
  const body = await readJson(context)
  return context.json(await saveIntegration(
    context.env, context.get('user').id, 'ZALO',
    typeof body.name === 'string' ? body.name : 'Zalo Official Account',
    { oaId: body.oaId || null }, null,
  ))
})

api.get('/api/automation/integrations/zalo/groups', async (context) => {
  const credentials = await integrationCredentials<{ accessToken: string }>(context.env, 'ZALO')
  if (!credentials?.accessToken) throw new HTTPException(400, { message: 'Zalo integration is not connected' })
  const url = new URL('https://openapi.zalo.me/v3.0/oa/group/getgroupsofoa')
  url.search = new URLSearchParams({ offset: '0', count: '100' }).toString()
  const response = await fetch(url, { headers: { access_token: credentials.accessToken } })
  const result = await response.json() as { data?: { total?: number; groups?: Array<Record<string, unknown>> } }
  if (!response.ok) throw new HTTPException(502, { message: 'Could not load Zalo groups' })
  const groups = (result.data?.groups || []).map((group) => ({
    groupId: String(group.group_id ?? group.id ?? ''),
    name: String(group.name ?? group.group_name ?? 'Zalo GMF group'),
  })).filter((group) => group.groupId)
  return context.json({ total: result.data?.total ?? groups.length, groups })
})

api.post('/api/automation/integrations/zalo/test', async (context) => {
  const body = await readJson(context)
  if (!body.accessToken) throw new HTTPException(400, { message: 'Zalo access token is required' })
  return context.json({ ok: true, note: 'Zalo OA credentials configured; endpoint-specific send/test should use an explicit GMF group_id' })
})

api.post('/api/automation/integrations/zalo/refresh', async (context) => {
  const credentials = await integrationCredentials<{ accessToken: string; refreshToken?: string }>(context.env, 'ZALO')
  if (!credentials?.refreshToken) throw new HTTPException(400, { message: 'Zalo refresh token is not available' })
  if (!context.env.ZALO_APP_ID || !context.env.ZALO_SECRET_KEY) throw new HTTPException(503, { message: 'Zalo app credentials are not configured' })
  const response = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
    method: 'POST',
    headers: { secret_key: context.env.ZALO_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: credentials.refreshToken,
      app_id: context.env.ZALO_APP_ID,
    }),
  })
  const tokens = await response.json() as { access_token?: string; refresh_token?: string }
  if (!response.ok || !tokens.access_token) throw new HTTPException(502, { message: 'Zalo refresh failed' })
  const updated = { accessToken: tokens.access_token, refreshToken: tokens.refresh_token || credentials.refreshToken }
  await saveRotatedCredentials(context.env, 'ZALO', updated)
  const row = await getIntegrationRow(context.env, 'ZALO')
  return context.json(integrationPublic(row!))
})

api.post('/api/automation/integrations/zalo/test-send', async (context) => {
  const body = await readJson(context)
  const groupId = requiredString(body.groupId, 'groupId')
  const message = requiredString(body.message, 'message')
  const credentials = await integrationCredentials<{ accessToken: string }>(context.env, 'ZALO')
  if (!credentials?.accessToken) throw new HTTPException(400, { message: 'Zalo integration is not connected' })
  const response = await fetch('https://openapi.zalo.me/v3.0/oa/group/message', {
    method: 'POST',
    headers: { access_token: credentials.accessToken, 'content-type': 'application/json' },
    body: JSON.stringify({ recipient: { group_id: groupId }, message: { text: message } }),
  })
  const result = await response.json() as { data?: { message_id?: string }; message_id?: string }
  if (!response.ok) throw new HTTPException(502, { message: 'Zalo message send failed' })
  return context.json({
    accepted: true,
    messageId: result.data?.message_id || result.message_id,
    deliveryStatus: 'API_ACCEPTED_NOT_DELIVERY_CONFIRMED',
  })
})

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
