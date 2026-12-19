import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../../lib/auth'
import { json, nowIso, parseId, serializeRow, serializeRows } from '../../lib/db'
import { readJson } from '../../lib/http'
import type { JsonRecord } from '../../lib/types'
import { applyTaskToWordPress, GuardrailViolationError } from '../apply'
import { findActiveSeoRun } from '../run-lock'
import { getSeoSiteById } from '../sites'
import {
  findActiveRunForSiteRecord,
  resolveTargetSite,
  resolveWordPressAdapterForSiteId,
  syncRunTaskCounters,
} from './helpers'

export const seoTaskRoutes = new Hono<AppEnv>()

seoTaskRoutes.get('/tasks/:id/logs', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })
  const rows = await context.env.DB.prepare(`
    SELECT * FROM seo_task_logs WHERE task_id = ? ORDER BY id ASC
  `).bind(id).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

seoTaskRoutes.post('/tasks/:id/approve', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })

  const taskMeta = await context.env.DB.prepare(`
    SELECT t.id, t.run_id, COALESCE(t.site_id, r.site_id) AS site_id
    FROM seo_url_tasks t
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE t.id = ?
  `).bind(id).first<{ id: number; run_id: number; site_id: number | null }>()
  if (!taskMeta) throw new HTTPException(404, { message: 'SEO task not found' })

  let body: JsonRecord = {}
  const contentType = context.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    body = await readJson(context)
  }

  const wpAdapter = await resolveWordPressAdapterForSiteId(context.env, taskMeta.site_id)
  try {
    const result = await applyTaskToWordPress(context.env, wpAdapter, {
      taskId: id,
      appliedBy: String(context.get('user').id),
      overrides: {
        seoTitle: typeof body.seoTitle === 'string' ? body.seoTitle : undefined,
        seoDescription: typeof body.seoDescription === 'string' ? body.seoDescription : undefined,
        applyFaq: typeof body.applyFaq === 'boolean' ? body.applyFaq : undefined,
        replaceExistingFaq: typeof body.replaceExistingFaq === 'boolean' ? body.replaceExistingFaq : undefined,
        faqHtml: typeof body.faqHtml === 'string' ? body.faqHtml : undefined,
      },
    })

    await syncRunTaskCounters(context.env.DB, taskMeta.run_id)

    return context.json(result)
  } catch (error) {
    if (error instanceof GuardrailViolationError) {
      return context.json({ message: error.message, guardrailIssues: error.issues }, 400)
    }
    throw error
  }
})

seoTaskRoutes.post('/tasks/:id/retry', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })

  const task = await context.env.DB.prepare(`
    SELECT t.id, t.run_id, COALESCE(t.site_id, r.site_id) AS site_id, t.status, r.execution_id
    FROM seo_url_tasks t
    JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE t.id = ?
  `).bind(id).first<{ id: number; run_id: number; site_id: number | null; status: string; execution_id: number }>()
  if (!task) throw new HTTPException(404, { message: 'SEO task not found' })
  if (task.status !== 'FAILED') {
    throw new HTTPException(400, { message: 'Chỉ có thể chạy lại các URL đang ở trạng thái FAILED' })
  }

  const targetSite = task.site_id !== null
    ? await getSeoSiteById(context.env.DB, task.site_id)
    : await resolveTargetSite(context.env, context.get('user').id)
  const activeRun = targetSite
    ? await findActiveRunForSiteRecord(context.env.DB, targetSite)
    : await findActiveSeoRun(context.env.DB, { siteId: task.site_id as number })
  if (activeRun) {
    throw new HTTPException(409, { message: `Đợt chạy SEO #${activeRun.id} đang hoạt động. Vui lòng đợi hoàn tất.` })
  }

  const ts = nowIso()
  const workflowInstanceId = `seo-retry-${task.id}-${Date.now()}`
  await context.env.DB.batch([
    context.env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = 'RUNNING', workflow_instance_id = ?, started_at = ?, finished_at = NULL
      WHERE id = ?
    `).bind(workflowInstanceId, ts, task.run_id),
    context.env.DB.prepare(`
      UPDATE automation_executions
      SET status = 'RUNNING', completed_at = NULL, updated_at = ?
      WHERE id = ?
    `).bind(ts, task.execution_id),
    context.env.DB.prepare(`
      UPDATE seo_url_tasks SET status = 'QUEUED', current_step = 'QUEUED', error_message = NULL, updated_at = ? WHERE id = ?
    `).bind(ts, task.id),
  ])

  try {
    await context.env.SEO_OPT_WORKFLOW.create({
      id: workflowInstanceId,
      params: {
        executionId: task.execution_id,
        runId: task.run_id,
        retryTaskId: task.id,
      },
    })
  } catch (workflowError) {
    const failTs = nowIso()
    const errMsg = workflowError instanceof Error ? workflowError.message : String(workflowError)
    await context.env.DB.batch([
      context.env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(failTs, task.run_id),
      context.env.DB.prepare(`UPDATE seo_url_tasks SET status = 'FAILED', current_step = 'FAILED', error_message = ?, updated_at = ? WHERE id = ?`).bind(errMsg.slice(0, 500), failTs, task.id),
      context.env.DB.prepare(`UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ? WHERE id = ?`).bind(failTs, errMsg.slice(0, 500), failTs, task.execution_id),
    ])
    throw workflowError
  }

  return context.json({ taskId: task.id, runId: task.run_id, workflowInstanceId }, 202)
})

seoTaskRoutes.post('/tasks/:id/reject', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid task id' })
  const task = await context.env.DB.prepare('SELECT id, run_id, status FROM seo_url_tasks WHERE id = ?')
    .bind(id).first<{ id: number; run_id: number; status: string }>()
  if (!task) throw new HTTPException(404, { message: 'SEO task not found' })
  if (task.status === 'APPLIED') {
    throw new HTTPException(400, { message: 'Task đã được áp dụng, hãy dùng Rollback thay vì Reject' })
  }
  const timestamp = nowIso()
  const updated = await context.env.DB.prepare(`
    UPDATE seo_url_tasks SET status = 'SKIPPED', current_step = 'REJECTED_BY_USER', updated_at = ?
    WHERE id = ? RETURNING *
  `).bind(timestamp, id).first<Record<string, unknown>>()
  await context.env.DB.prepare(`
    INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
    VALUES (?, 'INFO', 'reject', 'Người dùng đã bỏ qua đề xuất này', ?, ?)
  `).bind(id, json({ userId: context.get('user').id }), timestamp).run()
  await syncRunTaskCounters(context.env.DB, task.run_id)
  return context.json(serializeRow(updated!))
})
