import type { AiTokenUsage } from '../lib/ai-client'
import type { AppliedSkillSnapshot, SkillOverride } from '../skills/types'
import type { CompetitorPriceItem } from './pricing'
import type { WooProductSpec } from './wc-client'

export type WcProductDraftStatus =
  | 'QUEUED'
  | 'GENERATING'
  | 'READY'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'FAILED'

export const WC_PRODUCT_DRAFT_STATUSES: readonly WcProductDraftStatus[] = [
  'QUEUED',
  'GENERATING',
  'READY',
  'PUBLISHING',
  'PUBLISHED',
  'FAILED',
] as const

export type WcStockStatus = 'instock' | 'outofstock'

export interface ProductDraftImage {
  id?: string
  sourceUrl?: string
  base64Data?: string
  contentType?: string
  altText?: string
  caption?: string
  isFeatured?: boolean
  wpMediaId?: number
  wpMediaUrl?: string
}

export interface UploadedProductMedia {
  mediaId: number
  sourceUrl: string
  altText: string
  caption?: string
  isFeatured: boolean
  originalUrl?: string
}

export interface GeneratedWooProduct {
  name?: string
  productTitle?: string
  shortDescriptionHtml: string
  descriptionHtml: string
  specs: WooProductSpec[]
  imageAlts?: string[]
  imageCaptions?: string[]
  focusKeyword: string
  seoTitle: string
  metaDescription: string
  seoKeywords: string[]
  slug: string
  warnings?: string[]
  regenerateInstruction?: string | null
}

export interface WcProductDraftListItem {
  id: number
  siteId: number
  siteName: string | null
  sourceUrl: string
  name: string
  regularPrice: number | null
  salePrice: number | null
  sku: string
  categoryIds: number[]
  stockStatus: WcStockStatus
  insertInlineImages: boolean
  featuredImage: ProductDraftImage | null
  skillOverride: SkillOverride
  appliedSkills: AppliedSkillSnapshot[]
  slug: string
  focusKeyword: string
  seoTitle: string
  metaDescription: string
  seoKeywords: string[]
  status: WcProductDraftStatus
  errorMessage: string | null
  tokenUsage: AiTokenUsage | null
  wcProductId: number | null
  wcProductUrl: string | null
  wcStatus: 'draft' | 'publish' | null
  workflowInstanceId: string | null
  createdBy: number | null
  createdAt: string
  updatedAt: string
  publishedAt: string | null
}

export interface WcProductDraftDetail extends WcProductDraftListItem {
  sourceContent: string
  sourceSpecs: WooProductSpec[]
  specs: WooProductSpec[]
  selectedImages: ProductDraftImage[]
  uploadedMedia: UploadedProductMedia[]
  competitorPrices: CompetitorPriceItem[]
  shortDescriptionHtml: string
  descriptionHtml: string
  warnings: string[]
  regenerateInstruction: string | null
}

export interface WcProductWorkflowParams {
  draftId: number
}

export interface ListProductDraftsFilter {
  siteId?: number
  status?: WcProductDraftStatus
  limit?: number
}

export interface CreateProductDraftInput {
  siteId: unknown
  name?: unknown
  productName?: unknown
  sourceUrl?: unknown
  sourceContent?: unknown
  specs?: unknown
  sourceSpecs?: unknown
  selectedImages?: unknown
  sourceImages?: unknown
  featuredImage?: unknown
  competitorPrices?: unknown
  regularPrice?: unknown
  salePrice?: unknown
  sku?: unknown
  categoryIds?: unknown
  stockStatus?: unknown
  insertInlineImages?: unknown
  skillOverride?: unknown
}

export interface UpdateProductDraftInput {
  name?: unknown
  productName?: unknown
  sku?: unknown
  regularPrice?: unknown
  salePrice?: unknown
  stockStatus?: unknown
  categoryIds?: unknown
  specs?: unknown
  selectedImages?: unknown
  featuredImage?: unknown
  insertInlineImages?: unknown
  shortDescriptionHtml?: unknown
  descriptionHtml?: unknown
  focusKeyword?: unknown
  seoTitle?: unknown
  metaDescription?: unknown
  seoKeywords?: unknown
  slug?: unknown
  competitorPrices?: unknown
  sourceUrl?: unknown
  sourceContent?: unknown
}

export interface RegenerateProductDraftInput {
  instruction?: unknown
  skillOverride?: unknown
}

export interface PublishProductDraftInput {
  status?: unknown
  publicationMode?: unknown
}

export interface ProductDraftDbRow {
  id: number
  site_id: number
  site_name?: string | null
  source_url: string
  product_name: string
  source_content: string
  source_specs_json: string
  source_images_json: string
  competitor_prices_json: string
  regular_price: number | null
  sale_price: number | null
  sku: string
  category_ids_json: string
  stock_status: string
  insert_inline_images: number
  skill_override_mode: string
  requested_skill_ids_json: string
  applied_skills_json: string
  generated_json: string | null
  short_description_html: string
  description_html: string
  specs_json: string
  slug: string
  focus_keyword: string
  seo_title: string
  meta_description: string
  seo_keywords_json: string
  status: string
  error_message: string | null
  token_usage_json: string | null
  wc_product_id: number | null
  wc_url: string | null
  wc_status: string | null
  uploaded_media_json: string
  workflow_instance_id: string | null
  created_by: number | null
  created_at: string
  updated_at: string
  published_at: string | null
}
