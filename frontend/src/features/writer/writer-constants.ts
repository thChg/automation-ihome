import type { SeoDraftDetail, SeoDraftListItem, SeoDraftStatus, SeoSite } from '../../api'

export type DraftStatusFilter = 'ALL' | SeoDraftStatus

export const WRITER_POLL_INTERVAL_MS = 3_000
export const WRITER_LIST_LIMIT = 50

export const ARTICLE_LENGTH_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '800-1500 words', label: 'Ngắn gọn (800 – 1.500 từ)' },
  { value: '1500-2500 words', label: 'Tiêu chuẩn SEO (1.500 – 2.500 từ)' },
  { value: '2500-3500 words', label: 'Chuyên sâu (2.500 – 3.500 từ)' },
]

export const WRITING_STYLE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'professional', label: 'Chuyên nghiệp, tin cậy' },
  { value: 'consultative', label: 'Tư vấn thân thiện, dễ hiểu' },
  { value: 'technical', label: 'Kỹ thuật chuyên sâu' },
  { value: 'persuasive', label: 'Thuyết phục, định hướng chuyển đổi' },
]

export const LANGUAGE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'Tiếng Anh' },
]

export const SCHEDULE_INTERVAL_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '24', label: 'Cách nhau 1 ngày (24 giờ)' },
  { value: '48', label: 'Cách nhau 2 ngày (48 giờ)' },
  { value: '12', label: 'Cách nhau 12 giờ' },
  { value: '6', label: 'Cách nhau 6 giờ' },
  { value: '2', label: 'Cách nhau 2 giờ' },
  { value: '1', label: 'Cách nhau 1 giờ' },
  { value: '0', label: 'Cùng một giờ' },
]

export const DRAFT_STATUS_META: Record<
  SeoDraftStatus,
  { label: string; badgeVariant: 'secondary' | 'info' | 'warning' | 'success' | 'destructive' }
> = {
  QUEUED: { label: 'Đang xếp hàng', badgeVariant: 'secondary' },
  GENERATING: { label: 'Đang viết…', badgeVariant: 'info' },
  READY: { label: 'Chờ duyệt', badgeVariant: 'warning' },
  PUBLISHING: { label: 'Đang đẩy WP…', badgeVariant: 'info' },
  PUBLISHED: { label: 'Đã đẩy WP', badgeVariant: 'success' },
  FAILED: { label: 'Lỗi', badgeVariant: 'destructive' },
}

export const DRAFT_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: DraftStatusFilter
  label: string
}> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'QUEUED', label: 'Đang xếp hàng' },
  { value: 'GENERATING', label: 'Đang viết' },
  { value: 'READY', label: 'Chờ duyệt' },
  { value: 'PUBLISHED', label: 'Đã đẩy WP' },
  { value: 'FAILED', label: 'Lỗi' },
]

export function isDraftInProgress(status: SeoDraftStatus): boolean {
  return status === 'QUEUED' || status === 'GENERATING'
}

export function pickDefaultWriterSiteId(sites: SeoSite[]): number | null {
  const activeSites = sites.filter((site) => site.status === 'ACTIVE')
  if (activeSites.length === 0) return null
  const defaultSite = activeSites.find((site) => site.isDefault)
  return defaultSite ? defaultSite.id : activeSites[0].id
}

export function toWriterListItem(detail: SeoDraftDetail): SeoDraftListItem {
  return {
    id: detail.id,
    siteId: detail.siteId,
    siteName: detail.siteName,
    keyword: detail.keyword,
    brief: detail.brief,
    language: detail.language,
    writingStyle: detail.writingStyle,
    articleLength: detail.articleLength,
    categoryIds: detail.categoryIds,
    internalLinks: detail.internalLinks,
    skillOverride: detail.skillOverride,
    appliedSkills: detail.appliedSkills,
    seoTitle: detail.seoTitle,
    h1: detail.h1,
    focusKeyword: detail.focusKeyword,
    seoKeywords: detail.seoKeywords,
    metaDescription: detail.metaDescription,
    slug: detail.slug,
    status: detail.status,
    errorMessage: detail.errorMessage,
    tokenUsage: detail.tokenUsage,
    wpPostId: detail.wpPostId,
    wpUrl: detail.wpUrl,
    wpStatus: detail.wpStatus,
    featuredMediaId: detail.featuredMediaId,
    featuredMediaUrl: detail.featuredMediaUrl,
    mediaItems: detail.mediaItems,
    workflowInstanceId: detail.workflowInstanceId,
    createdBy: detail.createdBy,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    publishedAt: detail.publishedAt,
    scheduledAt: detail.scheduledAt,
    autoPublishScheduled: detail.autoPublishScheduled,
  }
}
