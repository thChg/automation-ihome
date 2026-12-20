import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import { integrationCredentials } from '../src/integrations/service'
import { compileTaskPromptPreview, compileWooProductPrompt } from '../src/skills/compiler'
import { resolveSkillBundle } from '../src/skills/resolver'
import { AI_SKILL_TASK_TYPES, type AiSkillRecord, type ResolvedSkillBundle } from '../src/skills/types'
import type { SeoBrandProfile } from '../src/seo/sites'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: { create: async () => ({ id: 'wf-draft' }) },
    WC_PRODUCT_WORKFLOW: { create: async () => ({ id: 'wf-wc-product' }) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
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
    VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', ?, 1, 'ACTIVE', 1)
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
  )

  const authedRequest = (reqPath: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json')
    }
    return api.fetch(new Request(`http://localhost${reqPath}`, { ...init, headers }), env)
  }

  return { db, sqlite, env, authedRequest }
}

const SAMPLE_BRAND: SeoBrandProfile = {
  brandName: 'iHome Store',
  domain: 'ihomestore.vn',
  businessDescription: 'Robot hút bụi lau nhà chính hãng',
  language: 'vi',
  allowedHotlines: ['0905663883'],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'ihome',
  mcpNamespace: 'ihome',
}

describe('Migration 0005_woocommerce_products.sql', () => {
  it('preserves existing ai_skill_task_bindings, adds WOOCOMMERCE_PRODUCT_WRITING, extends seo_sites, and enforces wc_product_drafts constraints', () => {
    const sqlite = new DatabaseSync(':memory:')
    const migrationsDir = path.resolve(import.meta.dirname, '../migrations')

    // Apply 0001..0004 first to simulate an existing production database
    for (const file of [
      '0001_initial.sql',
      '0002_seo_optimization.sql',
      '0003_multi_site.sql',
      '0004_ai_skills_and_drafts.sql',
    ]) {
      sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'))
    }

    sqlite.prepare(`
      INSERT INTO users (id, email, password_hash, role, status)
      VALUES (1, 'admin@ihomestore.vn', 'hash', 'admin', 'active')
    `).run()
    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by)
      VALUES (1, 'ihomestore', 'iHome Store', '', 'https://ihomestore.vn', '{}', 1, 'ACTIVE', 1)
    `).run()
    sqlite.prepare(`
      INSERT INTO ai_skills (id, slug, name, description, content_md, scope, site_id, is_active, created_by)
      VALUES (10, 'rankmath-core', 'Rank Math Core', 'SEO rules', '# Rules', 'GLOBAL', NULL, 1, 1)
    `).run()
    sqlite.prepare(`
      INSERT INTO ai_skill_task_bindings (id, skill_id, task_type, is_enabled, sort_order)
      VALUES
        (100, 10, 'SEO_ARTICLE_WRITING', 1, 15),
        (101, 10, 'SEO_AUDIT_OPTIMIZE', 0, 25)
    `).run()

    // Apply migration 0005
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, '0005_woocommerce_products.sql'), 'utf8'))

    // 1. Existing bindings must be 100% preserved
    const existingBindings = sqlite
      .prepare('SELECT id, skill_id, task_type, is_enabled, sort_order FROM ai_skill_task_bindings ORDER BY id')
      .all() as Array<Record<string, unknown>>
    expect(existingBindings).toEqual([
      { id: 100, skill_id: 10, task_type: 'SEO_ARTICLE_WRITING', is_enabled: 1, sort_order: 15 },
      { id: 101, skill_id: 10, task_type: 'SEO_AUDIT_OPTIMIZE', is_enabled: 0, sort_order: 25 },
    ])

    // 2. WOOCOMMERCE_PRODUCT_WRITING is now accepted; invalid task_type is rejected
    sqlite.prepare(`
      INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order)
      VALUES (10, 'WOOCOMMERCE_PRODUCT_WRITING', 1, 50)
    `).run()
    expect(() => {
      sqlite.prepare(`
        INSERT INTO ai_skill_task_bindings (skill_id, task_type)
        VALUES (10, 'INVALID_TASK_TYPE')
      `).run()
    }).toThrow()

    // 3. seo_sites has encrypted_wc_credentials & wc_status defaults
    const siteRow = sqlite
      .prepare('SELECT encrypted_wc_credentials, wc_status FROM seo_sites WHERE id = 1')
      .get() as { encrypted_wc_credentials: string | null; wc_status: string }
    expect(siteRow).toEqual({
      encrypted_wc_credentials: null,
      wc_status: 'DISCONNECTED',
    })

    // 4. wc_product_drafts defaults and CHECK constraints
    sqlite.prepare(`
      INSERT INTO wc_product_drafts (site_id, product_name, regular_price, sale_price, created_by)
      VALUES (1, 'Roborock Q Revo MaxV', 21990000, 18990000, 1)
    `).run()

    const draftRow = sqlite
      .prepare('SELECT stock_status, insert_inline_images, skill_override_mode, status, regular_price, sale_price FROM wc_product_drafts WHERE product_name = ?')
      .get('Roborock Q Revo MaxV') as Record<string, unknown>
    expect(draftRow).toEqual({
      stock_status: 'instock',
      insert_inline_images: 1,
      skill_override_mode: 'DEFAULT',
      status: 'QUEUED',
      regular_price: 21990000,
      sale_price: 18990000,
    })

    // Invalid stock_status rejected
    expect(() => {
      sqlite.prepare(`
        INSERT INTO wc_product_drafts (site_id, product_name, stock_status)
        VALUES (1, 'Bad Stock', 'backorder')
      `).run()
    }).toThrow()

    // Invalid status rejected
    expect(() => {
      sqlite.prepare(`
        INSERT INTO wc_product_drafts (site_id, product_name, status)
        VALUES (1, 'Bad Status', 'UNKNOWN')
      `).run()
    }).toThrow()

    // Invalid skill_override_mode rejected
    expect(() => {
      sqlite.prepare(`
        INSERT INTO wc_product_drafts (site_id, product_name, skill_override_mode)
        VALUES (1, 'Bad Override', 'MANUAL')
      `).run()
    }).toThrow()
  })
})

describe('WOOCOMMERCE_PRODUCT_WRITING skill task type & compileWooProductPrompt', () => {
  it('registers WOOCOMMERCE_PRODUCT_WRITING in AI_SKILL_TASK_TYPES and compiles a 5-layer prompt with strict JSON, paraphrase, table, price & Rank Math rules', () => {
    expect(AI_SKILL_TASK_TYPES).toContain('WOOCOMMERCE_PRODUCT_WRITING')

    const emptyBundle: ResolvedSkillBundle = {
      taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
      siteId: 1,
      skills: [],
      totalChars: 0,
      estimatedTokens: 0,
      exceedsSoftWarning: false,
      exceedsHardLimit: false,
      warnings: [],
    }

    const fallbackCompiled = compileWooProductPrompt(SAMPLE_BRAND, emptyBundle)
    expect(fallbackCompiled.usedFallback).toBe(true)
    expect(fallbackCompiled.systemPrompt).toContain('shortDescriptionHtml')
    expect(fallbackCompiled.systemPrompt).toContain('descriptionHtml')
    expect(fallbackCompiled.systemPrompt).toContain('specs')
    expect(fallbackCompiled.systemPrompt).toContain('focusKeyword')
    expect(fallbackCompiled.systemPrompt).toContain('seoTitle')
    expect(fallbackCompiled.systemPrompt).toContain('metaDescription')
    expect(fallbackCompiled.systemPrompt).toContain('seoKeywords')
    expect(fallbackCompiled.systemPrompt).toContain('slug')
    expect(fallbackCompiled.systemPrompt).toContain('<table>')
    expect(fallbackCompiled.systemPrompt).toContain('45-60')
    expect(fallbackCompiled.systemPrompt).toContain('130-155')
    expect(fallbackCompiled.systemPrompt).toContain('0905663883')
    expect(fallbackCompiled.systemPrompt).toMatch(/paraphrase|viết lại/i)
    expect(fallbackCompiled.systemPrompt).toMatch(/giá|khuyến mãi/i)
    expect(fallbackCompiled.systemPrompt).toMatch(/MCP|tool/i)

    // With injected skill
    const customSkill: AiSkillRecord = {
      id: 1,
      slug: 'woo-copywriting',
      name: 'WooCommerce Copywriting',
      description: 'Văn phong bán hàng',
      contentMd: 'Luôn nhấn mạnh chế độ bảo hành chính hãng 24 tháng.',
      scope: 'SITE',
      siteId: 1,
      isActive: true,
      sourceFilename: null,
      contentChars: 55,
      estimatedTokens: 20,
      createdBy: 1,
      createdAt: '2026-12-12T00:00:00Z',
      updatedAt: '2026-12-12T00:00:00Z',
      taskBindings: [{ taskType: 'WOOCOMMERCE_PRODUCT_WRITING', isEnabled: true, sortOrder: 10 }],
    }

    const withSkillCompiled = compileTaskPromptPreview('WOOCOMMERCE_PRODUCT_WRITING', SAMPLE_BRAND, {
      ...emptyBundle,
      skills: [customSkill],
      totalChars: 55,
      estimatedTokens: 20,
    })
    expect(withSkillCompiled.usedFallback).toBe(false)
    expect(withSkillCompiled.systemPrompt).toContain('WooCommerce Copywriting')
    expect(withSkillCompiled.systemPrompt).toContain('bảo hành chính hãng 24 tháng')
  })

  it('Skills API accepts WOOCOMMERCE_PRODUCT_WRITING for creation and preview, and resolveSkillBundle preserves its taskBindings', async () => {
    const { db, authedRequest } = await setupAuthedTest()

    const createRes = await authedRequest('/api/automation/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Woo Product SEO',
        contentMd: 'Tối ưu mô tả sản phẩm WooCommerce chuẩn chuyển đổi.',
        scope: 'GLOBAL',
        taskTypes: ['WOOCOMMERCE_PRODUCT_WRITING'],
      }),
    })
    expect(createRes.status).toBe(201)

    const resolvedBundle = await resolveSkillBundle(db, {
      taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
      siteId: 1,
    })
    expect(resolvedBundle.skills).toHaveLength(1)
    expect(resolvedBundle.skills[0].taskBindings).toEqual([
      {
        taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
        isEnabled: true,
        sortOrder: 10,
      },
    ])

    const previewRes = await authedRequest('/api/automation/skills/preview', {
      method: 'POST',
      body: JSON.stringify({
        taskType: 'WOOCOMMERCE_PRODUCT_WRITING',
        siteId: 1,
      }),
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      compiledPrompt: string
      usedFallback: boolean
      resolvedSkills: AiSkillRecord[]
    }
    expect(preview.usedFallback).toBe(false)
    expect(preview.compiledPrompt).toContain('shortDescriptionHtml')
    expect(preview.compiledPrompt).toContain('Woo Product SEO')
    expect(preview.resolvedSkills[0]?.taskBindings.map((b) => b.taskType)).toEqual([
      'WOOCOMMERCE_PRODUCT_WRITING',
    ])
  })
})

describe('Serper integration API (/api/automation/integrations/serper)', () => {
  it('validates apiKey, stores AES-GCM encrypted credentials, never leaks raw apiKey, and supports disconnect', async () => {
    const { env, authedRequest } = await setupAuthedTest()

    // Reject empty apiKey
    const badRes = await authedRequest('/api/automation/integrations/serper', {
      method: 'POST',
      body: JSON.stringify({ apiKey: '   ' }),
    })
    expect(badRes.status).toBe(400)

    const rawApiKey = 'serper-live-secret-9876543210abcd'
    const saveRes = await authedRequest('/api/automation/integrations/serper', {
      method: 'POST',
      body: JSON.stringify({ apiKey: rawApiKey }),
    })
    expect(saveRes.status).toBe(200)
    const saveBodyText = await saveRes.text()
    expect(saveBodyText).not.toContain(rawApiKey)

    const saved = JSON.parse(saveBodyText) as {
      integrationType: string
      status: string
      config: { provider: string; configured: boolean; keyHint: string }
    }
    expect(saved.integrationType).toBe('SERPER')
    expect(saved.status).toBe('CONNECTED')
    expect(saved.config.provider).toBe('serper')
    expect(saved.config.configured).toBe(true)
    expect(saved.config.keyHint).toBeTruthy()
    expect(saved.config.keyHint).not.toBe(rawApiKey)

    // Verify encrypted credentials decrypt back cleanly
    const decrypted = await integrationCredentials<{ apiKey: string }>(env, 'SERPER')
    expect(decrypted).toEqual({ apiKey: rawApiKey })

    // Verify GET /api/automation/integrations lists SERPER without raw apiKey
    const listRes = await authedRequest('/api/automation/integrations')
    expect(listRes.status).toBe(200)
    const listText = await listRes.text()
    expect(listText).not.toContain(rawApiKey)
    const list = JSON.parse(listText) as Array<{ integrationType: string; connected: boolean; config: Record<string, unknown> }>
    const serperItem = list.find((item) => item.integrationType === 'SERPER')
    expect(serperItem).toBeDefined()
    expect(serperItem?.connected).toBe(true)
    expect(serperItem?.config).toMatchObject({ provider: 'serper', configured: true })

    // Verify disconnect works for SERPER
    const disconnectRes = await authedRequest('/api/automation/integrations/serper/disconnect', {
      method: 'PATCH',
    })
    expect(disconnectRes.status).toBe(200)
    const afterDisconnect = await integrationCredentials<{ apiKey: string }>(env, 'SERPER')
    expect(afterDisconnect).toBeNull()
  })
})
