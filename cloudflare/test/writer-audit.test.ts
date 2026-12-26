import { describe, expect, it } from 'vitest'
import { compileArticleWritingPrompt } from '../src/skills/compiler'
import { auditGeneratedBlogSeo } from '../src/writer/workflow-sanitize'
import type { GeneratedArticle } from '../src/seo/wp-publisher'

function makeArticle(overrides: Partial<GeneratedArticle> = {}): GeneratedArticle {
  return {
    seoTitle: 'Mua Rapido R6S cũ: 5 bước kiểm tra trước khi trả tiền',
    h1: 'Kinh nghiệm mua Rapido R6S cũ: 5 bước kiểm tra trước khi trả tiền',
    focusKeyword: 'mua Rapido R6S cũ',
    introduction: '<p>Trước khi mua Rapido R6S cũ hãy kiểm tra kỹ máy và phụ kiện đi kèm.</p>',
    sections: [
      {
        heading: 'Checklist mua Rapido R6S cũ trước khi thanh toán',
        level: 2,
        content: '<p>Kiểm tra tem, số serial, hộp bụi và đế sạc khi mua Rapido R6S cũ.</p>',
      },
    ],
    conclusion: '<p>Chốt giá sau khi chạy thử đầy đủ.</p>',
    metaDescription:
      'Trước khi mua Rapido R6S cũ, hãy kiểm tra tem, phụ kiện, lực hút, pin và bảo hành còn lại để chọn được máy tốt.',
    seoKeywords: ['kiểm tra Rapido R6S cũ'],
    faq: [],
    ...overrides,
  }
}

describe('auditGeneratedBlogSeo hardening', () => {
  it('flags TITLE_MISSING_NUMBER for guide/checklist titles without standalone number', () => {
    const article = makeArticle({
      seoTitle: 'Mua Rapido R6S cũ: Checklist kiểm tra trước khi trả tiền',
    })
    const result = auditGeneratedBlogSeo(article, '<p>mua Rapido R6S cũ</p>', {
      ownOrigin: 'https://ihomestore.vn',
      articleLength: '1000 words',
      availableInternalLinks: 0,
      availableExternalLinks: 0,
    })
    expect(result.issues.map((i) => i.code)).toContain('TITLE_MISSING_NUMBER')
  })

  it('passes TITLE_MISSING_NUMBER when seoTitle contains a standalone number', () => {
    const article = makeArticle({
      seoTitle: 'Mua Rapido R6S cũ: 5 bước kiểm tra trước khi trả tiền',
    })
    const result = auditGeneratedBlogSeo(article, '<p>mua Rapido R6S cũ</p>', {
      ownOrigin: 'https://ihomestore.vn',
      articleLength: '1000 words',
      availableInternalLinks: 0,
      availableExternalLinks: 0,
    })
    expect(result.issues.map((i) => i.code)).not.toContain('TITLE_MISSING_NUMBER')
  })

  it('flags PASSIVE_SELLER_TONE when LLM hedging phrases repeat >= 3 times', () => {
    const hedgingHtml = `
      <p>Kiểm tra tem nếu còn đọc được và đối chiếu ngày mua nếu giấy tờ có ghi.</p>
      <p>Xem dung lượng pin nếu ứng dụng hiển thị và vệ sinh theo hướng dẫn sử dụng.</p>
    `
    const result = auditGeneratedBlogSeo(makeArticle(), hedgingHtml, {
      ownOrigin: 'https://ihomestore.vn',
      articleLength: '1000 words',
      availableInternalLinks: 0,
      availableExternalLinks: 0,
    })
    expect(result.issues.map((i) => i.code)).toContain('PASSIVE_SELLER_TONE')
  })

  it('passes PASSIVE_SELLER_TONE when hedging phrases appear <= 2 times', () => {
    const html = '<p>Xem thông tin theo hướng dẫn sử dụng. Pin sụt nhanh thì nên thay mới.</p>'
    const result = auditGeneratedBlogSeo(makeArticle(), html, {
      ownOrigin: 'https://ihomestore.vn',
      articleLength: '1000 words',
      availableInternalLinks: 0,
      availableExternalLinks: 0,
    })
    expect(result.issues.map((i) => i.code)).not.toContain('PASSIVE_SELLER_TONE')
  })

  it('flags HARDCODED_PRICE and UNSOLICITED_USED_SECTION and skips TITLE_MISSING_NUMBER for COMPARISON intent', () => {
    const article = makeArticle({
      seoTitle: 'Camera 360 Rapido R6S: So sánh LiDAR khi thiếu sáng',
      focusKeyword: 'camera 360 Rapido R6S',
      sections: [
        { heading: 'Giá R6S mới và cách định giá máy cũ', level: 2, content: '<p>Giá 9.676.000 đ</p>' },
      ],
    })
    const result = auditGeneratedBlogSeo(
      article,
      '<p>Giá máy mới 9.676.000 đ. Các bước dưới đây không phải kết quả đo.</p>',
      {
        ownOrigin: 'https://ihomestore.vn',
        articleLength: '1000 words',
        availableInternalLinks: 0,
        availableExternalLinks: 0,
        intent: 'COMPARISON',
      },
    )
    const codes = result.issues.map((i) => i.code)
    expect(codes).toContain('HARDCODED_PRICE')
    expect(codes).toContain('UNSOLICITED_USED_SECTION')
    expect(codes).toContain('META_LEAKAGE')
    expect(codes).not.toContain('TITLE_MISSING_NUMBER')
  })

  it('flags TITLE_FORMULA_REPEATED when recent sibling titles already used ": N bước"', () => {
    const article = makeArticle({
      seoTitle: 'Độ ồn Rapido R6S: 5 bước thử khi làm việc, nghỉ trưa',
      focusKeyword: 'độ ồn Rapido R6S',
    })
    const result = auditGeneratedBlogSeo(article, '<p>độ ồn Rapido R6S</p>', {
      ownOrigin: 'https://ihomestore.vn',
      articleLength: '1000 words',
      availableInternalLinks: 0,
      availableExternalLinks: 0,
      intent: 'HOW_TO',
      recentTitles: ['Rapido R6S không về dock: 5 bước kiểm tra tại nhà'],
    })
    expect(result.issues.map((i) => i.code)).toContain('TITLE_FORMULA_REPEATED')
  })
})

describe('compileArticleWritingPrompt anti-AI-smell instructions', () => {
  it('forbids excessive hedging and repetitive conclusions before FAQ', () => {
    const compiled = compileArticleWritingPrompt(null, {
      taskType: 'SEO_ARTICLE_WRITING',
      siteId: 1,
      skills: [],
      totalChars: 0,
      totalEstimatedTokens: 0,
      warnings: [],
    })
    expect(compiled.systemPrompt).toContain('nếu còn đọc được')
    expect(compiled.systemPrompt).toContain('conclusion (Đoạn kết bài)')
    expect(compiled.systemPrompt).toContain('TUYỆT ĐỐI KHÔNG tóm tắt lặp lại')
  })
})
