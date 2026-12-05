import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    env: unknown
    constructor(_ctx: unknown, env: unknown) {
      this.env = env
    }
  },
}))

import { evaluatePending28DayImpacts, recordTrackedArticle, syncDraftTrackedArticles } from '../src/seo/workflow'
import type { WordPressSeoAdapter } from '../src/seo/wp-adapter'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('syncDraftTrackedArticles & recordTrackedArticle', () => {
  it('upserts tracked articles by wp_post_id and promotes published drafts sequentially', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (1, 'Articles', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?)
    `).run(now, now, now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (1, 'a-1', 1, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(now, now)

    await recordTrackedArticle(db, {
      executionId: 1,
      wpPostId: 901,
      url: 'https://ihomestore.vn/?p=901',
      title: 'Bài nháp 1',
      focusKeyword: 'robot hút bụi',
      wpStatus: 'draft',
    })
    await recordTrackedArticle(db, {
      executionId: 1,
      wpPostId: 901,
      url: 'https://ihomestore.vn/?p=901',
      title: 'Bài nháp 1 (đã sửa)',
      focusKeyword: 'robot hút bụi',
      wpStatus: 'draft',
    })
    await recordTrackedArticle(db, {
      executionId: 1,
      wpPostId: 902,
      url: 'https://ihomestore.vn/?p=902',
      title: 'Bài nháp 2',
      focusKeyword: 'máy tăm nước',
      wpStatus: 'draft',
    })

    const adapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async (id: number) =>
        id === 901
          ? { status: 'publish', link: 'https://ihomestore.vn/bai-viet-moi/', title: 'Bài viết mới' }
          : { status: 'draft', link: 'https://ihomestore.vn/?p=902', title: 'Bài nháp 2' },
      ),
      updateSeoMeta: vi.fn(async () => {}),
      updatePostContent: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({})),
      purgePostCache: vi.fn(async () => {}),
    }

    const syncRes = await syncDraftTrackedArticles(db, adapter, 10)
    expect(syncRes).toEqual({ checked: 2, promoted: 1 })

    const row901 = sqlite.prepare('SELECT url, wp_status, last_synced_at FROM seo_tracked_articles WHERE wp_post_id = 901').get() as Record<string, unknown>
    expect(row901.url).toBe('https://ihomestore.vn/bai-viet-moi/')
    expect(row901.wp_status).toBe('publish')
    expect(row901.last_synced_at).toBeTruthy()

    const row902 = sqlite.prepare('SELECT url, wp_status FROM seo_tracked_articles WHERE wp_post_id = 902').get() as Record<string, unknown>
    expect(row902.wp_status).toBe('draft')
    expect(row902.url).toBe('https://ihomestore.vn/?p=902')
  })
})

describe('evaluatePending28DayImpacts', () => {
  it('evaluates only non-rolled-back history >= 28 days old and handles zero-baseline or missing GSC rows safely', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date('2026-12-05T00:00:00Z')
    const oldAppliedAt = new Date('2026-11-01T00:00:00Z').toISOString()
    const recentAppliedAt = new Date('2026-11-25T00:00:00Z').toISOString()

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (1, 'SEO', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?)
    `).run(oldAppliedAt, oldAppliedAt, oldAppliedAt)
    sqlite.prepare(`INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at) VALUES (1, 'e1', 1, 'SUCCESS', 'MANUAL', '{}', ?, ?)`).run(oldAppliedAt, oldAppliedAt)
    sqlite.prepare(`INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at) VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?)`).run(oldAppliedAt)
    sqlite.prepare(`INSERT INTO seo_url_tasks (id, run_id, url, issue_type, status, created_at, updated_at) VALUES (1, 1, 'https://ihomestore.vn/u1/', 'LOW_CTR', 'APPLIED', ?, ?)`).run(oldAppliedAt, oldAppliedAt)

    // H1: old, eligible, will improve
    sqlite.prepare(`
      INSERT INTO seo_optimization_history (id, task_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at, is_rolled_back, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
      VALUES (1, 1, 10, 'post', 'https://ihomestore.vn/u1/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 0, 100, 2000, 0.05, 5.0)
    `).run(oldAppliedAt)
    // H2: old, eligible, zero baseline & missing from GSC -> NO_CHANGE (no NaN)
    sqlite.prepare(`
      INSERT INTO seo_optimization_history (id, task_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at, is_rolled_back, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
      VALUES (2, 1, 11, 'post', 'https://ihomestore.vn/u2/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 0, 0, 50, 0, 15.0)
    `).run(oldAppliedAt)
    // H3: recent (< 28 days) -> skipped
    sqlite.prepare(`
      INSERT INTO seo_optimization_history (id, task_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at, is_rolled_back, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
      VALUES (3, 1, 12, 'post', 'https://ihomestore.vn/u3/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 0, 50, 1000, 0.05, 4.0)
    `).run(recentAppliedAt)
    // H4: rolled back -> skipped
    sqlite.prepare(`
      INSERT INTO seo_optimization_history (id, task_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at, is_rolled_back, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
      VALUES (4, 1, 13, 'post', 'https://ihomestore.vn/u4/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 1, 50, 1000, 0.05, 4.0)
    `).run(oldAppliedAt)

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as { dimensionFilterGroups?: Array<{ filters?: Array<{ expression?: string }> }> }
      const expr = body.dimensionFilterGroups?.[0]?.filters?.[0]?.expression || ''
      if (expr === 'https://ihomestore.vn/u1/') {
        return new Response(
          JSON.stringify({ rows: [{ keys: [expr], clicks: 130, impressions: 2200, ctr: 0.059, position: 4.5 }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    })

    const summary = await evaluatePending28DayImpacts(db, 'tok', 'sc-domain:ihomestore.vn', now)
    expect(summary).toEqual({ evaluated: 2, improved: 1, declined: 0, noChange: 1 })

    const h1 = sqlite.prepare('SELECT impact_status, post_28d_clicks FROM seo_optimization_history WHERE id = 1').get() as Record<string, unknown>
    expect(h1.impact_status).toBe('IMPROVED')
    expect(h1.post_28d_clicks).toBe(130)

    const h2 = sqlite.prepare('SELECT impact_status, post_28d_clicks FROM seo_optimization_history WHERE id = 2').get() as Record<string, unknown>
    expect(h2.impact_status).toBe('NO_CHANGE')
    expect(h2.post_28d_clicks).toBe(0)

    const h3 = sqlite.prepare('SELECT impact_status FROM seo_optimization_history WHERE id = 3').get() as Record<string, unknown>
    expect(h3.impact_status).toBeNull()
  })
})
