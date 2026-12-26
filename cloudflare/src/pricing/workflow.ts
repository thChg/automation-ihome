import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { json, nowIso } from '../lib/db'
import type { CloudflareEnv } from '../lib/types'
import { scanTrackedProduct } from './service'

export interface PriceMonitorWorkflowParams {
  siteId: number
  trigger: 'SCHEDULED' | 'MANUAL'
}

export interface PriceMonitorRunSummary {
  total: number
  scanned: number
  failed: number
  alertsCreated: number
  trigger: 'SCHEDULED' | 'MANUAL'
  finishedAt: string
}

interface StepRunner {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>
}

export async function runPriceMonitorForSite(
  env: CloudflareEnv,
  step: StepRunner,
  params: PriceMonitorWorkflowParams,
): Promise<PriceMonitorRunSummary> {
  const maxRow = await env.DB.prepare(
    'SELECT max_products_per_run FROM price_monitor_schedules WHERE site_id = ? LIMIT 1',
  )
    .bind(params.siteId)
    .first<{ max_products_per_run: number }>()
  const maxProducts = Math.max(1, Math.min(100, Number(maxRow?.max_products_per_run ?? 30)))

  const targets = await step.do(`load-monitored-products-${params.siteId}`, async () => {
    const res = await env.DB.prepare(
      `SELECT id FROM price_tracked_products
       WHERE site_id = ? AND monitor_enabled = 1
       ORDER BY COALESCE(last_scanned_at, '1970-01-01') ASC, id ASC
       LIMIT ?`,
    )
      .bind(params.siteId, maxProducts)
      .all<{ id: number }>()
    return res.results.map((r) => Number(r.id))
  })

  let scanned = 0
  let failed = 0
  let alertsCreated = 0

  for (const productId of targets) {
    const outcome = await step.do(`scan-tracked-${productId}`, async () => {
      try {
        const res = await scanTrackedProduct(env, productId, {
          scanMode: 'SHOPPING_ONLY',
          triggerType: params.trigger,
        })
        return { ok: true as const, alertCreated: res.alertCreated }
      } catch {
        return { ok: false as const, alertCreated: false }
      }
    })
    if (outcome.ok) {
      scanned += 1
      if (outcome.alertCreated) alertsCreated += 1
    } else {
      failed += 1
    }
  }

  const finishedAt = nowIso()
  const summary: PriceMonitorRunSummary = {
    total: targets.length,
    scanned,
    failed,
    alertsCreated,
    trigger: params.trigger,
    finishedAt,
  }
  const status =
    targets.length === 0
      ? 'SUCCESS'
      : failed === 0
        ? 'SUCCESS'
        : scanned > 0
          ? 'PARTIAL'
          : 'FAILED'

  await step.do(`record-monitor-summary-${params.siteId}`, async () => {
    await env.DB.prepare(
      `INSERT INTO price_monitor_schedules (
         site_id, enabled, cron_expression, timezone, last_run_at, last_run_status, last_run_summary_json, updated_at
       ) VALUES (?, 0, '0 8 * * *', 'Asia/Ho_Chi_Minh', ?, ?, ?, ?)
       ON CONFLICT(site_id) DO UPDATE SET
         last_run_at = excluded.last_run_at,
         last_run_status = excluded.last_run_status,
         last_run_summary_json = excluded.last_run_summary_json,
         updated_at = excluded.updated_at`,
    )
      .bind(params.siteId, finishedAt, status, json(summary), finishedAt)
      .run()
  })

  return summary
}

export class PriceMonitorWorkflow extends WorkflowEntrypoint<
  CloudflareEnv,
  PriceMonitorWorkflowParams
> {
  override async run(
    event: WorkflowEvent<PriceMonitorWorkflowParams>,
    step: WorkflowStep,
  ): Promise<PriceMonitorRunSummary> {
    return runPriceMonitorForSite(this.env, step, event.payload)
  }
}
