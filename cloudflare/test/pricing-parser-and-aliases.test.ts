import { describe, expect, it } from 'vitest'
import {
  extractPriceFromProductHtml,
  extractReadablePriceText,
} from '../src/products/pricing-parser'
import {
  isMarketplaceSource,
  matchesOwnStore,
  matchStoreToCompetitorDomain,
  normalizeDomain,
} from '../src/pricing/competitor-aliases'
import { scoreCandidateProductUrl } from '../src/pricing/url-scorer'

describe('Expanded extractPriceFromProductHtml', () => {
  it('extracts Microdata itemprop="price" when JSON-LD and meta tags are absent', () => {
    const html = `
      <html><body>
        <div itemscope itemtype="https://schema.org/Product">
          <meta itemprop="priceCurrency" content="VND" />
          <span itemprop="price" content="13990000">13.990.000₫</span>
        </div>
      </body></html>
    `
    expect(extractPriceFromProductHtml(html)).toEqual({
      price: 13_990_000,
      source: 'microdata',
    })
  })

  it('extracts price and compareAtPrice from __NEXT_DATA__ embedded JSON', () => {
    const html = `
      <html><head>
        <script id="__NEXT_DATA__" type="application/json">
          {"props":{"pageProps":{"product":{"name":"Ecovacs T90 Pro Omni","price":15390000,"compareAtPrice":24900000}}}}
        </script>
      </head><body></body></html>
    `
    expect(extractPriceFromProductHtml(html)).toEqual({
      price: 15_390_000,
      regularPrice: 24_900_000,
      source: 'embedded-json',
    })
  })

  it('extracts sale and regular price from WooCommerce DOM <p class="price">', () => {
    const html = `
      <html><body>
        <p class="price">
          <del><span class="woocommerce-Price-amount amount"><bdi>28.900.000&nbsp;<span class="woocommerce-Price-currencySymbol">&#8363;</span></bdi></span></del>
          <ins><span class="woocommerce-Price-amount amount"><bdi>13.890.000&nbsp;<span class="woocommerce-Price-currencySymbol">&#8363;</span></bdi></span></ins>
        </p>
      </body></html>
    `
    expect(extractPriceFromProductHtml(html)).toEqual({
      price: 13_890_000,
      regularPrice: 28_900_000,
      source: 'dom',
    })
  })

  it('extractReadablePriceText strips scripts/styles/nav and keeps price text', () => {
    const html = `
      <html><head><title>Ecovacs T90 Pro Omni</title><style>.x{color:red}</style><script>var a=1;</script></head>
      <body>
        <nav>Menu 1 Menu 2 Menu 3</nav>
        <main><h1>Ecovacs T90 Pro Omni</h1><p>Giá khuyến mãi: 13.890.000đ</p></main>
        <footer>Copyright 2026</footer>
      </body></html>
    `
    const text = extractReadablePriceText(html, 500)
    expect(text).toContain('Ecovacs T90 Pro Omni')
    expect(text).toContain('13.890.000đ')
    expect(text).not.toContain('var a=1')
    expect(text).not.toContain('color:red')
    expect(text).not.toContain('Menu 1')
  })
})

describe('Competitor store aliases & own-store matching', () => {
  it('normalizes domains cleanly', () => {
    expect(normalizeDomain('https://www.CellphoneS.com.vn/test')).toBe('cellphones.com.vn')
    expect(normalizeDomain('xlap.vn/')).toBe('xlap.vn')
  })

  it('matches Vietnamese Google Shopping display names with empty link', () => {
    expect(matchStoreToCompetitorDomain('Điện máy XANH', '', ['dienmayxanh.com'])).toBe(
      'dienmayxanh.com',
    )
    expect(matchStoreToCompetitorDomain('Mi Việt Nam 02', '', ['mivietnam.vn'])).toBe(
      'mivietnam.vn',
    )
    expect(matchStoreToCompetitorDomain('Hoàng Hà Mobile', '', ['hoanghamobile.com'])).toBe(
      'hoanghamobile.com',
    )
    expect(matchStoreToCompetitorDomain('Xlap Việt Nam', '', ['xlap.vn'])).toBe('xlap.vn')
    expect(matchStoreToCompetitorDomain('Ecovacs Việt Nam', '', ['ecovac.vn'])).toBe('ecovac.vn')
    expect(matchStoreToCompetitorDomain('Shop Khác Không Rõ', '', ['xlap.vn'])).toBeNull()
  })

  it('detects marketplaces accurately', () => {
    expect(isMarketplaceSource('Shopee', '')).toBe(true)
    expect(isMarketplaceSource('shopee.vn', '')).toBe(true)
    expect(isMarketplaceSource('Lazada Vietnam', '')).toBe(true)
    expect(isMarketplaceSource('Tiki', '')).toBe(true)
    expect(isMarketplaceSource('Sendo', '')).toBe(true)
    expect(isMarketplaceSource('Điện máy XANH', '')).toBe(false)
    expect(isMarketplaceSource('CellphoneS', 'https://cellphones.com.vn/a')).toBe(false)
  })

  it('matches own store by both domain and Vietnamese brand name', () => {
    expect(matchesOwnStore('iHome Store', '', 'ihomestore.vn', 'iHome Store')).toBe(true)
    expect(matchesOwnStore('ihomestore.vn', '', 'ihomestore.vn', 'iHome Store')).toBe(true)
    expect(
      matchesOwnStore('Shop Khác', 'https://www.ihomestore.vn/san-pham/x', 'ihomestore.vn', 'iHome Store'),
    ).toBe(true)
    expect(matchesOwnStore('Mi Việt Nam', '', 'ihomestore.vn', 'iHome Store')).toBe(false)
  })
})

describe('scoreCandidateProductUrl', () => {
  it('ranks product detail pages above news/review/accessory pages', () => {
    const productScore = scoreCandidateProductUrl(
      'https://cellphones.com.vn/robot-hut-bui-ecovacs-deebot-t90-pro-omni.html',
      'Robot hút bụi lau nhà Ecovacs Deebot T90 Pro Omni chính hãng',
      'Ecovacs T90 Pro Omni',
    )
    const blogScore = scoreCandidateProductUrl(
      'https://cellphones.com.vn/sforum/danh-gia-ecovacs-t90-pro-omni',
      'Đánh giá Ecovacs T90 Pro Omni chi tiết',
      'Ecovacs T90 Pro Omni',
    )
    const accessoryScore = scoreCandidateProductUrl(
      'https://cellphones.com.vn/phu-kien-ecovacs-t90-pro-omni',
      'Phụ kiện Ecovacs T90 Pro Omni giá rẻ',
      'Ecovacs T90 Pro Omni',
    )
    expect(productScore).toBeGreaterThan(blogScore)
    expect(productScore).toBeGreaterThan(accessoryScore)
  })
})
