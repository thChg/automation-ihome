import { HTTPException } from 'hono/http-exception'
import { requestAiChatJson } from '../lib/ai-client'
import { integrationCredentials } from '../integrations/service'
import type { CloudflareEnv } from '../lib/types'
import { fetchSafeExternalResponse } from '../lib/safe-fetch'
import {
  extractPriceFromProductHtml,
  extractVndPriceFromSnippet,
  parseVndPrice,
} from './pricing-parser'
import type { ExtractedProductPrice, PriceExtractionSource } from './pricing-parser'

export { extractPriceFromProductHtml, extractVndPriceFromSnippet, parseVndPrice }
export type { ExtractedProductPrice, PriceExtractionSource }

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

const MAX_RETAILER_HTML_BYTES = 1_500_000
const RETAILER_FETCH_TIMEOUT_MS = 6_000
const MAX_RETAILER_PAGES_TO_SCRAPE = 8

const NON_RETAIL_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'fb.com',
  'instagram.com',
  'tiktok.com',
  'threads.net',
  'x.com',
  'twitter.com',
  'pinterest.com',
  'reddit.com',
  'tinhte.vn',
  'vnexpress.net',
  'genk.vn',
  'zingnews.vn',
  'dantri.com.vn',
  'thanhnien.vn',
  'tuoitre.vn',
  'vietnamnet.vn',
  'kenh14.vn',
  'voz.vn',
  'quora.com',
  'wikipedia.org',
] as const

const PREFERRED_VN_RETAIL_DOMAINS = [
  'cellphones.com.vn',
  'gigadigital.vn',
  'dienmayxanh.com',
  'fptshop.com.vn',
  'mihanoi.vn',
  'mivietnam.vn',
  'vietnamrobotics.vn',
  'ecovacs.vn',
  'ecovacsvietnam.vn',
  'roborock.com.vn',
  'roborockvietnam.vn',
  'dreametech.com.vn',
  'dreamevietnam.vn',
  'tineco.com.vn',
  'senbot.vn',
  'robothutbuithongminh.com',
  'digihouse.vn',
  'pico.vn',
  'nguyenkim.com',
  'mediamart.vn',
  'hc.com.vn',
  'hoanghamobile.com',
  'thegioididong.com',
] as const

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

function hostMatchesList(host: string, list: readonly string[]): boolean {
  return list.some((domain) => host === domain || host.endsWith(`.${domain}`))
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

interface SerperOrganicEntry {
  title?: unknown
  link?: unknown
  snippet?: unknown
  priceRange?: unknown
  price?: unknown
}

export async function searchGoogleShoppingPrices(
  env: CloudflareEnv,
  params: {
    productName: string
    ownDomain?: string | null
    preferredDomains?: string[]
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

  const configuredPreferredDomains = Array.from(
    new Set(
      (params.preferredDomains ?? [])
        .map((d) => normalizeDomain(d))
        .filter((d): d is string => Boolean(d)),
    ),
  )
  const effectivePreferredDomains =
    configuredPreferredDomains.length > 0
      ? configuredPreferredDomains
      : PREFERRED_VN_RETAIL_DOMAINS

  const runSerperSearch = async (searchQuery: string): Promise<SerperOrganicEntry[]> => {
    let response: Response
    try {
      response = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          q: searchQuery,
          gl: 'vn',
          hl: 'vi',
          num: 15,
        }),
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new HTTPException(502, {
        message: 'Không thể kết nối tới Serper.dev Search API. Vui lòng thử lại sau.',
      })
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new HTTPException(400, {
          message: 'Serper API Key không hợp lệ hoặc đã hết hạn mức truy vấn.',
        })
      }
      throw new HTTPException(502, {
        message: `Serper.dev Search API trả về lỗi HTTP ${response.status}.`,
      })
    }

    let payload: { organic?: SerperOrganicEntry[] } | null
    try {
      payload = (await response.json()) as { organic?: SerperOrganicEntry[] } | null
    } catch {
      throw new HTTPException(502, {
        message: 'Phản hồi từ Serper.dev Search API không đúng định dạng JSON.',
      })
    }
    return Array.isArray(payload?.organic) ? payload.organic : []
  }

  const broadPromise = runSerperSearch(`${query} giá`)
  const targetedSiteQuery =
    configuredPreferredDomains.length > 0
      ? `${query} (${configuredPreferredDomains
          .slice(0, 8)
          .map((d) => `site:${d}`)
          .join(' OR ')})`
      : null

  let rawOrganic: SerperOrganicEntry[]
  if (targetedSiteQuery) {
    const [broadResult, targetedResult] = await Promise.allSettled([
      broadPromise,
      runSerperSearch(targetedSiteQuery),
    ])
    if (broadResult.status === 'rejected' && targetedResult.status === 'rejected') {
      throw broadResult.reason
    }
    const targetedItems = targetedResult.status === 'fulfilled' ? targetedResult.value : []
    const broadItems = broadResult.status === 'fulfilled' ? broadResult.value : []
    // Prioritize configured competitor domains first when merging
    rawOrganic = [...targetedItems, ...broadItems]
  } else {
    rawOrganic = await broadPromise
  }

  const ownDomainExcluded = normalizeDomain(params.ownDomain)
  const queryNorm = query.normalize('NFC').toLowerCase()
  const warnings: string[] = []

  interface CandidateEntry {
    title: string
    link: string
    host: string
    snippet: string
    serperPriceRaw: string
    isOwn: boolean
    preferredRank: number
  }

  const candidates: CandidateEntry[] = []
  const seenHosts = new Set<string>()

  for (const entry of rawOrganic) {
    const link = typeof entry?.link === 'string' ? entry.link.trim() : ''
    if (!link) continue
    const host = normalizeDomain(link)
    if (!host) continue
    if (hostMatchesList(host, NON_RETAIL_DOMAINS)) continue

    const title = typeof entry?.title === 'string' ? entry.title.trim() : ''
    const snippet = typeof entry?.snippet === 'string' ? entry.snippet.trim() : ''
    const serperPriceRaw =
      typeof entry?.price === 'string'
        ? entry.price.trim()
        : typeof entry?.priceRange === 'string'
          ? entry.priceRange.trim()
          : ''

    const isOwn = Boolean(ownDomainExcluded && matchesOwnDomain(link, host, ownDomainExcluded))
    if (!isOwn && seenHosts.has(host)) continue
    if (!isOwn) seenHosts.add(host)

    const preferredRank = hostMatchesList(host, effectivePreferredDomains) ? 0 : 1
    candidates.push({
      title: title || host,
      link,
      host,
      snippet,
      serperPriceRaw,
      isOwn,
      preferredRank,
    })
  }

  // Prioritize known VN retail domains before scraping (keeps total latency low on Workers)
  const nonOwnToScrape = candidates
    .filter((c) => !c.isOwn)
    .sort((a, b) => a.preferredRank - b.preferredRank)
    .slice(0, MAX_RETAILER_PAGES_TO_SCRAPE)

  const scrapedPriceByLink = new Map<string, ExtractedProductPrice>()
  const scrapeResults = await Promise.allSettled(
    nonOwnToScrape.map(async (candidate) => {
      const fetched = await fetchSafeExternalResponse(candidate.link, {
        maxBytes: MAX_RETAILER_HTML_BYTES,
        timeoutMs: RETAILER_FETCH_TIMEOUT_MS,
        label: `trang bán ${candidate.host}`,
        headers: {
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'accept-language': 'vi-VN,vi;q=0.9,en;q=0.8',
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      })
      const html = new TextDecoder('utf-8').decode(fetched.bytes)
      const extracted = extractPriceFromProductHtml(html)
      return { link: candidate.link, extracted }
    }),
  )

  let blockedOrFailedScrapes = 0
  for (const res of scrapeResults) {
    if (res.status === 'fulfilled' && res.value.extracted) {
      scrapedPriceByLink.set(res.value.link, res.value.extracted)
    } else if (res.status === 'rejected') {
      blockedOrFailedScrapes += 1
    }
  }

  const items: CompetitorPriceItem[] = []
  let idxCounter = 0

  for (const candidate of candidates) {
    const scraped = scrapedPriceByLink.get(candidate.link)
    let price: number | null = null
    let rawPrice = ''
    let regularPrice: number | undefined
    let extractionSource: PriceExtractionSource | undefined

    if (scraped) {
      price = scraped.price
      rawPrice = String(scraped.price)
      regularPrice = scraped.regularPrice
      extractionSource = scraped.source
    } else {
      const snippetMatch =
        extractVndPriceFromSnippet(candidate.serperPriceRaw) ??
        extractVndPriceFromSnippet(candidate.snippet) ??
        extractVndPriceFromSnippet(candidate.title)
      if (snippetMatch) {
        price = snippetMatch.price
        rawPrice = snippetMatch.rawPrice
        extractionSource = 'snippet'
      }
    }

    if (price === null) continue
    idxCounter += 1

    let included = true
    let excludedReason: string | undefined

    if (candidate.isOwn) {
      included = false
      excludedReason = 'Cửa hàng của chính bạn'
    } else {
      const heuristicReason = matchHeuristicExclusion(candidate.title, queryNorm)
      if (heuristicReason) {
        included = false
        excludedReason = heuristicReason
      }
    }

    items.push({
      id: `shop-${idxCounter}`,
      title: candidate.title,
      source: candidate.host,
      link: candidate.link,
      price,
      rawPrice,
      ...(regularPrice !== undefined ? { regularPrice } : {}),
      ...(extractionSource ? { extractionSource } : {}),
      included,
      ...(excludedReason ? { excludedReason } : {}),
    })
  }

  if (blockedOrFailedScrapes > 0 && items.length === 0) {
    warnings.push(
      `Có ${blockedOrFailedScrapes} trang bán hàng chặn truy cập tự động hoặc chưa trả về giá. Bạn có thể tự mở link hoặc nhập giá thủ công.`,
    )
  } else if (items.length === 0) {
    warnings.push(
      'Chưa tìm thấy trang bán nào có giá VNĐ rõ ràng cho sản phẩm này. Hãy thử rút gọn tên model rồi quét lại.',
    )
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

  // Sort by included DESC, then verified page price before snippet, then price ASC
  const sourceOrder: Record<PriceExtractionSource, number> = {
    'json-ld': 0,
    meta: 1,
    shopping: 2,
    snippet: 3,
  }
  items.sort((a, b) => {
    if (a.included !== b.included) return a.included ? -1 : 1
    const aOrder = a.extractionSource ? sourceOrder[a.extractionSource] : 4
    const bOrder = b.extractionSource ? sourceOrder[b.extractionSource] : 4
    if (aOrder !== bOrder) return aOrder - bOrder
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
