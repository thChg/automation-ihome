import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveIntegration } from '../src/integrations/service'
import type { CloudflareEnv } from '../src/lib/types'
import { scanMarketPrices } from '../src/pricing/engine'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database, overrides: Partial<CloudflareEnv> = {}): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: { create: async () => ({ id: 'wf-draft' }) },
    WC_PRODUCT_WORKFLOW: { create: async () => ({ id: 'wf-wc-product' }) },
    PRICE_MONITOR_WORKFLOW: { create: async () => ({ id: 'wf-price-monitor' }) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    SERPER_API_KEY: 'test-serper-key',
    ...overrides,
  } as unknown as CloudflareEnv
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('scanMarketPrices — 4-step hybrid engine', () => {
  it('handles Serper /shopping items with empty link, maps VN aliases, excludes own store & marketplaces & foreign stores', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(
          JSON.stringify({
            shopping: [
              { title: 'Ecovacs T90 Pro Omni Chính Hãng', source: 'Điện máy XANH', price: '18.490.000 ₫', link: '' },
              { title: 'Ecovacs T90 Pro Omni', source: 'iHome Store', price: '16.290.000 ₫', link: '' },
              { title: 'Ecovacs T90 Pro Omni', source: 'Shopee', price: '15.990.000 ₫', link: '' },
              { title: 'Ecovacs T90 Pro Omni', source: 'Ecovacs Middle East', price: '22.739.215 ₫', link: 'https://google.com/url?q=x' },
              { title: 'Ecovacs T90 Pro Omni', source: 'Điện Máy Chợ Lớn', price: '17.990.000 ₫', link: '' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const result = await scanMarketPrices(env, {
      productName: 'Ecovacs T90 Pro Omni',
      ownDomain: 'ihomestore.vn',
      ownBrandName: 'iHome Store',
      preferredDomains: ['dienmayxanh.com', 'cellphones.com.vn'],
      scanMode: 'SHOPPING_ONLY',
      excludeMarketplaces: true,
      useAiFilter: false,
    })

    expect(result.scanMode).toBe('SHOPPING_ONLY')
    expect(result.competitorStatuses).toHaveLength(2)

    const dmxStatus = result.competitorStatuses.find((s) => s.domain === 'dienmayxanh.com')
    expect(dmxStatus?.status).toBe('FOUND_SHOPPING')
    expect(dmxStatus?.price).toBe(18_490_000)

    const cpsStatus = result.competitorStatuses.find((s) => s.domain === 'cellphones.com.vn')
    expect(cpsStatus?.status).toBe('NOT_FOUND')

    const ownItem = result.items.find((i) => i.source === 'iHome Store')
    expect(ownItem?.included).toBe(false)

    const shopeeItem = result.items.find((i) => i.source === 'Shopee')
    expect(shopeeItem?.isMarketplace).toBe(true)
    expect(shopeeItem?.included).toBe(false)

    const foreignItem = result.items.find((i) => i.source === 'Ecovacs Middle East')
    expect(foreignItem?.variantClassification).toBe('foreign_store')
    expect(foreignItem?.included).toBe(false)

    expect(result.lowestValidPrice).toBe(17_990_000)
    expect(result.highestValidPrice).toBe(18_490_000)
    expect(result.marketMedianPrice).toBe(18_240_000)
  })

  it('batches site: discovery queries in groups of 3 for ALL 12 configured domains (no 8-domain cutoff)', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)
    const twelveDomains = [
      'd1.vn', 'd2.vn', 'd3.vn', 'd4.vn', 'd5.vn', 'd6.vn',
      'd7.vn', 'd8.vn', 'd9.vn', 'd10.vn', 'd11.vn', 'd12.vn',
    ]
    const searchQueries: string[] = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(JSON.stringify({ shopping: [] }), { status: 200 })
      }
      if (url === 'https://google.serper.dev/search') {
        const body = JSON.parse(String(init?.body || '{}')) as { q?: string }
        searchQueries.push(body.q ?? '')
        return new Response(JSON.stringify({ organic: [] }), { status: 200 })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const result = await scanMarketPrices(env, {
      productName: 'Ecovacs T90 Pro Omni',
      preferredDomains: twelveDomains,
      scanMode: 'DEEP',
      useAiFilter: false,
    })

    expect(result.competitorStatuses).toHaveLength(12)
    expect(searchQueries.length).toBe(4)
    expect(searchQueries.some((q) => q.includes('site:d9.vn'))).toBe(true)
    expect(searchQueries.some((q) => q.includes('site:d12.vn'))).toBe(true)
  })

  it('uses savedLinks directly without issuing site: discovery queries for those domains', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)
    const searchQueries: string[] = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(JSON.stringify({ shopping: [] }), { status: 200 })
      }
      if (url === 'https://google.serper.dev/search') {
        const body = JSON.parse(String(init?.body || '{}')) as { q?: string }
        searchQueries.push(body.q ?? '')
        return new Response(JSON.stringify({ organic: [] }), { status: 200 })
      }
      if (url === 'https://cellphones.com.vn/ecovacs-t90.html') {
        return new Response(
          `<script type="application/ld+json">{"@type":"Product","name":"T90","offers":{"@type":"Offer","price":13890000,"priceCurrency":"VND"}}</script>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const result = await scanMarketPrices(env, {
      productName: 'Ecovacs T90 Pro Omni',
      preferredDomains: ['cellphones.com.vn'],
      savedLinks: [
        {
          domain: 'cellphones.com.vn',
          url: 'https://cellphones.com.vn/ecovacs-t90.html',
          source: 'MANUAL',
        },
      ],
      scanMode: 'DEEP',
      useAiFilter: false,
    })

    expect(searchQueries).toHaveLength(0)
    expect(result.competitorStatuses[0]).toMatchObject({
      domain: 'cellphones.com.vn',
      status: 'FOUND_DIRECT',
      price: 13_890_000,
      extractionSource: 'json-ld',
      linkSource: 'MANUAL',
    })
  })

  it('falls back to Layer 2 AI HTML extraction when structured parsers return null', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { AI_API_KEY: 'test-ai-key', AI_BASE_URL: 'https://ai.example/v1' })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(JSON.stringify({ shopping: [] }), { status: 200 })
      }
      if (url === 'https://xlap.vn/ecovacs-t90') {
        return new Response(
          `<html><head><title>Ecovacs T90 Pro Omni - Xlap</title></head><body><h1>Ecovacs T90 Pro Omni</h1><p>${'Mô tả sản phẩm chi tiết '.repeat(35)}Giá khuyến mãi hôm nay chỉ 13.890.000₫, giá niêm yết 28.900.000₫. Còn hàng.</p></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      if (url === 'https://ai.example/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    salePrice: 13_890_000,
                    regularPrice: 28_900_000,
                    inStock: true,
                    matchedTarget: true,
                    variantNote: 'Bản tiêu chuẩn',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const result = await scanMarketPrices(env, {
      productName: 'Ecovacs T90 Pro Omni',
      preferredDomains: ['xlap.vn'],
      savedLinks: [{ domain: 'xlap.vn', url: 'https://xlap.vn/ecovacs-t90', source: 'MANUAL' }],
      scanMode: 'SHOPPING_ONLY',
      useAiFilter: false,
    })

    expect(result.competitorStatuses[0]).toMatchObject({
      domain: 'xlap.vn',
      status: 'FOUND_DIRECT',
      price: 13_890_000,
      regularPrice: 28_900_000,
      extractionSource: 'ai-html',
    })
  })

  it('falls back to Layer 3 Cloudflare Browser Rendering on HTTP 403 and marks BLOCKED when unconfigured', async () => {
    const { db } = createTestD1()
    const envWithBr = makeEnv(db, {
      AI_API_KEY: 'test-ai-key',
      AI_BASE_URL: 'https://ai.example/v1',
    })
    await saveIntegration(
      envWithBr,
      1,
      'BROWSER_RENDERING',
      'CF BR',
      { accountId: 'acc1234567890123', tokenHint: 'tok...1111' },
      { accountId: 'acc1234567890123', apiToken: 'tok-br-1111' },
    )

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(JSON.stringify({ shopping: [] }), { status: 200 })
      }
      if (url === 'https://cellphones.com.vn/t90.html') {
        return new Response('Forbidden', { status: 403 })
      }
      if (url.includes('/browser-rendering/markdown')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: '# Ecovacs T90 Pro Omni\nGiá bán: 13.890.000 ₫\nGiá niêm yết: 28.900.000 ₫',
          }),
          { status: 200 },
        )
      }
      if (url === 'https://ai.example/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    salePrice: 13_890_000,
                    regularPrice: 28_900_000,
                    inStock: true,
                    matchedTarget: true,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const brResult = await scanMarketPrices(envWithBr, {
      productName: 'Ecovacs T90 Pro Omni',
      preferredDomains: ['cellphones.com.vn'],
      savedLinks: [
        { domain: 'cellphones.com.vn', url: 'https://cellphones.com.vn/t90.html', source: 'MANUAL' },
      ],
      scanMode: 'SHOPPING_ONLY',
      useAiFilter: false,
    })

    expect(brResult.competitorStatuses[0]).toMatchObject({
      domain: 'cellphones.com.vn',
      status: 'FOUND_BROWSER',
      price: 13_890_000,
      extractionSource: 'browser-ai',
    })

    // Without Browser Rendering configured -> graceful BLOCKED
    const { db: db2 } = createTestD1()
    const envNoBr = makeEnv(db2)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(JSON.stringify({ shopping: [] }), { status: 200 })
      }
      return new Response('Forbidden', { status: 403 })
    })

    const blockedResult = await scanMarketPrices(envNoBr, {
      productName: 'Ecovacs T90 Pro Omni',
      preferredDomains: ['cellphones.com.vn'],
      savedLinks: [
        { domain: 'cellphones.com.vn', url: 'https://cellphones.com.vn/t90.html', source: 'MANUAL' },
      ],
      scanMode: 'SHOPPING_ONLY',
      useAiFilter: false,
    })
    expect(blockedResult.competitorStatuses[0].status).toBe('BLOCKED')
  })

  it('excludes different_variant and wrong_model classified by AI from min/median calculations', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { AI_API_KEY: 'test-ai-key', AI_BASE_URL: 'https://ai.example/v1' })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/shopping') {
        return new Response(
          JSON.stringify({
            shopping: [
              { title: 'Ecovacs T90 Pro Omni Màu Đen', source: 'Viettel Store', price: '13.990.000 ₫', link: '' },
              { title: 'Ecovacs T90 Pro Omni with Auto Refill And Drain', source: 'Điện máy XANH', price: '18.490.000 ₫', link: '' },
              { title: 'Ecovacs T90s Pro Omni', source: 'Ecovacs Mall', price: '17.500.000 ₫', link: '' },
            ],
          }),
          { status: 200 },
        )
      }
      if (url === 'https://ai.example/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    classifications: [
                      { id: 'shop-1', classification: 'exact_match' },
                      { id: 'shop-2', classification: 'different_variant', reason: 'Bản tự động cấp xả nước' },
                      { id: 'shop-3', classification: 'wrong_model', reason: 'Khác model (T90s)' },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const result = await scanMarketPrices(env, {
      productName: 'Ecovacs T90 Pro Omni',
      preferredDomains: [],
      scanMode: 'SHOPPING_ONLY',
      useAiFilter: true,
    })

    const included = result.items.filter((i) => i.included)
    expect(included).toHaveLength(1)
    expect(included[0].price).toBe(13_990_000)
    expect(result.lowestValidPrice).toBe(13_990_000)
    expect(result.marketMedianPrice).toBe(13_990_000)
    expect(result.items.find((i) => i.price === 18_490_000)?.variantClassification).toBe(
      'different_variant',
    )
    expect(result.items.find((i) => i.price === 17_500_000)?.variantClassification).toBe(
      'wrong_model',
    )
  })
})
