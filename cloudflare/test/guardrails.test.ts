import { describe, expect, it } from 'vitest'
import {
  hasExistingFaqSection,
  hasFlatsomeShortcodes,
  isUnsupportedSeoUrl,
  mergeFaqIntoContent,
  normalizeSeoUrl,
  validateSeoProposal,
} from '../src/seo/guardrails'
import type { SeoAiProposal } from '../src/seo/types'

const VALID_PROPOSAL: SeoAiProposal = {
  reason: 'CTR thấp ở vị trí top 3',
  action_scope: 'META_ONLY',
  new_rank_math_title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
  new_rank_math_description:
    'So sánh các dòng máy tăm nước chính hãng được ưa chuộng nhất, hướng dẫn chọn mua theo nhu cầu và bảo hành tận nơi tại iHome Store.',
  suggested_faq_html: null,
  content_recommendations: ['Bổ sung bảng so sánh dung tích bình nước'],
  confidence_score: 88,
}

describe('URL normalization & unsupported filtering', () => {
  it('normalizes host, removes query/hash, and standardizes trailing slash', () => {
    expect(normalizeSeoUrl('HTTPS://IHomestore.VN/Top-Robot-Hut-Bui/?utm_source=gsc#faq')).toBe(
      'https://ihomestore.vn/Top-Robot-Hut-Bui/',
    )
    expect(normalizeSeoUrl('https://ihomestore.vn/ecovacs-deebot-t30-pro')).toBe(
      'https://ihomestore.vn/ecovacs-deebot-t30-pro/',
    )
  })

  it('flags homepage, archives, cart, checkout, and account URLs as unsupported', () => {
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/')).toBe(true)
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/gio-hang/')).toBe(true)
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/danh-muc/robot/')).toBe(true)
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/checkout/')).toBe(true)
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/category/tin-tuc/')).toBe(true)
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/ecovacs-deebot-t30-pro/')).toBe(false)
    expect(isUnsupportedSeoUrl('https://ihomestore.vn/top-robot-hut-bui/')).toBe(false)
  })

  it('blocks extra per-site excluded prefixes while ignoring empty or root prefixes', () => {
    expect(isUnsupportedSeoUrl('https://bepxanh.vn/promo/tet-2026/', ['/promo'])).toBe(true)
    expect(isUnsupportedSeoUrl('https://bepxanh.vn/landing-cu', ['/landing-cu/'])).toBe(true)
    expect(isUnsupportedSeoUrl('https://bepxanh.vn/khuyen-mai/hot/', ['khuyen-mai'])).toBe(true)
    expect(isUnsupportedSeoUrl('https://bepxanh.vn/bep-tu-bosch/', ['/promo', '', '/'])).toBe(false)
  })
})

describe('Flatsome and FAQ detectors', () => {
  it('detects Flatsome UX Builder shortcodes case-insensitively', () => {
    expect(hasFlatsomeShortcodes('[SECTION bg="1"][ux_banner]Hi[/ux_banner][/SECTION]')).toBe(true)
    expect(hasFlatsomeShortcodes('[ux_banner]Standalone[/ux_banner]')).toBe(true)
    expect(hasFlatsomeShortcodes('[row][col span="6"]x[/col][/row]')).toBe(true)
    expect(hasFlatsomeShortcodes('<h2>Bài viết chuẩn</h2><p>Nội dung sạch</p>')).toBe(false)
  })

  it('detects existing Vietnamese FAQ heading', () => {
    expect(hasExistingFaqSection('<h2>Câu hỏi thường gặp khi dùng robot</h2>')).toBe(true)
    expect(hasExistingFaqSection('<h2>Hướng dẫn sử dụng</h2>')).toBe(false)
  })
})

describe('validateSeoProposal', () => {
  it('passes a valid META_ONLY proposal', () => {
    const res = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'máy tăm nước, máy tăm nước gia đình',
      proposal: VALID_PROPOSAL,
      minConfidenceScore: 80,
    })
    expect(res.passed).toBe(true)
    expect(res.effectiveScope).toBe('META_ONLY')
    expect(res.issues).toEqual([])
  })

  it('matches NFD-decomposed Vietnamese focus keyword against NFC title and rejects & in title or description', () => {
    const nfdKeyword = 'ma\u0301y ta\u0306m nu\u031bo\u031b\u0301c, tu khoa phu'
    const nfcPass = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: nfdKeyword,
      proposal: VALID_PROPOSAL,
      minConfidenceScore: 80,
    })
    expect(nfcPass.passed).toBe(true)

    const ampFail = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: nfdKeyword,
      proposal: {
        ...VALID_PROPOSAL,
        new_rank_math_title: 'Đánh giá máy tăm nước & phụ kiện tại iHome Store',
        new_rank_math_description:
          'So sánh các dòng máy tăm nước chính hãng được ưa chuộng nhất, hướng dẫn chọn mua & bảo hành chính hãng tận nơi tại iHome Store.',
      },
      minConfidenceScore: 80,
    })
    expect(ampFail.passed).toBe(false)
    expect(ampFail.issues.some((i) => i.includes('&'))).toBe(true)
    expect(ampFail.issues.length).toBeGreaterThanOrEqual(2)
  })

  it('rejects out-of-range lengths, low confidence, wrong hotline, and disallowed FAQ tags', () => {
    const res = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'máy tăm nước',
      proposal: {
        ...VALID_PROPOSAL,
        action_scope: 'META_AND_FAQ',
        new_rank_math_title: 'Ngắn quá',
        new_rank_math_description: 'Gọi ngay 0988.111.222 để nhận ưu đãi giảm 50% toàn bộ sản phẩm.',
        suggested_faq_html: '<h1>Sai heading</h1><script>alert(1)</script>[ux_text]x[/ux_text]',
        confidence_score: 72,
      },
      minConfidenceScore: 80,
      brandProfile: {
        allowedHotlines: ['0905663883'],
        enabledPostTypes: ['post', 'product'],
      },
    })
    expect(res.passed).toBe(false)
    expect(res.issues.length).toBeGreaterThanOrEqual(5)
    expect(res.issues.some((i) => i.includes('0988.111.222'))).toBe(true)
  })

  it('forces META_ONLY on product posts and Flatsome posts', () => {
    const withFaq: SeoAiProposal = {
      ...VALID_PROPOSAL,
      action_scope: 'META_AND_FAQ',
      suggested_faq_html: '<h2>Câu hỏi thường gặp</h2><h3>Có bảo hành không?</h3><p>Bảo hành 12 tháng tại iHome Store.</p>',
    }
    const productRes = validateSeoProposal({
      postType: 'product',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'máy tăm nước',
      proposal: withFaq,
      minConfidenceScore: 80,
    })
    expect(productRes.passed).toBe(true)
    expect(productRes.effectiveScope).toBe('META_ONLY')

    const flatsomeRes = validateSeoProposal({
      postType: 'post',
      hasFlatsome: true,
      hasExistingFaq: false,
      focusKeyword: 'máy tăm nước',
      proposal: withFaq,
      minConfidenceScore: 80,
    })
    expect(flatsomeRes.passed).toBe(true)
    expect(flatsomeRes.effectiveScope).toBe('META_ONLY')
  })

  it('defaults to META_ONLY when post already has an FAQ unless allowReplaceFaq is set', () => {
    const withFaq: SeoAiProposal = {
      ...VALID_PROPOSAL,
      action_scope: 'META_AND_FAQ',
      suggested_faq_html: '<h2>Câu hỏi thường gặp</h2><h3>Có bảo hành không?</h3><p>Bảo hành 12 tháng tại iHome Store.</p>',
    }
    const defaultRes = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: true,
      focusKeyword: 'máy tăm nước',
      proposal: withFaq,
      minConfidenceScore: 80,
    })
    expect(defaultRes.passed).toBe(true)
    expect(defaultRes.effectiveScope).toBe('META_ONLY')
  })

  it('enforces per-site allowedHotlines when configured and skips hotline rejection when empty', () => {
    const allowedHotlineProposal: SeoAiProposal = {
      ...VALID_PROPOSAL,
      new_rank_math_title: 'Đánh giá bếp từ đôi chính hãng tại Bếp Xanh',
      new_rank_math_description:
        'So sánh các dòng bếp từ đôi tiết kiệm điện, hướng dẫn chọn mua theo nhu cầu và tư vấn nhanh qua hotline 0911.222.333 tại Bếp Xanh.',
    }
    const okRes = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'bếp từ đôi',
      proposal: allowedHotlineProposal,
      minConfidenceScore: 80,
      brandProfile: {
        allowedHotlines: ['0911222333'],
        enabledPostTypes: ['post', 'product'],
      },
    })
    expect(okRes.passed).toBe(true)
    expect(okRes.issues).toEqual([])

    const legacyHotlineProposal: SeoAiProposal = {
      ...VALID_PROPOSAL,
      new_rank_math_title: 'Đánh giá bếp từ đôi chính hãng tại Bếp Xanh',
      new_rank_math_description:
        'So sánh các dòng bếp từ đôi tiết kiệm điện, hướng dẫn chọn mua theo nhu cầu và tư vấn nhanh qua hotline 0905.663.883 tại Bếp Xanh.',
    }
    const blockedRes = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'bếp từ đôi',
      proposal: legacyHotlineProposal,
      minConfidenceScore: 80,
      brandProfile: {
        allowedHotlines: ['0911222333'],
        enabledPostTypes: ['post', 'product'],
      },
    })
    expect(blockedRes.passed).toBe(false)
    expect(blockedRes.issues.some((i) => i.includes('0905.663.883') && i.includes('0911222333'))).toBe(true)

    const emptyAllowedRes = validateSeoProposal({
      postType: 'post',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'bếp từ đôi',
      proposal: legacyHotlineProposal,
      minConfidenceScore: 80,
      brandProfile: {
        allowedHotlines: [],
        enabledPostTypes: ['post', 'product'],
      },
    })
    expect(emptyAllowedRes.passed).toBe(true)
    expect(emptyAllowedRes.issues).toEqual([])
  })

  it('locks Flatsome page postType to META_ONLY while allowing FAQ on plain page', () => {
    const withFaq: SeoAiProposal = {
      ...VALID_PROPOSAL,
      action_scope: 'META_AND_FAQ',
      suggested_faq_html: '<h2>Câu hỏi thường gặp</h2><h3>Có bảo hành không?</h3><p>Bảo hành 24 tháng.</p>',
    }
    const flatsomePageRes = validateSeoProposal({
      postType: 'page',
      hasFlatsome: true,
      hasExistingFaq: false,
      focusKeyword: 'máy tăm nước',
      proposal: withFaq,
      minConfidenceScore: 80,
      brandProfile: {
        allowedHotlines: [],
        enabledPostTypes: ['post', 'page'],
      },
    })
    expect(flatsomePageRes.passed).toBe(true)
    expect(flatsomePageRes.effectiveScope).toBe('META_ONLY')

    const plainPageRes = validateSeoProposal({
      postType: 'page',
      hasFlatsome: false,
      hasExistingFaq: false,
      focusKeyword: 'máy tăm nước',
      proposal: withFaq,
      minConfidenceScore: 80,
      brandProfile: {
        allowedHotlines: [],
        enabledPostTypes: ['post', 'page'],
      },
    })
    expect(plainPageRes.passed).toBe(true)
    expect(plainPageRes.effectiveScope).toBe('META_AND_FAQ')
  })
})

describe('mergeFaqIntoContent', () => {
  const faq = '<h2>Câu hỏi thường gặp</h2><h3>Nên chọn lực hút bao nhiêu?</h3><p>Từ 5000Pa trở lên.</p>'

  it('appends FAQ wrapped in markers without altering existing images or links', () => {
    const baseHtml = '<p>Mở bài</p><img src="/a.jpg" alt="Robot hút bụi" /><a href="https://ihomestore.vn/sua-robot-hut-bui/">Sửa robot</a>'
    const merged = mergeFaqIntoContent(baseHtml, faq, 'append')
    expect(merged).toContain(baseHtml)
    expect(merged).toContain('<!-- auto-seo-faq:start -->')
    expect(merged).toContain('<!-- auto-seo-faq:end -->')
    expect(merged).toContain(faq)
  })

  it('replaces only the existing FAQ section up to the next H2, preserving trailing images and links', () => {
    const htmlWithFaqAndNextH2 = [
      '<p>Mở bài</p>',
      '<h2>Câu hỏi thường gặp</h2><h3>Câu cũ</h3><p>Trả lời cũ</p>',
      '<h2>Xem thêm tại iHome Store</h2>',
      '<img src="/b.jpg" alt="Ảnh giữ nguyên" />',
      '<a href="https://ihomestore.vn/he-thong-cua-hang/">Hệ thống cửa hàng</a>',
    ].join('\n')
    const merged = mergeFaqIntoContent(htmlWithFaqAndNextH2, faq, 'replace')
    expect(merged).toContain('Nên chọn lực hút bao nhiêu?')
    expect(merged).not.toContain('Trả lời cũ')
    expect(merged).toContain('<h2>Xem thêm tại iHome Store</h2>')
    expect(merged).toContain('<img src="/b.jpg" alt="Ảnh giữ nguyên" />')
    expect(merged).toContain('https://ihomestore.vn/he-thong-cua-hang/')
  })

  it('replaces previously marker-wrapped FAQ cleanly for both legacy and new markers', () => {
    const existingLegacy = `<p>Body</p>\n<!-- ihome-seo-faq:start -->\n<h2>Câu hỏi thường gặp</h2><p>Cũ</p>\n<!-- ihome-seo-faq:end -->\n<p>Footer</p>`
    const mergedLegacy = mergeFaqIntoContent(existingLegacy, faq, 'replace')
    expect(mergedLegacy).toContain('Nên chọn lực hút bao nhiêu?')
    expect(mergedLegacy).not.toContain('<p>Cũ</p>')
    expect(mergedLegacy).not.toContain('<!-- ihome-seo-faq:start -->')
    expect(mergedLegacy).toContain('<!-- auto-seo-faq:start -->')
    expect(mergedLegacy).toContain('<!-- auto-seo-faq:end -->')
    expect(mergedLegacy).toContain('<p>Footer</p>')

    const existingNew = `<p>Body</p>\n<!-- auto-seo-faq:start -->\n<h2>Câu hỏi thường gặp</h2><p>Cũ mới</p>\n<!-- auto-seo-faq:end -->\n<p>Footer</p>`
    const mergedNew = mergeFaqIntoContent(existingNew, faq, 'replace')
    expect(mergedNew).toContain('Nên chọn lực hút bao nhiêu?')
    expect(mergedNew).not.toContain('<p>Cũ mới</p>')
    expect(mergedNew).toContain('<!-- auto-seo-faq:start -->')
    expect(mergedNew).toContain('<!-- auto-seo-faq:end -->')
    expect(mergedNew).toContain('<p>Footer</p>')
  })

  it('preserves preceding H2 sections, handles NFD FAQ headings, and avoids $ replacement corruption', () => {
    const nfdFaqHeading = '<h2><strong>Ca\u0302u ho\u0309i thu\u031bo\u031b\u0300ng ga\u0323\u0306p</strong></h2>'
    const html = [
      '<p>Mở bài</p>',
      '<h2>1. Tiêu chí chọn mua</h2>',
      '<p>Nội dung mục 1 rất quan trọng</p>',
      '<img src="/keep.jpg" alt="Giữ nguyên ảnh này" />',
      '<h2>2. So sánh sản phẩm</h2>',
      '<p>Bảng so sánh giữ nguyên</p>',
      nfdFaqHeading,
      '<h3>Câu cũ</h3><p>Trả lời cũ</p>',
      '<h2>3. Liên hệ iHome Store</h2>',
      '<p>Hotline 0905.663.883</p>',
    ].join('\n')
    const faqWithDollar = '<h2>Câu hỏi thường gặp</h2><h3>Giá bao nhiêu?</h3><p>Khoảng $& 100$.</p>'

    const merged = mergeFaqIntoContent(html, faqWithDollar, 'replace')
    expect(merged).toContain('<h2>1. Tiêu chí chọn mua</h2>')
    expect(merged).toContain('Nội dung mục 1 rất quan trọng')
    expect(merged).toContain('<img src="/keep.jpg" alt="Giữ nguyên ảnh này" />')
    expect(merged).toContain('<h2>2. So sánh sản phẩm</h2>')
    expect(merged).toContain('Bảng so sánh giữ nguyên')
    expect(merged).not.toContain('Trả lời cũ')
    expect(merged).toContain('Khoảng $& 100$.')
    expect(merged).toContain('<h2>3. Liên hệ iHome Store</h2>')
  })
})
