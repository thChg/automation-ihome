import { integrationCredentials } from '../integrations/service'
import { buildBasicAuth, tokenizeVietnameseForMatch } from '../products/media'
import type { VerifiedProductLinkItem } from '../products/wc-client'
import type { SiteWooCommerceCredentials } from '../seo/sites'
import type { GeneratedArticle, WpCategoryItem } from '../seo/wp-publisher'
import type { CloudflareEnv } from '../lib/types'
import {
  classifyArticleIntent,
  formatBudgetSegment,
  getArticleIntentMeta,
  type ArticleIntent,
  type StructuralBlueprint,
} from './intent'

export interface RecentArticleContextItem {
  seoTitle: string
  lastH2?: string
}
import type { SeoDraftDetail } from './types'
import type { BlogSeoAuditIssue } from './workflow-sanitize'

const TRACKING_QUERY_PARAM_RE = /^(?:srsltid|utm_.*|fbclid|gclid|yclid|dclid|msclkid|mc_cid|mc_eid|_ga|_gl|ref|igsh)$/i

export function stripTrackingQueryParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return rawUrl
    let changed = false
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAM_RE.test(key)) {
        parsed.searchParams.delete(key)
        changed = true
      }
    }
    return changed ? parsed.href : rawUrl
  } catch {
    return rawUrl
  }
}

function extractModelCodeTokens(text: string): string[] {
  const matches = normalizeViAscii(text).match(/\b[a-z]+\d+[a-z0-9]*|\b\d+[a-z]+[a-z0-9]*\b/g) || []
  // Ignore pure unit tokens like 2500pa, 360, 12m, 600ml
  return [...new Set(matches.filter((t) => !/^\d+(?:pa|w|v|cm|mm|ml|l|mah|db|m2|h|p|kg|g)$/i.test(t) && t.length >= 2))]
}

export function upgradeBrandExternalLinksFromSerper(
  externalLinks: VerifiedProductLinkItem[],
  serperSnippets: Array<{ title: string; link: string; snippet: string }>,
  keyword = '',
): VerifiedProductLinkItem[] {
  if (externalLinks.length === 0 || serperSnippets.length === 0) return externalLinks

  const requiredModelTokens = extractModelCodeTokens(keyword)

  return externalLinks.map((ext) => {
    const extHost = extractDomainHost(ext.url)
    if (!extHost) return ext
    let extPath = '/'
    try {
      extPath = new URL(ext.url).pathname || '/'
    } catch {
      return ext
    }
    // Only upgrade generic homepage links ("/")
    if (extPath !== '/' && extPath !== '') return ext

    for (const snippet of serperSnippets) {
      const snipHost = extractDomainHost(snippet.link)
      if (!snipHost || snipHost !== extHost) continue
      try {
        const parsed = new URL(snippet.link)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
        if (parsed.pathname && parsed.pathname !== '/') {
          if (requiredModelTokens.length > 0) {
            const candidateCorpus = normalizeViAscii(`${parsed.pathname} ${snippet.title}`)
            const candidateModels = extractModelCodeTokens(candidateCorpus)
            const hasRequestedModel = requiredModelTokens.some((tok) => candidateCorpus.includes(tok))
            const hasConflictingModel =
              candidateModels.length > 0 &&
              !requiredModelTokens.some((tok) => candidateModels.includes(tok))
            // Reject wrong-model pages (e.g. rapido-r7s when keyword asks for rapido r6s)
            if (hasConflictingModel || (!hasRequestedModel && candidateModels.length > 0)) {
              continue
            }
          }
          return {
            url: stripTrackingQueryParams(parsed.href),
            label: snippet.title.trim() || ext.label,
            kind: 'external' as const,
          }
        }
      } catch {
        continue
      }
    }
    return ext
  })
}

export interface WooProductGrounding {
  name: string
  permalink: string
  regularPrice: string
  salePrice: string
  shortDescription: string
  attributes: Array<{ name: string; value: string }>
}

const GROUNDING_STOP_WORDS = new Set([
  'mua', 'cu', 'moi', 'gia', 'tot', 're', 'kinh', 'nghiem', 'cach', 'chon',
  'danh', 'review', 'huong', 'dan', 'kiem', 'tra', 'co', 'nen', 'khong',
  'cho', 'nha', 'la', 'gi', 'cac', 'buoc', 'luu', 'truoc', 'khi', 'sau',
  'va', 'hay', 'hoac', 'top', 'so', 'sanh', 'tai', 'nam', 'dung', 'voi',
])

const CATEGORY_SYNONYM_GROUPS: Array<{ topicRe: RegExp; categoryRe: RegExp }> = [
  { topicRe: /\b(?:robot|hut bui|lau nha|rapido|ecovacs|roborock|dreame|deebot|yeedi|narwal)\b/i, categoryRe: /\b(?:robot|hut bui|lau nha)\b/i },
  { topicRe: /\b(?:camera|imou|ezviz|tapo|an ninh)\b/i, categoryRe: /\b(?:camera|an ninh)\b/i },
  { topicRe: /\b(?:noi chien|bep|may ep|may xay|gia dung|2good)\b/i, categoryRe: /\b(?:noi chien|gia dung|nha bep)\b/i },
  { topicRe: /\b(?:may loc khong khi|loc khong khi|may hut am)\b/i, categoryRe: /\b(?:khong khi|hut am)\b/i },
]

function normalizeViAscii(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function stripHtmlSimple(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .trim()
}

export async function fetchWooProductGrounding(
  wcCredentials: SiteWooCommerceCredentials | null,
  keyword: string,
): Promise<WooProductGrounding | null> {
  if (!wcCredentials?.siteUrl || !wcCredentials.consumerKey || !wcCredentials.consumerSecret) {
    return null
  }
  const searchTokens = tokenizeVietnameseForMatch(keyword).filter((t) => !GROUNDING_STOP_WORDS.has(t))
  if (searchTokens.length === 0) return null

  let origin = ''
  try {
    origin = new URL(wcCredentials.siteUrl.trim()).origin
  } catch {
    return null
  }

  try {
    const query = searchTokens.slice(0, 4).join(' ')
    const response = await fetch(
      `${origin}/wp-json/wc/v3/products?status=publish&search=${encodeURIComponent(query)}&per_page=3`,
      {
        headers: {
          authorization: buildBasicAuth(wcCredentials.consumerKey, wcCredentials.consumerSecret),
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(8_000),
      },
    )
    if (!response.ok) return null

    const raw = (await response.json()) as unknown
    if (!Array.isArray(raw) || raw.length === 0) return null

    const tokenSet = new Set(searchTokens)
    let bestItem: Record<string, unknown> | null = null
    let bestScore = 0

    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue
      const rec = entry as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      if (!name) continue
      const prodTokens = tokenizeVietnameseForMatch(name)
      let score = 0
      for (const token of prodTokens) {
        if (!tokenSet.has(token)) continue
        // Boost alphanumeric model codes like "r6s", "t30c", "s200"
        score += /\d/.test(token) ? 3 : 1
      }
      if (score > bestScore) {
        bestScore = score
        bestItem = rec
      }
    }

    if (!bestItem || bestScore <= 0) return null

    const rawAttrs = Array.isArray(bestItem.attributes) ? bestItem.attributes : []
    const attributes = rawAttrs
      .map((attr) => {
        if (!attr || typeof attr !== 'object') return null
        const a = attr as Record<string, unknown>
        const name = typeof a.name === 'string' ? a.name.normalize('NFC').trim() : ''
        const options = Array.isArray(a.options)
          ? a.options.map((v) => String(v ?? '').trim()).filter(Boolean)
          : []
        if (!name || options.length === 0) return null
        return { name, value: options.join(', ') }
      })
      .filter((item): item is { name: string; value: string } => item !== null)
      .slice(0, 10)

    return {
      name: typeof bestItem.name === 'string' ? bestItem.name.normalize('NFC').trim() : '',
      permalink: typeof bestItem.permalink === 'string' ? bestItem.permalink.trim() : '',
      regularPrice: typeof bestItem.regular_price === 'string' ? bestItem.regular_price.trim() : '',
      salePrice: typeof bestItem.sale_price === 'string' ? bestItem.sale_price.trim() : '',
      shortDescription:
        typeof bestItem.short_description === 'string'
          ? stripHtmlSimple(bestItem.short_description).slice(0, 500)
          : '',
      attributes,
    }
  } catch {
    return null
  }
}

export function resolveAutoBlogCategoryIds(
  categories: WpCategoryItem[],
  keyword: string,
  h1: string,
): number[] {
  const candidates = categories.filter(
    (cat) => cat.id !== 1 && cat.slug.toLowerCase() !== 'uncategorized' && cat.name.trim().length > 0,
  )
  if (candidates.length === 0) return []

  const topicCorpus = normalizeViAscii(`${keyword} ${h1}`)
  const topicTokens = new Set(
    tokenizeVietnameseForMatch(`${keyword} ${h1}`).filter((t) => !GROUNDING_STOP_WORDS.has(t)),
  )

  let bestId: number | null = null
  let bestScore = 0

  for (const cat of candidates) {
    const catCorpus = normalizeViAscii(`${cat.name} ${cat.slug}`)
    const catTokens = tokenizeVietnameseForMatch(`${cat.name} ${cat.slug}`)
    let score = 0

    for (const token of catTokens) {
      if (topicTokens.has(token)) {
        score += /\d/.test(token) ? 3 : 2
      }
    }
    for (const group of CATEGORY_SYNONYM_GROUPS) {
      if (group.topicRe.test(topicCorpus) && group.categoryRe.test(catCorpus)) {
        score += 3
      }
    }

    if (score > bestScore) {
      bestScore = score
      bestId = cat.id
    }
  }

  return bestId !== null && bestScore > 0 ? [bestId] : []
}

export interface BlogSerperGrounding {
  snippets: Array<{ title: string; link: string; snippet: string }>
  peopleAlsoAsk: string[]
}

export function extractDomainHost(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    return new URL(withProto).hostname.toLowerCase().replace(/^www\./, '') || null
  } catch {
    return null
  }
}

export function mergeInternalLinks(
  userLinks: Array<{ label: string; url: string }>,
  discoveredLinks: VerifiedProductLinkItem[],
): Array<{ label: string; url: string }> {
  const seen = new Set<string>()
  const merged: Array<{ label: string; url: string }> = []
  for (const item of [...userLinks, ...discoveredLinks]) {
    const url = item.url.trim()
    const label = item.label.trim()
    if (!url || !label) continue
    const key = url.replace(/\/+$/, '').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ label, url })
  }
  return merged
}

export async function fetchBlogSerperGrounding(
  env: CloudflareEnv,
  keyword: string,
): Promise<BlogSerperGrounding> {
  let apiKey = ''
  try {
    const creds = (await integrationCredentials(env, 'SERPER')) as Record<string, unknown> | null
    apiKey = typeof creds?.apiKey === 'string' ? creds.apiKey.trim() : ''
  } catch {
    return { snippets: [], peopleAlsoAsk: [] }
  }
  if (!apiKey || !keyword.trim()) {
    return { snippets: [], peopleAlsoAsk: [] }
  }

  try {
    const response = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        q: keyword.trim(),
        gl: 'vn',
        hl: 'vi',
        num: 8,
      }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) {
      return { snippets: [], peopleAlsoAsk: [] }
    }

    const payload = (await response.json()) as {
      organic?: Array<{ title?: unknown; link?: unknown; snippet?: unknown }>
      peopleAlsoAsk?: Array<{ question?: unknown }>
    }
    const snippets = (Array.isArray(payload?.organic) ? payload.organic : [])
      .slice(0, 6)
      .map((item) => ({
        title: typeof item?.title === 'string' ? item.title.trim() : '',
        link: typeof item?.link === 'string' ? item.link.trim() : '',
        snippet: typeof item?.snippet === 'string' ? item.snippet.trim() : '',
      }))
      .filter((item) => item.link && item.snippet)

    const peopleAlsoAsk = (Array.isArray(payload?.peopleAlsoAsk) ? payload.peopleAlsoAsk : [])
      .slice(0, 5)
      .map((item) => (typeof item?.question === 'string' ? item.question.trim() : ''))
      .filter(Boolean)

    return { snippets, peopleAlsoAsk }
  } catch {
    return { snippets: [], peopleAlsoAsk: [] }
  }
}

export function buildWriterUserContent(
  draft: SeoDraftDetail,
  fallbackLanguage: string,
  options: {
    mergedInternalLinks: Array<{ label: string; url: string }>
    discoveredExternalLinks: VerifiedProductLinkItem[]
    grounding: BlogSerperGrounding
    productGrounding?: WooProductGrounding | null
    intent?: ArticleIntent
    blueprint?: StructuralBlueprint
    recentArticles?: RecentArticleContextItem[]
  },
): string {
  const resolvedIntent = options.intent ?? classifyArticleIntent(draft.keyword, draft.brief)
  const intentMeta = getArticleIntentMeta(resolvedIntent)

  const lines = [
    `Keyword: ${draft.keyword}`,
    `Article intent: ${intentMeta.intent} (${intentMeta.label})`,
    `Language: ${draft.language || fallbackLanguage || 'vi'}`,
    `Writing style: ${draft.writingStyle || 'professional'}`,
    `Article length: ${draft.articleLength || '1500-2500 words'}`,
  ]

  if (draft.brief.trim()) {
    lines.push(`Editorial brief / angle:\n${draft.brief.trim()}`)
  }

  lines.push(`CHÍNH SÁCH NỘI DUNG THEO INTENT:\n${intentMeta.groundingGuidance}`)

  if (options.blueprint) {
    lines.push(
      `GÓC CẤU TRÚC ĐƯỢC CHỈ ĐỊNH (${options.blueprint.key} — ${options.blueprint.label}):\n${options.blueprint.instruction}`,
    )
  }

  if (options.recentArticles && options.recentArticles.length > 0) {
    lines.push(
      'CÁC BÀI GẦN ĐÂY CÙNG WEBSITE (BẮT BUỘC dùng công thức tiêu đề và tên mục H2 cuối bài KHÁC với các bài sau để tránh lặp khuôn cụm bài):\n' +
        options.recentArticles
          .slice(0, 6)
          .map((item) => `- ${item.seoTitle}${item.lastH2 ? ` | H2 cuối: ${item.lastH2}` : ''}`)
          .join('\n'),
    )
  }

  if (options.productGrounding) {
    const pg = options.productGrounding
    const pgLines: string[] = [
      'THÔNG TIN SẢN PHẨM THỰC TẾ TẠI SHOP (dữ kiện trung lập để đảm bảo chính xác thông số kỹ thuật; không bịa thông số ngoài nguồn):',
      `- Sản phẩm: ${pg.name}`,
    ]
    const rawPriceForTier = pg.salePrice || pg.regularPrice
    const budgetTier = formatBudgetSegment(rawPriceForTier)
    if (intentMeta.allowHardcodedPrice && (pg.salePrice || pg.regularPrice)) {
      const priceParts = [
        pg.salePrice ? `giá bán ${pg.salePrice} đ` : '',
        pg.regularPrice ? `giá niêm yết ${pg.regularPrice} đ` : '',
      ].filter(Boolean)
      pgLines.push(`- Giá máy mới tham khảo: ${priceParts.join(' / ')}`)
    } else if (budgetTier) {
      pgLines.push(`- Phân khúc giá: ${budgetTier} (KHÔNG ghi cứng con số giá tiền VNĐ lẻ trong bài)`)
    }
    if (pg.permalink) {
      pgLines.push(`- URL sản phẩm: ${pg.permalink}`)
    }
    if (pg.shortDescription) {
      pgLines.push(`- Mô tả ngắn: ${pg.shortDescription}`)
    }
    if (pg.attributes.length > 0) {
      pgLines.push(
        `- Thông số kỹ thuật:\n${pg.attributes.map((a) => `  • ${a.name}: ${a.value}`).join('\n')}`,
      )
    }
    lines.push(pgLines.join('\n'))
  }

  if (options.grounding.snippets.length > 0 || options.grounding.peopleAlsoAsk.length > 0) {
    const researchLines: string[] = [
      'THÔNG TIN THAM KHẢO TỪ GOOGLE SEARCH (dùng để nắm ý định tìm kiếm, cập nhật thực tế và câu hỏi người dùng quan tâm; KHÔNG sao chép nguyên văn, KHÔNG dẫn link cửa hàng đối thủ):',
    ]
    if (options.grounding.snippets.length > 0) {
      for (const [idx, item] of options.grounding.snippets.entries()) {
        researchLines.push(`${idx + 1}. ${item.title} (${extractDomainHost(item.link) || 'web'}): ${item.snippet}`)
      }
    }
    if (options.grounding.peopleAlsoAsk.length > 0) {
      researchLines.push('Câu hỏi người dùng thường tìm (PAA):')
      for (const q of options.grounding.peopleAlsoAsk) {
        researchLines.push(`- ${q}`)
      }
    }
    lines.push(researchLines.join('\n'))
  }

  if (options.mergedInternalLinks.length > 0) {
    const primaryProductUrl = options.productGrounding?.permalink
      ?.replace(/\/+$/, '')
      .toLowerCase()
    lines.push(
      `LIÊN KẾT NỘI BỘ ĐÃ XÁC THỰC (chèn tự nhiên 3–5 link rải đều qua các mục H2 khác nhau, anchor text giàu ngữ cảnh, không dồn hết vào 1 đoạn):\n` +
        options.mergedInternalLinks
          .map((link) => {
            const isPrimaryProduct =
              Boolean(primaryProductUrl) &&
              link.url.replace(/\/+$/, '').toLowerCase() === primaryProductUrl
            return `- ${link.label}: ${link.url}${isPrimaryProduct ? ' [ƯU TIÊN SỐ 1 — nên chèn tự nhiên 1 lần]' : ''}`
          })
          .join('\n'),
    )
  }

  if (options.discoveredExternalLinks.length > 0) {
    lines.push(
      `LIÊN KẾT NGOÀI UY TÍN (chèn tự nhiên 1 link tham khảo):\n` +
        options.discoveredExternalLinks.map((link) => `- ${link.label}: ${link.url}`).join('\n'),
    )
  }

  lines.push(
    "Requirements: seoTitle 45-60 chars (capitalize first letter, start with primary focus keyword, no '&'); metaDescription 130-155 chars containing the primary focus keyword without '&'; include focusKeyword equal to the primary keyword; place focusKeyword naturally in introduction and at least one heading; never write meta-comments like 'dữ liệu hiện có không nêu'.",
  )
  lines.push(
    'Return ONLY a single valid raw JSON object (no prose preamble, no explanation, no markdown code fence) with seoTitle, h1, focusKeyword, sections, introduction, conclusion, metaDescription, seoKeywords, faq.',
  )

  return lines.join('\n\n')
}

export function buildBlogRepairUserContent(
  article: GeneratedArticle,
  issues: BlogSeoAuditIssue[],
  mergedInternalLinks: Array<{ label: string; url: string }>,
  externalLinks: VerifiedProductLinkItem[],
): string {
  const lines: string[] = [
    'Bài viết vừa sinh bị trượt các tiêu chí SEO/biên tập sau. Hãy GIỮ NGUYÊN giọng văn và góc nhìn chính của Skill/Brief hiện tại, sửa triệt để các lỗi sau (nếu có mục H2 hoặc câu FAQ lạc đề khỏi từ khóa chính thì hãy cắt bỏ hoặc viết lại cho bám đề):',
    issues.map((issue, idx) => `${idx + 1}. [${issue.code}] ${issue.message}`).join('\n'),
  ]

  if (mergedInternalLinks.length > 0 || externalLinks.length > 0) {
    lines.push(
      'LIÊN KẾT ĐÃ XÁC THỰC ĐƯỢC PHÉP DÙNG:\n' +
        [
          ...mergedInternalLinks.map((l) => `- [internal] ${l.label}: ${l.url}`),
          ...externalLinks.map((l) => `- [external] ${l.label}: ${l.url}`),
        ].join('\n'),
    )
  }

  lines.push('JSON hiện tại cần sửa:\n' + JSON.stringify(article))
  lines.push(
    'Trả về DUY NHẤT JSON hợp lệ với các trường: seoTitle, h1, focusKeyword, sections, introduction, conclusion, metaDescription, seoKeywords, faq.',
  )
  return lines.join('\n\n')
}
