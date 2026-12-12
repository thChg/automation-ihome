import { HTTPException } from 'hono/http-exception'
import { requestAiChatJson } from '../ai-client'
import { integrationCredentials } from '../integrations'
import type { CloudflareEnv } from '../types'

export interface CompetitorPriceItem {
  id: string
  title: string
  source: string
  link: string
  price: number
  rawPrice: string
  thumbnail?: string
  included: boolean
  excludedReason?: string
}

export interface CompetitorPriceScanResult {
  query: string
  ownDomainExcluded: string | null
  items: CompetitorPriceItem[]
  lowestValidPrice: number | null
  highestValidPrice: number | null
  suggestedRegularPrice: number | null
  suggestedSalePrice: number | null
  warnings: string[]
}

const ACCESSORY_KEYWORDS = [
  'phụ kiện',
  'khăn lau',
  'chổi',
  'túi rác',
  'lõi lọc',
  'màng lọc',
  'nước lau',
  'pin thay thế',
  'củ sạc',
  'bộ sạc',
  'dây sạc',
  'đế sạc rời',
  'cáp',
  'ốp',
  'bao da',
  'miếng dán',
  'adapter',
  'dock sạc rời',
  'linh kiện',
  'thay thế',
] as const

const USED_KEYWORDS = [
  'cũ',
  'like new',
  '99%',
  '98%',
  'đã qua sử dụng',
  'trưng bày',
  'refurbished',
] as const

const RENTAL_DEPOSIT_KEYWORDS = [
  'đặt cọc',
  'cọc',
  'thuê',
  'trả góp từ',
] as const

export function parseVndPrice(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null
  }
  if (typeof raw !== 'string') return null

  const normalized = raw.normalize('NFC').trim().toLowerCase()
  if (!normalized) return null

  // Reject negative values explicitly
  if (/^\s*-|-\s*\d/.test(normalized)) return null

  // Handle Vietnamese million shorthand: "18.9 triệu", "18,9tr"
  const millionMatch = /^(\d+(?:[.,]\d{1,3})?)\s*(?:triệu|trieu|tr)(?:\s*(?:vnđ|vnd|đồng|₫|đ))?$/u.exec(normalized)
  if (millionMatch) {
    const val = Number(millionMatch[1].replace(',', '.'))
    if (Number.isFinite(val) && val > 0) {
      return Math.round(val * 1_000_000)
    }
    return null
  }

  // Strip currency labels
  const stripped = normalized
    .replace(/vnđ|vnd|đồng|₫|đ/gu, ' ')
    .replace(/(?<=\d)\s*d\b/gu, ' ')
    .trim()

  if (!stripped || !/^\d[\d.,\s]*$/.test(stripped)) return null

  const compact = stripped.replace(/\s+/g, '')
  let numericStr = compact

  const hasDot = compact.includes('.')
  const hasComma = compact.includes(',')

  if (hasDot && hasComma) {
    const lastDot = compact.lastIndexOf('.')
    const lastComma = compact.lastIndexOf(',')
    if (lastComma > lastDot && compact.length - lastComma - 1 <= 2) {
      // European / VN decimal: 18.900.000,00
      numericStr = compact.replaceAll('.', '').replace(',', '.')
    } else if (lastDot > lastComma && compact.length - lastDot - 1 <= 2) {
      // US decimal: 18,900,000.00
      numericStr = compact.replaceAll(',', '')
    } else {
      numericStr = compact.replace(/[.,]/g, '')
    }
  } else if (hasDot) {
    const parts = compact.split('.')
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      numericStr = compact
    } else {
      numericStr = compact.replaceAll('.', '')
    }
  } else if (hasComma) {
    const parts = compact.split(',')
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      numericStr = compact.replace(',', '.')
    } else {
      numericStr = compact.replaceAll(',', '')
    }
  }

  const parsed = Number(numericStr)
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null
}

function normalizeDomain(raw?: string | null): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return null
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withProtocol)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '')
    return host || null
  } catch {
    const cleaned = trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[/?#].*$/, '')
      .replace(/:\d+$/, '')
      .replace(/\.+$/, '')
    return cleaned || null
  }
}

function matchesOwnDomain(link: string, source: string, ownDomain: string): boolean {
  if (link) {
    const linkHost = normalizeDomain(link)
    if (linkHost && (linkHost === ownDomain || linkHost.endsWith(`.${ownDomain}`))) {
      return true
    }
  }
  const sourceNorm = source
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
  if (!sourceNorm) return false
  if (sourceNorm === ownDomain || sourceNorm.endsWith(`.${ownDomain}`)) {
    return true
  }
  const escapedOwn = ownDomain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const domainBoundaryRe = new RegExp(
    `(?:^|[^a-z0-9.-])(?:[a-z0-9-]+\\.)*${escapedOwn}(?:$|[^a-z0-9.-])`,
    'i',
  )
  return domainBoundaryRe.test(source.trim())
}

function containsKeyword(normalizedText: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u')
  return pattern.test(normalizedText)
}

function matchHeuristicExclusion(title: string, queryNorm: string): string | null {
  const titleNorm = title.normalize('NFC').toLowerCase()

  for (const kw of ACCESSORY_KEYWORDS) {
    if (containsKeyword(titleNorm, kw) && !containsKeyword(queryNorm, kw)) {
      return `Phụ kiện / linh kiện thay thế (${kw})`
    }
  }

  for (const kw of USED_KEYWORDS) {
    if (containsKeyword(titleNorm, kw) && !containsKeyword(queryNorm, kw)) {
      return `Hàng cũ / trưng bày / đã qua sử dụng (${kw})`
    }
  }

  for (const kw of RENTAL_DEPOSIT_KEYWORDS) {
    if (containsKeyword(titleNorm, kw) && !containsKeyword(queryNorm, kw)) {
      return `Giá đặt cọc / cho thuê / trả góp (${kw})`
    }
  }

  return null
}

async function resolveSerperApiKey(env: CloudflareEnv): Promise<string | null> {
  const stored = await integrationCredentials<{ apiKey?: string }>(env, 'SERPER')
  const fromDb = typeof stored?.apiKey === 'string' ? stored.apiKey.trim() : ''
  if (fromDb) return fromDb

  const fromEnv = typeof env.SERPER_API_KEY === 'string' ? env.SERPER_API_KEY.trim() : ''
  return fromEnv || null
}

interface SerperShoppingEntry {
  title?: unknown
  source?: unknown
  link?: unknown
  price?: unknown
  imageUrl?: unknown
  thumbnail?: unknown
}

export async function searchGoogleShoppingPrices(
  env: CloudflareEnv,
  params: {
    productName: string
    ownDomain?: string | null
    referencePrice?: number | null
    useAiFilter?: boolean
  },
): Promise<CompetitorPriceScanResult> {
  const query = typeof params.productName === 'string' ? params.productName.trim() : ''
  if (!query) {
    throw new HTTPException(400, { message: 'Vui lòng nhập tên sản phẩm cần quét giá' })
  }

  const apiKey = await resolveSerperApiKey(env)
  if (!apiKey) {
    throw new HTTPException(400, {
      message: 'Chưa cấu hình Serper API Key. Vui lòng kết nối Serper.dev trong trang Cấu hình.',
    })
  }

  let response: Response
  try {
    response = await fetch('https://google.serper.dev/shopping', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        q: query,
        gl: 'vn',
        hl: 'vi',
        num: 20,
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new HTTPException(502, {
      message: 'Không thể kết nối tới Serper.dev Google Shopping. Vui lòng thử lại sau.',
    })
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new HTTPException(400, {
        message: 'Serper API Key không hợp lệ hoặc đã hết hạn mức truy vấn.',
      })
    }
    throw new HTTPException(502, {
      message: `Serper.dev Google Shopping trả về lỗi HTTP ${response.status}.`,
    })
  }

  let payload: { shopping?: SerperShoppingEntry[] } | null
  try {
    payload = (await response.json()) as { shopping?: SerperShoppingEntry[] } | null
  } catch {
    throw new HTTPException(502, {
      message: 'Phản hồi từ Serper.dev Google Shopping không đúng định dạng JSON.',
    })
  }
  const rawList = Array.isArray(payload?.shopping) ? payload.shopping : []

  const ownDomainExcluded = normalizeDomain(params.ownDomain)
  const queryNorm = query.normalize('NFC').toLowerCase()
  const warnings: string[] = []
  const items: CompetitorPriceItem[] = []

  for (let i = 0; i < rawList.length; i += 1) {
    const entry = rawList[i]
    const rawPrice = entry?.price != null ? String(entry.price).trim() : ''
    const price = parseVndPrice(entry?.price)
    if (price === null) continue

    const title = typeof entry?.title === 'string' ? entry.title.trim() : ''
    const source = typeof entry?.source === 'string' ? entry.source.trim() : ''
    const link = typeof entry?.link === 'string' ? entry.link.trim() : ''
    const thumbnailRaw =
      typeof entry?.imageUrl === 'string' && entry.imageUrl.trim()
        ? entry.imageUrl.trim()
        : typeof entry?.thumbnail === 'string' && entry.thumbnail.trim()
          ? entry.thumbnail.trim()
          : undefined

    let included = true
    let excludedReason: string | undefined

    if (ownDomainExcluded && matchesOwnDomain(link, source, ownDomainExcluded)) {
      included = false
      excludedReason = 'Cửa hàng của chính bạn'
    } else {
      const heuristicReason = matchHeuristicExclusion(title, queryNorm)
      if (heuristicReason) {
        included = false
        excludedReason = heuristicReason
      }
    }

    items.push({
      id: `shop-${i + 1}`,
      title: title || source || query,
      source: source || normalizeDomain(link) || 'Google Shopping',
      link,
      price,
      rawPrice: rawPrice || String(price),
      ...(thumbnailRaw ? { thumbnail: thumbnailRaw } : {}),
      included,
      ...(excludedReason ? { excludedReason } : {}),
    })
  }

  // Statistical outlier guard
  const validReferencePrice =
    typeof params.referencePrice === 'number' &&
    Number.isFinite(params.referencePrice) &&
    params.referencePrice > 0
      ? Math.round(params.referencePrice)
      : null

  const includedBeforeOutlier = items.filter((item) => item.included)
  let anchorPrice: number | null = validReferencePrice

  if (anchorPrice === null && includedBeforeOutlier.length >= 2) {
    const sortedPrices = includedBeforeOutlier.map((item) => item.price).sort((a, b) => a - b)
    const mid = Math.floor(sortedPrices.length / 2)
    const median =
      sortedPrices.length % 2 === 1
        ? sortedPrices[mid]
        : Math.round((sortedPrices[mid - 1] + sortedPrices[mid]) / 2)

    if (sortedPrices.length >= 4 && sortedPrices[0] < median * 0.45) {
      // Skewed low with enough samples (likely an accessory slipped past keywords): use 75th percentile
      anchorPrice = sortedPrices[Math.ceil(sortedPrices.length * 0.75) - 1]
    } else {
      anchorPrice = median
    }
  }

  if (anchorPrice !== null && anchorPrice > 0) {
    const minAllowed = anchorPrice * 0.45
    const maxAllowed = anchorPrice * 2.5
    for (const item of includedBeforeOutlier) {
      if (item.price < minAllowed || item.price > maxAllowed) {
        item.included = false
        item.excludedReason = 'Giá bất thường (nghi phụ kiện hoặc sai sản phẩm)'
      }
    }
  }

  // Optional AI refinement (best-effort, never fails price scan)
  const includedBeforeAi = items.filter((item) => item.included)
  if (params.useAiFilter !== false && env.AI_API_KEY && includedBeforeAi.length > 0) {
    try {
      const { data } = await requestAiChatJson<{
        excluded?: Array<{ id?: string; reason?: string }>
      }>(env, {
        systemPrompt:
          'Bạn là chuyên gia đối chiếu giá sản phẩm thương mại điện tử Việt Nam. ' +
          'Chỉ loại bỏ các mục rõ ràng KHÔNG PHẢI sản phẩm chính (phụ kiện rời, sai model khác hẳn, hàng cũ/trưng bày, đặt cọc). ' +
          'Trả về JSON: {"excluded":[{"id":"shop-1","reason":"Lý do ngắn gọn tiếng Việt"}]}. Nếu tất cả đều hợp lệ, trả về {"excluded":[]}.',
        userContent: JSON.stringify({
          targetProduct: query,
          referencePrice: validReferencePrice,
          candidates: includedBeforeAi.map((item) => ({
            id: item.id,
            title: item.title,
            source: item.source,
            price: item.price,
          })),
        }),
        defaultModel: 'gpt-4o-mini',
        temperature: 0,
        timeoutMs: 12_000,
        errorPrefix: 'AI price filter',
      })

      if (Array.isArray(data?.excluded)) {
        const byId = new Map(includedBeforeAi.map((item) => [item.id, item]))
        for (const entry of data.excluded) {
          if (!entry?.id) continue
          const target = byId.get(entry.id)
          if (target) {
            target.included = false
            target.excludedReason =
              typeof entry.reason === 'string' && entry.reason.trim()
                ? entry.reason.trim()
                : 'AI lọc: không phải sản phẩm chính'
          }
        }
      }
    } catch {
      warnings.push('Không thể chạy bộ lọc AI bổ sung, đã sử dụng bộ lọc quy tắc và thống kê.')
    }
  }

  // Sort by included DESC, then price ASC
  items.sort((a, b) => {
    if (a.included !== b.included) return a.included ? -1 : 1
    return a.price - b.price
  })

  const validPrices = items.filter((item) => item.included).map((item) => item.price)
  const lowestValidPrice = validPrices.length > 0 ? Math.min(...validPrices) : null
  const highestValidPrice = validPrices.length > 0 ? Math.max(...validPrices) : null
  const suggestedSalePrice = lowestValidPrice

  let suggestedRegularPrice: number | null = null
  if (lowestValidPrice !== null) {
    if (validReferencePrice !== null && validReferencePrice > lowestValidPrice) {
      suggestedRegularPrice = Math.max(validReferencePrice, highestValidPrice ?? validReferencePrice)
    } else if (highestValidPrice !== null && highestValidPrice > lowestValidPrice) {
      suggestedRegularPrice = highestValidPrice
    } else {
      suggestedRegularPrice = lowestValidPrice
    }
  }

  return {
    query,
    ownDomainExcluded,
    items,
    lowestValidPrice,
    highestValidPrice,
    suggestedRegularPrice,
    suggestedSalePrice,
    warnings,
  }
}
