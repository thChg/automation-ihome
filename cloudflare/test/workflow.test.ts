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
})
