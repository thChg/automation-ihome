import { describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown
    constructor(_ctx: unknown, env: unknown) {
      this.env = env
    }
  },
}))

import { acquireRunLock, executeSeoOptimizationRun, STALE_RUN_TIMEOUT_MS } from '../src/seo/workflow'
import type { WordPressSeoAdapter } from '../src/seo/wp-adapter'
import type { CloudflareEnv } from '../src/types'
import { createTestD1 } from './helpers/d1-sqlite'

function createFakeStep() {
  const stepNames: string[] = []
  const sleeps: Array<{ name: string; duration: string }> = []
  const step = {
    async do<T>(name: string, optionsOrFn: unknown, maybeFn?: () => Promise<T>): Promise<T> {
      stepNames.push(name)
      const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as () => Promise<T>
      return fn()
    },
    async sleep(name: string, duration: string): Promise<void> {
      sleeps.push({ name, duration })
    },
  }
  return { step, stepNames, sleeps }
}

function seedJobAndExecution(sqlite: ReturnType<typeof createTestD1>['sqlite'], config: Record<string, unknown>) {
  const now = new Date().toISOString()
  sqlite.prepare(`
    INSERT INTO automation_jobs
      (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
    VALUES (1, 'SEO Job', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, ?, ?, ?)
  `).run(JSON.stringify(config), now, now, now)

  sqlite.prepare(`
    INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
    VALUES (10, 'exec-10', 1, 'PENDING', 'MANUAL', ?, ?, ?)
  `).run(JSON.stringify(config), now, now)

  sqlite.prepare(`
    INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
    VALUES (10, 'RUNNING', ?, 'exec-10', ?, ?)
  `).run(now, now, now)
}

describe('acquireRunLock', () => {
  it('blocks when another run is RUNNING within 2 hours and expires stale runs older than 2 hours', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date('2026-12-05T12:00:00Z')
    seedJobAndExecution(sqlite, { siteUrl: 'sc-domain:ihomestore.vn' })

    const recentStart = new Date(now.getTime() - 10 * 60_000).toISOString()
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at)
      VALUES (1, 10, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(recentStart)

    const blocked = await acquireRunLock(db, 2, now)
    expect(blocked.acquired).toBe(false)
    expect(blocked.expiredRunIds).toEqual([])

    const staleStart = new Date(now.getTime() - STALE_RUN_TIMEOUT_MS - 60 * 60_000).toISOString()
    sqlite.prepare(`UPDATE seo_optimization_runs SET started_at = ? WHERE id = 1`).run(staleStart)

    const acquired = await acquireRunLock(db, 2, now)
    expect(acquired.acquired).toBe(true)
    expect(acquired.expiredRunIds).toEqual([1])
    const staleRow = sqlite.prepare(`SELECT status FROM seo_optimization_runs WHERE id = 1`).get() as { status: string }
    expect(staleRow.status).toBe('FAILED')
  })

  it('expires orphaned QUEUED/RUNNING tasks and parent execution when a stale run is expired', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date('2026-12-05T12:00:00Z')
    seedJobAndExecution(sqlite, { siteUrl: 'sc-domain:ihomestore.vn' })
    const staleStart = new Date(now.getTime() - STALE_RUN_TIMEOUT_MS - 60 * 60_000).toISOString()

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at)
      VALUES (1, 10, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 1, 'RUNNING', ?)
    `).run(staleStart)
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, created_at, updated_at)
      VALUES (77, 1, 'https://ihomestore.vn/stuck/', 'LOW_CTR', 'RUNNING', ?, ?)
    `).run(staleStart, staleStart)

    const res = await acquireRunLock(db, 2, now)
    expect(res.acquired).toBe(true)
    const stuckTask = sqlite.prepare('SELECT status FROM seo_url_tasks WHERE id = 77').get() as { status: string }
    const stuckExec = sqlite.prepare('SELECT status FROM automation_executions WHERE id = 10').get() as { status: string }
    expect(stuckTask.status).toBe('FAILED')
    expect(stuckExec.status).toBe('FAILED')
  })
})

describe('executeSeoOptimizationRun (Phase 1 Dry-Run & SYNC_ONLY)', () => {
  it('runs GSC sync, processes 2 URLs sequentially with 3s pacing, never writes WP in Dry-Run, and continues past 1 URL failure', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: true,
      autoApplyMeta: false,
      maxUrlsPerRun: 15,
    })

    const updateSeoMeta = vi.fn(async () => {})
    const updatePostContent = vi.fn(async () => {})
    const wpOrder: string[] = []
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async (url: string) => {
        wpOrder.push(url)
        if (url.includes('url-fail')) throw new Error('WP fatal error')
        return {
          wpPostId: 101,
          postType: 'post',
          slug: 'url-ok',
          link: url,
          status: 'publish',
          title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
          content: '<p>Mở bài</p><h2>Nội dung</h2><p>Chi tiết</p>',
          excerpt: 'Tóm tắt',
          rankMath: {
            focusKeyword: 'máy tăm nước',
            seoTitle: 'Đánh giá máy tăm nước',
            description: 'Mô tả cũ',
          },
          hasFlatsomeShortcodes: false,
          hasExistingFaq: false,
        }
      }),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent,
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
      purgePostCache: vi.fn(async () => {}),
    }

    const { step, sleeps } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
      getGoogleToken: async () => 'tok',
      createWpAdapter: async () => wpAdapter,
      fetchDailyMetrics: async () => [
        { date: '2026-12-01', clicks: 100, impressions: 2000, ctr: 0.05, position: 5.5 },
      ],
      fetchPageMetrics: async (_tok, _site, start) => {
        if (start >= '2026-11-01') {
          return [
            { url: 'https://ihomestore.vn/url-fail/', clicks: 5, impressions: 900, ctr: 0.005, position: 2.5 },
            { url: 'https://ihomestore.vn/url-ok/', clicks: 6, impressions: 500, ctr: 0.012, position: 3.0 },
          ]
        }
        return []
      },
      fetchTopQueries: async () => [{ query: 'máy tăm nước', clicks: 4, impressions: 400, ctr: 0.01, position: 3 }],
      analyzeAi: async () => ({
        proposal: {
          reason: 'CTR thấp ở top 3',
          action_scope: 'META_ONLY',
          new_rank_math_title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
          new_rank_math_description:
            'So sánh các dòng máy tăm nước chính hãng được ưa chuộng nhất, hướng dẫn chọn mua theo nhu cầu và bảo hành tận nơi tại iHome Store.',
          suggested_faq_html: null,
          content_recommendations: ['Bổ sung bảng so sánh'],
          confidence_score: 90,
        },
        tokenUsage: { promptTokens: 500, completionTokens: 200, totalTokens: 700 },
      }),
    })

    expect(wpOrder).toEqual(['https://ihomestore.vn/url-fail/', 'https://ihomestore.vn/url-ok/'])
    expect(sleeps.length).toBe(2)
    expect(sleeps.every((s) => s.duration === '3 seconds')).toBe(true)
    expect(updateSeoMeta).not.toHaveBeenCalled()
    expect(updatePostContent).not.toHaveBeenCalled()

    const run = sqlite.prepare(`SELECT status, total_urls, processed_urls, failed_urls, total_tokens FROM seo_optimization_runs LIMIT 1`).get() as Record<string, unknown>
    expect(run.status).toBe('PARTIAL_FAILED')
    expect(run.total_urls).toBe(2)
    expect(run.processed_urls).toBe(2)
    expect(run.failed_urls).toBe(1)
    expect(run.total_tokens).toBe(700)

    const okTask = sqlite.prepare(`SELECT status, before_json, proposal_json FROM seo_url_tasks WHERE url = 'https://ihomestore.vn/url-ok/'`).get() as Record<string, unknown>
    expect(okTask.status).toBe('DRY_RUN_READY')
    expect(okTask.before_json).toBeTruthy()
    expect(okTask.proposal_json).toBeTruthy()

    const logs = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM seo_task_logs`).get() as { cnt: number }
    expect(logs.cnt).toBeGreaterThanOrEqual(2)
  })

  it('skips WP/AI loop when mode is SYNC_ONLY and completes run cleanly', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_ONLY',
      dryRun: true,
    })

    const analyzeAi = vi.fn()
    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
      getGoogleToken: async () => 'tok',
      createWpAdapter: async () => {
        throw new Error('should not fetch WP posts in SYNC_ONLY when no drafts')
      },
      fetchDailyMetrics: async () => [{ date: '2026-12-01', clicks: 50, impressions: 1000, ctr: 0.05, position: 6 }],
      fetchPageMetrics: async () => [{ url: 'https://ihomestore.vn/a/', clicks: 2, impressions: 500, ctr: 0.004, position: 3 }],
      analyzeAi: analyzeAi as never,
    })

    expect(analyzeAi).not.toHaveBeenCalled()
    const run = sqlite.prepare(`SELECT status, total_urls FROM seo_optimization_runs LIMIT 1`).get() as Record<string, unknown>
    expect(run.status).toBe('COMPLETED')
    expect(run.total_urls).toBe(0)
  })

  it('auto-applies safe META_ONLY product, holds META_AND_FAQ post for approval, flags low confidence NEEDS_REVIEW, and sends Zalo summary', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: false,
      autoApplyMeta: true,
      minConfidenceScore: 80,
      notifyZaloGroupIds: ['grp-1'],
    })

    const updateSeoMeta = vi.fn(async () => {})
    const updatePostContent = vi.fn(async () => {})
    const sendZalo = vi.fn(async () => ({ sent: 1, failed: 0 }))
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async (url: string) => {
        if (url.includes('prod-auto')) {
          return {
            wpPostId: 201,
            postType: 'product',
            slug: 'prod-auto',
            link: url,
            status: 'publish',
            title: 'Robot hút bụi Ecovacs T30 Pro Omni chính hãng',
            content: '<p>Mô tả SP</p>',
            excerpt: '',
            rankMath: { focusKeyword: 'ecovacs t30 pro omni', seoTitle: 'Old', description: 'Old' },
            hasFlatsomeShortcodes: false,
            hasExistingFaq: false,
          }
        }
        return {
          wpPostId: url.includes('post-faq') ? 202 : 203,
          postType: 'post',
          slug: url.includes('post-faq') ? 'post-faq' : 'post-low-conf',
          link: url,
          status: 'publish',
          title: 'Kinh nghiệm chọn máy tăm nước cho gia đình',
          content: '<p>Nội dung</p>',
          excerpt: '',
          rankMath: { focusKeyword: 'máy tăm nước', seoTitle: 'Old', description: 'Old' },
          hasFlatsomeShortcodes: false,
          hasExistingFaq: false,
        }
      }),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent,
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
      purgePostCache: vi.fn(async () => {}),
    }

    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
      getGoogleToken: async () => 'tok',
      createWpAdapter: async () => wpAdapter,
      fetchDailyMetrics: async () => [{ date: '2026-12-01', clicks: 50, impressions: 1000, ctr: 0.05, position: 5 }],
      fetchPageMetrics: async (_t, _s, start) =>
        start >= '2026-11-01'
          ? [
            { url: 'https://ihomestore.vn/prod-auto/', clicks: 5, impressions: 800, ctr: 0.006, position: 2.5 },
            { url: 'https://ihomestore.vn/post-faq/', clicks: 10, impressions: 500, ctr: 0.02, position: 9.0 },
            { url: 'https://ihomestore.vn/post-low-conf/', clicks: 8, impressions: 400, ctr: 0.02, position: 11.0 },
          ]
          : [],
      fetchTopQueries: async () => [],
      analyzeAi: async (_env, input) => {
        if (input.snapshot.postType === 'product') {
          return {
            proposal: {
              reason: 'Low CTR',
              action_scope: 'META_ONLY',
              new_rank_math_title: 'Robot Hút Bụi Ecovacs T30 Pro Omni Chính Hãng | iHome',
              new_rank_math_description:
                'Mua robot hút bụi Ecovacs T30 Pro Omni chính hãng, lực hút mạnh, tự giặt giẻ thông minh và bảo hành tận nơi tại iHome Store.',
              suggested_faq_html: null,
              content_recommendations: [],
              confidence_score: 92,
            },
            tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          }
        }
        if (input.snapshot.slug === 'post-faq') {
          return {
            proposal: {
              reason: 'Quick win',
              action_scope: 'META_AND_FAQ',
              new_rank_math_title: 'Kinh Nghiệm Chọn Máy Tăm Nước Cho Gia Đình | iHome',
              new_rank_math_description:
                'Hướng dẫn chọn mua máy tăm nước phù hợp cho gia đình, so sánh áp lực tia nước và chính sách bảo hành chính hãng tại iHome Store.',
              suggested_faq_html: '<h2>Câu hỏi thường gặp</h2><h3>Nên dùng mấy lần mỗi ngày?</h3><p>1-2 lần sau bữa ăn.</p>',
              content_recommendations: ['Bổ sung bảng so sánh'],
              confidence_score: 88,
            },
            tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          }
        }
        return {
          proposal: {
            reason: 'Chưa chắc chắn',
            action_scope: 'META_ONLY',
            new_rank_math_title: 'Kinh Nghiệm Chọn Máy Tăm Nước Cho Gia Đình | iHome',
            new_rank_math_description:
              'Hướng dẫn chọn mua máy tăm nước phù hợp cho gia đình, so sánh áp lực tia nước và chính sách bảo hành chính hãng tại iHome Store.',
            suggested_faq_html: null,
            content_recommendations: [],
            confidence_score: 70,
          },
          tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        }
      },
      sendZaloSummary: sendZalo,
    })

    expect(updateSeoMeta).toHaveBeenCalledTimes(1)
    expect(updatePostContent).not.toHaveBeenCalled()
    expect(sendZalo).toHaveBeenCalledTimes(1)

    const tasks = sqlite.prepare('SELECT url, status FROM seo_url_tasks ORDER BY id ASC').all() as Array<{ url: string; status: string }>
    const statusByUrl = Object.fromEntries(tasks.map((t) => [t.url, t.status]))
    expect(statusByUrl['https://ihomestore.vn/prod-auto/']).toBe('APPLIED')
    expect(statusByUrl['https://ihomestore.vn/post-faq/']).toBe('PENDING_APPROVAL')
    expect(statusByUrl['https://ihomestore.vn/post-low-conf/']).toBe('NEEDS_REVIEW')

    const run = sqlite.prepare('SELECT notified_at, applied_urls, pending_approval_urls FROM seo_optimization_runs LIMIT 1').get() as Record<string, unknown>
    expect(run.notified_at).toBeTruthy()
    expect(run.applied_urls).toBe(1)
    expect(run.pending_approval_urls).toBe(2)
  })

  it('retry mode skips GSC sync, re-runs only retryTaskId, and refreshes parent run counters', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: true,
    })
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, total_urls, processed_urls, failed_urls, started_at)
      VALUES (5, 10, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 1, 'PARTIAL_FAILED', 1, 1, 1, ?)
    `).run(now)
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, url, issue_type, current_step, status, created_at, updated_at)
      VALUES (55, 5, 'https://ihomestore.vn/retry-post/', 'LOW_CTR', 'QUEUED', 'QUEUED', ?, ?)
    `).run(now, now)

    const fetchPageMetrics = vi.fn()
    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 10, runId: 5, retryTaskId: 55 }, step as never, {
      getGoogleToken: async () => 'tok',
      fetchPageMetrics: fetchPageMetrics as never,
      fetchTopQueries: async () => [],
      createWpAdapter: async () => ({
        resolveAndFetchByUrl: async (url) => ({
          wpPostId: 300,
          postType: 'post',
          slug: 'retry-post',
          link: url,
          status: 'publish',
          title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
          content: '<p>Body</p>',
          excerpt: '',
          rankMath: { focusKeyword: 'máy tăm nước', seoTitle: 'Old', description: 'Old' },
          hasFlatsomeShortcodes: false,
          hasExistingFaq: false,
        }),
        resolvePostStatusById: async () => null,
        updateSeoMeta: async () => {},
        updatePostContent: async () => {},
        analyzePostSeo: async () => ({}),
        purgePostCache: async () => {},
      }),
      analyzeAi: async () => ({
        proposal: {
          reason: 'Retry ok',
          action_scope: 'META_ONLY',
          new_rank_math_title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
          new_rank_math_description:
            'So sánh các dòng máy tăm nước chính hãng được ưa chuộng nhất, hướng dẫn chọn mua theo nhu cầu và bảo hành tận nơi tại iHome Store.',
          suggested_faq_html: null,
          content_recommendations: [],
          confidence_score: 90,
        },
        tokenUsage: { promptTokens: 50, completionTokens: 20, totalTokens: 70 },
      }),
    })

    expect(fetchPageMetrics).not.toHaveBeenCalled()
    const task = sqlite.prepare('SELECT status FROM seo_url_tasks WHERE id = 55').get() as { status: string }
    expect(task.status).toBe('DRY_RUN_READY')
    const run = sqlite.prepare('SELECT status, failed_urls FROM seo_optimization_runs WHERE id = 5').get() as { status: string; failed_urls: number }
    expect(run.status).toBe('COMPLETED')
    expect(run.failed_urls).toBe(0)
  })

  it('survives Cloudflare Workflow replay after step.sleep without reverting APPLIED to RUNNING, duplicating logs, or failing on Zalo error', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: false,
      autoApplyMeta: true,
      minConfidenceScore: 80,
      notifyZaloGroupIds: ['grp-1'],
    })

    const updateSeoMeta = vi.fn(async () => {})
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async (url: string) => ({
        wpPostId: url.includes('u1') ? 401 : 402,
        postType: 'product',
        slug: url.includes('u1') ? 'u1' : 'u2',
        link: url,
        status: 'publish',
        title: 'Robot hút bụi Ecovacs T30 Pro Omni chính hãng',
        content: '<p>SP</p>',
        excerpt: '',
        rankMath: { focusKeyword: 'ecovacs t30 pro omni', seoTitle: 'Old', description: 'Old' },
        hasFlatsomeShortcodes: false,
        hasExistingFaq: false,
      })),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
      purgePostCache: vi.fn(async () => {}),
    }

    // True Cloudflare Workflows replay simulator: each step.sleep suspends and replays from top with cached step.do results
    const cache = new Map<string, unknown>()
    const completedSleeps = new Set<string>()
    const env = { DB: db } as unknown as CloudflareEnv
    const deps = {
      getGoogleToken: async () => 'tok',
      createWpAdapter: async () => wpAdapter,
      fetchDailyMetrics: async () => [{ date: '2026-12-01', clicks: 50, impressions: 1000, ctr: 0.05, position: 5 }],
      fetchPageMetrics: async (_t: string, _s: string, start: string) =>
        start >= '2026-11-01'
          ? [
            { url: 'https://ihomestore.vn/u1/', clicks: 5, impressions: 800, ctr: 0.006, position: 2.5 },
            { url: 'https://ihomestore.vn/u2/', clicks: 6, impressions: 700, ctr: 0.008, position: 3.0 },
          ]
          : [],
      fetchTopQueries: async () => [],
      analyzeAi: async () => ({
        proposal: {
          reason: 'Low CTR',
          action_scope: 'META_ONLY' as const,
          new_rank_math_title: 'Robot Hút Bụi Ecovacs T30 Pro Omni Chính Hãng | iHome',
          new_rank_math_description:
            'Mua robot hút bụi Ecovacs T30 Pro Omni chính hãng, lực hút mạnh, tự giặt giẻ thông minh và bảo hành tận nơi tại iHome Store.',
          suggested_faq_html: null,
          content_recommendations: [],
          confidence_score: 92,
        },
        tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      }),
      sendZaloSummary: async () => {
        throw new Error('Zalo token expired')
      },
    }

    class SleepInterrupt extends Error {}
    for (let replay = 0; replay < 10; replay++) {
      const replayStep = {
        async do<T>(name: string, optionsOrFn: unknown, maybeFn?: () => Promise<T>): Promise<T> {
          if (cache.has(name)) return cache.get(name) as T
          const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as () => Promise<T>
          const result = await fn()
          cache.set(name, result)
          return result
        },
        async sleep(name: string): Promise<void> {
          if (completedSleeps.has(name)) return
          completedSleeps.add(name)
          throw new SleepInterrupt(name)
        },
      }
      try {
        await executeSeoOptimizationRun(env, { executionId: 10 }, replayStep as never, deps)
        break
      } catch (err) {
        if (err instanceof SleepInterrupt) continue
        throw err
      }
    }

    const tasks = sqlite.prepare('SELECT status FROM seo_url_tasks ORDER BY id ASC').all() as Array<{ status: string }>
    expect(tasks.map((t) => t.status)).toEqual(['APPLIED', 'APPLIED'])

    const run = sqlite.prepare('SELECT status, applied_urls, processed_urls FROM seo_optimization_runs LIMIT 1').get() as Record<string, unknown>
    expect(run.status).toBe('COMPLETED')
    expect(run.applied_urls).toBe(2)
    expect(run.processed_urls).toBe(2)

    const logCount = sqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_task_logs').get() as { cnt: number }
    expect(logCount.cnt).toBeLessThanOrEqual(6)
  })

  it('re-anchors GSC periods to latest available daily date when nominal current period is empty and records step timeline', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: true,
      autoApplyMeta: false,
      maxUrlsPerRun: 15,
    })

    const pageWindows: Array<{ start: string; end: string }> = []
    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
      now: () => new Date('2026-12-05T10:00:00Z'),
      getGoogleToken: async () => 'tok',
      fetchDailyMetrics: async (_tok, _site, start, end) => {
        if (end >= '2026-12-01') {
          return [
            { date: '2026-10-16', clicks: 120, impressions: 6000, ctr: 0.02, position: 6.1 },
            { date: '2026-10-17', clicks: 140, impressions: 5900, ctr: 0.023, position: 5.9 },
          ]
        }
        return [
          { date: start, clicks: 95, impressions: 5100, ctr: 0.018, position: 6.5 },
          { date: '2026-10-17', clicks: 140, impressions: 5900, ctr: 0.023, position: 5.9 },
        ]
      },
      fetchPageMetrics: async (_tok, _site, start, end) => {
        pageWindows.push({ start, end })
        if (end === '2026-10-17') {
          return [{ url: 'https://ihomestore.vn/anchored/', clicks: 4, impressions: 800, ctr: 0.005, position: 2.2 }]
        }
        return []
      },
      fetchTopQueries: async () => [],
      createWpAdapter: async () => ({
        resolveAndFetchByUrl: async () => null,
        resolvePostStatusById: async () => null,
        updateSeoMeta: async () => {},
        updatePostContent: async () => {},
        analyzePostSeo: async () => ({ ok: true }),
        purgePostCache: async () => {},
      }),
    })

    expect(pageWindows[0]).toEqual({ start: '2026-09-20', end: '2026-10-17' })
    expect(pageWindows[1]).toEqual({ start: '2026-08-23', end: '2026-09-19' })

    const execRow = sqlite.prepare('SELECT output_summary FROM automation_executions WHERE id = 10').get() as { output_summary: string }
    const summary = JSON.parse(execRow.output_summary) as {
      progress: {
        currentStep: string
        gscPeriod: { currentStart: string; currentEnd: string; anchoredToLatestData: boolean }
        steps: Array<{ key: string; status: string; summary: string | null }>
      }
    }
    expect(summary.progress.currentStep).toBe('FINALIZE')
    expect(summary.progress.gscPeriod.currentEnd).toBe('2026-10-17')
    expect(summary.progress.gscPeriod.anchoredToLatestData).toBe(true)
    expect(summary.progress.steps.find((s) => s.key === 'SYNC_GSC')?.status).toBe('COMPLETED')
    expect(summary.progress.steps.find((s) => s.key === 'FINALIZE')?.status).toBe('COMPLETED')
  })

  it('fails fast during preflight-wordpress when WordPress is not connected instead of retrying every URL', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_AND_OPTIMIZE',
      dryRun: true,
      autoApplyMeta: false,
      maxUrlsPerRun: 15,
    })

    const { step, stepNames } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await expect(
      executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
        now: () => new Date('2026-12-05T10:00:00Z'),
        getGoogleToken: async () => 'tok',
        fetchDailyMetrics: async () => [
          { date: '2026-12-01', clicks: 100, impressions: 2000, ctr: 0.05, position: 5.5 },
        ],
        fetchPageMetrics: async (_tok, _site, start) => {
          if (start >= '2026-11-01') {
            return [
              { url: 'https://ihomestore.vn/a/', clicks: 2, impressions: 600, ctr: 0.003, position: 2.5 },
              { url: 'https://ihomestore.vn/b/', clicks: 3, impressions: 700, ctr: 0.004, position: 3.0 },
            ]
          }
          return []
        },
        createWpAdapter: async () => {
          throw new Error('WordPress integration is not connected')
        },
      }),
    ).rejects.toThrow('Chưa kết nối WordPress')

    expect(stepNames).toContain('preflight-wordpress')
    expect(stepNames.some((s) => s.startsWith('fetch-wp-'))).toBe(false)

    const run = sqlite.prepare('SELECT status FROM seo_optimization_runs LIMIT 1').get() as { status: string }
    expect(run.status).toBe('FAILED')
    const tasks = sqlite.prepare('SELECT status, current_step FROM seo_url_tasks').all() as Array<{ status: string; current_step: string }>
    expect(tasks).toHaveLength(2)
    expect(tasks.every((t) => t.status === 'SKIPPED' && t.current_step === 'SKIPPED_NO_WP')).toBe(true)
  })
})
