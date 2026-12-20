import type {
  CompetitorPriceItem,
  ProductDraftStatus,
  ProductSpecItem,
} from '../../api/products.api.ts'
import {
  evaluateRankMathPreflight,
  type RankMathCheckItem,
} from '../writer/writer-helpers.ts'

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

export interface ProductSeoPreflightInput {
  h1: string
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  slug: string
  shortDescriptionHtml: string
  descriptionHtml: string
  siteDomain?: string | null
  images?: Array<{ altText?: string | null }>
}

const DRAFT_PLACEHOLDER_DETECT_RE =
  /\[\s*(?:Gợi ý ảnh|Ảnh minh họa|Hình minh họa|Chèn ảnh|Internal Link|External Link|Liên kết nội bộ|Liên kết ngoài|Cần bổ sung|Bổ sung|TODO|Placeholder|Ghi chú|Alt text)\b[^\]]*\]/iu

function stripHtmlForCheck(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .normalize('NFC')
    .trim()
}

function normalizeHost(rawDomain: string | null | undefined): string {
  const trimmed = String(rawDomain ?? '').trim()
  if (!trimmed) return ''
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    return new URL(withProto).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return trimmed.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] || ''
  }
}

export function evaluateProductSeoPreflight(input: ProductSeoPreflightInput): RankMathCheckItem[] {
  const baseChecks = evaluateRankMathPreflight({
    h1: input.h1,
    seoTitle: input.seoTitle,
    metaDescription: input.metaDescription,
    focusKeyword: input.focusKeyword,
    slug: input.slug,
  })

  // Upgrade H1 check to also warn when product H1 is an overly bare model code (< 5 words & < 24 chars)
  const cleanH1 = String(input.h1 ?? '').normalize('NFC').trim()
  const h1WordCount = cleanH1 ? cleanH1.split(/\s+/).length : 0
  const upgradedBase = baseChecks.map((check) => {
    if (check.key !== 'focus_keyword_in_h1' || !check.ok) return check
    if (h1WordCount < 5 && cleanH1.length < 24) {
      return {
        ...check,
        ok: false,
        detail: `H1 hơi cụt (${h1WordCount} từ) — nên bổ sung loại sản phẩm & thương hiệu trước mã model`,
      }
    }
    return check
  })

  const descHtml = String(input.descriptionHtml ?? '')
  const shortHtml = String(input.shortDescriptionHtml ?? '')
  const plainDesc = stripHtmlForCheck(descHtml)
  const descWords = plainDesc ? plainDesc.split(' ').length : 0
  const kwNormalized = String(input.focusKeyword ?? '').normalize('NFC').trim().toLowerCase()
  const descHasKeyword = kwNormalized.length > 0 && plainDesc.toLowerCase().includes(kwNormalized)
  const descHasH2 = /<h2\b/i.test(descHtml)
  const descHasToc = /wp-block-rank-math-toc-block|id=["']rank-math-toc["']/i.test(descHtml)

  const descOk = descWords >= 300 && descHasKeyword && descHasH2 && descHasToc
  const descDetail = !plainDesc
    ? 'Chưa có nội dung mô tả chi tiết'
    : !descHasKeyword
      ? `${descWords} từ — Chưa chứa Focus Keyword trong nội dung`
      : !descHasH2
        ? `${descWords} từ — Cần có tiêu đề phụ H2`
        : !descHasToc
          ? `${descWords} từ — Thiếu Mục lục Rank Math (rank-math/toc-block)`
          : descWords < 300
            ? `${descWords} từ (nên từ 300 từ trở lên)`
            : `${descWords} từ · Có H2, Focus Keyword & Mục lục TOC`

  // Check real internal & external links (ignoring #anchor, tel:, mailto:, zalo.me)
  const ownHost = normalizeHost(input.siteDomain)
  let internalCount = 0
  let externalCount = 0
  for (const match of descHtml.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const rawHref = (match[1] ?? match[2] ?? '').trim()
    if (!rawHref || rawHref.startsWith('#') || /^(?:tel|mailto|javascript):/i.test(rawHref)) {
      continue
    }
    if (rawHref.startsWith('/') && !rawHref.startsWith('//')) {
      internalCount += 1
      continue
    }
    try {
      const parsed = new URL(rawHref)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
      if (host === 'zalo.me' || host.endsWith('.zalo.me')) continue
      if (ownHost && host === ownHost) {
        internalCount += 1
      } else {
        externalCount += 1
      }
    } catch {
      // ignore malformed href
    }
  }

  const linksOk = internalCount >= 2
  const linksDetail =
    internalCount >= 2
      ? `${internalCount} link nội bộ${externalCount > 0 ? ` · ${externalCount} link ngoài` : ''}`
      : `Mới có ${internalCount} link nội bộ thật (cần tối thiểu 2–3 link nội bộ, không tính #toc/tel:)`

  // Check leftover draft placeholders [...]
  const placeholderMatch =
    DRAFT_PLACEHOLDER_DETECT_RE.exec(descHtml) ?? DRAFT_PLACEHOLDER_DETECT_RE.exec(shortHtml)
  const noPlaceholdersOk = !placeholderMatch
  const noPlaceholdersDetail = placeholderMatch
    ? `Còn sót ghi chú nháp: ${placeholderMatch[0].slice(0, 65)}`
    : 'Sạch ghi chú nháp ([Gợi ý ảnh], [Internal Link], [Cần bổ sung])'

  // Check image ALTs distinctness & length
  const images = input.images ?? []
  let imageAltsOk = true
  let imageAltsDetail = 'Chưa đính kèm ảnh'
  if (images.length > 0) {
    const cleanedAlts = images.map((img) =>
      String(img?.altText ?? '').normalize('NFC').replace(/\s+/g, ' ').trim(),
    )
    const missingCount = cleanedAlts.filter((a) => !a).length
    const overLongCount = cleanedAlts.filter((a) => a.length > 125).length
    const seen = new Set<string>()
    let duplicateCount = 0
    for (const alt of cleanedAlts) {
      if (!alt) continue
      const key = alt.toLowerCase()
      if (seen.has(key)) {
        duplicateCount += 1
      } else {
        seen.add(key)
      }
    }

    if (missingCount > 0) {
      imageAltsOk = false
      imageAltsDetail = `${missingCount}/${images.length} ảnh chưa có thẻ ALT tiếng Việt`
    } else if (duplicateCount > 0) {
      imageAltsOk = false
      imageAltsDetail = `${duplicateCount + 1}/${images.length} ảnh đang bị trùng lặp nội dung ALT`
    } else if (overLongCount > 0) {
      imageAltsOk = false
      imageAltsDetail = `${overLongCount} ảnh có ALT vượt quá 125 ký tự`
    } else {
      imageAltsOk = true
      imageAltsDetail = `${images.length}/${images.length} ảnh có ALT riêng biệt (≤ 125 ký tự)`
    }
  }

  return [
    ...upgradedBase,
    {
      key: 'description_html',
      label: 'Nội dung & Mục lục Rank Math',
      ok: descOk,
      detail: descDetail,
    },
    {
      key: 'internal_links',
      label: 'Liên kết nội bộ & liên kết ngoài',
      ok: linksOk,
      detail: linksDetail,
    },
    {
      key: 'no_placeholders',
      label: 'Không sót placeholder bản nháp',
      ok: noPlaceholdersOk,
      detail: noPlaceholdersDetail,
    },
    {
      key: 'image_alts',
      label: 'Thẻ ALT hình ảnh riêng biệt',
      ok: imageAltsOk,
      detail: imageAltsDetail,
    },
  ]
}
