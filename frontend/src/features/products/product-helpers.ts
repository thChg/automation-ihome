import type {
  CompetitorPriceItem,
  ProductDraftStatus,
  ProductSpecItem,
} from '../../api/products.api.ts'

export interface RecalculatedCompetitorPricing {
  lowestValidPrice: number | null
  highestValidPrice: number | null
  suggestedSalePrice: number | null
  suggestedRegularPrice: number | null
  includedCount: number
}

const PRODUCT_STATUS_LABELS: Record<ProductDraftStatus, string> = {
  QUEUED: 'Đang chờ xử lý',
  GENERATING: 'Đang tạo nội dung',
  READY: 'Sẵn sàng duyệt',
  PUBLISHING: 'Đang đăng WooCommerce',
  PUBLISHED: 'Đã đăng',
  FAILED: 'Thất bại',
}

export function formatVnd(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return '—'
  }
  const rounded = Math.round(amount)
  const sign = rounded < 0 ? '-' : ''
  const digits = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${sign}${digits} ₫`
}

export function parseVndInput(raw: string): number | null {
  const normalized = String(raw ?? '').normalize('NFC').trim().toLowerCase()
  if (!normalized) return null
  if (normalized.includes('-')) return null

  const stripped = normalized
    .replace(/vnđ|vnd|đồng|₫|đ/gu, ' ')
    .replace(/\s+/g, '')
    .trim()

  if (!stripped || !/^\d[\d.,]*$/.test(stripped)) return null

  const digitsOnly = stripped.replace(/[.,]/g, '')
  if (!digitsOnly) return null

  const parsed = Number.parseInt(digitsOnly, 10)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

export function recalculatePricesFromCompetitors(
  items: CompetitorPriceItem[],
  referencePrice?: number | null,
): RecalculatedCompetitorPricing {
  const validPrices = items
    .filter((item) => item.included && typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0)
    .map((item) => Math.round(item.price))

  if (validPrices.length === 0) {
    return {
      lowestValidPrice: null,
      highestValidPrice: null,
      suggestedSalePrice: null,
      suggestedRegularPrice: null,
      includedCount: 0,
    }
  }

  const lowestValidPrice = Math.min(...validPrices)
  const highestValidPrice = Math.max(...validPrices)
  const suggestedSalePrice = lowestValidPrice

  const validReferencePrice =
    typeof referencePrice === 'number' && Number.isFinite(referencePrice) && referencePrice > 0
      ? Math.round(referencePrice)
      : null

  let suggestedRegularPrice: number
  if (validReferencePrice !== null && validReferencePrice > lowestValidPrice) {
    suggestedRegularPrice = Math.max(validReferencePrice, highestValidPrice)
  } else if (highestValidPrice > lowestValidPrice) {
    suggestedRegularPrice = highestValidPrice
  } else {
    suggestedRegularPrice = lowestValidPrice
  }

  return {
    lowestValidPrice,
    highestValidPrice,
    suggestedSalePrice,
    suggestedRegularPrice,
    includedCount: validPrices.length,
  }
}

export function validateProductPricing(
  regularPrice: number | null,
  salePrice: number | null,
): string | null {
  if (regularPrice !== null) {
    if (!Number.isFinite(regularPrice) || regularPrice < 0) {
      return 'Giá gốc phải là số hợp lệ không âm.'
    }
  }
  if (salePrice !== null) {
    if (!Number.isFinite(salePrice) || salePrice < 0) {
      return 'Giá ưu đãi phải là số hợp lệ không âm.'
    }
  }
  if (salePrice !== null && regularPrice === null) {
    return 'Vui lòng nhập giá gốc trước khi thiết lập giá ưu đãi.'
  }
  if (salePrice !== null && regularPrice !== null && salePrice > regularPrice) {
    return 'Giá ưu đãi không được lớn hơn giá gốc.'
  }
  return null
}

export function parseSpecsFromText(raw: string): ProductSpecItem[] {
  const lines = String(raw ?? '').normalize('NFC').split(/\r?\n/)
  const specs: ProductSpecItem[] = []
  const seenKeys = new Set<string>()

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue

    let rawName = ''
    let rawValue = ''

    const tabIndex = trimmed.indexOf('\t')
    if (tabIndex !== -1) {
      rawName = trimmed.slice(0, tabIndex)
      rawValue = trimmed.slice(tabIndex + 1)
    } else {
      const colonMatch = /[:：]/.exec(trimmed)
      if (!colonMatch || colonMatch.index === undefined) continue
      rawName = trimmed.slice(0, colonMatch.index)
      rawValue = trimmed.slice(colonMatch.index + 1)
    }

    const name = rawName.replace(/[:：]+$/, '').replace(/\s+/g, ' ').trim()
    const value = rawValue.replace(/\s+/g, ' ').trim()
    if (!name || !value) continue

    const key = name.toLowerCase()
    if (seenKeys.has(key)) continue
    seenKeys.add(key)

    specs.push({ name, value })
  }

  return specs
}

export function formatSpecsToText(specs: ProductSpecItem[]): string {
  return specs
    .map((spec) => {
      const name = spec.name.trim()
      const value = spec.value.trim()
      return name && value ? `${name}: ${value}` : ''
    })
    .filter(Boolean)
    .join('\n')
}

export function getProductStatusLabel(status: ProductDraftStatus): string {
  return PRODUCT_STATUS_LABELS[status]
}
