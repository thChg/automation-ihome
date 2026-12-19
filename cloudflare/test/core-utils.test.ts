import { describe, expect, it, vi } from 'vitest'
import {
  clearSessionCookie,
  createSessionToken,
  getSessionUser,
  hashPassword,
  requireAdmin,
  requireUser,
  SESSION_COOKIE,
  setSessionCookie,
  verifyPassword,
} from '../src/lib/auth'
import { json, parseId, serializeRow, serializeRows } from '../src/lib/db'
import {
  decryptCredentials,
  encryptCredentials,
  googleAccessToken,
  integrationConfig,
  integrationCredentials,
  saveIntegration,
  saveRotatedCredentials,
} from '../src/integrations/service'
import { calculateNextExecution } from '../src/lib/schedule'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'
import { Hono } from 'hono'
import type { AppEnv } from '../src/lib/auth'
import {
  acquireRunLock,
  expireStaleSeoRuns,
  findActiveSeoRun,
  STALE_RUN_TIMEOUT_MS,
} from '../src/seo/run-lock'

describe('db helpers', () => {
  it('converts snake_case keys to camelCase and parses JSON columns', () => {
    const row = serializeRow<{
      id: number
      jobConfig: { batchSize: number }
      guardrailIssues: string[]
      nextExecutionAt: string
    }>({
      id: 5,
      job_config: '{"batchSize":10}',
      guardrail_issues: '["too long"]',
      next_execution_at: '2026-12-08T00:00:00.000Z',
    })

    expect(row).toEqual({
      id: 5,
      jobConfig: { batchSize: 10 },
      guardrailIssues: ['too long'],
      nextExecutionAt: '2026-12-08T00:00:00.000Z',
    })

    const rows = serializeRows([{ id: 1, config: '{"ok":true}' }])
    expect(rows).toEqual([{ id: 1, config: { ok: true } }])
  })

  it('validates positive integer IDs and serializes JSON defaults', () => {
    expect(parseId('1')).toBe(1)
    expect(parseId('42')).toBe(42)
    expect(parseId('0')).toBeNull()
    expect(parseId('-3')).toBeNull()
    expect(parseId('abc')).toBeNull()
    expect(parseId('12abc')).toBeNull()
    expect(parseId(undefined)).toBeNull()

    expect(json(undefined)).toBe('{}')
    expect(json({ a: 1 })).toBe('{"a":1}')
  })
})

describe('auth helpers & middlewares', () => {
  it('hashes and verifies passwords with bcryptjs', async () => {
    const digest = await hashPassword('SecretPass123!')
    expect(digest).not.toBe('SecretPass123!')
    expect(await verifyPassword('SecretPass123!', digest)).toBe(true)
    expect(await verifyPassword('WrongPass', digest)).toBe(false)
  })

  it('creates JWT session cookie and resolves active user only', async () => {
    const { db, sqlite } = createTestD1()
    const env = { DB: db, JWT_SECRET: 'super-secret-jwt-key-123456' } as unknown as CloudflareEnv

    const token = await createSessionToken(
      { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
      env.JWT_SECRET,
    )

    const validReq = new Request('http://localhost/api/auth/me', {
      headers: { cookie: `other=1; ${SESSION_COOKIE}=${token}` },
    })
    const activeUser = await getSessionUser(validReq, env)
    expect(activeUser).toEqual({ id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' })

    // Pending or rejected users must not authenticate
    sqlite.prepare(`UPDATE users SET status = 'pending' WHERE id = 1`).run()
    expect(await getSessionUser(validReq, env)).toBeNull()

    // Invalid token or missing cookie
    expect(await getSessionUser(new Request('http://localhost/api/auth/me'), env)).toBeNull()
    expect(
      await getSessionUser(
        new Request('http://localhost/api/auth/me', { headers: { cookie: `${SESSION_COOKIE}=invalid.jwt.token` } }),
        env,
      ),
    ).toBeNull()
  })

  it('enforces requireUser and requireAdmin and sets/clears HTTP-only cookie', async () => {
    const { db, sqlite } = createTestD1()
    sqlite.prepare(`
      INSERT INTO users (id, email, password_hash, role, status)
      VALUES (2, 'editor@ihomestore.vn', 'hash', 'user', 'active')
    `).run()

    const env = { DB: db, JWT_SECRET: 'super-secret-jwt-key-123456' } as unknown as CloudflareEnv
    const userToken = await createSessionToken(
      { id: 2, email: 'editor@ihomestore.vn', role: 'user', status: 'active' },
      env.JWT_SECRET,
    )
    const adminToken = await createSessionToken(
      { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
      env.JWT_SECRET,
    )

    const app = new Hono<AppEnv>()
    app.use('/protected/*', requireUser)
    app.get('/protected/user', (c) => c.json({ email: c.get('user').email }))
    app.get('/protected/admin', requireAdmin, (c) => c.json({ ok: true }))
    app.post('/cookie-set', (c) => {
      setSessionCookie(c, 'tok123')
      return c.text('ok')
    })
    app.post('/cookie-clear', (c) => {
      clearSessionCookie(c)
      return c.text('ok')
    })

    const unauth = await app.fetch(new Request('http://localhost/protected/user'), env)
    expect(unauth.status).toBe(401)

    const okUser = await app.fetch(
      new Request('http://localhost/protected/user', { headers: { cookie: `${SESSION_COOKIE}=${userToken}` } }),
      env,
    )
    expect(okUser.status).toBe(200)

    const forbidden = await app.fetch(
      new Request('http://localhost/protected/admin', { headers: { cookie: `${SESSION_COOKIE}=${userToken}` } }),
      env,
    )
    expect(forbidden.status).toBe(403)

    const okAdmin = await app.fetch(
      new Request('http://localhost/protected/admin', { headers: { cookie: `${SESSION_COOKIE}=${adminToken}` } }),
      env,
    )
    expect(okAdmin.status).toBe(200)

    const setRes = await app.fetch(new Request('https://ihome.example/cookie-set', { method: 'POST' }), env)
    const setCookieHeader = setRes.headers.get('set-cookie') || ''
    expect(setCookieHeader).toContain(`${SESSION_COOKIE}=tok123`)
    expect(setCookieHeader).toContain('HttpOnly')
    expect(setCookieHeader).toContain('Secure')

    const clearRes = await app.fetch(new Request('http://localhost/cookie-clear', { method: 'POST' }), env)
    expect(clearRes.headers.get('set-cookie') || '').toContain(`${SESSION_COOKIE}=;`)
  })
})

describe('integrations encryption & storage', () => {
  it('encrypts and decrypts credentials with AES-GCM and rejects wrong keys or tampering', async () => {
    const env = { INTEGRATION_ENCRYPTION_KEY: 'encryption-key-secret-value' } as CloudflareEnv
    const wrongEnv = { INTEGRATION_ENCRYPTION_KEY: 'different-key-value' } as CloudflareEnv

    const payload = { refreshToken: 'rt-123', nested: { site: 'ihomestore.vn' } }
    const cipher1 = await encryptCredentials(env, payload)
    const cipher2 = await encryptCredentials(env, payload)

    expect(cipher1).not.toBe(cipher2)
    expect(cipher1.split('.')).toHaveLength(3)
    expect(await decryptCredentials<typeof payload>(env, cipher1)).toEqual(payload)

    await expect(decryptCredentials(wrongEnv, cipher1)).rejects.toThrow()
    await expect(decryptCredentials(env, 'invalid')).rejects.toThrow('Invalid encrypted credential')
  })

  it('saves, reads, rotates credentials and respects DISCONNECTED status', async () => {
    const { db, sqlite } = createTestD1()
    const env = { DB: db, INTEGRATION_ENCRYPTION_KEY: 'enc-key-123' } as unknown as CloudflareEnv

    const saved = await saveIntegration(
      env,
      1,
      'WORDPRESS',
      'WordPress',
      { siteUrl: 'https://ihomestore.vn' },
      { username: 'bot', applicationPassword: 'secret' },
    )
    expect(saved.status).toBe('CONNECTED')
    expect(saved.config).toEqual({ siteUrl: 'https://ihomestore.vn' })

    expect(await integrationConfig(env, 'WORDPRESS')).toEqual({ siteUrl: 'https://ihomestore.vn' })
    expect(await integrationCredentials<{ username: string }>(env, 'WORDPRESS')).toEqual({
      username: 'bot',
      applicationPassword: 'secret',
    })

    await saveRotatedCredentials(env, 'WORDPRESS', { username: 'bot2', applicationPassword: 'new' })
    expect(await integrationCredentials<{ username: string }>(env, 'WORDPRESS')).toEqual({
      username: 'bot2',
      applicationPassword: 'new',
    })

    sqlite.prepare(`UPDATE automation_integrations SET status = 'DISCONNECTED' WHERE integration_type = 'WORDPRESS'`).run()
    expect(await integrationCredentials(env, 'WORDPRESS')).toBeNull()

    await expect(saveRotatedCredentials(env, 'ZALO', { accessToken: 'x' })).rejects.toMatchObject({ status: 404 })
  })

  it('exchanges Google refresh token for access token and throws 503/502 on missing config or failure', async () => {
    await expect(
      googleAccessToken({} as CloudflareEnv, 'rt'),
    ).rejects.toMatchObject({ status: 503 })

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'ya29.fresh' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const token = await googleAccessToken(
      { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec' } as CloudflareEnv,
      'rt-abc',
    )
    expect(token).toBe('ya29.fresh')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error_description: 'Token has been expired or revoked' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(
      googleAccessToken({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec' } as CloudflareEnv, 'rt-bad'),
    ).rejects.toMatchObject({ status: 502 })

    fetchMock.mockRestore()
  })
})

describe('schedule calculator', () => {
  it('computes next execution for DAILY, WEEKLY, MONTHLY, and CRON in Asia/Ho_Chi_Minh', () => {
    // 2026-12-08T01:30:00Z is 08:30 in Asia/Ho_Chi_Minh (UTC+7)
    const from = new Date('2026-12-08T01:30:00.000Z')

    // DAILY at 09:00 Asia/Ho_Chi_Minh -> 2026-12-08T02:00:00.000Z
    expect(
      calculateNextExecution(
        { scheduleType: 'DAILY', timezone: 'Asia/Ho_Chi_Minh', scheduleConfig: { hour: 9, minute: 0 } },
        from,
      ),
    ).toBe('2026-12-08T02:00:00.000Z')

    // WEEKLY Monday (1) at 02:00 Asia/Ho_Chi_Minh -> next Monday is 2026-12-14 -> 2026-12-13T19:00:00.000Z
    expect(
      calculateNextExecution(
        { scheduleType: 'WEEKLY', timezone: 'Asia/Ho_Chi_Minh', scheduleConfig: { weekday: 1, hour: 2, minute: 0 } },
        from,
      ),
    ).toBe('2026-12-13T19:00:00.000Z')

    // MONTHLY on 15th at 10:15 Asia/Ho_Chi_Minh -> 2026-12-15T03:15:00.000Z
    expect(
      calculateNextExecution(
        { scheduleType: 'MONTHLY', timezone: 'Asia/Ho_Chi_Minh', scheduleConfig: { day: 15, hour: 10, minute: 15 } },
        from,
      ),
    ).toBe('2026-12-15T03:15:00.000Z')

    // CRON every 15 minutes
    expect(
      calculateNextExecution(
        { scheduleType: 'CRON', cronExpression: '*/15 * * * *', timezone: 'Asia/Ho_Chi_Minh' },
        from,
      ),
    ).toBe('2026-12-08T01:45:00.000Z')
  })

  it('rejects invalid schedule inputs with 400 HTTPException', () => {
    expect(() => calculateNextExecution({ scheduleType: 'CRON', cronExpression: '' })).toThrow()
    expect(() => calculateNextExecution({ scheduleType: 'CRON', cronExpression: 'bad cron' })).toThrow()
    expect(() => calculateNextExecution({ scheduleType: 'DAILY', scheduleConfig: { hour: 25, minute: 0 } })).toThrow()
    expect(() => calculateNextExecution({ scheduleType: 'WEEKLY', scheduleConfig: { weekday: 9 } })).toThrow()
    expect(() => calculateNextExecution({ scheduleType: 'MONTHLY', scheduleConfig: { day: 35 } })).toThrow()
    expect(() => calculateNextExecution({ scheduleType: 'HOURLY' })).toThrow()
  })
})

describe('seo run-lock multi-site isolation', () => {
  function seedMultiSiteRuns(sqlite: ReturnType<typeof createTestD1>['sqlite']) {
    const now = '2026-12-05T00:00:00.000Z'
    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-1', 'Site 1', 'sc-domain:site1.vn', 'https://site1.vn', 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-2', 'Site 2', 'sc-domain:site2.vn', 'https://site2.vn', 0, 'ACTIVE', 1, ?, ?)
    `).run(now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES
        (1, 1, 'SEO 1', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?),
        (2, 2, 'SEO 2', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?)
    `).run(now, now, now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (10, 'exec-s1-1', 1, 'RUNNING', 'MANUAL', '{}', ?, ?),
        (11, 'exec-s2-1', 2, 'RUNNING', 'MANUAL', '{}', ?, ?),
        (12, 'exec-s1-2', 1, 'PENDING', 'MANUAL', '{}', ?, ?)
    `).run(now, now, now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
      VALUES
        (10, 'RUNNING', ?, 'exec-s1-1', ?, ?),
        (11, 'RUNNING', ?, 'exec-s2-1', ?, ?),
        (12, 'RUNNING', ?, 'exec-s1-2', ?, ?)
    `).run(now, now, now, now, now, now, now, now, now)
  }

  it('allows site 2 to acquire lock while site 1 is RUNNING, while blocking a second run on site 1', async () => {
    const { db, sqlite } = createTestD1()
    seedMultiSiteRuns(sqlite)
    const now = new Date('2026-12-05T12:00:00Z')
    const recentStart = new Date(now.getTime() - 10 * 60_000).toISOString()

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES (1, 10, 1, 'sc-domain:site1.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(recentStart)

    expect(await findActiveSeoRun(db, { siteId: 1, now })).toEqual({ id: 1, started_at: recentStart })
    expect(await findActiveSeoRun(db, { siteId: 2, now })).toBeNull()
    expect(await findActiveSeoRun(db, now)).toEqual({ id: 1, started_at: recentStart })

    const site2Lock = await acquireRunLock(db, 2, { siteId: 2, now })
    expect(site2Lock).toEqual({ acquired: true, expiredRunIds: [] })

    const site1SecondLock = await acquireRunLock(db, 3, { siteId: 1, now })
    expect(site1SecondLock).toEqual({ acquired: false, expiredRunIds: [] })
  })

  it('expires stale runs only for the scoped siteId without touching active or stale runs on other sites', async () => {
    const { db, sqlite } = createTestD1()
    seedMultiSiteRuns(sqlite)
    const now = new Date('2026-12-05T12:00:00Z')
    const staleStart = new Date(now.getTime() - STALE_RUN_TIMEOUT_MS - 60 * 60_000).toISOString()
    const recentStart = new Date(now.getTime() - 10 * 60_000).toISOString()

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES
        (1, 10, 1, 'sc-domain:site1.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?),
        (2, 11, 2, 'sc-domain:site2.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(staleStart, recentStart)

    expect(await expireStaleSeoRuns(db, { siteId: 2, now })).toEqual([])
    const site1StillRunning = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 1').get() as { status: string }
    expect(site1StillRunning.status).toBe('RUNNING')

    const site2Blocked = await acquireRunLock(db, 3, { siteId: 2, now })
    expect(site2Blocked).toEqual({ acquired: false, expiredRunIds: [] })

    const site1Acquired = await acquireRunLock(db, 3, { siteId: 1, now })
    expect(site1Acquired).toEqual({ acquired: true, expiredRunIds: [1] })

    const run1After = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 1').get() as { status: string }
    const run2After = sqlite.prepare('SELECT status FROM seo_optimization_runs WHERE id = 2').get() as { status: string }
    expect(run1After.status).toBe('FAILED')
    expect(run2After.status).toBe('RUNNING')
  })
})
