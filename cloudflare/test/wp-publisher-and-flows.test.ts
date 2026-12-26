import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown
    constructor(_ctx: unknown, env: unknown) {
      this.env = env
    }
  },
}))

import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers'
import type { AppEnv } from '../src/lib/auth'
import { SeoArticleWorkflow } from '../src/jobs/execution'
import { encryptCredentials } from '../src/integrations/service'
import { analyzeUrlWithAi, buildSeoSystemPrompt } from '../src/seo/ai'
import { seoRoutes } from '../src/seo/routes'
import { parseSeoJobConfig, type SeoWpSnapshot } from '../src/seo/types'
import { executeSeoOptimizationRun } from '../src/seo/workflow'
import type { WordPressSeoAdapter } from '../src/seo/wp-adapter'
import {
  buildEvergreenSlug,
  publishArticleToWordPress,
  renderGeneratedArticleHtml,
  type GeneratedArticle,
} from '../src/seo/wp-publisher'
import { createSkill } from '../src/skills/service'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function createFakeStep() {
  const stepNames: string[] = []
  const step = {
    async do<T>(name: string, optionsOrFn: unknown, maybeFn?: () => Promise<T>): Promise<T> {
      stepNames.push(name)
      const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as () => Promise<T>
      return fn()
    },
    async sleep(): Promise<void> {},
  } as unknown as WorkflowStep
  return { step, stepNames }
}

const SAMPLE_CREDS = {
  siteUrl: 'https://ihomestore.vn',
  username: 'bot',
  applicationPassword: 'app-password',
}

describe('wp-publisher', () => {
  it('buildEvergreenSlug strips Vietnamese diacritics, punctuation, and trailing years', () => {
    expect(buildEvergreenSlug('Top 5 Robot Hút Bụi Lau Nhà Tốt Nhất 2026')).toBe(
      'top-5-robot-hut-bui-lau-nha-tot-nhat',
    )
    expect(buildEvergreenSlug('Đánh giá Máy Tăm Nước Đời Mới 2025!')).toBe(
      'danh-gia-may-tam-nuoc-doi-moi',
    )
    expect(buildEvergreenSlug('2026', 'ihome-draft')).toBe('ihome-draft')
  })

  it('renderGeneratedArticleHtml renders sections, FAQ, and missing internal links', () => {
    const article: GeneratedArticle = {
      seoTitle: 'Robot Hút Bụi Lau Nhà Tốt Nhất | iHome',
      h1: 'Top Robot Hút Bụi Lau Nhà Đáng Mua Nhất',
      focusKeyword: 'robot hút bụi lau nhà',
      introduction: '<p>Đoạn mở bài.</p>',
      sections: [
        { heading: 'Tiêu chí lực hút', level: 2, content: 'Lực hút từ 5000Pa trở lên.' },
        { heading: 'Dung lượng pin', level: 3, content: '<p>Pin 5200mAh dùng cho 120m2.</p>' },
      ],
      conclusion: '<p>Đoạn kết bài.</p>',
      metaDescription: 'Hướng dẫn chọn robot hút bụi lau nhà lực hút mạnh và bền bỉ.',
      seoKeywords: ['robot tự giặt giẻ'],
      faq: [{ question: 'Có nên mua loại tự giặt giẻ?', answer: 'Nên mua nếu diện tích nhà lớn.' }],
    }

    const html = renderGeneratedArticleHtml(article, {
      brandName: 'iHome Store',
      internalLinks: [{ label: 'Sửa robot hút bụi', url: 'https://ihomestore.vn/sua-robot/' }],
    })

    expect(html).toContain('<h2>Tiêu chí lực hút</h2>')
    expect(html).toContain('<h3>Dung lượng pin</h3>')
    expect(html).toContain('<h2>Câu hỏi thường gặp</h2>')
    expect(html).toContain('<p><strong>Tham khảo thêm tại iHome Store:</strong></p>')
    expect(html).toContain('https://ihomestore.vn/sua-robot/')
  })

  it('throws 409 Conflict without overwriting when conflictMode=CONFLICT_409 finds duplicate slug', async () => {
    const postCalls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (init?.method === 'POST') {
        postCalls.push(url)
      }
      if (url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?slug=')) {
        return new Response(JSON.stringify([{ id: 321, link: 'https://ihomestore.vn/trung-slug/' }]), { status: 200 })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    let caught: unknown
    try {
      await publishArticleToWordPress({
        site: null,
        credentials: SAMPLE_CREDS,
        title: 'Bài Viết H1 Trùng Slug',
        seoTitle: 'Bài Viết SEO Title Trùng Slug',
        metaDescription: 'Mô tả bài viết ngắn gọn không có ký tự đặc biệt.',
        focusKeyword: 'robot hút bụi',
        seoKeywords: ['robot lau nhà'],
        contentHtml: '<p>Nội dung</p>',
        slug: 'trung-slug',
        publicationMode: 'DRAFT',
        existingWpPostId: null,
        conflictMode: 'CONFLICT_409',
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(HTTPException)
    expect((caught as HTTPException).status).toBe(409)
    expect(postCalls).toHaveLength(0)
  })

  it('throws 409 Conflict without overwriting when conflictMode=CONFLICT_409 finds duplicate normalized title', async () => {
    const postCalls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (init?.method === 'POST') {
        postCalls.push(url)
      }
      if (url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?slug=')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?search=')) {
        return new Response(
          JSON.stringify([
            { id: 444, link: 'https://ihomestore.vn/bai-cu/', title: { rendered: '  Robot Hút Bụi   Chung Cư  ' } },
          ]),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    let caught: unknown
    try {
      await publishArticleToWordPress({
        site: null,
        credentials: SAMPLE_CREDS,
        title: 'robot hút bụi chung cư',
        seoTitle: 'Robot Hút Bụi Chung Cư Chính Hãng',
        metaDescription: 'Mô tả bài viết ngắn gọn.',
        focusKeyword: 'robot hút bụi chung cư',
        seoKeywords: [],
        contentHtml: '<p>Nội dung</p>',
        slug: 'slug-moi-hoan-toan',
        publicationMode: 'DRAFT',
        existingWpPostId: null,
        conflictMode: 'CONFLICT_409',
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(HTTPException)
    expect((caught as HTTPException).status).toBe(409)
    expect(postCalls).toHaveLength(0)
  })

  it('sends h1 as post_title and syncs seoTitle to rank_math_title via MCP when no conflict exists', async () => {
    let createdPostBody: Record<string, unknown> | null = null
    let mcpSeoParams: Record<string, unknown> | null = null

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?slug=') || url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?search=')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url === 'https://ihomestore.vn/wp-json/wp/v2/posts' && init?.method === 'POST') {
        createdPostBody = JSON.parse(String(init.body || '{}')) as Record<string, unknown>
        return new Response(JSON.stringify({ id: 910, link: 'https://ihomestore.vn/robot-hut-bui-chung-cu/' }), { status: 201 })
      }
      if (url === 'https://ihomestore.vn/wp-json/mcp/mcp-adapter-default-server') {
        const rpc = JSON.parse(String(init?.body || '{}')) as {
          method: string
          params?: { arguments?: { parameters?: Record<string, unknown> } }
        }
        if (rpc.method === 'tools/call') {
          mcpSeoParams = rpc.params?.arguments?.parameters ?? null
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { ok: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-910' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const result = await publishArticleToWordPress({
      site: null,
      credentials: SAMPLE_CREDS,
      title: 'H1: Hướng Dẫn Chọn Robot Hút Bụi Chung Cư',
      seoTitle: 'Robot Hút Bụi Chung Cư Tốt Nhất | iHome Store',
      metaDescription: 'Chọn robot hút bụi chung cư lực hút mạnh & tự giặt giẻ thông minh, bảo hành chính hãng.',
      focusKeyword: 'robot hút bụi chung cư',
      seoKeywords: ['robot lau nhà', 'robot tự giặt giẻ'],
      contentHtml: '<p>Nội dung bài viết</p>',
      slug: 'robot-hut-bui-chung-cu',
      publicationMode: 'DRAFT',
      existingWpPostId: null,
      conflictMode: 'CONFLICT_409',
    })

    expect(result).toEqual({ id: 910, url: 'https://ihomestore.vn/robot-hut-bui-chung-cu/' })
    expect(createdPostBody).not.toBeNull()
    expect(createdPostBody!.title).toBe('H1: Hướng Dẫn Chọn Robot Hút Bụi Chung Cư')
    expect(createdPostBody!.status).toBe('draft')
    expect(String(createdPostBody!.excerpt)).not.toContain('&')

    expect(mcpSeoParams).not.toBeNull()
    expect(mcpSeoParams!.post_id).toBe(910)
    expect(mcpSeoParams!.seo_title).toBe('Robot Hút Bụi Chung Cư Tốt Nhất | iHome Store')
    expect(mcpSeoParams!.focus_keyword).toBe('robot hút bụi chung cư, robot lau nhà, robot tự giặt giẻ')
    expect(String(mcpSeoParams!.description)).not.toContain('&')
  })

  it('updates POST /wp-json/wp/v2/posts/{existingWpPostId} directly when existingWpPostId is provided', async () => {
    const requestedUrls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      requestedUrls.push(`${init?.method || 'GET'} ${url}`)
      if (url === 'https://ihomestore.vn/wp-json/wp/v2/posts/777' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 777, link: 'https://ihomestore.vn/updated-post/' }), { status: 200 })
      }
      if (url === 'https://ihomestore.vn/wp-json/mcp/mcp-adapter-default-server') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { ok: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-777' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const result = await publishArticleToWordPress({
      site: null,
      credentials: SAMPLE_CREDS,
      title: 'Tiêu đề H1 đã cập nhật',
      seoTitle: 'SEO Title đã cập nhật',
      metaDescription: 'Meta description đã cập nhật sạch đẹp.',
      focusKeyword: 'từ khóa chính',
      seoKeywords: [],
      contentHtml: '<p>HTML mới</p>',
      slug: 'updated-post',
      publicationMode: 'PUBLISH',
      existingWpPostId: 777,
      conflictMode: 'CONFLICT_409',
    })

    expect(result).toEqual({ id: 777, url: 'https://ihomestore.vn/updated-post/' })
    expect(requestedUrls[0]).toBe('POST https://ihomestore.vn/wp-json/wp/v2/posts/777')
    expect(requestedUrls.some((u) => u.includes('?slug=') || u.includes('?search='))).toBe(false)
  })
})

describe('SEO audit AI skill compilation and fallback', () => {
  const snapshot: SeoWpSnapshot = {
    wpPostId: 12,
    postType: 'product',
    slug: 'robot-roborock',
    link: 'https://ihomestore.vn/san-pham/robot-roborock/',
    status: 'publish',
    title: 'Robot Hút Bụi Roborock Q Revo',
    content: '<p>Nội dung sản phẩm</p>',
    excerpt: 'Tóm tắt',
    rankMath: {
      focusKeyword: 'robot hút bụi roborock',
      seoTitle: 'Robot Hút Bụi Roborock Q Revo',
      description: 'Mô tả cũ',
    },
    hasFlatsomeShortcodes: true,
    hasExistingFaq: false,
  }

  it('injects active SEO_AUDIT_OPTIMIZE skill from D1 into systemPrompt while preserving JSON schema & META_ONLY guardrails', async () => {
    const { db } = createTestD1()
    const env = {
      DB: db,
      AI_API_KEY: 'test-key',
      AI_BASE_URL: 'https://api.example.com/v1',
      AI_MODEL: 'gpt-test',
    } as unknown as CloudflareEnv

    await createSkill(db, 1, {
      name: 'Checklist Tối Ưu CTR Thực Chiến',
      description: 'Áp dụng cho audit GSC',
      contentMd: 'Luôn nhấn mạnh lợi ích thực tế, tốc độ giao hàng và chính sách bảo hành chính hãng.',
      scope: 'GLOBAL',
      siteId: null,
      taskTypes: ['SEO_AUDIT_OPTIMIZE'],
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reason: 'Cải thiện CTR theo checklist',
                  action_scope: 'META_ONLY',
                  new_rank_math_title: 'Robot Hút Bụi Roborock Q Revo Chính Hãng Bảo Hành Tận Nơi',
                  new_rank_math_description:
                    'Mua robot hút bụi Roborock Q Revo chính hãng, giao nhanh toàn quốc, tự giặt giẻ thông minh và bảo hành tận tâm tại cửa hàng.',
                  suggested_faq_html: null,
                  content_recommendations: ['Thêm bảng thông số lực hút'],
                  confidence_score: 92,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 900, completion_tokens: 200, total_tokens: 1100 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    await analyzeUrlWithAi(env, {
      snapshot,
      issueType: 'LOW_CTR',
      gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.0, prevClicks: 12 },
      topQueries: [{ query: 'robot hút bụi roborock', clicks: 5, impressions: 500, ctr: 0.01, position: 3.0 }],
    })

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body || '{}')) as {
      messages?: Array<{ role: string; content: string }>
    }
    const systemPrompt = reqBody.messages?.find((m) => m.role === 'system')?.content || ''
    expect(systemPrompt).toContain('Checklist Tối Ưu CTR Thực Chiến')
    expect(systemPrompt).toContain('Luôn nhấn mạnh lợi ích thực tế')
    expect(systemPrompt).toContain('META_ONLY')
    expect(systemPrompt).toContain('new_rank_math_title')
  })

  it('falls back cleanly to default rules when 0 SEO_AUDIT_OPTIMIZE skills are active', async () => {
    const { db } = createTestD1()
    const env = {
      DB: db,
      AI_API_KEY: 'test-key',
      AI_BASE_URL: 'https://api.example.com/v1',
      AI_MODEL: 'gpt-test',
    } as unknown as CloudflareEnv

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reason: 'Fallback prompt test',
                  action_scope: 'META_ONLY',
                  new_rank_math_title: 'Robot Hút Bụi Roborock Q Revo Chính Hãng Giá Tốt Nhất',
                  new_rank_math_description:
                    'Khám phá robot hút bụi Roborock Q Revo chính hãng với lực hút mạnh mẽ, trạm tự giặt giẻ thông minh và bảo hành dài hạn.',
                  suggested_faq_html: null,
                  content_recommendations: [],
                  confidence_score: 88,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    await analyzeUrlWithAi(env, {
      snapshot,
      issueType: 'LOW_CTR',
      gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.0, prevClicks: 12 },
      topQueries: [],
    })

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body || '{}')) as {
      messages?: Array<{ role: string; content: string }>
    }
    const systemPrompt = reqBody.messages?.find((m) => m.role === 'system')?.content || ''
    expect(systemPrompt).not.toContain('## BỘ SKILL ÁP DỤNG')
    expect(systemPrompt).toContain('HƯỚNG DẪN ĐÁNH GIÁ & TỐI ƯU MẶC ĐỊNH')
    expect(systemPrompt).toContain('META_ONLY')

    // Backward-compatible 1-arg buildSeoSystemPrompt still works
    const legacyPrompt = buildSeoSystemPrompt({
      brandName: 'iHome Store',
      domain: 'ihomestore.vn',
      businessDescription: 'Robot hút bụi',
      language: 'vi',
      allowedHotlines: ['0905663883'],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'ihome',
      mcpNamespace: 'ihome',
    })
    expect(legacyPrompt).toContain('iHome Store')
    expect(legacyPrompt).toContain('0905663883')
  })
})

describe('SeoJobConfig.skillOverride & PATCH /api/automation/seo/config', () => {
  it('parseSeoJobConfig preserves valid skillOverride and ignores invalid values', () => {
    const custom = parseSeoJobConfig({
      skillOverride: { mode: 'CUSTOM', skillIds: [2, 1, 2, -5, 'bad'] },
    })
    expect(custom.skillOverride).toEqual({ mode: 'CUSTOM', skillIds: [2, 1] })

    const def = parseSeoJobConfig({ skillOverride: { mode: 'DEFAULT' } })
    expect(def.skillOverride).toEqual({ mode: 'DEFAULT' })

    const invalid = parseSeoJobConfig({ skillOverride: { mode: 'UNKNOWN', skillIds: [1] } })
    expect(invalid.skillOverride).toBeUndefined()
  })

  it('PATCH /api/automation/seo/config persists skillOverride and returns it on GET /config', async () => {
    const { db } = createTestD1()
    const app = new Hono<AppEnv>()
    app.use('*', async (c, next) => {
      c.set('user', { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' })
      await next()
    })
    app.route('/api/automation/seo', seoRoutes)
    const env = {
      DB: db,
      JWT_SECRET: 'secret',
      INTEGRATION_ENCRYPTION_KEY: 'key',
    } as unknown as CloudflareEnv

    const patchRes = await app.fetch(
      new Request('http://localhost/api/automation/seo/config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          skillOverride: { mode: 'CUSTOM', skillIds: [2, 1] },
        }),
      }),
      env,
    )
    expect(patchRes.status).toBe(200)
    const patched = (await patchRes.json()) as { config: { skillOverride?: { mode: string; skillIds?: number[] } } }
    expect(patched.config.skillOverride).toEqual({ mode: 'CUSTOM', skillIds: [2, 1] })

    const getRes = await app.fetch(new Request('http://localhost/api/automation/seo/config'), env)
    const loaded = (await getRes.json()) as { config: { skillOverride?: { mode: string; skillIds?: number[] } } }
    expect(loaded.config.skillOverride).toEqual({ mode: 'CUSTOM', skillIds: [2, 1] })
  })
})

describe('Skill wiring in SeoArticleWorkflow and SeoOptimizationRunWorkflow', () => {
  it('SeoArticleWorkflow injects compiled SEO_ARTICLE_WRITING skills, maps h1 -> post_title, and stores appliedSkills in output_summary', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-skills-wf',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    const skill = await createSkill(db, 1, {
      name: 'Brand Voice Viết Bài',
      description: 'Văn phong chuyên gia thân thiện',
      contentMd: 'Mở bài ngắn gọn trong 3 câu, ưu tiên bảng so sánh kỹ thuật thực tế.',
      scope: 'GLOBAL',
      siteId: null,
      taskTypes: ['SEO_ARTICLE_WRITING'],
    })

    const encryptedGoogle = await encryptCredentials(env, { refreshToken: 'google-rt' })
    const encryptedWp = await encryptCredentials(env, SAMPLE_CREDS)
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES
        ('GOOGLE', 'Google', 'CONNECTED', '{}', ?, 1),
        ('WORDPRESS', 'WP', 'CONNECTED', '{}', ?, 1),
        ('AI', 'AI', 'CONNECTED', '{"baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}', NULL, 1)
    `).run(encryptedGoogle, encryptedWp)

    const jobConfig = {
      spreadsheetId: 'sheet-skills',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
      batchSize: 1,
      publicationMode: 'DRAFT',
    }
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
      VALUES (1, 'Article Skill Job', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, 1, ?)
    `).run(JSON.stringify(jobConfig), now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (10, 'exec-skill-10', 1, 'PENDING', 'MANUAL', ?)
    `).run(JSON.stringify(jobConfig))

    let capturedSystemPrompt = ''
    let wpPostTitle = ''
    let mcpSeoTitle = ''

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok' }), { status: 200 })
      }
      if (url.includes('/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['robot hút bụi lau nhà', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/values:batchUpdate')) {
        return new Response(JSON.stringify({}), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        const body = JSON.parse(String(init?.body || '{}')) as {
          messages?: Array<{ role: string; content: string }>
        }
        capturedSystemPrompt = body.messages?.find((m) => m.role === 'system')?.content || ''
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    seoTitle: 'Robot Hút Bụi Lau Nhà Tốt Nhất | iHome Store',
                    h1: 'Hướng Dẫn Chọn Mua Robot Hút Bụi Lau Nhà Chuẩn Chuyên Gia',
                    focusKeyword: 'robot hút bụi lau nhà',
                    introduction: '<p>Mở bài ngắn gọn.</p>',
                    sections: [{ heading: 'Bảng so sánh', level: 2, content: 'Thông số lực hút.' }],
                    conclusion: '<p>Kết bài.</p>',
                    metaDescription: 'Hướng dẫn chọn robot hút bụi lau nhà lực hút mạnh, tự giặt giẻ thông minh và bảo hành tận tâm.',
                    seoKeywords: ['robot tự giặt giẻ'],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url === 'https://ihomestore.vn/wp-json/wp/v2/posts' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}')) as { title?: string }
        wpPostTitle = String(body.title || '')
        return new Response(JSON.stringify({ id: 555, link: 'https://ihomestore.vn/?p=555' }), { status: 201 })
      }
      if (url === 'https://ihomestore.vn/wp-json/mcp/mcp-adapter-default-server') {
        const rpc = JSON.parse(String(init?.body || '{}')) as {
          method: string
          params?: { arguments?: { parameters?: { seo_title?: string } } }
        }
        if (rpc.method === 'tools/call') {
          mcpSeoTitle = String(rpc.params?.arguments?.parameters?.seo_title || '')
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { ok: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-555' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await workflow.run({ payload: { executionId: 10 } } as WorkflowEvent<{ executionId: number }>, step)

    expect(capturedSystemPrompt).toContain('Brand Voice Viết Bài')
    expect(capturedSystemPrompt).toContain('Mở bài ngắn gọn trong 3 câu')
    expect(wpPostTitle).toBe('Hướng Dẫn Chọn Mua Robot Hút Bụi Lau Nhà Chuẩn Chuyên Gia')
    expect(mcpSeoTitle).toBe('Robot Hút Bụi Lau Nhà Tốt Nhất | iHome Store')

    const exec = sqlite.prepare('SELECT output_summary FROM automation_executions WHERE id = 10').get() as {
      output_summary: string
    }
    const summary = JSON.parse(exec.output_summary) as { appliedSkills?: Array<{ id: number; name: string }> }
    expect(summary.appliedSkills).toEqual([
      { id: skill.id, name: 'Brand Voice Viết Bài', slug: skill.slug, scope: 'GLOBAL' },
    ])
  })

  it('SeoOptimizationRunWorkflow resolves SEO_AUDIT_OPTIMIZE skills once per run, passes compiledPrompt, and records appliedSkills', async () => {
    const { db, sqlite } = createTestD1()
    const skill = await createSkill(db, 1, {
      name: 'Audit Skill Riêng',
      description: 'Tiêu chí audit GSC',
      contentMd: 'Ưu tiên tăng CTR bằng con số cụ thể trong tiêu đề Rank Math.',
      scope: 'GLOBAL',
      siteId: null,
      taskTypes: ['SEO_AUDIT_OPTIMIZE'],
    })

    const now = new Date().toISOString()
    const jobConfig = {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: true,
      autoApplyMeta: false,
      maxUrlsPerRun: 5,
    }
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (1, 'SEO Job', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, ?, ?, ?)
    `).run(JSON.stringify(jobConfig), now, now, now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (10, 'exec-opt-10', 1, 'PENDING', 'MANUAL', ?, ?, ?)
    `).run(JSON.stringify(jobConfig), now, now)
    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
      VALUES (10, 'RUNNING', ?, 'exec-opt-10', ?, ?)
    `).run(now, now, now)

    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async (url: string) => ({
        wpPostId: 101,
        postType: 'post',
        slug: 'url-ok',
        link: url,
        status: 'publish',
        title: 'Đánh giá máy tăm nước',
        content: '<p>Nội dung</p>',
        excerpt: 'Tóm tắt',
        rankMath: { focusKeyword: 'máy tăm nước', seoTitle: 'Đánh giá máy tăm nước', description: 'Mô tả cũ' },
        hasFlatsomeShortcodes: false,
        hasExistingFaq: false,
      })),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta: vi.fn(async () => {}),
      updatePostContent: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
      purgePostCache: vi.fn(async () => {}),
    }

    let seenCompiledPrompt = ''
    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
      getGoogleToken: async () => 'tok',
      createWpAdapter: async () => wpAdapter,
      fetchDailyMetrics: async () => [{ date: '2026-12-01', clicks: 100, impressions: 2000, ctr: 0.05, position: 4.5 }],
      fetchPageMetrics: async (_tok, _site, start) =>
        start >= '2026-11-01'
          ? [{ url: 'https://ihomestore.vn/url-ok/', clicks: 5, impressions: 500, ctr: 0.01, position: 3.0 }]
          : [],
      fetchTopQueries: async () => [{ query: 'máy tăm nước', clicks: 3, impressions: 300, ctr: 0.01, position: 3.0 }],
      analyzeAi: async (_env, input) => {
        seenCompiledPrompt = input.compiledPrompt?.systemPrompt || ''
        return {
          proposal: {
            reason: 'Tối ưu CTR',
            action_scope: 'META_ONLY',
            new_rank_math_title: 'Đánh giá máy tăm nước chính hãng đáng mua nhất hiện nay',
            new_rank_math_description:
              'So sánh các dòng máy tăm nước chính hãng bền bỉ, áp lực nước ổn định và bảo hành chính hãng tận nơi giúp bạn chọn đúng mẫu.',
            suggested_faq_html: null,
            content_recommendations: [],
            confidence_score: 90,
          },
          tokenUsage: { promptTokens: 400, completionTokens: 150, totalTokens: 550 },
        }
      },
    })

    expect(seenCompiledPrompt).toContain('Audit Skill Riêng')
    expect(seenCompiledPrompt).toContain('Ưu tiên tăng CTR bằng con số cụ thể')

    const exec = sqlite.prepare('SELECT output_summary FROM automation_executions WHERE id = 10').get() as {
      output_summary: string
    }
    const summary = JSON.parse(exec.output_summary) as {
      appliedSkills?: Array<{ id: number; name: string; slug: string; scope: string }>
    }
    expect(summary.appliedSkills).toEqual([
      { id: skill.id, name: 'Audit Skill Riêng', slug: skill.slug, scope: 'GLOBAL' },
    ])
  })
})
