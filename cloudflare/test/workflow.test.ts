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
import type { CloudflareEnv } from '../src/lib/types'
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

describe('executeSeoOptimizationRun (Multi-site isolation)', () => {
  it('isolates run lock, cooldown, excluded prefixes, WP adapter, AI/guardrails, 28d impacts, drafts, DB rows, and Zalo summary for Site 2', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date('2026-12-05T10:00:00Z')
    const nowStr = now.toISOString()
    const recentStr = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString()
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()

    // Seed Site 1, Site 2, and an Archived Site 3 (whose old gsc_site_url is reused by Site 2)
    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-a', 'Site A', 'sc-domain:site-a.vn', 'https://site-a.vn', ?, 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-b', 'Bếp Xanh', 'sc-domain:site-b.vn', 'https://site-b.vn', ?, 0, 'ACTIVE', 1, ?, ?),
        (3, 'site-b-old', 'Old Site B', 'sc-domain:site-b.vn', 'https://site-b.vn', '{}', 0, 'ARCHIVED', 1, ?, ?)
    `).run(
      JSON.stringify({
        brandName: 'Site A',
        domain: 'site-a.vn',
        businessDescription: 'Thiết bị gia dụng Site A',
        allowedHotlines: ['0901111111'],
        enabledPostTypes: ['post', 'product'],
        excludedUrlPrefixes: [],
      }),
      nowStr,
      nowStr,
      JSON.stringify({
        brandName: 'Bếp Xanh',
        domain: 'site-b.vn',
        businessDescription: 'Thiết bị nhà bếp cao cấp Bếp Xanh',
        allowedHotlines: ['0902222222'],
        enabledPostTypes: ['post', 'product'],
        excludedUrlPrefixes: ['/promo/'],
      }),
      nowStr,
      nowStr,
      nowStr,
      nowStr,
    )

    // Pre-existing archived-site GSC metrics/snapshots for sc-domain:site-b.vn (must reassign site_id -> 2 on conflict)
    sqlite.prepare(`
      INSERT INTO gsc_daily_site_metrics (site_id, site_url, metric_date, clicks, impressions, ctr, position, created_at, updated_at)
      VALUES (3, 'sc-domain:site-b.vn', '2026-12-01', 10, 100, 0.1, 8, ?, ?)
    `).run(thirtyDaysAgo, thirtyDaysAgo)
    sqlite.prepare(`
      INSERT INTO gsc_url_snapshots
        (run_id, site_id, site_url, url, period_end_date, clicks, impressions, ctr, position,
         prev_clicks, prev_impressions, prev_ctr, prev_position, issue_type, opportunity_score, created_at)
      VALUES (NULL, 3, 'sc-domain:site-b.vn', 'https://site-b.vn/bep-tu-doi/', '2026-12-02', 1, 100, 0.01, 5, 1, 100, 0.01, 5, NULL, 0, ?)
    `).run(thirtyDaysAgo)

    // Seed Site 1 active run, cooldown history, active task, pending 28d impact, and draft article
    sqlite.prepare(`
      INSERT INTO automation_jobs
        (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES
        (1, 1, 'SEO Site 1', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"siteUrl":"sc-domain:site-a.vn"}', 1, ?, ?, ?),
        (2, 2, 'SEO Site 2', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', ?, 1, ?, ?, ?)
    `).run(
      nowStr,
      nowStr,
      nowStr,
      JSON.stringify({
        mode: 'SYNC_AND_OPTIMIZE',
        dryRun: false,
        autoApplyMeta: true,
        minConfidenceScore: 80,
        notifyZaloGroupIds: ['grp-site-b'],
      }),
      nowStr,
      nowStr,
      nowStr,
    )

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (11, 'exec-s1', 1, 'RUNNING', 'MANUAL', '{}', ?, ?),
        (20, 'exec-s2', 2, 'PENDING', 'MANUAL', '{}', ?, ?)
    `).run(nowStr, nowStr, nowStr, nowStr)

    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
      VALUES (20, 'RUNNING', ?, 'exec-s2', ?, ?)
    `).run(nowStr, nowStr, nowStr)

    // Site 1 has an active RUNNING run (must NOT block Site 2)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES (90, 11, 1, 'sc-domain:site-a.vn', 'SYNC_AND_OPTIMIZE', 0, 'RUNNING', ?)
    `).run(new Date(now.getTime() - 5 * 60_000).toISOString())

    // Site 1 has a recent history & PENDING_APPROVAL task with matching URL string (must NOT block Site 2)
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, wp_post_id, post_type, issue_type, status, created_at, updated_at)
      VALUES
        (91, 90, 1, 'https://site-b.vn/bep-tu-doi/', 101, 'post', 'LOW_CTR', 'APPLIED', ?, ?),
        (92, 90, 1, 'https://site-b.vn/bad-hotline/', 102, 'post', 'LOW_CTR', 'PENDING_APPROVAL', ?, ?)
    `).run(recentStr, recentStr, recentStr, recentStr)

    sqlite.prepare(`
      INSERT INTO seo_optimization_history
        (id, task_id, site_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at,
         baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
      VALUES
        (101, 91, 1, 101, 'post', 'https://site-a.vn/old-a/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 10, 500, 0.02, 5.0),
        (102, 91, 2, 201, 'post', 'https://site-b.vn/old-b/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 10, 500, 0.02, 6.0),
        (103, 91, 1, 103, 'post', 'https://site-b.vn/bep-tu-doi/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 5, 300, 0.016, 4.0)
    `).run(thirtyDaysAgo, thirtyDaysAgo, recentStr)

    // Draft tracked articles on both sites
    sqlite.prepare(`
      INSERT INTO seo_tracked_articles (site_id, execution_id, wp_post_id, url, title, wp_status, published_at)
      VALUES
        (1, 11, 500, 'https://site-a.vn/?p=500', 'Draft Site 1', 'draft', ?),
        (2, 20, 600, 'https://site-b.vn/?p=600', 'Draft Site 2', 'draft', ?)
    `).run(nowStr, nowStr)

    const wpAdapterCalls: Array<number | undefined> = []
    const resolvedDraftIds: number[] = []
    const updateSeoMeta = vi.fn(async () => {})
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async (url: string) => ({
        wpPostId: url.includes('bep-tu-doi') ? 701 : 702,
        postType: 'post',
        slug: url.includes('bep-tu-doi') ? 'bep-tu-doi' : 'bad-hotline',
        link: url,
        status: 'publish',
        title: url.includes('bep-tu-doi') ? 'Đánh giá bếp từ đôi tiết kiệm điện' : 'Kinh nghiệm chọn hút mùi',
        content: '<p>Nội dung bài viết</p>',
        excerpt: '',
        rankMath: {
          focusKeyword: url.includes('bep-tu-doi') ? 'bếp từ đôi' : 'máy hút mùi',
          seoTitle: 'Title cũ',
          description: 'Meta cũ',
        },
        hasFlatsomeShortcodes: false,
        hasExistingFaq: false,
      })),
      resolvePostStatusById: vi.fn(async (wpPostId: number) => {
        resolvedDraftIds.push(wpPostId)
        return { status: 'publish', link: 'https://site-b.vn/bai-moi-bep-xanh/', title: 'Bài mới Bếp Xanh' }
      }),
      updateSeoMeta,
      updatePostContent: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
      purgePostCache: vi.fn(async () => {}),
    }

    const aiProfilesSeen: Array<string | undefined> = []
    const sendZalo = vi.fn(async () => ({ sent: 1, failed: 0 }))
    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 20 }, step as never, {
      now: () => now,
      getGoogleToken: async () => 'tok',
      createWpAdapter: vi.fn(async (_env, siteId) => {
        wpAdapterCalls.push(siteId)
        return wpAdapter
      }),
      fetchDailyMetrics: vi.fn(async (_tok, siteUrl) => {
        expect(siteUrl).toBe('sc-domain:site-b.vn')
        return [{ date: '2026-12-01', clicks: 80, impressions: 1600, ctr: 0.05, position: 4.5 }]
      }),
      fetchPageMetrics: vi.fn(async (_tok, siteUrl, start, _end, pageFilterUrl) => {
        expect(siteUrl).toBe('sc-domain:site-b.vn')
        if (pageFilterUrl === 'https://site-b.vn/old-b/') {
          return [{ url: 'https://site-b.vn/old-b/', clicks: 20, impressions: 600, ctr: 0.033, position: 4.0 }]
        }
        if (start >= '2026-11-01') {
          return [
            { url: 'https://site-b.vn/bep-tu-doi/', clicks: 5, impressions: 900, ctr: 0.005, position: 2.5 },
            { url: 'https://site-b.vn/bad-hotline/', clicks: 4, impressions: 700, ctr: 0.006, position: 3.0 },
            { url: 'https://site-b.vn/promo/tet-2026/', clicks: 2, impressions: 800, ctr: 0.0025, position: 2.0 },
          ]
        }
        return []
      }),
      fetchTopQueries: async () => [],
      analyzeAi: async (_env, input) => {
        aiProfilesSeen.push(input.brandProfile?.brandName)
        if (input.snapshot.slug === 'bep-tu-doi') {
          return {
            proposal: {
              reason: 'Tối ưu CTR theo thương hiệu Bếp Xanh',
              action_scope: 'META_ONLY',
              new_rank_math_title: 'Bếp từ đôi chính hãng tiết kiệm điện tại Bếp Xanh',
              new_rank_math_description:
                'Mua bếp từ đôi chính hãng tại Bếp Xanh, miễn phí lắp đặt tận nơi, liên hệ hotline 0902222222 để nhận tư vấn chọn mẫu phù hợp ngay.',
              suggested_faq_html: null,
              content_recommendations: [],
              confidence_score: 92,
            },
            tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          }
        }
        return {
          proposal: {
            reason: 'AI nhầm hotline Site A',
            action_scope: 'META_ONLY',
            new_rank_math_title: 'Máy hút mùi chính hãng giá tốt tại Bếp Xanh',
            new_rank_math_description:
              'Chọn mua máy hút mùi chính hãng êm ái tại Bếp Xanh, giao lắp nhanh chóng, gọi ngay hotline 0901111111 để được hỗ trợ đặt hàng sớm.',
            suggested_faq_html: null,
            content_recommendations: [],
            confidence_score: 95,
          },
          tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        }
      },
      sendZaloSummary: sendZalo,
    })

    // 1. WP adapter resolved strictly for siteId = 2
    expect(wpAdapterCalls.length).toBeGreaterThan(0)
    expect(wpAdapterCalls.every((id) => id === 2)).toBe(true)

    // 2. AI received Site 2 brandProfile
    expect(aiProfilesSeen).toEqual(['Bếp Xanh', 'Bếp Xanh'])

    // 3. Excluded prefix blocked /promo/tet-2026/, while Site 1 cooldown did not block /bep-tu-doi/
    const site2Tasks = sqlite.prepare(`
      SELECT t.site_id, t.url, t.status, t.current_step, t.guardrail_issues
      FROM seo_url_tasks t
      JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE r.execution_id = 20
      ORDER BY t.id ASC
    `).all() as Array<{ site_id: number | null; url: string; status: string; current_step: string; guardrail_issues: string }>

    expect(site2Tasks).toHaveLength(2)
    expect(site2Tasks.every((t) => t.site_id === 2)).toBe(true)
    const okTask = site2Tasks.find((t) => t.url === 'https://site-b.vn/bep-tu-doi/')
    const blockedTask = site2Tasks.find((t) => t.url === 'https://site-b.vn/bad-hotline/')
    expect(okTask?.status).toBe('APPLIED')
    expect(blockedTask?.status).toBe('NEEDS_REVIEW')
    expect(blockedTask?.current_step).toBe('GUARDRAIL_BLOCKED')
    expect(blockedTask?.guardrail_issues).toContain('0901111111')
    expect(updateSeoMeta).toHaveBeenCalledTimes(1)

    // 4. Run record scoped to site_id = 2; Site 1 active run untouched
    const site2Run = sqlite.prepare(`SELECT site_id, site_url, status, applied_urls FROM seo_optimization_runs WHERE execution_id = 20`).get() as Record<string, unknown>
    expect(site2Run.site_id).toBe(2)
    expect(site2Run.site_url).toBe('sc-domain:site-b.vn')
    expect(site2Run.status).toBe('COMPLETED')
    expect(site2Run.applied_urls).toBe(1)

    const site1Run = sqlite.prepare(`SELECT status FROM seo_optimization_runs WHERE id = 90`).get() as { status: string }
    expect(site1Run.status).toBe('RUNNING')

    // 5. GSC daily metrics & url snapshots stamped & reassigned to site_id = 2
    const dailyRow = sqlite.prepare(`SELECT site_id, clicks FROM gsc_daily_site_metrics WHERE site_url = 'sc-domain:site-b.vn' AND metric_date = '2026-12-01'`).get() as { site_id: number | null; clicks: number }
    expect(dailyRow.site_id).toBe(2)
    expect(dailyRow.clicks).toBe(80)

    const snapshotRows = sqlite.prepare(`SELECT site_id, url FROM gsc_url_snapshots WHERE site_url = 'sc-domain:site-b.vn' ORDER BY url ASC`).all() as Array<{ site_id: number | null; url: string }>
    expect(snapshotRows.length).toBeGreaterThanOrEqual(2)
    expect(snapshotRows.every((r) => r.site_id === 2)).toBe(true)

    // 6. Newly applied history record has site_id = 2
    const newHist = sqlite.prepare(`SELECT site_id, url FROM seo_optimization_history WHERE wp_post_id = 701`).get() as { site_id: number | null; url: string }
    expect(newHist.site_id).toBe(2)
    expect(newHist.url).toBe('https://site-b.vn/bep-tu-doi/')

    // 7. 28d impact only evaluated Site 2 (id=102), leaving Site 1 (id=101) untouched
    const hist101 = sqlite.prepare(`SELECT impact_evaluated_at FROM seo_optimization_history WHERE id = 101`).get() as { impact_evaluated_at: string | null }
    const hist102 = sqlite.prepare(`SELECT impact_status, impact_evaluated_at FROM seo_optimization_history WHERE id = 102`).get() as { impact_status: string | null; impact_evaluated_at: string | null }
    expect(hist101.impact_evaluated_at).toBeNull()
    expect(hist102.impact_evaluated_at).toBeTruthy()
    expect(hist102.impact_status).toBe('IMPROVED')

    // 8. Draft sync only touched Site 2 draft (#600)
    expect(resolvedDraftIds).toEqual([600])
    const draft1 = sqlite.prepare(`SELECT wp_status FROM seo_tracked_articles WHERE site_id = 1 AND wp_post_id = 500`).get() as { wp_status: string }
    const draft2 = sqlite.prepare(`SELECT wp_status, url FROM seo_tracked_articles WHERE site_id = 2 AND wp_post_id = 600`).get() as { wp_status: string; url: string }
    expect(draft1.wp_status).toBe('draft')
    expect(draft2.wp_status).toBe('publish')
    expect(draft2.url).toBe('https://site-b.vn/bai-moi-bep-xanh/')

    // 9. Zalo summary received siteName
    expect(sendZalo).toHaveBeenCalledTimes(1)
    expect(sendZalo).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        siteName: 'Bếp Xanh',
      }),
    )
  })

  it('fails fast in preflight-wordpress when Site 2 lacks WP credentials even if legacy global WORDPRESS integration is connected', async () => {
    const { db, sqlite } = createTestD1()
    const nowStr = '2026-12-05T10:00:00Z'

    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('WORDPRESS', 'Legacy WP', 'CONNECTED', '{}', 'iv.tag.cipher', 1)
    `).run()

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, wp_status, brand_profile_json, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-a', 'Site A', 'sc-domain:site-a.vn', 'https://site-a.vn', 'CONNECTED', '{}', 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-b', 'Bếp Xanh', 'sc-domain:site-b.vn', 'https://site-b.vn', 'DISCONNECTED', '{}', 0, 'ACTIVE', 1, ?, ?)
    `).run(nowStr, nowStr, nowStr, nowStr)

    sqlite.prepare(`
      INSERT INTO automation_jobs
        (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (2, 2, 'SEO Site 2', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"mode":"SYNC_AND_OPTIMIZE","dryRun":true}', 1, ?, ?, ?)
    `).run(nowStr, nowStr, nowStr)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (21, 'exec-s2-nowp', 2, 'PENDING', 'MANUAL', '{}', ?, ?)
    `).run(nowStr, nowStr)
    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
      VALUES (21, 'RUNNING', ?, 'exec-s2-nowp', ?, ?)
    `).run(nowStr, nowStr, nowStr)

    const { step, stepNames } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await expect(
      executeSeoOptimizationRun(env, { executionId: 21 }, step as never, {
        now: () => new Date(nowStr),
        getGoogleToken: async () => 'tok',
        fetchDailyMetrics: async () => [{ date: '2026-12-01', clicks: 50, impressions: 1000, ctr: 0.05, position: 4 }],
        fetchPageMetrics: async (_t, _s, start) =>
          start >= '2026-11-01'
            ? [{ url: 'https://site-b.vn/bep-tu/', clicks: 3, impressions: 600, ctr: 0.005, position: 3 }]
            : [],
      }),
    ).rejects.toThrow('Chưa kết nối WordPress')

    expect(stepNames).toContain('preflight-wordpress')
    expect(stepNames.some((s) => s.startsWith('fetch-wp-'))).toBe(false)
  })

  it('scopes retryTaskId execution to the target siteId and brandProfile', async () => {
    const { db, sqlite } = createTestD1()
    const nowStr = '2026-12-05T10:00:00Z'

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-a', 'Site A', 'sc-domain:site-a.vn', 'https://site-a.vn', ?, 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-b', 'Bếp Xanh', 'sc-domain:site-b.vn', 'https://site-b.vn', ?, 0, 'ACTIVE', 1, ?, ?)
    `).run(
      JSON.stringify({ brandName: 'Site A', allowedHotlines: ['0901111111'] }),
      nowStr,
      nowStr,
      JSON.stringify({ brandName: 'Bếp Xanh', allowedHotlines: ['0902222222'] }),
      nowStr,
      nowStr,
    )

    sqlite.prepare(`
      INSERT INTO automation_jobs
        (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (2, 2, 'SEO Site 2', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"mode":"SYNC_AND_OPTIMIZE","dryRun":false,"autoApplyMeta":true}', 1, ?, ?, ?)
    `).run(nowStr, nowStr, nowStr)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (22, 'exec-s2-retry', 2, 'RUNNING', 'MANUAL', '{}', ?, ?)
    `).run(nowStr, nowStr)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, total_urls, processed_urls, failed_urls, started_at)
      VALUES (22, 22, 2, 'sc-domain:site-b.vn', 'SYNC_AND_OPTIMIZE', 0, 'PARTIAL_FAILED', 1, 1, 1, ?)
    `).run(nowStr)
    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, issue_type, current_step, status, created_at, updated_at)
      VALUES (220, 22, 2, 'https://site-b.vn/may-hut-mui/', 'LOW_CTR', 'QUEUED', 'QUEUED', ?, ?)
    `).run(nowStr, nowStr)

    const wpCalls: Array<number | undefined> = []
    let seenBrand = ''
    const { step } = createFakeStep()
    const env = { DB: db } as unknown as CloudflareEnv

    await executeSeoOptimizationRun(env, { executionId: 22, runId: 22, retryTaskId: 220 }, step as never, {
      getGoogleToken: async () => 'tok',
      fetchTopQueries: async () => [],
      createWpAdapter: async (_env, siteId) => {
        wpCalls.push(siteId)
        return {
          resolveAndFetchByUrl: async (url) => ({
            wpPostId: 888,
            postType: 'post',
            slug: 'may-hut-mui',
            link: url,
            status: 'publish',
            title: 'Máy hút mùi âm tủ Bếp Xanh',
            content: '<p>Nội dung</p>',
            excerpt: '',
            rankMath: { focusKeyword: 'máy hút mùi', seoTitle: 'Old', description: 'Old' },
            hasFlatsomeShortcodes: false,
            hasExistingFaq: false,
          }),
          resolvePostStatusById: async () => null,
          updateSeoMeta: async () => {},
          updatePostContent: async () => {},
          analyzePostSeo: async () => ({ ok: true }),
          purgePostCache: async () => {},
        }
      },
      analyzeAi: async (_env, input) => {
        seenBrand = input.brandProfile?.brandName || ''
        return {
          proposal: {
            reason: 'Retry site 2',
            action_scope: 'META_ONLY',
            new_rank_math_title: 'Máy hút mùi chính hãng giá tốt nhất tại Bếp Xanh',
            new_rank_math_description:
              'Mua máy hút mùi chính hãng êm ái tại Bếp Xanh, giao lắp nhanh toàn quốc, liên hệ hotline 0902222222 để được tư vấn chọn mẫu ngay.',
            suggested_faq_html: null,
            content_recommendations: [],
            confidence_score: 91,
          },
          tokenUsage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
        }
      },
    })

    expect(wpCalls).toEqual([2, 2, 2])
    expect(seenBrand).toBe('Bếp Xanh')
    const task = sqlite.prepare('SELECT status FROM seo_url_tasks WHERE id = 220').get() as { status: string }
    expect(task.status).toBe('APPLIED')
    const hist = sqlite.prepare('SELECT site_id FROM seo_optimization_history WHERE task_id = 220').get() as { site_id: number | null }
    expect(hist.site_id).toBe(2)
  })

  it('aggregates duplicate normalized URLs before upserting gsc_url_snapshots in SYNC_ONLY runs', async () => {
    const { db, sqlite } = createTestD1()
    seedJobAndExecution(sqlite, {
      siteUrl: 'sc-domain:ihomestore.vn',
      mode: 'SYNC_ONLY',
      dryRun: true,
    })

    const env = { DB: db } as unknown as CloudflareEnv
    const { step } = createFakeStep()

    await executeSeoOptimizationRun(env, { executionId: 10 }, step as never, {
      now: () => new Date('2026-12-25T00:00:00Z'),
      getGoogleToken: async () => 'tok',
      fetchDailyMetrics: async () => [
        { date: '2026-12-22', clicks: 155, impressions: 7681, ctr: 155 / 7681, position: 7.87 },
      ],
      fetchPageMetrics: async (_tok, _siteUrl, startDate) => {
        if (startDate === '2026-11-25') {
          return [
            { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/', clicks: 8, impressions: 495, ctr: 8 / 495, position: 6.0 },
            { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/#buoc-1', clicks: 0, impressions: 2, ctr: 0, position: 4.5 },
          ]
        }
        return [
          { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/', clicks: 20, impressions: 300, ctr: 20 / 300, position: 5.5 },
          { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/?utm_source=fb', clicks: 4, impressions: 20, ctr: 0.2, position: 3.0 },
        ]
      },
      sendZaloSummary: async () => ({ sent: 0, failed: 0 }),
    })

    const snap = sqlite.prepare(`
      SELECT url, clicks, impressions, ctr, position, prev_clicks, prev_impressions
      FROM gsc_url_snapshots
      WHERE site_url = 'sc-domain:ihomestore.vn' AND period_end_date = '2026-12-22'
    `).all() as Array<Record<string, unknown>>

    expect(snap).toHaveLength(1)
    expect(snap[0]?.url).toBe('https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/')
    expect(snap[0]?.clicks).toBe(8)
    expect(snap[0]?.impressions).toBe(497)
    expect(snap[0]?.prev_clicks).toBe(24)
    expect(snap[0]?.prev_impressions).toBe(320)
    expect(Number(snap[0]?.ctr)).toBeCloseTo(8 / 497, 6)
    expect(Number(snap[0]?.position)).toBeCloseTo((6.0 * 495 + 4.5 * 2) / 497, 6)
  })
})
