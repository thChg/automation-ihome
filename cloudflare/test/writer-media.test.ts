import { describe, expect, it } from 'vitest'
import { injectInlineImagesIntoHtml, validateSelectedMedia } from '../src/writer/workflow-sanitize'
import type { WordPressMediaCandidate } from '../src/seo/wp-media'

function makeCandidates(): WordPressMediaCandidate[] {
  return [1, 2, 3, 4].map((id) => ({
    id,
    url: `https://ihomestore.vn/uploads/img-${id}.jpg`,
    title: `Ảnh ${id}`,
    altText: '',
    caption: '',
    filename: `img-${id}.jpg`,
    width: 1200,
    height: 800,
  }))
}

describe('validateSelectedMedia', () => {
  it('injects focusKeyword into first inline image ALT when none contain it', () => {
    const result = validateSelectedMedia(
      {
        featuredMediaId: 1,
        inlineImages: [
          { mediaId: 2, heading: 'Mục 1', alt: 'Robot Rapido R6S với hộp chứa bụi 600 ml', caption: 'Hộp bụi dung tích lớn' },
          { mediaId: 3, heading: 'Mục 2', alt: 'Robot Rapido R6S tự quay về đế sạc', caption: 'Tự sạc khi pin yếu' },
        ],
      },
      makeCandidates(),
      'fallback',
      { focusKeyword: 'mua Rapido R6S cũ' },
    )

    expect(result.inlineImages[0]?.alt.toLowerCase()).toContain('mua rapido r6s cũ')
    expect(result.inlineImages[0]!.alt.length).toBeLessThanOrEqual(125)
    expect(result.inlineImages[1]?.alt).toBe('Robot Rapido R6S tự quay về đế sạc')
  })

  it('leaves ALTs untouched when at least one already contains focusKeyword', () => {
    const result = validateSelectedMedia(
      {
        featuredMediaId: 1,
        inlineImages: [
          { mediaId: 2, heading: 'Mục 1', alt: 'Hộp bụi robot', caption: 'Hộp bụi' },
          { mediaId: 3, heading: 'Mục 2', alt: 'Lưu ý khi mua Rapido R6S cũ về đế sạc', caption: 'Đế sạc' },
        ],
      },
      makeCandidates(),
      'fallback',
      { focusKeyword: 'mua Rapido R6S cũ' },
    )

    expect(result.inlineImages[0]?.alt).toBe('Hộp bụi robot')
    expect(result.inlineImages[1]?.alt).toBe('Lưu ý khi mua Rapido R6S cũ về đế sạc')
  })

  it('respects maxInlineImages option (allows 4 for long articles)', () => {
    const raw = {
      featuredMediaId: 1,
      inlineImages: [1, 2, 3, 4].map((id) => ({
        mediaId: id,
        heading: `Mục ${id}`,
        alt: `Ảnh minh họa ${id}`,
        caption: `Chú thích ${id}`,
      })),
    }

    const defaultCap = validateSelectedMedia(raw, makeCandidates(), 'fallback')
    expect(defaultCap.inlineImages).toHaveLength(3)

    const longCap = validateSelectedMedia(raw, makeCandidates(), 'fallback', { maxInlineImages: 4 })
    expect(longCap.inlineImages).toHaveLength(4)
  })

  it('strips stock "công bố" boilerplate from inline image ALTs', () => {
    const result = validateSelectedMedia(
      {
        featuredMediaId: 1,
        inlineImages: [
          {
            mediaId: 2,
            heading: 'Mục 1',
            alt: 'Robot Rapido R6S với khả năng vượt gờ công bố 1,8–2 cm',
            caption: 'Vượt gờ cửa dễ dàng',
          },
        ],
      },
      makeCandidates(),
      'fallback',
      { focusKeyword: 'Rapido R6S' },
    )
    expect(result.inlineImages[0]?.alt).not.toMatch(/công bố/i)
    expect(result.inlineImages[0]?.alt).toContain('1,8–2 cm')
  })
})

describe('injectInlineImagesIntoHtml spacing', () => {
  it('distributes unmatched fallback images evenly across eligible non-FAQ H2s', () => {
    const html = [
      '<h2>Phần một</h2><p>A</p>',
      '<h2>Phần hai</h2><p>B</p>',
      '<h2>Phần ba</h2><p>C</p>',
      '<h2>Phần bốn</h2><p>D</p>',
      '<h2>Phần năm</h2><p>E</p>',
      '<h2>Câu hỏi thường gặp</h2><p>FAQ</p>',
    ].join('\n')

    const result = injectInlineImagesIntoHtml(html, [
      { mediaId: 1, url: 'https://ihomestore.vn/1.jpg', alt: 'Ảnh 1', caption: '', heading: 'Không khớp 1' },
      { mediaId: 2, url: 'https://ihomestore.vn/2.jpg', alt: 'Ảnh 2', caption: '', heading: 'Không khớp 2' },
    ])

    const img1Pos = result.indexOf('https://ihomestore.vn/1.jpg')
    const img2Pos = result.indexOf('https://ihomestore.vn/2.jpg')
    const h2Positions = [
      result.indexOf('<h2>Phần một</h2>'),
      result.indexOf('<h2>Phần hai</h2>'),
      result.indexOf('<h2>Phần ba</h2>'),
      result.indexOf('<h2>Phần bốn</h2>'),
      result.indexOf('<h2>Phần năm</h2>'),
      result.indexOf('<h2>Câu hỏi thường gặp</h2>'),
    ]

    expect(img1Pos).toBeGreaterThan(h2Positions[0]!)
    expect(img1Pos).toBeLessThan(h2Positions[1]!)
    // Second image placed at index floor(1 * 5 / 2) = 2 -> after "Phần ba", NOT "Phần hai"
    expect(img2Pos).toBeGreaterThan(h2Positions[2]!)
    expect(img2Pos).toBeLessThan(h2Positions[3]!)
    expect(img2Pos).toBeLessThan(h2Positions[5]!)
  })
})
