import { apiClient } from './client'
import type { AppliedSkillSnapshot, SkillOverride } from './skills.api'

export type SeoDraftStatus =
  | 'QUEUED'
  | 'GENERATING'
  | 'READY'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'FAILED'

export type WriterPublicationMode = 'DRAFT' | 'PUBLISH' | 'FUTURE'

export interface InternalLinkItem {
  label: string
  url: string
}

export interface AiTokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface GeneratedArticleSection {
  heading: string
  level: 2 | 3
  content: string
}

export interface GeneratedArticleFaqItem {
  question: string
  answer: string
}

export interface GeneratedArticle {
  seoTitle: string
  h1: string
  focusKeyword?: string
  sections: GeneratedArticleSection[]
  introduction: string
  conclusion: string
  metaDescription: string
  seoKeywords: string[]
  faq?: GeneratedArticleFaqItem[]
  warnings?: string[]
}

export interface ArticleInlineImageItem {
  mediaId: number
  url: string
  alt: string
  caption: string
  heading: string
}

export interface WordPressMediaCandidate {
  id: number
  url: string
  title: string
  altText: string
  caption: string
  filename: string
  width: number | null
  height: number | null
}

export interface SuggestedTopicItem {
  keyword: string
  title: string
  brief: string
  intent: string
  reasonNotDuplicate: string
}

export interface SuggestTopicsPayload {
  siteId: number
  keyword: string
  count?: number
  language?: string
}

export interface SuggestTopicsResponse {
  topics: SuggestedTopicItem[]
  checkedExistingCount: number
  warnings: string[]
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
  categoryIds: number[]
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
  wpStatus: 'draft' | 'publish' | 'future' | null
  featuredMediaId: number | null
  featuredMediaUrl: string | null
  mediaItems: ArticleInlineImageItem[]
  workflowInstanceId: string | null
  createdBy: number | null
  createdAt: string
  updatedAt: string
  publishedAt: string | null
  scheduledAt: string | null
  autoPublishScheduled: boolean
}

export interface SeoDraftDetail extends SeoDraftListItem {
  articleJson: GeneratedArticle | null
  renderedHtml: string
}

export interface ListDraftsParams {
  siteId?: number
  status?: SeoDraftStatus
  limit?: number
}

export interface CreateDraftItemPayload {
  keyword: string
  brief?: string
}

export interface CreateDraftsPayload {
  siteId: number
  keywords?: string[]
  items?: CreateDraftItemPayload[]
  brief?: string
  language?: string
  writingStyle?: string
  articleLength?: string
  categoryIds?: number[]
  internalLinks?: InternalLinkItem[]
  skillOverride?: SkillOverride
  scheduledAt?: string
  scheduleIntervalHours?: number
  autoPublishScheduled?: boolean
}

export interface CreateDraftsResponse {
  workflowInstanceId: string
  drafts: SeoDraftListItem[]
  appliedSkills: AppliedSkillSnapshot[]
  warnings: string[]
}

export interface UpdateDraftPayload {
  seoTitle?: string
  h1?: string
  focusKeyword?: string
  seoKeywords?: string[]
  slug?: string
  metaDescription?: string
  renderedHtml?: string
  featuredMediaId?: number | null
  featuredMediaUrl?: string | null
  categoryIds?: number[]
}

export interface RegenerateDraftPayload {
  brief?: string
  skillOverride?: SkillOverride
  articleLength?: string
  writingStyle?: string
  language?: string
  categoryIds?: number[]
  internalLinks?: InternalLinkItem[]
}

export interface PublishDraftPayload {
  publicationMode?: WriterPublicationMode
  scheduledAt?: string
}

export interface DeleteDraftResponse {
  deleted: true
  id: number
}

function buildDraftsListUrl(params?: ListDraftsParams): string {
  if (!params) return '/automation/writer/drafts'
  const query = new URLSearchParams()
  if (params.siteId != null) query.set('siteId', String(params.siteId))
  if (params.status) query.set('status', params.status)
  if (params.limit != null) query.set('limit', String(params.limit))
  const qs = query.toString()
  return qs ? `/automation/writer/drafts?${qs}` : '/automation/writer/drafts'
}

export const writerApi = {
  listMedia: (siteId: number, query = '') => {
    const params = new URLSearchParams({ siteId: String(siteId) })
    if (query.trim()) params.set('q', query.trim())
    return apiClient.get<{ items: WordPressMediaCandidate[] }>(
      `/automation/writer/media?${params.toString()}`,
    )
  },
  suggestTopics: (payload: SuggestTopicsPayload) =>
    apiClient.post<SuggestTopicsResponse>('/automation/writer/suggest-topics', payload),
  listDrafts: (params?: ListDraftsParams) =>
    apiClient.get<SeoDraftListItem[]>(buildDraftsListUrl(params)),
  getDraft: (id: number) =>
    apiClient.get<SeoDraftDetail>(`/automation/writer/drafts/${id}`),
  createDrafts: (payload: CreateDraftsPayload) =>
    apiClient.post<CreateDraftsResponse>('/automation/writer/drafts', payload),
  updateDraft: (id: number, payload: UpdateDraftPayload) =>
    apiClient.patch<SeoDraftDetail>(`/automation/writer/drafts/${id}`, payload),
  regenerateDraft: (id: number, payload?: RegenerateDraftPayload) =>
    apiClient.post<SeoDraftDetail>(`/automation/writer/drafts/${id}/regenerate`, payload ?? {}),
  publishDraft: (id: number, payload?: PublishDraftPayload) =>
    apiClient.post<SeoDraftDetail>(`/automation/writer/drafts/${id}/publish`, payload ?? { publicationMode: 'DRAFT' }),
  deleteDraft: (id: number) =>
    apiClient.delete<DeleteDraftResponse>(`/automation/writer/drafts/${id}`),
}
