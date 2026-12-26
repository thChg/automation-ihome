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
import { SeoArticleWorkflow } from '../src/jobs/execution'
import { encryptCredentials } from '../src/integrations/service'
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

async function seedArticleJob(
  env: CloudflareEnv,
  sqlite: ReturnType<typeof createTestD1>['sqlite'],
  jobConfig: Record<string, unknown>,
) {
  const encryptedGoogle = await encryptCredentials(env, { refreshToken: 'google-rt' })
  const encryptedWp = await encryptCredentials(env, {
    siteUrl: 'https://ihomestore.vn',
    username: 'bot',
    applicationPassword: 'wp-app-password',
  })
  sqlite.prepare(`
    INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
    VALUES
      ('GOOGLE', 'Google', 'CONNECTED', '{}', ?, 1),
      ('WORDPRESS', 'WP', 'CONNECTED', '{}', ?, 1),
      ('AI', 'AI', 'CONNECTED', '{"baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}', NULL, 1)
  `).run(encryptedGoogle, encryptedWp)

  const now = new Date().toISOString()
  sqlite.prepare(`
    INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
    VALUES (1, 'Article Job', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', ?, 2, 1, ?)
  `).run(JSON.stringify(jobConfig), now)
  sqlite.prepare(`
    INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
    VALUES (10, 'exec-art-10', 1, 'PENDING', 'MANUAL', ?)
  `).run(JSON.stringify(jobConfig))
  sqlite.prepare(`
    INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key)
    VALUES (10, 'RUNNING', ?, 'exec-art-10')
  `).run(now)
}

describe('SeoArticleWorkflow', () => {
  it('completes cleanly with processed=0 when the sheet has no data rows', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    await seedArticleJob(env, sqlite, {
      spreadsheetId: 'sheet-empty',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
    })

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'g-tok' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ values: [['Keyword', 'Status', 'Title', 'URL']] }), { status: 200 }))

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await workflow.run({ payload: { executionId: 10 } } as WorkflowEvent<{ executionId: number }>, step)

    const exec = sqlite.prepare('SELECT status, output_summary FROM automation_executions WHERE id = 10').get() as {
      status: string
      output_summary: string
    }
    expect(exec.status).toBe('SUCCESS')
    expect(JSON.parse(exec.output_summary)).toEqual({ processed: 0, reason: 'No keyword rows found' })
  })

  it('processes PENDING rows, creates WP post, syncs Rank Math MCP, records tracked article, and updates Google Sheet', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    await seedArticleJob(env, sqlite, {
      spreadsheetId: 'sheet-123',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
      batchSize: 1,
      publicationMode: 'DRAFT',
      internalLinks: [{ label: 'Sửa robot hút bụi', url: 'https://ihomestore.vn/sua-robot-hut-bui/' }],
    })

    const mcpCalls: Array<{ method: string; ability?: string; params?: Record<string, unknown> }> = []
    let wpCreatedBody: Record<string, unknown> | null = null
    const sheetBatchUpdates: unknown[] = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok-1' }), { status: 200 })
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-123/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['robot lau nha done', 'DONE', 'Already done', 'https://ihomestore.vn/old/'],
              ['robot hút bụi chung cư', 'PENDING', '', ''],
              ['robot hút bụi thứ hai', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-123/values:batchUpdate')) {
        sheetBatchUpdates.push(JSON.parse(String(init?.body || '{}')))
        return new Response(JSON.stringify({ totalUpdatedCells: 1 }), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    seoTitle: 'Chọn Mua Robot Hút Bụi Chung Cư Chính Hãng 2026',
                    h1: 'Chọn Mua Robot Hút Bụi Chung Cư Chính Hãng 2026',
                    focusKeyword: 'robot hút bụi chung cư',
                    introduction: '<p>Mở bài cho robot hút bụi chung cư.</p>',
                    sections: [{ heading: 'Tiêu chí chọn mua', level: 2, content: 'Lực hút và pin ổn định.' }],
                    conclusion: '<p>Kết bài iHome Store.</p>',
                    metaDescription: 'Hướng dẫn chọn robot hút bụi chung cư bền bỉ & tiết kiệm thời gian, bảo hành chính hãng tại iHome Store.',
                    seoKeywords: ['robot hút bụi lau nhà', 'robot tự giặt giẻ'],
                    faq: [{ question: 'Chung cư nhỏ nên chọn loại nào?', answer: 'Nên chọn mẫu có điều hướng Laser.' }],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?slug=') || url.startsWith('https://ihomestore.vn/wp-json/wp/v2/posts?search=')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url === 'https://ihomestore.vn/wp-json/wp/v2/posts' && init?.method === 'POST') {
        wpCreatedBody = JSON.parse(String(init.body || '{}')) as Record<string, unknown>
        return new Response(JSON.stringify({ id: 501, link: 'https://ihomestore.vn/?p=501' }), { status: 201 })
      }
      if (url === 'https://ihomestore.vn/wp-json/mcp/mcp-adapter-default-server') {
        const rpc = JSON.parse(String(init?.body || '{}')) as {
          method: string
          params?: { arguments?: { ability_name?: string; parameters?: Record<string, unknown> } }
        }
        mcpCalls.push({
          method: rpc.method,
          ability: rpc.params?.arguments?.ability_name,
          params: rpc.params?.arguments?.parameters,
        })
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { ok: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-501' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await workflow.run({ payload: { executionId: 10 } } as WorkflowEvent<{ executionId: number }>, step)

    // Verified WP post creation with sanitized excerpt (& -> và), FAQ, internal links
    expect(wpCreatedBody).not.toBeNull()
    expect(wpCreatedBody!.status).toBe('draft')
    expect(String(wpCreatedBody!.excerpt)).not.toContain('&')
    expect(String(wpCreatedBody!.content)).toContain('<h2>Câu hỏi thường gặp</h2>')
    expect(String(wpCreatedBody!.content)).toContain('https://ihomestore.vn/sua-robot-hut-bui/')

    // Verified Rank Math MCP sync
    expect(mcpCalls.map((c) => c.method)).toEqual(['initialize', 'tools/call'])
    expect(mcpCalls[1].ability).toBe('ihome/update-post-seo')
    expect(mcpCalls[1].params?.post_id).toBe(501)
    expect(String(mcpCalls[1].params?.description)).not.toContain('&')

    // Verified tracked article inserted
    const tracked = sqlite.prepare('SELECT wp_post_id, wp_status, focus_keyword FROM seo_tracked_articles WHERE wp_post_id = 501').get() as {
      wp_post_id: number
      wp_status: string
      focus_keyword: string
    }
    expect(tracked).toEqual({
      wp_post_id: 501,
      wp_status: 'draft',
      focus_keyword: 'robot hút bụi chung cư',
    })

    // batchSize=1 -> only row 3 processed (PROCESSING then DONE)
    expect(sheetBatchUpdates).toHaveLength(2)
    const exec = sqlite.prepare('SELECT status, output_summary FROM automation_executions WHERE id = 10').get() as {
      status: string
      output_summary: string
    }
    expect(exec.status).toBe('SUCCESS')
    expect(JSON.parse(exec.output_summary).processed).toBe(1)
  })

  it('marks sheet row FAILED and execution FAILED when AI provider errors', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    await seedArticleJob(env, sqlite, {
      spreadsheetId: 'sheet-err',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
    })

    const sheetStatuses: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok-1' }), { status: 200 })
      }
      if (url.includes('/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['may tam nuoc', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/values:batchUpdate')) {
        const body = JSON.parse(String(init?.body || '{}')) as { data: Array<{ values: string[][] }> }
        sheetStatuses.push(body.data[0].values[0][0])
        return new Response(JSON.stringify({}), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response('AI error', { status: 500 })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await expect(
      workflow.run({ payload: { executionId: 10 } } as WorkflowEvent<{ executionId: number }>, step),
    ).rejects.toThrow('AI provider request failed with status 500')

    expect(sheetStatuses).toEqual(['PROCESSING', 'FAILED'])
    const exec = sqlite.prepare('SELECT status, error_details FROM automation_executions WHERE id = 10').get() as {
      status: string
      error_details: string
    }
    expect(exec.status).toBe('FAILED')
    expect(exec.error_details).toContain('500')
  })

  it('parses markdown-fenced AI JSON and skips non-blocking MCP SEO sync errors', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec-edge',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    await seedArticleJob(env, sqlite, {
      spreadsheetId: 'sheet-mcp-warn',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok-1' }), { status: 200 })
      }
      if (url.includes('/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['may tam nuoc mini', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/values:batchUpdate')) {
        return new Response(JSON.stringify({}), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '```json\n' + JSON.stringify({
                    seoTitle: 'Review Máy Tăm Nước Mini Chính Hãng',
                    h1: 'Review Máy Tăm Nước Mini Chính Hãng',
                    introduction: '<p>Giới thiệu máy tăm nước mini.</p>',
                    sections: [{ heading: 'Ưu điểm', level: 2, content: 'Nhỏ gọn.' }],
                    conclusion: '<p>Tổng kết.</p>',
                    metaDescription: 'Đánh giá máy tăm nước mini chính hãng gọn nhẹ, áp lực nước ổn định và bảo hành tận nơi tại iHome Store.',
                    seoKeywords: ['máy tăm nước du lịch'],
                  }) + '\n```',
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
        return new Response(JSON.stringify({ id: 701, link: 'https://ihomestore.vn/?p=701' }), { status: 201 })
      }
      if (url === 'https://ihomestore.vn/wp-json/mcp/mcp-adapter-default-server') {
        return new Response('WAF 503', { status: 503 })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await workflow.run({ payload: { executionId: 10 } } as WorkflowEvent<{ executionId: number }>, step)

    const exec = sqlite.prepare('SELECT status, output_summary FROM automation_executions WHERE id = 10').get() as {
      status: string
      output_summary: string
    }
    expect(exec.status).toBe('SUCCESS')
    expect(JSON.parse(exec.output_summary).processed).toBe(1)
  })

  it('uses target site WP credentials, slugPrefix, brandName heading, mcpNamespace, and records site_id', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec-multisite',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    const encryptedGoogle = await encryptCredentials(env, { refreshToken: 'google-rt' })
    const encryptedLegacyWp = await encryptCredentials(env, {
      siteUrl: 'https://ihomestore.vn',
      username: 'legacy-bot',
      applicationPassword: 'legacy-wp-password',
    })
    const encryptedSite2Wp = await encryptCredentials(env, {
      siteUrl: 'https://bepxanh.vn',
      username: 'bx-bot',
      applicationPassword: 'bx-wp-password',
    })

    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES
        ('GOOGLE', 'Google', 'CONNECTED', '{}', ?, 1),
        ('WORDPRESS', 'WP', 'CONNECTED', '{}', ?, 1),
        ('AI', 'AI', 'CONNECTED', '{"baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}', NULL, 1)
    `).run(encryptedGoogle, encryptedLegacyWp)

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, wp_username, encrypted_wp_credentials, wp_status, brand_profile_json, is_default, status, created_by)
      VALUES
        (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', 'legacy-bot', ?, 'CONNECTED', '{"brandName":"iHome Store","slugPrefix":"ihome","mcpNamespace":"ihome"}', 1, 'ACTIVE', 1),
        (2, 'bepxanh', 'Bếp Xanh', 'https://bepxanh.vn/', 'https://bepxanh.vn', 'bx-bot', ?, 'CONNECTED', '{"brandName":"Bếp Xanh","slugPrefix":"bepxanh","mcpNamespace":"bepxanh"}', 0, 'ACTIVE', 1)
    `).run(encryptedLegacyWp, encryptedSite2Wp)

    const jobConfig = {
      siteId: 2,
      spreadsheetId: 'sheet-bx-1',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
      batchSize: 1,
      publicationMode: 'PUBLISH',
      internalLinks: [{ label: 'Bếp từ Bosch', url: 'https://bepxanh.vn/bep-tu-bosch/' }],
    }

    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
      VALUES (2, 2, 'BepXanh Article Job', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, 1, ?)
    `).run(JSON.stringify(jobConfig), now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (20, 'exec-bx-20', 2, 'PENDING', 'MANUAL', ?)
    `).run(JSON.stringify(jobConfig))
    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key)
      VALUES (20, 'RUNNING', ?, 'exec-bx-20')
    `).run(now)

    const mcpCalls: Array<{ url: string; method: string; ability?: string; params?: Record<string, unknown> }> = []
    let wpCreatedBody: Record<string, unknown> | null = null
    let wpPostRequestAuth = ''

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok-bx' }), { status: 200 })
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-bx-1/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['bếp từ đôi tiết kiệm điện', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-bx-1/values:batchUpdate')) {
        return new Response(JSON.stringify({ totalUpdatedCells: 1 }), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    seoTitle: 'Chọn Mua Bếp Từ Đôi Tiết Kiệm Điện Tốt Nhất',
                    h1: 'Chọn Mua Bếp Từ Đôi Tiết Kiệm Điện Tốt Nhất',
                    focusKeyword: 'bếp từ đôi tiết kiệm điện',
                    introduction: '<p>Mở bài cho bếp từ đôi.</p>',
                    sections: [{ heading: 'Công nghệ Inverter', level: 2, content: 'Tiết kiệm điện năng.' }],
                    conclusion: '<p>Kết bài Bếp Xanh.</p>',
                    metaDescription: 'Hướng dẫn chọn mua bếp từ đôi tiết kiệm điện bền bỉ, an toàn và bảo hành chính hãng tại Bếp Xanh.',
                    seoKeywords: ['bếp từ inverter', 'bếp từ đôi'],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.startsWith('https://bepxanh.vn/wp-json/wp/v2/posts?')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url === 'https://bepxanh.vn/wp-json/wp/v2/posts' && init?.method === 'POST') {
        wpCreatedBody = JSON.parse(String(init.body || '{}')) as Record<string, unknown>
        wpPostRequestAuth = String((init.headers as Record<string, string>)?.authorization || '')
        return new Response(JSON.stringify({ id: 801, link: 'https://bepxanh.vn/bep-tu-doi-tiet-kiem-dien/' }), { status: 201 })
      }
      if (url === 'https://bepxanh.vn/wp-json/mcp/mcp-adapter-default-server') {
        const rpc = JSON.parse(String(init?.body || '{}')) as {
          method: string
          params?: { arguments?: { ability_name?: string; parameters?: Record<string, unknown> } }
        }
        mcpCalls.push({
          url,
          method: rpc.method,
          ability: rpc.params?.arguments?.ability_name,
          params: rpc.params?.arguments?.parameters,
        })
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { ok: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-801' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await workflow.run({ payload: { executionId: 20 } } as WorkflowEvent<{ executionId: number }>, step)

    expect(wpCreatedBody).not.toBeNull()
    expect(wpPostRequestAuth).toBe(`Basic ${btoa('bx-bot:bx-wp-password')}`)
    expect(String(wpCreatedBody!.slug)).toMatch(/^bepxanh-/)
    expect(String(wpCreatedBody!.content)).toContain('<p><strong>Tham khảo thêm tại Bếp Xanh:</strong></p>')
    expect(String(wpCreatedBody!.content)).not.toContain('iHome Store')

    expect(mcpCalls.map((c) => c.method)).toEqual(['initialize', 'tools/call'])
    expect(mcpCalls[1].ability).toBe('bepxanh/update-post-seo')
    expect(mcpCalls[1].params?.post_id).toBe(801)

    const tracked = sqlite.prepare('SELECT site_id, wp_post_id, wp_status, url FROM seo_tracked_articles WHERE wp_post_id = 801').get() as {
      site_id: number | null
      wp_post_id: number
      wp_status: string
      url: string
    }
    expect(tracked).toEqual({
      site_id: 2,
      wp_post_id: 801,
      wp_status: 'publish',
      url: 'https://bepxanh.vn/bep-tu-doi-tiet-kiem-dien/',
    })

    const exec = sqlite.prepare('SELECT status, output_summary FROM automation_executions WHERE id = 20').get() as {
      status: string
      output_summary: string
    }
    expect(exec.status).toBe('SUCCESS')
    expect(JSON.parse(exec.output_summary).processed).toBe(1)
  })

  it('fails closed without falling back to global WORDPRESS credentials when target site has no WP connection', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec-failclosed',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    const encryptedGoogle = await encryptCredentials(env, { refreshToken: 'google-rt' })
    const encryptedLegacyWp = await encryptCredentials(env, {
      siteUrl: 'https://ihomestore.vn',
      username: 'legacy-bot',
      applicationPassword: 'legacy-wp-password',
    })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES
        ('GOOGLE', 'Google', 'CONNECTED', '{}', ?, 1),
        ('WORDPRESS', 'WP', 'CONNECTED', '{}', ?, 1),
        ('AI', 'AI', 'CONNECTED', '{"baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}', NULL, 1)
    `).run(encryptedGoogle, encryptedLegacyWp)

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, wp_status, brand_profile_json, is_default, status, created_by)
      VALUES (2, 'bepxanh', 'Bếp Xanh', 'https://bepxanh.vn/', 'https://bepxanh.vn', 'DISCONNECTED', '{"brandName":"Bếp Xanh","slugPrefix":"bepxanh"}', 0, 'ACTIVE', 1)
    `).run()

    const jobConfig = {
      siteId: 2,
      spreadsheetId: 'sheet-bx-disconn',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
    }
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
      VALUES (2, 2, 'BepXanh Disconnected Job', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, 1, ?)
    `).run(JSON.stringify(jobConfig), now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (21, 'exec-bx-21', 2, 'PENDING', 'MANUAL', ?)
    `).run(JSON.stringify(jobConfig))

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok-bx' }), { status: 200 })
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-bx-disconn/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['bep tu bosch', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-bx-disconn/values:batchUpdate')) {
        return new Response(JSON.stringify({}), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    seoTitle: 'Bếp Từ Bosch Chính Hãng',
                    h1: 'Bếp Từ Bosch Chính Hãng',
                    introduction: '<p>Intro</p>',
                    sections: [{ heading: 'Section', level: 2, content: 'Body' }],
                    conclusion: '<p>Conclusion</p>',
                    metaDescription: 'Bếp từ Bosch chính hãng bảo hành uy tín toàn quốc.',
                    seoKeywords: ['bếp từ bosch'],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await expect(
      workflow.run({ payload: { executionId: 21 } } as WorkflowEvent<{ executionId: number }>, step),
    ).rejects.toThrow('WordPress integration is not connected')
  })

  it('uses generic "Xem thêm" heading when target site has empty brandName', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-exec-emptybrand',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      AI_API_KEY: 'ai-key',
    } as unknown as CloudflareEnv

    const encryptedGoogle = await encryptCredentials(env, { refreshToken: 'google-rt' })
    const encryptedSite3Wp = await encryptCredentials(env, {
      siteUrl: 'https://nobrand.vn',
      username: 'nb-bot',
      applicationPassword: 'nb-password',
    })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES
        ('GOOGLE', 'Google', 'CONNECTED', '{}', ?, 1),
        ('AI', 'AI', 'CONNECTED', '{"baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}', NULL, 1)
    `).run(encryptedGoogle)

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, wp_username, encrypted_wp_credentials, wp_status, brand_profile_json, is_default, status, created_by)
      VALUES (3, 'nobrand', 'No Brand', '', 'https://nobrand.vn', 'nb-bot', ?, 'CONNECTED', '{"brandName":"","slugPrefix":"customslug","mcpNamespace":"customns"}', 1, 'ACTIVE', 1)
    `).run(encryptedSite3Wp)

    const jobConfig = {
      spreadsheetId: 'sheet-nb',
      sheetName: 'Keywords',
      keywordColumn: 'Keyword',
      statusColumn: 'Status',
      titleColumn: 'Title',
      urlColumn: 'URL',
      internalLinks: [{ label: 'Trang chủ', url: 'https://nobrand.vn/' }],
    }
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
      VALUES (3, 3, 'NoBrand Job', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, 1, ?)
    `).run(JSON.stringify(jobConfig), now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (22, 'exec-nb-22', 3, 'PENDING', 'MANUAL', ?)
    `).run(JSON.stringify(jobConfig))

    let wpCreatedBody: Record<string, unknown> | null = null
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'g-tok-nb' }), { status: 200 })
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-nb/values/Keywords')) {
        return new Response(
          JSON.stringify({
            values: [
              ['Keyword', 'Status', 'Title', 'URL'],
              ['tu lanh mini', 'PENDING', '', ''],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet-nb/values:batchUpdate')) {
        return new Response(JSON.stringify({}), { status: 200 })
      }
      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    seoTitle: 'Tủ Lạnh Mini Giá Tốt',
                    h1: 'Tủ Lạnh Mini Giá Tốt',
                    introduction: '<p>Intro</p>',
                    sections: [{ heading: 'Section', level: 2, content: 'Body' }],
                    conclusion: '<p>Conclusion</p>',
                    metaDescription: 'Tủ lạnh mini tiết kiệm điện cho phòng trọ.',
                    seoKeywords: ['tủ lạnh mini'],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.startsWith('https://nobrand.vn/wp-json/wp/v2/posts?')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url === 'https://nobrand.vn/wp-json/wp/v2/posts' && init?.method === 'POST') {
        wpCreatedBody = JSON.parse(String(init.body || '{}')) as Record<string, unknown>
        return new Response(JSON.stringify({ id: 901, link: 'https://nobrand.vn/?p=901' }), { status: 201 })
      }
      if (url === 'https://nobrand.vn/wp-json/mcp/mcp-adapter-default-server') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { ok: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess-901' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })

    const workflow = new SeoArticleWorkflow({} as ExecutionContext, env)
    const { step } = createFakeStep()
    await workflow.run({ payload: { executionId: 22 } } as WorkflowEvent<{ executionId: number }>, step)

    expect(wpCreatedBody).not.toBeNull()
    expect(String(wpCreatedBody!.slug)).toMatch(/^customslug-/)
    expect(String(wpCreatedBody!.content)).toContain('<p><strong>Tham khảo thêm:</strong></p>')
    expect(String(wpCreatedBody!.content)).not.toContain('iHome Store')
  })
})
