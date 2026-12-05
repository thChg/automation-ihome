PRAGMA foreign_keys = ON;

-- 1. Chuỗi thời gian GSC toàn site (vẽ biểu đồ xu hướng)
CREATE TABLE IF NOT EXISTS gsc_daily_site_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_url TEXT NOT NULL,
  metric_date TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (site_url, metric_date)
);

-- 2. Tổng hợp hiệu suất từng URL theo đợt đồng bộ (28d vs prev 28d)
CREATE TABLE IF NOT EXISTS gsc_url_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER,
  site_url TEXT NOT NULL,
  url TEXT NOT NULL,
  period_end_date TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  prev_clicks INTEGER NOT NULL DEFAULT 0,
  prev_impressions INTEGER NOT NULL DEFAULT 0,
  prev_ctr REAL NOT NULL DEFAULT 0,
  prev_position REAL NOT NULL DEFAULT 0,
  issue_type TEXT,
  opportunity_score REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (site_url, url, period_end_date)
);
CREATE INDEX IF NOT EXISTS gsc_url_snapshots_issue_idx
  ON gsc_url_snapshots(site_url, period_end_date, issue_type);

-- 3. Tổng quan đợt chạy tối ưu (liên kết 1-1 với automation_executions)
CREATE TABLE IF NOT EXISTS seo_optimization_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER NOT NULL UNIQUE,
  workflow_instance_id TEXT,
  site_url TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'SYNC_AND_OPTIMIZE',
  dry_run INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'RUNNING',
  total_urls INTEGER NOT NULL DEFAULT 0,
  processed_urls INTEGER NOT NULL DEFAULT 0,
  applied_urls INTEGER NOT NULL DEFAULT 0,
  pending_approval_urls INTEGER NOT NULL DEFAULT 0,
  skipped_urls INTEGER NOT NULL DEFAULT 0,
  failed_urls INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  notified_at TEXT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE CASCADE
);

-- 4. Trạng thái từng URL trong đợt chạy
CREATE TABLE IF NOT EXISTS seo_url_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  wp_post_id INTEGER,
  post_type TEXT,
  issue_type TEXT NOT NULL,
  action_scope TEXT,
  has_existing_faq INTEGER NOT NULL DEFAULT 0,
  current_step TEXT NOT NULL DEFAULT 'QUEUED',
  status TEXT NOT NULL DEFAULT 'QUEUED',
  confidence_score INTEGER,
  guardrail_issues TEXT NOT NULL DEFAULT '[]',
  top_queries_json TEXT NOT NULL DEFAULT '[]',
  before_json TEXT,
  proposal_json TEXT,
  token_usage_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (run_id) REFERENCES seo_optimization_runs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS seo_url_tasks_run_status_idx
  ON seo_url_tasks(run_id, status);
CREATE INDEX IF NOT EXISTS seo_url_tasks_url_idx
  ON seo_url_tasks(url, created_at);

-- 5. Lịch sử thay đổi đã áp dụng lên WordPress, Backup Rollback & Impact 28 ngày
CREATE TABLE IF NOT EXISTS seo_optimization_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  wp_post_id INTEGER NOT NULL,
  post_type TEXT NOT NULL,
  url TEXT NOT NULL,
  action_scope TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  ai_reasoning TEXT,
  applied_by TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  is_rolled_back INTEGER NOT NULL DEFAULT 0,
  rolled_back_at TEXT,
  rolled_back_by INTEGER,
  baseline_clicks INTEGER NOT NULL DEFAULT 0,
  baseline_impressions INTEGER NOT NULL DEFAULT 0,
  baseline_ctr REAL NOT NULL DEFAULT 0,
  baseline_position REAL NOT NULL DEFAULT 0,
  post_28d_clicks INTEGER,
  post_28d_impressions INTEGER,
  post_28d_ctr REAL,
  post_28d_position REAL,
  impact_status TEXT,
  impact_evaluated_at TEXT,
  FOREIGN KEY (task_id) REFERENCES seo_url_tasks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS seo_optimization_history_cooldown_idx
  ON seo_optimization_history(url, is_rolled_back, applied_at);
CREATE INDEX IF NOT EXISTS seo_optimization_history_impact_idx
  ON seo_optimization_history(is_rolled_back, impact_evaluated_at, applied_at);

-- 6. Log chi tiết từng bước của từng URL task
CREATE TABLE IF NOT EXISTS seo_task_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  level TEXT NOT NULL DEFAULT 'INFO',
  step_name TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (task_id) REFERENCES seo_url_tasks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS seo_task_logs_task_idx
  ON seo_task_logs(task_id, created_at);

-- 7. Liên kết bài mới tạo từ SeoArticleWorkflow (tự cập nhật URL thật khi publish)
CREATE TABLE IF NOT EXISTS seo_tracked_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER,
  wp_post_id INTEGER NOT NULL UNIQUE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  focus_keyword TEXT,
  wp_status TEXT NOT NULL DEFAULT 'draft',
  last_synced_at TEXT,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS seo_tracked_articles_status_idx
  ON seo_tracked_articles(wp_status, last_synced_at);
