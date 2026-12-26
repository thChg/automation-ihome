import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../lib/auth'
import { json, nowIso, serializeRow } from '../lib/db'
import { encodeBase64Url, parseDbJson, readJson, requiredString } from '../lib/http'
import { googleAccessToken, integrationCredentials, saveIntegration, saveRotatedCredentials } from './service'
import { listGscSites } from '../seo/gsc'
import {
  ensureDefaultSeoSite,
  resolveSeoSite,
  saveSiteWordPressCredentials,
  syncSiteGscJobs,
  updateSeoSite,
  type SeoSiteRecord,
} from '../seo/sites'
import { verifyWordPressConnection } from '../seo/wp-adapter'
import type { CloudflareEnv, JsonRecord } from '../lib/types'
import { sendZaloGroupTextMessage } from './zalo'

export const integrationRoutes = new Hono<AppEnv>()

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

integrationRoutes.get('/', async (context) => {
  const result = await context.env.DB.prepare('SELECT * FROM automation_integrations ORDER BY id').all<Record<string, unknown>>()
  return context.json(result.results.map(integrationPublic))
})

async function resolveOptionalExplicitSite(
  db: D1Database,
  rawSiteId: unknown,
): Promise<SeoSiteRecord | null> {
  if (rawSiteId === undefined || rawSiteId === null || (typeof rawSiteId === 'string' && rawSiteId.trim() === '')) {
    return null
  }
  if (typeof rawSiteId !== 'number' && typeof rawSiteId !== 'string') {
    throw new HTTPException(400, { message: 'siteId không hợp lệ' })
  }
  const site = await resolveSeoSite(db, rawSiteId)
  if (site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }
  return site
}

integrationRoutes.post('/:type/wordpress', async (context) => {
  const type = context.req.param('type')
  if (type !== 'wordpress') throw new HTTPException(400, { message: 'Unsupported integration type' })
  const body = await readJson(context)
  const siteUrl = requiredString(body.siteUrl, 'siteUrl')
  const username = requiredString(body.username, 'username')
  const applicationPassword = requiredString(body.applicationPassword, 'applicationPassword')

  const rawSiteId = context.req.query('siteId') || body.siteId
  const explicitSite = await resolveOptionalExplicitSite(context.env.DB, rawSiteId)

  await verifyWordPressConnection({ siteUrl, username, applicationPassword })

  const userId = context.get('user').id
  if (!explicitSite || explicitSite.isDefault) {
    const saved = await saveIntegration(
      context.env,
      userId,
      'WORDPRESS',
      typeof body.name === 'string' ? body.name : 'WordPress',
      { siteUrl, username },
      { siteUrl, username, applicationPassword },
    )
    const targetSite = explicitSite ?? await ensureDefaultSeoSite(context.env, userId)
    await saveSiteWordPressCredentials(context.env, targetSite.id, {
      siteUrl,
      username,
      applicationPassword,
    })
    return context.json(saved)
  }

  const updatedSite = await saveSiteWordPressCredentials(context.env, explicitSite.id, {
    siteUrl,
    username,
    applicationPassword,
  })
  return context.json({
    ...updatedSite,
    connected: updatedSite.wpStatus === 'CONNECTED',
  })
})

integrationRoutes.post('/:type/ai', async (context) => {
  if (context.req.param('type') !== 'ai') throw new HTTPException(400, { message: 'Unsupported integration type' })
  const body = await readJson(context)
  return context.json(await saveIntegration(
    context.env,
    context.get('user').id,
    'AI',
    typeof body.name === 'string' ? body.name : 'AI Provider',
    { baseUrl: body.baseUrl, model: body.model },
    null,
  ))
})

function maskApiKeyHint(apiKey: string): string {
  const trimmed = apiKey.trim()
  if (trimmed.length <= 8) return '***'
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`
}

integrationRoutes.post('/serper', async (context) => {
  const body = await readJson(context)
  const apiKey = requiredString(body.apiKey, 'apiKey')
  const saved = await saveIntegration(
    context.env,
    context.get('user').id,
    'SERPER',
    typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Serper.dev Google Shopping',
    {
      provider: 'serper',
      configured: true,
      keyHint: maskApiKeyHint(apiKey),
    },
    { apiKey },
  )
  return context.json({
    ...saved,
    connected: true,
  })
})

integrationRoutes.post('/browser-rendering', async (context) => {
  const body = await readJson(context)
  const accountId = requiredString(body.accountId, 'accountId')
  const apiToken = requiredString(body.apiToken, 'apiToken')
  if (!/^[a-f0-9]{16,64}$/i.test(accountId.trim())) {
    throw new HTTPException(400, { message: 'Cloudflare Account ID không hợp lệ' })
  }
  const saved = await saveIntegration(
    context.env,
    context.get('user').id,
    'BROWSER_RENDERING',
    typeof body.name === 'string' && body.name.trim()
      ? body.name.trim()
      : 'Cloudflare Browser Rendering',
    {
      provider: 'cloudflare-browser-rendering',
      accountId: accountId.trim(),
      configured: true,
      tokenHint: maskApiKeyHint(apiToken),
    },
    { accountId: accountId.trim(), apiToken: apiToken.trim() },
  )
  return context.json({
    ...saved,
    connected: true,
  })
})

integrationRoutes.patch('/:type/disconnect', async (context) => {
  const type = context.req.param('type').toUpperCase().replace(/-/g, '_')
  if (!['GOOGLE', 'AI', 'WORDPRESS', 'ZALO', 'SERPER', 'BROWSER_RENDERING'].includes(type)) throw new HTTPException(400, { message: 'Unsupported integration type' })
  const row = await context.env.DB.prepare(`
    UPDATE automation_integrations SET status = 'DISCONNECTED', encrypted_credentials = ?, updated_at = ?
    WHERE integration_type = ? RETURNING *
  `).bind(null, nowIso(), type).first<Record<string, unknown>>()
  if (!row) throw new HTTPException(404, { message: `${type} integration is not configured` })
  return context.json(integrationPublic(row))
})

integrationRoutes.get('/google/authorize', async (context) => {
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

integrationRoutes.get('/google/callback', async (context) => {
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

integrationRoutes.get('/google/gsc-sites', async (context) => {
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

integrationRoutes.post('/google/gsc-property', async (context) => {
  const body = await readJson(context)
  const siteUrl = requiredString(body.siteUrl, 'siteUrl')
  const rawSiteId = context.req.query('siteId') || body.siteId
  const explicitSite = await resolveOptionalExplicitSite(context.env.DB, rawSiteId)
  const isDefaultTarget = !explicitSite || explicitSite.isDefault

  const row = await getIntegrationRow(context.env, 'GOOGLE')
  if (isDefaultTarget && !row) {
    throw new HTTPException(404, { message: 'Google integration is not configured' })
  }

  const userId = context.get('user').id
  const targetSite = explicitSite ?? await ensureDefaultSeoSite(context.env, userId)
  const updatedSite = await updateSeoSite(context.env, targetSite.id, { gscSiteUrl: siteUrl })
  await syncSiteGscJobs(context.env.DB, updatedSite.id, siteUrl, updatedSite.isDefault)

  if (!explicitSite || updatedSite.isDefault) {
    const currentConfig = row && typeof row.config === 'string' ? parseDbJson<JsonRecord>(row.config) : {}
    const updated = await context.env.DB.prepare(`
      UPDATE automation_integrations SET config = ?, updated_at = ?
      WHERE integration_type = 'GOOGLE' RETURNING *
    `).bind(json({ ...currentConfig, gscSiteUrl: siteUrl }), nowIso()).first<Record<string, unknown>>()
    if (!updated) throw new HTTPException(404, { message: 'Google integration is not configured' })
    return context.json(integrationPublic(updated))
  }

  return context.json(row ? { ...integrationPublic(row), siteId: updatedSite.id, gscSiteUrl: siteUrl } : {
    siteId: updatedSite.id,
    gscSiteUrl: siteUrl,
  })
})

integrationRoutes.post('/google/sheets', async (context) => {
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

integrationRoutes.post('/google/preview', async (context) => {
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

integrationRoutes.get('/zalo/authorize', async (context) => {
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

integrationRoutes.get('/zalo/callback', async (context) => {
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

integrationRoutes.post('/zalo', async (context) => {
  const body = await readJson(context)
  return context.json(await saveIntegration(
    context.env,
    context.get('user').id,
    'ZALO',
    typeof body.name === 'string' ? body.name : 'Zalo Official Account',
    { oaId: body.oaId || null },
    null,
  ))
})

integrationRoutes.get('/zalo/groups', async (context) => {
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

integrationRoutes.post('/zalo/test', async (context) => {
  const body = await readJson(context)
  if (!body.accessToken) throw new HTTPException(400, { message: 'Zalo access token is required' })
  return context.json({ ok: true, note: 'Zalo OA credentials configured; endpoint-specific send/test should use an explicit GMF group_id' })
})

integrationRoutes.post('/zalo/refresh', async (context) => {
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

integrationRoutes.post('/zalo/test-send', async (context) => {
  const body = await readJson(context)
  const groupId = requiredString(body.groupId, 'groupId')
  const message = requiredString(body.message, 'message')
  const credentials = await integrationCredentials<{ accessToken: string }>(context.env, 'ZALO')
  if (!credentials?.accessToken) throw new HTTPException(400, { message: 'Zalo integration is not connected' })
  const result = await sendZaloGroupTextMessage(credentials.accessToken, groupId, message)
  if (!result.ok) throw new HTTPException(502, { message: result.errorMessage || 'Zalo message send failed' })
  return context.json({
    accepted: true,
    messageId: result.messageId || undefined,
    deliveryStatus: 'API_ACCEPTED_NOT_DELIVERY_CONFIRMED',
  })
})
