import { apiClient } from './client'
import type { AppliedSkillSnapshot, SkillOverride } from './skills.api'
import type { AiTokenUsage } from './writer.api'

export type ProductDraftStatus =
  | 'QUEUED'
  | 'GENERATING'
  | 'READY'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'FAILED'

export type ProductStockStatus = 'instock' | 'outofstock'

export type ProductPublicationMode = 'DRAFT' | 'PUBLISH'

export interface ProductSpecItem {
  name: string
  value: string
}

export interface ProductSourceImage {
  id?: string
  sourceUrl?: string
  base64Data?: string
  contentType?: string
  altText?: string
  isFeatured?: boolean
  wpMediaId?: number
  wpMediaUrl?: string
}

export interface UploadedProductMedia {
  mediaId: number
  sourceUrl: string
  altText: string
  isFeatured: boolean
  originalUrl?: string
}

export interface ScrapedProductImage {
  url: string
  alt: string
}

export interface ScrapedProductSource {
  sourceUrl: string
  title: string
  sourceContent: string
  specs: ProductSpecItem[]
  images: ScrapedProductImage[]
  detectedPrice: number | null
}

export type PriceExtractionSource =
  | 'json-ld'
  | 'meta'
  | 'microdata'
  | 'embedded-json'
  | 'dom'
  | 'ai-html'
  | 'browser-ai'
  | 'shopping'
  | 'snippet'

export type PriceScanMode = 'SHOPPING_ONLY' | 'DEEP'

export type CompetitorCoverageStatus =
  | 'FOUND_SHOPPING'
  | 'FOUND_DIRECT'
  | 'FOUND_BROWSER'
  | 'NOT_FOUND'
  | 'BLOCKED'
  | 'OUT_OF_STOCK'

export type VariantClassification =
  | 'exact_match'
  | 'different_variant'
  | 'wrong_model'
  | 'accessory'
  | 'used_or_deposit'
  | 'foreign_store'

export interface CompetitorDomainStatus {
  domain: string
  status: CompetitorCoverageStatus
  productUrl: string | null
  title: string | null
  price: number | null
  regularPrice?: number
  extractionSource?: PriceExtractionSource
  linkSource?: 'AUTO' | 'MANUAL' | 'SHOPPING'
  detail?: string
}

export interface CompetitorPriceItem {
  id: string
  title: string
  source: string
  link: string
  price: number
  rawPrice: string
  regularPrice?: number
  thumbnail?: string
  extractionSource?: PriceExtractionSource
  matchedDomain?: string | null
  isMarketplace?: boolean
  variantClassification?: VariantClassification
  inStock?: boolean
  included: boolean
  excludedReason?: string
}

export interface CompetitorPriceScanResult {
  query: string
  scanMode?: PriceScanMode
  ownDomainExcluded: string | null
  items: CompetitorPriceItem[]
  competitorStatuses?: CompetitorDomainStatus[]
  lowestValidPrice: number | null
  marketMedianPrice?: number | null
  highestValidPrice: number | null
  suggestedRegularPrice: number | null
  suggestedSalePrice: number | null
  warnings: string[]
}

export interface ScanCompetitorPricesInput {
  productName: string
  siteId?: number
  ownDomain?: string
  referencePrice?: number | null
  scanMode?: PriceScanMode
  excludeMarketplaces?: boolean
  trackedProductId?: number
}

export interface ProductDraftSummary {
  id: number
  siteId: number
  siteName: string | null
  sourceUrl: string
  name: string
  regularPrice: number | null
  salePrice: number | null
  sku: string
  categoryIds: number[]
  stockStatus: ProductStockStatus
  insertInlineImages: boolean
  featuredImage: ProductSourceImage | null
  skillOverride: SkillOverride
  appliedSkills: AppliedSkillSnapshot[]
  slug: string
  focusKeyword: string
  seoTitle: string
  metaDescription: string
  seoKeywords: string[]
  status: ProductDraftStatus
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

export interface ProductDraftDetail extends ProductDraftSummary {
  sourceContent: string
  sourceSpecs: ProductSpecItem[]
  specs: ProductSpecItem[]
  selectedImages: ProductSourceImage[]
  uploadedMedia: UploadedProductMedia[]
  competitorPrices: CompetitorPriceItem[]
  shortDescriptionHtml: string
  descriptionHtml: string
  warnings: string[]
  regenerateInstruction: string | null
}

export interface ListProductDraftsParams {
  siteId?: number
  status?: ProductDraftStatus
  limit?: number
}

export interface CreateProductDraftInput {
  siteId: number
  name: string
  sourceUrl?: string
  sourceContent?: string
  specs?: ProductSpecItem[]
  selectedImages?: ProductSourceImage[]
  featuredImage?: ProductSourceImage | null
  competitorPrices?: CompetitorPriceItem[]
  regularPrice?: number | null
  salePrice?: number | null
  sku?: string
  categoryIds?: number[]
  stockStatus?: ProductStockStatus
  insertInlineImages?: boolean
  skillOverride?: SkillOverride
}

export interface UpdateProductDraftInput {
  name?: string
  sku?: string
  regularPrice?: number | null
  salePrice?: number | null
  stockStatus?: ProductStockStatus
  categoryIds?: number[]
  specs?: ProductSpecItem[]
  selectedImages?: ProductSourceImage[]
  featuredImage?: ProductSourceImage | null
  insertInlineImages?: boolean
  shortDescriptionHtml?: string
  descriptionHtml?: string
  focusKeyword?: string
  seoTitle?: string
  metaDescription?: string
  seoKeywords?: string[]
  slug?: string
  competitorPrices?: CompetitorPriceItem[]
  sourceUrl?: string
  sourceContent?: string
}

export interface RegenerateProductDraftInput {
  instruction?: string
  skillOverride?: SkillOverride
}

export interface PublishProductDraftInput {
  status?: 'draft' | 'publish'
  publicationMode?: ProductPublicationMode
}

export type PublishProductDraftResult = ProductDraftDetail

export interface DeleteProductDraftResult {
  deleted: true
  id: number
}

function buildProductDraftsListUrl(params?: ListProductDraftsParams): string {
  if (!params) return '/automation/products/drafts'
  const query = new URLSearchParams()
  if (params.siteId != null) query.set('siteId', String(params.siteId))
  if (params.status) query.set('status', params.status)
  if (params.limit != null) query.set('limit', String(params.limit))
  const qs = query.toString()
  return qs ? `/automation/products/drafts?${qs}` : '/automation/products/drafts'
}

export const scrapeProductUrl = (url: string) =>
  apiClient.post<ScrapedProductSource>('/automation/products/scrape-url', { url })

export const scanCompetitorPrices = (payload: ScanCompetitorPricesInput) =>
  apiClient.post<CompetitorPriceScanResult>('/automation/products/scan-prices', payload)

export const listProductDrafts = (params?: ListProductDraftsParams) =>
  apiClient.get<ProductDraftSummary[]>(buildProductDraftsListUrl(params))

export const getProductDraft = (id: number) =>
  apiClient.get<ProductDraftDetail>(`/automation/products/drafts/${id}`)

export const createProductDraft = (payload: CreateProductDraftInput) =>
  apiClient.post<ProductDraftDetail>('/automation/products/drafts', payload)

export const updateProductDraft = (id: number, payload: UpdateProductDraftInput) =>
  apiClient.patch<ProductDraftDetail>(`/automation/products/drafts/${id}`, payload)

export const regenerateProductDraft = (id: number, payload?: RegenerateProductDraftInput) =>
  apiClient.post<ProductDraftDetail>(`/automation/products/drafts/${id}/regenerate`, payload ?? {})

export const publishProductDraft = (id: number, payload?: PublishProductDraftInput) =>
  apiClient.post<PublishProductDraftResult>(
    `/automation/products/drafts/${id}/publish`,
    payload ?? { publicationMode: 'DRAFT' },
  )

export const deleteProductDraft = (id: number) =>
  apiClient.delete<DeleteProductDraftResult>(`/automation/products/drafts/${id}`)

export const productsApi = {
  scrapeProductUrl,
  scanCompetitorPrices,
  listProductDrafts,
  getProductDraft,
  createProductDraft,
  updateProductDraft,
  regenerateProductDraft,
  publishProductDraft,
  deleteProductDraft,
}
