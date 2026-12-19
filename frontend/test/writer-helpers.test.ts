import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  evaluateRankMathPreflight,
  parseKeywordLines,
  sanitizePreviewHtml,
} from '../src/features/writer/writer-helpers.ts'

describe('evaluateRankMathPreflight', () => {
  const validInput = {
    h1: 'Robot Hút Bụi Lau Nhà Dreame X40 Ultra: Đánh Giá Chi Tiết',
    seoTitle: 'Robot Hút Bụi Lau Nhà Dreame X40 Ultra Chính Hãng', // 49 chars
    metaDescription:
      'Đánh giá chi tiết robot hút bụi lau nhà Dreame X40 Ultra chính hãng tại iHome Store: lực hút mạnh, tự giặt giẻ nước nóng và bảo hành tận nơi.', // 142 chars
    focusKeyword: 'robot hút bụi lau nhà',
    slug: 'robot-hut-bui-lau-nha-dreame-x40-ultra',
  }

  it('passes all Rank Math preflight checks for a compliant Vietnamese article', () => {
    const checks = evaluateRankMathPreflight(validInput)
    assert.ok(checks.length >= 4)
    for (const check of checks) {
      assert.equal(check.ok, true, `Expected check "${check.key}" to pass, got: ${check.detail}`)
    }
  })

  it('matches Focus Keyword in H1 using NFC normalization and rejects missing/altered keyword', () => {
    // NFD decomposed keyword in H1 vs NFC focusKeyword should still match
    const nfdH1 = 'Robot Hu\u0301t Bu\u0323i Lau Nha\u0300 Dreame X40 Ultra'
    const nfcChecks = evaluateRankMathPreflight({
      ...validInput,
      h1: nfdH1,
      focusKeyword: 'robot hút bụi lau nhà',
    })
    const h1CheckOk = nfcChecks.find((c) => c.key === 'focus_keyword_in_h1')
    assert.ok(h1CheckOk)
    assert.equal(h1CheckOk.ok, true)

    // Missing verbatim keyword
    const missingChecks = evaluateRankMathPreflight({
      ...validInput,
      h1: 'Đánh Giá Robot Dreame X40 Ultra Mới Nhất',
    })
    const h1CheckFail = missingChecks.find((c) => c.key === 'focus_keyword_in_h1')
    assert.ok(h1CheckFail)
    assert.equal(h1CheckFail.ok, false)
  })

  it('enforces SEO Title length 45-60 chars and Meta Description 130-155 chars without &', () => {
    const shortTitleChecks = evaluateRankMathPreflight({
      ...validInput,
      seoTitle: 'Robot Hút Bụi Dreame X40', // too short (< 45)
    })
    assert.equal(shortTitleChecks.find((c) => c.key === 'seo_title')?.ok, false)

    const longTitleChecks = evaluateRankMathPreflight({
      ...validInput,
      seoTitle: 'Robot Hút Bụi Lau Nhà Dreame X40 Ultra Chính Hãng Giá Tốt Nhất Toàn Quốc', // > 60
    })
    assert.equal(longTitleChecks.find((c) => c.key === 'seo_title')?.ok, false)

    const shortDescChecks = evaluateRankMathPreflight({
      ...validInput,
      metaDescription: 'Robot hút bụi lau nhà Dreame X40 Ultra chính hãng giá tốt.', // < 130
    })
    assert.equal(shortDescChecks.find((c) => c.key === 'meta_description')?.ok, false)

    const ampDescChecks = evaluateRankMathPreflight({
      ...validInput,
      metaDescription:
        'Đánh giá chi tiết robot hút bụi & lau nhà Dreame X40 Ultra chính hãng tại iHome Store: lực hút mạnh, tự giặt giẻ nước nóng và bảo hành tận nơi.',
    })
    assert.equal(ampDescChecks.find((c) => c.key === 'meta_description')?.ok, false)
  })

  it('validates evergreen lowercase ASCII slug (rejects diacritics, uppercase, and -2026)', () => {
    const withYear = evaluateRankMathPreflight({
      ...validInput,
      slug: 'robot-hut-bui-lau-nha-2026',
    })
    assert.equal(withYear.find((c) => c.key === 'evergreen_slug')?.ok, false)

    const withDiacritics = evaluateRankMathPreflight({
      ...validInput,
      slug: 'robot-hút-bụi-lau-nhà',
    })
    assert.equal(withDiacritics.find((c) => c.key === 'evergreen_slug')?.ok, false)

    const withUppercase = evaluateRankMathPreflight({
      ...validInput,
      slug: 'Robot-Hut-Bui-Dreame',
    })
    assert.equal(withUppercase.find((c) => c.key === 'evergreen_slug')?.ok, false)
  })
})

describe('sanitizePreviewHtml', () => {
  it('preserves safe allowlisted tags, tables, and safe https/relative links', () => {
    const safeHtml =
      '<h2>Đánh giá Dreame X40</h2><p>Lực hút <strong>12.000Pa</strong> rất mạnh.</p>' +
      '<table><thead><tr><th>Thông số</th><th>Giá trị</th></tr></thead>' +
      '<tbody><tr><td>Pin</td><td>6400mAh</td></tr></tbody></table>' +
      '<p><a href="https://ihomestore.vn/x">Link</a> và <a href="/san-pham/dreame-x40/">Nội bộ</a></p>'

    const result = sanitizePreviewHtml(safeHtml)
    assert.ok(result.includes('<h2>Đánh giá Dreame X40</h2>'))
    assert.ok(result.includes('<strong>12.000Pa</strong>'))
    assert.ok(result.includes('<table><thead><tr><th>Thông số</th><th>Giá trị</th></tr></thead>'))
    assert.ok(result.includes('<a href="https://ihomestore.vn/x">Link</a>'))
    assert.ok(result.includes('<a href="/san-pham/dreame-x40/">Nội bộ</a>'))
  })

  it('strips <script>, <style>, <iframe>, on* event handlers, and javascript:/data: hrefs', () => {
    const dirtyHtml = [
      '<h2 onclick="evil()">Tiêu đề an toàn</h2>',
      '<script>alert(1)</script>',
      '<style>body { display: none; }</style>',
      '<iframe src="x"></iframe>',
      '<iframe src="https://evil.example/embed">',
      '<p onmouseover="steal()">Đoạn văn bản</p>',
      '<a href="javascript:alert(1)" onclick="evil()">Bấm vào đây</a>',
      '<a href="java&#x09;script:alert(2)">Encoded JS</a>',
      '<a href="javascript&colon;alert(5)">Named Entity JS</a>',
      '<scr<script>alert(6)</script>',
      '<a href="data:text/html,<script>alert(3)</script>">Data URI</a>',
      '<a href="//evil.example/phish">Protocol relative</a>',
      '<img src="x" onerror="alert(4)">',
    ].join('')

    const result = sanitizePreviewHtml(dirtyHtml)

    assert.ok(result.includes('<h2>Tiêu đề an toàn</h2>'))
    assert.ok(result.includes('<p>Đoạn văn bản</p>'))
    assert.ok(!result.toLowerCase().includes('<script'))
    assert.ok(!result.includes('alert(1)'))
    assert.ok(!result.includes('alert(6)'))
    assert.ok(!result.toLowerCase().includes('<style'))
    assert.ok(!result.includes('display: none'))
    assert.ok(!result.toLowerCase().includes('<iframe'))
    assert.ok(!result.toLowerCase().includes('onclick'))
    assert.ok(!result.toLowerCase().includes('onmouseover'))
    assert.ok(!result.toLowerCase().includes('onerror'))
    assert.ok(!result.toLowerCase().includes('javascript:'))
    assert.ok(!result.toLowerCase().includes('data:text/html'))
    assert.ok(!result.includes('//evil.example'))
    assert.ok(!result.toLowerCase().includes('<img'))
  })

  it('preserves valid query params like &tab= and &colon= while blocking entity-encoded javascript: hrefs', () => {
    const html = [
      '<p><a href="https://ihomestore.vn/sp?x=1&tab=specs&colon=2">Thông số kỹ thuật</a></p>',
      '<p><a href="https://ihomestore.vn/sp?x=1&amp;newline=0&amp;tab=reviews">Đánh giá</a></p>',
      '<p><a href="&#106;avascript:alert(1)">Numeric Entity JS</a></p>',
      '<p><a href="&#106avascript:alert(2)">Numeric Without Semicolon JS</a></p>',
      '<p><a href="&tab;javascript:alert(3)">Named Tab JS</a></p>',
      '<p><a href="&newline;javascript:alert(4)">Named Newline JS</a></p>',
    ].join('')

    const result = sanitizePreviewHtml(html)

    assert.ok(
      result.includes('<a href="https://ihomestore.vn/sp?x=1&amp;tab=specs&amp;colon=2">Thông số kỹ thuật</a>'),
      `Expected query URL with &tab= and &colon= to be preserved, got: ${result}`,
    )
    assert.ok(
      result.includes('<a href="https://ihomestore.vn/sp?x=1&amp;newline=0&amp;tab=reviews">Đánh giá</a>'),
      `Expected query URL with &amp;newline= and &amp;tab= to be preserved, got: ${result}`,
    )
    assert.ok(result.includes('<a>Numeric Entity JS</a>'))
    assert.ok(result.includes('<a>Numeric Without Semicolon JS</a>'))
    assert.ok(result.includes('<a>Named Tab JS</a>'))
    assert.ok(result.includes('<a>Named Newline JS</a>'))
    assert.ok(!result.toLowerCase().includes('javascript:'))
    assert.ok(!result.toLowerCase().includes('alert('))
  })

  it('preserves safe #anchor TOC hrefs and safe heading id attributes while stripping unsafe ids', () => {
    const tocHtml = [
      '<h2>Nội dung chính</h2><ul><li><a href="#tong-quan-san-pham">Tổng quan</a></li><li><a href="#javascript:evil">Bad Anchor</a></li></ul>',
      '<h2 id="tong-quan-san-pham" onclick="evil()">Tổng quan sản phẩm</h2>',
      '<h3 id="bad id spaces">Mục con</h3>',
    ].join('')

    const result = sanitizePreviewHtml(tocHtml)
    assert.ok(result.includes('<a href="#tong-quan-san-pham">Tổng quan</a>'))
    assert.ok(result.includes('<a>Bad Anchor</a>'))
    assert.ok(result.includes('<h2 id="tong-quan-san-pham">Tổng quan sản phẩm</h2>'))
    assert.ok(result.includes('<h3>Mục con</h3>'))
  })
})

describe('parseKeywordLines', () => {
  it('trims blank lines, deduplicates case-insensitively, and caps at 10 by default', () => {
    const raw = [
      '  ',
      'Robot hút bụi lau nhà',
      'robot hút bụi lau nhà',
      '  ROBOT HÚT BỤI LAU NHÀ  ',
      'Máy lọc không khí',
      '',
      'Từ khóa 3',
      'Từ khóa 4',
      'Từ khóa 5',
      'Từ khóa 6',
      'Từ khóa 7',
      'Từ khóa 8',
      'Từ khóa 9',
      'Từ khóa 10',
      'Từ khóa 11',
      'Từ khóa 12',
    ].join('\n')

    const parsed = parseKeywordLines(raw)
    assert.equal(parsed.length, 10)
    assert.equal(parsed[0], 'Robot hút bụi lau nhà')
    assert.equal(parsed[1], 'Máy lọc không khí')
    assert.equal(parsed[9], 'Từ khóa 10')
  })

  it('respects a custom maxCount argument', () => {
    const parsed = parseKeywordLines('A\nB\nC\nD', 2)
    assert.deepEqual(parsed, ['A', 'B'])
  })
})
