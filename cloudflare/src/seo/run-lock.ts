import { nowIso } from '../lib/db'

export const STALE_RUN_TIMEOUT_MS = 2 * 60 * 60 * 1000

export interface RunLockOptions {
  siteId?: number
  now?: Date
}

function resolveRunLockOptions(optionsOrNow?: RunLockOptions | Date): { siteId?: number; now: Date } {
  if (optionsOrNow instanceof Date) {
    return { now: optionsOrNow }
  }
  return {
    siteId: optionsOrNow?.siteId,
    now: optionsOrNow?.now ?? new Date(),
  }
}

/**
 * Expires SEO optimization runs stuck in RUNNING longer than STALE_RUN_TIMEOUT_MS
 * along with their orphaned tasks, executions, and queue records.
 */
export async function expireStaleSeoRuns(
  db: D1Database,
  options: { excludeRunId?: number; siteId?: number; now?: Date } = {},
): Promise<number[]> {
  const now = options.now ?? new Date()
  const cutoffIso = new Date(now.getTime() - STALE_RUN_TIMEOUT_MS).toISOString()

  const conditions = ["status = 'RUNNING'", 'started_at < ?']
  const bindings: unknown[] = [cutoffIso]
  if (options.excludeRunId !== undefined) {
    conditions.push('id != ?')
    bindings.push(options.excludeRunId)
  }
  if (options.siteId !== undefined) {
    conditions.push('site_id = ?')
    bindings.push(options.siteId)
  }

  const staleRows = await db.prepare(`
    SELECT id, execution_id FROM seo_optimization_runs
    WHERE ${conditions.join(' AND ')}
  `).bind(...bindings).all<{ id: number; execution_id: number }>()
  const expiredRunIds = staleRows.results.map((r) => r.id)
  if (expiredRunIds.length === 0) return []

  const ts = now.toISOString()
  const statements = staleRows.results.flatMap((row) => [
    db.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, row.id),
    db.prepare(`
      UPDATE seo_url_tasks
      SET status = 'FAILED', current_step = 'FAILED_STALE_RUN', error_message = 'Đợt chạy bị timeout quá 2 giờ', updated_at = ?
      WHERE run_id = ? AND status IN ('QUEUED', 'RUNNING')
    `).bind(ts, row.id),
    db.prepare(`
      UPDATE automation_executions
      SET status = 'FAILED', completed_at = ?, error_details = 'SEO optimization run expired (>2h)', updated_at = ?
      WHERE id = ? AND status IN ('PENDING', 'RUNNING')
    `).bind(ts, ts, row.execution_id),
    db.prepare(`
      UPDATE automation_execution_queue
      SET status = 'FAILED', updated_at = ?
      WHERE execution_id = ? AND status IN ('PENDING', 'RUNNING')
    `).bind(ts, row.execution_id),
  ])
  await db.batch(statements)
  return expiredRunIds
}

export async function findActiveSeoRun(
  db: D1Database,
  optionsOrNow?: RunLockOptions | Date,
): Promise<{ id: number; started_at: string } | null> {
  const { siteId, now } = resolveRunLockOptions(optionsOrNow)
  await expireStaleSeoRuns(db, { siteId, now })

  const conditions = ["status = 'RUNNING'"]
  const bindings: unknown[] = []
  if (siteId !== undefined) {
    conditions.push('site_id = ?')
    bindings.push(siteId)
  }
  const stmt = db.prepare(`
    SELECT id, started_at FROM seo_optimization_runs
    WHERE ${conditions.join(' AND ')}
    ORDER BY id DESC
    LIMIT 1
  `)
  return (bindings.length > 0 ? stmt.bind(...bindings) : stmt).first<{ id: number; started_at: string }>()
}

export async function acquireRunLock(
  db: D1Database,
  currentRunId: number,
  optionsOrNow?: RunLockOptions | Date,
): Promise<{ acquired: boolean; expiredRunIds: number[] }> {
  const { siteId, now } = resolveRunLockOptions(optionsOrNow)
  const expiredRunIds = await expireStaleSeoRuns(db, { excludeRunId: currentRunId, siteId, now })

  const conditions = ["status = 'RUNNING'", 'id != ?']
  const bindings: unknown[] = [currentRunId]
  if (siteId !== undefined) {
    conditions.push('site_id = ?')
    bindings.push(siteId)
  }

  const otherActive = await db.prepare(`
    SELECT id FROM seo_optimization_runs
    WHERE ${conditions.join(' AND ')}
    LIMIT 1
  `).bind(...bindings).first<{ id: number }>()

  return { acquired: !otherActive, expiredRunIds }
}

export async function isRunCancelled(db: D1Database, runId: number): Promise<boolean> {
  const row = await db.prepare('SELECT status FROM seo_optimization_runs WHERE id = ?')
    .bind(runId)
    .first<{ status: string }>()
  return row?.status === 'CANCELLED'
}

export async function addSeoTaskLog(
  db: D1Database,
  taskId: number,
  level: 'INFO' | 'WARN' | 'ERROR',
  stepName: string,
  message: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await db.prepare(`
    INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(taskId, level, stepName, message, JSON.stringify(metadata), nowIso()).run()
}
