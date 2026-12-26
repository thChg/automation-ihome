import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildWriterUserContent,
  fetchWooProductGrounding,
  resolveAutoBlogCategoryIds,
  upgradeBrandExternalLinksFromSerper,
} from '../src/writer/workflow-prompts'
import type { SeoDraftDetail } from '../src/writer/types'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fetchWooProductGrounding', () => {
  it('returns null without fetching when WooCommerce credentials are null', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const result = await fetchWooProductGrounding(null, 'mua Rapido R6S cũ')
    expect(result).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('picks the best matching WooCommerce product and skips unrelated items', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            id: 1,
            name: 'Nồi Chiên Hơi Nước 2GOOD S200 - AeroCore Dynamics 32L',
            permalink: 'https://ihomestore.vn/noi-chien-2good-s200/',
            regular_price: '5990000',
            sale_price: '4990000',
            short_description: '<p>Nồi chiên dung tích lớn</p>',
            attributes: [{ name: 'Dung tích', options: ['32L'] }],
          },
          {
            id: 2,
            name: 'Robot hút bụi lau nhà Rapido R6S',
            permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
            regular_price: '6990000',
            sale_price: '5490000',
            short_description: '<p>Hộp chứa bụi <strong>600 ml</strong>, tự về sạc.</p>',
            attributes: [
              { name: 'Dung tích hộp bụi', options: ['600 ml'] },
              { name: 'Pin', options: ['2600 mAh'] },
            ],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await fetchWooProductGrounding(
      { siteUrl: 'https://ihomestore.vn', consumerKey: 'ck', consumerSecret: 'cs' },
      'mua Rapido R6S cũ',
    )

    expect(result).not.toBeNull()
    expect(result?.name).toBe('Robot hút bụi lau nhà Rapido R6S')
    expect(result?.salePrice).toBe('5490000')
    expect(result?.shortDescription).toBe('Hộp chứa bụi 600 ml, tự về sạc.')
    expect(result?.attributes).toEqual([
      { name: 'Dung tích hộp bụi', value: '600 ml' },
      { name: 'Pin', value: '2600 mAh' },
    ])
  })
})

describe('buildWriterUserContent product grounding', () => {
  it('shows budget tier and hides hardcoded VND prices for COMPARISON intent', () => {
    const draft = {
      keyword: 'camera 360 Rapido R6S',
      language: 'vi',
      writingStyle: 'professional',
      articleLength: '1500-2500 words',
      brief: 'So sánh camera 360 và LiDAR khi thiếu sáng',
    } as SeoDraftDetail

    const content = buildWriterUserContent(draft, 'vi', {
      mergedInternalLinks: [
        { label: 'Robot Rapido R6S', url: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/' },
      ],
      discoveredExternalLinks: [],
      grounding: { snippets: [], peopleAlsoAsk: [] },
      intent: 'COMPARISON',
      recentArticles: [
        { seoTitle: 'Rapido R6S không về dock: 5 bước kiểm tra tại nhà', lastH2: 'Khi nào cần kỹ thuật viên?' },
      ],
      productGrounding: {
        name: 'Robot hút bụi lau nhà Rapido R6S',
        permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
        regularPrice: '11176000',
        salePrice: '9676000',
        shortDescription: 'Hộp chứa bụi 600 ml',
        attributes: [{ name: 'Lực hút', value: '2500 Pa' }],
      },
    })

    expect(content).toContain('THÔNG TIN SẢN PHẨM THỰC TẾ TẠI SHOP')
    expect(content).toContain('phân khúc cận cao cấp')
    expect(content).not.toContain('9676000 đ')
    expect(content).not.toContain('phân tích chênh lệch giá máy mới/cũ')
    expect(content).toContain('ƯU TIÊN SỐ 1')
    expect(content).toContain('CÁC BÀI GẦN ĐÂY CÙNG WEBSITE')
  })

  it('includes raw VND price reference for USED_BUYING intent', () => {
    const draft = {
      keyword: 'mua Rapido R6S cũ',
      language: 'vi',
      writingStyle: 'professional',
      articleLength: '1500-2500 words',
      brief: '',
    } as SeoDraftDetail

    const content = buildWriterUserContent(draft, 'vi', {
      mergedInternalLinks: [],
      discoveredExternalLinks: [],
      grounding: { snippets: [], peopleAlsoAsk: [] },
      intent: 'USED_BUYING',
      productGrounding: {
        name: 'Robot hút bụi lau nhà Rapido R6S',
        permalink: 'https://ihomestore.vn/robot-hut-bui-lau-nha-rapido-r6s/',
        regularPrice: '6990000',
        salePrice: '5490000',
        shortDescription: 'Hộp chứa bụi 600 ml',
        attributes: [{ name: 'Lực hút', value: '2500 Pa' }],
      },
    })

    expect(content).toContain('5490000 đ')
    expect(content).toContain('Lực hút: 2500 Pa')
  })
})

describe('upgradeBrandExternalLinksFromSerper', () => {
  it('upgrades generic brand homepage to specific official product deep link from Serper and strips tracking params', () => {
    const upgraded = upgradeBrandExternalLinksFromSerper(
      [{ url: 'https://rapido.vn/', label: 'Trang chủ chính thức Rapido', kind: 'external' }],
      [
        {
          title: 'Robot hút bụi lau nhà Rapido R7S - Rapido',
          link: 'https://rapido.vn/san-pham/robot-hut-bui-r7s/',
          snippet: 'Sai model',
        },
        {
          title: 'Robot hút bụi lau nhà Rapido R6S - Rapido',
          link: 'https://rapido.vn/san-pham/robot-hut-bui-r6s/?srsltid=AY6E963_test&utm_source=google&tab=specs',
          snippet: 'Thông số kỹ thuật chính hãng',
        },
      ],
      'Rapido R6S dùng không cần Wi-Fi',
    )
    expect(upgraded[0]?.url).toBe('https://rapido.vn/san-pham/robot-hut-bui-r6s/?tab=specs')
    expect(upgraded[0]?.label).toBe('Robot hút bụi lau nhà Rapido R6S - Rapido')
  })

  it('keeps homepage when Serper only returns conflicting model URLs', () => {
    const upgraded = upgradeBrandExternalLinksFromSerper(
      [{ url: 'https://rapido.vn/', label: 'Trang chủ chính thức Rapido', kind: 'external' }],
      [
        {
          title: 'Robot hút bụi lau nhà Rapido R7S - Rapido',
          link: 'https://rapido.vn/san-pham/robot-hut-bui-r7s/',
          snippet: 'Sai model',
        },
      ],
      'Rapido R6S dùng không cần Wi-Fi',
    )
    expect(upgraded[0]?.url).toBe('https://rapido.vn/')
  })
})

describe('resolveAutoBlogCategoryIds', () => {
  const categories = [
    { id: 1, name: 'Kinh nghiệm về camera an ninh', slug: 'kinh-nghiem-ve-camera-an-ninh', parent: 0, count: 10 },
    { id: 15, name: 'Kinh nghiệm robot hút bụi', slug: 'kinh-nghiem-robot-hut-bui', parent: 0, count: 8 },
    { id: 22, name: 'Tin tức gia dụng', slug: 'tin-tuc-gia-dung', parent: 0, count: 5 },
  ]

  it('selects matching non-default category and never picks id: 1', () => {
    const ids = resolveAutoBlogCategoryIds(
      categories,
      'mua Rapido R6S cũ',
      'Kinh nghiệm mua robot hút bụi Rapido R6S cũ',
    )
    expect(ids).toEqual([15])
  })

  it('returns empty array when no non-default category matches', () => {
    const ids = resolveAutoBlogCategoryIds(
      [{ id: 1, name: 'Kinh nghiệm về camera an ninh', slug: 'kinh-nghiem-ve-camera-an-ninh', parent: 0, count: 10 }],
      'mua Rapido R6S cũ',
      'Kinh nghiệm mua Rapido R6S cũ',
    )
    expect(ids).toEqual([])
  })
})
