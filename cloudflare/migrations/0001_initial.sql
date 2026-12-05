PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'pending',
  approved_at TEXT,
  approved_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS automation_o_auth_states (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  state TEXT NOT NULL UNIQUE,
  code_verifier TEXT,
  created_by INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS automation_o_auth_states_lookup_idx
  ON automation_o_auth_states(provider, state, expires_at);

CREATE TABLE IF NOT EXISTS automation_integrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  integration_type TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DISCONNECTED',
  config TEXT NOT NULL DEFAULT '{}',
  encrypted_credentials TEXT,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS automation_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  schedule_type TEXT NOT NULL,
  cron_expression TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  schedule_config TEXT NOT NULL DEFAULT '{}',
  job_config TEXT NOT NULL DEFAULT '{}',
  retry_limit INTEGER NOT NULL DEFAULT 3,
  timeout_seconds INTEGER NOT NULL DEFAULT 900,
  created_by INTEGER NOT NULL,
  last_execution_at TEXT,
  next_execution_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS automation_jobs_status_next_execution_idx
  ON automation_jobs(status, next_execution_at);
CREATE INDEX IF NOT EXISTS automation_jobs_created_by_idx
  ON automation_jobs(created_by);

CREATE TABLE IF NOT EXISTS automation_executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id TEXT NOT NULL UNIQUE,
  job_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  trigger_type TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  duration_ms INTEGER,
  retry_count INTEGER NOT NULL DEFAULT 0,
  input_snapshot TEXT NOT NULL DEFAULT '{}',
  output_summary TEXT NOT NULL DEFAULT '{}',
  error_details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (job_id) REFERENCES automation_jobs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS automation_executions_job_created_idx
  ON automation_executions(job_id, created_at);

CREATE TABLE IF NOT EXISTS automation_execution_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER NOT NULL,
  level TEXT NOT NULL DEFAULT 'INFO',
  message TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS automation_execution_logs_execution_idx
  ON automation_execution_logs(execution_id, created_at);

CREATE TABLE IF NOT EXISTS automation_execution_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING',
  available_at TEXT NOT NULL,
  lease_owner TEXT,
  lease_until TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS automation_execution_queue_due_idx
  ON automation_execution_queue(status, available_at);

CREATE TABLE IF NOT EXISTS automation_zalo_recipient_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER NOT NULL,
  recipient_id TEXT NOT NULL,
  recipient_name TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  provider_message_id TEXT,
  error_details TEXT,
  attempted_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE CASCADE,
  UNIQUE (execution_id, recipient_id)
);

CREATE TABLE IF NOT EXISTS system_state (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  value TEXT NOT NULL
);
