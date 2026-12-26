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
import { api } from '../src/api'
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth'
import { encryptCredentials } from '../src/integrations/service'
import { createSkill } from '../src/skills/service'
import type { CloudflareEnv } from '../src/lib/types'
import type { SeoDraftDetail, SeoDraftListItem } from '../src/writer/service'
import { SeoDraftWorkflow } from '../src/writer/workflow'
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

interface WorkflowCreateCall {
  id: string
  params: { draftIds: number[] }
}

async function setupWriterTest() {
  const { db, sqlite } = createTestD1()
  const workflowCalls: WorkflowCreateCall[] = []

  const env = {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    SEO_DRAFT_WORKFLOW: {
      create: async (options: WorkflowCreateCall) => {
        workflowCalls.push(options)
        return { id: options.id }
      },
    },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
    AI_API_KEY: 'test-ai-api-key',
    AI_BASE_URL: 'https://ai.example.test/v1',
    AI_MODEL: 'gpt-6-luna',
  } as unknown as CloudflareEnv

  const encryptedWp = await encryptCredentials(env, {
    siteUrl: 'https://ihomestore.vn',
    username: 'bot',
    applicationPassword: 'wp-app-password',
  })

  sqlite.prepare(`
    INSERT INTO seo_sites (
      id, slug, name, gsc_site_url, wp_site_url, wp_username,
      encrypted_wp_credentials, wp_status, brand_profile_json,
      is_default, status, created_by
    )
    VALUES
      (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', 'bot', ?, 'CONNECTED', ?, 1, 'ACTIVE', 1),
      (2, 'disconnected-site', 'Site Chưa Kết Nối', 'sc-domain:disconnected.vn', 'https://disconnected.vn', '', NULL, 'DISCONNECTED', ?, 0, 'ACTIVE', 1),
      (3, 'archived-site', 'Archived Site', '', '', '', NULL, 'DISCONNECTED', '{}', 0, 'ARCHIVED', 1)
  `).run(
    encryptedWp,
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
      brandName: 'Disconnected Brand',
      domain: 'disconnected.vn',
      businessDescription: 'Gia dụng thông minh',
      language: 'vi',
      allowedHotlines: [],
      enabledPostTypes: ['post'],
      excludedUrlPrefixes: [],
      slugPrefix: 'disc',
      mcpNamespace: 'ihome',
    }),
  )

  const token = await createSessionToken(
    { id: 1, email: 'admin@ihomestore.vn', role: 'admin', status: 'active' },
    env.JWT_SECRET,
  )
  const cookie = `${SESSION_COOKIE}=${token}`

  const authedRequest = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json')
    }
    return api.fetch(new Request(`http://localhost${path}`, { ...init, headers }), env)
  }

  return { db, sqlite, env, workflowCalls, authedRequest }
}

function insertReadyDraft(
  sqlite: ReturnType<typeof createTestD1>['sqlite'],
  overrides: Partial<{
    siteId: number
    keyword: string
    status: string
    slug: string
    wpPostId: number | null
    wpUrl: string | null
    wpStatus: string | null
    seoTitle: string
    h1: string
  }> = {},
): number {
  const seoTitle = overrides.seoTitle ?? 'Robot Hút Bụi Lau Nhà Tốt Nhất | iHome Store'
  const h1 = overrides.h1 ?? 'Đánh Giá Robot Hút Bụi Lau Nhà Tốt Nhất'
  const article = {
    seoTitle,
    h1,
    focusKeyword: overrides.keyword ?? 'robot hút bụi lau nhà',
    introduction: '<p>Đoạn mở bài chuẩn SEO về robot hút bụi lau nhà.</p>',
    sections: [
      { heading: 'Tiêu chí chọn mua', level: 2, content: '<p>Lực hút mạnh và trạm sạc tự giặt giẻ.</p>' },
    ],
    conclusion: '<p>Liên hệ iHome Store 0905663883 để được tư vấn.</p>',
    metaDescription: 'Hướng dẫn chọn robot hút bụi lau nhà lực hút mạnh, bền bỉ và bảo hành chính hãng tại iHome Store.',
    seoKeywords: ['robot tự giặt giẻ', 'máy hút bụi thông minh'],
    faq: [{ question: 'Có nên chọn loại tự giặt giẻ?', answer: 'Rất nên chọn cho nhà từ 60m2 trở lên.' }],
  }
  const info = sqlite.prepare(`
    INSERT INTO seo_article_drafts (
      site_id, keyword, brief, language, writing_style, article_length,
      internal_links_json, skill_override_mode, requested_skill_ids_json, applied_skills_json,
      article_json, slug, rendered_html, status, token_usage_json,
      wp_post_id, wp_url, wp_status, created_by
    )
    VALUES (?, ?, '', 'vi', 'professional', '1500-2500 words', '[]', 'DEFAULT', '[]', '[]', ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    overrides.siteId ?? 1,
    overrides.keyword ?? 'robot hút bụi lau nhà',
    JSON.stringify(article),
    overrides.slug ?? 'robot-hut-bui-lau-nha-tot-nhat',
    '<p>Đoạn mở bài chuẩn SEO.</p><h2>Tiêu chí chọn mua</h2><p>Lực hút mạnh.</p>',
    overrides.status ?? 'READY',
    JSON.stringify({ promptTokens: 1200, completionTokens: 900, totalTokens: 2100 }),
    overrides.wpPostId ?? null,
    overrides.wpUrl ?? null,
    overrides.wpStatus ?? null,
  )
  return Number(info.lastInsertRowid)
}

function mockWpPublishFetch(options: {
  slugExists?: boolean
  postStatus?: number
  createdId?: number
  createdUrl?: string
  onPostRequest?: (url: string, body: Record<string, unknown>) => Promise<void> | void
  onRankMathMeta?: (args: Record<string, unknown>) => void
} = {}) {
  const postCalls: Array<{ url: string; body: Record<string, unknown> }> = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.url

    if (url.includes('/wp-json/wp/v2/posts?slug=')) {
      return new Response(
        JSON.stringify(options.slugExists ? [{ id: 888, link: 'https://ihomestore.vn/da-ton-tai/' }] : []),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }

    if (url.includes('/wp-json/wp/v2/posts?search=')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    if (url.includes('/wp-json/wp/v2/posts') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>
      postCalls.push({ url, body })
      if (options.onPostRequest) {
        await options.onPostRequest(url, body)
      }
      if ((options.postStatus ?? 200) >= 400) {
        return new Response('WordPress internal error', { status: options.postStatus })
      }
      const id = options.createdId ?? 456
      const link = options.createdUrl ?? 'https://ihomestore.vn/robot-hut-bui-lau-nha-tot-nhat/'
      return new Response(JSON.stringify({ id, link }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    if (url.includes('/wp-json/mcp/')) {
      const payload = JSON.parse(String(init?.body || '{}')) as {
        id?: number
        method?: string
        params?: { name?: string; arguments?: Record<string, unknown> }
      }
      if (payload.method === 'initialize') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id ?? 1, result: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-writer-1' },
        })
      }
      if (payload.method === 'tools/call') {
        if (options.onRankMathMeta && payload.params?.arguments) {
          options.onRankMathMeta(payload.params.arguments)
        }
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: payload.id ?? 2,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ success: true, data: { updated: true } }) }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
    }

    throw new Error(`Unexpected fetch URL: ${url}`)
  })
  return { postCalls }
}

describe('Direct Keyword Writer API & Workflow (/api/automation/writer)', () => {
  it('requires authentication via session cookie', async () => {
    const { env } = await setupWriterTest()
    const res = await api.fetch(new Request('http://localhost/api/automation/writer/drafts'), env)
    expect(res.status).toBe(401)
  })

  describe('POST /api/automation/writer/drafts', () => {
    it('rejects > 10 keywords, empty keywords, archived/missing site, and >80k skill bundles BEFORE queueing workflow', async () => {
      const { db, sqlite, workflowCalls, authedRequest } = await setupWriterTest()

      // > 10 keywords
      const tooManyRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 1,
          keywords: Array.from({ length: 11 }, (_, i) => `từ khóa ${i + 1}`),
        }),
      })
      expect(tooManyRes.status).toBe(400)

      // empty keywords
      const emptyRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 1,
          keywords: ['   ', ''],
        }),
      })
      expect(emptyRes.status).toBe(400)

      // archived site (Review Focus #5)
      const archivedRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 3,
          keywords: ['robot hút bụi'],
        }),
      })
      expect(archivedRes.status).toBe(404)

      // missing site (Review Focus #5)
      const missingRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 999,
          keywords: ['robot hút bụi'],
        }),
      })
      expect(missingRes.status).toBe(404)

      // > 80,000 chars skill bundle
      await createSkill(db, 1, {
        name: 'Huge Skill 1',
        contentMd: 'A'.repeat(45_000),
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      })
      await createSkill(db, 1, {
        name: 'Huge Skill 2',
        contentMd: 'B'.repeat(40_000),
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      })

      const overLimitRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 1,
          keywords: ['robot hút bụi'],
        }),
      })
      expect(overLimitRes.status).toBe(400)

      // Ensure ZERO rows created and ZERO workflow invocations
      const rowCount = sqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_article_drafts').get() as { cnt: number }
      expect(rowCount.cnt).toBe(0)
      expect(workflowCalls).toHaveLength(0)
    })

    it('creates N QUEUED rows and triggers SEO_DRAFT_WORKFLOW with draftIds', async () => {
      const { db, workflowCalls, authedRequest } = await setupWriterTest()

      const skill = await createSkill(db, 1, {
        name: 'Giọng văn iHome',
        contentMd: '# Giọng văn\nViết thực tế, ngắn gọn.',
        scope: 'SITE',
        siteId: 1,
        taskTypes: ['SEO_ARTICLE_WRITING'],
      })

      const res = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 1,
          keywords: ['robot hút bụi lau nhà', 'máy tăm nước du lịch'],
          brief: 'Nhấn mạnh độ bền và bảo hành chính hãng',
          language: 'vi',
          writingStyle: 'expert',
          articleLength: '1500-2500 words',
          internalLinks: [{ label: 'Sửa robot hút bụi', url: 'https://ihomestore.vn/sua-robot/' }],
          skillOverride: { mode: 'CUSTOM', skillIds: [skill.id] },
        }),
      })

      expect(res.status).toBe(201)
      const body = (await res.json()) as {
        workflowInstanceId: string
        drafts: SeoDraftListItem[]
        appliedSkills: Array<{ id: number; name: string; slug: string; scope: string }>
        warnings: string[]
      }

      expect(body.workflowInstanceId).toBeTruthy()
      expect(body.drafts).toHaveLength(2)
      expect(body.drafts[0].status).toBe('QUEUED')
      expect(body.drafts[1].status).toBe('QUEUED')
      expect(body.drafts[0].keyword).toBe('robot hút bụi lau nhà')
      expect(body.drafts[1].keyword).toBe('máy tăm nước du lịch')
      expect(body.drafts[0].brief).toBe('Nhấn mạnh độ bền và bảo hành chính hãng')
      expect(body.drafts[0].skillOverride).toEqual({ mode: 'CUSTOM', skillIds: [skill.id] })
      expect(body.appliedSkills).toEqual([
        { id: skill.id, name: skill.name, slug: skill.slug, scope: 'SITE' },
      ])

      expect(workflowCalls).toHaveLength(1)
      expect(workflowCalls[0].id).toBe(body.workflowInstanceId)
      expect(workflowCalls[0].params).toEqual({
        draftIds: body.drafts.map((d) => d.id),
      })

      // List and filter endpoints
      const listRes = await authedRequest('/api/automation/writer/drafts?siteId=1&status=QUEUED&limit=10')
      expect(listRes.status).toBe(200)
      const list = (await listRes.json()) as SeoDraftListItem[]
      expect(list).toHaveLength(2)

      const detailRes = await authedRequest(`/api/automation/writer/drafts/${body.drafts[0].id}`)
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()) as SeoDraftDetail
      expect(detail.id).toBe(body.drafts[0].id)
      expect(detail.internalLinks).toEqual([{ label: 'Sửa robot hút bụi', url: 'https://ihomestore.vn/sua-robot/' }])
    })
  })

  describe('SeoDraftWorkflow', () => {
    it('processes 2 drafts sequentially: Draft 1 succeeds (READY) and Draft 2 fails AI call (FAILED) without breaking Draft 1', async () => {
      const { db, env, authedRequest } = await setupWriterTest()

      const skill = await createSkill(db, 1, {
        name: 'Chuẩn Rank Math iHome',
        contentMd: '# Rank Math\nLuôn chèn từ khóa chính ở H1 và đoạn mở đầu.',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      })

      const createRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 1,
          keywords: ['robot hút bụi lau nhà', 'máy lọc không khí phòng ngủ'],
          brief: 'Tập trung vào tiêu chí thực tế cho gia đình Việt',
          internalLinks: [{ label: 'Robot hút bụi', url: 'https://ihomestore.vn/robot-hut-bui/' }],
        }),
      })
      expect(createRes.status).toBe(201)
      const created = (await createRes.json()) as { drafts: SeoDraftListItem[] }
      const [draft1, draft2] = created.drafts

      let aiCallCount = 0
      const receivedPrompts: Array<{ system: string; user: string }> = []
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input.url
        if (!url.endsWith('/chat/completions')) {
          throw new Error(`Unexpected fetch URL: ${url}`)
        }
        aiCallCount += 1
        const payload = JSON.parse(String(init?.body || '{}')) as {
          messages: Array<{ role: string; content: string }>
        }
        receivedPrompts.push({
          system: payload.messages[0]?.content ?? '',
          user: payload.messages[1]?.content ?? '',
        })

        if (aiCallCount === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      seoTitle: 'Robot Hút Bụi Lau Nhà Tốt Nhất | iHome Store',
                      h1: 'Top 5 Robot Hút Bụi Lau Nhà Đáng Mua 2026',
                      focusKeyword: 'robot hút bụi lau nhà',
                      introduction: '<p>Chọn robot hút bụi lau nhà phù hợp giúp tiết kiệm thời gian mỗi ngày.</p>',
                      sections: [
                        { heading: 'Tiêu chí lực hút', level: 2, content: '<p>Ưu tiên lực hút từ 6000Pa.</p>' },
                        { heading: 'Trạm sạc tự giặt giẻ', level: 3, content: '<p>Giữ giẻ lau luôn sạch.</p>' },
                      ],
                      conclusion: '<p>Liên hệ iHome Store 0905663883 để trải nghiệm thực tế.</p>',
                      metaDescription: 'Hướng dẫn chọn robot hút bụi lau nhà lực hút mạnh, bền bỉ và phù hợp diện tích căn hộ tại iHome Store.',
                      seoKeywords: ['robot tự giặt giẻ', 'robot hút bụi thông minh'],
                      faq: [{ question: 'Robot có leo thảm được không?', answer: 'Các mẫu đời mới tự nâng giẻ khi gặp thảm.' }],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 1500, completion_tokens: 1100, total_tokens: 2600 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }

        // Draft 2 fails AI call
        return new Response('AI upstream overloaded', { status: 503 })
      })

      const workflow = new SeoDraftWorkflow({} as ExecutionContext, env)
      const { step, stepNames } = createFakeStep()
      await workflow.run(
        { payload: { draftIds: [draft1.id, draft2.id] } } as WorkflowEvent<{ draftIds: number[] }>,
        step,
      )

      // Draft 1 initial call (thin stub) + 1 graceful auto-repair call (503 fallback) + Draft 2 failing call = 3
      expect(aiCallCount).toBe(3)
      expect(receivedPrompts[0].system).toContain('Chuẩn Rank Math iHome')
      expect(receivedPrompts[0].user).toContain('robot hút bụi lau nhà')
      expect(receivedPrompts[0].user).toContain('Tập trung vào tiêu chí thực tế cho gia đình Việt')
      expect(stepNames).toContain(`mark-generating-${draft1.id}`)
      expect(stepNames).toContain(`generate-article-${draft1.id}`)
      expect(stepNames).toContain(`mark-generating-${draft2.id}`)
      expect(stepNames).toContain(`generate-article-${draft2.id}`)
      expect(stepNames).toContain(`mark-failed-${draft2.id}`)

      // Verify Draft 1 is READY with evergreen slug (strips 2026), rendered HTML, applied skills, token usage
      const detail1Res = await authedRequest(`/api/automation/writer/drafts/${draft1.id}`)
      expect(detail1Res.status).toBe(200)
      const detail1 = (await detail1Res.json()) as SeoDraftDetail
      expect(detail1.status).toBe('READY')
      expect(detail1.renderedHtml).toContain('wp-block-rank-math-toc-block')
      expect(detail1.errorMessage).toBeNull()
      expect(detail1.slug).toBe('robot-hut-bui-lau-nha-tot-nhat-ihome-store')
      expect(detail1.articleJson?.seoTitle).toBe('Robot Hút Bụi Lau Nhà Tốt Nhất | iHome Store')
      expect(detail1.renderedHtml).toContain('<h2 id="tieu-chi-luc-hut">Tiêu chí lực hút</h2>')
      expect(detail1.renderedHtml).toContain('https://ihomestore.vn/robot-hut-bui/')
      expect(detail1.appliedSkills).toEqual([
        { id: skill.id, name: skill.name, slug: skill.slug, scope: 'GLOBAL' },
      ])
      expect(detail1.tokenUsage).toEqual({ promptTokens: 1500, completionTokens: 1100, totalTokens: 2600 })

      // Verify Draft 2 is FAILED with errorMessage
      const detail2Res = await authedRequest(`/api/automation/writer/drafts/${draft2.id}`)
      expect(detail2Res.status).toBe(200)
      const detail2 = (await detail2Res.json()) as SeoDraftDetail
      expect(detail2.status).toBe('FAILED')
      expect(detail2.errorMessage).toContain('503')
    })

    it('propagates draft.language override into system prompt when writing English on a Vietnamese site', async () => {
      const { env, authedRequest } = await setupWriterTest()

      const createRes = await authedRequest('/api/automation/writer/drafts', {
        method: 'POST',
        body: JSON.stringify({
          siteId: 1, // site brandProfile.language is 'vi'
          keywords: ['best robot vacuum mop'],
          language: 'en',
        }),
      })
      expect(createRes.status).toBe(201)
      const created = (await createRes.json()) as { drafts: SeoDraftListItem[] }
      const [enDraft] = created.drafts

      const receivedPrompts: Array<{ system: string; user: string }> = []
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        const payload = JSON.parse(String(init?.body || '{}')) as {
          messages: Array<{ role: string; content: string }>
        }
        receivedPrompts.push({
          system: payload.messages[0]?.content ?? '',
          user: payload.messages[1]?.content ?? '',
        })
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    seoTitle: 'Best Robot Vacuum Mop Buying Guide | iHome Store',
                    h1: 'Best Robot Vacuum Mop for Smart Homes',
                    focusKeyword: 'best robot vacuum mop',
                    introduction: '<p>Choosing the best robot vacuum mop saves hours every week.</p>',
                    sections: [
                      { heading: 'Suction and Mopping Power', level: 2, content: '<p>Look for strong suction and hot-water mop washing.</p>' },
                    ],
                    conclusion: '<p>Contact iHome Store for expert guidance.</p>',
                    metaDescription: 'Discover the best robot vacuum mop for smart homes with strong suction, automatic mop washing and official warranty at iHome Store.',
                    seoKeywords: ['smart robot vacuum', 'robot mop guide'],
                    faq: [{ question: 'Can it clean carpets?', answer: 'Yes, modern models auto-lift mop pads on rugs.' }],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 900, completion_tokens: 700, total_tokens: 1600 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      })

      const workflow = new SeoDraftWorkflow({} as ExecutionContext, env)
      const { step } = createFakeStep()
      await workflow.run(
        { payload: { draftIds: [enDraft.id] } } as WorkflowEvent<{ draftIds: number[] }>,
        step,
      )

      // Initial call (thin stub) + 1 auto-repair pass
      expect(receivedPrompts).toHaveLength(2)
      expect(receivedPrompts[0].system).toContain('tiếng Anh')
      expect(receivedPrompts[0].system).not.toContain('Ngôn ngữ mục tiêu: tiếng Việt')
      expect(receivedPrompts[0].user).toContain('Language: en')
    })

    it('skips generation and does not clobber READY, PUBLISHING, or PUBLISHED drafts on delayed/replayed workflow run', async () => {
      const { sqlite, env } = await setupWriterTest()

      const readyId = insertReadyDraft(sqlite, {
        status: 'READY',
        slug: 'ready-draft-giu-nguyen',
      })
      const publishingId = insertReadyDraft(sqlite, {
        status: 'PUBLISHING',
        slug: 'publishing-draft-giu-nguyen',
      })
      const publishedId = insertReadyDraft(sqlite, {
        status: 'PUBLISHED',
        slug: 'published-draft-giu-nguyen',
        wpPostId: 901,
        wpUrl: 'https://ihomestore.vn/published-draft-giu-nguyen/',
        wpStatus: 'publish',
      })

      const fetchSpy = vi.spyOn(globalThis, 'fetch')

      const workflow = new SeoDraftWorkflow({} as ExecutionContext, env)
      const { step, stepNames } = createFakeStep()
      await workflow.run(
        { payload: { draftIds: [readyId, publishingId, publishedId] } } as WorkflowEvent<{ draftIds: number[] }>,
        step,
      )

      expect(fetchSpy).not.toHaveBeenCalled()
      expect(stepNames).toEqual([
        `mark-generating-${readyId}`,
        `mark-generating-${publishingId}`,
        `mark-generating-${publishedId}`,
      ])

      const rows = sqlite
        .prepare('SELECT id, status, slug, wp_post_id, wp_status FROM seo_article_drafts WHERE id IN (?, ?, ?) ORDER BY id ASC')
        .all(readyId, publishingId, publishedId) as Array<{
        id: number
        status: string
        slug: string
        wp_post_id: number | null
        wp_status: string | null
      }>

      expect(rows).toEqual([
        { id: readyId, status: 'READY', slug: 'ready-draft-giu-nguyen', wp_post_id: null, wp_status: null },
        { id: publishingId, status: 'PUBLISHING', slug: 'publishing-draft-giu-nguyen', wp_post_id: null, wp_status: null },
        { id: publishedId, status: 'PUBLISHED', slug: 'published-draft-giu-nguyen', wp_post_id: 901, wp_status: 'publish' },
      ])
    })
  })

  describe('PATCH /api/automation/writer/drafts/:id', () => {
    it('updates editable SEO fields & renderedHtml on a READY draft and rejects editing a GENERATING draft (409)', async () => {
      const { sqlite, authedRequest } = await setupWriterTest()
      const readyId = insertReadyDraft(sqlite, { status: 'READY' })
      const generatingId = insertReadyDraft(sqlite, { status: 'GENERATING' })

      const patchRes = await authedRequest(`/api/automation/writer/drafts/${readyId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          seoTitle: 'Robot Hút Bụi Chính Hãng Giá Tốt | iHome Store',
          h1: 'Hướng Dẫn Chọn Robot Hút Bụi Chính Hãng',
          focusKeyword: 'robot hút bụi chính hãng',
          seoKeywords: ['robot lau nhà', 'robot tự đổ rác'],
          slug: 'huong-dan-chon-robot-hut-bui-chinh-hang',
          metaDescription: 'Kinh nghiệm chọn robot hút bụi chính hãng lực hút mạnh, bền bỉ và bảo hành dài hạn tại iHome Store.',
          renderedHtml: '<p>Nội dung HTML đã chỉnh sửa tay.</p>',
        }),
      })
      expect(patchRes.status).toBe(200)
      const updated = (await patchRes.json()) as SeoDraftDetail
      expect(updated.seoTitle).toBe('Robot Hút Bụi Chính Hãng Giá Tốt | iHome Store')
      expect(updated.h1).toBe('Hướng Dẫn Chọn Robot Hút Bụi Chính Hãng')
      expect(updated.focusKeyword).toBe('robot hút bụi chính hãng')
      expect(updated.seoKeywords).toEqual(['robot lau nhà', 'robot tự đổ rác'])
      expect(updated.slug).toBe('huong-dan-chon-robot-hut-bui-chinh-hang')
      expect(updated.metaDescription).toBe('Kinh nghiệm chọn robot hút bụi chính hãng lực hút mạnh, bền bỉ và bảo hành dài hạn tại iHome Store.')
      expect(updated.renderedHtml).toBe('<p>Nội dung HTML đã chỉnh sửa tay.</p>')
      expect(updated.articleJson?.seoTitle).toBe('Robot Hút Bụi Chính Hãng Giá Tốt | iHome Store')
      expect(updated.articleJson?.h1).toBe('Hướng Dẫn Chọn Robot Hút Bụi Chính Hãng')

      const blockedRes = await authedRequest(`/api/automation/writer/drafts/${generatingId}`, {
        method: 'PATCH',
        body: JSON.stringify({ seoTitle: 'Không được sửa khi đang sinh bài' }),
      })
      expect(blockedRes.status).toBe(409)
    })
  })

  describe('POST /api/automation/writer/drafts/:id/publish', () => {
    it('returns 400 in Vietnamese and keeps status READY when WordPress is disconnected (Review Focus #5)', async () => {
      const { sqlite, authedRequest } = await setupWriterTest()
      const draftId = insertReadyDraft(sqlite, { siteId: 2, status: 'READY' })

      const res = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { message: string }
      expect(body.message).toMatch(/WordPress/i)

      const row = sqlite.prepare('SELECT status FROM seo_article_drafts WHERE id = ?').get(draftId) as { status: string }
      expect(row.status).toBe('READY')
    })

    it('atomically locks READY -> PUBLISHING so a concurrent publish returns 409 (Review Focus #4)', async () => {
      const { sqlite, authedRequest } = await setupWriterTest()
      const draftId = insertReadyDraft(sqlite, { siteId: 1, status: 'READY' })

      let releaseFirstPublish!: () => void
      const firstInFlight = new Promise<void>((resolve) => {
        releaseFirstPublish = resolve
      })
      let reachedWpPost!: () => void
      const wpPostReached = new Promise<void>((resolve) => {
        reachedWpPost = resolve
      })

      mockWpPublishFetch({
        createdId: 701,
        createdUrl: 'https://ihomestore.vn/robot-hut-bui-lau-nha-tot-nhat/',
        onPostRequest: async () => {
          reachedWpPost()
          await firstInFlight
        },
      })

      const firstPromise = authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })

      await wpPostReached

      // While first request holds PUBLISHING lock, second request must fail with 409
      const secondRes = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })
      expect(secondRes.status).toBe(409)

      releaseFirstPublish()
      const firstRes = await firstPromise
      expect(firstRes.status).toBe(200)
      const published = (await firstRes.json()) as SeoDraftDetail
      expect(published.status).toBe('PUBLISHED')
      expect(published.wpPostId).toBe(701)
    })

    it('rejects a stale READY publish with 409 without reverting a newly PUBLISHED row (TOCTOU ABA guard) and picks up concurrent PATCH edits after lock', async () => {
      const { db, sqlite, authedRequest } = await setupWriterTest()
      const draftId = insertReadyDraft(sqlite, { siteId: 1, status: 'READY' })

      // Part 1: Simulate ABA race — between getDraftById (READY) and lock UPDATE, another request publishes post 555
      const originalPrepare = db.prepare.bind(db)
      let simulatedRace = false
      vi.spyOn(db, 'prepare').mockImplementation((query: string) => {
        if (!simulatedRace && query.includes("SET status = 'PUBLISHING'")) {
          simulatedRace = true
          sqlite.prepare(`
            UPDATE seo_article_drafts
            SET status = 'PUBLISHED', wp_post_id = 555, wp_url = 'https://ihomestore.vn/published-by-b/', wp_status = 'draft'
            WHERE id = ?
          `).run(draftId)
        }
        return originalPrepare(query)
      })

      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      const staleRes = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })
      expect(staleRes.status).toBe(409)
      expect(fetchSpy).not.toHaveBeenCalled()

      // Row must remain PUBLISHED with wp_post_id = 555 (not reverted to READY)
      const row = sqlite.prepare('SELECT status, wp_post_id, wp_url FROM seo_article_drafts WHERE id = ?').get(draftId) as {
        status: string
        wp_post_id: number | null
        wp_url: string | null
      }
      expect(row.status).toBe('PUBLISHED')
      expect(row.wp_post_id).toBe(555)
      expect(row.wp_url).toBe('https://ihomestore.vn/published-by-b/')

      // Part 2: Concurrent PATCH committed before lock UPDATE is picked up when re-reading lockedDraft
      vi.restoreAllMocks()
      const draftId2 = insertReadyDraft(sqlite, { siteId: 1, status: 'READY', slug: 'slug-cu' })
      const origPrepare2 = db.prepare.bind(db)
      let injectedPatch = false
      vi.spyOn(db, 'prepare').mockImplementation((query: string) => {
        if (!injectedPatch && query.includes("SET status = 'PUBLISHING'")) {
          injectedPatch = true
          sqlite.prepare(`
            UPDATE seo_article_drafts
            SET slug = 'slug-moi-sau-patch', rendered_html = '<p>HTML mới sau PATCH</p>'
            WHERE id = ?
          `).run(draftId2)
        }
        return origPrepare2(query)
      })

      const { postCalls } = mockWpPublishFetch({
        createdId: 777,
        createdUrl: 'https://ihomestore.vn/slug-moi-sau-patch/',
      })

      const freshRes = await authedRequest(`/api/automation/writer/drafts/${draftId2}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })
      expect(freshRes.status).toBe(200)
      expect(postCalls).toHaveLength(1)
      expect(postCalls[0].body.slug).toBe('slug-moi-sau-patch')
      expect(postCalls[0].body.content).toBe('<p>HTML mới sau PATCH</p>')
    })

    it('rolls back status to READY if WordPress returns 409 collision or 500 error (Review Focus #4)', async () => {
      const { sqlite, authedRequest } = await setupWriterTest()
      const draftId = insertReadyDraft(sqlite, { siteId: 1, status: 'READY' })

      // Case 1: WP 409 slug collision
      mockWpPublishFetch({ slugExists: true })
      const collisionRes = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })
      expect(collisionRes.status).toBe(409)
      const afterCollision = sqlite.prepare('SELECT status, wp_post_id FROM seo_article_drafts WHERE id = ?').get(draftId) as {
        status: string
        wp_post_id: number | null
      }
      expect(afterCollision.status).toBe('READY')
      expect(afterCollision.wp_post_id).toBeNull()

      // Case 2: WP 500 error
      vi.restoreAllMocks()
      mockWpPublishFetch({ postStatus: 500 })
      const wpErrorRes = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'PUBLISH' }),
      })
      expect(wpErrorRes.status).toBeGreaterThanOrEqual(500)
      const afterError = sqlite.prepare('SELECT status, wp_post_id FROM seo_article_drafts WHERE id = ?').get(draftId) as {
        status: string
        wp_post_id: number | null
      }
      expect(afterError.status).toBe('READY')
      expect(afterError.wp_post_id).toBeNull()
    })

    it('publishes draft, records seo_tracked_articles with execution_id NULL, and re-publishes existing wp_post_id without conflict', async () => {
      const { sqlite, authedRequest } = await setupWriterTest()
      const draftId = insertReadyDraft(sqlite, { siteId: 1, status: 'READY' })

      let rankMathArgs: Record<string, unknown> | null = null
      const { postCalls } = mockWpPublishFetch({
        createdId: 555,
        createdUrl: 'https://ihomestore.vn/robot-hut-bui-lau-nha-tot-nhat/',
        onRankMathMeta: (args) => {
          rankMathArgs = args
        },
      })

      // First publish as DRAFT
      const firstRes = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'DRAFT' }),
      })
      expect(firstRes.status).toBe(200)
      const firstDraft = (await firstRes.json()) as SeoDraftDetail
      expect(firstDraft.status).toBe('PUBLISHED')
      expect(firstDraft.wpPostId).toBe(555)
      expect(firstDraft.wpUrl).toBe('https://ihomestore.vn/robot-hut-bui-lau-nha-tot-nhat/')
      expect(firstDraft.wpStatus).toBe('draft')
      expect(firstDraft.publishedAt).toBeTruthy()

      // Verify post_title mapped from h1 and rank_math_title mapped from seoTitle
      expect(postCalls[0].url).toBe('https://ihomestore.vn/wp-json/wp/v2/posts')
      expect(postCalls[0].body.title).toBe('Đánh Giá Robot Hút Bụi Lau Nhà Tốt Nhất')
      expect(postCalls[0].body.status).toBe('draft')
      expect(rankMathArgs).toMatchObject({
        ability_name: 'ihome/update-post-seo',
        parameters: {
          post_id: 555,
          seo_title: 'Robot Hút Bụi Lau Nhà Tốt Nhất | iHome Store',
        },
      })

      // Verify seo_tracked_articles row inserted with execution_id = NULL
      const tracked = sqlite.prepare(`
        SELECT site_id, execution_id, wp_post_id, url, title, focus_keyword, wp_status
        FROM seo_tracked_articles
        WHERE site_id = 1 AND wp_post_id = 555
      `).get() as {
        site_id: number
        execution_id: number | null
        wp_post_id: number
        url: string
        title: string
        focus_keyword: string
        wp_status: string
      }
      expect(tracked).toBeTruthy()
      expect(tracked.execution_id).toBeNull()
      expect(tracked.wp_status).toBe('draft')
      expect(tracked.focus_keyword).toBe('robot hút bụi lau nhà')

      // Re-publish already-PUBLISHED draft as PUBLISH — should update /posts/555 directly without conflict
      vi.restoreAllMocks()
      const { postCalls: republishCalls } = mockWpPublishFetch({
        slugExists: true, // even if slug exists on WP, re-publishing same wp_post_id must NOT 409
        createdId: 555,
        createdUrl: 'https://ihomestore.vn/robot-hut-bui-lau-nha-tot-nhat/',
      })

      const secondRes = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'PUBLISH' }),
      })
      expect(secondRes.status).toBe(200)
      const republished = (await secondRes.json()) as SeoDraftDetail
      expect(republished.status).toBe('PUBLISHED')
      expect(republished.wpPostId).toBe(555)
      expect(republished.wpStatus).toBe('publish')
      expect(republishCalls[0].url).toBe('https://ihomestore.vn/wp-json/wp/v2/posts/555')
      expect(republishCalls[0].body.status).toBe('publish')

      const updatedTracked = sqlite.prepare(`
        SELECT wp_status, execution_id FROM seo_tracked_articles WHERE site_id = 1 AND wp_post_id = 555
      `).get() as { wp_status: string; execution_id: number | null }
      expect(updatedTracked.wp_status).toBe('publish')
      expect(updatedTracked.execution_id).toBeNull()

      // Re-publish error (WP 500) on PUBLISHED draft rolls back to PUBLISHED (not READY)
      vi.restoreAllMocks()
      mockWpPublishFetch({ postStatus: 500 })
      const failedRepublish = await authedRequest(`/api/automation/writer/drafts/${draftId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ publicationMode: 'PUBLISH' }),
      })
      expect(failedRepublish.status).toBeGreaterThanOrEqual(500)
      const afterFailedRepublish = sqlite.prepare('SELECT status FROM seo_article_drafts WHERE id = ?').get(draftId) as {
        status: string
      }
      expect(afterFailedRepublish.status).toBe('PUBLISHED')
    })
  })

  describe('POST /api/automation/writer/drafts/:id/regenerate & DELETE', () => {
    it('resets READY/FAILED draft to QUEUED, triggers SEO_DRAFT_WORKFLOW, and rejects GENERATING/PUBLISHING (409)', async () => {
      const { db, sqlite, workflowCalls, authedRequest } = await setupWriterTest()

      const customSkill = await createSkill(db, 1, {
        name: 'Skill So Sánh',
        contentMd: '# So sánh\nThêm bảng so sánh thông số.',
        scope: 'GLOBAL',
        taskTypes: ['SEO_ARTICLE_WRITING'],
      })

      const failedId = insertReadyDraft(sqlite, { status: 'FAILED' })
      const generatingId = insertReadyDraft(sqlite, { status: 'GENERATING' })
      const publishingId = insertReadyDraft(sqlite, { status: 'PUBLISHING' })

      const regenRes = await authedRequest(`/api/automation/writer/drafts/${failedId}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({
          brief: 'Bổ sung bảng so sánh chi tiết',
          articleLength: '800-1500 words',
          writingStyle: 'conversational',
          skillOverride: { mode: 'CUSTOM', skillIds: [customSkill.id] },
        }),
      })
      expect(regenRes.status).toBe(200)
      const regenerated = (await regenRes.json()) as SeoDraftDetail
      expect(regenerated.status).toBe('QUEUED')
      expect(regenerated.brief).toBe('Bổ sung bảng so sánh chi tiết')
      expect(regenerated.articleLength).toBe('800-1500 words')
      expect(regenerated.writingStyle).toBe('conversational')
      expect(regenerated.skillOverride).toEqual({ mode: 'CUSTOM', skillIds: [customSkill.id] })
      expect(regenerated.errorMessage).toBeNull()

      expect(workflowCalls).toHaveLength(1)
      expect(workflowCalls[0].params).toEqual({ draftIds: [failedId] })

      const genBlocked = await authedRequest(`/api/automation/writer/drafts/${generatingId}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(genBlocked.status).toBe(409)

      const pubBlocked = await authedRequest(`/api/automation/writer/drafts/${publishingId}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      expect(pubBlocked.status).toBe(409)
    })

    it('deletes a draft without touching WordPress and rejects deleting a PUBLISHING draft', async () => {
      const { sqlite, authedRequest } = await setupWriterTest()
      const readyId = insertReadyDraft(sqlite, { status: 'READY' })
      const publishingId = insertReadyDraft(sqlite, { status: 'PUBLISHING' })

      const blocked = await authedRequest(`/api/automation/writer/drafts/${publishingId}`, {
        method: 'DELETE',
      })
      expect(blocked.status).toBe(409)

      const delRes = await authedRequest(`/api/automation/writer/drafts/${readyId}`, {
        method: 'DELETE',
      })
      expect(delRes.status).toBe(200)
      expect(await delRes.json()).toEqual({ deleted: true, id: readyId })

      const missingRes = await authedRequest(`/api/automation/writer/drafts/${readyId}`)
      expect(missingRes.status).toBe(404)
    })
  })
})
