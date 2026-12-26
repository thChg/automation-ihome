import { calculateNextExecution } from '../lib/schedule'
import { dispatchExecution } from '../integrations/queue'
import { dispatchDuePriceMonitors } from '../pricing/schedule'
import type { CloudflareEnv } from '../lib/types'

interface DueJob {
  id: number
  job_type: string
  job_config: string
  schedule_type: string
  cron_expression: string | null
  timezone: string
  schedule_config: string
  next_execution_at: string
}

export async function runScheduler(env: CloudflareEnv, scheduledTime = new Date()): Promise<void> {
  const now = scheduledTime.toISOString()
  const due = await env.DB.prepare(`
    SELECT id, job_type, job_config, schedule_type, cron_expression, timezone, schedule_config, next_execution_at
    FROM automation_jobs
    WHERE status = 'ACTIVE' AND next_execution_at <= ?
    ORDER BY next_execution_at, id
    LIMIT 100
  `).bind(now).all<DueJob>()

  for (const job of due.results) {
    const scheduledFor = new Date(job.next_execution_at)
    const nextExecutionAt = calculateNextExecution({
      scheduleType: job.schedule_type,
      cronExpression: job.cron_expression,
      timezone: job.timezone,
      scheduleConfig: JSON.parse(job.schedule_config) as Record<string, unknown>,
    }, scheduledFor)
    const executionId = `scheduled-${job.id}-${scheduledFor.getTime()}`
    const timestamp = now

    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO automation_executions
          (execution_id, job_id, status, trigger_type, input_snapshot, created_at, updated_at)
        VALUES (?, ?, 'PENDING', 'SCHEDULED', ?, ?, ?)
        ON CONFLICT(execution_id) DO NOTHING
      `).bind(executionId, job.id, job.job_config, timestamp, timestamp),
      env.DB.prepare(`
        INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key, created_at, updated_at)
        SELECT id, 'PENDING', ?, ?, ?, ? FROM automation_executions WHERE execution_id = ?
        ON CONFLICT(idempotency_key) DO NOTHING
      `).bind(timestamp, executionId, timestamp, timestamp, executionId),
      env.DB.prepare(`
        UPDATE automation_jobs
        SET last_execution_at = ?, next_execution_at = ?, updated_at = ?
        WHERE id = ? AND status = 'ACTIVE' AND next_execution_at = ?
      `).bind(timestamp, nextExecutionAt, timestamp, job.id, job.next_execution_at),
    ])
  }

  const pending = await env.DB.prepare(`
    SELECT e.id FROM automation_execution_queue q
    JOIN automation_executions e ON e.id = q.execution_id
    WHERE q.status = 'PENDING'
    ORDER BY q.available_at
    LIMIT 100
  `).all<{ id: number }>()
  for (const execution of pending.results) {
    await dispatchExecution(env, execution.id)
  }

  await dispatchDuePriceMonitors(env, scheduledTime)
}
