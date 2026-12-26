import type { PriceExtractionSource } from '../products/pricing-parser'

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

export interface DiscoveredCompetitorLink {
  domain: string
  url: string
  status: CompetitorCoverageStatus
  price: number | null
  regularPrice?: number
  extractionSource?: PriceExtractionSource
}

export interface CompetitorPriceScanResult {
  query: string
  scanMode: PriceScanMode
  ownDomainExcluded: string | null
  items: CompetitorPriceItem[]
  competitorStatuses: CompetitorDomainStatus[]
  discoveredLinks: DiscoveredCompetitorLink[]
  lowestValidPrice: number | null
  marketMedianPrice: number | null
  highestValidPrice: number | null
  suggestedRegularPrice: number | null
  suggestedSalePrice: number | null
  warnings: string[]
}

export interface SavedCompetitorLinkInput {
  domain: string
  url: string
  source: 'AUTO' | 'MANUAL'
}

export interface ScanMarketPricesParams {
  productName: string
  ownDomain?: string | null
  ownBrandName?: string | null
  preferredDomains?: string[]
  savedLinks?: SavedCompetitorLinkInput[]
  referencePrice?: number | null
  scanMode?: PriceScanMode
  excludeMarketplaces?: boolean
  useAiFilter?: boolean
}
