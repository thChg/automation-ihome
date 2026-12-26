import type { CloudflareEnv } from '../lib/types'
import { scanMarketPrices } from '../pricing/engine'
import type {
  CompetitorCoverageStatus,
  CompetitorDomainStatus,
  CompetitorPriceItem,
  CompetitorPriceScanResult,
  PriceScanMode,
  VariantClassification,
} from '../pricing/types'
import {
  extractPriceFromProductHtml,
  extractReadablePriceText,
  extractVndPriceFromSnippet,
  parseVndPrice,
} from './pricing-parser'
import type { ExtractedProductPrice, PriceExtractionSource } from './pricing-parser'

export {
  extractPriceFromProductHtml,
  extractReadablePriceText,
  extractVndPriceFromSnippet,
  parseVndPrice,
}
export type {
  CompetitorCoverageStatus,
  CompetitorDomainStatus,
  CompetitorPriceItem,
  CompetitorPriceScanResult,
  ExtractedProductPrice,
  PriceExtractionSource,
  PriceScanMode,
  VariantClassification,
}

export async function searchGoogleShoppingPrices(
  env: CloudflareEnv,
  params: {
    productName: string
    ownDomain?: string | null
    ownBrandName?: string | null
    preferredDomains?: string[]
    savedLinks?: Array<{ domain: string; url: string; source: 'AUTO' | 'MANUAL' }>
    referencePrice?: number | null
    scanMode?: PriceScanMode
    excludeMarketplaces?: boolean
    useAiFilter?: boolean
  },
): Promise<CompetitorPriceScanResult> {
  return scanMarketPrices(env, {
    productName: params.productName,
    ownDomain: params.ownDomain,
    ownBrandName: params.ownBrandName,
    preferredDomains: params.preferredDomains,
    savedLinks: params.savedLinks,
    referencePrice: params.referencePrice,
    scanMode: params.scanMode ?? 'DEEP',
    excludeMarketplaces: params.excludeMarketplaces,
    useAiFilter: params.useAiFilter,
  })
}
