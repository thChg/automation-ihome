PRAGMA foreign_keys = ON;

-- 1. Thư viện AI Skill (file Markdown)
CREATE TABLE IF NOT EXISTS ai_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content_md TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'GLOBAL',         -- 'GLOBAL' | 'SITE'
  site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1,
  source_filename TEXT,
  content_chars INTEGER NOT NULL DEFAULT 0,
  estimated_tokens INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (scope IN ('GLOBAL', 'SITE')),
  CHECK ((scope = 'GLOBAL' AND site_id IS NULL) OR (scope = 'SITE' AND site_id IS NOT NULL))
);

-- Slug duy nhất theo từng phạm vi (GLOBAL riêng, từng SITE riêng để nhiều site có thể dùng chung tên như "brand-voice")
CREATE UNIQUE INDEX IF NOT EXISTS ai_skills_global_slug_idx
  ON ai_skills(slug)
  WHERE scope = 'GLOBAL';

CREATE UNIQUE INDEX IF NOT EXISTS ai_skills_site_slug_idx
  ON ai_skills(site_id, slug)
  WHERE scope = 'SITE';

CREATE INDEX IF NOT EXISTS ai_skills_scope_site_idx
  ON ai_skills(scope, site_id, is_active);

-- 2. Gắn Skill vào từng loại Tác vụ (1 Skill có thể dùng cho nhiều Tác vụ với thứ tự riêng)
CREATE TABLE IF NOT EXISTS ai_skill_task_bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id INTEGER NOT NULL REFERENCES ai_skills(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,                      -- 'SEO_ARTICLE_WRITING' | 'SEO_AUDIT_OPTIMIZE' | 'COMPETITOR_RESEARCH'
  is_enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (skill_id, task_type),
  CHECK (task_type IN ('SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE', 'COMPETITOR_RESEARCH'))
);

CREATE INDEX IF NOT EXISTS ai_skill_task_bindings_lookup_idx
  ON ai_skill_task_bindings(task_type, is_enabled, sort_order);

-- 3. Bản nháp bài viết SEO tạo trực tiếp từ giao diện nhập từ khóa
CREATE TABLE IF NOT EXISTS seo_article_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'vi',
  writing_style TEXT NOT NULL DEFAULT 'professional',
  article_length TEXT NOT NULL DEFAULT '1500-2500 words',
  internal_links_json TEXT NOT NULL DEFAULT '[]',
  skill_override_mode TEXT NOT NULL DEFAULT 'DEFAULT',  -- 'DEFAULT' | 'CUSTOM'
  requested_skill_ids_json TEXT NOT NULL DEFAULT '[]',
  applied_skills_json TEXT NOT NULL DEFAULT '[]',       -- Snapshot [{ id, name, slug, scope }]
  article_json TEXT,                                    -- GeneratedArticle + editable fields
  slug TEXT NOT NULL DEFAULT '',
  rendered_html TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'QUEUED',                -- 'QUEUED' | 'GENERATING' | 'READY' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED'
  error_message TEXT,
  token_usage_json TEXT,
  wp_post_id INTEGER,
  wp_url TEXT,
  wp_status TEXT,                                       -- 'draft' | 'publish' | NULL
  workflow_instance_id TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TEXT,
  CHECK (skill_override_mode IN ('DEFAULT', 'CUSTOM')),
  CHECK (status IN ('QUEUED', 'GENERATING', 'READY', 'PUBLISHING', 'PUBLISHED', 'FAILED'))
);

CREATE INDEX IF NOT EXISTS seo_article_drafts_site_status_idx
  ON seo_article_drafts(site_id, status, created_at DESC);
