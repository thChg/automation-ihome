import { HTTPException } from 'hono/http-exception'
import { integrationCredentials } from '../integrations/service'
import type { CloudflareEnv } from '../lib/types'
import { hasExistingFaqSection, hasFlatsomeShortcodes, normalizeSeoUrl } from './guardrails'
import { getSeoSiteById, getSiteWordPressCredentials, resolveSeoSite, type SeoSiteRecord } from './sites'
import type { SeoPostType, SeoWpSnapshot } from './types'

export class WordPressRateLimitError extends Error {
  readonly statusCode: number
  readonly retryable = true

  constructor(message: string, statusCode: number) {
    super(message)
    this.name = 'WordPressRateLimitError'
    this.statusCode = statusCode
  }
}

export interface WordPressSeoAdapter {
  resolveAndFetchByUrl(url: string): Promise<SeoWpSnapshot | null>
  resolvePostStatusById(wpPostId: number): Promise<{ status: string; link: string; title: string } | null>
  updateSeoMeta(postId: number, payload: { focusKeyword?: string; seoTitle?: string; description?: string }): Promise<void>
  updatePostContent(postId: number, payload: { content: string }): Promise<void>
  analyzePostSeo(postId: number): Promise<unknown>
  purgePostCache(postId: number): Promise<void>
}

interface WordPressCredentials {
  siteUrl: string
  username: string
  applicationPassword: string
}

function extractSlug(rawUrl: string): string | null {
  try {
    const parsed = new URL(normalizeSeoUrl(rawUrl))
    const segments = parsed.pathname.split('/').filter(Boolean)
    return segments.length ? decodeURIComponent(segments[segments.length - 1]) : null
  } catch {
    return null
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504
}

async function parseJsonOrRateLimit<T>(response: Response, label: string): Promise<T> {
  if (isRetryableStatus(response.status)) {
    throw new WordPressRateLimitError(`${label} throttled with HTTP ${response.status}`, response.status)
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const text = await response.text()
  if (contentType.includes('text/event-stream')) {
    const dataLines = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]')
    const last = dataLines[dataLines.length - 1]
    if (!last) {
      throw new WordPressRateLimitError(`${label} returned empty SSE body`, response.status)
    }
    try {
      return JSON.parse(last) as T
    } catch {
      throw new WordPressRateLimitError(`${label} returned non-JSON SSE body`, response.status)
    }
  }
  if (!contentType.includes('application/json')) {
    throw new WordPressRateLimitError(
      `${label} returned unexpected content-type "${contentType || 'unknown'}" (HTTP ${response.status})`,
      response.status,
    )
  }
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status}: ${text.slice(0, 200)}`)
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new WordPressRateLimitError(`${label} returned invalid JSON body`, response.status)
  }
}

function unwrapMcpResult(rpc: { error?: { message?: string }; result?: { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: unknown } }): Record<string, unknown> {
  if (rpc.error) {
    throw new Error(rpc.error.message || 'WordPress MCP JSON-RPC error')
  }
  const result = rpc.result
  if (!result) return {}

  const text = result.content?.map((c) => c.text || '').join('\n').trim() || ''
  if (result.isError) {
    const structuredMsg = result.structuredContent && typeof result.structuredContent === 'object'
      ? JSON.stringify(result.structuredContent)
      : ''
    throw new Error(text || structuredMsg || 'WordPress MCP ability returned error')
  }

  let parsedObj: Record<string, unknown>
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    parsedObj = result.structuredContent as Record<string, unknown>
  } else if (!text) {
    return {}
  } else {
    try {
      const parsed = JSON.parse(text) as unknown
      parsedObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : { value: parsed }
    } catch {
      return { rawText: text }
    }
  }

  if (parsedObj.success === false) {
    throw new Error(String(parsedObj.message || parsedObj.error || 'WordPress MCP ability returned success=false'))
  }
  if (parsedObj.success === true && parsedObj.data && typeof parsedObj.data === 'object' && !Array.isArray(parsedObj.data)) {
    return parsedObj.data as Record<string, unknown>
  }
  return parsedObj
}

export interface McpWordPressSeoAdapterOptions {
  mcpNamespace?: string
  clientName?: string
  enabledPostTypes?: SeoPostType[]
}

type WordPressRestEndpoint = 'posts' | 'product' | 'pages'

const POST_TYPE_TO_REST_ENDPOINT: Record<SeoPostType, WordPressRestEndpoint> = {
  post: 'posts',
  product: 'product',
  page: 'pages',
}

export class McpWordPressSeoAdapter implements WordPressSeoAdapter {
  private readonly origin: string
  private readonly authorization: string
  private readonly mcpNamespace: string
  private readonly clientName: string
  private readonly enabledPostTypes: SeoPostType[]
  private sessionId: string | null = null

  constructor(credentials: WordPressCredentials, options?: McpWordPressSeoAdapterOptions) {
    const parsed = new URL(credentials.siteUrl)
    this.origin = parsed.origin
    this.authorization = `Basic ${btoa(`${credentials.username}:${credentials.applicationPassword}`)}`
    const rawNamespace = typeof options?.mcpNamespace === 'string' ? options.mcpNamespace.trim().replace(/\/+$/, '') : ''
    this.mcpNamespace = rawNamespace || 'ihome'
    const rawClientName = typeof options?.clientName === 'string' ? options.clientName.trim() : ''
    this.clientName = rawClientName || 'ihome-automation'
    const validPostTypes = (options?.enabledPostTypes || []).filter(
      (item): item is SeoPostType => item === 'post' || item === 'product' || item === 'page',
    )
    this.enabledPostTypes = validPostTypes.length > 0 ? [...new Set(validPostTypes)] : ['post', 'product']
  }

  private ability(name: string): string {
    return `${this.mcpNamespace}/${name}`
  }

  private async ensureMcpSession(force = false): Promise<string | null> {
    if (this.sessionId && !force) return this.sessionId
    const response = await fetch(`${this.origin}/wp-json/mcp/mcp-adapter-default-server`, {
      method: 'POST',
      headers: {
        authorization: this.authorization,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `initialize-${Date.now()}`,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: {
            name: this.clientName,
            version: '1.0.0',
          },
        },
      }),
      signal: AbortSignal.timeout(25_000),
    })

    const sessionFromHeader = response.headers.get('mcp-session-id')
    await parseJsonOrRateLimit<Record<string, unknown>>(response, 'MCP initialize')
    if (sessionFromHeader) {
      this.sessionId = sessionFromHeader
    }
    return this.sessionId
  }

  private async callMcpAbility(
    abilityName: string,
    parameters: Record<string, unknown>,
    retriedSession = false,
  ): Promise<Record<string, unknown>> {
    const sessionId = await this.ensureMcpSession(retriedSession)
    const headers: Record<string, string> = {
      authorization: this.authorization,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    }
    if (sessionId) {
      headers['Mcp-Session-Id'] = sessionId
    }

    const response = await fetch(`${this.origin}/wp-json/mcp/mcp-adapter-default-server`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `${abilityName}-${Date.now()}`,
        method: 'tools/call',
        params: {
          name: 'mcp-adapter-execute-ability',
          arguments: {
            ability_name: abilityName,
            parameters,
          },
        },
      }),
      signal: AbortSignal.timeout(25_000),
    })

    const nextSessionId = response.headers.get('mcp-session-id')
    if (nextSessionId) {
      this.sessionId = nextSessionId
    }

    if (!retriedSession && (response.status === 400 || response.status === 404)) {
      const clonedText = await response.clone().text().catch(() => '')
      if (/mcp-session-id|session/i.test(clonedText)) {
        this.sessionId = null
        return this.callMcpAbility(abilityName, parameters, true)
      }
    }

    const rpc = await parseJsonOrRateLimit<{
      error?: { message?: string }
      result?: { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: unknown }
    }>(response, `MCP ${abilityName}`)
    return unwrapMcpResult(rpc)
  }

  private async lookupByRestSlug(
    endpoint: WordPressRestEndpoint,
    slug: string,
    targetNormalizedUrl: string,
  ): Promise<{ id: number; postType: SeoPostType; link: string } | null> {
    const response = await fetch(
      `${this.origin}/wp-json/wp/v2/${endpoint}?slug=${encodeURIComponent(slug)}&status=publish&_fields=id,link,type`,
      {
        headers: { authorization: this.authorization, accept: 'application/json' },
        signal: AbortSignal.timeout(25_000),
      },
    )
    if (response.status === 404) return null
    const items = await parseJsonOrRateLimit<Array<{ id?: number; link?: string; type?: string }>>(
      response,
      `WP REST ${endpoint} lookup`,
    )
    if (!Array.isArray(items)) return null
    for (const item of items) {
      if (!item.id || !item.link) continue
      try {
        if (normalizeSeoUrl(item.link) === targetNormalizedUrl) {
          const postType: SeoPostType =
            item.type === 'product' || endpoint === 'product'
              ? 'product'
              : item.type === 'page' || endpoint === 'pages'
                ? 'page'
                : 'post'
          return { id: item.id, postType, link: item.link }
        }
      } catch {
        // ignore invalid link
      }
    }
    return null
  }

  private async lookupViaMcpSearch(
    slug: string,
    targetNormalizedUrl: string,
  ): Promise<{ id: number; postType: SeoPostType; link: string } | null> {
    for (const postType of this.enabledPostTypes) {
      const result = await this.callMcpAbility(this.ability('search-posts'), {
        search: slug.replaceAll('-', ' '),
        post_type: postType,
        per_page: 10,
      })
      const rows = (result.posts || result.items || []) as Array<{ id?: number; ID?: number; link?: string; url?: string; post_type?: string }>
      for (const row of rows) {
        const id = Number(row.id ?? row.ID ?? 0)
        const link = String(row.link ?? row.url ?? '')
        if (!id || !link) continue
        try {
          if (normalizeSeoUrl(link) === targetNormalizedUrl) {
            const resolvedPostType: SeoPostType =
              row.post_type === 'product' || row.post_type === 'page' || row.post_type === 'post'
                ? row.post_type
                : postType
            return { id, postType: resolvedPostType, link }
          }
        } catch {
          // ignore
        }
      }
    }
    return null
  }

  async resolveAndFetchByUrl(url: string): Promise<SeoWpSnapshot | null> {
    const normalizedTarget = normalizeSeoUrl(url)
    const slug = extractSlug(normalizedTarget)
    if (!slug) return null

    let matched: { id: number; postType: SeoPostType; link: string } | null = null
    for (const postType of this.enabledPostTypes) {
      matched = await this.lookupByRestSlug(POST_TYPE_TO_REST_ENDPOINT[postType], slug, normalizedTarget)
      if (matched) break
    }
    if (!matched) {
      matched = await this.lookupViaMcpSearch(slug, normalizedTarget)
    }
    if (!matched) return null

    const raw = await this.callMcpAbility(this.ability('get-post-content'), { post_id: matched.id })
    const seo = (raw.seo || raw.rank_math || {}) as Record<string, unknown>
    const content = String(raw.content ?? raw.post_content ?? '')
    const title = String(raw.title ?? raw.post_title ?? '')
    const excerpt = String(raw.excerpt ?? raw.post_excerpt ?? '')
    const focusKeyword = String(seo.focus_keyword ?? raw.rank_math_focus_keyword ?? '').trim() || null
    const seoTitle = String(seo.seo_title ?? seo.title ?? raw.rank_math_title ?? '').trim() || null
    const description = String(seo.description ?? seo.seo_description ?? raw.rank_math_description ?? '').trim() || null

    return {
      wpPostId: matched.id,
      postType: matched.postType,
      slug: String(raw.slug ?? slug),
      link: matched.link,
      status: String(raw.status ?? 'publish'),
      title,
      content,
      excerpt,
      rankMath: {
        focusKeyword,
        seoTitle,
        description,
      },
      hasFlatsomeShortcodes: hasFlatsomeShortcodes(content),
      hasExistingFaq: hasExistingFaqSection(content),
    }
  }

  async resolvePostStatusById(wpPostId: number): Promise<{ status: string; link: string; title: string } | null> {
    const response = await fetch(`${this.origin}/wp-json/wp/v2/posts/${wpPostId}?_fields=status,link,title`, {
      headers: { authorization: this.authorization, accept: 'application/json' },
      signal: AbortSignal.timeout(25_000),
    })
    if (response.status === 404) return null
    const data = await parseJsonOrRateLimit<{ status?: string; link?: string; title?: { rendered?: string } | string }>(
      response,
      `WP REST post ${wpPostId}`,
    )
    if (!data.status || !data.link) return null
    const title = typeof data.title === 'string' ? data.title : String(data.title?.rendered || '')
    return { status: data.status, link: data.link, title }
  }

  async updateSeoMeta(
    postId: number,
    payload: { focusKeyword?: string; seoTitle?: string; description?: string },
  ): Promise<void> {
    const parameters: Record<string, unknown> = { post_id: postId }
    if (payload.focusKeyword !== undefined) parameters.focus_keyword = payload.focusKeyword
    if (payload.seoTitle !== undefined) parameters.seo_title = payload.seoTitle
    if (payload.description !== undefined) parameters.description = payload.description
    await this.callMcpAbility(this.ability('update-post-seo'), parameters)
  }

  async updatePostContent(postId: number, payload: { content: string }): Promise<void> {
    await this.callMcpAbility(this.ability('update-post-content'), {
      post_id: postId,
      content: payload.content,
    })
  }

  async analyzePostSeo(postId: number): Promise<unknown> {
    return this.callMcpAbility('rank-math/analyze-post-content', { post_id: postId })
  }

  async purgePostCache(postId: number): Promise<void> {
    await this.callMcpAbility(this.ability('purge-cache'), { scope: 'post', post_id: postId })
  }
}

export async function createWordPressSeoAdapterForSite(
  env: CloudflareEnv,
  siteId: number,
): Promise<WordPressSeoAdapter> {
  const [site, credentials] = await Promise.all([
    getSeoSiteById(env.DB, siteId),
    getSiteWordPressCredentials(env, siteId),
  ])
  if (!site || !credentials) {
    throw new Error('WordPress integration is not connected')
  }
  return new McpWordPressSeoAdapter(credentials, {
    mcpNamespace: site.brandProfile.mcpNamespace,
    enabledPostTypes: site.brandProfile.enabledPostTypes,
  })
}

export async function createWordPressSeoAdapter(env: CloudflareEnv): Promise<WordPressSeoAdapter> {
  let defaultSite: SeoSiteRecord | null = null
  try {
    defaultSite = await resolveSeoSite(env.DB)
  } catch {
    defaultSite = null
  }
  if (defaultSite && Number.isSafeInteger(defaultSite.id) && defaultSite.id > 0) {
    const siteCredentials = await getSiteWordPressCredentials(env, defaultSite.id)
    if (siteCredentials) {
      return new McpWordPressSeoAdapter(siteCredentials, {
        mcpNamespace: defaultSite.brandProfile.mcpNamespace,
        enabledPostTypes: defaultSite.brandProfile.enabledPostTypes,
      })
    }
  }

  const credentials = await integrationCredentials<WordPressCredentials>(env, 'WORDPRESS')
  if (!credentials?.siteUrl || !credentials.username || !credentials.applicationPassword) {
    throw new Error('WordPress integration is not connected')
  }
  return new McpWordPressSeoAdapter(credentials)
}

export async function verifyWordPressConnection(credentials: WordPressCredentials): Promise<void> {
  let base: URL
  try {
    base = new URL(credentials.siteUrl)
  } catch {
    throw new HTTPException(400, { message: 'Invalid WordPress site URL' })
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new HTTPException(400, { message: 'Invalid WordPress site URL' })
  }
  const auth = btoa(`${credentials.username}:${credentials.applicationPassword}`)
  let response: Response
  try {
    response = await fetch(`${base.origin}/wp-json/wp/v2/posts?per_page=1`, {
      headers: { authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new HTTPException(400, { message: 'WordPress connection test failed' })
  }
  if (!response.ok) {
    throw new HTTPException(400, { message: 'WordPress connection test failed' })
  }
}
