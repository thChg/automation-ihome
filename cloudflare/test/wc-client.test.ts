import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/auth'
import {
  assertSafeExternalUrl,
  fetchSafeExternalResponse,
  insertInlineImagesIntoHtml,
  listWooCommerceCategories,
  publishProductToWooCommerce,
  uploadImageToWordPressMedia,
  verifyWooCommerceConnection,
} from '../src/products/wc-client'
import {
  createSeoSite,
  getSiteWooCommerceCredentials,
  saveSiteWooCommerceCredentials,
  updateSeoSite,
} from '../src/seo/sites'
import type { CloudflareEnv } from '../src/types'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: { create: async () => ({ id: 'wf-draft' }) },
    WC_PRODUCT_WORKFLOW: { create: async () => ({ id: 'wf-wc-product' }) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
  } as unknown as CloudflareEnv
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('assertSafeExternalUrl (SSRF guard)', () => {
  it('allows public http and https URLs', () => {
    expect(assertSafeExternalUrl('https://dreame.vn/products/x40-ultra').hostname).toBe('dreame.vn')
    expect(assertSafeExternalUrl('http://cdn.example.com/images/a.jpg').protocol).toBe('http:')
  })

  it('rejects non-http protocols and URLs containing credentials', () => {
    for (const bad of [
      'file:///etc/passwd',
      'ftp://example.com/img.png',
      'javascript:alert(1)',
      'https://user:pass@example.com/img.png',
      'https://user@example.com/img.png',
      'not-a-url',
    ]) {
      expect(() => assertSafeExternalUrl(bad)).toThrow(HTTPException)
    }
  })

  it('rejects localhost, local/internal domains, and private/loopback/link-local IPv4 & IPv6', () => {
    for (const bad of [
      'http://localhost/admin',
      'http://sub.localhost:8080/a',
      'http://printer.local/image.png',
      'http://metadata.internal/latest',
      'http://127.0.0.1/secret',
      'http://127.1.2.3/secret',
      'http://10.0.0.1/secret',
      'http://172.16.0.1/secret',
      'http://172.31.255.255/secret',
      'http://192.168.1.100/secret',
      'http://169.254.169.254/latest/meta-data/',
      'http://0.0.0.0/',
      'http://[::1]/secret',
      'http://[fc00::1]/secret',
      'http://[fd12:3456::1]/secret',
      'http://[fe80::1]/secret',
      'http://[::ffff:127.0.0.1]/secret',
    ]) {
      expect(() => assertSafeExternalUrl(bad), `Expected SSRF block for ${bad}`).toThrow(HTTPException)
    }
  })
})

describe('uploadImageToWordPressMedia', () => {
  const wpCredentials = {
    siteUrl: 'https://ihomestore.vn',
    username: 'admin',
    applicationPassword: 'app-password',
  }

  it('blocks SSRF sourceUrl before fetching', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(
      uploadImageToWordPressMedia({
        wpCredentials,
        sourceUrl: 'http://127.0.0.1/local.jpg',
        filenameSlug: 'robot-hut-bui',
        index: 1,
        altText: 'Robot hút bụi',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects non-image MIME types and images exceeding 8 MB', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>not an image</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )

    await expect(
      uploadImageToWordPressMedia({
        wpCredentials,
        sourceUrl: 'https://cdn.example.com/fake.jpg',
        filenameSlug: 'robot',
        index: 1,
        altText: 'Robot',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array(10), {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'content-length': String(9 * 1024 * 1024),
        },
      }),
    )

    await expect(
      uploadImageToWordPressMedia({
        wpCredentials,
        sourceUrl: 'https://cdn.example.com/huge.jpg',
        filenameSlug: 'robot',
        index: 1,
        altText: 'Robot',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
  })

  it('blocks 302 redirect from a public URL to 127.0.0.1 BEFORE fetching 127.0.0.1', async () => {
    const requestedUrls: string[] = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      requestedUrls.push(url)
      expect(init?.redirect).toBe('manual')
      if (url === 'https://cdn.example.com/redirect.jpg') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/secret.jpg' },
        })
      }
      throw new Error(`Unexpected fetch to ${url}`)
    })

    await expect(
      uploadImageToWordPressMedia({
        wpCredentials,
        sourceUrl: 'https://cdn.example.com/redirect.jpg',
        filenameSlug: 'robot',
        index: 1,
        altText: 'Robot',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(requestedUrls).toEqual(['https://cdn.example.com/redirect.jpg'])
  })

  it('aborts streaming response without Content-Length exceeding 8 MB before reading past the limit', async () => {
    let chunksPulled = 0
    let streamCancelled = false
    const chunkSize = 2 * 1024 * 1024 // 2 MB per chunk -> 5th chunk pushes total to 10 MB (> 8 MB)
    const totalChunksAvailable = 20

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksPulled >= totalChunksAvailable) {
          controller.close()
          return
        }
        chunksPulled += 1
        controller.enqueue(new Uint8Array(chunkSize))
      },
      cancel() {
        streamCancelled = true
      },
    })

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' }, // No Content-Length header
      }),
    )

    await expect(
      fetchSafeExternalResponse('https://cdn.example.com/chunked.jpg', {
        maxBytes: 8 * 1024 * 1024,
        timeoutMs: 10_000,
        label: 'ảnh kiểm thử',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)

    expect(streamCancelled).toBe(true)
    expect(chunksPulled).toBeLessThanOrEqual(6)
    expect(chunksPulled).toBeLessThan(totalChunksAvailable)
  })

  it('uploads remote image with lowercase ASCII filename and sets Vietnamese alt_text', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: unknown }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method || 'GET'
      const headers = new Headers(init?.headers)
      calls.push({ url, method, headers, body: init?.body })

      if (url === 'https://cdn.dreame.vn/x40.webp') {
        return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        })
      }
      if (url === 'https://ihomestore.vn/wp-json/wp/v2/media' && method === 'POST') {
        return new Response(
          JSON.stringify({ id: 501, source_url: 'https://ihomestore.vn/wp-content/uploads/robot-dreame-x40-1.webp' }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === 'https://ihomestore.vn/wp-json/wp/v2/media/501' && method === 'POST') {
        return new Response(JSON.stringify({ id: 501, alt_text: 'Robot hút bụi Dreame X40 Ultra chính hãng' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('Not found', { status: 404 })
    })

    const result = await uploadImageToWordPressMedia({
      wpCredentials,
      sourceUrl: 'https://cdn.dreame.vn/x40.webp',
      filenameSlug: 'Robot Hút Bụi Đreame X40!',
      index: 1,
      altText: 'Robot hút bụi Dreame X40 Ultra chính hãng',
    })

    expect(result).toEqual({
      mediaId: 501,
      sourceUrl: 'https://ihomestore.vn/wp-content/uploads/robot-dreame-x40-1.webp',
      altText: 'Robot hút bụi Dreame X40 Ultra chính hãng',
    })

    expect(calls).toHaveLength(3)
    expect(calls[1].headers.get('content-disposition')).toBe(
      'attachment; filename="robot-hut-bui-dreame-x40-1.webp"',
    )
    expect(calls[1].headers.get('content-type')).toBe('image/webp')
    expect(calls[1].headers.get('authorization')).toBe(`Basic ${btoa('admin:app-password')}`)
    expect(JSON.parse(String(calls[2].body))).toEqual({
      alt_text: 'Robot hút bụi Dreame X40 Ultra chính hãng',
    })
  })

  it('uploads base64 data URL image to WP Media', async () => {
    const pngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const calls: Array<{ url: string; headers: Headers }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      calls.push({ url, headers: new Headers(init?.headers) })
      if (url.endsWith('/wp-json/wp/v2/media')) {
        return new Response(
          JSON.stringify({ id: 502, source_url: 'https://ihomestore.vn/wp-content/uploads/may-tam-nuoc-2.png' }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ id: 502 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    const result = await uploadImageToWordPressMedia({
      wpCredentials,
      base64Data: pngBase64,
      filenameSlug: 'máy tăm nước',
      index: 2,
      altText: 'Máy tăm nước cầm tay',
    })

    expect(result.mediaId).toBe(502)
    expect(calls[0].headers.get('content-disposition')).toBe('attachment; filename="may-tam-nuoc-2.png"')
    expect(calls[0].headers.get('content-type')).toBe('image/png')
  })
})

describe('insertInlineImagesIntoHtml', () => {
  it('inserts figures evenly after H2 blocks, skips duplicates, and escapes attributes', () => {
    const html = [
      '<p>Giới thiệu sản phẩm.</p>',
      '<h2>Thiết kế hiện đại</h2><p>Đoạn mô tả thiết kế.</p>',
      '<h2>Lực hút mạnh mẽ</h2><p>Đoạn mô tả lực hút.</p>',
      '<h2>Thông số kỹ thuật</h2><table><tr><td>Lực hút</td><td>12000Pa</td></tr></table>',
    ].join('\n')

    const result = insertInlineImagesIntoHtml(html, [
      { sourceUrl: 'https://ihomestore.vn/img-1.webp', altText: 'Ảnh "một" & thiết kế' },
      { sourceUrl: 'https://ihomestore.vn/img-2.webp', altText: 'Ảnh hai lực hút' },
    ])

    expect(result).toContain(
      '<figure class="wp-block-image"><img src="https://ihomestore.vn/img-1.webp" alt="Ảnh &quot;một&quot; &amp; thiết kế" /></figure>',
    )
    expect(result).toContain(
      '<figure class="wp-block-image"><img src="https://ihomestore.vn/img-2.webp" alt="Ảnh hai lực hút" /></figure>',
    )
    // First image appears after the first H2's paragraph, before second H2
    expect(result.indexOf('Đoạn mô tả thiết kế.</p>')).toBeLessThan(result.indexOf('img-1.webp'))
    expect(result.indexOf('img-1.webp')).toBeLessThan(result.indexOf('<h2>Lực hút mạnh mẽ</h2>'))

    // Calling again with same URLs does not duplicate images
    const secondPass = insertInlineImagesIntoHtml(result, [
      { sourceUrl: 'https://ihomestore.vn/img-1.webp', altText: 'Ảnh một' },
    ])
    expect(secondPass).toBe(result)
  })
})

describe('publishProductToWooCommerce', () => {
  const wcCredentials = {
    siteUrl: 'https://ihomestore.vn',
    consumerKey: 'ck_test_123',
    consumerSecret: 'cs_test_456',
  }
  const wpCredentials = {
    siteUrl: 'https://ihomestore.vn',
    username: 'admin',
    applicationPassword: 'app-password',
  }

  it('throws 409 on slug collision during first-time publish', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/wp-json/wc/v3/products?slug=dreame-x40&status=any')) {
        return new Response(JSON.stringify([{ id: 77, slug: 'dreame-x40' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    })

    await expect(
      publishProductToWooCommerce({
        site: null,
        wcCredentials,
        wpCredentials,
        name: 'Dreame X40 Ultra',
        slug: 'dreame-x40',
        shortDescriptionHtml: '<p>Ngắn</p>',
        descriptionHtml: '<p>Chi tiết</p>',
        publicationMode: 'DRAFT',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 409)
  })

  it('throws 409 on SKU collision during first-time publish', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('slug=')) {
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('sku=DM-X40&status=any')) {
        return new Response(JSON.stringify([{ id: 88, sku: 'DM-X40' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    })

    await expect(
      publishProductToWooCommerce({
        site: null,
        wcCredentials,
        wpCredentials,
        name: 'Dreame X40 Ultra',
        slug: 'dreame-x40-new',
        sku: 'DM-X40',
        shortDescriptionHtml: '<p>Ngắn</p>',
        descriptionHtml: '<p>Chi tiết</p>',
        publicationMode: 'DRAFT',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 409)
  })

  it('creates product via POST with attributes/images/prices and syncs Rank Math MCP meta', async () => {
    let postedBody: Record<string, unknown> | null = null
    let mcpSynced = false

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method || 'GET'
      if (method === 'GET' && url.includes('/wp-json/wc/v3/products?')) {
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (method === 'POST' && url === 'https://ihomestore.vn/wp-json/wc/v3/products') {
        postedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return new Response(
          JSON.stringify({ id: 901, permalink: 'https://ihomestore.vn/san-pham/dreame-x40/', status: 'draft' }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/wp-json/mcp/mcp-adapter-default-server')) {
        const rpc = JSON.parse(String(init?.body)) as { method?: string }
        if (rpc.method === 'initialize') {
          return new Response(JSON.stringify({ jsonrpc: '2.0', result: {} }), {
            status: 200,
            headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' },
          })
        }
        mcpSynced = true
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', result: { structuredContent: { success: true, data: {} } } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    })

    const res = await publishProductToWooCommerce({
      site: null,
      wcCredentials,
      wpCredentials,
      name: 'Robot hút bụi Dreame X40 Ultra',
      slug: 'dreame-x40',
      shortDescriptionHtml: '<p>Tóm tắt ngắn</p>',
      descriptionHtml: '<h2>Tổng quan</h2><p>Chi tiết</p>',
      regularPrice: 28990000,
      salePrice: 24990000,
      sku: 'DM-X40-ULTRA',
      stockStatus: 'instock',
      categoryIds: [12, 15],
      mediaIds: [501, 502],
      specs: [
        { name: 'Lực hút', value: '12.000 Pa' },
        { name: 'Dung lượng pin', value: '6.400 mAh' },
      ],
      publicationMode: 'DRAFT',
      focusKeyword: 'robot hút bụi dreame x40 ultra',
      seoKeywords: ['dreame x40 ultra'],
      seoTitle: 'Robot hút bụi Dreame X40 Ultra Chính Hãng',
      metaDescription: 'Mua Robot hút bụi Dreame X40 Ultra chính hãng giá tốt.',
    })

    expect(res).toEqual({
      id: 901,
      url: 'https://ihomestore.vn/san-pham/dreame-x40/',
      status: 'draft',
    })
    expect(mcpSynced).toBe(true)
    expect(postedBody).toMatchObject({
      name: 'Robot hút bụi Dreame X40 Ultra',
      type: 'simple',
      status: 'draft',
      slug: 'dreame-x40',
      regular_price: '28990000',
      sale_price: '24990000',
      sku: 'DM-X40-ULTRA',
      stock_status: 'instock',
      manage_stock: false,
      categories: [{ id: 12 }, { id: 15 }],
      images: [{ id: 501 }, { id: 502 }],
      attributes: [
        { name: 'Lực hút', position: 0, visible: true, variation: false, options: ['12.000 Pa'] },
        { name: 'Dung lượng pin', position: 1, visible: true, variation: false, options: ['6.400 mAh'] },
      ],
    })
  })

  it('updates existing product via PUT when existingWcProductId is provided', async () => {
    const methods: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method || 'GET'
      methods.push(`${method} ${url}`)
      if (method === 'PUT' && url === 'https://ihomestore.vn/wp-json/wc/v3/products/901') {
        return new Response(
          JSON.stringify({ id: 901, permalink: 'https://ihomestore.vn/san-pham/dreame-x40/', status: 'publish' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    })

    const res = await publishProductToWooCommerce({
      site: null,
      wcCredentials,
      wpCredentials,
      name: 'Dreame X40 Ultra',
      slug: 'dreame-x40',
      shortDescriptionHtml: '<p>Ngắn</p>',
      descriptionHtml: '<p>Chi tiết</p>',
      publicationMode: 'PUBLISH',
      existingWcProductId: 901,
    })

    expect(res).toEqual({
      id: 901,
      url: 'https://ihomestore.vn/san-pham/dreame-x40/',
      status: 'publish',
    })
    // Should NOT run GET collision lookups when updating an existing product
    expect(methods).toEqual(['PUT https://ihomestore.vn/wp-json/wc/v3/products/901'])
  })
})

describe('WooCommerce site credentials & SEO routes', () => {
  it('saves/decrypts per-site WC credentials and resets WC status when wpSiteUrl changes', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const site = await createSeoSite(env, 1, {
      name: 'iHome Store',
      wpSiteUrl: 'https://ihomestore.vn',
    })
    expect(site.wcStatus).toBe('DISCONNECTED')
    expect(await getSiteWooCommerceCredentials(env, site.id)).toBeNull()

    const connected = await saveSiteWooCommerceCredentials(env, site.id, {
      consumerKey: 'ck_secret_key',
      consumerSecret: 'cs_secret_val',
    })
    expect(connected.wcStatus).toBe('CONNECTED')
    expect('encryptedWcCredentials' in connected).toBe(false)

    const rawRow = sqlite.prepare('SELECT encrypted_wc_credentials FROM seo_sites WHERE id = ?').get(site.id) as {
      encrypted_wc_credentials: string
    }
    expect(rawRow.encrypted_wc_credentials.split('.')).toHaveLength(3)
    expect(rawRow.encrypted_wc_credentials).not.toContain('cs_secret_val')

    const decrypted = await getSiteWooCommerceCredentials(env, site.id)
    expect(decrypted).toEqual({
      siteUrl: 'https://ihomestore.vn',
      consumerKey: 'ck_secret_key',
      consumerSecret: 'cs_secret_val',
    })

    // Changing wpSiteUrl resets wc_status and clears encrypted_wc_credentials
    const changed = await updateSeoSite(env, site.id, { wpSiteUrl: 'https://newdomain.vn' })
    expect(changed.wcStatus).toBe('DISCONNECTED')
    expect(await getSiteWooCommerceCredentials(env, site.id)).toBeNull()
  })

  it('POST /sites/:siteId/woocommerce verifies & saves credentials, and GET /categories lists them', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)
    const site = await createSeoSite(env, 1, {
      name: 'iHome Store',
      wpSiteUrl: 'https://ihomestore.vn',
    })

    const token = await createSessionToken(
      { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
      env.JWT_SECRET,
    )
    const cookie = `${SESSION_COOKIE}=${token}`

    // Before connecting -> GET categories returns 400
    const beforeRes = await api.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site.id}/woocommerce/categories`, {
        headers: { cookie },
      }),
      env,
    )
    expect(beforeRes.status).toBe(400)

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/wp-json/wc/v3/products/categories')) {
        return new Response(
          JSON.stringify([
            { id: 10, name: 'Robot hút bụi', slug: 'robot-hut-bui', parent: 0, count: 25 },
            { id: 11, name: 'Máy tăm nước', slug: 'may-tam-nuoc', parent: 0, count: 12 },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    })

    const connectRes = await api.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site.id}/woocommerce`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          consumerKey: 'ck_live_1',
          consumerSecret: 'cs_live_1',
        }),
      }),
      env,
    )
    expect(connectRes.status).toBe(200)
    const connectJson = (await connectRes.json()) as {
      wcStatus: string
      categories: Array<{ id: number; name: string }>
    }
    expect(connectJson.wcStatus).toBe('CONNECTED')
    expect(connectJson.categories).toHaveLength(2)
    expect(connectJson.categories[0].name).toBe('Robot hút bụi')

    const catRes = await api.fetch(
      new Request(`http://localhost/api/automation/seo/sites/${site.id}/woocommerce/categories`, {
        headers: { cookie },
      }),
      env,
    )
    expect(catRes.status).toBe(200)
    const catJson = (await catRes.json()) as { categories: Array<{ id: number; name: string }> }
    expect(catJson.categories).toHaveLength(2)

    // Verify verifyWooCommerceConnection + listWooCommerceCategories directly handle auth failure -> 400
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'woocommerce_rest_cannot_view' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(
      verifyWooCommerceConnection({
        siteUrl: 'https://ihomestore.vn',
        consumerKey: 'ck_bad',
        consumerSecret: 'cs_bad',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: 1, name: 'Test', slug: 'test', parent: 0, count: 3 }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const directCats = await listWooCommerceCategories({
      siteUrl: 'https://ihomestore.vn',
      consumerKey: 'ck_ok',
      consumerSecret: 'cs_ok',
    })
    expect(directCats).toEqual([{ id: 1, name: 'Test', slug: 'test', parent: 0, count: 3 }])
  })
})
