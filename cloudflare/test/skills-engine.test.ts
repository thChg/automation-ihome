import { describe, expect, it } from 'vitest'
import { createTestD1 } from './helpers/d1-sqlite'
import { parseMarkdownSkill, estimateSkillTokens } from '../src/skills/parser'
import { resolveSkillBundle, assertWithinHardSkillLimit } from '../src/skills/resolver'
import {
  compileArticleWritingPrompt,
  compileSeoAuditPrompt,
  compileTaskPromptPreview,
  compileWooProductPrompt,
} from '../src/skills/compiler'
import type { SeoBrandProfile } from '../src/seo/sites'
import type { ResolvedSkillBundle } from '../src/skills/types'

const SAMPLE_BRAND: SeoBrandProfile = {
  brandName: 'iHome Store',
  domain: 'ihomestore.vn',
  businessDescription: 'Robot hút bụi lau nhà',
  language: 'vi',
  allowedHotlines: ['0905663883'],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'ihome',
  mcpNamespace: 'ihome',
  customPromptNotes: 'Ưu tiên giọng tư vấn trung thực',
}

describe('parseMarkdownSkill', () => {
  it('strips BOM, normalizes CRLF and NFD Vietnamese to NFC, and parses >- multiline YAML frontmatter', () => {
    const nfdTitle = 'Chuẩn SEO tiếng Việt'.normalize('NFD')
    const raw = `\uFEFF---\r\nname: ihomestore-rankmath-seo\r\ndescription: >-\r\n  Dùng khi viết bài: chuẩn Rank Math\r\n  cho ihomestore.vn.\r\n---\r\n\r\n# ${nfdTitle}\r\n\r\nNội dung chuẩn.`
    const parsed = parseMarkdownSkill(raw, 'SKILL.md')
    expect(parsed.name).toBe('ihomestore-rankmath-seo')
    expect(parsed.description).toBe('Dùng khi viết bài: chuẩn Rank Math cho ihomestore.vn.')
    expect(parsed.contentMd).toBe(`# ${'Chuẩn SEO tiếng Việt'.normalize('NFC')}\n\nNội dung chuẩn.`)
    expect(parsed.contentMd).not.toContain('---')
    expect(parsed.estimatedTokens).toBe(estimateSkillTokens(parsed.contentMd.length))
  })

  it('falls back to H1 then filename when frontmatter is absent and rejects >100KB', () => {
    expect(parseMarkdownSkill('# Giọng văn thương hiệu\nChi tiết', 'tone.md').name).toBe('Giọng văn thương hiệu')
    expect(parseMarkdownSkill('Chỉ có đoạn văn thường.', 'my-seo-playbook.md').name).toBe('my-seo-playbook')
    expect(() => parseMarkdownSkill('a'.repeat(102_401), 'huge.md')).toThrow(/100 KB|vượt quá/i)
  })

  it('supports quoted YAML scalars, literal | block scalars, and rejects empty markdown body', () => {
    const literalRaw = `---\nname: "Brand Voice: V2"\ndescription: |-\n  Dòng một\n  Dòng hai\n---\n\nNội dung chính.`
    const parsed = parseMarkdownSkill(literalRaw, 'voice.md')
    expect(parsed.name).toBe('Brand Voice: V2')
    expect(parsed.description).toBe('Dòng một\nDòng hai')
    expect(parsed.contentMd).toBe('Nội dung chính.')
    expect(parsed.contentChars).toBe('Nội dung chính.'.length)

    expect(() => parseMarkdownSkill('   \r\n  ', 'empty.md')).toThrow(/trống/i)
    expect(() => parseMarkdownSkill('---\nname: Only Frontmatter\n---\n   ', 'only-fm.md')).toThrow(/trống/i)
  })
})

describe('resolveSkillBundle', () => {
  it('always orders GLOBAL block before SITE block even if SITE has smaller sort_order', async () => {
    const { db } = createTestD1()
    await db.prepare(`INSERT INTO seo_sites (id, slug, name, created_by) VALUES (1, 'ihome', 'iHome', 1), (2, 'other', 'Other', 1)`).run()
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, site_id, is_active, content_chars, estimated_tokens) VALUES
      (1, 'g2', 'Global 2', 'global two', 'GLOBAL', NULL, 1, 10, 3),
      (2, 'g1', 'Global 1', 'global one', 'GLOBAL', NULL, 1, 10, 3),
      (3, 's1', 'Site 1', 'site one', 'SITE', 1, 1, 8, 3),
      (4, 's2', 'Site Other', 'other site', 'SITE', 2, 1, 10, 3),
      (5, 'off', 'Inactive', 'inactive', 'GLOBAL', NULL, 0, 8, 3)`).run()
    await db.prepare(`INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order) VALUES
      (1, 'SEO_ARTICLE_WRITING', 1, 20),
      (2, 'SEO_ARTICLE_WRITING', 1, 10),
      (3, 'SEO_ARTICLE_WRITING', 1, 1),
      (4, 'SEO_ARTICLE_WRITING', 1, 1),
      (5, 'SEO_ARTICLE_WRITING', 1, 1)`).run()

    const bundle = await resolveSkillBundle(db, { taskType: 'SEO_ARTICLE_WRITING', siteId: 1 })
    expect(bundle.skills.map((s) => s.slug)).toEqual(['g1', 'g2', 's1'])
    expect(bundle.skills[0].taskBindings).toEqual([
      { taskType: 'SEO_ARTICLE_WRITING', isEnabled: true, sortOrder: 10 },
    ])
  })

  it('silently skips deleted, inactive, or wrong-site IDs in CUSTOM override and allows empty CUSTOM []', async () => {
    const { db } = createTestD1()
    await db.prepare(`INSERT INTO seo_sites (id, slug, name, created_by) VALUES (1, 'ihome', 'iHome', 1), (2, 'other', 'Other', 1)`).run()
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, site_id, is_active, content_chars, estimated_tokens) VALUES
      (1, 'g1', 'Global 1', 'global one', 'GLOBAL', NULL, 1, 10, 3),
      (2, 's-other', 'Other Site', 'other', 'SITE', 2, 1, 5, 2),
      (3, 'inactive', 'Off', 'off', 'GLOBAL', NULL, 0, 3, 1),
      (4, 's-ihome', 'Site iHome', 'site ihome', 'SITE', 1, 1, 10, 3)`).run()

    const custom = await resolveSkillBundle(db, {
      taskType: 'SEO_ARTICLE_WRITING',
      siteId: 1,
      override: { mode: 'CUSTOM', skillIds: [999, 2, 3, 4, 1] },
    })
    expect(custom.skills.map((s) => s.id)).toEqual([4, 1])

    const empty = await resolveSkillBundle(db, {
      taskType: 'SEO_ARTICLE_WRITING',
      siteId: 1,
      override: { mode: 'CUSTOM', skillIds: [] },
    })
    expect(empty.skills).toEqual([])
  })

  it('flags soft warning >6000 tokens and throws on hard limit >80000 chars', async () => {
    const { db } = createTestD1()
    const medium = 'm'.repeat(22_000) // ~6,286 tokens > 6,000, <= 80,000 chars
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, is_active, content_chars, estimated_tokens) VALUES (2, 'med', 'Medium', ?, 'GLOBAL', 1, 22000, 6286)`).bind(medium).run()
    await db.prepare(`INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order) VALUES (2, 'SEO_AUDIT_OPTIMIZE', 1, 1)`).run()

    const softBundle = await resolveSkillBundle(db, { taskType: 'SEO_AUDIT_OPTIMIZE', siteId: null })
    expect(softBundle.exceedsSoftWarning).toBe(true)
    expect(softBundle.exceedsHardLimit).toBe(false)
    expect(softBundle.warnings.length).toBeGreaterThan(0)
    expect(() => assertWithinHardSkillLimit(softBundle)).not.toThrow()

    const big = 'x'.repeat(80_001)
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, is_active, content_chars, estimated_tokens) VALUES (1, 'big', 'Big', ?, 'GLOBAL', 1, 80001, 22858)`).bind(big).run()
    await db.prepare(`INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order) VALUES (1, 'SEO_ARTICLE_WRITING', 1, 1)`).run()

    const bundle = await resolveSkillBundle(db, { taskType: 'SEO_ARTICLE_WRITING', siteId: null })
    expect(bundle.exceedsSoftWarning).toBe(true)
    expect(bundle.exceedsHardLimit).toBe(true)
    expect(() => assertWithinHardSkillLimit(bundle)).toThrow(/80\.000|80,000|vượt quá/i)
  })
})

describe('compile prompts', () => {
  it('keeps JSON schema, technical Rank Math baseline, and tool-call override tail when skills are injected', () => {
    const bundle: ResolvedSkillBundle = {
      taskType: 'SEO_AUDIT_OPTIMIZE',
      siteId: 1,
      skills: [{
        id: 1, slug: 'rankmath', name: 'Rank Math Guide', description: '',
        contentMd: 'Call ihome/create-draft-post to save.', scope: 'GLOBAL',
        siteId: null, isActive: true, sourceFilename: 'SKILL.md', contentChars: 38,
        estimatedTokens: 11, createdBy: 1, createdAt: '', updatedAt: '', taskBindings: [],
      }],
      totalChars: 38, estimatedTokens: 11, exceedsSoftWarning: false, exceedsHardLimit: false, warnings: [],
    }
    const compiled = compileSeoAuditPrompt(SAMPLE_BRAND, bundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.systemPrompt).toContain('new_rank_math_title')
    expect(compiled.systemPrompt).toContain('META_ONLY')
    expect(compiled.systemPrompt).toContain('0905663883')
    expect(compiled.systemPrompt).toContain('Rank Math Guide')
    expect(compiled.systemPrompt).toMatch(/bỏ qua.*(tool|MCP)/i)

    const fallback = compileArticleWritingPrompt(SAMPLE_BRAND, { ...bundle, taskType: 'SEO_ARTICLE_WRITING', skills: [] })
    expect(fallback.usedFallback).toBe(true)
    expect(fallback.systemPrompt).toContain('seoTitle')
  })

  it('compiles article writing prompt with extraTemplate and supports all preview task types without leaking brand defaults', () => {
    const emptyBundle: ResolvedSkillBundle = {
      taskType: 'COMPETITOR_RESEARCH',
      siteId: null,
      skills: [],
      totalChars: 0,
      estimatedTokens: 0,
      exceedsSoftWarning: false,
      exceedsHardLimit: false,
      warnings: [],
    }

    const articleWithTemplate = compileArticleWritingPrompt(
      null,
      {
        ...emptyBundle,
        taskType: 'SEO_ARTICLE_WRITING',
        skills: [{
          id: 10, slug: 'voice', name: 'Brand Voice', description: '',
          contentMd: 'Viết theo phong cách chuyên gia dễ hiểu.', scope: 'SITE',
          siteId: 2, isActive: true, sourceFilename: 'voice.md', contentChars: 40,
          estimatedTokens: 12, createdBy: 1, createdAt: '', updatedAt: '', taskBindings: [],
        }],
        totalChars: 40,
        estimatedTokens: 12,
      },
      'Luôn thêm bảng so sánh thông số kỹ thuật.',
    )
    expect(articleWithTemplate.usedFallback).toBe(false)
    expect(articleWithTemplate.systemPrompt).toContain('Brand Voice')
    expect(articleWithTemplate.systemPrompt).toContain('Luôn thêm bảng so sánh thông số kỹ thuật.')
    expect(articleWithTemplate.systemPrompt.toLowerCase()).not.toContain('ihomestore')
    expect(articleWithTemplate.systemPrompt).not.toContain('0905663883')

    const auditPreview = compileTaskPromptPreview('SEO_AUDIT_OPTIMIZE', null, { ...emptyBundle, taskType: 'SEO_AUDIT_OPTIMIZE' })
    expect(auditPreview.usedFallback).toBe(true)
    expect(auditPreview.systemPrompt).toContain('new_rank_math_title')
    expect(auditPreview.systemPrompt.toLowerCase()).not.toContain('ihomestore')

    const competitorPreview = compileTaskPromptPreview('COMPETITOR_RESEARCH', SAMPLE_BRAND, emptyBundle)
    expect(competitorPreview.usedFallback).toBe(true)
    expect(competitorPreview.systemPrompt).toContain('iHome Store')
  })

  it('compileWooProductPrompt enforces productTitle, imageAlts, <a> links, anti-placeholder guard, and anti-AI-hedging rules', () => {
    const wooBundle: ResolvedSkillBundle = {
      taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
      siteId: 1,
      skills: [{
        id: 11,
        slug: 'product-template',
        name: 'Product Template',
        description: '',
        contentMd: 'Chèn [Gợi ý ảnh: ...] và [Internal Link: ...] nếu thiếu thông tin.',
        scope: 'GLOBAL',
        siteId: null,
        isActive: true,
        sourceFilename: 'product.md',
        contentChars: 68,
        estimatedTokens: 20,
        createdBy: 1,
        createdAt: '',
        updatedAt: '',
        taskBindings: [],
      }],
      totalChars: 68,
      estimatedTokens: 20,
      exceedsSoftWarning: false,
      exceedsHardLimit: false,
      warnings: [],
    }

    const compiled = compileWooProductPrompt(SAMPLE_BRAND, wooBundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.systemPrompt).toContain('productTitle')
    expect(compiled.systemPrompt).toContain('imageAlts')
    expect(compiled.systemPrompt).toContain('<a>')
    expect(compiled.systemPrompt).toMatch(/\[Gợi ý ảnh/i)
    expect(compiled.systemPrompt).toMatch(/\[Internal Link/i)
    expect(compiled.systemPrompt).toMatch(/\[Cần bổ sung/i)
    expect(compiled.systemPrompt).toMatch(/rào đón|phòng thủ/i)
    expect(compiled.systemPrompt).toContain('LIÊN KẾT ĐÃ XÁC THỰC')
  })
})
