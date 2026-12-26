import { HTTPException } from 'hono/http-exception'
import type { AiTokenUsage } from '../lib/ai-client'
import type { ArticleInlineImageItem } from '../seo/wp-media'
import type { GeneratedArticle } from '../seo/wp-publisher'
import {
  parseSkillOverride,
  type AppliedSkillSnapshot,
  type SkillOverride,
} from '../skills/types'
import {
  MAX_DRAFT_KEYWORDS,
  MAX_KEYWORD_LENGTH,
  VALID_DRAFT_STATUSES,
  type DraftDbRow,
  type InternalLinkItem,
  type SeoDraftDetail,
  type SeoDraftListItem,
  type SeoDraftStatus,
} from './types'

export const DRAFT_SELECT_COLUMNS = `
  d.id, d.site_id, s.name AS site_name, d.keyword, d.brief, d.language,
  d.writing_style, d.article_length, d.category_ids_json, d.internal_links_json,
  d.skill_override_mode, d.requested_skill_ids_json, d.applied_skills_json,
  d.article_json, d.slug, d.rendered_html, d.status, d.error_message,
  d.token_usage_json, d.wp_post_id, d.wp_url, d.wp_status,
  d.featured_media_id, d.featured_media_url, d.media_json,
  d.workflow_instance_id, d.created_by, d.created_at, d.updated_at, d.published_at,
  d.scheduled_at, d.auto_publish_scheduled
`

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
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

export function normalizeManualSlug(value: string): string {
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

export function parseKeywordsInput(raw: unknown): string[] {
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

export function parseCategoryIdsInput(raw: unknown): number[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new HTTPException(400, { message: 'Danh sách chuyên mục (categoryIds) phải là một mảng.' })
  }
  const seen = new Set<number>()
  const result: number[] = []
  for (const entry of raw) {
    let parsed: number
    if (typeof entry === 'number') {
      parsed = entry
    } else if (typeof entry === 'string' && /^\d+$/.test(entry.trim())) {
      parsed = Number(entry.trim())
    } else {
      throw new HTTPException(400, { message: 'ID chuyên mục WordPress không hợp lệ.' })
    }
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new HTTPException(400, { message: 'ID chuyên mục WordPress phải là số nguyên dương.' })
    }
    if (seen.has(parsed)) continue
    seen.add(parsed)
    result.push(parsed)
    if (result.length >= 10) break
  }
  return result
}

export function parseInternalLinksInput(raw: unknown): InternalLinkItem[] {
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

export function parseSkillOverrideInput(raw: unknown): SkillOverride {
  if (raw === undefined || raw === null) {
    return { mode: 'DEFAULT' }
  }
  const parsed = parseSkillOverride(raw)
  if (!parsed) {
    throw new HTTPException(400, { message: 'Cấu hình skillOverride không hợp lệ.' })
  }
  return parsed
}

export function parseScheduledAtInput(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') {
    throw new HTTPException(400, { message: 'Thời gian hẹn đăng (scheduledAt) không hợp lệ.' })
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new HTTPException(400, { message: 'Thời gian hẹn đăng (scheduledAt) không hợp lệ.' })
  }
  if (parsed.getTime() <= Date.now() + 30_000) {
    throw new HTTPException(400, { message: 'Thời gian hẹn đăng bài phải ở trong tương lai.' })
  }
  return parsed.toISOString()
}

export function parseScheduleIntervalHoursInput(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 24
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 720) {
    throw new HTTPException(400, {
      message: 'Khoảng giãn cách hẹn đăng phải từ 0 đến 720 giờ.',
    })
  }
  return parsed
}

export function parseOptionalTextField(raw: unknown, fieldName: string, fallback: string): string {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'string') {
    throw new HTTPException(400, { message: `Trường ${fieldName} phải là chuỗi văn bản.` })
  }
  const trimmed = raw.trim()
  return trimmed || fallback
}

export function parseArticleJson(raw: string | null): GeneratedArticle | null {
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
    warnings: Array.isArray(parsed.warnings)
      ? parsed.warnings.filter((item): item is string => typeof item === 'string')
      : [],
  }
}

export function parseTokenUsage(raw: string | null): AiTokenUsage | null {
  if (!raw) return null
  const parsed = safeJsonParse<Record<string, unknown> | null>(raw, null)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return {
    promptTokens: Number(parsed.promptTokens || 0),
    completionTokens: Number(parsed.completionTokens || 0),
    totalTokens: Number(parsed.totalTokens || 0),
  }
}

export function parseMediaItems(raw: string | null | undefined): ArticleInlineImageItem[] {
  const parsed = safeJsonParse<unknown>(raw, [])
  if (!Array.isArray(parsed)) return []
  const items: ArticleInlineImageItem[] = []
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const mediaId = Number(rec.mediaId)
    const url = typeof rec.url === 'string' ? rec.url.trim() : ''
    if (!Number.isSafeInteger(mediaId) || mediaId <= 0 || !url) continue
    items.push({
      mediaId,
      url,
      alt: typeof rec.alt === 'string' ? rec.alt : '',
      caption: typeof rec.caption === 'string' ? rec.caption : '',
      heading: typeof rec.heading === 'string' ? rec.heading : '',
    })
  }
  return items
}

export function mapDraftRowToListItem(row: DraftDbRow): SeoDraftListItem {
  const article = parseArticleJson(row.article_json)
  const rawCategoryIds = safeJsonParse<unknown[]>(row.category_ids_json, [])
  const categoryIds = Array.isArray(rawCategoryIds)
    ? [...new Set(rawCategoryIds.map((v) => Number(v)).filter((id) => Number.isSafeInteger(id) && id > 0))]
    : []
  const internalLinks = safeJsonParse<InternalLinkItem[]>(row.internal_links_json, [])
  const requestedSkillIds = safeJsonParse<number[]>(row.requested_skill_ids_json, [])
  const appliedSkills = safeJsonParse<AppliedSkillSnapshot[]>(row.applied_skills_json, [])
  const skillOverride: SkillOverride =
    row.skill_override_mode === 'CUSTOM'
      ? { mode: 'CUSTOM', skillIds: requestedSkillIds }
      : { mode: 'DEFAULT' }
  const wpStatus =
    row.wp_status === 'publish' || row.wp_status === 'draft' || row.wp_status === 'future'
      ? row.wp_status
      : null

  return {
    id: Number(row.id),
    siteId: Number(row.site_id),
    siteName: row.site_name ?? null,
    keyword: String(row.keyword ?? ''),
    brief: String(row.brief ?? ''),
    language: String(row.language ?? 'vi'),
    writingStyle: String(row.writing_style ?? 'professional'),
    articleLength: String(row.article_length ?? '1500-2500 words'),
    categoryIds,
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
    featuredMediaId:
      row.featured_media_id === null || row.featured_media_id === undefined
        ? null
        : Number(row.featured_media_id),
    featuredMediaUrl: row.featured_media_url ?? null,
    mediaItems: parseMediaItems(row.media_json),
    workflowInstanceId: row.workflow_instance_id ?? null,
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    publishedAt: row.published_at ?? null,
    scheduledAt: typeof row.scheduled_at === 'string' && row.scheduled_at.trim() ? row.scheduled_at : null,
    autoPublishScheduled: Number(row.auto_publish_scheduled || 0) === 1,
  }
}

export function mapDraftRowToDetail(row: DraftDbRow): SeoDraftDetail {
  return {
    ...mapDraftRowToListItem(row),
    articleJson: parseArticleJson(row.article_json),
    renderedHtml: String(row.rendered_html ?? ''),
  }
}
