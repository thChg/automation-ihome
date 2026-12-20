import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'
import { integrationCredentials } from '../integrations/service'
import type { CloudflareEnv } from '../lib/types'
import { sendZaloGroupTextMessage } from '../integrations/zalo'
import { mergeFaqIntoContent, validateSeoProposal } from './guardrails'
import { getSeoSiteById } from './sites'
import type { SeoActionScope, SeoAiProposal, SeoPostType, SeoWpSnapshot } from './types'
import type { WordPressSeoAdapter } from './wp-adapter'

export class GuardrailViolationError extends Error {
  readonly issues: string[]

  constructor(issues: string[]) {
    super(issues.join('; '))
    this.name = 'GuardrailViolationError'
    this.issues = issues
  }
}

export interface ApplyOverrides {
  seoTitle?: string
  seoDescription?: string
  applyFaq?: boolean
  replaceExistingFaq?: boolean
  faqHtml?: string
}

export interface ApplyTaskInput {
  taskId: number
  appliedBy: string
  overrides?: ApplyOverrides
  minConfidenceScore?: number
}

export interface ApplyTaskResult {
  historyId: number
  actionScope: SeoActionScope
  rankMathSummary: unknown
}

export async function applyTaskToWordPress(
  env: CloudflareEnv,
  wpAdapter: WordPressSeoAdapter,
  input: ApplyTaskInput,
): Promise<ApplyTaskResult> {
  const task = await env.DB.prepare(`
    SELECT t.id, t.run_id, COALESCE(t.site_id, r.site_id) AS site_id, t.url, t.wp_post_id, t.post_type,
           t.has_existing_faq, t.status, t.before_json, t.proposal_json
    FROM seo_url_tasks t
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE t.id = ?
  `).bind(input.taskId).first<{
    id: number
    run_id: number
    site_id: number | null
    url: string
    wp_post_id: number | null
    post_type: SeoPostType | null
    has_existing_faq: number
    status: string
    before_json: string | null
    proposal_json: string | null
  }>()

  if (!task) throw new HTTPException(404, { message: 'SEO task not found' })
  if (task.status === 'APPLIED') throw new HTTPException(409, { message: 'Task đã được áp dụng lên WordPress' })
  if (!task.wp_post_id || !task.post_type || !task.before_json || !task.proposal_json) {
    throw new HTTPException(400, { message: 'Task thiếu snapshot hoặc đề xuất AI để áp dụng' })
  }

  const site = task.site_id ? await getSeoSiteById(env.DB, task.site_id) : null

  const snapshot = JSON.parse(task.before_json) as SeoWpSnapshot
  const baseProposal = JSON.parse(task.proposal_json) as SeoAiProposal
  const overrides = input.overrides || {}

  const wantsFaq = overrides.applyFaq !== undefined
    ? overrides.applyFaq
    : baseProposal.action_scope === 'META_AND_FAQ'
  const effectiveProposal: SeoAiProposal = {
    ...baseProposal,
    new_rank_math_title: (overrides.seoTitle !== undefined ? overrides.seoTitle : baseProposal.new_rank_math_title)
      .normalize('NFC')
      .trim(),
    new_rank_math_description: (
      overrides.seoDescription !== undefined ? overrides.seoDescription : baseProposal.new_rank_math_description
    )
      .normalize('NFC')
      .trim(),
    action_scope: wantsFaq ? 'META_AND_FAQ' : 'META_ONLY',
    suggested_faq_html:
      overrides.faqHtml !== undefined
        ? overrides.faqHtml.normalize('NFC').trim() || null
        : baseProposal.suggested_faq_html
          ? baseProposal.suggested_faq_html.normalize('NFC').trim()
          : null,
  }

  const isAuto = input.appliedBy === 'AUTO'
  const validation = validateSeoProposal({
    postType: snapshot.postType,
    hasFlatsome: snapshot.hasFlatsomeShortcodes,
    hasExistingFaq: snapshot.hasExistingFaq || Boolean(task.has_existing_faq),
    focusKeyword: snapshot.rankMath.focusKeyword,
    proposal: effectiveProposal,
    minConfidenceScore: isAuto ? (input.minConfidenceScore ?? 80) : 0,
    allowReplaceFaq: Boolean(overrides.replaceExistingFaq),
    brandProfile: site?.brandProfile,
  })

  if (!validation.passed) {
    throw new GuardrailViolationError(validation.issues)
  }

  const finalScope: SeoActionScope =
    snapshot.postType === 'product' || snapshot.hasFlatsomeShortcodes ? 'META_ONLY' : validation.effectiveScope

  await wpAdapter.updateSeoMeta(snapshot.wpPostId, {
    seoTitle: effectiveProposal.new_rank_math_title,
    description: effectiveProposal.new_rank_math_description,
  })

  let updatedContent: string | null = null
  if (finalScope === 'META_AND_FAQ' && effectiveProposal.suggested_faq_html) {
    const mergeMode = snapshot.hasExistingFaq && overrides.replaceExistingFaq ? 'replace' : 'append'
    updatedContent = mergeFaqIntoContent(snapshot.content, effectiveProposal.suggested_faq_html, mergeMode)
    await wpAdapter.updatePostContent(snapshot.wpPostId, { content: updatedContent })
  }

  await wpAdapter.purgePostCache(snapshot.wpPostId)

  let rankMathSummary: unknown = null
  try {
    rankMathSummary = await wpAdapter.analyzePostSeo(snapshot.wpPostId)
  } catch (err) {
    const warnMsg = err instanceof Error ? err.message : String(err)
    await env.DB.prepare(`
      INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
      VALUES (?, 'WARN', 'analyze-post-seo', ?, ?, ?)
    `).bind(task.id, `Không thể chạy Rank Math verify sau khi lưu: ${warnMsg.slice(0, 200)}`, '{}', nowIso()).run()
  }

  const afterJson = {
    rankMath: {
      focusKeyword: snapshot.rankMath.focusKeyword,
      seoTitle: effectiveProposal.new_rank_math_title,
      description: effectiveProposal.new_rank_math_description,
    },
    content: updatedContent ?? snapshot.content,
    contentModified: updatedContent !== null,
    rankMathSummary,
  }

  const baseline = snapshot.gscBaseline || { clicks: 0, impressions: 0, ctr: 0, position: 0 }
  const ts = nowIso()

  const historyRow = await env.DB.prepare(`
    INSERT INTO seo_optimization_history
      (task_id, site_id, wp_post_id, post_type, url, action_scope, before_json, after_json, ai_reasoning,
       applied_by, applied_at, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING id
  `).bind(
    task.id,
    task.site_id ?? null,
    snapshot.wpPostId,
    snapshot.postType,
    task.url,
    finalScope,
    json(snapshot),
    json(afterJson),
    effectiveProposal.reason,
    input.appliedBy,
    ts,
    baseline.clicks,
    baseline.impressions,
    baseline.ctr,
    baseline.position,
  ).first<{ id: number }>()
  if (!historyRow) throw new Error('Failed to persist seo_optimization_history')

  await env.DB.batch([
    env.DB.prepare(`
      UPDATE seo_url_tasks
      SET site_id = COALESCE(site_id, ?), action_scope = ?, status = 'APPLIED', current_step = 'APPLIED',
          proposal_json = ?, guardrail_issues = '[]', updated_at = ?
      WHERE id = ?
    `).bind(task.site_id ?? null, finalScope, json(effectiveProposal), ts, task.id),
    env.DB.prepare(`
      INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
      VALUES (?, 'INFO', 'apply-wp', ?, ?, ?)
    `).bind(
      task.id,
      `Đã áp dụng ${finalScope} lên WordPress #${snapshot.wpPostId} (by ${input.appliedBy})`,
      json({ historyId: historyRow.id, finalScope }),
      ts,
    ),
  ])

  return {
    historyId: historyRow.id,
    actionScope: finalScope,
    rankMathSummary,
  }
}

export async function rollbackHistoryRecord(
  env: CloudflareEnv,
  wpAdapter: WordPressSeoAdapter,
  historyId: number,
  userId: number,
): Promise<{ historyId: number; wpPostId: number; restoredContent: boolean }> {
  const row = await env.DB.prepare(`
    SELECT id, task_id, wp_post_id, action_scope, before_json, after_json, is_rolled_back
    FROM seo_optimization_history
    WHERE id = ?
  `).bind(historyId).first<{
    id: number
    task_id: number
    wp_post_id: number
    action_scope: string
    before_json: string
    after_json: string
    is_rolled_back: number
  }>()

  if (!row) throw new HTTPException(404, { message: 'Không tìm thấy bản ghi lịch sử tối ưu' })
  if (row.is_rolled_back) throw new HTTPException(409, { message: 'Bản ghi này đã được khôi phục trước đó' })

  const before = JSON.parse(row.before_json) as SeoWpSnapshot
  const after = JSON.parse(row.after_json || '{}') as { contentModified?: boolean }

  await wpAdapter.updateSeoMeta(row.wp_post_id, {
    seoTitle: before.rankMath?.seoTitle || '',
    description: before.rankMath?.description || '',
  })

  const shouldRestoreContent = row.action_scope === 'META_AND_FAQ' || Boolean(after.contentModified)
  if (shouldRestoreContent) {
    await wpAdapter.updatePostContent(row.wp_post_id, { content: before.content })
  }

  await wpAdapter.purgePostCache(row.wp_post_id)

  const ts = nowIso()
  await env.DB.batch([
    env.DB.prepare(`
      UPDATE seo_optimization_history
      SET is_rolled_back = 1, rolled_back_at = ?, rolled_back_by = ?
      WHERE id = ?
    `).bind(ts, userId, historyId),
    env.DB.prepare(`
      INSERT INTO seo_task_logs (task_id, level, step_name, message, metadata, created_at)
      VALUES (?, 'WARN', 'rollback', ?, ?, ?)
    `).bind(
      row.task_id,
      `Đã khôi phục (Rollback) WordPress #${row.wp_post_id} về bản trước tối ưu`,
      json({ historyId, userId, restoredContent: shouldRestoreContent }),
      ts,
    ),
  ])

  return {
    historyId,
    wpPostId: row.wp_post_id,
    restoredContent: shouldRestoreContent,
  }
}

export async function sendZaloRunSummary(
  env: CloudflareEnv,
  input: {
    runId: number
    siteName?: string
    dryRun: boolean
    totalUrls: number
    appliedUrls: number
    pendingApprovalUrls: number
    failedUrls: number
    totalTokens: number
    groupIds: string[]
    dashboardUrl?: string
  },
): Promise<{ sent: number; failed: number }> {
  const uniqueGroups = [...new Set(input.groupIds.map((g) => g.trim()).filter(Boolean))]
  if (!uniqueGroups.length) return { sent: 0, failed: 0 }

  const credentials = await integrationCredentials<{ accessToken: string }>(env, 'ZALO')
  if (!credentials?.accessToken) return { sent: 0, failed: 0 }

  const modeLabel = input.dryRun ? 'Dry-Run (Chạy thử)' : 'Live'
  const siteLabel = input.siteName?.trim() ? `${input.siteName.trim()} SEO` : 'iHome SEO'
  const lines = [
    `[${siteLabel}] Hoàn tất Run #${input.runId} (${modeLabel})`,
    `- Tổng URL phân tích: ${input.totalUrls}`,
    `- Đã tự áp dụng: ${input.appliedUrls}`,
    `- Chờ duyệt / Review: ${input.pendingApprovalUrls}`,
    `- Lỗi: ${input.failedUrls}`,
    `- Token AI tiêu thụ: ${input.totalTokens.toLocaleString('en-US')}`,
    input.dashboardUrl ? `Xem chi tiết & duyệt: ${input.dashboardUrl}` : 'Mở Dashboard mục SEO Analytics (/seo) để xem Diff & duyệt.',
  ]
  const text = lines.join('\n').slice(0, 1800)

  let sent = 0
  let failed = 0
  for (const groupId of uniqueGroups) {
    try {
      const result = await sendZaloGroupTextMessage(credentials.accessToken, groupId, text, 20_000)
      if (result.ok) sent += 1
      else failed += 1
    } catch {
      failed += 1
    }
  }

  return { sent, failed }
}
