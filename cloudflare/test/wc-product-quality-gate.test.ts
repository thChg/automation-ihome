import { describe, expect, it, vi, afterEach } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown
    constructor(_ctx: unknown, env: unknown) {
      this.env = env
    }
  },
}))

import {
  discoverVerifiedProductLinks,
  ensureDistinctImageAlts,
  insertInlineImagesIntoHtml,
} from '../src/products/wc-client'
import {
  auditGeneratedProductSeo,
  countPlainTextWords,
  detectOfficialBrandLinkFromSerper,
  resolveProductMinWordCount,
  shouldRunSerperSpecGrounding,
} from '../src/products/workflow'
import type { GeneratedWooProduct } from '../src/products/types'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('P0+P1 WooCommerce Product Quality Gate', () => {
  describe('ensureDistinctImageAlts', () => {
    it('replaces short generic source ALTs lacking product identity with rich AI ALTs', () => {
      const alts = ensureDistinctImageAlts({
        images: [
          { altText: 'Cảm biến va chạm' },
          { altText: 'Lực hút mạnh mẽ' },
          { altText: 'Cảm biến độ cao chống rơi cầu thang trên Robot hút bụi lau nhà Rapido R6S' },
        ],
        productName: 'Robot hút bụi lau nhà Rapido R6S',
        focusKeyword: 'Robot hút bụi lau nhà Rapido R6S',
        aiImageAlts: [
          'Cảm biến chống va chạm bảo vệ nội thất trên Robot hút bụi Rapido R6S',
          'Robot hút bụi lau nhà Rapido R6S lực hút 2.500 Pa làm sạch bụi mịn',
          'Cảm biến chống rơi trên Rapido R6S khi chạy gần cầu thang',
        ],
      })

      expect(alts[0]).toBe('Cảm biến chống va chạm bảo vệ nội thất trên Robot hút bụi Rapido R6S')
      expect(alts[1]).toBe('Robot hút bụi lau nhà Rapido R6S lực hút 2.500 Pa làm sạch bụi mịn')
      // Rich unique ALT mentioning product identity is preserved
      expect(alts[2]).toBe('Cảm biến độ cao chống rơi cầu thang trên Robot hút bụi lau nhà Rapido R6S')
    })
  })

  describe('insertInlineImagesIntoHtml', () => {
    it('places images strictly at semantic {{IMG_N}} placeholders and strips unused tokens', () => {
      const html = [
        '<h2>Điểm nổi bật</h2>',
        '<p>Ba điểm đáng chú ý:</p>',
        '<ul><li>Mỏng 76 mm</li></ul>',
        '{{IMG_1}}',
        '<h2>Cảm biến an toàn</h2>',
        '<p>Cảm biến độ cao chống rơi cầu thang.</p>',
        '<p>{{IMG_2}}</p>',
        '{{IMG_99}}',
      ].join('\n')

      const result = insertInlineImagesIntoHtml(html, [
        { sourceUrl: 'https://ihomestore.vn/img-1.webp', altText: 'Thiết kế Rapido R6S' },
        { sourceUrl: 'https://ihomestore.vn/img-2.webp', altText: 'Cảm biến độ cao Rapido R6S' },
      ])

      expect(result).toContain('img-1.webp')
      expect(result).toContain('img-2.webp')
      expect(result).toContain('<figcaption>Cảm biến độ cao Rapido R6S</figcaption>')
      expect(result).not.toContain('{{IMG_')
      // Ensure img-1 sits AFTER the <ul>, not between ":" and <ul>
      expect(result.indexOf('<ul>')).toBeLessThan(result.indexOf('img-1.webp'))
      // Ensure img-2 sits inside the cảm biến section
      expect(result.indexOf('<h2>Cảm biến an toàn</h2>')).toBeLessThan(result.indexOf('img-2.webp'))
    })

    it('never inserts fallback images immediately after a paragraph ending with a colon', () => {
      const html = [
        '<h2>Điểm nổi bật</h2>',
        '<p>Ba tính năng đáng cân nhắc:</p>',
        '<ul><li>Lực hút 2.500 Pa</li><li>Camera VSLAM</li></ul>',
        '<h2>Cảm biến va chạm</h2>',
        '<p>Bảo vệ nội thất khi vận hành hằng ngày.</p>',
      ].join('\n')

      const result = insertInlineImagesIntoHtml(html, [
        { sourceUrl: 'https://ihomestore.vn/cam-bien.webp', altText: 'Cảm biến va chạm Rapido R6S' },
      ])

      // Must NOT appear between ":" paragraph and <ul>
      expect(result).not.toMatch(/đáng cân nhắc:<\/p>\s*<figure/i)
      // Should match the heading "Cảm biến va chạm"
      expect(result.indexOf('<h2>Cảm biến va chạm</h2>')).toBeLessThan(result.indexOf('cam-bien.webp'))
    })
  })

  describe('discoverVerifiedProductLinks', () => {
    it('discovers Rapido official external link and related blog posts', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input)
        if (url.includes('/wp-json/wp/v2/pages')) {
          return new Response(
            JSON.stringify([
              { id: 1, slug: 'chinh-sach-bao-hanh', title: { rendered: 'Chính sách bảo hành' }, link: 'https://ihomestore.vn/chinh-sach-bao-hanh/' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes('/wp-json/wp/v2/posts')) {
          return new Response(
            JSON.stringify([
              { id: 2, title: { rendered: 'Đánh giá robot hút bụi Rapido RR8' }, link: 'https://ihomestore.vn/danh-gia-rapido-rr8/' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
      })

      const discovered = await discoverVerifiedProductLinks({
        siteOrigin: 'https://ihomestore.vn',
        wpCredentials: null,
        wcCredentials: null,
        productName: 'Robot hút bụi lau nhà Rapido R6S',
        competitorDomains: ['rapido.vn'],
      })

      expect(discovered.externalLinks).toEqual([
        { url: 'https://rapido.vn/', label: 'Trang chủ chính thức Rapido', kind: 'external' },
      ])
      expect(discovered.internalLinks.some((l) => l.kind === 'post' && l.url.includes('danh-gia-rapido-rr8'))).toBe(true)
      expect(discovered.internalLinks.some((l) => l.kind === 'policy' && l.url.includes('chinh-sach-bao-hanh'))).toBe(true)
    })

    it('detects brand from Model spec or sourceUrl even when input productName omits the brand', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }),
      )

      const byModel = await discoverVerifiedProductLinks({
        siteOrigin: 'https://ihomestore.vn',
        wpCredentials: null,
        wcCredentials: null,
        productName: 'Robot hút bụi lau nhà R6S',
        specs: [{ name: 'Model', value: 'Rapido R6S' }],
      })
      expect(byModel.externalLinks[0]?.url).toBe('https://rapido.vn/')

      const bySourceUrl = await discoverVerifiedProductLinks({
        siteOrigin: 'https://ihomestore.vn',
        wpCredentials: null,
        wcCredentials: null,
        productName: 'Robot hút bụi lau nhà Qrevo Curv',
        sourceUrl: 'https://global.roborock.com/products/qrevo-curv',
      })
      expect(bySourceUrl.externalLinks[0]?.url).toBe('https://global.roborock.com/')
    })
  })

  describe('detectOfficialBrandLinkFromSerper', () => {
    it('infers official homepage for unlisted brands while skipping retail/marketplace domains', () => {
      const link = detectOfficialBrandLinkFromSerper({
        ownOrigin: 'https://ihomestore.vn',
        productName: 'Robot hút bụi lau nhà Mova P10 Pro Ultra',
        specs: [{ name: 'Thương hiệu', value: 'Mova' }],
        competitorDomains: ['example-competitor.vn'],
        serperSnippets: [
          { title: 'Mova P10 Pro Ultra giá tốt', link: 'https://cellphones.com.vn/mova-p10', snippet: '...' },
          { title: 'Gian hàng Shopee Mova', link: 'https://shopee.vn/mova-official', snippet: '...' },
          { title: 'Mova P10 Pro Ultra Official', link: 'https://www.mova-tech.com/products/p10-pro-ultra', snippet: '...' },
        ],
      })
      expect(link).toEqual({
        url: 'https://www.mova-tech.com/',
        label: 'Trang chủ chính thức Mova',
        kind: 'external',
      })
    })
  })

  describe('auditGeneratedProductSeo', () => {
    it('flags thin content, missing FAQ, missing keyword in heading, short meta, missing links, and hardcoded price', () => {
      const thinProduct: GeneratedWooProduct = {
        productTitle: 'Robot hút bụi lau nhà Rapido R6S',
        shortDescriptionHtml: '<p>Ngắn gọn</p>',
        descriptionHtml: '<p>Robot hút bụi lau nhà Rapido R6S giá gốc: 11.176.000 ₫.</p><h2>Thông tin chung</h2><p>Nội dung ngắn.</p>',
        specs: [],
        imageAlts: [],
        focusKeyword: 'Robot hút bụi lau nhà Rapido R6S',
        seoTitle: 'Rapido R6S',
        metaDescription: 'Quá ngắn',
        seoKeywords: ['Rapido R6S 2.500 Pa'],
        slug: 'robot-hut-bui-lau-nha-rapido-r6s',
      }

      const audit = auditGeneratedProductSeo(thinProduct, {
        ownOrigin: 'https://ihomestore.vn',
        discovered: {
          internalLinks: [
            { url: 'https://ihomestore.vn/a/', label: 'A', kind: 'policy' },
            { url: 'https://ihomestore.vn/b/', label: 'B', kind: 'policy' },
            { url: 'https://ihomestore.vn/c/', label: 'C', kind: 'product' },
          ],
          externalLinks: [
            { url: 'https://rapido.vn/', label: 'Rapido', kind: 'external' },
          ],
        },
      })

      expect(audit.passed).toBe(false)
      const codes = audit.issues.map((i) => i.code)
      expect(codes).toContain('WORD_COUNT_LOW')
      expect(codes).toContain('MISSING_KEYWORD_IN_SUBHEADING')
      expect(codes).toContain('MISSING_TABLE')
      expect(codes).toContain('MISSING_FAQ')
      expect(codes).toContain('SEO_TITLE_LENGTH')
      expect(codes).toContain('META_DESC_LENGTH')
      expect(codes).toContain('INTERNAL_LINKS_LOW')
      expect(codes).toContain('EXTERNAL_LINK_MISSING')
      expect(codes).toContain('HARDCODED_PRICE')
    })

    it('passes when all SEO, depth, link, table, FAQ, and price guardrails are satisfied', () => {
      const filler = 'Robot hút bụi lau nhà hoạt động ổn định trên sàn gạch men và sàn gỗ gia đình mỗi ngày với độ ồn thấp. '.repeat(55)
      const goodProduct: GeneratedWooProduct = {
        productTitle: 'Robot hút bụi lau nhà Rapido R6S',
        shortDescriptionHtml: '<p>Tóm tắt sản phẩm.</p>',
        descriptionHtml: [
          '<p>Robot hút bụi lau nhà Rapido R6S phù hợp căn hộ và nhà phố.</p>',
          '<h2>Điểm nổi bật trên Robot hút bụi lau nhà Rapido R6S</h2>',
          `<p>${filler}</p>`,
          '<table><tbody><tr><th>Lực hút</th><td>2.500 Pa</td></tr></tbody></table>',
          '<p>Xem thêm <a href="https://ihomestore.vn/a/">A</a>, <a href="https://ihomestore.vn/b/">B</a>, <a href="https://ihomestore.vn/c/">C</a> và <a href="https://rapido.vn/" target="_blank" rel="noopener noreferrer">Rapido</a>.</p>',
          '<h2>Câu hỏi thường gặp về Robot hút bụi lau nhà Rapido R6S</h2>',
          '<h3>Câu hỏi 1?</h3><p>Trả lời 1.</p>',
          '<h3>Câu hỏi 2?</h3><p>Trả lời 2.</p>',
        ].join('\n'),
        specs: [{ name: 'Lực hút', value: '2.500 Pa' }],
        imageAlts: [],
        focusKeyword: 'Robot hút bụi lau nhà Rapido R6S',
        seoTitle: 'Robot hút bụi lau nhà Rapido R6S chính hãng 2.500 Pa',
        metaDescription: 'Robot hút bụi lau nhà Rapido R6S lực hút 2.500 Pa, động cơ Nidec, pin 2.600 mAh và camera VSLAM. Bảo hành chính hãng 12 tháng tại iHome Store.',
        seoKeywords: ['Rapido R6S 2.500 Pa'],
        slug: 'robot-hut-bui-lau-nha-rapido-r6s',
      }

      expect(countPlainTextWords(goodProduct.descriptionHtml)).toBeGreaterThan(1100)
      const audit = auditGeneratedProductSeo(goodProduct, {
        ownOrigin: 'https://ihomestore.vn',
        discovered: {
          internalLinks: [
            { url: 'https://ihomestore.vn/a/', label: 'A', kind: 'policy' },
            { url: 'https://ihomestore.vn/b/', label: 'B', kind: 'policy' },
            { url: 'https://ihomestore.vn/c/', label: 'C', kind: 'product' },
          ],
          externalLinks: [
            { url: 'https://rapido.vn/', label: 'Rapido', kind: 'external' },
          ],
        },
      })
      expect(audit.passed).toBe(true)
      expect(audit.issues).toEqual([])
    })

    it('passes TITLE_MISSING_NUMBER when seoTitle has commercial power word, flags when lacking both', () => {
      const commercialProduct: GeneratedWooProduct = {
        productTitle: 'Robot hút bụi lau nhà Rapido R6S',
        shortDescriptionHtml: '<p>Tóm tắt</p>',
        descriptionHtml: '<p>Nội dung</p>',
        specs: [{ name: 'Lực hút', value: '2.500 Pa' }],
        imageAlts: [],
        focusKeyword: 'Robot hút bụi lau nhà Rapido R6S',
        seoTitle: 'Robot hút bụi lau nhà Rapido R6S | Chính hãng',
        metaDescription: 'Robot hút bụi lau nhà Rapido R6S lực hút 2.500 Pa chính hãng tại iHome Store.',
        seoKeywords: [],
        slug: 'robot-hut-bui-lau-nha-rapido-r6s',
      }
      const commercialAudit = auditGeneratedProductSeo(commercialProduct, {
        ownOrigin: 'https://ihomestore.vn',
        discovered: { internalLinks: [], externalLinks: [] },
      })
      expect(commercialAudit.issues.map((i) => i.code)).not.toContain('TITLE_MISSING_NUMBER')

      const weakAudit = auditGeneratedProductSeo(
        { ...commercialProduct, seoTitle: 'Robot hút bụi lau nhà Rapido R6S tại iHome Store' },
        {
          ownOrigin: 'https://ihomestore.vn',
          discovered: { internalLinks: [], externalLinks: [] },
        },
      )
      expect(weakAudit.issues.map((i) => i.code)).toContain('TITLE_MISSING_NUMBER')
    })

    it('uses distinct imageCaptions when provided, omits duplicate figcaption, and enforces maxInlineImages', () => {
      const html = [
        '<h2>Mục 1</h2><p>Đoạn 1</p>{{IMG_1}}',
        '<h2>Mục 2</h2><p>Đoạn 2</p>{{IMG_2}}',
        '<h2>Mục 3</h2><p>Đoạn 3</p>{{IMG_3}}',
      ].join('\n')

      const result = insertInlineImagesIntoHtml(
        html,
        [
          {
            sourceUrl: 'https://ihomestore.vn/1.webp',
            altText: 'Robot hút bụi lau nhà Rapido R6S màu đen',
            caption: 'Thiết kế gọn nhẹ đặt dưới gầm sofa',
          },
          {
            sourceUrl: 'https://ihomestore.vn/2.webp',
            altText: 'Robot hút bụi lau nhà Rapido R6S mặt dưới',
            caption: 'Robot hút bụi lau nhà Rapido R6S mặt dưới',
          },
          {
            sourceUrl: 'https://ihomestore.vn/3.webp',
            altText: 'Robot hút bụi lau nhà Rapido R6S đang sạc',
            caption: 'Đang tự quay về đế sạc',
          },
        ],
        { maxInlineImages: 2 },
      )

      expect(result).toContain('<figcaption>Thiết kế gọn nhẹ đặt dưới gầm sofa</figcaption>')
      expect(result).not.toContain('<figcaption>Robot hút bụi lau nhà Rapido R6S mặt dưới</figcaption>')
      expect(result).not.toContain('3.webp')
    })

    it('flags PASSIVE_SELLER_TONE and scales minWordCount by source data richness', () => {
      expect(resolveProductMinWordCount([{ name: 'Pin', value: '2600 mAh' }], 'ngắn')).toBe(850)
      expect(resolveProductMinWordCount(Array.from({ length: 16 }, (_, i) => ({ name: `S${i}`, value: '1' })), 'x'.repeat(2500))).toBe(1100)

      const product: GeneratedWooProduct = {
        productTitle: 'Robot hút bụi lau nhà Rapido R6S',
        shortDescriptionHtml: '<p>Tóm tắt</p>',
        descriptionHtml: '<p>Thời gian công bố 120 phút, độ ồn công bố 65 dB, diện tích công bố 200 m². Khi mua, hãy hỏi về điều kiện bảo hành.</p>',
        specs: [{ name: 'Lực hút', value: '2.500 Pa' }],
        imageAlts: [],
        focusKeyword: 'Robot hút bụi lau nhà Rapido R6S',
        seoTitle: 'Robot hút bụi lau nhà Rapido R6S Chính hãng',
        metaDescription: 'Robot hút bụi lau nhà Rapido R6S bảo hành chính hãng tại iHome Store.',
        seoKeywords: [],
        slug: 'robot-hut-bui-lau-nha-rapido-r6s',
      }
      const audit = auditGeneratedProductSeo(product, {
        ownOrigin: 'https://ihomestore.vn',
        discovered: { internalLinks: [], externalLinks: [] },
      })
      expect(audit.issues.map((i) => i.code)).toContain('PASSIVE_SELLER_TONE')
    })

    it('flags META_LEAKAGE and TABLE_MISSING_MENTIONED_FEATURE', () => {
      const product: GeneratedWooProduct = {
        productTitle: 'Robot hút bụi lau nhà Dreame X40',
        shortDescriptionHtml: '<p>Camera lập bản đồ thông minh và tự về sạc khi pin yếu.</p>',
        descriptionHtml: [
          '<p>Dữ liệu hiện có không nêu điều kiện đo chi tiết cho diện tích làm sạch.</p>',
          '<table><tbody><tr><th>Lực hút</th><td>12.000 Pa</td></tr></tbody></table>',
        ].join('\n'),
        specs: [{ name: 'Lực hút', value: '12.000 Pa' }],
        imageAlts: [],
        focusKeyword: 'Robot hút bụi lau nhà Dreame X40',
        seoTitle: 'Robot hút bụi lau nhà Dreame X40 lực hút 12.000 Pa',
        metaDescription: 'Robot hút bụi lau nhà Dreame X40 lực hút 12.000 Pa, bảo hành chính hãng tại iHome Store.',
        seoKeywords: [],
        slug: 'robot-hut-bui-lau-nha-dreame-x40',
      }
      const codes = auditGeneratedProductSeo(product, {
        ownOrigin: 'https://ihomestore.vn',
        discovered: { internalLinks: [], externalLinks: [] },
      }).issues.map((i) => i.code)
      expect(codes).toContain('META_LEAKAGE')
      expect(codes).toContain('TABLE_MISSING_MENTIONED_FEATURE')
    })
  })

  describe('shouldRunSerperSpecGrounding', () => {
    it('triggers Serper when a robot vacuum has 10 electrical specs but lacks smart features', () => {
      const electricalOnlySpecs = Array.from({ length: 10 }, (_, idx) => ({
        name: `Thông số điện ${idx + 1}`,
        value: `${idx + 1} W`,
      }))
      const longSource = 'Bảng thông số điện cơ chi tiết. '.repeat(40)
      expect(
        shouldRunSerperSpecGrounding('Robot hút bụi lau nhà Rapido R6S', electricalOnlySpecs, longSource),
      ).toBe(true)
    })

    it('skips Serper when robot vacuum already covers navigation, app, sensors, and warranty', () => {
      const completeSpecs = [
        { name: 'Lực hút', value: '2.500 Pa' },
        { name: 'Pin', value: '2.600 mAh' },
        { name: 'Hộp bụi', value: '600 ml' },
        { name: 'Bình nước', value: '360 ml' },
        { name: 'Điều hướng', value: 'Camera VSLAM+SLAM' },
        { name: 'Ứng dụng', value: 'WeBack tiếng Việt' },
        { name: 'Cảm biến', value: 'Chống rơi và chống va chạm' },
        { name: 'Bảo hành', value: '12 tháng chính hãng' },
      ]
      const longSource = 'Mô tả đầy đủ về tính năng, điều hướng, ứng dụng, cảm biến và bảo hành. '.repeat(25)
      expect(
        shouldRunSerperSpecGrounding('Robot hút bụi lau nhà Rapido R6S', completeSpecs, longSource),
      ).toBe(false)
    })
  })
})
