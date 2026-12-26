import type { AiTokenUsage } from '../lib/ai-client'
import type { ArticleInlineImageItem } from '../seo/wp-media'
import type { GeneratedArticle } from '../seo/wp-publisher'
import type { AppliedSkillSnapshot, SkillOverride } from '../skills/types'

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

export const VALID_DRAFT_STATUSES = new Set<string>(SEO_DRAFT_STATUSES)
export const MAX_DRAFT_KEYWORDS = 10
export const MAX_KEYWORD_LENGTH = 300
export const DEFAULT_DRAFT_LIMIT = 30
export const MAX_DRAFT_LIMIT = 100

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

export interface CreateDraftItemInput {
  keyword: string
  brief?: string
  scheduledAt?: string
}

export interface CreateDraftsInput {
  siteId: unknown
  keywords?: unknown
  items?: unknown
  brief?: unknown
  language?: unknown
  writingStyle?: unknown
  articleLength?: unknown
  categoryIds?: unknown
  internalLinks?: unknown
  skillOverride?: unknown
  scheduledAt?: unknown
  scheduleIntervalHours?: unknown
  autoPublishScheduled?: unknown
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
  featuredMediaId?: unknown
  featuredMediaUrl?: unknown
  categoryIds?: unknown
}

export interface SuggestTopicsInput {
  siteId: unknown
  keyword: unknown
  count?: unknown
  language?: unknown
}

export interface SuggestedTopicItem {
  keyword: string
  title: string
  brief: string
  intent: string
  reasonNotDuplicate: string
}

export interface SuggestTopicsResult {
  topics: SuggestedTopicItem[]
  checkedExistingCount: number
  warnings: string[]
}

export interface RegenerateDraftInput {
  brief?: unknown
  skillOverride?: unknown
  articleLength?: unknown
  writingStyle?: unknown
  language?: unknown
  categoryIds?: unknown
  internalLinks?: unknown
}

export interface PublishDraftInput {
  publicationMode?: unknown
  scheduledAt?: unknown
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
  category_ids_json?: string | null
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
  featured_media_id?: number | null
  featured_media_url?: string | null
  media_json?: string | null
  workflow_instance_id: string | null
  created_by: number | null
  created_at: string
  updated_at: string
  published_at: string | null
  scheduled_at?: string | null
  auto_publish_scheduled?: number | null
}
