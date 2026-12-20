import { json, nowIso } from '../lib/db'
import {
  createInitialRunProgress,
  getSeoRunStepLabel,
  SEO_RUN_STEP_DEFINITIONS,
  type SeoRunGscPeriod,
  type SeoRunMode,
  type SeoRunProgress,
  type SeoRunStepItem,
  type SeoRunStepKey,
  type SeoRunStepStatus,
} from './types'

export interface RunProgressFallbackInput {
  status: string
  mode: SeoRunMode | string
  totalUrls: number
  processedUrls: number
  appliedUrls: number
  pendingApprovalUrls: number
  failedUrls: number
  notifiedAt: string | null
  startedAt: string
  finishedAt: string | null
  errorDetails: string | null
}

export function parseOutputSummaryObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {}
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      return {}
    }
  }
  return {}
}

function isValidProgress(value: unknown): value is SeoRunProgress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const obj = value as Record<string, unknown>
  return typeof obj.currentStep === 'string' && Array.isArray(obj.steps) && obj.steps.length > 0
}

export function buildFallbackRunProgress(run: RunProgressFallbackInput): SeoRunProgress {
  const isRunning = run.status === 'RUNNING'
  const isFailed = run.status === 'FAILED'
  const isCancelled = run.status === 'CANCELLED'
  const isSyncOnly = run.mode === 'SYNC_ONLY'

  const steps: SeoRunStepItem[] = SEO_RUN_STEP_DEFINITIONS.map((def) => {
    if (isCancelled) {
      if (def.key === 'INIT') {
        return { key: def.key, label: def.label, status: 'COMPLETED', startedAt: run.startedAt, finishedAt: run.startedAt, summary: null }
      }
      if (def.key === 'SYNC_GSC') {
        return {
          key: def.key,
          label: def.label,
          status: run.totalUrls > 0 ? 'COMPLETED' : 'FAILED',
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          summary: run.totalUrls > 0 ? `Đã chọn ${run.totalUrls} URL` : (run.errorDetails || 'Đã dừng bởi người dùng'),
        }
      }
      if (def.key === 'AUX_SYNC') {
        return {
          key: def.key,
          label: def.label,
          status: run.totalUrls > 0 ? 'COMPLETED' : 'SKIPPED',
          startedAt: null,
          finishedAt: run.finishedAt,
          summary: null,
        }
      }
      if (def.key === 'PROCESS_URLS') {
        return {
          key: def.key,
          label: def.label,
          status: run.totalUrls > 0 ? 'FAILED' : 'SKIPPED',
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          summary: run.totalUrls > 0
            ? `Đã dừng bởi người dùng (${run.processedUrls}/${run.totalUrls} URL)`
            : 'Đã dừng bởi người dùng',
        }
      }
      return { key: def.key, label: def.label, status: 'SKIPPED', startedAt: null, finishedAt: run.finishedAt, summary: 'Bỏ qua do đã dừng' }
    }

    if (isRunning) {
      if (def.key === 'INIT') {
        return { key: def.key, label: def.label, status: 'COMPLETED', startedAt: run.startedAt, finishedAt: run.startedAt, summary: 'Đợt chạy đã khởi động' }
      }
      if (def.key === 'SYNC_GSC') {
        return {
          key: def.key,
          label: def.label,
          status: run.totalUrls > 0 ? 'COMPLETED' : 'RUNNING',
          startedAt: run.startedAt,
          finishedAt: run.totalUrls > 0 ? run.startedAt : null,
          summary: run.totalUrls > 0 ? `Đã chọn ${run.totalUrls} URL cần tối ưu` : 'Đang đồng bộ dữ liệu Google Search Console…',
        }
      }
      if (def.key === 'AUX_SYNC') {
        return {
          key: def.key,
          label: def.label,
          status: run.totalUrls > 0 ? 'COMPLETED' : 'PENDING',
          startedAt: null,
          finishedAt: null,
          summary: null,
        }
      }
      if (def.key === 'PROCESS_URLS') {
        return {
          key: def.key,
          label: def.label,
          status: run.totalUrls > 0 ? 'RUNNING' : 'PENDING',
          startedAt: run.totalUrls > 0 ? run.startedAt : null,
          finishedAt: null,
          summary: run.totalUrls > 0 ? `Đã xử lý ${run.processedUrls}/${run.totalUrls} URL` : null,
        }
      }
      return { key: def.key, label: def.label, status: 'PENDING', startedAt: null, finishedAt: null, summary: null }
    }

    if (isFailed) {
      if (def.key === 'INIT') {
        return { key: def.key, label: def.label, status: 'COMPLETED', startedAt: run.startedAt, finishedAt: run.startedAt, summary: null }
      }
      if (def.key === 'SYNC_GSC') {
        return {
          key: def.key,
          label: def.label,
          status: 'FAILED',
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          summary: run.errorDetails || 'Đợt chạy gặp lỗi trong quá trình xử lý',
        }
      }
      return { key: def.key, label: def.label, status: 'PENDING', startedAt: null, finishedAt: null, summary: null }
    }

    // COMPLETED or PARTIAL_FAILED
    if (def.key === 'PROCESS_URLS') {
      if (isSyncOnly || run.totalUrls === 0) {
        return {
          key: def.key,
          label: def.label,
          status: 'SKIPPED',
          startedAt: null,
          finishedAt: null,
          summary: isSyncOnly ? 'Bỏ qua (chế độ chỉ đồng bộ GSC)' : 'Không có URL nào cần tối ưu trong đợt này',
        }
      }
      return {
        key: def.key,
        label: def.label,
        status: run.failedUrls > 0 && run.appliedUrls === 0 && run.pendingApprovalUrls === 0 ? 'FAILED' : 'COMPLETED',
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        summary: `Hoàn tất ${run.processedUrls}/${run.totalUrls} URL (${run.appliedUrls} áp dụng, ${run.pendingApprovalUrls} chờ duyệt, ${run.failedUrls} lỗi)`,
      }
    }
    if (def.key === 'FINALIZE') {
      return {
        key: def.key,
        label: def.label,
        status: 'COMPLETED',
        startedAt: run.finishedAt,
        finishedAt: run.finishedAt,
        summary: run.notifiedAt ? 'Đã tổng kết & gửi thông báo Zalo OA' : 'Đã tổng kết đợt chạy',
      }
    }
    return {
      key: def.key,
      label: def.label,
      status: 'COMPLETED',
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      summary: null,
    }
  })

  const active = steps.find((s) => s.status === 'RUNNING')
    ?? steps.find((s) => s.status === 'FAILED')
    ?? steps[steps.length - 1]

  return {
    currentStep: active.key,
    currentStepLabel: active.label,
    steps,
  }
}

export function extractRunProgress(outputSummaryRaw: unknown, fallback: RunProgressFallbackInput): SeoRunProgress {
  const obj = parseOutputSummaryObject(outputSummaryRaw)
  if (isValidProgress(obj.progress)) {
    return obj.progress
  }
  return buildFallbackRunProgress(fallback)
}

export function enrichLiveRunProgress(
  progress: SeoRunProgress,
  runStatus: string,
  tasks: Array<{ url?: unknown; status?: unknown; currentStep?: unknown }>,
): SeoRunProgress {
  if (runStatus !== 'RUNNING' || tasks.length === 0) return progress

  const processed = tasks.filter((t) => t.status !== 'QUEUED' && t.status !== 'RUNNING').length
  const runningTask = tasks.find((t) => t.status === 'RUNNING')
  const runningHint = runningTask
    ? ` · Đang chạy: ${String(runningTask.currentStep || 'RUNNING')} (${String(runningTask.url || '').replace(/^https?:\/\//, '').slice(0, 48)})`
    : ''

  const steps = progress.steps.map((step) => {
    if (step.key !== 'PROCESS_URLS') return step
    return {
      ...step,
      status: 'RUNNING' as SeoRunStepStatus,
      summary: `Đã xử lý ${processed}/${tasks.length} URL${runningHint}`,
    }
  })

  return {
    ...progress,
    currentStep: 'PROCESS_URLS',
    currentStepLabel: getSeoRunStepLabel('PROCESS_URLS'),
    steps,
  }
}

export async function updateRunStepProgress(
  db: D1Database,
  executionId: number,
  options: {
    currentStep: SeoRunStepKey
    updates: Partial<Record<SeoRunStepKey, { status: SeoRunStepStatus; summary?: string | null }>>
    gscPeriod?: SeoRunGscPeriod
  },
): Promise<SeoRunProgress> {
  const row = await db.prepare('SELECT output_summary FROM automation_executions WHERE id = ?')
    .bind(executionId)
    .first<{ output_summary: string | null }>()
  const existing = parseOutputSummaryObject(row?.output_summary)
  const ts = nowIso()

  const base: SeoRunProgress = isValidProgress(existing.progress)
    ? existing.progress
    : createInitialRunProgress(ts)

  const steps: SeoRunStepItem[] = base.steps.map((item) => {
    const patch = options.updates[item.key]
    if (!patch) return item
    const nextStartedAt = patch.status === 'RUNNING'
      ? (item.startedAt ?? ts)
      : (patch.status === 'COMPLETED' || patch.status === 'FAILED')
        ? (item.startedAt ?? ts)
        : item.startedAt
    const nextFinishedAt = patch.status === 'COMPLETED' || patch.status === 'FAILED' || patch.status === 'SKIPPED'
      ? ts
      : patch.status === 'RUNNING'
        ? null
        : item.finishedAt
    return {
      ...item,
      status: patch.status,
      startedAt: nextStartedAt,
      finishedAt: nextFinishedAt,
      summary: patch.summary !== undefined ? patch.summary : item.summary,
    }
  })

  const nextProgress: SeoRunProgress = {
    currentStep: options.currentStep,
    currentStepLabel: getSeoRunStepLabel(options.currentStep),
    steps,
    gscPeriod: options.gscPeriod ?? base.gscPeriod,
  }

  await db.prepare(`
    UPDATE automation_executions SET output_summary = ?, updated_at = ? WHERE id = ?
  `).bind(json({ ...existing, progress: nextProgress }), ts, executionId).run()

  return nextProgress
}

export async function markActiveRunStepFailed(
  db: D1Database,
  executionId: number,
  errorMessage: string,
): Promise<void> {
  const row = await db.prepare('SELECT output_summary FROM automation_executions WHERE id = ?')
    .bind(executionId)
    .first<{ output_summary: string | null }>()
  const existing = parseOutputSummaryObject(row?.output_summary)
  const ts = nowIso()
  const base: SeoRunProgress = isValidProgress(existing.progress)
    ? existing.progress
    : createInitialRunProgress(ts)

  const targetKey = base.steps.find((s) => s.status === 'RUNNING')?.key ?? base.currentStep
  await updateRunStepProgress(db, executionId, {
    currentStep: targetKey,
    updates: {
      [targetKey]: {
        status: 'FAILED',
        summary: errorMessage.slice(0, 300),
      },
    },
  })
}

export async function markActiveRunStepCancelled(
  db: D1Database,
  executionId: number,
  reason: string,
): Promise<void> {
  const row = await db.prepare('SELECT output_summary FROM automation_executions WHERE id = ?')
    .bind(executionId)
    .first<{ output_summary: string | null }>()
  const existing = parseOutputSummaryObject(row?.output_summary)
  const ts = nowIso()
  const base: SeoRunProgress = isValidProgress(existing.progress)
    ? existing.progress
    : createInitialRunProgress(ts)

  const targetKey = base.steps.find((s) => s.status === 'RUNNING')?.key ?? base.currentStep
  const updates: Partial<Record<SeoRunStepKey, { status: SeoRunStepStatus; summary?: string | null }>> = {}
  for (const step of base.steps) {
    if (step.key === targetKey) {
      updates[step.key] = { status: 'FAILED', summary: reason.slice(0, 300) }
    } else if (step.status === 'PENDING') {
      updates[step.key] = { status: 'SKIPPED', summary: 'Bỏ qua do người dùng đã dừng đợt chạy' }
    }
  }
  await updateRunStepProgress(db, executionId, {
    currentStep: targetKey,
    updates,
  })
}

export interface RunTaskSummary {
  totalUrls: number
  processed: number
  applied: number
  pendingApproval: number
  skipped: number
  failed: number
  totalTokens: number
}

export function summarizeRunTaskRows(
  rows: ReadonlyArray<{
    status?: unknown
    tokenUsageJson?: unknown
    tokenUsage?: unknown
    token_usage_json?: string | null
  }>,
): RunTaskSummary {
  let processed = 0
  let applied = 0
  let pendingApproval = 0
  let skipped = 0
  let failed = 0
  let totalTokens = 0

  for (const row of rows) {
    const st = String(row.status || '')
    if (st !== 'QUEUED' && st !== 'RUNNING') processed += 1
    if (st === 'APPLIED') applied += 1
    if (st === 'PENDING_APPROVAL' || st === 'NEEDS_REVIEW' || st === 'DRY_RUN_READY') pendingApproval += 1
    if (st === 'SKIPPED') skipped += 1
    if (st === 'FAILED') failed += 1

    const rawUsage = row.tokenUsageJson ?? row.tokenUsage ?? row.token_usage_json
    if (typeof rawUsage === 'string' && rawUsage) {
      try {
        const parsed = JSON.parse(rawUsage) as { totalTokens?: number }
        totalTokens += Number(parsed.totalTokens || 0)
      } catch {
        // ignore invalid token JSON
      }
    } else if (rawUsage && typeof rawUsage === 'object') {
      totalTokens += Number((rawUsage as { totalTokens?: number }).totalTokens || 0)
    }
  }

  return {
    totalUrls: rows.length,
    processed,
    applied,
    pendingApproval,
    skipped,
    failed,
    totalTokens,
  }
}
