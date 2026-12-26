import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown
    constructor(_ctx: unknown, env: unknown) {
      this.env = env
    }
  },
}))

import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import { encryptCredentials } from '../src/integrations/service'
import type { WcProductDraftDetail, WcProductDraftListItem } from '../src/products/types'
import { WcProductWorkflow } from '../src/products/workflow'
import { createSkill } from '../src/skills/service'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function createFakeStep() {
  const stepNames: string[] = []
  const step = {
    async do<T>(name: string, optionsOrFn: unknown, maybeFn?: () => Promise<T>): Promise<T> {
      stepNames.push(name)
      const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as () => Promise<T>
      return fn()
    },
    async sleep(): Promise<void> {},
  } as unknown as WorkflowStep
  return { step, stepNames }
}

interface ProductWorkflowCall {
  id: string
  params: { draftId: number }
}

async function setupProductsTest() {
  const { db, sqlite } = createTestD1()
  const workflowCalls: ProductWorkflowCall[] = []

  const env = {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: { create: async () => ({ id: 'wf-draft' }) },
    WC_PRODUCT_WORKFLOW: {
      create: async (options: ProductWorkflowCall) => {
        workflowCalls.push(options)
        return { id: options.id }
      },
    },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    AI_API_KEY: 'test-ai-api-key',
    AI_BASE_URL: 'https://ai.example.test/v1',
    AI_MODEL: 'gpt-6-luna',
    SERPER_API_KEY: 'test-serper-api-key',
  } as unknown as CloudflareEnv

  const encryptedWp = await encryptCredentials(env, {
    siteUrl: 'https://ihomestore.vn',
    username: 'bot',
    applicationPassword: 'wp-app-password',
  })

  const encryptedWc = await encryptCredentials(env, {
    siteUrl: 'https://ihomestore.vn',
    consumerKey: 'ck_test_123456',
    consumerSecret: 'cs_test_654321',
  })

  sqlite.prepare(`
    INSERT INTO seo_sites (
      id, slug, name, gsc_site_url, wp_site_url, wp_username,
      encrypted_wp_credentials, wp_status, encrypted_wc_credentials, wc_status,
      brand_profile_json, is_default, status, created_by
    )
    VALUES
      (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', 'bot', ?, 'CONNECTED', ?, 'CONNECTED', ?, 1, 'ACTIVE', 1),
      (2, 'no-wc-site', 'Site Thiếu WC', 'sc-domain:nowc.vn', 'https://nowc.vn', 'bot', ?, 'CONNECTED', NULL, 'DISCONNECTED', ?, 0, 'ACTIVE', 1),
      (3, 'archived-site', 'Archived Site', '', 'https://archived.vn', '', NULL, 'DISCONNECTED', NULL, 'DISCONNECTED', '{}', 0, 'ARCHIVED', 1)
  `).run(
    encryptedWp,
    encryptedWc,
    JSON.stringify({
      brandName: 'iHome Store',
      domain: 'ihomestore.vn',
      businessDescription: 'Robot hút bụi lau nhà thông minh',
      language: 'vi',
      allowedHotlines: ['0905663883'],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'ihome',
      mcpNamespace: 'ihome',
    }),
    encryptedWp,
    JSON.stringify({
      brandName: 'No WC Brand',
      domain: 'nowc.vn',
      businessDescription: 'Gia dụng thông minh',
      language: 'vi',
      allowedHotlines: [],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'nowc',
      mcpNamespace: 'ihome',
    }),
  )

  const token = await createSessionToken(
    { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
    env.JWT_SECRET,
  )
  const cookie = `${SESSION_COOKIE}=${token}`

  const authedRequest = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json')
    }
    return api.fetch(new Request(`http://localhost${path}`, { ...init, headers }), env)
  }

  return { db, sqlite, env, workflowCalls, authedRequest }
}

describe('WooCommerce Products API & WcProductWorkflow', () => {
  it('POST /scrape-url scrapes product source page and returns structured data', async () => {
    const { authedRequest } = await setupProductsTest()

    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Roborock Qrevo Curv</title>
          <script type="application/ld+json">
            {
              "@type": "Product",
              "name": "Robot hút bụi Roborock Qrevo Curv",
              "image": "https://cdn.vendor.vn/qrevo-curv.jpg",
              "offers": { "price": "18900000", "priceCurrency": "VND" }
            }
          </script>
        </head>
        <body>
          <h1>Robot hút bụi Roborock Qrevo Curv</h1>
          <p>Lực hút cực mạnh 18.500Pa cùng chổi chống rối kép.</p>
          <table>
            <tr><th>Lực hút</th><td>18.500Pa</td></tr>
            <tr><th>Dung lượng pin</th><td>5200mAh</td></tr>
          </table>
        </body>
      </html>
    `

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })),
    )

    const res = await authedRequest('/api/automation/products/scrape-url', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://vendor.vn/roborock-qrevo-curv' }),
    })

    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      title: string
      detectedPrice: number | null
      specs: Array<{ name: string; value: string }>
      images: Array<{ url: string; alt: string }>
    }
    expect(body.title).toBe('Robot hút bụi Roborock Qrevo Curv')
    expect(body.detectedPrice).toBe(18_900_000)
    expect(body.specs).toEqual([
      { name: 'Lực hút', value: '18.500Pa' },
      { name: 'Dung lượng pin', value: '5200mAh' },
    ])
    expect(body.images[0]?.url).toBe('https://cdn.vendor.vn/qrevo-curv.jpg')
  })

  it('POST /scan-prices auto-derives ownDomain from siteId, scrapes organic retailer pages, and filters own store', async () => {
    const { authedRequest } = await setupProductsTest()

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('google.serper.dev/shopping')) {
          return new Response(
            JSON.stringify({
              shopping: [
                {
                  title: 'Robot hút bụi Roborock Qrevo Curv | iHome Store',
                  source: 'ihomestore.vn',
                  link: 'https://ihomestore.vn/san-pham/roborock-qrevo-curv',
                  price: '17.900.000 ₫',
                },
                {
                  title: 'Robot hút bụi Roborock Qrevo Curv Chính Hãng | CellphoneS',
                  source: 'cellphones.com.vn',
                  link: 'https://cellphones.com.vn/roborock-qrevo-curv',
                  price: '18.500.000 ₫',
                },
                {
                  title: 'Robot hút bụi Roborock Qrevo Curv Bản Quốc Tế | Giga Digital',
                  source: 'gigadigital.vn',
                  link: 'https://gigadigital.vn/roborock-qrevo-curv',
                  price: '19.200.000 ₫',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('google.serper.dev/search')) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: 'Robot hút bụi Roborock Qrevo Curv | iHome Store',
                  link: 'https://ihomestore.vn/san-pham/roborock-qrevo-curv',
                  snippet: 'Giá 17.900.000 ₫ tại iHome Store.',
                },
                {
                  title: 'Robot hút bụi Roborock Qrevo Curv Chính Hãng | CellphoneS',
                  link: 'https://cellphones.com.vn/roborock-qrevo-curv',
                  snippet: 'Mua chính hãng giá tốt.',
                },
                {
                  title: 'Robot hút bụi Roborock Qrevo Curv Bản Quốc Tế | Giga Digital',
                  link: 'https://gigadigital.vn/roborock-qrevo-curv',
                  snippet: 'Giga Digital bán giá 19.200.000 ₫.',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url === 'https://cellphones.com.vn/roborock-qrevo-curv') {
          return new Response(
            `<html><head><script type="application/ld+json">${JSON.stringify({
              '@type': 'Product',
              offers: { '@type': 'Offer', priceCurrency: 'VND', price: '18500000' },
            })}</script></head><body></body></html>`,
            { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
          )
        }
        if (url === 'https://gigadigital.vn/roborock-qrevo-curv') {
          return new Response('Forbidden', { status: 403 })
        }
        // AI price filter mock
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ excluded: [] }) } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }),
    )

    const res = await authedRequest('/api/automation/products/scan-prices', {
      method: 'POST',
      body: JSON.stringify({
        productName: 'Roborock Qrevo Curv',
        siteId: 1,
      }),
    })

    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ownDomainExcluded: string | null
      lowestValidPrice: number | null
      suggestedRegularPrice: number | null
      suggestedSalePrice: number | null
      items: Array<{ source: string; included: boolean; link: string; extractionSource?: string }>
    }
    expect(body.ownDomainExcluded).toBe('ihomestore.vn')
    expect(body.lowestValidPrice).toBe(18_500_000)
    expect(body.suggestedSalePrice).toBe(18_500_000)
    expect(body.suggestedRegularPrice).toBe(19_200_000)
    const ownItem = body.items.find((i) => i.source === 'ihomestore.vn')
    expect(ownItem?.included).toBe(false)
    const cellphonesItem = body.items.find((i) => i.source === 'cellphones.com.vn')
    expect(cellphonesItem?.extractionSource).toBe('shopping')
    expect(cellphonesItem?.link).toBe('https://cellphones.com.vn/roborock-qrevo-curv')
  })

  it('POST /drafts creates draft, triggers WcProductWorkflow, rejects archived site (404) & >80k skill limit (400)', async () => {
    const { db, authedRequest, workflowCalls } = await setupProductsTest()

    // 1. Archived site -> 404
    const archivedRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 3,
        name: 'Roborock Qrevo Curv',
        sourceContent: 'Mô tả nguồn sản phẩm.',
      }),
    })
    expect(archivedRes.status).toBe(404)

    // 2. salePrice > regularPrice -> 400
    const badPriceRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Roborock Qrevo Curv',
        regularPrice: 15_000_000,
        salePrice: 16_000_000,
      }),
    })
    expect(badPriceRes.status).toBe(400)

    // 3. Valid creation
    const createRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Roborock Qrevo Curv',
        sourceUrl: 'https://vendor.vn/qrevo-curv',
        sourceContent: 'Lực hút 18.500Pa, chổi chống rối.',
        specs: [{ name: 'Lực hút', value: '18.500Pa' }],
        selectedImages: [
          { sourceUrl: 'https://cdn.vendor.vn/1.jpg', altText: 'Roborock Qrevo Curv', isFeatured: true },
        ],
        regularPrice: 19_900_000,
        salePrice: 18_500_000,
        sku: 'RR-QREVO-CURV',
        categoryIds: [12, 15],
      }),
    })

    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as WcProductDraftDetail
    expect(created.id).toBeGreaterThan(0)
    expect(created.status).toBe('QUEUED')
    expect(created.name).toBe('Roborock Qrevo Curv')
    expect(created.regularPrice).toBe(19_900_000)
    expect(created.salePrice).toBe(18_500_000)
    expect(created.categoryIds).toEqual([12, 15])
    expect(workflowCalls).toHaveLength(1)
    expect(workflowCalls[0].params.draftId).toBe(created.id)

    // 4. Exceed 80,000 char hard skill limit -> 400
    const hugeSkill = await createSkill(db, 1, {
      name: 'Huge Woo Skill',
      contentMd: 'A'.repeat(45_000),
      scope: 'GLOBAL',
      taskTypes: ['WOOCOMMERCE_PRODUCT_WRITING'],
    })
    const hugeSkill2 = await createSkill(db, 1, {
      name: 'Huge Woo Skill 2',
      contentMd: 'B'.repeat(40_000),
      scope: 'SITE',
      siteId: 1,
      taskTypes: ['WOOCOMMERCE_PRODUCT_WRITING'],
    })
    expect(hugeSkill.id).toBeGreaterThan(0)
    expect(hugeSkill2.id).toBeGreaterThan(0)

    const limitRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Roborock S8 MaxV Ultra',
        sourceContent: 'Nội dung nguồn.',
      }),
    })
    expect(limitRes.status).toBe(400)
  })

  it('WcProductWorkflow generates product copy with specs table & Rank Math fields, and marks FAILED on AI error', async () => {
    const { env, authedRequest } = await setupProductsTest()

    const createRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Roborock Qrevo Curv',
        sourceContent: 'Robot hút bụi lực hút 18.500Pa, tự giặt giẻ nước nóng 75°C.',
        specs: [
          { name: 'Lực hút', value: '18.500Pa' },
          { name: 'Giặt giẻ nước nóng', value: '75°C' },
        ],
        regularPrice: 19_900_000,
        salePrice: 18_500_000,
      }),
    })
    const created = (await createRes.json()) as WcProductDraftDetail

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    shortDescriptionHtml: '<ul><li>Lực hút 18.500Pa siêu mạnh</li><li>Giặt giẻ nước nóng 75°C</li></ul>',
                    descriptionHtml:
                      '<h1>Tiêu đề thừa</h1><h2>Điểm nổi bật của Roborock Qrevo Curv</h2><p>Công nghệ làm sạch toàn diện cho gia đình hiện đại.</p>',
                    specs: [
                      { name: 'Lực hút', value: '18.500Pa' },
                      { name: 'Giặt giẻ nước nóng', value: '75°C' },
                    ],
                    focusKeyword: 'Roborock Qrevo Curv',
                    seoTitle: 'Roborock Qrevo Curv Chính Hãng & Giá Tốt | iHome',
                    metaDescription:
                      'Mua Roborock Qrevo Curv chính hãng lực hút 18.500Pa & giặt giẻ 75°C tại iHome Store, bảo hành uy tín, giao nhanh toàn quốc.',
                    seoKeywords: ['robot hút bụi roborock', 'roborock qrevo curv'],
                    slug: 'roborock-qrevo-curv',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 500, completion_tokens: 400, total_tokens: 900 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    )

    const workflow = new WcProductWorkflow({} as never, env)
    const { step } = createFakeStep()
    await workflow.run(
      { payload: { draftId: created.id } } as WorkflowEvent<{ draftId: number }>,
      step,
    )

    const detailRes = await authedRequest(`/api/automation/products/drafts/${created.id}`)
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as WcProductDraftDetail
    expect(detail.status).toBe('READY')
    expect(detail.shortDescriptionHtml).toContain('18.500Pa')
    expect(detail.descriptionHtml).not.toContain('<h1>')
    expect(detail.descriptionHtml).toContain('<table>')
    expect(detail.descriptionHtml).toContain('18.500Pa')
    expect(detail.focusKeyword).toBe('Roborock Qrevo Curv')
    expect(detail.seoTitle).not.toContain('&')
    expect(detail.metaDescription).not.toContain('&')
    expect(detail.slug).toBe('roborock-qrevo-curv')
    // Initial thin draft (900 tokens) triggers Rank Math QA Gate auto-repair pass (+900 tokens = 1800)
    expect(detail.tokenUsage?.totalTokens).toBe(1800)

    // Test AI failure marks draft FAILED
    const createRes2 = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Dreame X40 Ultra',
        sourceContent: 'Mô tả nguồn.',
      }),
    })
    const created2 = (await createRes2.json()) as WcProductDraftDetail

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('AI upstream error', { status: 502 })),
    )

    const { step: step2 } = createFakeStep()
    await workflow.run(
      { payload: { draftId: created2.id } } as WorkflowEvent<{ draftId: number }>,
      step2,
    )

    const failedRes = await authedRequest(`/api/automation/products/drafts/${created2.id}`)
    const failedDetail = (await failedRes.json()) as WcProductDraftDetail
    expect(failedDetail.status).toBe('FAILED')
    expect(failedDetail.errorMessage).toBeTruthy()
  })

  it('WcProductWorkflow eliminates DEEBOT T30C Gen 2 defects: upgrades short H1, injects verified site links & TOC, strips [...] placeholders & fake links, and deduplicates image ALTs', async () => {
    const { env, authedRequest } = await setupProductsTest()

    const createRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'DEEBOT T30C Gen 2',
        sourceUrl: 'https://cellphones.com.vn/robot-hut-bui-ecovacs-deebot-t30c-gen-2.html',
        sourceContent: 'Lực hút 25.000Pa, chống rối ZeroTangle 3.0, trạm OMNI giặt nóng 75°C.',
        specs: [
          { name: 'Thương hiệu', value: 'Ecovacs' },
          { name: 'Lực hút tối đa', value: '25.000 Pa' },
          { name: 'Nhiệt độ nước giặt giẻ', value: '75°C' },
        ],
        selectedImages: [
          { sourceUrl: 'https://cdn.vendor.vn/t30c-1.jpg', altText: 'DEEBOT T30C Gen 2', isFeatured: true },
          { sourceUrl: 'https://cdn.vendor.vn/t30c-2.jpg', altText: 'DEEBOT T30C Gen 2', isFeatured: false },
          { sourceUrl: 'https://cdn.vendor.vn/t30c-3.jpg', altText: 'DEEBOT T30C Gen 2', isFeatured: false },
          { sourceUrl: 'https://cdn.vendor.vn/t30c-4.jpg', altText: 'DEEBOT T30C Gen 2', isFeatured: false },
        ],
        competitorPrices: [
          {
            id: 'c1',
            title: 'DEEBOT T30C Gen 2',
            source: 'CellphoneS',
            link: 'https://cellphones.com.vn/robot-hut-bui-ecovacs-deebot-t30c-gen-2.html',
            price: 10_890_000,
            rawPrice: '10.890.000 ₫',
            included: true,
          },
        ],
        regularPrice: 12_990_000,
        salePrice: 10_890_000,
        categoryIds: [145, 268],
      }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as WcProductDraftDetail

    let capturedAiUserContent = ''
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/wp-json/wp/v2/product_cat')) {
          return new Response(
            JSON.stringify([
              { id: 268, name: 'Robot hút bụi lau nhà Ecovacs', link: 'https://ihomestore.vn/robot-hut-bui-ecovacs/' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/wp-json/wc/v3/products?')) {
          return new Response(
            JSON.stringify([
              {
                id: 25922859,
                name: 'Ecovacs Deebot T30C Max Omni',
                permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-ecovacs-deebot-t30c-max-omni-chinh-hang/',
                status: 'publish',
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/wp-json/wp/v2/pages?')) {
          return new Response(
            JSON.stringify([
              {
                id: 1596,
                slug: 'chinh-sach-bao-hanh',
                title: { rendered: 'Chính sách bảo hành chính hãng' },
                link: 'https://ihomestore.vn/chinh-sach-bao-hanh/',
              },
              {
                id: 25909642,
                slug: 'he-thong-cua-hang',
                title: { rendered: 'Hệ thống showroom iHome Store' },
                link: 'https://ihomestore.vn/he-thong-cua-hang/',
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('ai.example.test')) {
          const parsedReq = JSON.parse(String(init?.body || '{}')) as {
            messages?: Array<{ role: string; content: string }>
          }
          capturedAiUserContent = parsedReq.messages?.find((m) => m.role === 'user')?.content || ''
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      productTitle: 'Robot hút bụi lau nhà Ecovacs DEEBOT T30C Gen 2',
                      shortDescriptionHtml: '<ul><li>Lực hút 25.000Pa, chống rối ZeroTangle 3.0</li></ul>',
                      descriptionHtml: [
                        '<p><strong>DEEBOT T30C Gen 2</strong> là mẫu robot mới từ <a href="https://www.ecovacs.com/">Ecovacs</a> kết hợp lực hút 25.000Pa và trạm OMNI tự động.</p>',
                        '<h2>Tổng quan về DEEBOT T30C Gen 2</h2>',
                        '<p>Phiên bản nâng cấp đáng chú ý trong tầm giá 10 triệu.</p>',
                        '<p><em>[Gợi ý ảnh: Robot và trạm OMNI với hai màu | Alt text: DEEBOT T30C Gen 2]</em></p>',
                        '<h2>5 điểm nổi bật khi dùng thực tế</h2>',
                        '<p>Xem thêm <a href="https://ihomestore.vn/link-ao-khong-ton-tai/">danh mục tự bịa</a> để so sánh.</p>',
                        '<h2>Giá bán và bảo hành</h2>',
                        '<p>[Cần bổ sung: thời hạn bảo hành, phạm vi bảo hành áp dụng tại iHome Store.]</p>',
                        '<h2>Câu hỏi thường gặp về DEEBOT T30C Gen 2</h2>',
                        '<h3>Máy có hút và lau đồng thời không?</h3><p>Có hỗ trợ đầy đủ 4 chế độ.</p>',
                        '<p><em>[Internal Link: Tham khảo robot Ecovacs -> Trang thương hiệu trên ihomestore.vn]</em></p>',
                      ].join('\n'),
                      specs: [
                        { name: 'Thương hiệu', value: 'Ecovacs' },
                        { name: 'Lực hút tối đa', value: '25.000 Pa' },
                        { name: 'Nhiệt độ nước giặt giẻ', value: '75°C' },
                      ],
                      imageAlts: [
                        'Robot hút bụi lau nhà Ecovacs DEEBOT T30C Gen 2 cùng trạm sạc OMNI',
                        'Hệ thống chổi chống rối ZeroTangle 3.0 trên DEEBOT T30C Gen 2',
                      ],
                      focusKeyword: 'DEEBOT T30C Gen 2',
                      seoTitle: 'DEEBOT T30C Gen 2 Chính Hãng: Hút 25.000Pa | iHome Store',
                      metaDescription:
                        'Mua Ecovacs DEEBOT T30C Gen 2 chính hãng tại iHome Store: lực hút 25.000Pa, chống rối ZeroTangle 3.0, trạm OMNI giặt nóng 75°C và giao lắp tận nơi.',
                      seoKeywords: ['Ecovacs DEEBOT T30C Gen 2', 'robot hút bụi lau nhà Ecovacs'],
                      slug: 'deebot-t30c-gen-2',
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response('Not found', { status: 404 })
      }),
    )

    const workflow = new WcProductWorkflow({} as never, env)
    const { step } = createFakeStep()
    await workflow.run(
      { payload: { draftId: created.id } } as WorkflowEvent<{ draftId: number }>,
      step,
    )

    // Verify AI received verified internal & external links in user prompt
    expect(capturedAiUserContent).toContain('LIÊN KẾT ĐÃ XÁC THỰC')
    expect(capturedAiUserContent).toContain('https://ihomestore.vn/robot-hut-bui-ecovacs/')
    expect(capturedAiUserContent).toContain('https://ihomestore.vn/chinh-sach-bao-hanh/')
    expect(capturedAiUserContent).toContain('https://www.ecovacs.com/')

    const detail = (await (await authedRequest(`/api/automation/products/drafts/${created.id}`)).json()) as WcProductDraftDetail
    expect(detail.status).toBe('READY')

    // 1. Short H1 upgraded to commercial H1 containing focusKeyword verbatim
    expect(detail.name).toBe('Robot hút bụi lau nhà Ecovacs DEEBOT T30C Gen 2')
    expect(detail.name.toLowerCase()).toContain(detail.focusKeyword.toLowerCase())

    // 2. All bracket placeholders completely stripped
    expect(detail.descriptionHtml).not.toMatch(/\[Gợi ý ảnh/i)
    expect(detail.descriptionHtml).not.toMatch(/\[Cần bổ sung/i)
    expect(detail.descriptionHtml).not.toMatch(/\[Internal Link/i)

    // 3. Hallucinated internal URL unwrapped, verified internal links + external link present
    expect(detail.descriptionHtml).not.toContain('https://ihomestore.vn/link-ao-khong-ton-tai/')
    expect(detail.descriptionHtml).toContain('danh mục tự bịa')
    expect(detail.descriptionHtml).toContain('https://ihomestore.vn/robot-hut-bui-ecovacs/')
    expect(detail.descriptionHtml).toContain('https://ihomestore.vn/chinh-sach-bao-hanh/')
    expect(detail.descriptionHtml).toContain('https://www.ecovacs.com/')

    // 4. Rank Math TOC block injected + H2 headings carry matching id attributes
    expect(detail.descriptionHtml).toContain('wp-block-rank-math-toc-block')
    expect(detail.descriptionHtml).toMatch(/<h2\s+id="[^"]+">/i)

    // 5. All 4 selectedImages have distinct Vietnamese ALT texts (no repeated bare "DEEBOT T30C Gen 2")
    const alts = detail.selectedImages.map((img) => (img.altText || '').trim())
    expect(alts).toHaveLength(4)
    expect(new Set(alts.map((a) => a.toLowerCase())).size).toBe(4)
    expect(alts[0]).toBe('Robot hút bụi lau nhà Ecovacs DEEBOT T30C Gen 2 cùng trạm sạc OMNI')
  })

  it('supports GET /drafts, PATCH /drafts/:id, POST /drafts/:id/regenerate, DELETE /drafts/:id and rejects 409 while GENERATING', async () => {
    const { sqlite, authedRequest, workflowCalls } = await setupProductsTest()

    const createRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Ecovacs Deebot X5 Pro',
        sourceContent: 'Mô tả ban đầu.',
      }),
    })
    const created = (await createRes.json()) as WcProductDraftDetail

    // Force status to READY for editing
    sqlite.prepare(`UPDATE wc_product_drafts SET status = 'READY', description_html = '<p>Nội dung</p>' WHERE id = ?`).run(created.id)

    // List drafts
    const listRes = await authedRequest('/api/automation/products/drafts?siteId=1&status=READY')
    expect(listRes.status).toBe(200)
    const list = (await listRes.json()) as WcProductDraftListItem[]
    expect(list.length).toBe(1)
    expect(list[0].id).toBe(created.id)

    // PATCH draft
    const patchRes = await authedRequest(`/api/automation/products/drafts/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Ecovacs Deebot X5 Pro Omni',
        sku: 'ECO-X5-PRO',
        regularPrice: 21_000_000,
        salePrice: 19_500_000,
        stockStatus: 'outofstock',
        insertInlineImages: false,
        slug: 'ecovacs-deebot-x5-pro-omni',
        focusKeyword: 'Ecovacs Deebot X5 Pro Omni',
      }),
    })
    expect(patchRes.status).toBe(200)
    const patched = (await patchRes.json()) as WcProductDraftDetail
    expect(patched.name).toBe('Ecovacs Deebot X5 Pro Omni')
    expect(patched.sku).toBe('ECO-X5-PRO')
    expect(patched.stockStatus).toBe('outofstock')
    expect(patched.insertInlineImages).toBe(false)

    // Regenerate draft
    const regenRes = await authedRequest(`/api/automation/products/drafts/${created.id}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({
        instruction: 'Nhấn mạnh tính năng tự nâng giẻ lau 15mm.',
      }),
    })
    expect(regenRes.status).toBe(200)
    const regenerated = (await regenRes.json()) as WcProductDraftDetail
    expect(regenerated.status).toBe('QUEUED')
    expect(regenerated.regenerateInstruction).toBe('Nhấn mạnh tính năng tự nâng giẻ lau 15mm.')
    expect(workflowCalls).toHaveLength(2)

    // Force GENERATING -> PATCH, regenerate, DELETE must return 409
    sqlite.prepare(`UPDATE wc_product_drafts SET status = 'GENERATING' WHERE id = ?`).run(created.id)
    expect((await authedRequest(`/api/automation/products/drafts/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Should fail' }),
    })).status).toBe(409)
    expect((await authedRequest(`/api/automation/products/drafts/${created.id}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ instruction: 'Nope' }),
    })).status).toBe(409)
    expect((await authedRequest(`/api/automation/products/drafts/${created.id}`, {
      method: 'DELETE',
    })).status).toBe(409)

    // Force FAILED -> DELETE succeeds
    sqlite.prepare(`UPDATE wc_product_drafts SET status = 'FAILED' WHERE id = ?`).run(created.id)
    const delRes = await authedRequest(`/api/automation/products/drafts/${created.id}`, {
      method: 'DELETE',
    })
    expect(delRes.status).toBe(200)
    expect(await delRes.json()).toEqual({ deleted: true, id: created.id })
  })

  it('POST /drafts/:id/publish validates credentials, rolls back on WC 409 conflict, publishes with WP Media + inline images + Rank Math MCP, and reuses wpMediaId on re-publish PUT', async () => {
    const { sqlite, authedRequest } = await setupProductsTest()

    // 1. Missing WC credentials -> 400 before locking
    const noWcCreate = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 2,
        name: 'Sản phẩm thiếu WC',
        sourceContent: 'Mô tả',
      }),
    })
    const noWcDraft = (await noWcCreate.json()) as WcProductDraftDetail
    sqlite.prepare(`UPDATE wc_product_drafts SET status = 'READY', description_html = '<p>Mô tả</p>' WHERE id = ?`).run(noWcDraft.id)

    const noWcPub = await authedRequest(`/api/automation/products/drafts/${noWcDraft.id}/publish`, {
      method: 'POST',
      body: JSON.stringify({ status: 'DRAFT' }),
    })
    expect(noWcPub.status).toBe(400)
    const afterNoWc = sqlite.prepare(`SELECT status FROM wc_product_drafts WHERE id = ?`).get(noWcDraft.id) as { status: string }
    expect(afterNoWc.status).toBe('READY')

    // 2. Full draft on site 1
    const createRes = await authedRequest('/api/automation/products/drafts', {
      method: 'POST',
      body: JSON.stringify({
        siteId: 1,
        name: 'Roborock Qrevo Curv',
        sourceContent: 'Nội dung nguồn',
        specs: [{ name: 'Lực hút', value: '18.500Pa' }],
        selectedImages: [
          { sourceUrl: 'https://cdn.vendor.vn/main.jpg', altText: 'Ảnh chính Qrevo Curv', isFeatured: true },
          { sourceUrl: 'https://cdn.vendor.vn/gallery.jpg', altText: 'Ảnh phụ Qrevo Curv', isFeatured: false },
        ],
        regularPrice: 19_900_000,
        salePrice: 18_500_000,
        sku: 'RR-QREVO-CURV',
        categoryIds: [12],
        insertInlineImages: true,
      }),
    })
    const draft = (await createRes.json()) as WcProductDraftDetail
    sqlite.prepare(`
      UPDATE wc_product_drafts
      SET status = 'READY',
          short_description_html = '<p>Tóm tắt sản phẩm</p>',
          description_html = '<h2>Thiết kế</h2><p>Thiết kế hiện đại.</p><h2>Thông số</h2><table><tr><th>Lực hút</th><td>18.500Pa</td></tr></table>',
          specs_json = '[{"name":"Lực hút","value":"18.500Pa"}]',
          slug = 'roborock-qrevo-curv',
          focus_keyword = 'Roborock Qrevo Curv',
          seo_title = 'Roborock Qrevo Curv Chính Hãng | iHome Store',
          meta_description = 'Mua Roborock Qrevo Curv chính hãng lực hút 18.500Pa tại iHome Store, bảo hành uy tín.'
      WHERE id = ?
    `).run(draft.id)

    // 2a. WC 409 slug conflict -> rolls back status to READY and records error_message
    let mediaUploadCount = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.startsWith('https://cdn.vendor.vn/')) {
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          })
        }
        if (url.endsWith('/wp-json/wp/v2/media')) {
          mediaUploadCount += 1
          return new Response(
            JSON.stringify({
              id: 500 + mediaUploadCount,
              source_url: `https://ihomestore.vn/wp-content/uploads/roborock-${mediaUploadCount}.jpg`,
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/wp-json/wp/v2/media/')) {
          return new Response(JSON.stringify({ id: 501 }), { status: 200 })
        }
        if (url.includes('/wp-json/wc/v3/products?slug=')) {
          return new Response(JSON.stringify([{ id: 999 }]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        throw new Error(`Unexpected fetch: ${init?.method || 'GET'} ${url}`)
      }),
    )

    const conflictRes = await authedRequest(`/api/automation/products/drafts/${draft.id}/publish`, {
      method: 'POST',
      body: JSON.stringify({ status: 'DRAFT' }),
    })
    expect(conflictRes.status).toBe(409)
    expect(mediaUploadCount).toBe(2)
    const afterConflict = sqlite.prepare(`SELECT status, error_message FROM wc_product_drafts WHERE id = ?`).get(draft.id) as {
      status: string
      error_message: string | null
    }
    expect(afterConflict.status).toBe('READY')
    expect(afterConflict.error_message).toContain('Slug')

    // Verify uploaded wpMediaIds were persisted despite 409 rollback
    const draftAfterConflict = (await (await authedRequest(`/api/automation/products/drafts/${draft.id}`)).json()) as WcProductDraftDetail
    expect(draftAfterConflict.selectedImages[0]?.wpMediaId).toBe(501)
    expect(draftAfterConflict.selectedImages[1]?.wpMediaId).toBe(502)

    // 2b. Retry publish after 409 -> MUST reuse persisted wpMediaIds (501 & 502) without duplicate uploads!
    mediaUploadCount = 0
    const wcRequests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = []
    let mcpSynced = false

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = (init?.method || 'GET').toUpperCase()
        if (url.startsWith('https://cdn.vendor.vn/')) {
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          })
        }
        if (url.endsWith('/wp-json/wp/v2/media')) {
          mediaUploadCount += 1
          return new Response(
            JSON.stringify({
              id: 700 + mediaUploadCount,
              source_url: `https://ihomestore.vn/wp-content/uploads/roborock-qrevo-curv-${mediaUploadCount}.jpg`,
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/wp-json/wp/v2/media/')) {
          return new Response(JSON.stringify({ id: 701 }), { status: 200 })
        }
        if (url.includes('/wp-json/wc/v3/products?')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.includes('/wp-json/wc/v3/products')) {
          const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
          wcRequests.push({ method, url, body: parsedBody })
          return new Response(
            JSON.stringify({
              id: 888,
              permalink: 'https://ihomestore.vn/san-pham/roborock-qrevo-curv/',
              status: parsedBody?.status || 'draft',
            }),
            { status: method === 'POST' ? 201 : 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/wp-json/mcp/')) {
          const body = JSON.parse(String(init?.body || '{}')) as { method?: string }
          if (body.method === 'initialize') {
            return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26' } }), {
              status: 200,
              headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-123' },
            })
          }
          mcpSynced = true
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              result: { content: [{ type: 'text', text: JSON.stringify({ success: true, data: { updated: true } }) }] },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`)
      }),
    )

    const pubRes = await authedRequest(`/api/automation/products/drafts/${draft.id}/publish`, {
      method: 'POST',
      body: JSON.stringify({ status: 'DRAFT' }),
    })
    expect(pubRes.status).toBe(200)
    const published = (await pubRes.json()) as WcProductDraftDetail
    expect(published.status).toBe('PUBLISHED')
    expect(published.wcProductId).toBe(888)
    expect(published.wcProductUrl).toBe('https://ihomestore.vn/san-pham/roborock-qrevo-curv/')
    expect(published.wcStatus).toBe('draft')
    expect(mediaUploadCount).toBe(0) // Reused 501 & 502 persisted from failed 409 attempt!
    expect(mcpSynced).toBe(true)
    expect(wcRequests).toHaveLength(1)
    expect(wcRequests[0].method).toBe('POST')
    expect(String(wcRequests[0].body?.description)).toContain('wp-block-image')
    expect(published.selectedImages[0]?.wpMediaId).toBe(501)
    expect(published.selectedImages[1]?.wpMediaId).toBe(502)

    // 2c. Re-publish (update existing product via PUT to live 'publish') -> MUST reuse existing wpMediaId
    const repubRes = await authedRequest(`/api/automation/products/drafts/${draft.id}/publish`, {
      method: 'POST',
      body: JSON.stringify({ status: 'PUBLISH' }),
    })
    expect(repubRes.status).toBe(200)
    const republished = (await repubRes.json()) as WcProductDraftDetail
    expect(republished.wcStatus).toBe('publish')
    expect(mediaUploadCount).toBe(0) // Still 0! No duplicate uploads!
    expect(wcRequests).toHaveLength(2)
    expect(wcRequests[1].method).toBe('PUT')
    expect(wcRequests[1].url).toContain('/wp-json/wc/v3/products/888')
    expect(wcRequests[1].body?.status).toBe('publish')

    // 2d. Re-publish live product with empty body {} -> MUST preserve 'publish' status instead of reverting to 'draft'
    const repubDefaultRes = await authedRequest(`/api/automation/products/drafts/${draft.id}/publish`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    expect(repubDefaultRes.status).toBe(200)
    const repubDefault = (await repubDefaultRes.json()) as WcProductDraftDetail
    expect(repubDefault.wcStatus).toBe('publish')
    expect(wcRequests).toHaveLength(3)
    expect(wcRequests[2].method).toBe('PUT')
    expect(wcRequests[2].body?.status).toBe('publish')
  })
})
