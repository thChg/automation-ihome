import { describe, expect, it } from 'vitest'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import type { AiSkillRecord } from '../src/skills/types'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    GOOGLE_CLIENT_ID: 'google-cid',
    GOOGLE_CLIENT_SECRET: 'google-csec',
    GOOGLE_REDIRECT_URI: 'http://localhost:8787/api/automation/integrations/google/callback',
    ZALO_APP_ID: 'zalo-app-1',
    ZALO_SECRET_KEY: 'zalo-secret-1',
    ZALO_REDIRECT_URI: 'http://localhost:8787/api/automation/integrations/zalo/callback',
  } as unknown as CloudflareEnv
}

async function setupAuthedTest() {
  const { db, sqlite } = createTestD1()
  const env = makeEnv(db)
  const token = await createSessionToken(
    { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
    env.JWT_SECRET,
  )
  const cookie = `${SESSION_COOKIE}=${token}`

  sqlite.prepare(`
    INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
    VALUES
      (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', ?, 1, 'ACTIVE', 1),
      (2, 'kitchenpro', 'Kitchen Pro', 'sc-domain:kitchenpro.vn', 'https://kitchenpro.vn', ?, 0, 'ACTIVE', 1),
      (3, 'archived-site', 'Archived Site', '', '', '{}', 0, 'ARCHIVED', 1)
  `).run(
    JSON.stringify({
      brandName: 'iHome Store',
      domain: 'ihomestore.vn',
      businessDescription: 'Robot hút bụi lau nhà thông minh',
      language: 'vi',
      allowedHotlines: ['0905663883'],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'ihome',
      mcpNamespace: 'ihome',
    }),
    JSON.stringify({
      brandName: 'Kitchen Pro',
      domain: 'kitchenpro.vn',
      businessDescription: 'Thiết bị nhà bếp cao cấp',
      language: 'vi',
      allowedHotlines: ['0909111222'],
      enabledPostTypes: ['post'],
      excludedUrlPrefixes: [],
      slugPrefix: 'kitchen',
      mcpNamespace: 'kitchen',
    }),
  )

  const authedRequest = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json')
    }
    return api.fetch(new Request(`http://localhost${path}`, { ...init, headers }), env)
  }

  return { db, sqlite, env, cookie, authedRequest }
}

describe('Skills API routes (/api/automation/skills)', () => {
  it('requires authentication via session cookie', async () => {
    const { env } = await setupAuthedTest()
    const res = await api.fetch(new Request('http://localhost/api/automation/skills'), env)
    expect(res.status).toBe(401)
  })

  it('POST / creates a GLOBAL skill with multi-task bindings and parses frontmatter automatically when name is omitted', async () => {
    const { authedRequest } = await setupAuthedTest()

    const rawMd = [
      '---',
      'name: Chuẩn SEO Rank Math',
      'description: >-',
      '  Bộ quy tắc tối ưu bài viết chuẩn Rank Math',
      '  cho toàn bộ hệ thống website.',
      '---',
      '',
      '# Quy tắc chính',
      '- Từ khóa chính nằm trong tiêu đề và đoạn mở đầu.',
    ].join('\n')

    const createRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        contentMd: rawMd,
        sourceFilename: 'rankmath-seo.md',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE'],
      }),
    })

    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as AiSkillRecord
    expect(created.id).toBeGreaterThan(0)
    expect(created.name).toBe('Chuẩn SEO Rank Math')
    expect(created.slug).toBe('chuan-seo-rank-math')
    expect(created.description).toBe('Bộ quy tắc tối ưu bài viết chuẩn Rank Math cho toàn bộ hệ thống website.')
    expect(created.contentMd).toBe('# Quy tắc chính\n- Từ khóa chính nằm trong tiêu đề và đoạn mở đầu.')
    expect(created.scope).toBe('GLOBAL')
    expect(created.siteId).toBeNull()
    expect(created.isActive).toBe(true)
    expect(created.sourceFilename).toBe('rankmath-seo.md')
    expect(created.createdBy).toBe(1)
    expect(created.taskBindings.map((b) => b.taskType)).toEqual([
      'SEO_ARTICLE_WRITING',
      'SEO_AUDIT_OPTIMIZE',
    ])
    expect(created.taskBindings.every((b) => b.isEnabled)).toBe(true)

    // Duplicate slug in same GLOBAL scope -> 409
    const dupRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Chuẩn SEO Rank Math',
        contentMd: 'Nội dung trùng slug',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(dupRes.status).toBe(409)

    // Same slug allowed in SITE scope
    const siteRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Chuẩn SEO Rank Math',
        contentMd: 'Nội dung riêng cho iHome Store',
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(siteRes.status).toBe(201)
    const siteCreated = (await siteRes.json()) as AiSkillRecord
    expect(siteCreated.slug).toBe('chuan-seo-rank-math')
    expect(siteCreated.scope).toBe('SITE')
    expect(siteCreated.siteId).toBe(1)

    // Invalid site validations
    const missingSiteRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Site Skill thiếu siteId',
        contentMd: 'Nội dung',
        scope: 'SITE',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(missingSiteRes.status).toBe(400)

    const archivedSiteRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Archived Site Skill',
        contentMd: 'Nội dung',
        scope: 'SITE',
        siteId: 3,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(archivedSiteRes.status).toBe(404)

    const unknownSiteRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Unknown Site Skill',
        contentMd: 'Nội dung',
        scope: 'SITE',
        siteId: 999,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(unknownSiteRes.status).toBe(404)

    const globalWithSiteIdRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Global sai siteId',
        contentMd: 'Nội dung',
        scope: 'GLOBAL',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(globalWithSiteIdRes.status).toBe(400)
  })

  it('GET / supports scope, siteId, taskType, activeOnly filters and GET /:id returns full detail', async () => {
    const { authedRequest } = await setupAuthedTest()

    await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Global Writer',
        contentMd: 'Global writer rules',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Global Inactive',
        contentMd: 'Inactive rules',
        scope: 'GLOBAL',
        isActive: false,
        taskTypes: ['SEO_AUDIT_OPTIMIZE'],
      }),
    })
    const site1Res = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'iHome Voice',
        contentMd: 'Giọng văn iHome',
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE'],
      }),
    })
    const site1Skill = (await site1Res.json()) as AiSkillRecord

    const allRes = await authedRequest('/api/automation/skills')
    expect(allRes.status).toBe(200)
    expect(((await allRes.json()) as AiSkillRecord[]).length).toBe(3)

    const globalOnlyRes = await authedRequest('/api/automation/skills?scope=GLOBAL&activeOnly=true')
    const globalOnly = (await globalOnlyRes.json()) as AiSkillRecord[]
    expect(globalOnly.map((s) => s.name)).toEqual(['Global Writer'])

    const site1OnlyRes = await authedRequest('/api/automation/skills?scope=SITE&siteId=1')
    const site1Only = (await site1OnlyRes.json()) as AiSkillRecord[]
    expect(site1Only.map((s) => s.name)).toEqual(['iHome Voice'])

    const auditTaskRes = await authedRequest('/api/automation/skills?taskType=SEO_AUDIT_OPTIMIZE')
    const auditTask = (await auditTaskRes.json()) as AiSkillRecord[]
    expect(auditTask.map((s) => s.name)).toEqual(['Global Inactive', 'iHome Voice'])

    const combinedRes = await authedRequest('/api/automation/skills?siteId=1&includeGlobal=true&taskType=SEO_ARTICLE_WRITING')
    const combined = (await combinedRes.json()) as AiSkillRecord[]
    expect(combined.map((s) => s.name)).toEqual(['Global Writer', 'iHome Voice'])

    const detailRes = await authedRequest(`/api/automation/skills/${site1Skill.id}`)
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as AiSkillRecord
    expect(detail.id).toBe(site1Skill.id)
    expect(detail.contentMd).toBe('Giọng văn iHome')

    const notFoundRes = await authedRequest('/api/automation/skills/99999')
    expect(notFoundRes.status).toBe(404)
  })

  it('POST /import supports RENAME, OVERWRITE, and SKIP conflict strategies', async () => {
    const { authedRequest } = await setupAuthedTest()

    const initialMd = '---\nname: Brand Voice\ndescription: Bản gốc\n---\n\nNội dung bản gốc.'
    const updatedMd = '---\nname: Brand Voice\ndescription: Bản cập nhật mới\n---\n\nNội dung đã cập nhật v2.'

    // First import creates original
    const firstImport = await authedRequest('/api/automation/skills/import', {
      method: 'POST',
      body: JSON.stringify({
        files: [{ filename: 'brand-voice.md', content: initialMd }],
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })
    expect(firstImport.status).toBe(200)
    const firstData = (await firstImport.json()) as {
      created: AiSkillRecord[]
      updated: AiSkillRecord[]
      skipped: Array<{ filename: string; slug: string; existingSkillId: number; reason: string }>
    }
    expect(firstData.created).toHaveLength(1)
    expect(firstData.created[0].slug).toBe('brand-voice')
    const originalId = firstData.created[0].id

    // 1) RENAME strategy produces -2 slug
    const renameImport = await authedRequest('/api/automation/skills/import', {
      method: 'POST',
      body: JSON.stringify({
        files: [{ filename: 'brand-voice.md', content: updatedMd }],
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
        conflictStrategy: 'RENAME',
      }),
    })
    expect(renameImport.status).toBe(200)
    const renameData = (await renameImport.json()) as {
      created: AiSkillRecord[]
      updated: AiSkillRecord[]
      skipped: unknown[]
    }
    expect(renameData.created).toHaveLength(1)
    expect(renameData.created[0].slug).toBe('brand-voice-2')
    expect(renameData.updated).toHaveLength(0)
    expect(renameData.skipped).toHaveLength(0)

    // 2) SKIP strategy leaves existing row untouched and reports skipped
    const skipImport = await authedRequest('/api/automation/skills/import', {
      method: 'POST',
      body: JSON.stringify({
        files: [{ filename: 'brand-voice.md', content: '---\nname: Brand Voice\n---\n\nKhông được ghi đè.' }],
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_AUDIT_OPTIMIZE'],
        conflictStrategy: 'SKIP',
      }),
    })
    expect(skipImport.status).toBe(200)
    const skipData = (await skipImport.json()) as {
      created: AiSkillRecord[]
      updated: AiSkillRecord[]
      skipped: Array<{ filename: string; slug: string; existingSkillId: number; reason: string }>
    }
    expect(skipData.created).toHaveLength(0)
    expect(skipData.updated).toHaveLength(0)
    expect(skipData.skipped).toHaveLength(1)
    expect(skipData.skipped[0].slug).toBe('brand-voice')
    expect(skipData.skipped[0].existingSkillId).toBe(originalId)

    const afterSkipRes = await authedRequest(`/api/automation/skills/${originalId}`)
    const afterSkip = (await afterSkipRes.json()) as AiSkillRecord
    expect(afterSkip.contentMd).toBe('Nội dung bản gốc.')
    expect(afterSkip.taskBindings.map((b) => b.taskType)).toEqual(['SEO_ARTICLE_WRITING'])

    // 3) OVERWRITE strategy updates existing row's contentMd & bindings
    const overwriteImport = await authedRequest('/api/automation/skills/import', {
      method: 'POST',
      body: JSON.stringify({
        files: [{ filename: 'brand-voice-v2.md', content: updatedMd }],
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE'],
        conflictStrategy: 'OVERWRITE',
      }),
    })
    expect(overwriteImport.status).toBe(200)
    const overwriteData = (await overwriteImport.json()) as {
      created: AiSkillRecord[]
      updated: AiSkillRecord[]
      skipped: unknown[]
    }
    expect(overwriteData.created).toHaveLength(0)
    expect(overwriteData.updated).toHaveLength(1)
    expect(overwriteData.updated[0].id).toBe(originalId)
    expect(overwriteData.updated[0].description).toBe('Bản cập nhật mới')
    expect(overwriteData.updated[0].contentMd).toBe('Nội dung đã cập nhật v2.')
    expect(overwriteData.updated[0].taskBindings.map((b) => b.taskType)).toEqual([
      'SEO_ARTICLE_WRITING',
      'SEO_AUDIT_OPTIMIZE',
    ])

    // Reject empty files array and oversized (>100KB) file
    const emptyFilesRes = await authedRequest('/api/automation/skills/import', {
      method: 'POST',
      body: JSON.stringify({ files: [], scope: 'GLOBAL' }),
    })
    expect(emptyFilesRes.status).toBe(400)

    const oversizedRes = await authedRequest('/api/automation/skills/import', {
      method: 'POST',
      body: JSON.stringify({
        files: [{ filename: 'too-big.md', content: 'x'.repeat(102_401) }],
        scope: 'GLOBAL',
      }),
    })
    expect(oversizedRes.status).toBe(400)
  })

  it('PUT /task-order updates sort_order & is_enabled strictly within requested (scope, siteId) and rejects cross-scope/cross-site IDs with 400', async () => {
    const { authedRequest } = await setupAuthedTest()

    const g1 = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Global A',
        contentMd: 'Global A body',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    const g2 = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Global B',
        contentMd: 'Global B body',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    const s1a = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Site 1 A',
        contentMd: 'Site 1 A body',
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    const s1b = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Site 1 B',
        contentMd: 'Site 1 B body',
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    const s2 = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Site 2 A',
        contentMd: 'Site 2 A body',
        scope: 'SITE',
        siteId: 2,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    // Reject GLOBAL skill passed inside SITE reorder payload
    const crossScopeRes = await authedRequest('/api/automation/skills/task-order', {
      method: 'PUT',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        scope: 'SITE',
        siteId: 1,
        items: [
          { skillId: g1.id, isEnabled: false, sortOrder: 1 },
          { skillId: s1a.id, isEnabled: true, sortOrder: 2 },
        ],
      }),
    })
    expect(crossScopeRes.status).toBe(400)

    // Verify g1 was NOT mutated
    const g1Check = (await (await authedRequest(`/api/automation/skills/${g1.id}`)).json()) as AiSkillRecord
    expect(g1Check.taskBindings[0].isEnabled).toBe(true)

    // Reject Site 2 skill passed inside Site 1 reorder payload
    const crossSiteRes = await authedRequest('/api/automation/skills/task-order', {
      method: 'PUT',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        scope: 'SITE',
        siteId: 1,
        items: [{ skillId: s2.id, isEnabled: false, sortOrder: 1 }],
      }),
    })
    expect(crossSiteRes.status).toBe(400)

    // Reject SITE skill passed inside GLOBAL reorder payload
    const siteInGlobalRes = await authedRequest('/api/automation/skills/task-order', {
      method: 'PUT',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        scope: 'GLOBAL',
        items: [{ skillId: s1a.id, isEnabled: false, sortOrder: 1 }],
      }),
    })
    expect(siteInGlobalRes.status).toBe(400)

    // Valid GLOBAL reorder: put g2 first, disable g1
    const reorderGlobalRes = await authedRequest('/api/automation/skills/task-order', {
      method: 'PUT',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        scope: 'GLOBAL',
        items: [
          { skillId: g2.id, isEnabled: true, sortOrder: 10 },
          { skillId: g1.id, isEnabled: false, sortOrder: 20 },
        ],
      }),
    })
    expect(reorderGlobalRes.status).toBe(200)
    const reorderedGlobal = (await reorderGlobalRes.json()) as {
      taskType: string
      scope: string
      siteId: number | null
      items: AiSkillRecord[]
    }
    expect(reorderedGlobal.items.map((s) => s.id)).toEqual([g2.id, g1.id])
    expect(reorderedGlobal.items[1].taskBindings[0].isEnabled).toBe(false)

    // Valid SITE 1 reorder: put s1b first, s1a second
    const reorderSiteRes = await authedRequest('/api/automation/skills/task-order', {
      method: 'PUT',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        scope: 'SITE',
        siteId: 1,
        items: [
          { skillId: s1b.id, isEnabled: true, sortOrder: 5 },
          { skillId: s1a.id, isEnabled: true, sortOrder: 15 },
        ],
      }),
    })
    expect(reorderSiteRes.status).toBe(200)
    const reorderedSite = (await reorderSiteRes.json()) as { items: AiSkillRecord[] }
    expect(reorderedSite.items.map((s) => s.id)).toEqual([s1b.id, s1a.id])
  })

  it('POST /preview returns compiled prompt metadata, respects ordering & overrides, and surfaces warnings without rejecting', async () => {
    const { authedRequest } = await setupAuthedTest()

    const g1 = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Global Core SEO',
        contentMd: 'Luật SEO toàn hệ thống.',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    const s1 = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'iHome Brand Voice',
        contentMd: 'Giọng văn tư vấn chính hãng iHome Store.',
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    // Default preview for site 1
    const previewRes = await authedRequest('/api/automation/skills/preview', {
      method: 'POST',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        siteId: 1,
      }),
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      compiledPrompt: string
      resolvedSkills: AiSkillRecord[]
      totalChars: number
      estimatedTokens: number
      exceedsSoftWarning: boolean
      exceedsHardLimit: boolean
      warnings: string[]
      usedFallback: boolean
    }
    expect(preview.resolvedSkills.map((s) => s.id)).toEqual([g1.id, s1.id])
    expect(preview.compiledPrompt).toContain('iHome Store')
    expect(preview.compiledPrompt).toContain('Luật SEO toàn hệ thống.')
    expect(preview.compiledPrompt).toContain('Giọng văn tư vấn chính hãng iHome Store.')
    expect(preview.compiledPrompt.indexOf('Global Core SEO')).toBeLessThan(
      preview.compiledPrompt.indexOf('iHome Brand Voice'),
    )
    expect(preview.totalChars).toBe(g1.contentMd.length + s1.contentMd.length)
    expect(preview.estimatedTokens).toBeGreaterThan(0)
    expect(preview.exceedsSoftWarning).toBe(false)
    expect(preview.exceedsHardLimit).toBe(false)
    expect(preview.warnings).toEqual([])
    expect(preview.usedFallback).toBe(false)

    // Custom empty override triggers fallback
    const fallbackRes = await authedRequest('/api/automation/skills/preview', {
      method: 'POST',
      body: JSON.stringify({
        taskType: 'SEO_ARTICLE_WRITING',
        siteId: 1,
        skillOverride: { mode: 'CUSTOM', skillIds: [] },
      }),
    })
    expect(fallbackRes.status).toBe(200)
    const fallback = (await fallbackRes.json()) as {
      resolvedSkills: AiSkillRecord[]
      usedFallback: boolean
      totalChars: number
    }
    expect(fallback.resolvedSkills).toEqual([])
    expect(fallback.usedFallback).toBe(true)
    expect(fallback.totalChars).toBe(0)

    // Large skill triggers soft warning and hard limit in preview without throwing 400
    await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Huge Audit Skill',
        contentMd: 'a'.repeat(85_000),
        scope: 'GLOBAL',
        taskTypes: ['SEO_AUDIT_OPTIMIZE'],
      }),
    })
    const hugePreviewRes = await authedRequest('/api/automation/skills/preview', {
      method: 'POST',
      body: JSON.stringify({
        taskType: 'SEO_AUDIT_OPTIMIZE',
        siteId: 1,
      }),
    })
    expect(hugePreviewRes.status).toBe(200)
    const hugePreview = (await hugePreviewRes.json()) as {
      exceedsSoftWarning: boolean
      exceedsHardLimit: boolean
      warnings: string[]
    }
    expect(hugePreview.exceedsSoftWarning).toBe(true)
    expect(hugePreview.exceedsHardLimit).toBe(true)
    expect(hugePreview.warnings.length).toBeGreaterThan(0)
  })

  it('PATCH /:id and DELETE /:id update/delete skills and return 404 for unknown IDs', async () => {
    const { authedRequest, sqlite } = await setupAuthedTest()

    const created = (await (await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Editable Skill',
        description: 'Mô tả cũ',
        contentMd: 'Nội dung cũ',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      }),
    })).json()) as AiSkillRecord

    // Set custom sort_order on existing binding to verify PATCH preserves it
    sqlite.prepare(`
      UPDATE ai_skill_task_bindings
      SET sort_order = 42, is_enabled = 0
      WHERE skill_id = ? AND task_type = 'SEO_ARTICLE_WRITING'
    `).run(created.id)

    const patchRes = await authedRequest(`/api/automation/skills/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Editable Skill V2',
        description: 'Mô tả mới',
        contentMd: 'Nội dung mới đã chỉnh sửa',
        isActive: false,
        taskTypes: ['SEO_ARTICLE_WRITING', 'COMPETITOR_RESEARCH'],
      }),
    })
    expect(patchRes.status).toBe(200)
    const patched = (await patchRes.json()) as AiSkillRecord
    expect(patched.name).toBe('Editable Skill V2')
    expect(patched.description).toBe('Mô tả mới')
    expect(patched.contentMd).toBe('Nội dung mới đã chỉnh sửa')
    expect(patched.isActive).toBe(false)
    const writingBinding = patched.taskBindings.find((b) => b.taskType === 'SEO_ARTICLE_WRITING')
    const researchBinding = patched.taskBindings.find((b) => b.taskType === 'COMPETITOR_RESEARCH')
    expect(writingBinding).toEqual({
      taskType: 'SEO_ARTICLE_WRITING',
      isEnabled: false,
      sortOrder: 42,
    })
    expect(researchBinding?.isEnabled).toBe(true)

    // Unknown ID -> 404
    const patch404 = await authedRequest('/api/automation/skills/99999', {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Nope' }),
    })
    expect(patch404.status).toBe(404)

    // Delete skill
    const deleteRes = await authedRequest(`/api/automation/skills/${created.id}`, {
      method: 'DELETE',
    })
    expect(deleteRes.status).toBe(200)
    const deleted = (await deleteRes.json()) as { deleted: boolean; id: number; slug: string }
    expect(deleted).toEqual({ deleted: true, id: created.id, slug: created.slug })

    // Verify cascade deleted bindings
    const bindingCount = sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM ai_skill_task_bindings WHERE skill_id = ?')
      .get(created.id) as { cnt: number }
    expect(bindingCount.cnt).toBe(0)

    // Deleting again -> 404
    const delete404 = await authedRequest(`/api/automation/skills/${created.id}`, {
      method: 'DELETE',
    })
    expect(delete404.status).toBe(404)
  })
})
