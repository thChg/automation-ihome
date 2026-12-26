import type {
  CompetitorCoverageStatus,
  PriceExtractionSource,
  VariantClassification,
} from '../../api/products.api.ts'

export type PriceDiffResult = {
  diffVnd: number
  diffPct: number
  direction: 'HIGHER' | 'LOWER' | 'EQUAL'
}

export function computePriceDiff(
  ownEffectivePrice: number | null | undefined,
  marketMinPrice: number | null | undefined,
): PriceDiffResult | null {
  if (
    ownEffectivePrice == null ||
    !Number.isFinite(ownEffectivePrice) ||
    ownEffectivePrice <= 0 ||
    marketMinPrice == null ||
    !Number.isFinite(marketMinPrice) ||
    marketMinPrice <= 0
  ) {
    return null
  }
  const diffVnd = Math.round(ownEffectivePrice - marketMinPrice)
  const diffPct = Number(((diffVnd / marketMinPrice) * 100).toFixed(1))
  const direction = diffVnd > 0 ? 'HIGHER' : diffVnd < 0 ? 'LOWER' : 'EQUAL'
  return { diffVnd, diffPct, direction }
}

export function formatExtractionSourceLabel(
  source: PriceExtractionSource | string | null | undefined,
): string | null {
  switch (source) {
    case 'shopping':
      return 'Shopping'
    case 'json-ld':
      return 'JSON-LD'
    case 'meta':
      return 'Meta'
    case 'microdata':
      return 'Microdata'
    case 'embedded-json':
      return 'JSON nhúng'
    case 'dom':
      return 'DOM'
    case 'ai-html':
      return 'AI đọc HTML'
    case 'browser-ai':
      return 'Browser + AI'
    case 'snippet':
      return 'Snippet'
    default:
      return null
  }
}

export function formatCoverageStatusMeta(status: CompetitorCoverageStatus | string): {
  label: string
  variant: 'success' | 'info' | 'warning' | 'destructive' | 'secondary'
} {
  switch (status) {
    case 'FOUND_SHOPPING':
      return { label: 'Shopping', variant: 'success' }
    case 'FOUND_DIRECT':
      return { label: 'Trực tiếp', variant: 'success' }
    case 'FOUND_BROWSER':
      return { label: 'Browser + AI', variant: 'info' }
    case 'OUT_OF_STOCK':
      return { label: 'Hết hàng', variant: 'warning' }
    case 'BLOCKED':
      return { label: 'Bị chặn', variant: 'destructive' }
    default:
      return { label: 'Chưa thấy', variant: 'secondary' }
  }
}

export function formatVariantLabel(cls: VariantClassification | undefined): string | null {
  switch (cls) {
    case 'exact_match':
      return 'Đúng phiên bản'
    case 'different_variant':
      return 'Khác phiên bản'
    case 'wrong_model':
      return 'Sai model'
    case 'accessory':
      return 'Phụ kiện'
    case 'used_or_deposit':
      return 'Cũ / Cọc'
    case 'foreign_store':
      return 'Nước ngoài'
    default:
      return null
  }
}

export type SchedulePreset = 'DAILY' | 'EVERY_2_DAYS' | 'WEEKLY'

export function buildScheduleCronFromPreset(preset: SchedulePreset): string {
  switch (preset) {
    case 'EVERY_2_DAYS':
      return '0 8 */2 * *'
    case 'WEEKLY':
      return '0 8 * * 1'
    case 'DAILY':
    default:
      return '0 8 * * *'
  }
}
