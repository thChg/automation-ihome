import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  parseClientMarkdownPreview,
  TASK_TYPE_LABELS,
} from '../src/features/skills/skill-helpers.ts'

describe('TASK_TYPE_LABELS', () => {
  it('provides Vietnamese labels for all four AI skill task types', () => {
    assert.equal(typeof TASK_TYPE_LABELS.SEO_ARTICLE_WRITING, 'string')
    assert.equal(typeof TASK_TYPE_LABELS.SEO_AUDIT_OPTIMIZE, 'string')
    assert.equal(typeof TASK_TYPE_LABELS.COMPETITOR_RESEARCH, 'string')
    assert.equal(typeof TASK_TYPE_LABELS.WOOCOMMERCE_PRODUCT_WRITING, 'string')
    assert.ok(TASK_TYPE_LABELS.SEO_ARTICLE_WRITING.length > 0)
    assert.ok(TASK_TYPE_LABELS.SEO_AUDIT_OPTIMIZE.length > 0)
    assert.ok(TASK_TYPE_LABELS.COMPETITOR_RESEARCH.length > 0)
    assert.ok(TASK_TYPE_LABELS.WOOCOMMERCE_PRODUCT_WRITING.length > 0)
  })
})

describe('parseClientMarkdownPreview', () => {
  it('extracts name, >- multiline description, stripped body, and token estimation from YAML frontmatter', () => {
    const raw = [
      '---',
      'name: ihomestore-rankmath-seo',
      'description: >-',
      '  Quy chuẩn viết bài SEO Rank Math cho ihomestore.vn,',
      '  tối ưu H1, Meta Description và FAQ chuẩn tiếng Việt.',
      '---',
      '',
      '# Quy chuẩn viết bài',
      '',
      'Luôn kiểm tra Focus Keyword và độ dài SEO Title.',
    ].join('\n')

    const parsed = parseClientMarkdownPreview(raw, 'SKILL.md')
    assert.equal(parsed.name, 'ihomestore-rankmath-seo')
    assert.equal(
      parsed.description,
      'Quy chuẩn viết bài SEO Rank Math cho ihomestore.vn, tối ưu H1, Meta Description và FAQ chuẩn tiếng Việt.',
    )
    assert.equal(
      parsed.contentMd,
      '# Quy chuẩn viết bài\n\nLuôn kiểm tra Focus Keyword và độ dài SEO Title.',
    )
    assert.equal(parsed.contentChars, parsed.contentMd.length)
    assert.equal(parsed.estimatedTokens, Math.ceil(parsed.contentMd.length / 3.5))
  })

  it('falls back to first H1 heading outside fenced code blocks when frontmatter has no name', () => {
    const raw = [
      '```markdown',
      '# Heading bên trong code block phải bị bỏ qua',
      '```',
      '',
      '# Hướng dẫn tối ưu bài viết sản phẩm',
      '',
      'Nội dung hướng dẫn chi tiết.',
    ].join('\n')

    const parsed = parseClientMarkdownPreview(raw, 'fallback-file.md')
    assert.equal(parsed.name, 'Hướng dẫn tối ưu bài viết sản phẩm')
    assert.equal(parsed.description, '')
    assert.equal(parsed.contentChars, parsed.contentMd.length)
    assert.equal(parsed.estimatedTokens, Math.ceil(parsed.contentChars / 3.5))
  })

  it('falls back to filename stem when neither frontmatter name nor H1 exists', () => {
    const raw = '## Quy tắc giọng văn\n\nViết ngắn gọn, tự nhiên, tránh lặp từ.'
    const parsed = parseClientMarkdownPreview(raw, 'folder/brand-voice-guide.markdown')
    assert.equal(parsed.name, 'brand-voice-guide')
    assert.equal(parsed.description, '')
    assert.equal(parsed.contentMd, raw)
    assert.equal(parsed.contentChars, raw.length)
    assert.equal(parsed.estimatedTokens, Math.ceil(raw.length / 3.5))
  })

  it('normalizes CRLF, BOM, and Unicode NFD to NFC and handles empty body safely', () => {
    const nfdTitle = 'To\u0302i u\u031bu SEO'
    const raw = `\uFEFF---\r\nname: "${nfdTitle}"\r\n---\r\n\r\n`
    const parsed = parseClientMarkdownPreview(raw, 'empty.md')
    assert.equal(parsed.name, nfdTitle.normalize('NFC'))
    assert.equal(parsed.contentMd, '')
    assert.equal(parsed.contentChars, 0)
    assert.equal(parsed.estimatedTokens, 0)
  })
})
