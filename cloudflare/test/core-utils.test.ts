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
} from '../src/auth'
import { json, parseId, serializeRow, serializeRows } from '../src/db'
import {
  decryptCredentials,
  encryptCredentials,
  googleAccessToken,
  integrationConfig,
  integrationCredentials,
  saveIntegration,
  saveRotatedCredentials,
} from '../src/integrations'
import { calculateNextExecution } from '../src/schedule'
import type { CloudflareEnv } from '../src/types'
import { createTestD1 } from './helpers/d1-sqlite'
import { Hono } from 'hono'
import type { AppEnv } from '../src/auth'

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
