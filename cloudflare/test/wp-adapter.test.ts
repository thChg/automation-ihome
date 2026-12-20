import { afterEach, describe, expect, it, vi } from 'vitest'
import { encryptCredentials } from '../src/integrations/service'
import { createSeoSite, saveSiteWordPressCredentials } from '../src/seo/sites'
import {
  createWordPressSeoAdapter,
  createWordPressSeoAdapterForSite,
  McpWordPressSeoAdapter,
  WordPressRateLimitError,
} from '../src/seo/wp-adapter'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function mcpInitResponse(sessionId = 'sess-123'): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'init',
      result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'wp-mcp', version: '1.0' } },
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'Mcp-Session-Id': sessionId,
      },
    },
  )
}

function mcpJsonResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: '1',
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

function createAdapter() {
  return new McpWordPressSeoAdapter({
    siteUrl: 'https://ihomestore.vn',
    username: 'bot',
    applicationPassword: 'secret',
  })
}

describe('McpWordPressSeoAdapter', () => {
  it('performs MCP initialize handshake, caches Mcp-Session-Id, and recovers on expired session 400', async () => {
    const adapter = createAdapter()
    const seenHeaders: Array<{ method: string; sessionId: string | null }> = []
    let toolCalls = 0

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as { method?: string }
      const headers = new Headers(init?.headers)
      const sessionId = headers.get('Mcp-Session-Id')
      seenHeaders.push({ method: String(body.method), sessionId })

      if (body.method === 'initialize') {
        return mcpInitResponse(toolCalls === 0 ? 'sess-initial' : 'sess-refreshed')
      }

      toolCalls += 1
      if (toolCalls === 2) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: '2',
            error: { code: -32600, message: 'Invalid Request: Missing Mcp-Session-Id header' },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        )
      }
      return mcpJsonResponse({ ok: true })
    })

    await adapter.purgePostCache(10)
    await adapter.purgePostCache(11)

    expect(seenHeaders).toEqual([
      { method: 'initialize', sessionId: null },
      { method: 'tools/call', sessionId: 'sess-initial' },
      { method: 'tools/call', sessionId: 'sess-initial' },
      { method: 'initialize', sessionId: null },
      { method: 'tools/call', sessionId: 'sess-refreshed' },
    ])
  })

  it('resolves product URL sequentially (posts then product), fetches MCP content, and sets Flatsome/FAQ flags', async () => {
    const adapter = createAdapter()
    const callOrder: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      callOrder.push(url)
      if (url.includes('/wp-json/wp/v2/posts?slug=')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/wp-json/wp/v2/product?slug=')) {
        return new Response(
          JSON.stringify([{ id: 456, type: 'product', link: 'https://ihomestore.vn/ecovacs-deebot-t30-pro/' }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/wp-json/mcp/mcp-adapter-default-server')) {
        const body = JSON.parse(String(init?.body || '{}')) as { method?: string }
        if (body.method === 'initialize') return mcpInitResponse()
        return mcpJsonResponse({
          post_id: 456,
          post_type: 'product',
          slug: 'ecovacs-deebot-t30-pro',
          status: 'publish',
          title: 'Ecovacs Deebot T30 Pro Omni',
          content: '[ux_banner]Banner[/ux_banner]<h2>Câu hỏi thường gặp</h2><p>OK</p>',
          excerpt: 'Mô tả ngắn',
          seo: {
            focus_keyword: 'ecovacs deebot t30 pro omni',
            seo_title: 'Ecovacs Deebot T30 Pro Omni chính hãng',
            description: 'Mô tả SEO cũ',
          },
        })
      }
      return new Response('unexpected', { status: 404 })
    })

    const snapshot = await adapter.resolveAndFetchByUrl('https://ihomestore.vn/ecovacs-deebot-t30-pro/')
    expect(callOrder[0]).toContain('/wp-json/wp/v2/posts?slug=ecovacs-deebot-t30-pro')
    expect(callOrder[1]).toContain('/wp-json/wp/v2/product?slug=ecovacs-deebot-t30-pro')
    expect(callOrder[2]).toContain('/wp-json/mcp/mcp-adapter-default-server')
    expect(snapshot).not.toBeNull()
    expect(snapshot?.wpPostId).toBe(456)
    expect(snapshot?.postType).toBe('product')
    expect(snapshot?.hasFlatsomeShortcodes).toBe(true)
    expect(snapshot?.hasExistingFaq).toBe(true)
    expect(snapshot?.rankMath.focusKeyword).toBe('ecovacs deebot t30 pro omni')
  })

  it('returns null when slug is not found or canonical link path differs', async () => {
    const adapter = createAdapter()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/wp-json/wp/v2/posts?slug=')) {
        return new Response(
          JSON.stringify([{ id: 10, type: 'post', link: 'https://ihomestore.vn/other/different-path/' }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/wp-json/wp/v2/product?slug=')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      const body = JSON.parse(String(init?.body || '{}')) as { method?: string }
      if (body.method === 'initialize') return mcpInitResponse()
      return mcpJsonResponse({ posts: [] })
    })

    const snapshot = await adapter.resolveAndFetchByUrl('https://ihomestore.vn/different-path/')
    expect(snapshot).toBeNull()
  })

  it('throws retryable WordPressRateLimitError on HTTP 503, 429, or text/plain WAF response', async () => {
    const adapter1 = createAdapter()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Service Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } }),
    )
    await expect(adapter1.purgePostCache(10)).rejects.toBeInstanceOf(WordPressRateLimitError)

    const adapter2 = createAdapter()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>WAF challenge</html>', { status: 200, headers: { 'content-type': 'text/plain' } }),
    )
    await expect(adapter2.updateSeoMeta(10, { seoTitle: 'abc' })).rejects.toMatchObject({
      name: 'WordPressRateLimitError',
      retryable: true,
    })
  })

  it('invokes correct MCP abilities for updateSeoMeta, updatePostContent, purgePostCache, analyzePostSeo, and REST for resolvePostStatusById', async () => {
    const adapter = createAdapter()
    const abilityCalls: Array<{ ability: string; parameters: unknown }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/wp-json/wp/v2/posts/99')) {
        return new Response(
          JSON.stringify({ status: 'publish', link: 'https://ihomestore.vn/bai-moi/', title: { rendered: 'Bài mới' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      const parsedBody = JSON.parse(String(init?.body || '{}')) as {
        method?: string
        params?: { arguments?: { ability_name: string; parameters: unknown } }
      }
      if (parsedBody.method === 'initialize') return mcpInitResponse()
      if (parsedBody.params?.arguments) {
        abilityCalls.push({
          ability: parsedBody.params.arguments.ability_name,
          parameters: parsedBody.params.arguments.parameters,
        })
      }
      return mcpJsonResponse({ ok: true, score: 92 })
    })

    await adapter.updateSeoMeta(99, { seoTitle: 'Title mới', description: 'Mô tả mới' })
    await adapter.updatePostContent(99, { content: '<p>Updated</p>' })
    await adapter.purgePostCache(99)
    const analysis = await adapter.analyzePostSeo(99)
    const status = await adapter.resolvePostStatusById(99)

    expect(abilityCalls.map((c) => c.ability)).toEqual([
      'ihome/update-post-seo',
      'ihome/update-post-content',
      'ihome/purge-cache',
      'rank-math/analyze-post-content',
    ])
    expect(abilityCalls[2].parameters).toEqual({ scope: 'post', post_id: 99 })
    expect(analysis).toMatchObject({ ok: true, score: 92 })
    expect(status).toEqual({ status: 'publish', link: 'https://ihomestore.vn/bai-moi/', title: 'Bài mới' })
  })

  it('unwraps live { success: true, data: ... } MCP envelope, throws on success:false, and honors isError before structuredContent', async () => {
    const adapter = createAdapter()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/wp-json/wp/v2/')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      const body = JSON.parse(String(init?.body || '{}')) as { method?: string }
      if (body.method === 'initialize') return mcpInitResponse()
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '1',
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  success: true,
                  data: {
                    posts: [{ id: 888, link: 'https://ihomestore.vn/live-post/', post_type: 'post' }],
                    post_id: 888,
                    post_type: 'post',
                    slug: 'live-post',
                    status: 'publish',
                    title: 'Live Post Title',
                    content: '<p>Full live content</p>[ux_banner]Block[/ux_banner]',
                    excerpt: 'Live excerpt',
                    seo: { focus_keyword: 'live kw', seo_title: 'Live SEO', description: 'Live Desc' },
                  },
                }),
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    const snap = await adapter.resolveAndFetchByUrl('https://ihomestore.vn/live-post/')
    expect(snap).not.toBeNull()
    expect(snap?.wpPostId).toBe(888)
    expect(snap?.content).toBe('<p>Full live content</p>[ux_banner]Block[/ux_banner]')
    expect(snap?.hasFlatsomeShortcodes).toBe(true)
    expect(snap?.rankMath.focusKeyword).toBe('live kw')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '2',
          result: { isError: true, structuredContent: { error: 'boom' }, content: [{ type: 'text', text: 'Permission denied' }] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    await expect(adapter.purgePostCache(888)).rejects.toThrow(/Permission denied|boom/)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '3',
          result: { content: [{ type: 'text', text: JSON.stringify({ success: false, message: 'Post not found' }) }] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    await expect(adapter.purgePostCache(888)).rejects.toThrow(/Post not found/)
  })

  it('uses custom mcpNamespace and clientName while keeping MCP requests strictly sequential', async () => {
    const adapter = new McpWordPressSeoAdapter(
      {
        siteUrl: 'https://bepxanh.vn',
        username: 'bx-admin',
        applicationPassword: 'bx-password',
      },
      {
        mcpNamespace: 'custom',
        clientName: 'bepxanh-client',
        enabledPostTypes: ['post', 'product', 'page'],
      },
    )

    const abilityCalls: Array<{ ability: string; parameters: Record<string, unknown> }> = []
    let clientInfoName = ''
    let inFlight = 0
    let maxInFlight = 0

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        await Promise.resolve()
        const url = String(input)
        if (url.includes('/wp-json/wp/v2/')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })
        }

        const body = JSON.parse(String(init?.body || '{}')) as {
          method?: string
          params?: {
            clientInfo?: { name?: string }
            arguments?: { ability_name: string; parameters: Record<string, unknown> }
          }
        }
        if (body.method === 'initialize') {
          clientInfoName = String(body.params?.clientInfo?.name || '')
          return mcpInitResponse('custom-sess')
        }
        const args = body.params?.arguments
        if (args) {
          abilityCalls.push({ ability: args.ability_name, parameters: args.parameters })
          if (args.ability_name === 'custom/search-posts') {
            if (args.parameters.post_type === 'page') {
              return mcpJsonResponse({
                posts: [{ id: 777, link: 'https://bepxanh.vn/lien-he/', post_type: 'page' }],
              })
            }
            return mcpJsonResponse({ posts: [] })
          }
          if (args.ability_name === 'custom/get-post-content') {
            return mcpJsonResponse({
              post_id: 777,
              post_type: 'page',
              slug: 'lien-he',
              status: 'publish',
              title: 'Liên hệ Bếp Xanh',
              content: '<p>Trang liên hệ</p>',
              excerpt: 'Liên hệ',
              seo: { focus_keyword: 'liên hệ bếp xanh', seo_title: 'Liên hệ', description: 'Mô tả' },
            })
          }
        }
        return mcpJsonResponse({ ok: true })
      } finally {
        inFlight -= 1
      }
    })

    const snap = await adapter.resolveAndFetchByUrl('https://bepxanh.vn/lien-he/')
    await adapter.updateSeoMeta(777, { seoTitle: 'Mới' })
    await adapter.updatePostContent(777, { content: '<p>Updated</p>' })
    await adapter.purgePostCache(777)
    await adapter.analyzePostSeo(777)

    expect(maxInFlight).toBe(1)
    expect(clientInfoName).toBe('bepxanh-client')
    expect(snap?.wpPostId).toBe(777)
    expect(snap?.postType).toBe('page')
    expect(abilityCalls.map((c) => c.ability)).toEqual([
      'custom/search-posts',
      'custom/search-posts',
      'custom/search-posts',
      'custom/get-post-content',
      'custom/update-post-seo',
      'custom/update-post-content',
      'custom/purge-cache',
      'rank-math/analyze-post-content',
    ])
    expect(abilityCalls.slice(0, 3).map((c) => c.parameters.post_type)).toEqual(['post', 'product', 'page'])
  })

  it('resolves page URL via WP REST /wp/v2/pages when page is enabled in enabledPostTypes', async () => {
    const adapter = new McpWordPressSeoAdapter(
      {
        siteUrl: 'https://bepxanh.vn',
        username: 'bx-admin',
        applicationPassword: 'bx-password',
      },
      {
        mcpNamespace: 'custom',
        enabledPostTypes: ['post', 'page'],
      },
    )

    const calledUrls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      calledUrls.push(url)
      if (url.includes('/wp-json/wp/v2/posts?slug=')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/wp-json/wp/v2/pages?slug=')) {
        return new Response(
          JSON.stringify([{ id: 321, type: 'page', link: 'https://bepxanh.vn/gioi-thieu/' }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      const body = JSON.parse(String(init?.body || '{}')) as { method?: string }
      if (body.method === 'initialize') return mcpInitResponse()
      return mcpJsonResponse({
        post_id: 321,
        post_type: 'page',
        slug: 'gioi-thieu',
        status: 'publish',
        title: 'Giới thiệu',
        content: '[ux_banner]Flatsome[/ux_banner]',
        excerpt: '',
        seo: {},
      })
    })

    const snap = await adapter.resolveAndFetchByUrl('https://bepxanh.vn/gioi-thieu/')
    expect(calledUrls.some((u) => u.includes('/wp-json/wp/v2/product'))).toBe(false)
    expect(calledUrls[0]).toContain('/wp-json/wp/v2/posts?slug=gioi-thieu')
    expect(calledUrls[1]).toContain('/wp-json/wp/v2/pages?slug=gioi-thieu')
    expect(snap?.postType).toBe('page')
    expect(snap?.hasFlatsomeShortcodes).toBe(true)
  })
})

describe('createWordPressSeoAdapterForSite & createWordPressSeoAdapter', () => {
  function makeEnv(db: D1Database): CloudflareEnv {
    return {
      DB: db,
      ASSETS: { fetch: async () => new Response('ok') },
      ZALO_QUEUE: { send: async () => {} },
      SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
      SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
      JWT_SECRET: 'test-jwt-secret-key-minimum-length',
      INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    } as CloudflareEnv
  }

  it('loads per-site WordPress credentials and brand mcpNamespace/enabledPostTypes via createWordPressSeoAdapterForSite', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    const siteA = await createSeoSite(env, 1, {
      name: 'Bếp Xanh',
      wpSiteUrl: 'https://bepxanh.vn',
      brandProfile: {
        mcpNamespace: 'bepxanh',
        enabledPostTypes: ['post', 'page'],
      },
      isDefault: true,
    })
    await saveSiteWordPressCredentials(env, siteA.id, {
      siteUrl: 'https://bepxanh.vn',
      username: 'bx-user',
      applicationPassword: 'bx-secret-password',
    })

    const siteB = await createSeoSite(env, 1, {
      name: 'Nội Thất Xanh',
      wpSiteUrl: 'https://noithatxanh.vn',
      brandProfile: {
        mcpNamespace: 'noithat',
        enabledPostTypes: ['post', 'product'],
      },
    })
    await saveSiteWordPressCredentials(env, siteB.id, {
      siteUrl: 'https://noithatxanh.vn',
      username: 'nt-user',
      applicationPassword: 'nt-secret-password',
    })

    const disconnectedSite = await createSeoSite(env, 1, {
      name: 'Disconnected Site',
      wpSiteUrl: 'https://disconnected.vn',
    })

    const seenRequests: Array<{ url: string; auth: string | null; ability?: string }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string; params?: { arguments?: { ability_name?: string } } }) : {}
      seenRequests.push({
        url,
        auth: headers.get('authorization'),
        ability: body.params?.arguments?.ability_name,
      })
      if (body.method === 'initialize') return mcpInitResponse()
      return mcpJsonResponse({ ok: true })
    })

    const adapterA = await createWordPressSeoAdapterForSite(env, siteA.id)
    await adapterA.purgePostCache(11)

    const adapterB = await createWordPressSeoAdapterForSite(env, siteB.id)
    await adapterB.purgePostCache(22)

    expect(seenRequests.filter((r) => r.ability).map((r) => ({ url: r.url, auth: r.auth, ability: r.ability }))).toEqual([
      {
        url: 'https://bepxanh.vn/wp-json/mcp/mcp-adapter-default-server',
        auth: `Basic ${btoa('bx-user:bx-secret-password')}`,
        ability: 'bepxanh/purge-cache',
      },
      {
        url: 'https://noithatxanh.vn/wp-json/mcp/mcp-adapter-default-server',
        auth: `Basic ${btoa('nt-user:nt-secret-password')}`,
        ability: 'noithat/purge-cache',
      },
    ])

    await expect(createWordPressSeoAdapterForSite(env, disconnectedSite.id)).rejects.toThrow(
      'WordPress integration is not connected',
    )
    await expect(createWordPressSeoAdapterForSite(env, 99999)).rejects.toThrow(
      'WordPress integration is not connected',
    )
  })

  it('keeps createWordPressSeoAdapter working via default site or legacy WORDPRESS integration fallback', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    // 1. Legacy fallback when seo_sites is empty
    const encrypted = await encryptCredentials(env, {
      siteUrl: 'https://legacy.vn',
      username: 'legacy-user',
      applicationPassword: 'legacy-password',
    })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('WORDPRESS', 'WordPress', 'CONNECTED', '{}', ?, 1)
    `).run(encrypted)

    const seenUrls: Array<{ url: string; ability?: string }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string; params?: { arguments?: { ability_name?: string } } }) : {}
      if (body.method === 'initialize') return mcpInitResponse()
      seenUrls.push({ url, ability: body.params?.arguments?.ability_name })
      return mcpJsonResponse({ ok: true })
    })

    const legacyAdapter = await createWordPressSeoAdapter(env)
    await legacyAdapter.purgePostCache(5)
    expect(seenUrls[0]).toEqual({
      url: 'https://legacy.vn/wp-json/mcp/mcp-adapter-default-server',
      ability: 'ihome/purge-cache',
    })

    // 2. Uses default site when seo_sites has a connected default site
    const defaultSite = await createSeoSite(env, 1, {
      name: 'Site Default',
      wpSiteUrl: 'https://default-site.vn',
      brandProfile: { mcpNamespace: 'siteone' },
      isDefault: true,
    })
    await saveSiteWordPressCredentials(env, defaultSite.id, {
      siteUrl: 'https://default-site.vn',
      username: 'def-user',
      applicationPassword: 'def-password',
    })

    const defaultAdapter = await createWordPressSeoAdapter(env)
    await defaultAdapter.purgePostCache(6)
    expect(seenUrls[1]).toEqual({
      url: 'https://default-site.vn/wp-json/mcp/mcp-adapter-default-server',
      ability: 'siteone/purge-cache',
    })
  })
})
