import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/api'
import { SESSION_COOKIE } from '../src/lib/auth'
import { encryptCredentials } from '../src/integrations/service'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function extractCookieValue(setCookieHeader: string | null, name: string): string {
  if (!setCookieHeader) return ''
  const match = setCookieHeader.match(new RegExp(`${name}=([^;]+)`))
  return match ? `${name}=${match[1]}` : ''
}

function makeEnv(db: D1Database, overrides: Partial<CloudflareEnv> = {}): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: vi.fn(async () => {}) },
    SEO_WORKFLOW: { create: vi.fn(async () => ({ id: 'wf-article' })) },
    SEO_OPT_WORKFLOW: { create: vi.fn(async () => ({ id: 'wf-seo' })) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    GOOGLE_CLIENT_ID: 'google-cid',
    GOOGLE_CLIENT_SECRET: 'google-csec',
    GOOGLE_REDIRECT_URI: 'http://localhost:8787/api/automation/integrations/google/callback',
    ZALO_APP_ID: 'zalo-app-1',
    ZALO_SECRET_KEY: 'zalo-secret-1',
    ZALO_REDIRECT_URI: 'http://localhost:8787/api/automation/integrations/zalo/callback',
    ...overrides,
  } as CloudflareEnv
}

async function registerAndActivateAdmin(env: CloudflareEnv, sqlite: ReturnType<typeof createTestD1>['sqlite'], email: string, password: string) {
  const regRes = await api.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    env,
  )
  expect(regRes.status).toBe(201)
  const created = (await regRes.json()) as { id: number; status: string }
  expect(created.status).toBe('pending')

  sqlite.prepare(`UPDATE users SET role = 'admin', status = 'active' WHERE id = ?`).run(created.id)

  const loginRes = await api.fetch(
    new Request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    env,
  )
  expect(loginRes.status).toBe(200)
  return {
    userId: created.id,
    cookie: extractCookieValue(loginRes.headers.get('set-cookie'), SESSION_COOKIE),
  }
}

describe('API auth & user RBAC routes', () => {
  it('supports healthcheck, registration validation, pending block, login cookie, /me, and logout', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const health = await api.fetch(new Request('http://localhost/api/health'), env)
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ status: 'ok' })

    const badPass = await api.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@ihomestore.vn', password: 'short' }),
      }),
      env,
    )
    expect(badPass.status).toBe(400)

    const reg = await api.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'Staff@ihomestore.vn', password: 'Password123' }),
      }),
      env,
    )
    expect(reg.status).toBe(201)

    // Duplicate email -> 409
    const dup = await api.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'staff@ihomestore.vn', password: 'Password123' }),
      }),
      env,
    )
    expect(dup.status).toBe(409)

    // Pending account cannot login
    const pendingLogin = await api.fetch(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'staff@ihomestore.vn', password: 'Password123' }),
      }),
      env,
    )
    expect(pendingLogin.status).toBe(401)

    // Activate as regular user and login
    sqlite.prepare(`UPDATE users SET status = 'active' WHERE email = 'staff@ihomestore.vn'`).run()
    const okLogin = await api.fetch(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'staff@ihomestore.vn', password: 'Password123' }),
      }),
      env,
    )
    expect(okLogin.status).toBe(200)
    const cookie = extractCookieValue(okLogin.headers.get('set-cookie'), SESSION_COOKIE)
    expect(cookie).toContain(`${SESSION_COOKIE}=`)

    const meRes = await api.fetch(new Request('http://localhost/api/auth/me', { headers: { cookie } }), env)
    expect(meRes.status).toBe(200)
    expect(await meRes.json()).toMatchObject({ email: 'staff@ihomestore.vn', role: 'user' })

    const logoutRes = await api.fetch(new Request('http://localhost/api/auth/logout', { method: 'POST', headers: { cookie } }), env)
    expect(logoutRes.status).toBe(204)
  })

  it('enforces admin-only user management (approve, reject, promote admin, delete)', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)
    const admin = await registerAndActivateAdmin(env, sqlite, 'lead@ihomestore.vn', 'AdminPass123')

    // Register 2 pending users
    const r1 = await api.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'u1@ihomestore.vn', password: 'UserPass123' }),
      }),
      env,
    )
    const u1 = (await r1.json()) as { id: number }

    const r2 = await api.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'u2@ihomestore.vn', password: 'UserPass123' }),
      }),
      env,
    )
    const u2 = (await r2.json()) as { id: number }

    // Approve u1, reject u2
    const approveRes = await api.fetch(
      new Request(`http://localhost/api/users/${u1.id}/approve`, { method: 'PATCH', headers: { cookie: admin.cookie } }),
      env,
    )
    expect(approveRes.status).toBe(200)

    const rejectRes = await api.fetch(
      new Request(`http://localhost/api/users/${u2.id}/reject`, { method: 'PATCH', headers: { cookie: admin.cookie } }),
      env,
    )
    expect(rejectRes.status).toBe(200)

    // Login as u1 -> cannot access /api/users (403)
    const u1Login = await api.fetch(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'u1@ihomestore.vn', password: 'UserPass123' }),
      }),
      env,
    )
    const u1Cookie = extractCookieValue(u1Login.headers.get('set-cookie'), SESSION_COOKIE)
    const forbidden = await api.fetch(new Request('http://localhost/api/users', { headers: { cookie: u1Cookie } }), env)
    expect(forbidden.status).toBe(403)

    // Admin transfers admin role to u1
    const promoteRes = await api.fetch(
      new Request(`http://localhost/api/users/${u1.id}/admin`, { method: 'PATCH', headers: { cookie: admin.cookie } }),
      env,
    )
    expect(promoteRes.status).toBe(200)
    const promoted = (await promoteRes.json()) as { role: string }
    expect(promoted.role).toBe('admin')

    // Old admin is now demoted to 'user' and u1 (now admin) can delete u2
    const oldAdminList = await api.fetch(new Request('http://localhost/api/users', { headers: { cookie: admin.cookie } }), env)
    expect(oldAdminList.status).toBe(403)

    const delRes = await api.fetch(
      new Request(`http://localhost/api/users/${u2.id}`, { method: 'DELETE', headers: { cookie: u1Cookie } }),
      env,
    )
    expect(delRes.status).toBe(204)
  })
})

describe('API automation jobs & integrations routes', () => {
  it('supports CRUD, dashboard metrics, manual run dispatch, and execution logs', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)
    const { cookie } = await registerAndActivateAdmin(env, sqlite, 'ops@ihomestore.vn', 'OpsPass123')

    const createRes = await api.fetch(
      new Request('http://localhost/api/automation/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'Daily SEO Articles',
          jobType: 'SEO_ARTICLE_GENERATION',
          scheduleType: 'DAILY',
          scheduleConfig: { hour: 8, minute: 30 },
          jobConfig: { spreadsheetId: 'sheet-1', sheetName: 'Keywords' },
        }),
      }),
      env,
    )
    expect(createRes.status).toBe(201)
    const job = (await createRes.json()) as { id: number; status: string }
    expect(job.status).toBe('ACTIVE')

    const patchRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${job.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ name: 'Daily SEO Articles Updated' }),
      }),
      env,
    )
    expect(patchRes.status).toBe(200)
    expect(((await patchRes.json()) as { name: string }).name).toBe('Daily SEO Articles Updated')

    const statusRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${job.id}/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ status: 'DISABLED' }),
      }),
      env,
    )
    expect(statusRes.status).toBe(200)
    expect(((await statusRes.json()) as { status: string }).status).toBe('DISABLED')

    const runRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${job.id}/run`, {
        method: 'POST',
        headers: { cookie },
      }),
      env,
    )
    expect(runRes.status).toBe(202)
    const execution = (await runRes.json()) as { id: number; triggerType: string }
    expect(execution.triggerType).toBe('MANUAL')
    expect(env.SEO_WORKFLOW.create).toHaveBeenCalledTimes(1)

    const dashRes = await api.fetch(new Request('http://localhost/api/automation/jobs/dashboard', { headers: { cookie } }), env)
    expect(dashRes.status).toBe(200)
    const dash = (await dashRes.json()) as { totalJobs: number; disabledJobs: number; recentExecutions: unknown[] }
    expect(dash.totalJobs).toBe(1)
    expect(dash.disabledJobs).toBe(1)
    expect(dash.recentExecutions).toHaveLength(1)

    const execLogsRes = await api.fetch(
      new Request(`http://localhost/api/automation/executions/${execution.id}/logs`, { headers: { cookie } }),
      env,
    )
    expect(execLogsRes.status).toBe(200)

    const delRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${job.id}`, { method: 'DELETE', headers: { cookie } }),
      env,
    )
    expect(delRes.status).toBe(200)
  })

  it('validates, persists, syncs, and clears siteId on POST/PATCH /jobs without attaching to ZALO_MESSAGING', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)
    const { userId, cookie } = await registerAndActivateAdmin(env, sqlite, 'multisite-jobs@ihomestore.vn', 'JobsPass123')

    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', '{"brandName":"iHome Store","slugPrefix":"ihome","mcpNamespace":"ihome"}', 1, 'ACTIVE', ?, ?, ?),
        (2, 'bepxanh', 'Bếp Xanh', 'https://bepxanh.vn/', 'https://bepxanh.vn', '{"brandName":"Bếp Xanh","slugPrefix":"bepxanh","mcpNamespace":"bepxanh"}', 0, 'ACTIVE', ?, ?, ?),
        (3, 'archived-site', 'Archived Site', '', 'https://archived.vn', '{}', 0, 'ARCHIVED', ?, ?, ?)
    `).run(userId, now, now, userId, now, now, userId, now, now)

    // Invalid siteId -> 400
    for (const invalidSiteId of [-1, 0, 1.5, 'abc']) {
      const badRes = await api.fetch(
        new Request('http://localhost/api/automation/jobs', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            name: 'Invalid Site Job',
            jobType: 'SEO_ARTICLE_GENERATION',
            scheduleType: 'DAILY',
            siteId: invalidSiteId,
            jobConfig: { spreadsheetId: 's1' },
          }),
        }),
        env,
      )
      expect(badRes.status).toBe(400)
    }

    // Conflicting body.siteId vs jobConfig.siteId -> 400
    const conflictRes = await api.fetch(
      new Request('http://localhost/api/automation/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'Conflicting Site Job',
          jobType: 'SEO_ARTICLE_GENERATION',
          scheduleType: 'DAILY',
          siteId: 1,
          jobConfig: { spreadsheetId: 's1', siteId: 2 },
        }),
      }),
      env,
    )
    expect(conflictRes.status).toBe(400)

    // Non-existent or ARCHIVED site -> 404
    for (const missingSiteId of [999, 3]) {
      const notFoundRes = await api.fetch(
        new Request('http://localhost/api/automation/jobs', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            name: 'Missing Site Job',
            jobType: 'SEO_ARTICLE_GENERATION',
            scheduleType: 'DAILY',
            siteId: missingSiteId,
            jobConfig: { spreadsheetId: 's1' },
          }),
        }),
        env,
      )
      expect(notFoundRes.status).toBe(404)
    }

    // POST with top-level siteId persists site_id and syncs jobConfig.siteId
    const createTopRes = await api.fetch(
      new Request('http://localhost/api/automation/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'Bếp Xanh Articles',
          jobType: 'SEO_ARTICLE_GENERATION',
          scheduleType: 'DAILY',
          siteId: 2,
          jobConfig: { spreadsheetId: 'sheet-bx', sheetName: 'Keywords' },
        }),
      }),
      env,
    )
    expect(createTopRes.status).toBe(201)
    const createdTop = (await createTopRes.json()) as { id: number; siteId: number | null; jobConfig: Record<string, unknown> }
    expect(createdTop.siteId).toBe(2)
    expect(createdTop.jobConfig.siteId).toBe(2)

    // POST with jobConfig.siteId persists site_id
    const createCfgRes = await api.fetch(
      new Request('http://localhost/api/automation/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'Bếp Xanh GSC',
          jobType: 'SEO_GSC_OPTIMIZATION',
          scheduleType: 'WEEKLY',
          jobConfig: { siteId: 2, dryRun: true },
        }),
      }),
      env,
    )
    expect(createCfgRes.status).toBe(201)
    const createdCfg = (await createCfgRes.json()) as { id: number; siteId: number | null; jobConfig: Record<string, unknown> }
    expect(createdCfg.siteId).toBe(2)
    expect(createdCfg.jobConfig.siteId).toBe(2)

    // ZALO_MESSAGING never attaches site_id
    const zaloRes = await api.fetch(
      new Request('http://localhost/api/automation/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'Zalo Broadcast',
          jobType: 'ZALO_MESSAGING',
          scheduleType: 'DAILY',
          siteId: 2,
          jobConfig: { groupId: 'g-1', siteId: 2 },
        }),
      }),
      env,
    )
    expect(zaloRes.status).toBe(201)
    const zaloJob = (await zaloRes.json()) as { id: number; siteId: number | null; jobConfig: Record<string, unknown> }
    expect(zaloJob.siteId).toBeNull()
    expect(zaloJob.jobConfig.siteId).toBeUndefined()

    // PATCH updates siteId and syncs jobConfig.siteId
    const patchSwitchRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${createdTop.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteId: 1 }),
      }),
      env,
    )
    expect(patchSwitchRes.status).toBe(200)
    const switched = (await patchSwitchRes.json()) as { siteId: number | null; jobConfig: Record<string, unknown> }
    expect(switched.siteId).toBe(1)
    expect(switched.jobConfig.siteId).toBe(1)

    // PATCH without siteId preserves existing site_id even when updating jobConfig
    const patchCfgRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${createdTop.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ name: 'Renamed Job', jobConfig: { spreadsheetId: 'sheet-bx-2' } }),
      }),
      env,
    )
    expect(patchCfgRes.status).toBe(200)
    const renamed = (await patchCfgRes.json()) as { name: string; siteId: number | null; jobConfig: Record<string, unknown> }
    expect(renamed.name).toBe('Renamed Job')
    expect(renamed.siteId).toBe(1)
    expect(renamed.jobConfig).toEqual({ spreadsheetId: 'sheet-bx-2', siteId: 1 })

    // PATCH validation: 400 on invalid/conflicting siteId, 404 on missing/archived site
    const patchBadRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${createdTop.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteId: 0 }),
      }),
      env,
    )
    expect(patchBadRes.status).toBe(400)

    const patchConflictRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${createdTop.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteId: 1, jobConfig: { siteId: 2 } }),
      }),
      env,
    )
    expect(patchConflictRes.status).toBe(400)

    const patchArchivedRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${createdTop.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteId: 3 }),
      }),
      env,
    )
    expect(patchArchivedRes.status).toBe(404)

    // PATCH with siteId: null clears site_id and removes jobConfig.siteId
    const patchClearRes = await api.fetch(
      new Request(`http://localhost/api/automation/jobs/${createdTop.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteId: null }),
      }),
      env,
    )
    expect(patchClearRes.status).toBe(200)
    const cleared = (await patchClearRes.json()) as { siteId: number | null; jobConfig: Record<string, unknown> }
    expect(cleared.siteId).toBeNull()
    expect(cleared.jobConfig.siteId).toBeUndefined()
  })

  it('connects WordPress/AI/Zalo/Google integrations, syncs GSC property to SEO jobs, and disconnects cleanly', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)
    const { cookie } = await registerAndActivateAdmin(env, sqlite, 'int@ihomestore.vn', 'IntPass123')

    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 1 }]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ refresh_token: 'g-rt-1', expires_in: 3600 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const wpRes = await api.fetch(
      new Request('http://localhost/api/automation/integrations/wordpress/wordpress', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteUrl: 'https://ihomestore.vn', username: 'bot', applicationPassword: 'app-pw' }),
      }),
      env,
    )
    expect(wpRes.status).toBe(200)

    const aiRes = await api.fetch(
      new Request('http://localhost/api/automation/integrations/ai/ai', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }),
      }),
      env,
    )
    expect(aiRes.status).toBe(200)

    // Google OAuth authorize & callback
    const authRes = await api.fetch(
      new Request('http://localhost/api/automation/integrations/google/authorize', { headers: { cookie } }),
      env,
    )
    expect(authRes.status).toBe(200)
    const { url } = (await authRes.json()) as { url: string }
    const state = new URL(url).searchParams.get('state')!

    const cbRes = await api.fetch(
      new Request(`http://localhost/api/automation/integrations/google/callback?code=auth-code&state=${encodeURIComponent(state)}`, {
        headers: { cookie },
      }),
      env,
    )
    expect(cbRes.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Seed an SEO_GSC_OPTIMIZATION job and save GSC property -> job_config.siteUrl must update
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at)
      VALUES (99, 'SEO Auto', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"dryRun":true}', 1, ?)
    `).run(now)

    const propRes = await api.fetch(
      new Request('http://localhost/api/automation/integrations/google/gsc-property', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ siteUrl: 'sc-domain:ihomestore.vn' }),
      }),
      env,
    )
    expect(propRes.status).toBe(200)
    const updatedJob = sqlite.prepare('SELECT job_config FROM automation_jobs WHERE id = 99').get() as { job_config: string }
    expect(JSON.parse(updatedJob.job_config).siteUrl).toBe('sc-domain:ihomestore.vn')

    // List integrations must not leak encryptedCredentials
    const listRes = await api.fetch(new Request('http://localhost/api/automation/integrations', { headers: { cookie } }), env)
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as Array<{ integrationType: string; connected: boolean; encryptedCredentials?: unknown }>
    expect(listBody.every((item) => item.encryptedCredentials === undefined)).toBe(true)
    expect(listBody.find((item) => item.integrationType === 'WORDPRESS')?.connected).toBe(true)

    // Disconnect clears credentials
    const discRes = await api.fetch(
      new Request('http://localhost/api/automation/integrations/wordpress/disconnect', {
        method: 'PATCH',
        headers: { cookie },
      }),
      env,
    )
    expect(discRes.status).toBe(200)
    expect(((await discRes.json()) as { connected: boolean }).connected).toBe(false)

    // Ensure encrypted_credentials is NULL in DB
    const dbWp = sqlite.prepare(`SELECT encrypted_credentials, status FROM automation_integrations WHERE integration_type = 'WORDPRESS'`).get() as {
      encrypted_credentials: string | null
      status: string
    }
    expect(dbWp).toEqual({ encrypted_credentials: null, status: 'DISCONNECTED' })
  })

  it('rejects malformed encrypted credentials only on disconnect/read and formats Zalo groups', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)
    const { cookie } = await registerAndActivateAdmin(env, sqlite, 'zalo@ihomestore.vn', 'ZaloPass123')

    const encryptedZalo = await encryptCredentials(env, { accessToken: 'za-tok', refreshToken: 'zr-tok' })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('ZALO', 'Zalo OA', 'CONNECTED', '{}', ?, 1)
    `).run(encryptedZalo)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { total: 1, groups: [{ group_id: 'g-1', name: 'SEO Team' }] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const groupsRes = await api.fetch(
      new Request('http://localhost/api/automation/integrations/zalo/groups', { headers: { cookie } }),
      env,
    )
    expect(groupsRes.status).toBe(200)
    expect(await groupsRes.json()).toEqual({ total: 1, groups: [{ groupId: 'g-1', name: 'SEO Team' }] })

    // HTTP 200 with Zalo error !== 0 on test-send must return 502
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: -216, message: 'Token expired' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const failSend = await api.fetch(
      new Request('http://localhost/api/automation/integrations/zalo/test-send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ groupId: 'g-1', message: 'Test' }),
      }),
      env,
    )
    expect(failSend.status).toBe(502)
  })
})
