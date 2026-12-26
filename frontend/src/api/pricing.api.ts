import { apiClient } from './client'
import type {
  CompetitorDomainStatus,
  CompetitorPriceItem,
  CompetitorPriceScanResult,
  PriceScanMode,
} from './products.api'

export interface TrackedProduct {
  id: number
  siteId: number
  wcProductId: number
  name: string
  sku: string
  slug: string
  permalink: string
  imageUrl: string
  wcType: string
  wcStatus: string
  currentRegularPrice: number | null
  currentSalePrice: number | null
  monitorEnabled: boolean
  alertThresholdPct: number
  alertThresholdVnd: number
  excludeMarketplaces: boolean
  lastScannedAt: string | null
  lastMarketMinPrice: number | null
  lastMarketMedianPrice: number | null
  lastOwnDiffPct: number | null
  lastScanStatus: string
  createdAt: string
  updatedAt: string
}

export interface CompetitorLink {
  id: number
  trackedProductId: number
  competitorDomain: string
  productUrl: string
  source: 'AUTO' | 'MANUAL'
  lastStatus: string
  lastPrice: number | null
  lastRegularPrice: number | null
  lastExtractionSource: string | null
  lastCheckedAt: string | null
  updatedAt: string
}

export interface PriceScanSnapshotSummary {
  id: number
  trackedProductId: number
  triggerType: 'MANUAL' | 'SCHEDULED'
  scanMode: PriceScanMode
  ownRegularPrice: number | null
  ownSalePrice: number | null
  marketMinPrice: number | null
  marketMedianPrice: number | null
  marketMaxPrice: number | null
  validCount: number
  createdAt: string
}

export interface PriceScanSnapshotDetail extends PriceScanSnapshotSummary {
  competitorStatuses: CompetitorDomainStatus[]
  items: CompetitorPriceItem[]
  warnings: string[]
}

export interface TrackedProductDetail {
  product: TrackedProduct
  competitorDomains: string[]
  competitorLinks: CompetitorLink[]
  latestSnapshot: PriceScanSnapshotDetail | null
  history: PriceScanSnapshotSummary[]
}

export interface SyncCatalogResult {
  synced: number
  created: number
  updated: number
  totalRemote: number
}

export interface ScanTrackedProductResponse {
  scan: CompetitorPriceScanResult
  detail: TrackedProductDetail
  alertCreated: boolean
}

export interface PriceMonitorSchedule {
  siteId: number
  enabled: boolean
  cronExpression: string
  timezone: string
  defaultThresholdPct: number
  defaultThresholdVnd: number
  excludeMarketplaces: boolean
  maxProductsPerRun: number
  nextRunAt: string | null
  lastRunAt: string | null
  lastRunStatus: string | null
  lastRunSummary: Record<string, unknown> | null
  updatedAt: string | null
}

export type TrackedProductFilter = 'all' | 'overpriced' | 'monitored' | 'never_scanned'

function buildProductsQuery(params?: {
  siteId?: number
  search?: string
  filter?: TrackedProductFilter
  limit?: number
}): string {
  if (!params) return '/automation/pricing/products'
  const query = new URLSearchParams()
  if (params.siteId != null) query.set('siteId', String(params.siteId))
  if (params.search?.trim()) query.set('search', params.search.trim())
  if (params.filter && params.filter !== 'all') query.set('filter', params.filter)
  if (params.limit != null) query.set('limit', String(params.limit))
  const qs = query.toString()
  return qs ? `/automation/pricing/products?${qs}` : '/automation/pricing/products'
}

export const pricingApi = {
  listProducts: (params?: {
    siteId?: number
    search?: string
    filter?: TrackedProductFilter
    limit?: number
  }) => apiClient.get<TrackedProduct[]>(buildProductsQuery(params)),

  syncProducts: (siteId: number) =>
    apiClient.post<SyncCatalogResult>('/automation/pricing/products/sync', { siteId }),

  getProductDetail: (id: number) =>
    apiClient.get<TrackedProductDetail>(`/automation/pricing/products/${id}/detail`),

  updateProductSettings: (
    id: number,
    payload: {
      monitorEnabled?: boolean
      alertThresholdPct?: number
      alertThresholdVnd?: number
      excludeMarketplaces?: boolean
    },
  ) => apiClient.patch<TrackedProduct>(`/automation/pricing/products/${id}`, payload),

  scanProduct: (id: number, scanMode: PriceScanMode = 'DEEP') =>
    apiClient.post<ScanTrackedProductResponse>(`/automation/pricing/products/${id}/scan`, {
      scanMode,
    }),

  upsertCompetitorLink: (id: number, payload: { competitorDomain: string; productUrl: string }) =>
    apiClient.put<CompetitorLink>(`/automation/pricing/products/${id}/competitor-links`, payload),

  deleteCompetitorLink: (id: number, domain: string) =>
    apiClient.delete<{ deleted: true; domain: string }>(
      `/automation/pricing/products/${id}/competitor-links/${encodeURIComponent(domain)}`,
    ),

  applyProductPrice: (id: number, payload: { regularPrice: number; salePrice: number | null }) =>
    apiClient.post<TrackedProduct>(`/automation/pricing/products/${id}/apply-price`, payload),

  getSchedule: (siteId: number) =>
    apiClient.get<PriceMonitorSchedule>(`/automation/pricing/schedule?siteId=${siteId}`),

  saveSchedule: (payload: {
    siteId: number
    enabled: boolean
    cronExpression: string
    timezone?: string
    defaultThresholdPct?: number
    defaultThresholdVnd?: number
    excludeMarketplaces?: boolean
    maxProductsPerRun?: number
  }) => apiClient.put<PriceMonitorSchedule>('/automation/pricing/schedule', payload),

  runScheduleNow: (siteId: number) =>
    apiClient.post<{ workflowId: string; siteId: number }>(
      '/automation/pricing/schedule/run-now',
      { siteId },
    ),
}
