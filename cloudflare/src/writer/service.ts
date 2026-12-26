import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'
import { getSeoSiteById } from '../seo/sites'
import { buildEvergreenSlug, type GeneratedArticle } from '../seo/wp-publisher'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import type { CloudflareEnv } from '../lib/types'
import {
  DRAFT_SELECT_COLUMNS,
  mapDraftRowToDetail,
  mapDraftRowToListItem,
  normalizeManualSlug,
  parseCategoryIdsInput,
  parseDraftStatusFilter,
  parseInternalLinksInput,
  parseKeywordsInput,
  parseOptionalTextField,
  parsePositiveIntParam,
  parseScheduledAtInput,
  parseScheduleIntervalHoursInput,
  parseSkillOverrideInput,
} from './mappers'
import {
  DEFAULT_DRAFT_LIMIT,
  MAX_DRAFT_KEYWORDS,
  MAX_DRAFT_LIMIT,
  MAX_KEYWORD_LENGTH,
  SEO_DRAFT_STATUSES,
  type CreateDraftItemInput,
  type CreateDraftsInput,
  type CreateDraftsResult,
  type DraftDbRow,
  type InternalLinkItem,
  type ListDraftsFilter,
  type PublishDraftInput,
  type RegenerateDraftInput,
  type SeoDraftDetail,
  type SeoDraftListItem,
  type SeoDraftStatus,
  type SuggestedTopicItem,
  type SuggestTopicsInput,
  type SuggestTopicsResult,
  type UpdateDraftInput,
} from './types'

export {
  MAX_DRAFT_KEYWORDS,
  SEO_DRAFT_STATUSES,
  mapDraftRowToDetail,
  mapDraftRowToListItem,
  parseDraftStatusFilter,
  parsePositiveIntParam,
}
export type {
  CreateDraftItemInput,
  CreateDraftsInput,
  CreateDraftsResult,
  DraftDbRow,
  InternalLinkItem,
  ListDraftsFilter,
  PublishDraftInput,
  RegenerateDraftInput,
  SeoDraftDetail,
  SeoDraftListItem,
  SeoDraftStatus,
  SuggestedTopicItem,
  SuggestTopicsInput,
  SuggestTopicsResult,
  UpdateDraftInput,
}
export { publishDraft } from './publish'
export { listSiteMedia, suggestTopics } from './topic-suggestions'

export async function listDrafts(
  db: D1Database,
  filter: ListDraftsFilter = {},
): Promise<SeoDraftListItem[]> {
  const conditions: string[] = []
  const bindings: unknown[] = []

  if (filter.siteId !== undefined) {
    conditions.push('d.site_id = ?')
    bindings.push(filter.siteId)
  }
  if (filter.status !== undefined) {
    conditions.push('d.status = ?')
    bindings.push(filter.status)
  }

  const limit = Math.min(
    MAX_DRAFT_LIMIT,
    Math.max(1, filter.limit ?? DEFAULT_DRAFT_LIMIT),
  )
  bindings.push(limit)

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const { results } = await db
    .prepare(
      `SELECT ${DRAFT_SELECT_COLUMNS}
       FROM seo_article_drafts d
       LEFT JOIN seo_sites s ON s.id = d.site_id
       ${whereSql}
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT ?`,
    )
    .bind(...bindings)
    .all<DraftDbRow>()

  return results.map(mapDraftRowToListItem)
}

export async function getDraftById(
  db: D1Database,
  draftId: number,
): Promise<SeoDraftDetail | null> {
  const row = await db
    .prepare(
      `SELECT ${DRAFT_SELECT_COLUMNS}
       FROM seo_article_drafts d
       LEFT JOIN seo_sites s ON s.id = d.site_id
       WHERE d.id = ?
       LIMIT 1`,
    )
    .bind(draftId)
    .first<DraftDbRow>()

  return row ? mapDraftRowToDetail(row) : null
}

export async function createDrafts(
  env: CloudflareEnv,
  userId: number,
  input: CreateDraftsInput,
): Promise<CreateDraftsResult> {
  const siteId = parsePositiveIntParam(input.siteId, 'siteId')
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  const defaultBrief =
    input.brief === undefined || input.brief === null
      ? ''
      : typeof input.brief === 'string'
        ? input.brief.trim()
        : (() => {
            throw new HTTPException(400, { message: 'Ghi chú bài viết (brief) phải là chuỗi văn bản.' })
          })()

  const draftInputs: Array<{ keyword: string; brief: string; scheduledAt?: string | null }> = []
  if (input.items !== undefined && input.items !== null) {
    if (!Array.isArray(input.items)) {
      throw new HTTPException(400, { message: 'Danh sách bài viết (items) phải là một mảng.' })
    }
    for (const entry of input.items) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new HTTPException(400, { message: 'Mỗi phần tử trong items phải là object hợp lệ.' })
      }
      const rec = entry as Record<string, unknown>
      const kw = typeof rec.keyword === 'string' ? rec.keyword.normalize('NFC').trim() : ''
      if (!kw) continue
      if (kw.length > MAX_KEYWORD_LENGTH) {
        throw new HTTPException(400, {
          message: `Mỗi từ khóa tối đa ${MAX_KEYWORD_LENGTH} ký tự.`,
        })
      }
      const itemBrief =
        typeof rec.brief === 'string' && rec.brief.trim()
          ? rec.brief.trim()
          : defaultBrief
      const itemScheduledAt =
        rec.scheduledAt !== undefined && rec.scheduledAt !== null && rec.scheduledAt !== ''
          ? parseScheduledAtInput(rec.scheduledAt)
          : null
      draftInputs.push({ keyword: kw, brief: itemBrief, scheduledAt: itemScheduledAt })
    }
    if (draftInputs.length === 0) {
      throw new HTTPException(400, { message: 'Vui lòng nhập ít nhất 1 từ khóa.' })
    }
    if (draftInputs.length > MAX_DRAFT_KEYWORDS) {
      throw new HTTPException(400, {
        message: `Chỉ hỗ trợ tạo tối đa ${MAX_DRAFT_KEYWORDS} từ khóa mỗi lần.`,
      })
    }
  } else {
    const keywords = parseKeywordsInput(input.keywords)
    for (const keyword of keywords) {
      draftInputs.push({ keyword, brief: defaultBrief })
    }
  }
  const language = parseOptionalTextField(input.language, 'language', site.brandProfile.language || 'vi')
  const writingStyle = parseOptionalTextField(input.writingStyle, 'writingStyle', 'professional')
  const articleLength = parseOptionalTextField(input.articleLength, 'articleLength', '1500-2500 words')
  const categoryIds = parseCategoryIdsInput(input.categoryIds)
  const internalLinks = parseInternalLinksInput(input.internalLinks)
  const skillOverride = parseSkillOverrideInput(input.skillOverride)
  const baseScheduledAtIso = parseScheduledAtInput(input.scheduledAt)
  const scheduleIntervalHours = parseScheduleIntervalHoursInput(input.scheduleIntervalHours)
  const autoPublishScheduled = Boolean(input.autoPublishScheduled) && Boolean(baseScheduledAtIso || draftInputs.some((item) => item.scheduledAt))
  const baseScheduledMs = baseScheduledAtIso ? new Date(baseScheduledAtIso).getTime() : null
  const intervalMs = scheduleIntervalHours * 60 * 60 * 1000

  // Pre-flight check skill bundle size BEFORE inserting rows or queueing workflow
  const bundle = await resolveSkillBundle(env.DB, {
    taskType: 'SEO_ARTICLE_WRITING',
    siteId: site.id,
    override: skillOverride,
  })
  assertWithinHardSkillLimit(bundle)

  const appliedSkills = toAppliedSkillSnapshots(bundle)
  const workflowInstanceId = `draft-batch-${crypto.randomUUID()}`
  const timestamp = nowIso()

  const statements = draftInputs.map((item, idx) => {
    const resolvedScheduledAt =
      item.scheduledAt ??
      (baseScheduledMs !== null ? new Date(baseScheduledMs + idx * intervalMs).toISOString() : null)
    const resolvedAutoPublish = resolvedScheduledAt && autoPublishScheduled ? 1 : 0
    return env.DB.prepare(
      `INSERT INTO seo_article_drafts (
        site_id, keyword, brief, language, writing_style, article_length,
        category_ids_json, internal_links_json, skill_override_mode, requested_skill_ids_json,
        applied_skills_json, status, workflow_instance_id, created_by,
        created_at, updated_at, scheduled_at, auto_publish_scheduled
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?, ?, ?, ?)
      RETURNING *`,
    ).bind(
      site.id,
      item.keyword,
      item.brief,
      language,
      writingStyle,
      articleLength,
      json(categoryIds),
      json(internalLinks),
      skillOverride.mode,
      json(skillOverride.mode === 'CUSTOM' ? skillOverride.skillIds ?? [] : []),
      json(appliedSkills),
      workflowInstanceId,
      userId,
      timestamp,
      timestamp,
      resolvedScheduledAt,
      resolvedAutoPublish,
    )
  })

  const batchResults = await env.DB.batch<DraftDbRow>(statements)
  const insertedRows: DraftDbRow[] = []
  for (const res of batchResults) {
    const row = res.results?.[0]
    if (row) {
      insertedRows.push({ ...row, site_name: site.name })
    }
  }

  const draftIds = insertedRows.map((row) => Number(row.id))
  if (draftIds.length !== draftInputs.length) {
    throw new HTTPException(500, { message: 'Không thể khởi tạo đầy đủ bản nháp bài viết.' })
  }

  try {
    await env.SEO_DRAFT_WORKFLOW.create({
      id: workflowInstanceId,
      params: { draftIds },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không thể kích hoạt luồng sinh bài AI.'
    const failTs = nowIso()
    await env.DB.batch(
      draftIds.map((draftId) =>
        env.DB.prepare(
          `UPDATE seo_article_drafts SET status = 'FAILED', error_message = ?, updated_at = ? WHERE id = ?`,
        ).bind(message, failTs, draftId),
      ),
    )
    throw new HTTPException(500, {
      message: `Không thể kích hoạt luồng sinh bài AI: ${message}`,
    })
  }

  return {
    workflowInstanceId,
    drafts: insertedRows.map(mapDraftRowToListItem),
    appliedSkills,
    warnings: bundle.warnings,
  }
}

export async function updateDraft(
  db: D1Database,
  draftId: number,
  patch: UpdateDraftInput,
): Promise<SeoDraftDetail> {
  const existing = await getDraftById(db, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }

  if (existing.status !== 'READY' && existing.status !== 'PUBLISHED') {
    throw new HTTPException(409, {
      message: 'Chỉ có thể chỉnh sửa bản nháp khi bài viết đã sẵn sàng hoặc đã đẩy lên WordPress.',
    })
  }

  const currentArticle: GeneratedArticle = existing.articleJson ?? {
    seoTitle: existing.seoTitle || existing.keyword,
    h1: existing.h1 || existing.seoTitle || existing.keyword,
    focusKeyword: existing.focusKeyword || existing.keyword,
    introduction: '',
    sections: [],
    conclusion: '',
    metaDescription: existing.metaDescription || '',
    seoKeywords: existing.seoKeywords,
    faq: [],
  }

  let nextSeoTitle = currentArticle.seoTitle
  if (patch.seoTitle !== undefined) {
    if (typeof patch.seoTitle !== 'string' || !patch.seoTitle.trim()) {
      throw new HTTPException(400, { message: 'SEO Title không được để trống.' })
    }
    nextSeoTitle = patch.seoTitle.normalize('NFC').trim()
  }

  let nextH1 = currentArticle.h1
  if (patch.h1 !== undefined) {
    if (typeof patch.h1 !== 'string' || !patch.h1.trim()) {
      throw new HTTPException(400, { message: 'Tiêu đề H1 không được để trống.' })
    }
    nextH1 = patch.h1.normalize('NFC').trim()
  }

  let nextFocusKeyword = currentArticle.focusKeyword ?? existing.focusKeyword
  if (patch.focusKeyword !== undefined) {
    if (typeof patch.focusKeyword !== 'string') {
      throw new HTTPException(400, { message: 'Focus Keyword phải là chuỗi văn bản.' })
    }
    nextFocusKeyword = patch.focusKeyword.normalize('NFC').trim()
  }

  let nextSeoKeywords = currentArticle.seoKeywords
  if (patch.seoKeywords !== undefined) {
    if (!Array.isArray(patch.seoKeywords)) {
      throw new HTTPException(400, { message: 'Danh sách từ khóa phụ (seoKeywords) phải là một mảng.' })
    }
    const seen = new Set<string>()
    const cleaned: string[] = []
    for (const item of patch.seoKeywords) {
      if (typeof item !== 'string') {
        throw new HTTPException(400, { message: 'Mỗi từ khóa phụ phải là chuỗi văn bản.' })
      }
      const trimmed = item.normalize('NFC').trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      cleaned.push(trimmed)
    }
    nextSeoKeywords = cleaned
  }

  let nextMetaDescription = currentArticle.metaDescription
  if (patch.metaDescription !== undefined) {
    if (typeof patch.metaDescription !== 'string') {
      throw new HTTPException(400, { message: 'Meta Description phải là chuỗi văn bản.' })
    }
    nextMetaDescription = patch.metaDescription.normalize('NFC').trim()
  }

  let nextSlug = existing.slug
  if (patch.slug !== undefined) {
    if (typeof patch.slug !== 'string') {
      throw new HTTPException(400, { message: 'Slug phải là chuỗi văn bản.' })
    }
    const sanitized = normalizeManualSlug(patch.slug)
    if (!sanitized) {
      throw new HTTPException(400, { message: 'Slug không hợp lệ hoặc đang trống.' })
    }
    nextSlug = sanitized
  }

  let nextRenderedHtml = existing.renderedHtml
  if (patch.renderedHtml !== undefined) {
    if (typeof patch.renderedHtml !== 'string') {
      throw new HTTPException(400, { message: 'Nội dung HTML (renderedHtml) phải là chuỗi văn bản.' })
    }
    nextRenderedHtml = patch.renderedHtml
  }

  let nextFeaturedMediaId = existing.featuredMediaId
  let nextFeaturedMediaUrl = existing.featuredMediaUrl
  if (patch.featuredMediaId !== undefined) {
    if (patch.featuredMediaId === null) {
      nextFeaturedMediaId = null
      nextFeaturedMediaUrl = null
    } else {
      const parsedId = Number(patch.featuredMediaId)
      if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
        throw new HTTPException(400, { message: 'featuredMediaId không hợp lệ.' })
      }
      nextFeaturedMediaId = parsedId
    }
  }
  if (patch.featuredMediaUrl !== undefined) {
    if (patch.featuredMediaUrl === null || patch.featuredMediaUrl === '') {
      nextFeaturedMediaUrl = null
      if (patch.featuredMediaId === undefined) nextFeaturedMediaId = null
    } else if (typeof patch.featuredMediaUrl === 'string') {
      const trimmedUrl = patch.featuredMediaUrl.trim()
      try {
        const parsed = new URL(trimmedUrl)
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          throw new Error('bad protocol')
        }
        nextFeaturedMediaUrl = parsed.href
      } catch {
        throw new HTTPException(400, { message: 'featuredMediaUrl không hợp lệ.' })
      }
    } else {
      throw new HTTPException(400, { message: 'featuredMediaUrl phải là chuỗi URL.' })
    }
  }

  const nextCategoryIds =
    patch.categoryIds !== undefined
      ? parseCategoryIdsInput(patch.categoryIds)
      : existing.categoryIds

  const nextArticle: GeneratedArticle = {
    ...currentArticle,
    seoTitle: nextSeoTitle,
    h1: nextH1,
    focusKeyword: nextFocusKeyword,
    seoKeywords: nextSeoKeywords,
    metaDescription: nextMetaDescription,
  }

  const timestamp = nowIso()
  const result = await db
    .prepare(
      `UPDATE seo_article_drafts
       SET article_json = ?,
           slug = ?,
           rendered_html = ?,
           category_ids_json = ?,
           featured_media_id = ?,
           featured_media_url = ?,
           updated_at = ?
       WHERE id = ? AND status IN ('READY', 'PUBLISHED')`,
    )
    .bind(
      json(nextArticle),
      nextSlug,
      nextRenderedHtml,
      json(nextCategoryIds),
      nextFeaturedMediaId,
      nextFeaturedMediaUrl,
      timestamp,
      draftId,
    )
    .run()

  if (Number(result.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý, không thể lưu chỉnh sửa lúc này.',
    })
  }

  const refreshed = await getDraftById(db, draftId)
  if (!refreshed) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }
  return refreshed
}

export async function regenerateDraft(
  env: CloudflareEnv,
  draftId: number,
  input: RegenerateDraftInput = {},
): Promise<SeoDraftDetail> {
  const existing = await getDraftById(env.DB, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }

  if (existing.status !== 'READY' && existing.status !== 'FAILED') {
    const message =
      existing.status === 'PUBLISHED'
        ? 'Bản nháp đã đẩy lên WordPress, vui lòng tạo bản nháp mới nếu muốn viết lại.'
        : 'Bản nháp đang được xử lý, không thể viết lại lúc này.'
    throw new HTTPException(409, { message })
  }

  const site = await getSeoSiteById(env.DB, existing.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  const nextBrief =
    input.brief === undefined
      ? existing.brief
      : input.brief === null
        ? ''
        : typeof input.brief === 'string'
          ? input.brief.trim()
          : (() => {
              throw new HTTPException(400, { message: 'Ghi chú bài viết (brief) phải là chuỗi văn bản.' })
            })()

  const nextLanguage = parseOptionalTextField(input.language, 'language', existing.language)
  const nextWritingStyle = parseOptionalTextField(input.writingStyle, 'writingStyle', existing.writingStyle)
  const nextArticleLength = parseOptionalTextField(input.articleLength, 'articleLength', existing.articleLength)
  const nextCategoryIds =
    input.categoryIds !== undefined
      ? parseCategoryIdsInput(input.categoryIds)
      : existing.categoryIds
  const nextInternalLinks =
    input.internalLinks !== undefined
      ? parseInternalLinksInput(input.internalLinks)
      : existing.internalLinks
  const nextSkillOverride =
    input.skillOverride !== undefined
      ? parseSkillOverrideInput(input.skillOverride)
      : existing.skillOverride

  const bundle = await resolveSkillBundle(env.DB, {
    taskType: 'SEO_ARTICLE_WRITING',
    siteId: site.id,
    override: nextSkillOverride,
  })
  assertWithinHardSkillLimit(bundle)

  const appliedSkills = toAppliedSkillSnapshots(bundle)
  const workflowInstanceId = `draft-regen-${draftId}-${crypto.randomUUID()}`
  const timestamp = nowIso()
  const previousStatus = existing.status

  const lockResult = await env.DB.prepare(
    `UPDATE seo_article_drafts
     SET brief = ?,
         language = ?,
         writing_style = ?,
         article_length = ?,
         category_ids_json = ?,
         internal_links_json = ?,
         skill_override_mode = ?,
         requested_skill_ids_json = ?,
         applied_skills_json = ?,
         status = 'QUEUED',
         error_message = NULL,
         workflow_instance_id = ?,
         updated_at = ?
     WHERE id = ? AND status IN ('READY', 'FAILED')`,
  )
    .bind(
      nextBrief,
      nextLanguage,
      nextWritingStyle,
      nextArticleLength,
      json(nextCategoryIds),
      json(nextInternalLinks),
      nextSkillOverride.mode,
      json(nextSkillOverride.mode === 'CUSTOM' ? nextSkillOverride.skillIds ?? [] : []),
      json(appliedSkills),
      workflowInstanceId,
      timestamp,
      draftId,
    )
    .run()

  if (Number(lockResult.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý, không thể viết lại lúc này.',
    })
  }

  try {
    await env.SEO_DRAFT_WORKFLOW.create({
      id: workflowInstanceId,
      params: { draftIds: [draftId] },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không thể kích hoạt luồng viết lại AI.'
    await env.DB.prepare(
      `UPDATE seo_article_drafts SET status = ?, error_message = ?, updated_at = ? WHERE id = ? AND status = 'QUEUED'`,
    )
      .bind(previousStatus, message, nowIso(), draftId)
      .run()
    throw new HTTPException(500, {
      message: `Không thể kích hoạt luồng viết lại AI: ${message}`,
    })
  }

  const refreshed = await getDraftById(env.DB, draftId)
  if (!refreshed) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }
  return refreshed
}

export async function deleteDraft(
  db: D1Database,
  draftId: number,
): Promise<{ deleted: true; id: number }> {
  const existing = await getDraftById(db, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }
  if (existing.status === 'PUBLISHING') {
    throw new HTTPException(409, {
      message: 'Không thể xóa bản nháp khi đang đẩy lên WordPress.',
    })
  }

  const result = await db
    .prepare(`DELETE FROM seo_article_drafts WHERE id = ? AND status != 'PUBLISHING'`)
    .bind(draftId)
    .run()

  if (Number(result.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Không thể xóa bản nháp vào lúc này.',
    })
  }

  return { deleted: true, id: draftId }
}
