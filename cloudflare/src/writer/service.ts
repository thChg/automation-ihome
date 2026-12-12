import { HTTPException } from 'hono/http-exception'
import type { AiTokenUsage } from '../ai-client'
import { json, nowIso } from '../db'
import { getSeoSiteById, getSiteWordPressCredentials } from '../seo/sites'
import { recordTrackedArticle } from '../seo/tracked-articles'
import {
  buildEvergreenSlug,
  publishArticleToWordPress,
  type GeneratedArticle,
} from '../seo/wp-publisher'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import {
  parseSkillOverride,
  type AppliedSkillSnapshot,
  type SkillOverride,
} from '../skills/types'
import type { CloudflareEnv } from '../types'

export type SeoDraftStatus =
  | 'QUEUED'
  | 'GENERATING'
  | 'READY'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'FAILED'

export const SEO_DRAFT_STATUSES: readonly SeoDraftStatus[] = [
  'QUEUED',
  'GENERATING',
  'READY',
  'PUBLISHING',
  'PUBLISHED',
  'FAILED',
] as const

const VALID_DRAFT_STATUSES = new Set<string>(SEO_DRAFT_STATUSES)
export const MAX_DRAFT_KEYWORDS = 10
const MAX_KEYWORD_LENGTH = 300
const DEFAULT_DRAFT_LIMIT = 30
const MAX_DRAFT_LIMIT = 100

export interface InternalLinkItem {
  label: string
  url: string
}

export interface SeoDraftListItem {
  id: number
  siteId: number
  siteName: string | null
  keyword: string
  brief: string
  language: string
  writingStyle: string
  articleLength: string
  internalLinks: InternalLinkItem[]
  skillOverride: SkillOverride
  appliedSkills: AppliedSkillSnapshot[]
  seoTitle: string
  h1: string
  focusKeyword: string
  seoKeywords: string[]
  metaDescription: string
  slug: string
  status: SeoDraftStatus
  errorMessage: string | null
  tokenUsage: AiTokenUsage | null
  wpPostId: number | null
  wpUrl: string | null
  wpStatus: 'draft' | 'publish' | null
  workflowInstanceId: string | null
  createdBy: number | null
  createdAt: string
  updatedAt: string
  publishedAt: string | null
}

export interface SeoDraftDetail extends SeoDraftListItem {
  articleJson: GeneratedArticle | null
  renderedHtml: string
}

export interface CreateDraftsInput {
  siteId: unknown
  keywords: unknown
  brief?: unknown
  language?: unknown
  writingStyle?: unknown
  articleLength?: unknown
  internalLinks?: unknown
  skillOverride?: unknown
}

export interface CreateDraftsResult {
  workflowInstanceId: string
  drafts: SeoDraftListItem[]
  appliedSkills: AppliedSkillSnapshot[]
  warnings: string[]
}

export interface ListDraftsFilter {
  siteId?: number
  status?: SeoDraftStatus
  limit?: number
}

export interface UpdateDraftInput {
  seoTitle?: unknown
  h1?: unknown
  focusKeyword?: unknown
  seoKeywords?: unknown
  slug?: unknown
  metaDescription?: unknown
  renderedHtml?: unknown
}

export interface RegenerateDraftInput {
  brief?: unknown
  skillOverride?: unknown
  articleLength?: unknown
  writingStyle?: unknown
  language?: unknown
  internalLinks?: unknown
}

export interface PublishDraftInput {
  publicationMode?: unknown
}

export interface DraftDbRow {
  id: number
  site_id: number
  site_name?: string | null
  keyword: string
  brief: string
  language: string
  writing_style: string
  article_length: string
  internal_links_json: string
  skill_override_mode: string
  requested_skill_ids_json: string
  applied_skills_json: string
  article_json: string | null
  slug: string
  rendered_html: string
  status: string
  error_message: string | null
  token_usage_json: string | null
  wp_post_id: number | null
  wp_url: string | null
  wp_status: string | null
  workflow_instance_id: string | null
  created_by: number | null
  created_at: string
  updated_at: string
  published_at: string | null
}

const DRAFT_SELECT_COLUMNS = `
  d.id, d.site_id, s.name AS site_name, d.keyword, d.brief, d.language,
  d.writing_style, d.article_length, d.internal_links_json,
  d.skill_override_mode, d.requested_skill_ids_json, d.applied_skills_json,
  d.article_json, d.slug, d.rendered_html, d.status, d.error_message,
  d.token_usage_json, d.wp_post_id, d.wp_url, d.wp_status,
  d.workflow_instance_id, d.created_by, d.created_at, d.updated_at, d.published_at
`

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function parsePositiveIntParam(raw: unknown, fieldName: string): number {
  if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw) && raw > 0) return raw
    throw new HTTPException(400, { message: `${fieldName} không hợp lệ.` })
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim())
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  throw new HTTPException(400, { message: `${fieldName} không hợp lệ.` })
}

export function parseDraftStatusFilter(raw: string): SeoDraftStatus {
  const normalized = raw.trim().toUpperCase()
  if (!VALID_DRAFT_STATUSES.has(normalized)) {
    throw new HTTPException(400, { message: 'Trạng thái bản nháp không hợp lệ.' })
  }
  return normalized as SeoDraftStatus
}

function normalizeManualSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '')
}

function parseKeywordsInput(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Danh sách từ khóa (keywords) phải là một mảng.' })
  }
  const cleaned: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new HTTPException(400, { message: 'Mỗi từ khóa phải là chuỗi văn bản.' })
    }
    const trimmed = item.normalize('NFC').trim()
    if (!trimmed) continue
    if (trimmed.length > MAX_KEYWORD_LENGTH) {
      throw new HTTPException(400, {
        message: `Mỗi từ khóa tối đa ${MAX_KEYWORD_LENGTH} ký tự.`,
      })
    }
    cleaned.push(trimmed)
  }
  if (cleaned.length === 0) {
    throw new HTTPException(400, { message: 'Vui lòng nhập ít nhất 1 từ khóa.' })
  }
  if (cleaned.length > MAX_DRAFT_KEYWORDS) {
    throw new HTTPException(400, {
      message: `Chỉ hỗ trợ tạo tối đa ${MAX_DRAFT_KEYWORDS} từ khóa mỗi lần.`,
    })
  }
  return cleaned
}

function parseInternalLinksInput(raw: unknown): InternalLinkItem[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Danh sách liên kết nội bộ (internalLinks) phải là một mảng.' })
  }
  const result: InternalLinkItem[] = []
  for (const [index, entry] of raw.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new HTTPException(400, { message: `Liên kết nội bộ #${index + 1} không hợp lệ.` })
    }
    const item = entry as Record<string, unknown>
    const label = typeof item.label === 'string' ? item.label.trim() : ''
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!label || !url) {
      throw new HTTPException(400, { message: `Liên kết nội bộ #${index + 1} cần đủ nhãn (label) và URL.` })
    }
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      throw new HTTPException(400, { message: `URL liên kết nội bộ #${index + 1} không hợp lệ.` })
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
      throw new HTTPException(400, { message: `URL liên kết nội bộ #${index + 1} không hợp lệ.` })
    }
    result.push({ label, url })
  }
  return result
}

function parseSkillOverrideInput(raw: unknown): SkillOverride {
  if (raw === undefined || raw === null) {
    return { mode: 'DEFAULT' }
  }
  const parsed = parseSkillOverride(raw)
  if (!parsed) {
    throw new HTTPException(400, { message: 'Cấu hình skillOverride không hợp lệ.' })
  }
  return parsed
}

function parseOptionalTextField(raw: unknown, fieldName: string, fallback: string): string {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'string') {
    throw new HTTPException(400, { message: `Trường ${fieldName} phải là chuỗi văn bản.` })
  }
  const trimmed = raw.trim()
  return trimmed || fallback
}

function parseArticleJson(raw: string | null): GeneratedArticle | null {
  if (!raw) return null
  const parsed = safeJsonParse<Record<string, unknown> | null>(raw, null)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return {
    seoTitle: typeof parsed.seoTitle === 'string' ? parsed.seoTitle : '',
    h1: typeof parsed.h1 === 'string' ? parsed.h1 : '',
    focusKeyword: typeof parsed.focusKeyword === 'string' ? parsed.focusKeyword : undefined,
    introduction: typeof parsed.introduction === 'string' ? parsed.introduction : '',
    sections: Array.isArray(parsed.sections)
      ? (parsed.sections as GeneratedArticle['sections'])
      : [],
    conclusion: typeof parsed.conclusion === 'string' ? parsed.conclusion : '',
    metaDescription: typeof parsed.metaDescription === 'string' ? parsed.metaDescription : '',
    seoKeywords: Array.isArray(parsed.seoKeywords)
      ? parsed.seoKeywords.filter((item): item is string => typeof item === 'string')
      : [],
    faq: Array.isArray(parsed.faq) ? (parsed.faq as GeneratedArticle['faq']) : [],
  }
}

function parseTokenUsage(raw: string | null): AiTokenUsage | null {
  if (!raw) return null
  const parsed = safeJsonParse<Record<string, unknown> | null>(raw, null)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return {
    promptTokens: Number(parsed.promptTokens || 0),
    completionTokens: Number(parsed.completionTokens || 0),
    totalTokens: Number(parsed.totalTokens || 0),
  }
}

export function mapDraftRowToListItem(row: DraftDbRow): SeoDraftListItem {
  const article = parseArticleJson(row.article_json)
  const internalLinks = safeJsonParse<InternalLinkItem[]>(row.internal_links_json, [])
  const requestedSkillIds = safeJsonParse<number[]>(row.requested_skill_ids_json, [])
  const appliedSkills = safeJsonParse<AppliedSkillSnapshot[]>(row.applied_skills_json, [])
  const skillOverride: SkillOverride =
    row.skill_override_mode === 'CUSTOM'
      ? { mode: 'CUSTOM', skillIds: requestedSkillIds }
      : { mode: 'DEFAULT' }
  const wpStatus =
    row.wp_status === 'publish' || row.wp_status === 'draft' ? row.wp_status : null

  return {
    id: Number(row.id),
    siteId: Number(row.site_id),
    siteName: row.site_name ?? null,
    keyword: String(row.keyword ?? ''),
    brief: String(row.brief ?? ''),
    language: String(row.language ?? 'vi'),
    writingStyle: String(row.writing_style ?? 'professional'),
    articleLength: String(row.article_length ?? '1500-2500 words'),
    internalLinks: Array.isArray(internalLinks) ? internalLinks : [],
    skillOverride,
    appliedSkills: Array.isArray(appliedSkills) ? appliedSkills : [],
    seoTitle: article?.seoTitle ?? '',
    h1: article?.h1 ?? '',
    focusKeyword: (article?.focusKeyword ?? row.keyword ?? '').trim(),
    seoKeywords: article?.seoKeywords ?? [],
    metaDescription: article?.metaDescription ?? '',
    slug: String(row.slug ?? ''),
    status: (VALID_DRAFT_STATUSES.has(row.status) ? row.status : 'QUEUED') as SeoDraftStatus,
    errorMessage: row.error_message ?? null,
    tokenUsage: parseTokenUsage(row.token_usage_json),
    wpPostId: row.wp_post_id === null || row.wp_post_id === undefined ? null : Number(row.wp_post_id),
    wpUrl: row.wp_url ?? null,
    wpStatus,
    workflowInstanceId: row.workflow_instance_id ?? null,
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    publishedAt: row.published_at ?? null,
  }
}

export function mapDraftRowToDetail(row: DraftDbRow): SeoDraftDetail {
  return {
    ...mapDraftRowToListItem(row),
    articleJson: parseArticleJson(row.article_json),
    renderedHtml: String(row.rendered_html ?? ''),
  }
}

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

  const keywords = parseKeywordsInput(input.keywords)
  const brief =
    input.brief === undefined || input.brief === null
      ? ''
      : typeof input.brief === 'string'
        ? input.brief.trim()
        : (() => {
            throw new HTTPException(400, { message: 'Ghi chú bài viết (brief) phải là chuỗi văn bản.' })
          })()
  const language = parseOptionalTextField(input.language, 'language', site.brandProfile.language || 'vi')
  const writingStyle = parseOptionalTextField(input.writingStyle, 'writingStyle', 'professional')
  const articleLength = parseOptionalTextField(input.articleLength, 'articleLength', '1500-2500 words')
  const internalLinks = parseInternalLinksInput(input.internalLinks)
  const skillOverride = parseSkillOverrideInput(input.skillOverride)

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

  const statements = keywords.map((keyword) =>
    env.DB.prepare(
      `INSERT INTO seo_article_drafts (
        site_id, keyword, brief, language, writing_style, article_length,
        internal_links_json, skill_override_mode, requested_skill_ids_json,
        applied_skills_json, status, workflow_instance_id, created_by,
        created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?, ?)
      RETURNING *`,
    ).bind(
      site.id,
      keyword,
      brief,
      language,
      writingStyle,
      articleLength,
      json(internalLinks),
      skillOverride.mode,
      json(skillOverride.mode === 'CUSTOM' ? skillOverride.skillIds ?? [] : []),
      json(appliedSkills),
      workflowInstanceId,
      userId,
      timestamp,
      timestamp,
    ),
  )

  const batchResults = await env.DB.batch<DraftDbRow>(statements)
  const insertedRows: DraftDbRow[] = []
  for (const res of batchResults) {
    const row = res.results?.[0]
    if (row) {
      insertedRows.push({ ...row, site_name: site.name })
    }
  }

  const draftIds = insertedRows.map((row) => Number(row.id))
  if (draftIds.length !== keywords.length) {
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
           updated_at = ?
       WHERE id = ? AND status IN ('READY', 'PUBLISHED')`,
    )
    .bind(json(nextArticle), nextSlug, nextRenderedHtml, timestamp, draftId)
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

export async function publishDraft(
  env: CloudflareEnv,
  draftId: number,
  input: PublishDraftInput = {},
): Promise<SeoDraftDetail> {
  let publicationMode: 'DRAFT' | 'PUBLISH' = 'DRAFT'
  if (input.publicationMode !== undefined && input.publicationMode !== null) {
    if (input.publicationMode !== 'DRAFT' && input.publicationMode !== 'PUBLISH') {
      throw new HTTPException(400, {
        message: 'Chế độ xuất bản không hợp lệ (chỉ chấp nhận DRAFT hoặc PUBLISH).',
      })
    }
    publicationMode = input.publicationMode
  }

  const existing = await getDraftById(env.DB, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }

  if (existing.status !== 'READY' && existing.status !== 'PUBLISHED') {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý hoặc chưa sẵn sàng để đẩy lên WordPress.',
    })
  }

  const site = await getSeoSiteById(env.DB, existing.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  if (site.wpStatus !== 'CONNECTED') {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WordPress. Vui lòng kết nối WordPress trước khi đẩy bài.',
    })
  }

  const previousStatus: 'READY' | 'PUBLISHED' = existing.status

  // Atomic publish lock (Review Focus #4): bind exact validated previousStatus to prevent TOCTOU ABA race
  // (e.g. a concurrent request transitioning READY -> PUBLISHING -> PUBLISHED before this lock runs).
  const lockResult = await env.DB.prepare(
    `UPDATE seo_article_drafts
     SET status = 'PUBLISHING', updated_at = ?
     WHERE id = ? AND status = ?`,
  )
    .bind(nowIso(), draftId, previousStatus)
    .run()

  if (Number(lockResult.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được đẩy lên WordPress hoặc trạng thái đã thay đổi.',
    })
  }

  try {
    const lockedDraft = await getDraftById(env.DB, draftId)
    if (!lockedDraft) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
    }

    const credentials = await getSiteWordPressCredentials(env, site.id)
    if (!credentials) {
      throw new HTTPException(400, {
        message: 'Website chưa kết nối WordPress. Vui lòng kết nối WordPress trước khi đẩy bài.',
      })
    }

    const title = (lockedDraft.h1 || lockedDraft.seoTitle || lockedDraft.keyword).trim()
    const seoTitle = (lockedDraft.seoTitle || title).trim()
    const metaDescription = (lockedDraft.metaDescription || '').trim()
    const focusKeyword = (lockedDraft.focusKeyword || lockedDraft.keyword).trim()
    const seoKeywords = lockedDraft.seoKeywords
    const contentHtml = lockedDraft.renderedHtml.trim()

    if (!contentHtml) {
      throw new HTTPException(400, {
        message: 'Nội dung HTML của bản nháp đang trống, không thể đẩy lên WordPress.',
      })
    }

    const slug =
      lockedDraft.slug.trim() ||
      buildEvergreenSlug(title, site.brandProfile.slugPrefix || 'bai-viet')

    const published = await publishArticleToWordPress({
      site,
      credentials,
      title,
      seoTitle,
      metaDescription,
      focusKeyword,
      seoKeywords,
      contentHtml,
      slug,
      publicationMode,
      existingWpPostId: lockedDraft.wpPostId,
      conflictMode: 'CONFLICT_409',
    })

    const wpStatus: 'draft' | 'publish' = publicationMode === 'PUBLISH' ? 'publish' : 'draft'
    const publishedAt = nowIso()

    await env.DB.prepare(
      `UPDATE seo_article_drafts
       SET status = 'PUBLISHED',
           wp_post_id = ?,
           wp_url = ?,
           wp_status = ?,
           slug = ?,
           error_message = NULL,
           published_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        published.id,
        published.url,
        wpStatus,
        slug,
        publishedAt,
        publishedAt,
        draftId,
      )
      .run()

    try {
      await recordTrackedArticle(env.DB, {
        siteId: site.id,
        executionId: null,
        wpPostId: published.id,
        url: published.url,
        title: seoTitle,
        focusKeyword,
        wpStatus,
      })
    } catch (trackError) {
      console.warn(
        'Could not record tracked SEO article for writer draft:',
        trackError instanceof Error ? trackError.message : String(trackError),
      )
    }

    const refreshed = await getDraftById(env.DB, draftId)
    if (!refreshed) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
    }
    return refreshed
  } catch (error) {
    // Always restore previous status on error (WP 409 collision, WP 500, or disconnected WP)
    await env.DB.prepare(
      `UPDATE seo_article_drafts
       SET status = ?, updated_at = ?
       WHERE id = ? AND status = 'PUBLISHING'`,
    )
      .bind(previousStatus, nowIso(), draftId)
      .run()

    if (error instanceof HTTPException) {
      throw error
    }
    const message = error instanceof Error ? error.message : 'Đẩy bài lên WordPress thất bại.'
    throw new HTTPException(502, {
      message: `Không thể đẩy bài lên WordPress: ${message}`,
    })
  }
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
