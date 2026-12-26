import { afterEach, describe, expect, it, vi } from 'vitest'
import { discoverVerifiedProductLinks } from '../src/products/link-discovery'
import { ensureRankMathTocBlock } from '../src/products/workflow-sanitize'
import { buildEvergreenSlug, renderGeneratedArticleHtml, type GeneratedArticle } from '../src/seo/wp-publisher'

afterEach(() => {
  vi.restoreAllMocks()
})

function makeSampleArticle(overrides: Partial<GeneratedArticle> = {}): GeneratedArticle {
  return {
    seoTitle: 'Mua Rapido R6S cũ: 5 bước kiểm tra trước khi trả tiền',
    h1: 'Kinh nghiệm mua Rapido R6S cũ: 5 bước kiểm tra trước khi trả tiền',
    focusKeyword: 'mua Rapido R6S cũ',
    introduction: '<p>Trước khi mua Rapido R6S cũ hãy kiểm tra kỹ máy.</p>',
    sections: [
      { heading: 'Kiểm tra ngoại quan', level: 2, content: '<p>Xem thân máy và cảm biến.</p>' },
      { heading: 'Chạy thử thực tế', level: 2, content: '<p>Thử hút và lau sàn.</p>' },
    ],
    conclusion: '<p>Chốt giá hợp lý sau khi test đầy đủ.</p>',
    metaDescription: 'Trước khi mua Rapido R6S cũ, hãy kiểm tra tem, phụ kiện, lực hút và pin để tránh mua phải máy lỗi.',
    seoKeywords: ['kiểm tra Rapido R6S cũ'],
    faq: [
      { question: 'Pin chai có thay được không?', answer: '<p>Có, liên hệ trung tâm bảo hành.</p>' },
    ],
    ...overrides,
  }
}

describe('discoverVerifiedProductLinks relevance filtering', () => {
  it('sends search query and excludes unrelated WooCommerce products when categoryIds is empty', async () => {
    const requestedUrls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/wp-json/wc/v3/products')) {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              name: 'Nồi Chiên Hơi Nước 2GOOD S200 - AeroCore Dynamics 32L',
              permalink: 'https://ihomestore.vn/noi-chien-hoi-nuoc-2good-s200/',
            },
            {
              id: 2,
              name: 'Robot hút bụi lau nhà Rapido R6S',
              permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    })

    const result = await discoverVerifiedProductLinks({
      siteOrigin: 'https://ihomestore.vn',
      wpCredentials: null,
      wcCredentials: {
        siteUrl: 'https://ihomestore.vn',
        consumerKey: 'ck_test',
        consumerSecret: 'cs_test',
      },
      productName: 'mua Rapido R6S cũ',
    })

    const wcUrl = requestedUrls.find((u) => u.includes('/wp-json/wc/v3/products'))
    expect(wcUrl).toBeDefined()
    expect(wcUrl).toContain('search=')
    expect(result.internalLinks.map((l) => l.url)).toContain(
      'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
    )
    expect(result.internalLinks.map((l) => l.url)).not.toContain(
      'https://ihomestore.vn/noi-chien-hoi-nuoc-2good-s200/',
    )
  })

  it('fetches sibling alternative products from same category when includeCategorySiblings is true', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/wp-json/wc/v3/products') && url.includes('search=')) {
        return new Response(
          JSON.stringify([
            {
              id: 2,
              name: 'Robot hút bụi lau nhà Rapido R6S',
              permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
              categories: [{ id: 42 }],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/wp-json/wc/v3/products') && url.includes('category=42')) {
        return new Response(
          JSON.stringify([
            {
              id: 2,
              name: 'Robot hút bụi lau nhà Rapido R6S',
              permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
            },
            {
              id: 9,
              name: 'Robot hút bụi Roborock Q Revo LiDAR',
              permalink: 'https://ihomestore.vn/robot-roborock-q-revo/',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    })

    const result = await discoverVerifiedProductLinks({
      siteOrigin: 'https://ihomestore.vn',
      wpCredentials: null,
      wcCredentials: {
        siteUrl: 'https://ihomestore.vn',
        consumerKey: 'ck_test',
        consumerSecret: 'cs_test',
      },
      productName: 'camera 360 Rapido R6S',
      includeCategorySiblings: true,
    })

    expect(result.internalLinks.map((l) => l.url)).toContain(
      'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
    )
    expect(result.internalLinks.map((l) => l.url)).toContain(
      'https://ihomestore.vn/robot-roborock-q-revo/',
    )
  })
})

describe('buildEvergreenSlug maxLength cap', () => {
  it('caps slug at 60 chars cleanly on a word boundary', () => {
    const slug = buildEvergreenSlug(
      'Camera 360 và LiDAR khi thiếu sáng: Hiểu đúng về camera 360 Rapido R6S',
    )
    expect(slug.length).toBeLessThanOrEqual(60)
    expect(slug.endsWith('-')).toBe(false)
    expect(slug).toBe('camera-360-va-lidar-khi-thieu-sang-hieu-dung-ve-camera-360')
  })
})

describe('renderGeneratedArticleHtml related links & Rank Math TOC', () => {
  const internalLinks = [
    { label: 'Robot Rapido R6S', url: 'https://ihomestore.vn/robot-rapido-r6s/' },
    { label: 'Đặt lịch sửa chữa', url: 'https://ihomestore.vn/dat-lich-sua-chua/' },
    { label: 'Tra cứu bảo hành', url: 'https://ihomestore.vn/tra-cuu-bao-hanh/' },
    { label: 'Hệ thống cửa hàng', url: 'https://ihomestore.vn/he-thong-cua-hang/' },
  ]

  it('does not append fallback block when article already includes 2+ internal links', () => {
    const article = makeSampleArticle({
      sections: [
        {
          heading: 'Kiểm tra ngoại quan',
          level: 2,
          content:
            '<p>Xem <a href="https://ihomestore.vn/robot-rapido-r6s/">Robot Rapido R6S</a> và <a href="https://ihomestore.vn/tra-cuu-bao-hanh/">tra cứu bảo hành</a>.</p>',
        },
        { heading: 'Chạy thử thực tế', level: 2, content: '<p>Thử hút và lau sàn.</p>' },
      ],
    })
    const html = renderGeneratedArticleHtml(article, { internalLinks, brandName: 'iHome Store' })
    expect(html).not.toContain('Xem thêm tại')
    expect(html).not.toContain('Tham khảo thêm tại')
  })

  it('appends at most 3 links with <p><strong> before FAQ and excludes it from TOC', () => {
    const html = renderGeneratedArticleHtml(makeSampleArticle(), {
      internalLinks,
      brandName: 'iHome Store',
    })
    expect(html).not.toMatch(/<h2[^>]*>.*Xem thêm/i)
    expect(html).toContain('<p><strong>Tham khảo thêm tại iHome Store:</strong></p>')

    const blockIdx = html.indexOf('Tham khảo thêm tại iHome Store')
    const faqIdx = html.indexOf('<h2>Câu hỏi thường gặp</h2>')
    expect(blockIdx).toBeGreaterThan(-1)
    expect(faqIdx).toBeGreaterThan(blockIdx)

    const withToc = ensureRankMathTocBlock(html)
    const tocMatch = /<div class="wp-block-rank-math-toc-block"[\s\S]*?<\/div>/i.exec(withToc)
    expect(tocMatch).not.toBeNull()
    expect(tocMatch?.[0]).not.toContain('Xem thêm')
    expect(tocMatch?.[0]).not.toContain('Tham khảo thêm')
  })
})
