import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createTestD1 } from './helpers/d1-sqlite'

const migrationsDir = path.resolve(import.meta.dirname, '../migrations')

function loadMigration(name: string): string {
  return fs.readFileSync(path.join(migrationsDir, name), 'utf8')
}

function createPreMultiSiteDb(): DatabaseSync {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(loadMigration('0001_initial.sql'))
  sqlite.exec(loadMigration('0002_seo_optimization.sql'))
  return sqlite
}

describe('0003_multi_site migration', () => {
  it('backfills default ihomestore site and assigns site_id across legacy SEO tables', () => {
    const sqlite = createPreMultiSiteDb()
    const now = '2026-12-01T00:00:00.000Z'

    sqlite.prepare(`
      INSERT INTO users (id, email, password_hash, role, status)
      VALUES (1, 'admin@ihomestore.vn', 'hash', 'admin', 'active')
    `).run()

    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by, created_at, updated_at)
      VALUES
        ('WORDPRESS', 'WordPress', 'CONNECTED', '{"siteUrl":"https://ihomestore.vn","username":"wpadmin"}', 'iv.tag.wp-secret', 1, ?, ?),
        ('GOOGLE', 'Google Workspace & Search Console', 'CONNECTED', '{"gscSiteUrl":"sc-domain:ihomestore.vn","scopes":["webmasters.readonly"]}', 'iv.tag.google-secret', 1, ?, ?)
    `).run(now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES
        (1, 'SEO GSC', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"siteUrl":"sc-domain:ihomestore.vn"}', 1, ?, ?, ?),
        (2, 'SEO Articles', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?),
        (3, 'Zalo Report', 'ZALO_MESSAGING', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{}', 1, ?, ?, ?)
    `).run(now, now, now, now, now, now, now, now, now)

    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
      VALUES
        (1, 'exec-seo-1', 1, 'SUCCESS', 'MANUAL', '{}', ?, ?),
        (2, 'exec-art-1', 2, 'SUCCESS', 'MANUAL', '{}', ?, ?)
    `).run(now, now, now, now)

    sqlite.prepare(`
      INSERT INTO gsc_daily_site_metrics (site_url, metric_date, clicks, impressions, ctr, position, created_at, updated_at)
      VALUES ('sc-domain:ihomestore.vn', '2026-11-30', 120, 2000, 0.06, 4.5, ?, ?)
    `).run(now, now)

    sqlite.prepare(`
      INSERT INTO gsc_url_snapshots (run_id, site_url, url, period_end_date, clicks, impressions, ctr, position, issue_type, opportunity_score, created_at)
      VALUES (1, 'sc-domain:ihomestore.vn', 'https://ihomestore.vn/robot-hut-bui/', '2026-11-30', 30, 1000, 0.03, 4.1, 'LOW_CTR', 85, ?)
    `).run(now)

    sqlite.prepare(`
      INSERT INTO seo_optimization_runs (id, execution_id, site_url, mode, dry_run, status, started_at)
      VALUES (1, 1, 'sc-domain:ihomestore.vn', 'SYNC_AND_OPTIMIZE', 0, 'COMPLETED', ?)
    `).run(now)

    sqlite.prepare(`
      INSERT INTO seo_url_tasks (id, run_id, url, wp_post_id, post_type, issue_type, status, created_at, updated_at)
      VALUES (1, 1, 'https://ihomestore.vn/robot-hut-bui/', 100, 'post', 'LOW_CTR', 'APPLIED', ?, ?)
    `).run(now, now)

    sqlite.prepare(`
      INSERT INTO seo_optimization_history (id, task_id, wp_post_id, post_type, url, action_scope, before_json, after_json, applied_by, applied_at)
      VALUES (1, 1, 100, 'post', 'https://ihomestore.vn/robot-hut-bui/', 'META_ONLY', '{}', '{}', '1', ?)
    `).run(now)

    sqlite.prepare(`
      INSERT INTO seo_tracked_articles (id, execution_id, wp_post_id, url, title, focus_keyword, wp_status, last_synced_at, published_at)
      VALUES (1, 2, 100, 'https://ihomestore.vn/bai-moi/', 'Bài mới', 'robot hút bụi', 'publish', ?, ?)
    `).run(now, now)

    sqlite.exec(loadMigration('0003_multi_site.sql'))

    const sites = sqlite.prepare('SELECT * FROM seo_sites').all() as Array<Record<string, unknown>>
    expect(sites).toHaveLength(1)
    const defaultSite = sites[0]
    expect(defaultSite.slug).toBe('ihomestore')
    expect(defaultSite.name).toBe('iHome Store')
    expect(defaultSite.gsc_site_url).toBe('sc-domain:ihomestore.vn')
    expect(defaultSite.wp_site_url).toBe('https://ihomestore.vn')
    expect(defaultSite.wp_username).toBe('wpadmin')
    expect(defaultSite.encrypted_wp_credentials).toBe('iv.tag.wp-secret')
    expect(defaultSite.wp_status).toBe('CONNECTED')
    expect(defaultSite.is_default).toBe(1)
    expect(defaultSite.status).toBe('ACTIVE')
    expect(defaultSite.created_by).toBe(1)
    expect(JSON.parse(String(defaultSite.brand_profile_json))).toEqual({
      brandName: 'iHome Store',
      domain: 'ihomestore.vn',
      businessDescription: 'Robot hút bụi lau nhà, máy tăm nước, gia dụng thông minh chính hãng',
      language: 'vi',
      allowedHotlines: ['0905663883'],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'ihome',
      mcpNamespace: 'ihome',
    })

    const siteId = Number(defaultSite.id)
    const job1 = sqlite.prepare('SELECT site_id FROM automation_jobs WHERE id = 1').get() as { site_id: number | null }
    const job2 = sqlite.prepare('SELECT site_id FROM automation_jobs WHERE id = 2').get() as { site_id: number | null }
    const job3 = sqlite.prepare('SELECT site_id FROM automation_jobs WHERE id = 3').get() as { site_id: number | null }
    expect(job1.site_id).toBe(siteId)
    expect(job2.site_id).toBe(siteId)
    expect(job3.site_id).toBeNull()

    expect((sqlite.prepare('SELECT site_id FROM gsc_daily_site_metrics').get() as { site_id: number }).site_id).toBe(siteId)
    expect((sqlite.prepare('SELECT site_id FROM gsc_url_snapshots').get() as { site_id: number }).site_id).toBe(siteId)
    expect((sqlite.prepare('SELECT site_id FROM seo_optimization_runs').get() as { site_id: number }).site_id).toBe(siteId)
    expect((sqlite.prepare('SELECT site_id FROM seo_url_tasks').get() as { site_id: number }).site_id).toBe(siteId)
    expect((sqlite.prepare('SELECT site_id FROM seo_optimization_history').get() as { site_id: number }).site_id).toBe(siteId)

    const tracked = sqlite.prepare('SELECT id, site_id, execution_id, wp_post_id, url, title, focus_keyword, wp_status FROM seo_tracked_articles WHERE id = 1').get() as Record<string, unknown>
    expect(tracked).toEqual({
      id: 1,
      site_id: siteId,
      execution_id: 2,
      wp_post_id: 100,
      url: 'https://ihomestore.vn/bai-moi/',
      title: 'Bài mới',
      focus_keyword: 'robot hút bụi',
      wp_status: 'publish',
    })
  })

  it('isolates seo_tracked_articles with UNIQUE (site_id, wp_post_id) across different sites and enforces active gsc_site_url uniqueness', () => {
    const sqlite = createPreMultiSiteDb()
    sqlite.exec(loadMigration('0003_multi_site.sql'))

    sqlite.prepare(`
      INSERT INTO users (id, email, password_hash, role, status)
      VALUES (1, 'admin@ihomestore.vn', 'hash', 'admin', 'active')
    `).run()

    sqlite.prepare(`
      INSERT INTO seo_sites (id, slug, name, gsc_site_url, wp_site_url, created_by)
      VALUES
        (1, 'site-a', 'Site A', 'sc-domain:site-a.vn', 'https://site-a.vn', 1),
        (2, 'site-b', 'Site B', 'sc-domain:site-b.vn', 'https://site-b.vn', 1)
    `).run()

    sqlite.prepare(`
      INSERT INTO seo_tracked_articles (site_id, wp_post_id, url, title, wp_status)
      VALUES (1, 100, 'https://site-a.vn/bai-1/', 'Site A Post 100', 'publish')
    `).run()

    sqlite.prepare(`
      INSERT INTO seo_tracked_articles (site_id, wp_post_id, url, title, wp_status)
      VALUES (2, 100, 'https://site-b.vn/bai-1/', 'Site B Post 100', 'draft')
    `).run()

    const rows = sqlite.prepare('SELECT site_id, wp_post_id, url FROM seo_tracked_articles WHERE wp_post_id = 100 ORDER BY site_id').all()
    expect(rows).toHaveLength(2)

    expect(() => {
      sqlite.prepare(`
        INSERT INTO seo_tracked_articles (site_id, wp_post_id, url, title, wp_status)
        VALUES (1, 100, 'https://site-a.vn/dup/', 'Dup', 'draft')
      `).run()
    }).toThrow(/UNIQUE constraint failed/i)

    // Two ACTIVE sites cannot share a non-empty gsc_site_url, while empty gsc_site_url or ARCHIVED duplicates are allowed
    expect(() => {
      sqlite.prepare(`
        INSERT INTO seo_sites (slug, name, gsc_site_url, status, created_by)
        VALUES ('site-c', 'Site C', 'sc-domain:site-a.vn', 'ACTIVE', 1)
      `).run()
    }).toThrow(/UNIQUE constraint failed/i)

    sqlite.prepare(`
      INSERT INTO seo_sites (slug, name, gsc_site_url, status, created_by)
      VALUES
        ('site-archived', 'Archived A', 'sc-domain:site-a.vn', 'ARCHIVED', 1),
        ('site-empty-1', 'Empty 1', '', 'ACTIVE', 1),
        ('site-empty-2', 'Empty 2', '', 'ACTIVE', 1)
    `).run()
    expect((sqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_sites').get() as { cnt: number }).cnt).toBe(5)
  })

  it('runs cleanly on an empty database and when users exist without WordPress/Google/SEO data', () => {
    const emptySqlite = createPreMultiSiteDb()
    emptySqlite.exec(loadMigration('0003_multi_site.sql'))
    expect((emptySqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_sites').get() as { cnt: number }).cnt).toBe(0)

    const userOnlySqlite = createPreMultiSiteDb()
    userOnlySqlite.prepare(`
      INSERT INTO users (id, email, password_hash, role, status)
      VALUES (1, 'admin@ihomestore.vn', 'hash', 'admin', 'active')
    `).run()
    userOnlySqlite.exec(loadMigration('0003_multi_site.sql'))
    expect((userOnlySqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_sites').get() as { cnt: number }).cnt).toBe(0)

    const tablesWithSiteId = [
      'automation_jobs',
      'seo_optimization_runs',
      'seo_url_tasks',
      'seo_optimization_history',
      'gsc_daily_site_metrics',
      'gsc_url_snapshots',
      'seo_tracked_articles',
    ]
    for (const table of tablesWithSiteId) {
      const cols = emptySqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
      expect(cols.some((c) => c.name === 'site_id')).toBe(true)
    }

    const { sqlite: helperDb } = createTestD1()
    const helperSites = helperDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'seo_sites'").get()
    expect(helperSites).toEqual({ name: 'seo_sites' })
  })

  it('falls back to SEO_GSC_OPTIMIZATION job_config.siteUrl when GOOGLE integration is absent', () => {
    const sqlite = createPreMultiSiteDb()
    const now = '2026-12-01T00:00:00.000Z'

    sqlite.prepare(`
      INSERT INTO users (id, email, password_hash, role, status)
      VALUES (1, 'admin@ihomestore.vn', 'hash', 'admin', 'active')
    `).run()

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at, created_at, updated_at)
      VALUES (1, 'SEO GSC', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'WEEKLY', 'Asia/Ho_Chi_Minh', '{}', '{"siteUrl":"https://ihomestore.vn/"}', 1, ?, ?, ?)
    `).run(now, now, now)

    sqlite.exec(loadMigration('0003_multi_site.sql'))

    const site = sqlite.prepare('SELECT gsc_site_url, wp_site_url, wp_status, encrypted_wp_credentials FROM seo_sites').get() as Record<string, unknown>
    expect(site).toEqual({
      gsc_site_url: 'https://ihomestore.vn/',
      wp_site_url: '',
      wp_status: 'DISCONNECTED',
      encrypted_wp_credentials: null,
    })

    const job = sqlite.prepare('SELECT site_id FROM automation_jobs WHERE id = 1').get() as { site_id: number | null }
    expect(job.site_id).toBe(1)
  })
})
