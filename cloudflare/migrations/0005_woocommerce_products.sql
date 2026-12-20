PRAGMA foreign_keys = OFF;

-- 1. Mở rộng seo_sites để lưu WooCommerce REST API v3 credentials (mã hóa AES-GCM)
ALTER TABLE seo_sites ADD COLUMN encrypted_wc_credentials TEXT;
ALTER TABLE seo_sites ADD COLUMN wc_status TEXT NOT NULL DEFAULT 'DISCONNECTED';

-- 2. Rebuild ai_skill_task_bindings để bổ sung task_type 'WOOCOMMERCE_PRODUCT_WRITING' (giữ nguyên 100% dữ liệu cũ)
CREATE TABLE ai_skill_task_bindings_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id INTEGER NOT NULL REFERENCES ai_skills(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,                      -- 'SEO_ARTICLE_WRITING' | 'SEO_AUDIT_OPTIMIZE' | 'COMPETITOR_RESEARCH' | 'WOOCOMMERCE_PRODUCT_WRITING'
  is_enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (skill_id, task_type),
  CHECK (task_type IN ('SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE', 'COMPETITOR_RESEARCH', 'WOOCOMMERCE_PRODUCT_WRITING'))
);

INSERT INTO ai_skill_task_bindings_new (id, skill_id, task_type, is_enabled, sort_order, created_at, updated_at)
SELECT id, skill_id, task_type, is_enabled, sort_order, created_at, updated_at
FROM ai_skill_task_bindings;

DROP TABLE ai_skill_task_bindings;
ALTER TABLE ai_skill_task_bindings_new RENAME TO ai_skill_task_bindings;

CREATE INDEX IF NOT EXISTS ai_skill_task_bindings_lookup_idx
  ON ai_skill_task_bindings(task_type, is_enabled, sort_order);

-- 3. Bảng bản nháp sản phẩm WooCommerce (AI Paraphrase + Quét giá Google Shopping)
CREATE TABLE IF NOT EXISTS wc_product_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL DEFAULT '',
  product_name TEXT NOT NULL,
  source_content TEXT NOT NULL DEFAULT '',
  source_specs_json TEXT NOT NULL DEFAULT '[]',
  source_images_json TEXT NOT NULL DEFAULT '[]',
  competitor_prices_json TEXT NOT NULL DEFAULT '[]',
  regular_price INTEGER,
  sale_price INTEGER,
  sku TEXT NOT NULL DEFAULT '',
  category_ids_json TEXT NOT NULL DEFAULT '[]',
  stock_status TEXT NOT NULL DEFAULT 'instock',               -- 'instock' | 'outofstock'
  insert_inline_images INTEGER NOT NULL DEFAULT 1,
  skill_override_mode TEXT NOT NULL DEFAULT 'DEFAULT',        -- 'DEFAULT' | 'CUSTOM'
  requested_skill_ids_json TEXT NOT NULL DEFAULT '[]',
  applied_skills_json TEXT NOT NULL DEFAULT '[]',
  generated_json TEXT,
  short_description_html TEXT NOT NULL DEFAULT '',
  description_html TEXT NOT NULL DEFAULT '',
  specs_json TEXT NOT NULL DEFAULT '[]',
  slug TEXT NOT NULL DEFAULT '',
  focus_keyword TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  seo_keywords_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'QUEUED',                      -- 'QUEUED' | 'GENERATING' | 'READY' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED'
  error_message TEXT,
  token_usage_json TEXT,
  wc_product_id INTEGER,
  wc_url TEXT,
  wc_status TEXT,
  uploaded_media_json TEXT NOT NULL DEFAULT '[]',
  workflow_instance_id TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TEXT,
  CHECK (stock_status IN ('instock', 'outofstock')),
  CHECK (skill_override_mode IN ('DEFAULT', 'CUSTOM')),
  CHECK (status IN ('QUEUED', 'GENERATING', 'READY', 'PUBLISHING', 'PUBLISHED', 'FAILED'))
);

CREATE INDEX IF NOT EXISTS wc_product_drafts_site_status_idx
  ON wc_product_drafts(site_id, status, created_at DESC);

PRAGMA foreign_keys = ON;
