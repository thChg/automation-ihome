import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpWordPressSeoAdapter, WordPressRateLimitError } from '../src/seo/wp-adapter'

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
})
