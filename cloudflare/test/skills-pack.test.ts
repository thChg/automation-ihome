import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compileTaskPromptPreview } from '../src/skills/compiler'
import { deriveSkillSlug, parseMarkdownSkill } from '../src/skills/parser'
import {
  SKILL_HARD_CHAR_LIMIT,
  SKILL_SOFT_TOKEN_WARNING,
  type AiSkillRecord,
  type AiSkillTaskType,
  type ResolvedSkillBundle,
} from '../src/skills/types'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const SKILLS_DIR = path.resolve(TEST_DIR, '../../docs/skills')
const FORBIDDEN_TOOL_LEAK_RE = /call_mcp_tool|ihome\/|rank-math\/|mcp-adapter/i

export async function loadAndParseSkillFile(filename: string) {
  const fullPath = path.join(SKILLS_DIR, filename)
  const raw = await readFile(fullPath, 'utf8')
  const parsed = parseMarkdownSkill(raw, filename)
  return { raw, parsed }
}

export function buildSingleSkillBundle(
  taskType: AiSkillTaskType,
  filename: string,
  parsed: ReturnType<typeof parseMarkdownSkill>,
): ResolvedSkillBundle {
  const skillRecord: AiSkillRecord = {
    id: 1,
    slug: deriveSkillSlug(parsed.name, filename),
    name: parsed.name,
    description: parsed.description,
    contentMd: parsed.contentMd,
    scope: 'GLOBAL',
    siteId: null,
    isActive: true,
    sourceFilename: filename,
    contentChars: parsed.contentChars,
    estimatedTokens: parsed.estimatedTokens,
    createdBy: 1,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    taskBindings: [{ taskType, isEnabled: true, sortOrder: 10 }],
  }

  return {
    taskType,
    siteId: null,
    skills: [skillRecord],
    totalChars: parsed.contentChars,
    estimatedTokens: parsed.estimatedTokens,
    exceedsSoftWarning: parsed.estimatedTokens > SKILL_SOFT_TOKEN_WARNING,
    exceedsHardLimit: parsed.contentChars > SKILL_HARD_CHAR_LIMIT,
    warnings: [],
  }
}

describe('AI Skills Pack (Gia Dụng – Công Nghệ)', () => {
  it('parses and compiles 01-seo-article-writing.md within token and editorial guardrails', async () => {
    const filename = '01-seo-article-writing.md'
    const { parsed } = await loadAndParseSkillFile(filename)

    expect(parsed.name).toBe('Biên Tập Bài Viết SEO & Review Gia Dụng Công Nghệ')
    expect(parsed.description.length).toBeGreaterThanOrEqual(60)
    expect(parsed.contentMd).toBe(parsed.contentMd.normalize('NFC'))
    expect(parsed.estimatedTokens).toBeGreaterThanOrEqual(1500)
    expect(parsed.estimatedTokens).toBeLessThanOrEqual(2600)
    expect(parsed.contentMd).not.toMatch(FORBIDDEN_TOOL_LEAK_RE)

    // Covers all 3 editorial skeletons + FAQ deduplication + unverified data anti-fabrication + Vietnamese humanizer
    expect(parsed.contentMd).toContain('Sườn A')
    expect(parsed.contentMd).toContain('Sườn B')
    expect(parsed.contentMd).toContain('Sườn C')
    expect(parsed.contentMd).toMatch(/sections[\s\S]*Câu hỏi thường gặp|Câu hỏi thường gặp[\s\S]*sections/)
    expect(parsed.contentMd).toMatch(/không đoán mò|cấm tự bịa|không tự bịa/i)
    expect(parsed.contentMd).toContain('Không chỉ')
    expect(parsed.contentMd).toContain('—')

    const bundle = buildSingleSkillBundle('SEO_ARTICLE_WRITING', filename, parsed)
    const compiled = compileTaskPromptPreview('SEO_ARTICLE_WRITING', null, bundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.bundle.exceedsSoftWarning).toBe(false)
    expect(compiled.bundle.exceedsHardLimit).toBe(false)
    expect(compiled.systemPrompt).toContain(parsed.name)
  })

  it('parses and compiles 02-woocommerce-product-writing.md within token and Baymard CRO guardrails', async () => {
    const filename = '02-woocommerce-product-writing.md'
    const { parsed } = await loadAndParseSkillFile(filename)

    expect(parsed.name).toBe('Mô Tả Sản Phẩm Gia Dụng Công Nghệ WooCommerce (Baymard CRO)')
    expect(parsed.description.length).toBeGreaterThanOrEqual(60)
    expect(parsed.contentMd).toBe(parsed.contentMd.normalize('NFC'))
    expect(parsed.estimatedTokens).toBeGreaterThanOrEqual(1500)
    expect(parsed.estimatedTokens).toBeLessThanOrEqual(2600)
    expect(parsed.contentMd).not.toMatch(FORBIDDEN_TOOL_LEAK_RE)

    // Covers technical unit preservation, shortDescriptionHtml 4-5 bullets, 5 H2 blocks, 2-column specs table, price safety & anti-AI fluff
    expect(parsed.contentMd).toContain('Pa')
    expect(parsed.contentMd).toContain('mAh')
    expect(parsed.contentMd).toContain('dB')
    expect(parsed.contentMd).toContain('shortDescriptionHtml')
    expect(parsed.contentMd).toContain('descriptionHtml')
    expect(parsed.contentMd).toMatch(/bảng.*2 cột|Thông số.*Giá trị/i)
    expect(parsed.contentMd).toMatch(/đối thủ/i)
    expect(parsed.contentMd).toContain('Không chỉ')
    // Ensures seoTitle (45-60 chars) is separated from metaDescription (130-155 chars) so long model focusKeywords do not overflow 60 chars
    expect(parsed.contentMd).not.toContain('`seoTitle` & `metaDescription`:')
    expect(parsed.contentMd).toMatch(/`seoTitle`\s*\(48–58 ký tự, nằm gọn trong chuẩn 45–60\)/)
    expect(parsed.contentMd).toMatch(/`metaDescription`\s*\(130–155 ký tự\)/)
    expect(parsed.contentMd).toContain('productTitle')
    expect(parsed.contentMd).toContain('imageAlts')
    expect(parsed.contentMd).toContain('LIÊN KẾT ĐÃ XÁC THỰC')
    expect(parsed.contentMd).toMatch(/\[Gợi ý ảnh|\[Internal Link|\[Cần bổ sung/)
    expect(parsed.contentMd).toMatch(/rào đón|phòng thủ/i)
    expect(parsed.contentMd).toContain('Câu hỏi thường gặp')

    const bundle = buildSingleSkillBundle('WOOCOMMERCE_PRODUCT_WRITING', filename, parsed)
    const compiled = compileTaskPromptPreview('WOOCOMMERCE_PRODUCT_WRITING', null, bundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.bundle.exceedsSoftWarning).toBe(false)
    expect(compiled.bundle.exceedsHardLimit).toBe(false)
    expect(compiled.systemPrompt).toContain(parsed.name)
  })

  it('parses and compiles 03-seo-audit-optimize.md within token and GSC CTR guardrails', async () => {
    const filename = '03-seo-audit-optimize.md'
    const { parsed } = await loadAndParseSkillFile(filename)

    expect(parsed.name).toBe('Chẩn Đoán GSC & Tối Ưu CTR Ngành Gia Dụng Công Nghệ')
    expect(parsed.description.length).toBeGreaterThanOrEqual(60)
    expect(parsed.contentMd).toBe(parsed.contentMd.normalize('NFC'))
    expect(parsed.estimatedTokens).toBeGreaterThanOrEqual(1500)
    expect(parsed.estimatedTokens).toBeLessThanOrEqual(2600)
    expect(parsed.contentMd).not.toMatch(FORBIDDEN_TOOL_LEAK_RE)

    // Covers all 3 issue_type funnels, GSC top queries, existing FAQ safety lock, actionable recommendations & confidence score
    expect(parsed.contentMd).toContain('LOW_CTR')
    expect(parsed.contentMd).toContain('QUICK_WIN')
    expect(parsed.contentMd).toContain('DECAY')
    expect(parsed.contentMd).toContain('top_10_gsc_queries')
    expect(parsed.contentMd).toContain('has_existing_faq')
    expect(parsed.contentMd).toContain('META_ONLY')
    expect(parsed.contentMd).toContain('META_AND_FAQ')
    expect(parsed.contentMd).toContain('content_recommendations')
    expect(parsed.contentMd).toContain('confidence_score')

    const bundle = buildSingleSkillBundle('SEO_AUDIT_OPTIMIZE', filename, parsed)
    const compiled = compileTaskPromptPreview('SEO_AUDIT_OPTIMIZE', null, bundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.bundle.exceedsSoftWarning).toBe(false)
    expect(compiled.bundle.exceedsHardLimit).toBe(false)
    expect(compiled.systemPrompt).toContain(parsed.name)
  })

  it('parses and compiles 04-competitor-research.md within token and Information Gain guardrails', async () => {
    const filename = '04-competitor-research.md'
    const { parsed } = await loadAndParseSkillFile(filename)

    expect(parsed.name).toBe('Giải Phẫu SERP & Chiến Lược Information Gain Gia Dụng Công Nghệ')
    expect(parsed.description.length).toBeGreaterThanOrEqual(60)
    expect(parsed.contentMd).toBe(parsed.contentMd.normalize('NFC'))
    expect(parsed.estimatedTokens).toBeGreaterThanOrEqual(1500)
    expect(parsed.estimatedTokens).toBeLessThanOrEqual(2600)
    expect(parsed.contentMd).not.toMatch(FORBIDDEN_TOOL_LEAK_RE)

    // Covers dual-input SERP handling, 5 smart-home Information Gain pillars, and H2:/H3: outline formatting
    expect(parsed.contentMd).toContain('summary')
    expect(parsed.contentMd).toContain('competitorAngles')
    expect(parsed.contentMd).toContain('contentGaps')
    expect(parsed.contentMd).toContain('recommendedOutline')
    expect(parsed.contentMd).toContain('Information Gain')
    expect(parsed.contentMd).toContain('H2:')
    expect(parsed.contentMd).toContain('H3:')
    expect(parsed.contentMd).toMatch(/không bịa URL|cấm bịa URL/i)

    const bundle = buildSingleSkillBundle('COMPETITOR_RESEARCH', filename, parsed)
    const compiled = compileTaskPromptPreview('COMPETITOR_RESEARCH', null, bundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.bundle.exceedsSoftWarning).toBe(false)
    expect(compiled.bundle.exceedsHardLimit).toBe(false)
    expect(compiled.systemPrompt).toContain(parsed.name)
  })
})
