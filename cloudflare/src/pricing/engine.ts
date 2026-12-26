import { HTTPException } from 'hono/http-exception'
import { integrationCredentials } from '../integrations/service'
import { fetchSafeExternalResponse } from '../lib/safe-fetch'
import type { CloudflareEnv } from '../lib/types'
import {
  extractPriceFromProductHtml,
  extractReadablePriceText,
  extractVndPriceFromSnippet,
  parseVndPrice,
} from '../products/pricing-parser'
import type { PriceExtractionSource } from '../products/pricing-parser'
import {
  extractPriceWithAiFromText,
  verifyMarketPriceCandidatesWithAi,
} from './ai-price-extractor'
import { renderPageWithCloudflareBrowser } from './browser-rendering'
import {
  isForeignStore,
  isMarketplaceSource,
  matchesOwnStore,
  matchStoreToCompetitorDomain,
  normalizeDomain,
} from './competitor-aliases'
import type {
  CompetitorCoverageStatus,
  CompetitorDomainStatus,
  CompetitorPriceItem,
  CompetitorPriceScanResult,
  DiscoveredCompetitorLink,
  PriceScanMode,
  ScanMarketPricesParams,
  VariantClassification,
} from './types'
import { scoreCandidateProductUrl } from './url-scorer'

const MAX_RETAILER_HTML_BYTES = 3_000_000
const RETAILER_FETCH_TIMEOUT_MS = 8_000
const MAX_BROWSER_FALLBACKS_PER_SCAN = 5
const MAX_CONFIGURED_DOMAINS = 15
const DISCOVERY_BATCH_SIZE = 3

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

interface SerperShoppingEntry {
  title?: unknown
  source?: unknown
  link?: unknown
  price?: unknown
  imageUrl?: unknown
  thumbnail?: unknown
}

interface SerperOrganicEntry {
  title?: unknown
  link?: unknown
  snippet?: unknown
  price?: unknown
  priceRange?: unknown
}

function hostMatchesList(host: string, list: readonly string[]): boolean {
  return list.some((domain) => host === domain || host.endsWith(`.${domain}`))
}

function containsKeyword(normalizedText: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u')
  return pattern.test(normalizedText)
}

function matchHeuristicExclusion(
  title: string,
  queryNorm: string,
): { reason: string; classification: VariantClassification } | null {
  const titleNorm = title.normalize('NFC').toLowerCase()

  for (const kw of ACCESSORY_KEYWORDS) {
    if (containsKeyword(titleNorm, kw) && !containsKeyword(queryNorm, kw)) {
      return { reason: `Phụ kiện / linh kiện thay thế (${kw})`, classification: 'accessory' }
    }
  }
  for (const kw of USED_KEYWORDS) {
    if (containsKeyword(titleNorm, kw) && !containsKeyword(queryNorm, kw)) {
      return {
        reason: `Hàng cũ / trưng bày / đã qua sử dụng (${kw})`,
        classification: 'used_or_deposit',
      }
    }
  }
  for (const kw of RENTAL_DEPOSIT_KEYWORDS) {
    if (containsKeyword(titleNorm, kw) && !containsKeyword(queryNorm, kw)) {
      return {
        reason: `Giá đặt cọc / cho thuê / trả góp (${kw})`,
        classification: 'used_or_deposit',
      }
    }
  }
  return null
}

function classificationFallbackLabel(cls: VariantClassification): string {
  switch (cls) {
    case 'different_variant':
      return 'Khác phiên bản sản phẩm'
    case 'wrong_model':
      return 'Sai model sản phẩm'
    case 'accessory':
      return 'Phụ kiện / linh kiện rời'
    case 'used_or_deposit':
      return 'Hàng cũ / đặt cọc'
    case 'foreign_store':
      return 'Cửa hàng nước ngoài'
    default:
      return ''
  }
}

function computeMedian(sortedAsc: number[]): number | null {
  if (sortedAsc.length === 0) return null
  const mid = Math.floor(sortedAsc.length / 2)
  return sortedAsc.length % 2 === 1
    ? sortedAsc[mid]
    : Math.round((sortedAsc[mid - 1] + sortedAsc[mid]) / 2)
}

async function resolveSerperApiKey(env: CloudflareEnv): Promise<string | null> {
  const stored = await integrationCredentials<{ apiKey?: string }>(env, 'SERPER')
  const fromDb = typeof stored?.apiKey === 'string' ? stored.apiKey.trim() : ''
  if (fromDb) return fromDb
  const fromEnv = typeof env.SERPER_API_KEY === 'string' ? env.SERPER_API_KEY.trim() : ''
  return fromEnv || null
}

async function callSerperShopping(
  apiKey: string,
  query: string,
): Promise<SerperShoppingEntry[]> {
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
        num: 40,
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new HTTPException(502, {
      message: 'Không thể kết nối tới Serper.dev Shopping API. Vui lòng thử lại sau.',
    })
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new HTTPException(400, {
        message: 'Serper API Key không hợp lệ hoặc đã hết hạn mức truy vấn.',
      })
    }
    throw new HTTPException(502, {
      message: `Serper.dev Shopping API trả về lỗi HTTP ${response.status}.`,
    })
  }

  let payload: { shopping?: SerperShoppingEntry[] } | null
  try {
    payload = (await response.json()) as { shopping?: SerperShoppingEntry[] } | null
  } catch {
    throw new HTTPException(502, {
      message: 'Phản hồi từ Serper.dev Shopping API không đúng định dạng JSON.',
    })
  }
  return Array.isArray(payload?.shopping) ? payload.shopping : []
}

async function callSerperSearch(
  apiKey: string,
  query: string,
): Promise<SerperOrganicEntry[]> {
  let response: Response
  try {
    response = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        q: query,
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

function parseShoppingPrice(raw: unknown): { price: number; rawPrice: string } | null {
  if (typeof raw === 'number') {
    const p = parseVndPrice(raw)
    return p !== null && p >= 10_000 ? { price: p, rawPrice: String(p) } : null
  }
  if (typeof raw !== 'string' || !raw.trim()) return null
  const fromSnippet = extractVndPriceFromSnippet(raw)
  if (fromSnippet) return fromSnippet
  const direct = parseVndPrice(raw)
  if (direct !== null && direct >= 10_000) return { price: direct, rawPrice: raw.trim() }
  return null
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

interface UrlExtractionOutcome {
  status: CompetitorCoverageStatus
  price: number | null
  regularPrice?: number
  extractionSource?: PriceExtractionSource
  inStock?: boolean
  matchedTarget?: boolean
  detail?: string
}

async function extractPriceFromUrlWaterfall(
  env: CloudflareEnv,
  params: {
    url: string
    domain: string
    productName: string
    browserBudget: { remaining: number }
  },
): Promise<UrlExtractionOutcome> {
  // Layer 1: Direct fast fetch + expanded parser
  let html: string | null = null
  let fetchErrorDetail: string | undefined

  try {
    const fetched = await fetchSafeExternalResponse(params.url, {
      maxBytes: MAX_RETAILER_HTML_BYTES,
      timeoutMs: RETAILER_FETCH_TIMEOUT_MS,
      label: `trang bán ${params.domain}`,
      headers: {
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'accept-language': 'vi-VN,vi;q=0.9,en;q=0.8',
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    })
    html = new TextDecoder('utf-8').decode(fetched.bytes)
    const structured = extractPriceFromProductHtml(html)
    if (structured) {
      return {
        status: 'FOUND_DIRECT',
        price: structured.price,
        ...(structured.regularPrice !== undefined ? { regularPrice: structured.regularPrice } : {}),
        extractionSource: structured.source,
        inStock: true,
        matchedTarget: true,
      }
    }
  } catch (err) {
    fetchErrorDetail = err instanceof Error ? err.message : `Không tải được ${params.domain}`
  }

  // Layer 2: AI extraction from cleaned HTML text (when HTML was fetched successfully)
  if (html) {
    const readableText = extractReadablePriceText(html, 5_500)
    if (readableText.length >= 120 && env.AI_API_KEY) {
      try {
        const aiResult = await extractPriceWithAiFromText(env, {
          productName: params.productName,
          domain: params.domain,
          text: readableText,
        })
        if (aiResult && aiResult.salePrice !== null && aiResult.matchedTarget) {
          return {
            status: aiResult.inStock ? 'FOUND_DIRECT' : 'OUT_OF_STOCK',
            price: aiResult.salePrice,
            ...(aiResult.regularPrice !== null && aiResult.regularPrice > aiResult.salePrice
              ? { regularPrice: aiResult.regularPrice }
              : {}),
            extractionSource: 'ai-html',
            inStock: aiResult.inStock,
            matchedTarget: aiResult.matchedTarget,
            ...(aiResult.variantNote ? { detail: aiResult.variantNote } : {}),
          }
        }
      } catch {
        // continue to Layer 3 fallback
      }
    }
  }

  // Layer 3: Cloudflare Browser Rendering REST API fallback (capped per scan)
  if (params.browserBudget.remaining > 0) {
    params.browserBudget.remaining -= 1
    const rendered = await renderPageWithCloudflareBrowser(env, params.url, {
      mode: 'markdown',
    })
    if (rendered.ok) {
      if (env.AI_API_KEY) {
        try {
          const aiFromBrowser = await extractPriceWithAiFromText(env, {
            productName: params.productName,
            domain: params.domain,
            text: rendered.content,
          })
          if (aiFromBrowser && aiFromBrowser.salePrice !== null && aiFromBrowser.matchedTarget) {
            return {
              status: aiFromBrowser.inStock ? 'FOUND_BROWSER' : 'OUT_OF_STOCK',
              price: aiFromBrowser.salePrice,
              ...(aiFromBrowser.regularPrice !== null &&
              aiFromBrowser.regularPrice > aiFromBrowser.salePrice
                ? { regularPrice: aiFromBrowser.regularPrice }
                : {}),
              extractionSource: 'browser-ai',
              inStock: aiFromBrowser.inStock,
              matchedTarget: aiFromBrowser.matchedTarget,
              ...(aiFromBrowser.variantNote ? { detail: aiFromBrowser.variantNote } : {}),
            }
          }
        } catch {
          // fallback to snippet regex on rendered markdown below
        }
      }
      const snippetHit = extractVndPriceFromSnippet(rendered.content)
      if (snippetHit) {
        return {
          status: 'FOUND_BROWSER',
          price: snippetHit.price,
          extractionSource: 'browser-ai',
          inStock: true,
          matchedTarget: true,
        }
      }
      return {
        status: 'NOT_FOUND',
        price: null,
        detail: 'Đã mở trang qua trình duyệt nhưng không tìm thấy giá VNĐ rõ ràng',
      }
    }

    if (fetchErrorDetail) {
      return {
        status: 'BLOCKED',
        price: null,
        detail: rendered.reason,
      }
    }
    return {
      status: 'BLOCKED',
      price: null,
      detail: rendered.reason,
    }
  }

  return {
    status: fetchErrorDetail ? 'BLOCKED' : 'NOT_FOUND',
    price: null,
    detail: fetchErrorDetail ?? 'Chưa đọc được giá trực tiếp từ trang sản phẩm',
  }
}

export async function scanMarketPrices(
  env: CloudflareEnv,
  params: ScanMarketPricesParams,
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

  const scanMode: PriceScanMode = params.scanMode === 'SHOPPING_ONLY' ? 'SHOPPING_ONLY' : 'DEEP'
  const excludeMarketplaces = params.excludeMarketplaces ?? false
  const ownDomainExcluded = normalizeDomain(params.ownDomain)
  const ownBrandName = typeof params.ownBrandName === 'string' ? params.ownBrandName.trim() : null
  const queryNorm = query.normalize('NFC').toLowerCase()
  const warnings: string[] = []

  const configuredDomains = Array.from(
    new Set(
      (params.preferredDomains ?? [])
        .map((d) => normalizeDomain(d))
        .filter((d): d is string => Boolean(d)),
    ),
  ).slice(0, MAX_CONFIGURED_DOMAINS)

  const savedLinkMap = new Map<string, { domain: string; url: string; source: 'AUTO' | 'MANUAL' }>()
  for (const link of params.savedLinks ?? []) {
    const norm = normalizeDomain(link.domain)
    if (!norm || !link.url.trim()) continue
    savedLinkMap.set(norm, { domain: norm, url: link.url.trim(), source: link.source })
  }

  // Step 1: Call Serper /shopping (market broad sweep)
  let shoppingEntries: SerperShoppingEntry[] = []
  try {
    shoppingEntries = await callSerperShopping(apiKey, query)
  } catch (err) {
    const hasFallbackTargets =
      savedLinkMap.size > 0 || (scanMode === 'DEEP' && configuredDomains.length > 0)
    if (!hasFallbackTargets) {
      throw err
    }
    warnings.push(
      err instanceof Error
        ? `Không quét được Google Shopping: ${err.message}`
        : 'Không quét được Google Shopping, đã chuyển sang nguồn đối thủ trực tiếp.',
    )
  }

  const items: CompetitorPriceItem[] = []
  const discoveredLinks: DiscoveredCompetitorLink[] = []
  const statusByDomain = new Map<string, CompetitorDomainStatus>()
  let itemIdx = 0

  for (const domain of configuredDomains) {
    statusByDomain.set(domain, {
      domain,
      status: 'NOT_FOUND',
      productUrl: savedLinkMap.get(domain)?.url ?? null,
      title: null,
      price: null,
      ...(savedLinkMap.get(domain) ? { linkSource: savedLinkMap.get(domain)!.source } : {}),
    })
  }

  const pushItem = (entry: Omit<CompetitorPriceItem, 'id'>) => {
    itemIdx += 1
    items.push({ id: `shop-${itemIdx}`, ...entry })
  }

  // Process Google Shopping results (do NOT drop items with empty link!)
  for (const entry of shoppingEntries) {
    const parsedPrice = parseShoppingPrice(entry.price)
    if (!parsedPrice) continue

    const title = typeof entry.title === 'string' ? entry.title.trim() : ''
    const source = typeof entry.source === 'string' ? entry.source.trim() : ''
    const link = typeof entry.link === 'string' ? entry.link.trim() : ''
    const thumbnail =
      typeof entry.imageUrl === 'string'
        ? entry.imageUrl.trim()
        : typeof entry.thumbnail === 'string'
          ? entry.thumbnail.trim()
          : undefined

    const host = normalizeDomain(link)
    if (host && hostMatchesList(host, NON_RETAIL_DOMAINS)) continue

    const isOwn = matchesOwnStore(source, link, ownDomainExcluded, ownBrandName)
    const isMarketplace = !isOwn && isMarketplaceSource(source, link)
    const foreign = !isOwn && isForeignStore(source, link)
    const matchedDomain =
      !isOwn && !foreign ? matchStoreToCompetitorDomain(source, link, configuredDomains) : null

    let included = true
    let excludedReason: string | undefined
    let variantClassification: VariantClassification | undefined

    if (isOwn) {
      included = false
      excludedReason = 'Cửa hàng của chính bạn'
    } else if (foreign) {
      included = false
      variantClassification = 'foreign_store'
      excludedReason = 'Cửa hàng nước ngoài'
    } else if (excludeMarketplaces && isMarketplace) {
      included = false
      excludedReason = 'Sàn TMĐT (đã ẩn theo bộ lọc)'
    } else {
      const heuristic = matchHeuristicExclusion(title, queryNorm)
      if (heuristic) {
        included = false
        variantClassification = heuristic.classification
        excludedReason = heuristic.reason
      }
    }

    pushItem({
      title: title || source || query,
      source: source || host || 'Google Shopping',
      link,
      price: parsedPrice.price,
      rawPrice: parsedPrice.rawPrice,
      ...(thumbnail ? { thumbnail } : {}),
      extractionSource: 'shopping',
      matchedDomain,
      isMarketplace,
      ...(variantClassification ? { variantClassification } : {}),
      inStock: true,
      included,
      ...(excludedReason ? { excludedReason } : {}),
    })

    if (matchedDomain) {
      const existing = statusByDomain.get(matchedDomain)
      const shouldUpdate =
        existing &&
        (existing.price === null || (included && parsedPrice.price < existing.price))
      if (shouldUpdate) {
        statusByDomain.set(matchedDomain, {
          domain: matchedDomain,
          status: 'FOUND_SHOPPING',
          productUrl: link || existing.productUrl,
          title: title || source,
          price: parsedPrice.price,
          extractionSource: 'shopping',
          linkSource: existing.linkSource ?? 'SHOPPING',
        })
      }
    }
  }

  // Step 2: Check savedLinks directly (runs in BOTH SHOPPING_ONLY and DEEP modes)
  const browserBudget = { remaining: MAX_BROWSER_FALLBACKS_PER_SCAN }
  const domainsCheckedDirect = new Set<string>()

  const savedToCheck = [...savedLinkMap.values()].filter((saved) => {
    const existing = statusByDomain.get(saved.domain)
    return !existing || existing.price === null
  })

  if (savedToCheck.length > 0) {
    const outcomes = await Promise.all(
      savedToCheck.map(async (saved) => {
        const outcome = await extractPriceFromUrlWaterfall(env, {
          url: saved.url,
          domain: saved.domain,
          productName: query,
          browserBudget,
        })
        return { saved, outcome }
      }),
    )

    for (const { saved, outcome } of outcomes) {
      domainsCheckedDirect.add(saved.domain)
      const statusEntry: CompetitorDomainStatus = {
        domain: saved.domain,
        status: outcome.status,
        productUrl: saved.url,
        title: query,
        price: outcome.price,
        ...(outcome.regularPrice !== undefined ? { regularPrice: outcome.regularPrice } : {}),
        ...(outcome.extractionSource ? { extractionSource: outcome.extractionSource } : {}),
        linkSource: saved.source,
        ...(outcome.detail ? { detail: outcome.detail } : {}),
      }
      statusByDomain.set(saved.domain, statusEntry)
      discoveredLinks.push({
        domain: saved.domain,
        url: saved.url,
        status: outcome.status,
        price: outcome.price,
        ...(outcome.regularPrice !== undefined ? { regularPrice: outcome.regularPrice } : {}),
        ...(outcome.extractionSource ? { extractionSource: outcome.extractionSource } : {}),
      })

      if (outcome.price !== null) {
        pushItem({
          title: outcome.detail ? `${query} (${outcome.detail})` : query,
          source: saved.domain,
          link: saved.url,
          price: outcome.price,
          rawPrice: String(outcome.price),
          ...(outcome.regularPrice !== undefined ? { regularPrice: outcome.regularPrice } : {}),
          extractionSource: outcome.extractionSource,
          matchedDomain: saved.domain,
          isMarketplace: false,
          inStock: outcome.inStock !== false,
          included: outcome.inStock !== false && outcome.matchedTarget !== false,
          ...(outcome.inStock === false ? { excludedReason: 'Hết hàng' } : {}),
        })
      }
    }
  }

  // Step 3: DEEP mode — chunked site: discovery (3 domains/query, NO 8-domain cutoff) for missing domains
  if (scanMode === 'DEEP') {
    const missingDomains = configuredDomains.filter((domain) => {
      if (domainsCheckedDirect.has(domain)) return false
      if (savedLinkMap.has(domain)) return false
      const st = statusByDomain.get(domain)
      return !st || st.price === null
    })

    if (missingDomains.length > 0) {
      const batches = chunkArray(missingDomains, DISCOVERY_BATCH_SIZE)
      const searchSettled = await Promise.allSettled(
        batches.map((batch) =>
          callSerperSearch(
            apiKey,
            `${query} (${batch.map((d) => `site:${d}`).join(' OR ')})`,
          ),
        ),
      )

      const candidatesByDomain = new Map<
        string,
        Array<{ url: string; title: string; snippet: string; serperPrice: string; score: number }>
      >()

      for (const res of searchSettled) {
        if (res.status !== 'fulfilled') continue
        for (const entry of res.value) {
          const link = typeof entry.link === 'string' ? entry.link.trim() : ''
          if (!link) continue
          const host = normalizeDomain(link)
          if (!host || hostMatchesList(host, NON_RETAIL_DOMAINS)) continue
          const matched = missingDomains.find((d) => host === d || host.endsWith(`.${d}`))
          if (!matched) continue
          const title = typeof entry.title === 'string' ? entry.title.trim() : host
          const snippet = typeof entry.snippet === 'string' ? entry.snippet.trim() : ''
          const serperPrice =
            typeof entry.price === 'string'
              ? entry.price.trim()
              : typeof entry.priceRange === 'string'
                ? entry.priceRange.trim()
                : ''
          const score = scoreCandidateProductUrl(link, title, query)
          const bucket = candidatesByDomain.get(matched) ?? []
          if (!bucket.some((b) => b.url === link)) {
            bucket.push({ url: link, title, snippet, serperPrice, score })
            candidatesByDomain.set(matched, bucket)
          }
        }
      }

      const extractionTasks = [...candidatesByDomain.entries()].map(async ([domain, candidates]) => {
        candidates.sort((a, b) => b.score - a.score)
        const topTwo = candidates.slice(0, 2)
        let lastOutcome: UrlExtractionOutcome = { status: 'NOT_FOUND', price: null }
        let chosen = topTwo[0]

        for (const candidate of topTwo) {
          chosen = candidate
          const outcome = await extractPriceFromUrlWaterfall(env, {
            url: candidate.url,
            domain,
            productName: query,
            browserBudget,
          })
          lastOutcome = outcome
          if (outcome.price !== null) {
            return { domain, candidate, outcome }
          }
          // Snippet fallback if direct & browser failed
          const snippetHit =
            extractVndPriceFromSnippet(candidate.serperPrice) ??
            extractVndPriceFromSnippet(candidate.snippet) ??
            extractVndPriceFromSnippet(candidate.title)
          if (snippetHit) {
            return {
              domain,
              candidate,
              outcome: {
                status: 'FOUND_DIRECT' as CompetitorCoverageStatus,
                price: snippetHit.price,
                extractionSource: 'snippet' as PriceExtractionSource,
                inStock: true,
                matchedTarget: true,
              },
            }
          }
        }
        return { domain, candidate: chosen, outcome: lastOutcome }
      })

      const extractedResults = await Promise.all(extractionTasks)
      for (const { domain, candidate, outcome } of extractedResults) {
        statusByDomain.set(domain, {
          domain,
          status: outcome.status,
          productUrl: candidate.url,
          title: candidate.title,
          price: outcome.price,
          ...(outcome.regularPrice !== undefined ? { regularPrice: outcome.regularPrice } : {}),
          ...(outcome.extractionSource ? { extractionSource: outcome.extractionSource } : {}),
          linkSource: 'AUTO',
          ...(outcome.detail ? { detail: outcome.detail } : {}),
        })
        discoveredLinks.push({
          domain,
          url: candidate.url,
          status: outcome.status,
          price: outcome.price,
          ...(outcome.regularPrice !== undefined ? { regularPrice: outcome.regularPrice } : {}),
          ...(outcome.extractionSource ? { extractionSource: outcome.extractionSource } : {}),
        })

        if (outcome.price !== null) {
          const heuristic = matchHeuristicExclusion(candidate.title, queryNorm)
          pushItem({
            title: candidate.title,
            source: domain,
            link: candidate.url,
            price: outcome.price,
            rawPrice: String(outcome.price),
            ...(outcome.regularPrice !== undefined ? { regularPrice: outcome.regularPrice } : {}),
            extractionSource: outcome.extractionSource,
            matchedDomain: domain,
            isMarketplace: false,
            ...(heuristic ? { variantClassification: heuristic.classification } : {}),
            inStock: outcome.inStock !== false,
            included: !heuristic && outcome.inStock !== false && outcome.matchedTarget !== false,
            ...(heuristic
              ? { excludedReason: heuristic.reason }
              : outcome.inStock === false
                ? { excludedReason: 'Hết hàng' }
                : {}),
          })
        }
      }
    }
  }

  // Step 4: Statistical outlier guard + strict AI variant verification
  const validReferencePrice =
    typeof params.referencePrice === 'number' &&
    Number.isFinite(params.referencePrice) &&
    params.referencePrice > 0
      ? Math.round(params.referencePrice)
      : null

  const includedBeforeOutlier = items.filter((item) => item.included)
  let anchorPrice: number | null = validReferencePrice
  if (anchorPrice === null && includedBeforeOutlier.length >= 2) {
    const sorted = includedBeforeOutlier.map((i) => i.price).sort((a, b) => a - b)
    const median = computeMedian(sorted)
    if (median !== null) {
      if (sorted.length >= 4 && sorted[0] < median * 0.45) {
        anchorPrice = sorted[Math.ceil(sorted.length * 0.75) - 1]
      } else {
        anchorPrice = median
      }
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

  const includedBeforeAi = items.filter((item) => item.included)
  if (params.useAiFilter !== false && env.AI_API_KEY && includedBeforeAi.length > 0) {
    try {
      const classifications = await verifyMarketPriceCandidatesWithAi(env, {
        targetProduct: query,
        referencePrice: validReferencePrice,
        candidates: includedBeforeAi,
      })
      if (classifications) {
        const byId = new Map(includedBeforeAi.map((item) => [item.id, item]))
        for (const entry of classifications) {
          const target = byId.get(entry.id)
          if (!target) continue
          target.variantClassification = entry.classification
          if (entry.classification !== 'exact_match') {
            target.included = false
            target.excludedReason =
              entry.reason || classificationFallbackLabel(entry.classification)
          }
        }
      }
    } catch {
      warnings.push('Không thể chạy bộ lọc AI đối chiếu phiên bản, đã dùng bộ lọc quy tắc và thống kê.')
    }
  }

  const sourceOrder: Record<PriceExtractionSource, number> = {
    'json-ld': 0,
    meta: 1,
    microdata: 2,
    'embedded-json': 3,
    dom: 4,
    'ai-html': 5,
    'browser-ai': 6,
    shopping: 7,
    snippet: 8,
  }
  items.sort((a, b) => {
    if (a.included !== b.included) return a.included ? -1 : 1
    const aOrder = a.extractionSource ? sourceOrder[a.extractionSource] : 9
    const bOrder = b.extractionSource ? sourceOrder[b.extractionSource] : 9
    if (aOrder !== bOrder) return aOrder - bOrder
    return a.price - b.price
  })

  const validPrices = items
    .filter((item) => item.included)
    .map((item) => item.price)
    .sort((a, b) => a - b)

  const lowestValidPrice = validPrices.length > 0 ? validPrices[0] : null
  const highestValidPrice = validPrices.length > 0 ? validPrices[validPrices.length - 1] : null
  const marketMedianPrice = computeMedian(validPrices)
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

  const competitorStatuses = configuredDomains.map(
    (domain) =>
      statusByDomain.get(domain) ?? {
        domain,
        status: 'NOT_FOUND' as const,
        productUrl: null,
        title: null,
        price: null,
      },
  )

  const blockedCount = competitorStatuses.filter((s) => s.status === 'BLOCKED').length
  if (items.length === 0) {
    warnings.push(
      blockedCount > 0
        ? `Có ${blockedCount} trang đối thủ chặn truy cập tự động. Bạn có thể cấu hình Cloudflare Browser Rendering hoặc gắn URL/nhập giá thủ công.`
        : 'Chưa tìm thấy trang bán nào có giá VNĐ rõ ràng cho sản phẩm này. Hãy thử rút gọn tên model rồi quét lại.',
    )
  }

  return {
    query,
    scanMode,
    ownDomainExcluded,
    items,
    competitorStatuses,
    discoveredLinks,
    lowestValidPrice,
    marketMedianPrice,
    highestValidPrice,
    suggestedRegularPrice,
    suggestedSalePrice,
    warnings,
  }
}
