import { integrationCredentials } from '../integrations/service'
import { assertSafeExternalUrl } from '../lib/safe-fetch'
import type { CloudflareEnv } from '../lib/types'

export interface BrowserRenderingCredentials {
  accountId: string
  apiToken: string
}

export type BrowserRenderingResult =
  | { ok: true; content: string; mode: 'markdown' | 'content' }
  | { ok: false; reason: string; status?: number }

const DEFAULT_BROWSER_TIMEOUT_MS = 18_000

export async function resolveBrowserRenderingCredentials(
  env: CloudflareEnv,
): Promise<BrowserRenderingCredentials | null> {
  const stored = await integrationCredentials<{ accountId?: string; apiToken?: string }>(
    env,
    'BROWSER_RENDERING',
  )
  const dbAccountId = typeof stored?.accountId === 'string' ? stored.accountId.trim() : ''
  const dbToken = typeof stored?.apiToken === 'string' ? stored.apiToken.trim() : ''
  if (dbAccountId && dbToken) {
    return { accountId: dbAccountId, apiToken: dbToken }
  }

  const envAccountId = typeof env.CF_ACCOUNT_ID === 'string' ? env.CF_ACCOUNT_ID.trim() : ''
  const envToken =
    typeof env.CF_BROWSER_RENDERING_TOKEN === 'string'
      ? env.CF_BROWSER_RENDERING_TOKEN.trim()
      : ''
  if (envAccountId && envToken) {
    return { accountId: envAccountId, apiToken: envToken }
  }

  return null
}

export async function renderPageWithCloudflareBrowser(
  env: CloudflareEnv,
  rawUrl: string,
  options?: { mode?: 'markdown' | 'content'; timeoutMs?: number },
): Promise<BrowserRenderingResult> {
  let parsedUrl: URL
  try {
    parsedUrl = assertSafeExternalUrl(rawUrl)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'URL không hợp lệ'
    return { ok: false, reason: message }
  }

  const creds = await resolveBrowserRenderingCredentials(env)
  if (!creds) {
    return { ok: false, reason: 'Chưa cấu hình Cloudflare Browser Rendering' }
  }

  const mode: 'markdown' | 'content' = options?.mode === 'content' ? 'content' : 'markdown'
  const timeoutMs = Math.max(5_000, Math.min(30_000, options?.timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS))
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(creds.accountId)}/browser-rendering/${mode}`

  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${creds.apiToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        url: parsedUrl.toString(),
        gotoOptions: {
          waitUntil: 'networkidle2',
          timeout: timeoutMs,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs + 5_000),
    })
  } catch {
    return {
      ok: false,
      reason: `Hết thời gian chờ hoặc không thể kết nối Browser Rendering cho ${parsedUrl.hostname}`,
    }
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      reason: `Browser Rendering trả về lỗi HTTP ${response.status}`,
    }
  }

  let payload: { success?: boolean; result?: unknown; errors?: Array<{ message?: string }> } | null
  try {
    payload = (await response.json()) as {
      success?: boolean
      result?: unknown
      errors?: Array<{ message?: string }>
    } | null
  } catch {
    return {
      ok: false,
      status: response.status,
      reason: 'Phản hồi từ Browser Rendering không phải JSON hợp lệ',
    }
  }

  if (!payload?.success || typeof payload.result !== 'string' || !payload.result.trim()) {
    const errMsg = payload?.errors?.[0]?.message
    return {
      ok: false,
      status: response.status,
      reason: errMsg
        ? `Browser Rendering thất bại: ${errMsg}`
        : 'Browser Rendering trả về nội dung rỗng',
    }
  }

  return {
    ok: true,
    mode,
    content: payload.result,
  }
}
