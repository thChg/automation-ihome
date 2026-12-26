import type {
  SiteWooCommerceCredentials,
  SiteWordPressCredentials,
} from '../seo/sites'
import { buildBasicAuth, tokenizeVietnameseForMatch } from './media'

export interface VerifiedProductLinkItem {
  url: string
  label: string
  kind: 'category' | 'product' | 'policy' | 'post' | 'external'
}

export interface DiscoveredProductLinks {
  internalLinks: VerifiedProductLinkItem[]
  externalLinks: VerifiedProductLinkItem[]
}

export interface DiscoverVerifiedProductLinksParams {
  siteOrigin: string
  wpCredentials: SiteWordPressCredentials | null
  wcCredentials: SiteWooCommerceCredentials | null
  productName: string
  specs?: Array<{ name: string; value: string }>
  categoryIds?: number[]
  includeCategorySiblings?: boolean
  sourceUrl?: string
  competitorDomains?: string[]
}

const OFFICIAL_BRAND_HOMEPAGES: Array<{ pattern: RegExp; label: string; url: string }> = [
  { pattern: /\b(?:ecovacs|deebot)\b/i, label: 'Ecovacs', url: 'https://www.ecovacs.com/' },
  { pattern: /\b(?:roborock|qrevo)\b/i, label: 'Roborock', url: 'https://global.roborock.com/' },
  { pattern: /\bdreame\b/i, label: 'Dreame', url: 'https://www.dreametech.com/' },
  { pattern: /\btineco\b/i, label: 'Tineco', url: 'https://www.tineco.com/' },
  { pattern: /\bnarwal\b/i, label: 'Narwal', url: 'https://www.narwal.com/' },
  { pattern: /\byeedi\b/i, label: 'Yeedi', url: 'https://www.yeedi.com/' },
  { pattern: /\brapido\b/i, label: 'Rapido', url: 'https://rapido.vn/' },
  { pattern: /\b(?:xiaomi|mijia)\b/i, label: 'Xiaomi', url: 'https://www.mi.com/' },
  { pattern: /\bdyson\b/i, label: 'Dyson', url: 'https://www.dyson.com/' },
  { pattern: /\bphilips\b/i, label: 'Philips', url: 'https://www.philips.com/' },
  { pattern: /\bpanasonic\b/i, label: 'Panasonic', url: 'https://www.panasonic.com/' },
  { pattern: /\bsamsung\b/i, label: 'Samsung', url: 'https://www.samsung.com/' },
  { pattern: /\blg\b/i, label: 'LG', url: 'https://www.lg.com/' },
  { pattern: /\bshark\b/i, label: 'Shark', url: 'https://www.sharkclean.com/' },
  { pattern: /\bk[aä]rcher\b/i, label: 'Kärcher', url: 'https://www.kaercher.com/' },
  { pattern: /\bfujie\b/i, label: 'FujiE', url: 'https://fujie.com.vn/' },
  { pattern: /\bdeerma\b/i, label: 'Deerma', url: 'https://www.deerma.com/' },
  { pattern: /\bilife\b/i, label: 'ILIFE', url: 'https://www.iliferobot.com/' },
  { pattern: /\bliectroux\b/i, label: 'Liectroux', url: 'https://www.liectroux.com/' },
  { pattern: /\b(?:neabot|neakasa)\b/i, label: 'Neakasa', url: 'https://neakasa.com/' },
  { pattern: /\bbosch\b/i, label: 'Bosch', url: 'https://www.bosch-home.com/' },
  { pattern: /\belectrolux\b/i, label: 'Electrolux', url: 'https://www.electrolux.vn/' },
  { pattern: /\btefal\b/i, label: 'Tefal', url: 'https://www.tefal.com.vn/' },
  { pattern: /\bbluestone\b/i, label: 'BlueStone', url: 'https://www.bluestone.com.vn/' },
  { pattern: /\bsharp\b/i, label: 'Sharp', url: 'https://vn.sharp/' },
  { pattern: /\btoshiba\b/i, label: 'Toshiba', url: 'https://www.toshiba-lifestyle.com/vn' },
  { pattern: /\bhitachi\b/i, label: 'Hitachi', url: 'https://www.hitachi-homeappliances.com/' },
]

const POLICY_OR_SERVICE_SLUG_RE =
  /(?:bao-hanh|doi-tra|cua-hang|showroom|he-thong|sua-|bao-duong|lien-he|trung-tam)/i
const EXCLUDED_LEGAL_SLUG_RE = /(?:bao-mat|privacy|dieu-khoan|terms|cookie|checkout|cart|my-account)/i

function stripBasicHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/\s+/g, ' ')
    .trim()
}

const BLOG_SEARCH_STOP_WORDS = new Set([
  'mua', 'cu', 'moi', 'gia', 'tot', 're', 'kinh', 'nghiem', 'cach', 'chon',
  'danh', 'review', 'huong', 'dan', 'kiem', 'tra', 'co', 'nen', 'khong',
  'cho', 'nha', 'la', 'gi', 'cac', 'buoc', 'luu', 'truoc', 'khi', 'sau',
  'va', 'hay', 'hoac', 'top', 'so', 'sanh', 'tai', 'nam', 'dung', 'voi',
])

export async function discoverVerifiedProductLinks(
  params: DiscoverVerifiedProductLinksParams,
): Promise<DiscoveredProductLinks> {
  const internalLinks: VerifiedProductLinkItem[] = []
  const externalLinks: VerifiedProductLinkItem[] = []
  const seenUrls = new Set<string>()

  let origin = ''
  let ownHost = ''
  try {
    const parsedOrigin = new URL(params.siteOrigin.trim())
    if (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') {
      origin = parsedOrigin.origin
      ownHost = parsedOrigin.hostname.toLowerCase().replace(/^www\./, '')
    }
  } catch {
    origin = ''
  }

  const addInternal = (rawUrl: unknown, rawLabel: unknown, kind: 'category' | 'product' | 'policy' | 'post') => {
    if (!origin || typeof rawUrl !== 'string' || typeof rawLabel !== 'string') return
    const trimmedUrl = rawUrl.trim()
    const cleanLabel = stripBasicHtml(rawLabel)
    if (!trimmedUrl || !cleanLabel) return
    try {
      const parsed = new URL(trimmedUrl)
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
      if (host !== ownHost) return
      // Skip draft query URLs (?p=... or ?post_type=...)
      if (parsed.search.includes('p=') || parsed.search.includes('post_type=')) return
      const normalizedKey = parsed.href.replace(/\/+$/, '').toLowerCase()
      if (seenUrls.has(normalizedKey)) return
      seenUrls.add(normalizedKey)
      internalLinks.push({ url: parsed.href, label: cleanLabel, kind })
    } catch {
      // ignore invalid URL
    }
  }

  const wpHeaders: Record<string, string> = { accept: 'application/json' }
  if (params.wpCredentials?.username && params.wpCredentials?.applicationPassword) {
    wpHeaders.authorization = buildBasicAuth(
      params.wpCredentials.username,
      params.wpCredentials.applicationPassword,
    )
  }

  const categoryIds = (params.categoryIds ?? []).filter(
    (id) => Number.isSafeInteger(id) && id > 0,
  )

  // Step 1 (Sequential): Selected WooCommerce category permalinks via WP REST
  if (origin && categoryIds.length > 0) {
    try {
      const catRes = await fetch(
        `${origin}/wp-json/wp/v2/product_cat?include=${categoryIds.slice(0, 5).join(',')}&per_page=10&_fields=id,name,link`,
        { headers: wpHeaders, signal: AbortSignal.timeout(8_000) },
      )
      if (catRes.ok) {
        const cats = (await catRes.json()) as unknown
        if (Array.isArray(cats)) {
          for (const item of cats) {
            const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
            addInternal(rec.link, rec.name, 'category')
          }
        }
      }
    } catch {
      // Non-fatal: continue discovery
    }
  }

  // Step 2 (Sequential): Published sibling products in primary category via WC REST
  if (origin && params.wcCredentials?.consumerKey && params.wcCredentials?.consumerSecret) {
    try {
      const wcHeaders = {
        authorization: buildBasicAuth(
          params.wcCredentials.consumerKey,
          params.wcCredentials.consumerSecret,
        ),
        accept: 'application/json',
      }
      const rawTokens = tokenizeVietnameseForMatch(params.productName)
      const searchTokens = rawTokens.filter((token) => !BLOG_SEARCH_STOP_WORDS.has(token))
      const shouldQuery = categoryIds.length > 0 || searchTokens.length > 0

      if (shouldQuery) {
        const catFilter = categoryIds.length > 0 ? `&category=${categoryIds[0]}` : ''
        const searchFilter =
          categoryIds.length === 0
            ? `&search=${encodeURIComponent(searchTokens.slice(0, 4).join(' '))}`
            : ''
        const perPage = categoryIds.length > 0 ? 4 : 6
        const prodRes = await fetch(
          `${origin}/wp-json/wc/v3/products?status=publish&per_page=${perPage}${catFilter}${searchFilter}`,
          { headers: wcHeaders, signal: AbortSignal.timeout(8_000) },
        )
        if (prodRes.ok) {
          const prods = (await prodRes.json()) as unknown
          if (Array.isArray(prods)) {
            const targetLower = params.productName.trim().toLowerCase()
            const searchTokenSet = new Set(searchTokens)
            let addedProducts = 0
            let matchedCategoryId: number | null = null
            const matchedProductIds = new Set<number>()
            for (const item of prods) {
              if (addedProducts >= 2) break
              const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
              const prodName = typeof rec.name === 'string' ? rec.name.trim() : ''
              if (!prodName || prodName.toLowerCase() === targetLower) continue
              if (categoryIds.length === 0 && searchTokenSet.size > 0) {
                const prodTokens = tokenizeVietnameseForMatch(prodName)
                const hasOverlap = prodTokens.some((token) => searchTokenSet.has(token))
                if (!hasOverlap) continue
              }
              const beforeCount = internalLinks.length
              addInternal(rec.permalink, prodName, 'product')
              if (internalLinks.length > beforeCount) {
                addedProducts += 1
                if (typeof rec.id === 'number' && Number.isSafeInteger(rec.id)) {
                  matchedProductIds.add(rec.id)
                }
                if (matchedCategoryId === null && Array.isArray(rec.categories) && rec.categories.length > 0) {
                  const firstCat = rec.categories[0] as Record<string, unknown> | undefined
                  const catId = Number(firstCat?.id)
                  if (Number.isSafeInteger(catId) && catId > 0) {
                    matchedCategoryId = catId
                  }
                }
              }
            }

            // Step 2b (Sequential): For comparison / buying-guide articles, fetch 1-2 alternative products from the same category
            if (params.includeCategorySiblings && categoryIds.length === 0 && matchedCategoryId !== null) {
              try {
                const sibRes = await fetch(
                  `${origin}/wp-json/wc/v3/products?status=publish&category=${matchedCategoryId}&per_page=6`,
                  { headers: wcHeaders, signal: AbortSignal.timeout(8_000) },
                )
                if (sibRes.ok) {
                  const siblings = (await sibRes.json()) as unknown
                  if (Array.isArray(siblings)) {
                    let addedSiblings = 0
                    for (const entry of siblings) {
                      if (addedSiblings >= 2) break
                      const sRec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
                      const sibId = Number(sRec.id)
                      if (Number.isSafeInteger(sibId) && matchedProductIds.has(sibId)) continue
                      const sibName = typeof sRec.name === 'string' ? sRec.name.trim() : ''
                      if (!sibName || sibName.toLowerCase() === targetLower) continue
                      const beforeSib = internalLinks.length
                      addInternal(sRec.permalink, sibName, 'product')
                      if (internalLinks.length > beforeSib) {
                        addedSiblings += 1
                      }
                    }
                  }
                }
              } catch {
                // Non-fatal: continue discovery
              }
            }
          }
        }
      }
    } catch {
      // Non-fatal: continue discovery
    }
  }

  // Step 3 (Sequential): Published warranty, return, showroom, and repair service pages
  if (origin) {
    try {
      const pagesRes = await fetch(
        `${origin}/wp-json/wp/v2/pages?status=publish&per_page=30&_fields=id,slug,title,link`,
        { headers: wpHeaders, signal: AbortSignal.timeout(8_000) },
      )
      if (pagesRes.ok) {
        const pages = (await pagesRes.json()) as unknown
        if (Array.isArray(pages)) {
          let addedPolicies = 0
          for (const item of pages) {
            if (addedPolicies >= 4) break
            const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
            const slug = typeof rec.slug === 'string' ? rec.slug.trim() : ''
            const titleObj = (rec.title && typeof rec.title === 'object' ? rec.title : {}) as Record<
              string,
              unknown
            >
            const titleText = typeof titleObj.rendered === 'string' ? stripBasicHtml(titleObj.rendered) : ''
            if (!slug || EXCLUDED_LEGAL_SLUG_RE.test(slug)) continue
            if (!POLICY_OR_SERVICE_SLUG_RE.test(slug) && !POLICY_OR_SERVICE_SLUG_RE.test(titleText)) {
              continue
            }
            const beforeCount = internalLinks.length
            addInternal(rec.link, titleText || slug, 'policy')
            if (internalLinks.length > beforeCount) {
              addedPolicies += 1
            }
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Step 3b (Sequential): Related published blog posts via WP REST (relevance-scored)
  if (origin && params.productName.trim()) {
    try {
      const topicTokens = tokenizeVietnameseForMatch(params.productName).filter(
        (token) => !BLOG_SEARCH_STOP_WORDS.has(token),
      )
      const searchTerms = topicTokens.slice(0, 3).join(' ')
      if (searchTerms) {
        const postsRes = await fetch(
          `${origin}/wp-json/wp/v2/posts?status=publish&search=${encodeURIComponent(searchTerms)}&per_page=6&_fields=id,title,link`,
          { headers: wpHeaders, signal: AbortSignal.timeout(8_000) },
        )
        if (postsRes.ok) {
          const posts = (await postsRes.json()) as unknown
          if (Array.isArray(posts)) {
            const topicSet = new Set(topicTokens)
            const scored = posts
              .map((item) => {
                const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
                const titleObj = (rec.title && typeof rec.title === 'object' ? rec.title : {}) as Record<
                  string,
                  unknown
                >
                const titleText = typeof titleObj.rendered === 'string' ? stripBasicHtml(titleObj.rendered) : ''
                if (!titleText) return null
                const titleTokens = tokenizeVietnameseForMatch(titleText)
                const score = titleTokens.reduce(
                  (acc, t) => acc + (topicSet.has(t) ? (/\d/.test(t) ? 3 : 1) : 0),
                  0,
                )
                return { link: rec.link, titleText, score }
              })
              .filter((x): x is { link: unknown; titleText: string; score: number } => x !== null && x.score > 0)
              .sort((a, b) => b.score - a.score)

            let addedPosts = 0
            for (const item of scored) {
              if (addedPosts >= 2) break
              const beforeCount = internalLinks.length
              addInternal(item.link, item.titleText, 'post')
              if (internalLinks.length > beforeCount) {
                addedPosts += 1
              }
            }
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Step 4: Safe authoritative manufacturer external link (never links to competitor retail domains)
  let sourceHostHint = ''
  if (params.sourceUrl?.trim()) {
    try {
      sourceHostHint = new URL(params.sourceUrl.trim()).hostname.replace(/^www\./i, '')
    } catch {
      sourceHostHint = ''
    }
  }
  const brandCorpus = [
    params.productName,
    sourceHostHint,
    ...(params.specs ?? [])
      .filter((s) => /^(?:thương hiệu|hãng|brand|nhà sản xuất|model|mã sản phẩm|tên sản phẩm)$/i.test(s.name.trim()))
      .map((s) => s.value),
  ]
    .filter(Boolean)
    .join(' ')

  for (const entry of OFFICIAL_BRAND_HOMEPAGES) {
    if (entry.pattern.test(brandCorpus)) {
      const brandHost = new URL(entry.url).hostname.toLowerCase().replace(/^www\./, '')
      if (brandHost !== ownHost) {
        externalLinks.push({
          url: entry.url,
          label: `Trang chủ chính thức ${entry.label}`,
          kind: 'external',
        })
      }
      break
    }
  }

  return { internalLinks, externalLinks }
}
