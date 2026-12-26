-- 0009: Market price research, competitor URL memory, scan history, system notifications, and monitor schedules

CREATE TABLE IF NOT EXISTS price_tracked_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE,
  wc_product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  permalink TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  wc_type TEXT NOT NULL DEFAULT 'simple',
  wc_status TEXT NOT NULL DEFAULT 'publish',
  current_regular_price INTEGER,
  current_sale_price INTEGER,
  monitor_enabled INTEGER NOT NULL DEFAULT 0,
  alert_threshold_pct REAL NOT NULL DEFAULT 5,
  alert_threshold_vnd INTEGER NOT NULL DEFAULT 300000,
  exclude_marketplaces INTEGER NOT NULL DEFAULT 1,
  last_scanned_at TEXT,
  last_market_min_price INTEGER,
  last_market_median_price INTEGER,
  last_own_diff_pct REAL,
  last_scan_status TEXT NOT NULL DEFAULT 'NEVER',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (site_id, wc_product_id)
);

CREATE INDEX IF NOT EXISTS price_tracked_products_site_diff_idx
  ON price_tracked_products(site_id, monitor_enabled, last_own_diff_pct DESC);

CREATE TABLE IF NOT EXISTS price_competitor_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracked_product_id INTEGER NOT NULL REFERENCES price_tracked_products(id) ON DELETE CASCADE,
  competitor_domain TEXT NOT NULL,
  product_url TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'AUTO',
  last_status TEXT NOT NULL DEFAULT 'PENDING',
  last_price INTEGER,
  last_regular_price INTEGER,
  last_extraction_source TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (tracked_product_id, competitor_domain),
  CHECK (source IN ('AUTO', 'MANUAL'))
);

CREATE TABLE IF NOT EXISTS price_scan_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracked_product_id INTEGER NOT NULL REFERENCES price_tracked_products(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL,
  scan_mode TEXT NOT NULL,
  own_regular_price INTEGER,
  own_sale_price INTEGER,
  market_min_price INTEGER,
  market_median_price INTEGER,
  market_max_price INTEGER,
  valid_count INTEGER NOT NULL DEFAULT 0,
  competitor_statuses_json TEXT NOT NULL DEFAULT '[]',
  items_json TEXT NOT NULL DEFAULT '[]',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (trigger_type IN ('MANUAL', 'SCHEDULED')),
  CHECK (scan_mode IN ('SHOPPING_ONLY', 'DEEP'))
);

CREATE INDEX IF NOT EXISTS price_scan_snapshots_product_idx
  ON price_scan_snapshots(tracked_product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS system_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'PRICE_ALERT',
  severity TEXT NOT NULL DEFAULT 'WARNING',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  action_url TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TEXT,
  CHECK (category IN ('PRICE_ALERT', 'SYSTEM')),
  CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL'))
);

CREATE INDEX IF NOT EXISTS system_notifications_unread_idx
  ON system_notifications(is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS price_monitor_schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL UNIQUE REFERENCES seo_sites(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  cron_expression TEXT NOT NULL DEFAULT '0 8 * * *',
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  default_threshold_pct REAL NOT NULL DEFAULT 5,
  default_threshold_vnd INTEGER NOT NULL DEFAULT 300000,
  exclude_marketplaces INTEGER NOT NULL DEFAULT 1,
  max_products_per_run INTEGER NOT NULL DEFAULT 30,
  next_run_at TEXT,
  last_run_at TEXT,
  last_run_status TEXT,
  last_run_summary_json TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS price_monitor_schedules_due_idx
  ON price_monitor_schedules(enabled, next_run_at);
