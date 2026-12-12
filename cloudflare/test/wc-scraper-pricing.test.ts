import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveIntegration } from '../src/integrations'
import { parseVndPrice, searchGoogleShoppingPrices } from '../src/products/pricing'
import { scrapeProductSourceUrl } from '../src/products/scraper'
import type { CloudflareEnv } from '../src/types'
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

describe('searchGoogleShoppingPrices', () => {
  it('throws HTTPException(400) when neither D1 SERPER integration nor env.SERPER_API_KEY is configured', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    await expect(
      searchGoogleShoppingPrices(env, { productName: 'Dreame X40 Ultra', useAiFilter: false }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
  })

  it('reads Serper key from D1 integration, excludes own domain, filters accessories/used/outliers, and computes price suggestions', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    await saveIntegration(
      env,
      1,
      'SERPER',
      'Serper.dev Google Shopping',
      { provider: 'serper', configured: true },
      { apiKey: 'serper-db-secret-key' },
    )

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          shopping: [
            {
              title: 'Robot hút bụi Dreame X40 Ultra Chính Hãng',
              source: 'ihomestore.vn',
              link: 'https://www.ihomestore.vn/san-pham/dreame-x40-ultra',
              price: '18.500.000 ₫',
              imageUrl: 'https://ihomestore.vn/x40.jpg',
            },
            {
              title: 'Khăn lau thay thế cho Dreame X40 Ultra (bộ 4 chiếc)',
              source: 'Shopee',
              link: 'https://shopee.vn/khan-lau-x40',
              price: '120.000 ₫',
            },
            {
              title: 'Chổi chính chống rối Dreame X40 Ultra',
              source: 'Lazada',
              link: 'https://lazada.vn/choi-chinh-x40',
              price: '350.000 ₫',
            },
            {
              title: 'Dreame X40 Ultra Like new 99% fullbox',
              source: 'ChoTot',
              link: 'https://chotot.com/dreame-x40-cu',
              price: '14.500.000 ₫',
            },
            {
              title: 'Dreame X40 Ultra bản đặc biệt',
              source: 'PhuKienRe',
              link: 'https://phukienre.vn/dreame-x40-mini',
              price: '150.000 ₫',
            },
            {
              title: 'Robot hút bụi lau nhà Dreame X40 Ultra',
              source: 'CellphoneS',
              link: 'https://cellphones.com.vn/robot-dreame-x40-ultra.html',
              price: '18.900.000 ₫',
              imageUrl: 'https://cdn.cellphones.com.vn/x40.jpg',
            },
            {
              title: 'Robot hút bụi Dreame X40 Ultra Quốc Tế',
              source: 'Giga Digital',
              link: 'https://gigadigital.vn/dreame-x40-ultra',
              price: '19.990.000 ₫',
            },
            {
              title: 'Dreame X40 Ultra chính hãng VN',
              source: 'DienMayXanh',
              link: 'https://dienmayxanh.com/dreame-x40-ultra',
              price: '21.490.000 ₫',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Robot hút bụi Dreame X40 Ultra',
      ownDomain: 'https://www.ihomestore.vn/shop',
      useAiFilter: false,
    })

    // Verified Serper API key from D1 was sent
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [reqUrl, reqInit] = fetchSpy.mock.calls[0]
    expect(reqUrl).toBe('https://google.serper.dev/shopping')
    expect((reqInit?.headers as Record<string, string>)['X-API-KEY']).toBe('serper-db-secret-key')

    expect(result.ownDomainExcluded).toBe('ihomestore.vn')
    expect(result.lowestValidPrice).toBe(18_900_000)
    expect(result.highestValidPrice).toBe(21_490_000)
    expect(result.suggestedSalePrice).toBe(18_900_000)
    expect(result.suggestedRegularPrice).toBe(21_490_000)

    const included = result.items.filter((i) => i.included)
    expect(included.map((i) => i.source)).toEqual(['CellphoneS', 'Giga Digital', 'DienMayXanh'])

    const ownItem = result.items.find((i) => i.source === 'ihomestore.vn')
    expect(ownItem?.included).toBe(false)
    expect(ownItem?.excludedReason).toContain('chính bạn')

    const accessoryItem = result.items.find((i) => i.title.includes('Khăn lau'))
    expect(accessoryItem?.included).toBe(false)

    const brushItem = result.items.find((i) => i.title.includes('Chổi chính'))
    expect(brushItem?.included).toBe(false)

    const usedItem = result.items.find((i) => i.title.includes('Like new'))
    expect(usedItem?.included).toBe(false)

    const outlierItem = result.items.find((i) => i.source === 'PhuKienRe')
    expect(outlierItem?.included).toBe(false)
    expect(outlierItem?.excludedReason).toContain('Giá bất thường')
  })

  it('falls back to env.SERPER_API_KEY and uses referencePrice for suggestedRegularPrice when higher', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-env-fallback' })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          shopping: [
            {
              title: 'Roborock Q Revo S',
              source: 'MiVietnam',
              link: 'https://mivietnam.vn/roborock-q-revo-s',
              price: '15.490.000 ₫',
            },
            {
              title: 'Roborock Q Revo S Quốc Tế',
              source: 'Giga Digital',
              link: 'https://gigadigital.vn/roborock-q-revo-s',
              price: '16.290.000 ₫',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await searchGoogleShoppingPrices(env, {
      productName: 'Roborock Q Revo S',
      referencePrice: 17_990_000,
      useAiFilter: false,
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [, reqInit] = fetchSpy.mock.calls[0]
    expect((reqInit?.headers as Record<string, string>)['X-API-KEY']).toBe('serper-env-fallback')

    expect(result.lowestValidPrice).toBe(15_490_000)
    expect(result.highestValidPrice).toBe(16_290_000)
    expect(result.suggestedSalePrice).toBe(15_490_000)
    expect(result.suggestedRegularPrice).toBe(17_990_000)
  })

  it('keeps legitimate prices when n <= 3 contains a high outlier (e.g. [18M, 19M, 50M])', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-test-key' })

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          shopping: [
            {
              title: 'Dreame X40 Ultra Bản Tiêu Chuẩn',
              source: 'ShopA',
              link: 'https://shopa.vn/x40',
              price: '18.000.000 ₫',
            },
            {
              title: 'Dreame X40 Ultra Chính Hãng',
              source: 'ShopB',
              link: 'https://shopb.vn/x40',
              price: '19.000.000 ₫',
            },
            {
              title: 'Dreame X40 Ultra Combo 3 Máy',
              source: 'ShopC',
              link: 'https://shopc.vn/x40-combo',
              price: '50.000.000 ₫',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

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

  it('does not falsely exclude lookalike domains (myihome.vn when ownDomain is ihome.vn) and keeps legitimate charging-dock titles', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db, { SERPER_API_KEY: 'serper-test-key' })

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          shopping: [
            {
              title: 'Robot hút bụi Dreame X40 Ultra kèm trạm sạc tự động',
              source: 'myihome.vn',
              link: 'https://myihome.vn/dreame-x40-ultra',
              price: '18.900.000 ₫',
            },
            {
              title: 'Robot hút bụi Dreame X40 Ultra',
              source: 'shop.ihome.vn',
              link: 'https://shop.ihome.vn/dreame-x40-ultra',
              price: '18.500.000 ₫',
            },
            {
              title: 'Củ sạc nhanh cho Dreame X40 Ultra',
              source: 'PhuKienShop',
              link: 'https://phukienshop.vn/cu-sac-x40',
              price: '450.000 ₫',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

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

    const chargerAccessory = result.items.find((i) => i.source === 'PhuKienShop')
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
})
