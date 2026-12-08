import { nowIso } from '../db'

export const STALE_RUN_TIMEOUT_MS = 2 * 60 * 60 * 1000

/**
 * Expires SEO optimization runs stuck in RUNNING longer than STALE_RUN_TIMEOUT_MS
 * along with their orphaned tasks, executions, and queue records.
 */
export async function expireStaleSeoRuns(
  db: D1Database,
  options: { excludeRunId?: number; now?: Date } = {},
): Promise<number[]> {
  const now = options.now ?? new Date()
  const cutoffIso = new Date(now.getTime() - STALE_RUN_TIMEOUT_MS).toISOString()

  const query = options.excludeRunId !== undefined
    ? db.prepare(`
        SELECT id, execution_id FROM seo_optimization_runs
        WHERE status = 'RUNNING' AND id != ? AND started_at < ?
      `).bind(options.excludeRunId, cutoffIso)
    : db.prepare(`
        SELECT id, execution_id FROM seo_optimization_runs
        WHERE status = 'RUNNING' AND started_at < ?
      `).bind(cutoffIso)

  const staleRows = await query.all<{ id: number; execution_id: number }>()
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
  now = new Date(),
): Promise<{ id: number; started_at: string } | null> {
  await expireStaleSeoRuns(db, { now })
  return db.prepare(`
    SELECT id, started_at FROM seo_optimization_runs
    WHERE status = 'RUNNING'
    ORDER BY id DESC
    LIMIT 1
  `).first<{ id: number; started_at: string }>()
}

export async function acquireRunLock(
  db: D1Database,
  currentRunId: number,
  now = new Date(),
): Promise<{ acquired: boolean; expiredRunIds: number[] }> {
  const expiredRunIds = await expireStaleSeoRuns(db, { excludeRunId: currentRunId, now })
  const otherActive = await db.prepare(`
    SELECT id FROM seo_optimization_runs
    WHERE status = 'RUNNING' AND id != ?
    LIMIT 1
  `).bind(currentRunId).first<{ id: number }>()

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
