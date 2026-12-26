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

  it('isolates tracked articles per siteId for identical wp_post_id and filters draft sync by siteId', async () => {
    const { db, sqlite } = createTestD1()
    const now = '2026-12-05T00:00:00.000Z'

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-1', 'Site 1', 'sc-domain:site1.vn', 'https://site1.vn', 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-2', 'Site 2', 'sc-domain:site2.vn', 'https://site2.vn', 0, 'ACTIVE', 1, ?, ?)
    `).run(now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES
        (1, 1, 'Articles 1', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?),
        (2, 2, 'Articles 2', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?)
    `).run(now, now, now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (1, 'a-s1', 1, 'SUCCESS', 'MANUAL', '{}', ?, ?),
        (2, 'a-s2', 2, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(now, now, now, now)

    await recordTrackedArticle(db, {
      siteId: 1,
      executionId: 1,
      wpPostId: 50,
      url: 'https://site1.vn/?p=50',
      title: 'Site 1 Draft 50',
      focusKeyword: 'kw-site-1',
      wpStatus: 'draft',
    })
    await recordTrackedArticle(db, {
      siteId: 2,
      executionId: 2,
      wpPostId: 50,
      url: 'https://site2.vn/?p=50',
      title: 'Site 2 Draft 50',
      focusKeyword: 'kw-site-2',
      wpStatus: 'draft',
    })
    // Updating site 1 post 50 must not overwrite site 2 post 50
    await recordTrackedArticle(db, {
      siteId: 1,
      executionId: 1,
      wpPostId: 50,
      url: 'https://site1.vn/?p=50',
      title: 'Site 1 Draft 50 Updated',
      focusKeyword: 'kw-site-1',
      wpStatus: 'draft',
    })
    // Omitting siteId falls back to default site (site 1)
    await recordTrackedArticle(db, {
      executionId: 1,
      wpPostId: 51,
      url: 'https://site1.vn/?p=51',
      title: 'Site 1 Draft 51',
      focusKeyword: 'kw-site-1-b',
      wpStatus: 'draft',
    })

    const post50Rows = sqlite.prepare(
      'SELECT site_id, url, title, focus_keyword FROM seo_tracked_articles WHERE wp_post_id = 50 ORDER BY site_id ASC',
    ).all() as Array<Record<string, unknown>>
    expect(post50Rows).toHaveLength(2)
    expect(post50Rows[0]).toMatchObject({
      site_id: 1,
      url: 'https://site1.vn/?p=50',
      title: 'Site 1 Draft 50 Updated',
      focus_keyword: 'kw-site-1',
    })
    expect(post50Rows[1]).toMatchObject({
      site_id: 2,
      url: 'https://site2.vn/?p=50',
      title: 'Site 2 Draft 50',
      focus_keyword: 'kw-site-2',
    })

    const post51Row = sqlite.prepare('SELECT site_id FROM seo_tracked_articles WHERE wp_post_id = 51').get() as { site_id: number | null }
    expect(post51Row.site_id).toBe(1)

    const resolvePostStatusById = vi.fn(async (id: number) =>
      id === 50
        ? { status: 'publish' as const, link: 'https://site2.vn/bai-50/', title: 'Site 2 Published 50' }
        : null,
    )
    const adapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById,
      updateSeoMeta: vi.fn(async () => {}),
      updatePostContent: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({})),
      purgePostCache: vi.fn(async () => {}),
    }

    const syncSite2 = await syncDraftTrackedArticles(db, adapter, 10, 2)
    expect(syncSite2).toEqual({ checked: 1, promoted: 1 })
    expect(resolvePostStatusById).toHaveBeenCalledTimes(1)
    expect(resolvePostStatusById).toHaveBeenCalledWith(50)

    const site2Row = sqlite.prepare(
      'SELECT url, title, wp_status FROM seo_tracked_articles WHERE site_id = 2 AND wp_post_id = 50',
    ).get() as Record<string, unknown>
    expect(site2Row).toEqual({
      url: 'https://site2.vn/bai-50/',
      title: 'Site 2 Published 50',
      wp_status: 'publish',
    })

    const site1Row = sqlite.prepare(
      'SELECT url, title, wp_status FROM seo_tracked_articles WHERE site_id = 1 AND wp_post_id = 50',
    ).get() as Record<string, unknown>
    expect(site1Row).toEqual({
      url: 'https://site1.vn/?p=50',
      title: 'Site 1 Draft 50 Updated',
      wp_status: 'draft',
    })
  })

  it('preserves future status and keeps seo_article_drafts synced when scheduled posts stay future or publish', async () => {
    const { db, sqlite } = createTestD1()
    const now = '2026-12-23T13:34:00.000Z'

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, is_default, status, created_by, created_at, updated_at)
      VALUES (1, 'ihomestore', 'iHome Store', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', 1, 'ACTIVE', 1, ?, ?)
    `).run(now, now)

    sqlite.prepare(`
      INSERT INTO seo_article_drafts
        (site_id, keyword, slug, status, wp_post_id, wp_url, wp_status, created_at, updated_at, published_at)
      VALUES
        (1, 'kw future', 'kw-future', 'PUBLISHED', 701, 'https://ihomestore.vn/?p=701', 'future', ?, ?, ?),
        (1, 'kw live', 'kw-live', 'PUBLISHED', 702, 'https://ihomestore.vn/?p=702', 'future', ?, ?, ?)
    `).run(now, now, now, now, now, now)

    await recordTrackedArticle(db, {
      siteId: 1,
      executionId: null,
      wpPostId: 701,
      url: 'https://ihomestore.vn/?p=701',
      title: 'Bài hẹn lịch 1',
      focusKeyword: 'kw future',
      wpStatus: 'future',
    })
    await recordTrackedArticle(db, {
      siteId: 1,
      executionId: null,
      wpPostId: 702,
      url: 'https://ihomestore.vn/?p=702',
      title: 'Bài hẹn lịch 2',
      focusKeyword: 'kw live',
      wpStatus: 'future',
    })

    const adapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async (id: number) =>
        id === 701
          ? { status: 'future', link: 'https://ihomestore.vn/?p=701', title: 'Bài hẹn lịch 1' }
          : { status: 'publish', link: 'https://ihomestore.vn/bai-hen-lich-2', title: 'Bài hẹn lịch 2' },
      ),
      updateSeoMeta: vi.fn(async () => {}),
      updatePostContent: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({})),
      purgePostCache: vi.fn(async () => {}),
    }

    const res = await syncDraftTrackedArticles(db, adapter, 10, 1)
    expect(res).toEqual({ checked: 2, promoted: 1 })

    const tracked701 = sqlite.prepare('SELECT wp_status, url FROM seo_tracked_articles WHERE wp_post_id = 701').get() as { wp_status: string; url: string }
    const tracked702 = sqlite.prepare('SELECT wp_status, url FROM seo_tracked_articles WHERE wp_post_id = 702').get() as { wp_status: string; url: string }
    expect(tracked701).toEqual({ wp_status: 'future', url: 'https://ihomestore.vn/?p=701' })
    expect(tracked702).toEqual({ wp_status: 'publish', url: 'https://ihomestore.vn/bai-hen-lich-2/' })

    const draft701 = sqlite.prepare('SELECT wp_status, wp_url FROM seo_article_drafts WHERE wp_post_id = 701').get() as { wp_status: string; wp_url: string }
    const draft702 = sqlite.prepare('SELECT wp_status, wp_url FROM seo_article_drafts WHERE wp_post_id = 702').get() as { wp_status: string; wp_url: string }
    expect(draft701).toEqual({ wp_status: 'future', wp_url: 'https://ihomestore.vn/?p=701' })
    expect(draft702).toEqual({ wp_status: 'publish', wp_url: 'https://ihomestore.vn/bai-hen-lich-2/' })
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

  it('evaluates only pending 28d impacts belonging to the requested siteId', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date('2026-12-05T00:00:00Z')
    const oldAppliedAt = new Date('2026-11-01T00:00:00Z').toISOString()

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-1', 'Site 1', 'sc-domain:site1.vn', 'https://site1.vn', 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-2', 'Site 2', 'sc-domain:site2.vn', 'https://site2.vn', 0, 'ACTIVE', 1, ?, ?)
    `).run(oldAppliedAt, oldAppliedAt, oldAppliedAt, oldAppliedAt)

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES
        (1, 1, 'SEO 1', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?),
        (2, 2, 'SEO 2', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?)
    `).run(oldAppliedAt, oldAppliedAt, oldAppliedAt, oldAppliedAt, oldAppliedAt, oldAppliedAt)

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (1, 'e-s1', 1, 'SUCCESS', 'MANUAL', '{}', ?, ?),
        (2, 'e-s2', 2, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(oldAppliedAt, oldAppliedAt, oldAppliedAt, oldAppliedAt)

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES
        (1, 1, 1, 'sc-domain:site1.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?),
        (2, 2, 2, 'sc-domain:site2.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?)
    `).run(oldAppliedAt, oldAppliedAt)

    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, site_id, url, issue_type, status, created_at, updated_at)
      VALUES
        (1, 1, 1, 'https://site1.vn/post-a/', 'LOW_CTR', 'APPLIED', ?, ?),
        (2, 2, 2, 'https://site2.vn/post-b/', 'LOW_CTR', 'APPLIED', ?, ?)
    `).run(oldAppliedAt, oldAppliedAt, oldAppliedAt, oldAppliedAt)

    sqlite.prepare(`
      INSERT INTO seo_optimization_history (id, task_id, site_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at, is_rolled_back, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
      VALUES
        (1, 1, 1, 10, 'post', 'https://site1.vn/post-a/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 0, 100, 2000, 0.05, 5.0),
        (2, 2, 2, 10, 'post', 'https://site2.vn/post-b/', 'META_ONLY', '{}', '{}', 'AUTO', ?, 0, 100, 2000, 0.05, 5.0)
    `).run(oldAppliedAt, oldAppliedAt)

    const fetchPagesFn = vi.fn(async (_tok: string, _siteUrl: string, _start: string, _end: string, pageUrl?: string) => {
      if (pageUrl === 'https://site2.vn/post-b/') {
        return [{ url: 'https://site2.vn/post-b/', clicks: 140, impressions: 2300, ctr: 0.06, position: 4.2 }]
      }
      return []
    })

    const summary = await evaluatePending28DayImpacts(db, 'tok', 'sc-domain:site2.vn', now, fetchPagesFn, 2)
    expect(summary).toEqual({ evaluated: 1, improved: 1, declined: 0, noChange: 0 })
    expect(fetchPagesFn).toHaveBeenCalledTimes(1)
    expect(fetchPagesFn.mock.calls[0][1]).toBe('sc-domain:site2.vn')
    expect(fetchPagesFn.mock.calls[0][4]).toBe('https://site2.vn/post-b/')

    const site1History = sqlite.prepare(
      'SELECT impact_status, impact_evaluated_at FROM seo_optimization_history WHERE id = 1',
    ).get() as Record<string, unknown>
    expect(site1History.impact_status).toBeNull()
    expect(site1History.impact_evaluated_at).toBeNull()

    const site2History = sqlite.prepare(
      'SELECT impact_status, impact_evaluated_at, post_28d_clicks FROM seo_optimization_history WHERE id = 2',
    ).get() as Record<string, unknown>
    expect(site2History.impact_status).toBe('IMPROVED')
    expect(site2History.impact_evaluated_at).toBeTruthy()
    expect(site2History.post_28d_clicks).toBe(140)
  })
})
