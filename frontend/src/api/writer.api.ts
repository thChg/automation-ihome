import { apiClient } from './client'
import type { AppliedSkillSnapshot, SkillOverride } from './skills.api'

export type SeoDraftStatus =
  | 'QUEUED'
  | 'GENERATING'
  | 'READY'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'FAILED'

export type WriterPublicationMode = 'DRAFT' | 'PUBLISH'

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

export interface ListDraftsParams {
  siteId?: number
  status?: SeoDraftStatus
  limit?: number
}

export interface CreateDraftsPayload {
  siteId: number
  keywords: string[]
  brief?: string
  language?: string
  writingStyle?: string
  articleLength?: string
  internalLinks?: InternalLinkItem[]
  skillOverride?: SkillOverride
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
}

export interface RegenerateDraftPayload {
  brief?: string
  skillOverride?: SkillOverride
  articleLength?: string
  writingStyle?: string
  language?: string
  internalLinks?: InternalLinkItem[]
}

export interface PublishDraftPayload {
  publicationMode?: WriterPublicationMode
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
