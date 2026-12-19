import { afterEach, describe, expect, it, vi } from 'vitest'
import { encryptCredentials } from '../src/integrations/service'
import { applyTaskToWordPress, rollbackHistoryRecord, sendZaloRunSummary } from '../src/seo/apply'
import type { SeoAiProposal, SeoWpSnapshot } from '../src/seo/types'
import type { WordPressSeoAdapter } from '../src/seo/wp-adapter'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function seedTask(
  sqlite: ReturnType<typeof createTestD1>['sqlite'],
  opts: { postType: 'post' | 'product'; hasExistingFaq?: boolean; proposal?: Partial<SeoAiProposal>; status?: string },
) {
  const now = new Date().toISOString()
  sqlite.prepare(`
    INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
    VALUES (1, 'SEO', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"minConfidenceScore":80}', 1, ?, ?, ?)
  `).run(now, now, now)
  sqlite.prepare(`
    INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
    VALUES (1, 'exec-1', 1, 'RUNNING', 'MANUAL', '{}', ?, ?)
  `).run(now, now)
  sqlite.prepare(`
    INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at)
    VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 0, 'RUNNING', ?)
  `).run(now)

  const snapshot: SeoWpSnapshot = {
    wpPostId: 505,
    postType: opts.postType,
    slug: 'may-tam-nuoc',
    link: 'https://ihomestore.vn/may-tam-nuoc/',
    status: 'publish',
    title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
    content: '<p>Nội dung gốc</p><img src="/img.jpg" alt="Máy tăm nước" />',
    excerpt: 'Excerpt gốc',
    rankMath: {
      focusKeyword: 'máy tăm nước',
      seoTitle: 'Title cũ máy tăm nước',
      description: 'Meta cũ',
    },
    hasFlatsomeShortcodes: false,
    hasExistingFaq: Boolean(opts.hasExistingFaq),
    gscBaseline: {
      clicks: 40,
      impressions: 2500,
      ctr: 0.016,
      position: 3.2,
      prevClicks: 42,
      prevImpressions: 2400,
      prevCtr: 0.0175,
      prevPosition: 3.1,
    },
  }

  const proposal: SeoAiProposal = {
    reason: 'Cải thiện CTR ở top 3',
    action_scope: 'META_ONLY',
    new_rank_math_title: 'Đánh giá máy tăm nước chính hãng tại iHome Store',
    new_rank_math_description:
      'So sánh các dòng máy tăm nước chính hãng được ưa chuộng nhất, hướng dẫn chọn mua theo nhu cầu và bảo hành tận nơi tại iHome Store.',
    suggested_faq_html: '<h2>Câu hỏi thường gặp</h2><h3>Có chống nước không?</h3><p>Đạt chuẩn IPX7.</p>',
    content_recommendations: ['Bổ sung bảng giá'],
    confidence_score: 90,
    ...opts.proposal,
  }

  sqlite.prepare(`
    INSERT INTO seo_url_tasks
      (id, run_id, url, wp_post_id, post_type, issue_type, action_scope, has_existing_faq, current_step, status, confidence_score, before_json, proposal_json, created_at, updated_at)
    VALUES (10, 1, ?, 505, ?, 'LOW_CTR', ?, ?, 'AWAITING_APPROVAL', ?, 90, ?, ?, ?, ?)
  `).run(
    snapshot.link,
    opts.postType,
    proposal.action_scope,
    opts.hasExistingFaq ? 1 : 0,
    opts.status || 'PENDING_APPROVAL',
    JSON.stringify(snapshot),
    JSON.stringify(proposal),
    now,
    now,
  )

  return { snapshot, proposal }
}

describe('applyTaskToWordPress & rollbackHistoryRecord', () => {
  it('applies META_ONLY, purges cache, tolerates analyzePostSeo failure, and records history', async () => {
    const { db, sqlite } = createTestD1()
    seedTask(sqlite, { postType: 'post' })

    const updateSeoMeta = vi.fn(async () => {})
    const updatePostContent = vi.fn(async () => {})
    const purgePostCache = vi.fn(async () => {})
    const analyzePostSeo = vi.fn(async () => {
      throw new Error('rank-math timeout')
    })
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent,
      purgePostCache,
      analyzePostSeo,
    }

    const env = { DB: db } as unknown as CloudflareEnv
    const res = await applyTaskToWordPress(env, wpAdapter, { taskId: 10, appliedBy: 'AUTO' })

    expect(res.historyId).toBeGreaterThan(0)
    expect(res.actionScope).toBe('META_ONLY')
    expect(updateSeoMeta).toHaveBeenCalledTimes(1)
    expect(updatePostContent).not.toHaveBeenCalled()
    expect(purgePostCache).toHaveBeenCalledWith(505)
    expect(analyzePostSeo).toHaveBeenCalledWith(505)

    const task = sqlite.prepare('SELECT status FROM seo_url_tasks WHERE id = 10').get() as { status: string }
    expect(task.status).toBe('APPLIED')
    const hist = sqlite.prepare('SELECT applied_by, baseline_clicks FROM seo_optimization_history WHERE id = ?').get(res.historyId) as { applied_by: string; baseline_clicks: number }
    expect(hist.applied_by).toBe('AUTO')
    expect(hist.baseline_clicks).toBe(40)
  })

  it('strips FAQ and never calls updatePostContent for product even when overrides.applyFaq is true', async () => {
    const { db, sqlite } = createTestD1()
    seedTask(sqlite, { postType: 'product', proposal: { action_scope: 'META_AND_FAQ' } })

    const updateSeoMeta = vi.fn(async () => {})
    const updatePostContent = vi.fn(async () => {})
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent,
      purgePostCache: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
    }

    const env = { DB: db } as unknown as CloudflareEnv
    const res = await applyTaskToWordPress(env, wpAdapter, {
      taskId: 10,
      appliedBy: '1',
      overrides: { applyFaq: true },
    })

    expect(res.actionScope).toBe('META_ONLY')
    expect(updateSeoMeta).toHaveBeenCalledTimes(1)
    expect(updatePostContent).not.toHaveBeenCalled()
  })

  it('rolls back META_AND_FAQ byte-for-byte (meta + original content), skips content for META_ONLY, and rejects double rollback with 409', async () => {
    const { db, sqlite } = createTestD1()
    const { snapshot } = seedTask(sqlite, { postType: 'post', proposal: { action_scope: 'META_AND_FAQ' } })

    const updateSeoMeta = vi.fn(async () => {})
    const updatePostContent = vi.fn(async () => {})
    const purgePostCache = vi.fn(async () => {})
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent,
      purgePostCache,
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
    }

    const env = { DB: db } as unknown as CloudflareEnv
    const applied = await applyTaskToWordPress(env, wpAdapter, {
      taskId: 10,
      appliedBy: '1',
      overrides: { applyFaq: true },
    })
    expect(applied.actionScope).toBe('META_AND_FAQ')
    expect(updatePostContent).toHaveBeenCalledTimes(1)

    updateSeoMeta.mockClear()
    updatePostContent.mockClear()
    purgePostCache.mockClear()

    const rb = await rollbackHistoryRecord(env, wpAdapter, applied.historyId, 1)
    expect(rb).toEqual({ historyId: applied.historyId, wpPostId: 505, restoredContent: true })
    expect(updateSeoMeta).toHaveBeenCalledWith(505, {
      seoTitle: snapshot.rankMath.seoTitle || '',
      description: snapshot.rankMath.description || '',
    })
    expect(updatePostContent).toHaveBeenCalledWith(505, { content: snapshot.content })
    expect(purgePostCache).toHaveBeenCalledWith(505)

    await expect(rollbackHistoryRecord(env, wpAdapter, applied.historyId, 1)).rejects.toMatchObject({ status: 409 })
  })

  it('normalizes pasted NFD Vietnamese overrides to NFC before writing to WordPress', async () => {
    const { db, sqlite } = createTestD1()
    seedTask(sqlite, { postType: 'post' })

    const updateSeoMeta = vi.fn(async () => {})
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent: vi.fn(async () => {}),
      purgePostCache: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
    }
    const env = { DB: db } as unknown as CloudflareEnv
    const nfdTitle = 'Đánh giá ma\u0301y ta\u0306m nu\u031bo\u031b\u0301c chính hãng tại iHome Store'
    const nfdDesc =
      'So sánh các dòng ma\u0301y ta\u0306m nu\u031bo\u031b\u0301c chính hãng được ưa chuộng nhất, hướng dẫn chọn mua theo nhu cầu và bảo hành tận nơi tại iHome Store.'

    await applyTaskToWordPress(env, wpAdapter, {
      taskId: 10,
      appliedBy: '1',
      overrides: { seoTitle: nfdTitle, seoDescription: nfdDesc, applyFaq: false },
    })

    expect(updateSeoMeta).toHaveBeenCalledWith(505, {
      seoTitle: nfdTitle.normalize('NFC'),
      description: nfdDesc.normalize('NFC'),
    })
  })

  it('enforces brandProfile allowedHotlines for the task site_id and persists site_id in seo_optimization_history', async () => {
    const { db, sqlite } = createTestD1()
    const now = new Date().toISOString()

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, brand_profile_json, is_default, status, created_by, created_at, updated_at)
      VALUES
        (1, 'site-a', 'Site A', 'sc-domain:site-a.vn', 'https://site-a.vn', ?, 1, 'ACTIVE', 1, ?, ?),
        (2, 'site-b', 'Bếp Xanh', 'sc-domain:site-b.vn', 'https://site-b.vn', ?, 0, 'ACTIVE', 1, ?, ?)
    `).run(
      JSON.stringify({ brandName: 'Site A', domain: 'site-a.vn', allowedHotlines: ['0901111111'] }),
      now,
      now,
      JSON.stringify({ brandName: 'Bếp Xanh', domain: 'site-b.vn', allowedHotlines: ['0902222222'] }),
      now,
      now,
    )

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, site_id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (2, 2, 'SEO Site B', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"minConfidenceScore":80}', 1, ?, ?, ?)
    `).run(now, now, now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES (2, 'exec-2', 2, 'RUNNING', 'MANUAL', '{}', ?, ?)
    `).run(now, now)
    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_id, site_url, mode, dry_run, status, started_at)
      VALUES (2, 2, 2, 'sc-domain:site-b.vn', 'SYNC_AND_OPTIMIZE', 0, 'RUNNING', ?)
    `).run(now)

    const snapshot: SeoWpSnapshot = {
      wpPostId: 606,
      postType: 'post',
      slug: 'bep-tu-doi',
      link: 'https://site-b.vn/bep-tu-doi/',
      status: 'publish',
      title: 'Kinh nghiệm chọn bếp từ đôi tiết kiệm điện tại Bếp Xanh',
      content: '<p>Nội dung gốc bếp từ</p>',
      excerpt: 'Excerpt gốc',
      rankMath: {
        focusKeyword: 'bếp từ đôi',
        seoTitle: 'Title cũ bếp từ đôi',
        description: 'Meta cũ',
      },
      hasFlatsomeShortcodes: false,
      hasExistingFaq: false,
      gscBaseline: {
        clicks: 25,
        impressions: 1200,
        ctr: 0.02,
        position: 4.1,
        prevClicks: 30,
        prevImpressions: 1100,
        prevCtr: 0.027,
        prevPosition: 4.0,
      },
    }

    const proposalWithSiteAHotline: SeoAiProposal = {
      reason: 'Tối ưu CTR cho bếp từ đôi',
      action_scope: 'META_ONLY',
      new_rank_math_title: 'Bếp từ đôi chính hãng giá tốt bảo hành dài lâu tại Bếp Xanh',
      new_rank_math_description:
        'Chọn mua bếp từ đôi tiết kiệm điện chính hãng tại Bếp Xanh, giao lắp tận nhà và gọi ngay hotline 0901111111 để được tư vấn miễn phí.',
      suggested_faq_html: null,
      content_recommendations: [],
      confidence_score: 92,
    }

    // Leave t.site_id NULL to verify fallback to r.site_id via LEFT JOIN seo_optimization_runs
    sqlite.prepare(`
      INSERT INTO seo_url_tasks
        (id, run_id, site_id, url, wp_post_id, post_type, issue_type, action_scope, has_existing_faq, current_step, status, confidence_score, before_json, proposal_json, created_at, updated_at)
      VALUES (20, 2, NULL, ?, 606, 'post', 'LOW_CTR', 'META_ONLY', 0, 'AWAITING_APPROVAL', 'PENDING_APPROVAL', 92, ?, ?, ?, ?)
    `).run(snapshot.link, JSON.stringify(snapshot), JSON.stringify(proposalWithSiteAHotline), now, now)

    const updateSeoMeta = vi.fn(async () => {})
    const wpAdapter: WordPressSeoAdapter = {
      resolveAndFetchByUrl: vi.fn(async () => null),
      resolvePostStatusById: vi.fn(async () => null),
      updateSeoMeta,
      updatePostContent: vi.fn(async () => {}),
      purgePostCache: vi.fn(async () => {}),
      analyzePostSeo: vi.fn(async () => ({ ok: true })),
    }
    const env = { DB: db } as unknown as CloudflareEnv

    await expect(
      applyTaskToWordPress(env, wpAdapter, { taskId: 20, appliedBy: '1' }),
    ).rejects.toThrow(/0901111111/)
    expect(updateSeoMeta).not.toHaveBeenCalled()

    const applied = await applyTaskToWordPress(env, wpAdapter, {
      taskId: 20,
      appliedBy: '1',
      overrides: {
        seoDescription:
          'Chọn mua bếp từ đôi tiết kiệm điện chính hãng tại Bếp Xanh, giao lắp tận nhà và gọi ngay hotline 0902222222 để được tư vấn miễn phí.',
      },
    })

    expect(applied.historyId).toBeGreaterThan(0)
    expect(updateSeoMeta).toHaveBeenCalledTimes(1)

    const hist = sqlite.prepare('SELECT site_id, url FROM seo_optimization_history WHERE id = ?').get(applied.historyId) as {
      site_id: number | null
      url: string
    }
    expect(hist.site_id).toBe(2)
    expect(hist.url).toBe('https://site-b.vn/bep-tu-doi/')

    const healedTask = sqlite.prepare('SELECT site_id, status FROM seo_url_tasks WHERE id = 20').get() as {
      site_id: number | null
      status: string
    }
    expect(healedTask.site_id).toBe(2)
    expect(healedTask.status).toBe('APPLIED')
  })
})

describe('sendZaloRunSummary', () => {
  it('sends concise Vietnamese summary to unique Zalo groups and returns 0 when disconnected or empty', async () => {
    const { db, sqlite } = createTestD1()
    const env = { DB: db, INTEGRATION_ENCRYPTION_KEY: 'test-enc-key' } as unknown as CloudflareEnv

    const emptyRes = await sendZaloRunSummary(env, {
      runId: 1,
      dryRun: true,
      totalUrls: 5,
      appliedUrls: 0,
      pendingApprovalUrls: 5,
      failedUrls: 0,
      totalTokens: 3200,
      groupIds: [],
    })
    expect(emptyRes).toEqual({ sent: 0, failed: 0 })

    const encrypted = await encryptCredentials(env, { accessToken: 'zalo-tok' })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('ZALO', 'Zalo OA', 'CONNECTED', '{}', ?, 1)
    `).run(encrypted)

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { message_id: 'm-1' } }), { status: 200 }),
    )

    const sentRes = await sendZaloRunSummary(env, {
      runId: 7,
      dryRun: false,
      totalUrls: 10,
      appliedUrls: 6,
      pendingApprovalUrls: 3,
      failedUrls: 1,
      totalTokens: 12000,
      groupIds: ['grp-1', 'grp-1', 'grp-2'],
    })

    expect(sentRes).toEqual({ sent: 2, failed: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { message: { text: string } }
    expect(firstBody.message.text.length).toBeLessThanOrEqual(1800)
    expect(firstBody.message.text).toContain('[iHome SEO] Hoàn tất Run #7')

    fetchMock.mockClear()
    const siteRes = await sendZaloRunSummary(env, {
      runId: 8,
      siteName: 'Bếp Xanh',
      dryRun: false,
      totalUrls: 4,
      appliedUrls: 2,
      pendingApprovalUrls: 2,
      failedUrls: 0,
      totalTokens: 1500,
      groupIds: ['grp-site-b'],
    })
    expect(siteRes).toEqual({ sent: 1, failed: 0 })
    const siteBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { message: { text: string } }
    expect(siteBody.message.text).toContain('[Bếp Xanh SEO] Hoàn tất Run #8 (Live)')
  })
})
