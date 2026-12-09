PRAGMA foreign_keys = ON;

-- 1. Multi-site tenant root table
CREATE TABLE IF NOT EXISTS seo_sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  gsc_site_url TEXT NOT NULL DEFAULT '',
  wp_site_url TEXT NOT NULL DEFAULT '',
  wp_username TEXT NOT NULL DEFAULT '',
  encrypted_wp_credentials TEXT,
  wp_status TEXT NOT NULL DEFAULT 'DISCONNECTED',
  brand_profile_json TEXT NOT NULL DEFAULT '{}',
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS seo_sites_active_gsc_site_url_idx
  ON seo_sites(gsc_site_url)
  WHERE status = 'ACTIVE' AND gsc_site_url != '';

CREATE INDEX IF NOT EXISTS seo_sites_status_default_idx
  ON seo_sites(status, is_default);

-- 2. Seed default site from legacy integrations/SEO jobs when user & legacy data exist
INSERT INTO seo_sites (
  slug,
  name,
  gsc_site_url,
  wp_site_url,
  wp_username,
  encrypted_wp_credentials,
  wp_status,
  brand_profile_json,
  is_default,
  status,
  created_by
)
SELECT
  'ihomestore',
  'iHome Store',
  COALESCE(
    NULLIF(TRIM((
      SELECT CASE WHEN json_valid(config) THEN json_extract(config, '$.gscSiteUrl') END
      FROM automation_integrations
      WHERE integration_type = 'GOOGLE'
      LIMIT 1
    )), ''),
    NULLIF(TRIM((
      SELECT CASE WHEN json_valid(job_config) THEN json_extract(job_config, '$.siteUrl') END
      FROM automation_jobs
      WHERE job_type = 'SEO_GSC_OPTIMIZATION'
      ORDER BY id ASC
      LIMIT 1
    )), ''),
    NULLIF(TRIM((
      SELECT site_url
      FROM seo_optimization_runs
      ORDER BY id ASC
      LIMIT 1
    )), ''),
    ''
  ),
  COALESCE(
    NULLIF(TRIM((
      SELECT CASE WHEN json_valid(config) THEN json_extract(config, '$.siteUrl') END
      FROM automation_integrations
      WHERE integration_type = 'WORDPRESS'
      LIMIT 1
    )), ''),
    ''
  ),
  COALESCE(
    NULLIF(TRIM((
      SELECT CASE WHEN json_valid(config) THEN json_extract(config, '$.username') END
      FROM automation_integrations
      WHERE integration_type = 'WORDPRESS'
      LIMIT 1
    )), ''),
    ''
  ),
  (
    SELECT encrypted_credentials
    FROM automation_integrations
    WHERE integration_type = 'WORDPRESS'
    LIMIT 1
  ),
  COALESCE(
    (
      SELECT CASE WHEN status = 'CONNECTED' THEN 'CONNECTED' ELSE 'DISCONNECTED' END
      FROM automation_integrations
      WHERE integration_type = 'WORDPRESS'
      LIMIT 1
    ),
    'DISCONNECTED'
  ),
  '{"brandName":"iHome Store","domain":"ihomestore.vn","businessDescription":"Robot hút bụi lau nhà, máy tăm nước, gia dụng thông minh chính hãng","language":"vi","allowedHotlines":["0905663883"],"enabledPostTypes":["post","product"],"excludedUrlPrefixes":[],"slugPrefix":"ihome","mcpNamespace":"ihome"}',
  1,
  'ACTIVE',
  (SELECT id FROM users ORDER BY id ASC LIMIT 1)
WHERE EXISTS (SELECT 1 FROM users)
  AND NOT EXISTS (SELECT 1 FROM seo_sites)
  AND (
    EXISTS (SELECT 1 FROM automation_integrations WHERE integration_type IN ('WORDPRESS', 'GOOGLE'))
    OR EXISTS (SELECT 1 FROM automation_jobs WHERE job_type IN ('SEO_GSC_OPTIMIZATION', 'SEO_ARTICLE_GENERATION'))
    OR EXISTS (SELECT 1 FROM seo_optimization_runs)
    OR EXISTS (SELECT 1 FROM seo_tracked_articles)
  );

-- 3. Add site_id column & indexes to existing SEO and job tables
ALTER TABLE automation_jobs ADD COLUMN site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS automation_jobs_site_idx ON automation_jobs(site_id, job_type);

ALTER TABLE seo_optimization_runs ADD COLUMN site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS seo_optimization_runs_site_idx ON seo_optimization_runs(site_id, status, started_at);

ALTER TABLE seo_url_tasks ADD COLUMN site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS seo_url_tasks_site_idx ON seo_url_tasks(site_id, status);

ALTER TABLE seo_optimization_history ADD COLUMN site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS seo_optimization_history_site_idx ON seo_optimization_history(site_id, url, is_rolled_back, applied_at);

ALTER TABLE gsc_daily_site_metrics ADD COLUMN site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS gsc_daily_site_metrics_site_idx ON gsc_daily_site_metrics(site_id, metric_date);

ALTER TABLE gsc_url_snapshots ADD COLUMN site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS gsc_url_snapshots_site_idx ON gsc_url_snapshots(site_id, period_end_date, issue_type);

-- 4. Rebuild seo_tracked_articles to enforce UNIQUE (site_id, wp_post_id) instead of global UNIQUE(wp_post_id)
CREATE TABLE seo_tracked_articles_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE,
  execution_id INTEGER,
  wp_post_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  focus_keyword TEXT,
  wp_status TEXT NOT NULL DEFAULT 'draft',
  last_synced_at TEXT,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE SET NULL,
  UNIQUE (site_id, wp_post_id)
);

INSERT INTO seo_tracked_articles_new (
  id,
  site_id,
  execution_id,
  wp_post_id,
  url,
  title,
  focus_keyword,
  wp_status,
  last_synced_at,
  published_at
)
SELECT
  id,
  (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1),
  execution_id,
  wp_post_id,
  url,
  title,
  focus_keyword,
  wp_status,
  last_synced_at,
  published_at
FROM seo_tracked_articles;

DROP TABLE seo_tracked_articles;
ALTER TABLE seo_tracked_articles_new RENAME TO seo_tracked_articles;

CREATE INDEX IF NOT EXISTS seo_tracked_articles_status_idx
  ON seo_tracked_articles(wp_status, last_synced_at);
CREATE INDEX IF NOT EXISTS seo_tracked_articles_site_post_idx
  ON seo_tracked_articles(site_id, wp_post_id);
CREATE INDEX IF NOT EXISTS seo_tracked_articles_site_status_idx
  ON seo_tracked_articles(site_id, wp_status, last_synced_at);

-- 5. Backfill site_id on legacy records when default site exists
UPDATE automation_jobs
SET site_id = (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1)
WHERE site_id IS NULL
  AND job_type IN ('SEO_GSC_OPTIMIZATION', 'SEO_ARTICLE_GENERATION');

UPDATE seo_optimization_runs
SET site_id = (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1)
WHERE site_id IS NULL;

UPDATE seo_url_tasks
SET site_id = (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1)
WHERE site_id IS NULL;

UPDATE seo_optimization_history
SET site_id = (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1)
WHERE site_id IS NULL;

UPDATE gsc_daily_site_metrics
SET site_id = (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1)
WHERE site_id IS NULL;

UPDATE gsc_url_snapshots
SET site_id = (SELECT id FROM seo_sites WHERE is_default = 1 ORDER BY id ASC LIMIT 1)
WHERE site_id IS NULL;
