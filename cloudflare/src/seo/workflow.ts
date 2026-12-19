import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { json, nowIso } from '../lib/db'
import { compileSeoAuditPrompt } from '../skills/compiler'
import { assertWithinHardSkillLimit, resolveSkillBundle, toAppliedSkillSnapshots } from '../skills/resolver'
import type { AppliedSkillSnapshot, CompiledPromptResult } from '../skills/types'
import type { CloudflareEnv } from '../lib/types'
import { sendZaloRunSummary } from './apply'
import { computeGscPeriods, fetchGscPageMetrics } from './gsc'
import { evaluatePending28DayImpacts } from './impact'
import { extractRunProgress, markActiveRunStepFailed, parseOutputSummaryObject, summarizeRunTaskRows, updateRunStepProgress } from './progress'
import { acquireRunLock, isRunCancelled, STALE_RUN_TIMEOUT_MS } from './run-lock'
import { recordTrackedArticle, syncDraftTrackedArticles } from './tracked-articles'
import type { SeoWorkflowParams } from './types'
import {
  DEFAULT_GENERIC_BRAND_PROFILE,
  defaultGetGoogleToken,
  loadExecutionAndRun,
  processSingleUrlTask,
  resolveWpAdapter,
  syncGscAndCreateTasks,
  WP_RETRY_OPTIONS,
  type WorkflowDeps,
} from './workflow-helpers'

export { acquireRunLock, evaluatePending28DayImpacts, processSingleUrlTask, recordTrackedArticle, STALE_RUN_TIMEOUT_MS, syncDraftTrackedArticles }
export type { WorkflowDeps }
async function refreshRunCountersAndFinalize(
  env: CloudflareEnv,
  executionId: number,
  runId: number,
  appliedSkills?: AppliedSkillSnapshot[],
) {
  if (await isRunCancelled(env.DB, runId)) {
    return {
      status: 'CANCELLED' as const,
      totalUrls: 0,
      processed: 0,
      applied: 0,
      pendingApproval: 0,
      skipped: 0,
      failed: 0,
      totalTokens: 0,
    }
  }

  const rows = await env.DB.prepare(`
    SELECT status, token_usage_json FROM seo_url_tasks WHERE run_id = ?
  `).bind(runId).all<{ status: string; token_usage_json: string | null }>()

  const summary = summarizeRunTaskRows(rows.results)
  const finalStatus: 'COMPLETED' | 'PARTIAL_FAILED' = summary.failed > 0 ? 'PARTIAL_FAILED' : 'COMPLETED'
  const ts = nowIso()

  const execRow = await env.DB.prepare('SELECT output_summary FROM automation_executions WHERE id = ?')
    .bind(executionId)
    .first<{ output_summary: string | null }>()
  const runMeta = await env.DB.prepare('SELECT mode, started_at, notified_at FROM seo_optimization_runs WHERE id = ?')
    .bind(runId)
    .first<{ mode: string; started_at: string; notified_at: string | null }>()
  const existingSummary = parseOutputSummaryObject(execRow?.output_summary)
  const existingProgress = extractRunProgress(existingSummary, {
    status: finalStatus,
    mode: runMeta?.mode || 'SYNC_AND_OPTIMIZE',
    totalUrls: summary.totalUrls,
    processedUrls: summary.processed,
    appliedUrls: summary.applied,
    pendingApprovalUrls: summary.pendingApproval,
    failedUrls: summary.failed,
    notifiedAt: runMeta?.notified_at ?? null,
    startedAt: runMeta?.started_at || ts,
    finishedAt: ts,
    errorDetails: null,
  })

  const finalSteps = existingProgress.steps.map((stepItem) => {
    if (stepItem.key === 'PROCESS_URLS' && summary.totalUrls > 0) {
      return {
        ...stepItem,
        status: (summary.failed > 0 && summary.applied === 0 && summary.pendingApproval === 0 ? 'FAILED' : 'COMPLETED') as 'FAILED' | 'COMPLETED',
        startedAt: stepItem.startedAt ?? ts,
        finishedAt: ts,
        summary: `Hoàn tất ${summary.processed}/${summary.totalUrls} URL (${summary.applied} áp dụng · ${summary.pendingApproval} chờ duyệt · ${summary.skipped} bỏ qua · ${summary.failed} lỗi)`,
      }
    }
    if (stepItem.key === 'FINALIZE') {
      return {
        ...stepItem,
        status: 'COMPLETED' as const,
        startedAt: stepItem.startedAt ?? ts,
        finishedAt: ts,
        summary: summary.totalUrls > 0
          ? `Đã chốt kết quả: ${summary.applied} áp dụng · ${summary.pendingApproval} chờ duyệt · ${summary.failed} lỗi · ${summary.totalTokens.toLocaleString('en-US')} tokens`
          : 'Đã chốt kết quả đồng bộ (0 URL tối ưu)',
      }
    }
    return stepItem
  })

  const finalProgress = {
    ...existingProgress,
    currentStep: 'FINALIZE' as const,
    currentStepLabel: 'Tổng kết & Thông báo Zalo',
    steps: finalSteps,
  }

  await env.DB.batch([
    env.DB.prepare(`
      UPDATE seo_optimization_runs
      SET status = ?, total_urls = ?, processed_urls = ?, applied_urls = ?,
          pending_approval_urls = ?, skipped_urls = ?, failed_urls = ?,
          total_tokens = ?, finished_at = ?
      WHERE id = ?
    `).bind(
      finalStatus,
      summary.totalUrls,
      summary.processed,
      summary.applied,
      summary.pendingApproval,
      summary.skipped,
      summary.failed,
      summary.totalTokens,
      ts,
      runId,
    ),
    env.DB.prepare(`
      UPDATE automation_executions
      SET status = ?, completed_at = ?, output_summary = ?, error_details = ?, updated_at = ?
      WHERE id = ?
    `).bind(
      summary.failed > 0 && summary.applied === 0 && summary.pendingApproval === 0 && summary.totalUrls > 0 ? 'FAILED' : 'SUCCESS',
      ts,
      json({
        ...existingSummary,
        runId,
        ...summary,
        progress: finalProgress,
        appliedSkills: appliedSkills ?? (Array.isArray(existingSummary.appliedSkills) ? existingSummary.appliedSkills : []),
      }),
      summary.failed > 0 ? `${summary.failed} URL thất bại trong đợt chạy SEO` : null,
      ts,
      executionId,
    ),
    env.DB.prepare(`
      UPDATE automation_execution_queue SET status = ?, updated_at = ? WHERE execution_id = ?
    `).bind('COMPLETED', ts, executionId),
  ])

  return { status: finalStatus, ...summary }
}

export async function executeSeoOptimizationRun(
  env: CloudflareEnv,
  params: SeoWorkflowParams,
  step: WorkflowStep,
  deps: WorkflowDeps = {},
): Promise<void> {
  const ctx = await step.do('load-execution-and-run', () => loadExecutionAndRun(env, params))
  const lock = await step.do('acquire-run-lock', () =>
    acquireRunLock(env.DB, ctx.runId, {
      siteId: ctx.siteId ?? undefined,
      now: deps.now ? deps.now() : new Date(),
    }),
  )
  if (!lock.acquired) {
    const ts = nowIso()
    await step.do('mark-lock-conflict', async () => {
      await markActiveRunStepFailed(env.DB, ctx.executionId, 'Bỏ qua vì đang có một đợt chạy SEO khác hoạt động')
      await env.DB.batch([
        env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, ctx.runId),
        env.DB.prepare(`
          UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ?
          WHERE id = ?
        `).bind(ts, 'Skipped because another SEO optimization run is currently RUNNING', ts, ctx.executionId),
        env.DB.prepare(`UPDATE automation_execution_queue SET status = 'FAILED', updated_at = ? WHERE execution_id = ?`).bind(ts, ctx.executionId),
      ])
    })
    return
  }

  await step.do('mark-execution-running', async () => {
    const ts = nowIso()
    await env.DB.prepare(`
      UPDATE automation_executions SET status = 'RUNNING', started_at = COALESCE(started_at, ?), updated_at = ?
      WHERE id = ?
    `).bind(ts, ts, ctx.executionId).run()
    if (params.retryTaskId) {
      await updateRunStepProgress(env.DB, ctx.executionId, {
        currentStep: 'PROCESS_URLS',
        updates: {
          INIT: { status: 'COMPLETED', summary: `Thử lại Task #${params.retryTaskId}` },
          SYNC_GSC: { status: 'SKIPPED', summary: 'Giữ nguyên dữ liệu GSC từ đợt gốc' },
          AUX_SYNC: { status: 'SKIPPED', summary: 'Bỏ qua khi thử lại từng URL' },
          PROCESS_URLS: { status: 'RUNNING', summary: `Đang chạy lại Task #${params.retryTaskId}…` },
        },
      })
    } else {
      await updateRunStepProgress(env.DB, ctx.executionId, {
        currentStep: 'SYNC_GSC',
        updates: {
          INIT: { status: 'COMPLETED', summary: `Đã khởi động Workflow (${ctx.config.mode === 'SYNC_ONLY' ? 'Chỉ đồng bộ GSC' : ctx.config.dryRun ? 'Dry-Run' : 'Live'})` },
          SYNC_GSC: { status: 'RUNNING', summary: 'Đang gọi Google Search Console API để tải dữ liệu 112 ngày & danh sách URL…' },
        },
      })
    }
  })

  try {
    let taskIds: number[] = []
    let periods = computeGscPeriods(deps.now ? deps.now() : new Date())

    if (params.retryTaskId) {
      taskIds = [params.retryTaskId]
    } else {
      const synced = await step.do('gsc-sync-and-filter', WP_RETRY_OPTIONS, () =>
        syncGscAndCreateTasks(env, ctx.executionId, ctx.runId, ctx.config, deps, ctx.site),
      )
      taskIds = synced.taskIds
      periods = { ...periods, currentStart: synced.currentStart, currentEnd: synced.currentEnd }

      const draftStats = await step.do('resolve-draft-tracked-articles', async () => {
        try {
          const draftCount = await env.DB.prepare(`
            SELECT COUNT(*) AS cnt FROM seo_tracked_articles
            WHERE (? IS NULL OR site_id = ?) AND wp_status != 'publish' AND wp_status != 'trash'
          `).bind(ctx.siteId, ctx.siteId).first<{ cnt: number }>()
          if (Number(draftCount?.cnt || 0) === 0) return { checked: 0, promoted: 0 }
          const wpAdapter = await resolveWpAdapter(env, deps, ctx.siteId)
          return await syncDraftTrackedArticles(env.DB, wpAdapter, 10, ctx.siteId ?? undefined)
        } catch {
          return { checked: 0, promoted: 0 }
        }
      })

      let impactStats = { evaluated: 0, improved: 0, declined: 0, noChange: 0 }
      if (ctx.config.siteUrl) {
        impactStats = await step.do('evaluate-28d-impacts', async () => {
          try {
            const token = await (deps.getGoogleToken || defaultGetGoogleToken)(env)
            return await evaluatePending28DayImpacts(
              env.DB,
              token,
              ctx.config.siteUrl,
              deps.now ? deps.now() : new Date(),
              deps.fetchPageMetrics || fetchGscPageMetrics,
              ctx.siteId ?? undefined,
            )
          } catch {
            return { evaluated: 0, improved: 0, declined: 0, noChange: 0 }
          }
        })
      }

      await step.do('update-aux-progress', async () => {
        const auxSummary = `Kiểm tra ${draftStats.checked} bài nháp (${draftStats.promoted} đã xuất bản) · Đánh giá ${impactStats.evaluated} lịch sử đủ 28d`
        if (taskIds.length > 0) {
          await updateRunStepProgress(env.DB, ctx.executionId, {
            currentStep: 'PROCESS_URLS',
            updates: {
              AUX_SYNC: { status: 'COMPLETED', summary: auxSummary },
              PROCESS_URLS: { status: 'RUNNING', summary: `Đang bắt đầu phân tích 0/${taskIds.length} URL…` },
            },
          })
        } else {
          await updateRunStepProgress(env.DB, ctx.executionId, {
            currentStep: 'FINALIZE',
            updates: {
              AUX_SYNC: { status: 'COMPLETED', summary: auxSummary },
              PROCESS_URLS: {
                status: 'SKIPPED',
                summary: ctx.config.mode === 'SYNC_ONLY'
                  ? 'Bỏ qua (chế độ chỉ đồng bộ GSC)'
                  : 'Không có URL nào cần tối ưu trong đợt này',
              },
              FINALIZE: { status: 'RUNNING', summary: 'Đang tổng kết đợt chạy…' },
            },
          })
        }
      })
    }

    let compiledPrompt: CompiledPromptResult | undefined
    let appliedSkills: AppliedSkillSnapshot[] = []

    if (taskIds.length > 0) {
      if (await isRunCancelled(env.DB, ctx.runId)) return

      const wpPreflight = await step.do('preflight-wordpress', async () => {
        try {
          await resolveWpAdapter(env, deps, ctx.siteId)
          return { ok: true as const }
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : String(err)
          const friendly = rawMsg.includes('WordPress integration is not connected')
            ? 'Chưa kết nối WordPress. Vui lòng vào Cấu hình → WordPress để kết nối trước khi chạy phân tích & tối ưu.'
            : rawMsg
          const ts = nowIso()
          await env.DB.prepare(`
            UPDATE seo_url_tasks
            SET status = 'SKIPPED', current_step = 'SKIPPED_NO_WP', error_message = ?, updated_at = ?
            WHERE run_id = ? AND status IN ('QUEUED', 'RUNNING')
          `).bind(friendly.slice(0, 500), ts, ctx.runId).run()
          return { ok: false as const, error: friendly }
        }
      })
      if (!wpPreflight.ok) {
        throw new Error(wpPreflight.error)
      }

      const resolvedSkills = await step.do('resolve-seo-skills', async () => {
        const bundle = await resolveSkillBundle(env.DB, {
          taskType: 'SEO_AUDIT_OPTIMIZE',
          siteId: ctx.siteId,
          override: ctx.config.skillOverride,
        })
        assertWithinHardSkillLimit(bundle)
        const compiled = compileSeoAuditPrompt(
          ctx.site?.brandProfile ?? DEFAULT_GENERIC_BRAND_PROFILE,
          bundle,
        )
        const snapshots = toAppliedSkillSnapshots(bundle)

        const execRow = await env.DB.prepare('SELECT output_summary FROM automation_executions WHERE id = ?')
          .bind(ctx.executionId)
          .first<{ output_summary: string | null }>()
        const existingSummary = parseOutputSummaryObject(execRow?.output_summary)
        await env.DB.prepare(`
          UPDATE automation_executions SET output_summary = ?, updated_at = ? WHERE id = ?
        `).bind(json({ ...existingSummary, appliedSkills: snapshots }), nowIso(), ctx.executionId).run()

        return {
          compiledPrompt: compiled,
          appliedSkills: snapshots,
        }
      })
      compiledPrompt = resolvedSkills.compiledPrompt
      appliedSkills = resolvedSkills.appliedSkills
    }

    for (const taskId of taskIds) {
      if (await isRunCancelled(env.DB, ctx.runId)) return
      await processSingleUrlTask(env, step, taskId, ctx.config, periods, deps, ctx.site, compiledPrompt)
      if (await isRunCancelled(env.DB, ctx.runId)) return
      await step.sleep(`pace-${taskId}`, '3 seconds')
    }

    if (await isRunCancelled(env.DB, ctx.runId)) return
    const finalized = await step.do('finalize-run', () => refreshRunCountersAndFinalize(env, ctx.executionId, ctx.runId, appliedSkills))
    if (finalized.status === 'CANCELLED') return

    if (!params.retryTaskId && ctx.config.mode === 'SYNC_AND_OPTIMIZE' && ctx.config.notifyZaloGroupIds.length > 0) {
      await step.do('notify-zalo', async () => {
        try {
          const sender = deps.sendZaloSummary || sendZaloRunSummary
          const siteName = ctx.site?.name?.trim() || ctx.site?.brandProfile.brandName?.trim() || undefined
          const sent = await sender(env, {
            runId: ctx.runId,
            ...(siteName ? { siteName } : {}),
            dryRun: ctx.config.dryRun,
            totalUrls: finalized.totalUrls,
            appliedUrls: finalized.applied,
            pendingApprovalUrls: finalized.pendingApproval,
            failedUrls: finalized.failed,
            totalTokens: finalized.totalTokens,
            groupIds: ctx.config.notifyZaloGroupIds,
          })
          if (sent.sent > 0) {
            await env.DB.prepare(`UPDATE seo_optimization_runs SET notified_at = ? WHERE id = ?`).bind(nowIso(), ctx.runId).run()
            await updateRunStepProgress(env.DB, ctx.executionId, {
              currentStep: 'FINALIZE',
              updates: {
                FINALIZE: {
                  status: 'COMPLETED',
                  summary: `Đã chốt kết quả (${finalized.applied} áp dụng · ${finalized.pendingApproval} chờ duyệt · ${finalized.failed} lỗi) & gửi Zalo OA (${sent.sent} nhóm)`,
                },
              },
            })
          }
        } catch (notifyErr) {
          console.warn('Zalo SEO summary notification failed (non-blocking):', notifyErr instanceof Error ? notifyErr.message : String(notifyErr))
        }
      })
    }
  } catch (error) {
    if (await isRunCancelled(env.DB, ctx.runId)) return
    const message = error instanceof Error ? error.message : String(error)
    await step.do('mark-run-failed', async () => {
      if (await isRunCancelled(env.DB, ctx.runId)) return
      const ts = nowIso()
      await markActiveRunStepFailed(env.DB, ctx.executionId, message)
      await env.DB.batch([
        env.DB.prepare(`UPDATE seo_optimization_runs SET status = 'FAILED', finished_at = ? WHERE id = ?`).bind(ts, ctx.runId),
        env.DB.prepare(`
          UPDATE automation_executions SET status = 'FAILED', completed_at = ?, error_details = ?, updated_at = ?
          WHERE id = ?
        `).bind(ts, message.slice(0, 500), ts, ctx.executionId),
        env.DB.prepare(`UPDATE automation_execution_queue SET status = 'FAILED', updated_at = ? WHERE execution_id = ?`).bind(ts, ctx.executionId),
      ])
    })
    throw error
  }
}

export class SeoOptimizationRunWorkflow extends WorkflowEntrypoint<CloudflareEnv, SeoWorkflowParams> {
  async run(event: WorkflowEvent<SeoWorkflowParams>, step: WorkflowStep): Promise<void> {
    await executeSeoOptimizationRun(this.env, event.payload, step)
  }
}

