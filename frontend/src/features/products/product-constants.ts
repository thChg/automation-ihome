import type {
  ProductDraftDetail,
  ProductDraftStatus,
  ProductDraftSummary,
  ProductStockStatus,
  SeoSite,
} from '../../api'
import { getProductStatusLabel } from './product-helpers'

export type ProductStatusFilter = 'ALL' | ProductDraftStatus

export const PRODUCTS_POLL_INTERVAL_MS = 3_000
export const PRODUCTS_LIST_LIMIT = 50

export const PRODUCT_STOCK_STATUS_OPTIONS: ReadonlyArray<{
  value: ProductStockStatus
  label: string
}> = [
  { value: 'instock', label: 'Còn hàng' },
  { value: 'outofstock', label: 'Hết hàng' },
]

export const PRODUCT_STATUS_META: Record<
  ProductDraftStatus,
  { label: string; badgeVariant: 'secondary' | 'info' | 'warning' | 'success' | 'destructive' }
> = {
  QUEUED: { label: getProductStatusLabel('QUEUED'), badgeVariant: 'secondary' },
  GENERATING: { label: getProductStatusLabel('GENERATING'), badgeVariant: 'info' },
  READY: { label: getProductStatusLabel('READY'), badgeVariant: 'warning' },
  PUBLISHING: { label: getProductStatusLabel('PUBLISHING'), badgeVariant: 'info' },
  PUBLISHED: { label: getProductStatusLabel('PUBLISHED'), badgeVariant: 'success' },
  FAILED: { label: getProductStatusLabel('FAILED'), badgeVariant: 'destructive' },
}

export const PRODUCT_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: ProductStatusFilter
  label: string
}> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'QUEUED', label: getProductStatusLabel('QUEUED') },
  { value: 'GENERATING', label: getProductStatusLabel('GENERATING') },
  { value: 'READY', label: getProductStatusLabel('READY') },
  { value: 'PUBLISHING', label: getProductStatusLabel('PUBLISHING') },
  { value: 'PUBLISHED', label: getProductStatusLabel('PUBLISHED') },
  { value: 'FAILED', label: getProductStatusLabel('FAILED') },
]

export function isProductDraftInProgress(status: ProductDraftStatus): boolean {
  return status === 'QUEUED' || status === 'GENERATING' || status === 'PUBLISHING'
}

export function pickDefaultProductSiteId(sites: SeoSite[]): number | null {
  const activeSites = sites.filter((site) => site.status === 'ACTIVE')
  if (activeSites.length === 0) return null
  const wcConnectedDefault = activeSites.find(
    (site) => site.isDefault && site.wcStatus === 'CONNECTED',
  )
  if (wcConnectedDefault) return wcConnectedDefault.id
  const defaultSite = activeSites.find((site) => site.isDefault)
  if (defaultSite) return defaultSite.id
  return activeSites[0].id
}

export function toProductSummary(detail: ProductDraftDetail): ProductDraftSummary {
  return {
    id: detail.id,
    siteId: detail.siteId,
    siteName: detail.siteName,
    sourceUrl: detail.sourceUrl,
    name: detail.name,
    regularPrice: detail.regularPrice,
    salePrice: detail.salePrice,
    sku: detail.sku,
    categoryIds: detail.categoryIds,
    stockStatus: detail.stockStatus,
    insertInlineImages: detail.insertInlineImages,
    featuredImage: detail.featuredImage,
    skillOverride: detail.skillOverride,
    appliedSkills: detail.appliedSkills,
    slug: detail.slug,
    focusKeyword: detail.focusKeyword,
    seoTitle: detail.seoTitle,
    metaDescription: detail.metaDescription,
    seoKeywords: detail.seoKeywords,
    status: detail.status,
    errorMessage: detail.errorMessage,
    tokenUsage: detail.tokenUsage,
    wcProductId: detail.wcProductId,
    wcProductUrl: detail.wcProductUrl,
    wcStatus: detail.wcStatus,
    workflowInstanceId: detail.workflowInstanceId,
    createdBy: detail.createdBy,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    publishedAt: detail.publishedAt,
  }
}

export function extractHttpStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const status = (error as { response?: { status?: unknown } }).response?.status
    if (typeof status === 'number') return status
  }
  return null
}
