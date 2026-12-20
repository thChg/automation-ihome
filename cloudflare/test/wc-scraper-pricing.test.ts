import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveIntegration } from '../src/integrations/service'
import {
  extractPriceFromProductHtml,
  parseVndPrice,
  searchGoogleShoppingPrices,
} from '../src/products/pricing'
import { scrapeProductSourceUrl } from '../src/products/scraper'
import type { CloudflareEnv } from '../src/lib/types'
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
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    ...overrides,
  } as unknown as CloudflareEnv
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('scrapeProductSourceUrl', () => {
  it('blocks SSRF URLs (localhost, 127.0.0.1, private IPs) before fetching', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    for (const badUrl of [
      'http://localhost/product',
      'http://127.0.0.1:8080/product',
      'http://10.0.0.5/internal',
      'http://192.168.1.1/admin',
      'http://169.254.169.254/latest/meta-data/',
    ]) {
      await expect(scrapeProductSourceUrl(badUrl)).rejects.toSatisfy(
        (err: unknown) => err instanceof HTTPException && err.status === 400,
      )
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('blocks 302 redirect to private IP (SSRF redirect bypass)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1/secret' },
      }),
    )

    await expect(scrapeProductSourceUrl('https://dreame.vn/products/x40-ultra')).rejects.toSatisfy(
      (err: unknown) => err instanceof HTTPException && err.status === 400,
    )
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('rejects non-HTML binary responses cleanly with HTTPException(400)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      }),
    )

    await expect(scrapeProductSourceUrl('https://dreame.vn/brochure.pdf')).rejects.toSatisfy(
      (err: unknown) => err instanceof HTTPException && err.status === 400,
    )
  })

  it('extracts JSON-LD Product data, table & dl specs, resolved images without junk, and clean text', async () => {
    const html = `<!doctype html>
<html lang="vi">
<head>
  <title>Fallback Title | Dreame</title>
  <meta property="og:title" content="OG Title Dreame X40" />
  <meta property="og:image" content="/media/og-x40.webp" />
  <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Product",
          "name": "Robot hút bụi Dreame X40 Ultra &amp; Trạm sạc",
          "image": [
            "/images/x40-hero.jpg",
            { "@type": "ImageObject", "url": "https://cdn.dreame.vn/x40-side.png" }
          ],
          "offers": {
            "@type": "Offer",
            "price": "24.990.000",
            "priceCurrency": "VND"
          },
          "additionalProperty": [
            { "@type": "PropertyValue", "name": "Lực hút", "value": "12.000 Pa" },
            { "@type": "PropertyValue", "name": "Dung lượng pin", "value": "6.400 mAh" }
          ]
        }
      ]
    }
  </script>
  <style>.hidden { display: none; }</style>
</head>
<body>
  <header><nav><a href="/">Trang chủ</a><a href="/san-pham">Sản phẩm</a></nav></header>
  <main>
    <h1>Dreame X40 Ultra Heading</h1>
    <!-- hidden comment should be stripped -->
    <p>Robot hút bụi lau nhà thông minh thế hệ mới với công nghệ vươn giẻ MopExtend.</p>
    <p>Tự động giặt giẻ bằng nước nóng 70 độ C và sấy khô khí nóng.</p>
    <img src="/images/x40-detail.jpg" alt="Cận cảnh Dreame X40 Ultra" />
    <img data-src="images/x40-dock.webp" alt="Trạm sạc đa năng" />
    <img srcset="/images/x40-small.jpg 400w, /images/x40-large.jpg 1200w" alt="Ảnh độ phân giải cao" />
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Tracking" />
    <img src="/assets/logo.png" alt="Site Logo" />
    <img src="/assets/icon-cart.svg" alt="Cart Icon" />
    <img src="/assets/pixel.png" width="1" height="1" alt="Pixel" />
    <table>
      <tr><th>Thông số</th><th>Giá trị</th></tr>
      <tr><th>Lực hút:</th><td>12.000 Pa (duplicate)</td></tr>
      <tr><th>Độ ồn</th><td>63 dB</td></tr>
      <tr><td>Dung tích hộp bụi</td><td>300 ml</td></tr>
    </table>
    <dl>
      <dt>Thương hiệu</dt>
      <dd>Dreame</dd>
      <dt>Bảo hành</dt>
      <dd>24 tháng chính hãng</dd>
    </dl>
  </main>
  <footer>Bản quyền thuộc về Dreame</footer>
  <script>console.log('should not appear in content')</script>
</body>
</html>`

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    )

    const result = await scrapeProductSourceUrl('https://dreame.vn/products/x40-ultra')

    expect(result.sourceUrl).toBe('https://dreame.vn/products/x40-ultra')
    expect(result.title).toBe('Robot hút bụi Dreame X40 Ultra & Trạm sạc')
    expect(result.detectedPrice).toBe(24_990_000)

    // Specs extracted from JSON-LD, table, dl and deduplicated by normalized name
    expect(result.specs).toEqual(
      expect.arrayContaining([
        { name: 'Lực hút', value: '12.000 Pa' },
        { name: 'Dung lượng pin', value: '6.400 mAh' },
        { name: 'Độ ồn', value: '63 dB' },
        { name: 'Dung tích hộp bụi', value: '300 ml' },
        { name: 'Thương hiệu', value: 'Dreame' },
        { name: 'Bảo hành', value: '24 tháng chính hãng' },
      ]),
    )
    // Duplicate "Lực hút" from table should not appear twice
    expect(result.specs.filter((s) => s.name.toLowerCase().includes('lực hút'))).toHaveLength(1)

    // Resolved images, highest-res srcset, no junk/svg/data/logo/icon/1x1
    const imageUrls = result.images.map((i) => i.url)
    expect(imageUrls).toContain('https://dreame.vn/images/x40-hero.jpg')
    expect(imageUrls).toContain('https://cdn.dreame.vn/x40-side.png')
    expect(imageUrls).toContain('https://dreame.vn/media/og-x40.webp')
    expect(imageUrls).toContain('https://dreame.vn/images/x40-detail.jpg')
    expect(imageUrls).toContain('https://dreame.vn/products/images/x40-dock.webp')
    expect(imageUrls).toContain('https://dreame.vn/images/x40-large.jpg')
    expect(imageUrls.some((u) => u.startsWith('data:'))).toBe(false)
    expect(imageUrls.some((u) => u.includes('logo'))).toBe(false)
    expect(imageUrls.some((u) => u.includes('.svg'))).toBe(false)
    expect(imageUrls.some((u) => u.includes('pixel'))).toBe(false)

    // Clean text extraction strips script/style/nav/header/footer/comments
    expect(result.sourceContent).toContain('Robot hút bụi lau nhà thông minh thế hệ mới')
    expect(result.sourceContent).toContain('Tự động giặt giẻ bằng nước nóng 70 độ C')
    expect(result.sourceContent).not.toContain('should not appear in content')
    expect(result.sourceContent).not.toContain('display: none')
    expect(result.sourceContent).not.toContain('Trang chủ')
    expect(result.sourceContent).not.toContain('Bản quyền thuộc về Dreame')
    expect(result.sourceContent).not.toContain('hidden comment')
  })

  it('ignores non-VND JSON-LD offers (e.g. USD) so foreign prices are not treated as VND', async () => {
    const html = `<!doctype html>
<html>
<head>
  <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "Product",
      "name": "Dreame X40 Ultra Global",
      "offers": {
        "@type": "Offer",
        "price": "799",
        "priceCurrency": "USD"
      }
    }
  </script>
</head>
<body><h1>Dreame X40 Ultra Global</h1></body>
</html>`

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    )

    const result = await scrapeProductSourceUrl('https://global.dreametech.com/products/x40-ultra')
    expect(result.title).toBe('Dreame X40 Ultra Global')
    expect(result.detectedPrice).toBeNull()
  })
})

describe('parseVndPrice', () => {
  it('parses numbers and Vietnamese currency formats accurately', () => {
    expect(parseVndPrice('18.900.000 ₫')).toBe(18_900_000)
    expect(parseVndPrice('18,900,000 VNĐ')).toBe(18_900_000)
    expect(parseVndPrice('18.900.000đ')).toBe(18_900_000)
    expect(parseVndPrice('18.900.000 d')).toBe(18_900_000)
    expect(parseVndPrice('18900000')).toBe(18_900_000)
    expect(parseVndPrice(18_900_000)).toBe(18_900_000)
    expect(parseVndPrice('18.9 triệu')).toBe(18_900_000)
    expect(parseVndPrice('18,9tr')).toBe(18_900_000)
  })

  it('returns null for invalid, empty, zero, or negative values', () => {
    expect(parseVndPrice('')).toBeNull()
    expect(parseVndPrice('Miễn phí')).toBeNull()
    expect(parseVndPrice(null)).toBeNull()
    expect(parseVndPrice(undefined)).toBeNull()
    expect(parseVndPrice(0)).toBeNull()
    expect(parseVndPrice(-150_000)).toBeNull()
    expect(parseVndPrice('-150.000 ₫')).toBeNull()
  })
})

describe('extractPriceFromProductHtml', () => {
  it('extracts VND price and regularPrice from JSON-LD Product offers and ignores non-VND offers', () => {
    const htmlVnd = `<!doctype html><html><head>
      <script type="application/ld+json">{
        "@context": "https://schema.org",
        "@type": "Product",
        "name": "Dreame X40 Ultra",
        "offers": {
          "@type": "AggregateOffer",
          "priceCurrency": "VND",
          "lowPrice": "18900000",
          "highPrice": "22990000"
        }
      }</script>
    </head><body><h1>Dreame X40 Ultra</h1></body></html>`

    expect(extractPriceFromProductHtml(htmlVnd)).toEqual({
      price: 18_900_000,
      regularPrice: 22_990_000,
      source: 'json-ld',
    })

    const htmlUsd = `<!doctype html><html><head>
      <script type="application/ld+json">{
        "@type": "Product",
        "offers": { "@type": "Offer", "price": "799", "priceCurrency": "USD" }
      }</script>
    </head><body></body></html>`

    expect(extractPriceFromProductHtml(htmlUsd)).toBeNull()
  })

  it('falls back to product:price:amount / og:price:amount meta tags when JSON-LD is absent', () => {
    const htmlMeta = `<!doctype html><html><head>
      <meta property="product:price:currency" content="VND" />
      <meta property="product:price:amount" content="16.490.000" />
    </head><body></body></html>`

    expect(extractPriceFromProductHtml(htmlMeta)).toEqual({
      price: 16_490_000,
      source: 'meta',
    })

    const htmlMetaUsd = `<!doctype html><html><head>
      <meta property="product:price:currency" content="USD" />
      <meta property="product:price:amount" content="599" />
    </head><body></body></html>`

    expect(extractPriceFromProductHtml(htmlMetaUsd)).toBeNull()
  })
})

describe('searchGoogleShoppingPrices (Organic Search + Direct Page Scrape)', () => {
  it('throws HTTPException(400) when neither D1 SERPER integration nor env.SERPER_API_KEY is configured', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    await expect(
      searchGoogleShoppingPrices(env, { productName: 'Dreame X40 Ultra', useAiFilter: false }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
  })

  it('searches organic results via /search, scrapes live retailer JSON-LD/meta prices, falls back to snippet, skips social/review sites, and excludes own domain', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    await saveIntegration(
      env,
      1,
      'SERPER',
      'Serper.dev Search',
      { provider: 'serper', configured: true },
      { apiKey: 'serper-db-secret-key' },
    )

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

      if (url === 'https://google.serper.dev/search') {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Robot hút bụi Dreame X40 Ultra Chính Hãng - iHome Store',
                link: 'https://www.ihomestore.vn/san-pham/dreame-x40-ultra',
                snippet: 'Giá ưu đãi 18.500.000 ₫ tại iHome Store.',
              },
              {
                title: 'Đánh giá Dreame X40 Ultra sau 1 tháng dùng - YouTube',
                link: 'https://www.youtube.com/watch?v=abc123',
                snippet: 'Review chi tiết Dreame X40 Ultra.',
              },
              {
                title: 'Robot hút bụi lau nhà Dreame X40 Ultra | CellphoneS',
                link: 'https://cellphones.com.vn/robot-dreame-x40-ultra.html',
                snippet: 'Mua ngay Dreame X40 Ultra chính hãng giá tốt.',
              },
              {
                title: 'Robot hút bụi Dreame X40 Ultra Quốc Tế - Giga Digital',
                link: 'https://gigadigital.vn/dreame-x40-ultra',
                snippet: 'Giga Digital phân phối chính hãng.',
              },
              {
                title: 'Dreame X40 Ultra chính hãng VN - Điện Máy Xanh',
                link: 'https://www.dienmayxanh.com/dreame-x40-ultra',
                snippet: 'Dreame X40 Ultra giá 21.490.000₫, trả góp 0%.',
              },
              {
                title: 'Khăn lau thay thế cho Dreame X40 Ultra (bộ 4 chiếc)',
                link: 'https://phukien.vn/khan-lau-x40',
                snippet: 'Giá 120.000đ.',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      if (url === 'https://cellphones.com.vn/robot-dreame-x40-ultra.html') {
        return new Response(
          `<html><head><script type="application/ld+json">${JSON.stringify({
            '@type': 'Product',
            name: 'Dreame X40 Ultra',
            offers: {
              '@type': 'Offer',
              priceCurrency: 'VND',
              price: '18900000',
            },
          })}</script></head><body></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        )
      }

      if (url === 'https://gigadigital.vn/dreame-x40-ultra') {
        return new Response(
          `<html><head>
            <meta property="product:price:currency" content="VND" />
            <meta property="product:price:amount" content="19990000" />
          </head><body></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        )
      }

      if (url === 'https://www.dienmayxanh.com/dreame-x40-ultra') {
        // Simulate bot block -> must fall back to Serper snippet price
        return new Response('Forbidden', { status: 403 })
      }

      if (url === 'https://phukien.vn/khan-lau-x40') {
        return new Response('<html><body>Khăn lau 120.000đ</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }

      return new Response('Not found', { status: 404 })
    })

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Robot hút bụi Dreame X40 Ultra',
      ownDomain: 'https://www.ihomestore.vn/shop',
      useAiFilter: false,
    })

    const serperCall = fetchSpy.mock.calls.find(([reqUrl]) => reqUrl === 'https://google.serper.dev/search')
    expect(serperCall).toBeTruthy()
    expect((serperCall?.[1]?.headers as Record<string, string>)['X-API-KEY']).toBe('serper-db-secret-key')

    // YouTube must never be scraped
    expect(fetchSpy.mock.calls.some(([reqUrl]) => String(reqUrl).includes('youtube.com'))).toBe(false)

    expect(result.ownDomainExcluded).toBe('ihomestore.vn')
    expect(result.lowestValidPrice).toBe(18_900_000)
    expect(result.highestValidPrice).toBe(21_490_000)
    expect(result.suggestedSalePrice).toBe(18_900_000)
    expect(result.suggestedRegularPrice).toBe(21_490_000)

    const cellphones = result.items.find((i) => i.source === 'cellphones.com.vn')
    expect(cellphones?.included).toBe(true)
    expect(cellphones?.price).toBe(18_900_000)
    expect(cellphones?.extractionSource).toBe('json-ld')

    const giga = result.items.find((i) => i.source === 'gigadigital.vn')
    expect(giga?.included).toBe(true)
    expect(giga?.price).toBe(19_990_000)
    expect(giga?.extractionSource).toBe('meta')

    const dmx = result.items.find((i) => i.source === 'dienmayxanh.com')
    expect(dmx?.included).toBe(true)
    expect(dmx?.price).toBe(21_490_000)
    expect(dmx?.extractionSource).toBe('snippet')

    const ownItem = result.items.find((i) => i.source === 'ihomestore.vn')
    expect(ownItem?.included).toBe(false)
    expect(ownItem?.excludedReason).toContain('chính bạn')

    const accessoryItem = result.items.find((i) => i.title.includes('Khăn lau'))
    expect(accessoryItem?.included).toBe(false)
  })

  it('falls back to env.SERPER_API_KEY and uses referencePrice for suggestedRegularPrice when higher', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-env-fallback' })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/search') {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Roborock Q Revo S - MiVietnam',
                link: 'https://mivietnam.vn/roborock-q-revo-s',
                snippet: 'Giá bán 15.490.000 ₫ chính hãng.',
              },
              {
                title: 'Roborock Q Revo S Quốc Tế - Giga Digital',
                link: 'https://gigadigital.vn/roborock-q-revo-s',
                snippet: 'Chỉ 16.290.000 ₫ giao nhanh.',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Forbidden', { status: 403 })
    })

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Roborock Q Revo S',
      referencePrice: 17_990_000,
      useAiFilter: false,
    })

    const serperCall = fetchSpy.mock.calls.find(([reqUrl]) => reqUrl === 'https://google.serper.dev/search')
    expect((serperCall?.[1]?.headers as Record<string, string>)['X-API-KEY']).toBe('serper-env-fallback')

    expect(result.lowestValidPrice).toBe(15_490_000)
    expect(result.highestValidPrice).toBe(16_290_000)
    expect(result.suggestedSalePrice).toBe(15_490_000)
    expect(result.suggestedRegularPrice).toBe(17_990_000)
  })

  it('keeps legitimate prices when n <= 3 contains a high outlier (e.g. [18M, 19M, 50M])', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-test-key' })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/search') {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Dreame X40 Ultra Bản Tiêu Chuẩn',
                link: 'https://shopa.vn/x40',
                snippet: 'Giá 18.000.000 ₫.',
              },
              {
                title: 'Dreame X40 Ultra Chính Hãng',
                link: 'https://shopb.vn/x40',
                snippet: 'Giá 19.000.000 ₫.',
              },
              {
                title: 'Dreame X40 Ultra Combo 3 Máy',
                link: 'https://shopc.vn/x40-combo',
                snippet: 'Giá 50.000.000 ₫.',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Forbidden', { status: 403 })
    })

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Dreame X40 Ultra',
      useAiFilter: false,
    })

    const includedPrices = result.items.filter((i) => i.included).map((i) => i.price)
    expect(includedPrices).toEqual([18_000_000, 19_000_000])
    const highOutlier = result.items.find((i) => i.price === 50_000_000)
    expect(highOutlier?.included).toBe(false)
    expect(highOutlier?.excludedReason).toContain('Giá bất thường')
  })

  it('does not falsely exclude lookalike domains (myihome.vn when ownDomain is ihome.vn) and excludes accessory titles', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-test-key' })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/search') {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Robot hút bụi Dreame X40 Ultra kèm trạm sạc tự động',
                link: 'https://myihome.vn/dreame-x40-ultra',
                snippet: 'Giá bán 18.900.000 ₫.',
              },
              {
                title: 'Robot hút bụi Dreame X40 Ultra',
                link: 'https://shop.ihome.vn/dreame-x40-ultra',
                snippet: 'Giá bán 18.500.000 ₫.',
              },
              {
                title: 'Củ sạc nhanh cho Dreame X40 Ultra',
                link: 'https://phukienshop.vn/cu-sac-x40',
                snippet: 'Giá bán 450.000 ₫.',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Forbidden', { status: 403 })
    })

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Robot hút bụi Dreame X40 Ultra',
      ownDomain: 'https://ihome.vn',
      useAiFilter: false,
    })

    const myihomeItem = result.items.find((i) => i.source === 'myihome.vn')
    expect(myihomeItem?.included).toBe(true)

    const subdomainOwn = result.items.find((i) => i.source === 'shop.ihome.vn')
    expect(subdomainOwn?.included).toBe(false)
    expect(subdomainOwn?.excludedReason).toContain('chính bạn')

    const chargerAccessory = result.items.find((i) => i.source === 'phukienshop.vn')
    expect(chargerAccessory?.included).toBe(false)
  })

  it('throws HTTPException(502) cleanly when Serper returns malformed JSON', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-test-key' })

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>502 Bad Gateway</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )

    await expect(
      searchGoogleShoppingPrices(env, {
        productName: 'Dreame X40 Ultra',
        useAiFilter: false,
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 502)
  })

  it('runs targeted site: query for per-site preferredDomains and merges results cleanly', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-test-key' })

    const serperQueries: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://google.serper.dev/search') {
        const body = JSON.parse(String(init?.body || '{}')) as { q?: string }
        const q = String(body.q ?? '')
        serperQueries.push(q)
        if (q.includes('site:')) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: 'Roborock Qrevo Curv - DailyRieng',
                  link: 'https://dailyrieng.vn/roborock-qrevo-curv',
                  snippet: 'Giá chính hãng 17.500.000 ₫.',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: 'Roborock Qrevo Curv - GeneralShop',
                link: 'https://generalshop.vn/qrevo-curv',
                snippet: 'Giá 19.000.000 ₫.',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === 'https://dailyrieng.vn/roborock-qrevo-curv') {
        return new Response(
          `<html><head><script type="application/ld+json">${JSON.stringify({
            '@type': 'Product',
            offers: { '@type': 'Offer', priceCurrency: 'VND', price: '17500000' },
          })}</script></head><body></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        )
      }
      return new Response('Forbidden', { status: 403 })
    })

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Roborock Qrevo Curv',
      preferredDomains: ['https://www.dailyrieng.vn/'],
      useAiFilter: false,
    })

    expect(serperQueries.some((q) => q.includes('site:dailyrieng.vn'))).toBe(true)
    const configured = result.items.find((i) => i.source === 'dailyrieng.vn')
    expect(configured?.included).toBe(true)
    expect(configured?.price).toBe(17_500_000)
    expect(configured?.extractionSource).toBe('json-ld')
  })
})
