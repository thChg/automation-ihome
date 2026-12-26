import { requestAiChatJson, type AiTokenUsage } from '../lib/ai-client'
import type { VerifiedProductLinkItem } from '../products/wc-client'
import { countPlainTextWords } from '../products/workflow-audit'
import type { ArticleInlineImageItem, WordPressMediaCandidate } from '../seo/wp-media'
import type { GeneratedArticle } from '../seo/wp-publisher'
import type { CloudflareEnv } from '../lib/types'
import { getArticleIntentMeta, type ArticleIntent } from './intent'
import { extractDomainHost } from './workflow-prompts'

const META_LEAKAGE_RE =
  /(?:dữ liệu hiện có\s*(?:không|chưa)|(?:thông tin|tài liệu)\s*nguồn\s*(?:không|chưa)\s*(?:nêu|đề cập|xác nhận|ghi)|chưa có dữ liệu\s*(?:xác nhận|đo)|không\s+phải\s+kết\s+quả\s+đo|không\s+phải\s+căn\s+cứ\s+để\s+kết\s+luận|chênh\s+lệch\s+giữa\s+hai\s+mức\s+giá\s+của\s+máy\s+mới)/iu

const HARDCODED_PRICE_RE =
  /\d{1,3}(?:[.,]\d{3}){2,}\s*(?:₫|đ|vnd|vnđ)/iu

const USED_SECTION_HEADING_RE =
  /(?:định\s+giá\s+máy\s+cũ|mua\s+máy\s+cũ|máy\s+đã\s+qua\s+sử\s+dụng|giá\s+máy\s+cũ)/iu

const PASSIVE_SELLER_TONE_RE =
  /(?:khi mua,\s*hãy\s+(?:đối chiếu|hỏi)|hãy\s+hỏi\s+về\s+(?:điều kiện\s+)?bảo hành|hỏi\s+về\s+hướng dẫn sử dụng)/iu

const HEDGING_PHRASE_RE =
  /(?:nếu\s+còn\s+đọc\s+được|nếu\s+giấy\s+tờ\s+có\s+ghi|nếu\s+ứng\s+dụng\s+hiển\s+thị|theo\s+hướng\s+dẫn\s+sử\s+dụng|là\s+dấu\s+hiệu\s+hữu\s+ích|chỉ\s+đáng\s+cân\s+nhắc\s+khi|vai\s+trò\s+được\s+mô\s+tả)/giu

const GUIDE_TITLE_INTENT_RE =
  /(?:kinh\s*nghiệm|hướng\s*dẫn|checklist|kiểm\s*tra|cách\s|lưu\s*ý|tiêu\s*chí|bước|top\s)/iu

const STANDALONE_NUMBER_RE =
  /(?:^|[\s:,\-–])\d+(?=$|[\s:,\-–])/

const STEP_TITLE_FORMULA_RE = /:\s*\d+\s*bước\b/iu

export interface BlogSeoAuditIssue {
  code:
    | 'WORD_COUNT_LOW'
    | 'MISSING_KEYWORD_IN_INTRO'
    | 'MISSING_KEYWORD_IN_SUBHEADING'
    | 'SEO_TITLE_LENGTH'
    | 'SEO_TITLE_MISSING_KEYWORD'
    | 'TITLE_MISSING_NUMBER'
    | 'TITLE_FORMULA_REPEATED'
    | 'META_DESC_LENGTH'
    | 'META_DESC_MISSING_KEYWORD'
    | 'INTERNAL_LINKS_LOW'
    | 'EXTERNAL_LINK_MISSING'
    | 'META_LEAKAGE'
    | 'PASSIVE_SELLER_TONE'
    | 'KEYWORD_COUNT_LOW'
    | 'HARDCODED_PRICE'
    | 'UNSOLICITED_USED_SECTION'
  message: string
}

export interface BlogSeoAuditResult {
  passed: boolean
  wordCount: number
  internalLinkCount: number
  externalLinkCount: number
  issues: BlogSeoAuditIssue[]
}

function countKeywordOccurrences(plainText: string, keyword: string): number {
  const kw = keyword.normalize('NFC').trim().toLowerCase()
  if (!kw) return 0
  const haystack = plainText.normalize('NFC').toLowerCase()
  let count = 0
  let idx = 0
  while (idx <= haystack.length - kw.length) {
    const found = haystack.indexOf(kw, idx)
    if (found === -1) break
    count += 1
    idx = found + kw.length
  }
  return count
}

function capitalizeFirstChar(value: string): string {
  if (!value) return value
  return value.charAt(0).toLocaleUpperCase('vi-VN') + value.slice(1)
}

function sanitizeMetaText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s*&\s*/g, ' và ')
    .replace(/\s+/g, ' ')
    .trim()
}

function resolveMinWordCount(articleLength: string): number {
  const match = /(\d{3,4})/.exec(articleLength || '')
  const target = match ? Number(match[1]) : 1200
  if (!Number.isFinite(target) || target < 600) return 900
  return Math.max(900, Math.min(1800, Math.round(target * 0.75)))
}

export function auditGeneratedBlogSeo(
  article: GeneratedArticle,
  renderedHtml: string,
  options: {
    ownOrigin: string
    articleLength: string
    availableInternalLinks: number
    availableExternalLinks: number
    intent?: ArticleIntent
    recentTitles?: string[]
  },
): BlogSeoAuditResult {
  const issues: BlogSeoAuditIssue[] = []
  const intentMeta = options.intent ? getArticleIntentMeta(options.intent) : null
  const wordCount = countPlainTextWords(renderedHtml)
  const minWords = resolveMinWordCount(options.articleLength)
  const primaryFk = (article.focusKeyword || '').normalize('NFC').trim()
  const primaryFkLower = primaryFk.toLowerCase()
  const allKeywordsLower = [primaryFk, ...(article.seoKeywords || [])]
    .map((k) => k.normalize('NFC').trim().toLowerCase())
    .filter(Boolean)

  if (wordCount < minWords) {
    issues.push({
      code: 'WORD_COUNT_LOW',
      message: `Nội dung hiện ngắn (${wordCount} âm tiết/từ). Hãy mở rộng sâu hơn theo đúng sườn bài của Skill/Brief (tối thiểu ~${minWords} âm tiết/từ, không lặp ý sáo rỗng).`,
    })
  }

  const introPlain = (article.introduction || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().normalize('NFC').toLowerCase()
  if (primaryFkLower && !introPlain.includes(primaryFkLower)) {
    issues.push({
      code: 'MISSING_KEYWORD_IN_INTRO',
      message: `Đoạn mở bài (introduction) chưa chứa nguyên văn từ khóa chính "${primaryFk}".`,
    })
  }

  const hasKeywordInHeading = (article.sections || []).some((sec) => {
    const plain = String(sec?.heading ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().normalize('NFC').toLowerCase()
    return allKeywordsLower.some((kw) => kw && plain.includes(kw))
  })
  if (allKeywordsLower.length > 0 && !hasKeywordInHeading) {
    issues.push({
      code: 'MISSING_KEYWORD_IN_SUBHEADING',
      message: `Chưa có thẻ heading <h2>/<h3> nào chứa nguyên văn từ khóa chính "${primaryFk}" (hoặc từ khóa phụ).`,
    })
  }

  const seoTitleLen = article.seoTitle.length
  if (seoTitleLen < 45 || seoTitleLen > 60) {
    issues.push({
      code: 'SEO_TITLE_LENGTH',
      message: `seoTitle hiện dài ${seoTitleLen} ký tự (yêu cầu 45–60 ký tự, không chứa ký tự "&").`,
    })
  }
  if (primaryFkLower && !article.seoTitle.normalize('NFC').toLowerCase().includes(primaryFkLower)) {
    issues.push({
      code: 'SEO_TITLE_MISSING_KEYWORD',
      message: `seoTitle phải chứa nguyên văn từ khóa chính "${primaryFk}".`,
    })
  }
  const titleIntentCorpus = `${primaryFk} ${article.seoTitle}`.normalize('NFC')
  const shouldRequireTitleNumber = intentMeta
    ? intentMeta.requireNumberInTitle
    : GUIDE_TITLE_INTENT_RE.test(titleIntentCorpus)
  if (shouldRequireTitleNumber && !STANDALONE_NUMBER_RE.test(article.seoTitle)) {
    issues.push({
      code: 'TITLE_MISSING_NUMBER',
      message: 'seoTitle dạng danh sách nên có con số cụ thể sát với nội dung thực tế (không lặp mẫu cũ nếu các bài gần đây đã dùng) để tăng CTR.',
    })
  }
  if (
    options.recentTitles &&
    options.recentTitles.length > 0 &&
    STEP_TITLE_FORMULA_RE.test(article.seoTitle) &&
    options.recentTitles.some((t) => STEP_TITLE_FORMULA_RE.test(t))
  ) {
    issues.push({
      code: 'TITLE_FORMULA_REPEATED',
      message: 'seoTitle đang lặp công thức ": N bước ..." giống bài gần đây cùng website. Hãy đổi sang kiểu câu hỏi trực diện, lợi ích thực tế, dấu hiệu nhận biết hoặc bảng đối chiếu.',
    })
  }

  if (intentMeta && !intentMeta.allowHardcodedPrice && HARDCODED_PRICE_RE.test(renderedHtml)) {
    issues.push({
      code: 'HARDCODED_PRICE',
      message: 'Phát hiện con số giá tiền VNĐ ghi cứng trong bài viết evergreen. Hãy thay bằng phân khúc ngân sách (VD: "phân khúc cận cao cấp") để bài không lỗi thời khi đổi giá.',
    })
  }

  if (intentMeta && intentMeta.intent !== 'USED_BUYING') {
    const usedHeading = (article.sections || []).find((sec) =>
      USED_SECTION_HEADING_RE.test(String(sec?.heading ?? '').normalize('NFC')),
    )
    if (usedHeading) {
      issues.push({
        code: 'UNSOLICITED_USED_SECTION',
        message: `Mục "${usedHeading.heading}" bàn về mua/định giá máy cũ nhưng từ khóa không yêu cầu. Hãy xóa hoặc viết lại bám sát intent ${intentMeta.label}.`,
      })
    }
  }

  const metaDescLen = article.metaDescription.length
  if (metaDescLen < 130 || metaDescLen > 155) {
    issues.push({
      code: 'META_DESC_LENGTH',
      message: `metaDescription hiện dài ${metaDescLen} ký tự (yêu cầu 130–155 ký tự, không chứa ký tự "&").`,
    })
  }
  if (primaryFkLower && !article.metaDescription.normalize('NFC').toLowerCase().includes(primaryFkLower)) {
    issues.push({
      code: 'META_DESC_MISSING_KEYWORD',
      message: `metaDescription phải chứa nguyên văn từ khóa chính "${primaryFk}".`,
    })
  }

  const ownHost = extractDomainHost(options.ownOrigin)
  const internalUrls = new Set<string>()
  const externalUrls = new Set<string>()
  for (const m of renderedHtml.matchAll(/<a\b([^>]*)>/gi)) {
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[1])
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim()
    if (!rawHref || rawHref.startsWith('#') || /^tel:|^mailto:/i.test(rawHref)) continue
    try {
      const parsed = options.ownOrigin ? new URL(rawHref, options.ownOrigin) : new URL(rawHref)
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
      if (ownHost && host === ownHost) {
        internalUrls.add(parsed.href.replace(/\/+$/, '').toLowerCase())
      } else if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        externalUrls.add(parsed.href.replace(/\/+$/, '').toLowerCase())
      }
    } catch {
      // ignore invalid URL
    }
  }

  const minInternal = Math.min(3, options.availableInternalLinks)
  if (minInternal > 0 && internalUrls.size < minInternal) {
    issues.push({
      code: 'INTERNAL_LINKS_LOW',
      message: `Hiện chỉ có ${internalUrls.size} liên kết nội bộ; cần rải đều tối thiểu ${minInternal}–5 URL từ danh sách LIÊN KẾT ĐÃ XÁC THỰC qua nhiều mục H2 khác nhau.`,
    })
  }

  if (options.availableExternalLinks > 0 && externalUrls.size === 0) {
    issues.push({
      code: 'EXTERNAL_LINK_MISSING',
      message: 'Thiếu 1 liên kết ngoài uy tín từ danh sách liên kết đã xác thực.',
    })
  }

  if (META_LEAKAGE_RE.test(renderedHtml)) {
    issues.push({
      code: 'META_LEAKAGE',
      message: 'Phát hiện câu nói lộ giới hạn dữ liệu nguồn (kiểu "dữ liệu hiện có không nêu..."). Hãy viết lại tự nhiên cho người đọc.',
    })
  }

  const disclosureMatches = renderedHtml.match(/\bcông\s*bố\b/giu) || []
  const hedgingMatches = renderedHtml.match(HEDGING_PHRASE_RE) || []
  if (
    PASSIVE_SELLER_TONE_RE.test(renderedHtml) ||
    disclosureMatches.length >= 3 ||
    hedgingMatches.length >= 3
  ) {
    issues.push({
      code: 'PASSIVE_SELLER_TONE',
      message: 'Giọng văn còn bị động / rào đón (lặp kiểu "nếu còn đọc được", "theo hướng dẫn sử dụng", "khi mua hãy hỏi về bảo hành" hoặc từ "công bố" quá 2 lần). Hãy viết tự tin, trực diện và tự nhiên như người có kinh nghiệm thực tế.',
    })
  }

  if (primaryFk && wordCount >= 900) {
    const bodyPlainNoToc = renderedHtml
      .replace(/<div\b[^>]*class="[^"]*wp-block-rank-math-toc-block[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const fkCount = countKeywordOccurrences(bodyPlainNoToc, primaryFk)
    if (fkCount < 3) {
      issues.push({
        code: 'KEYWORD_COUNT_LOW',
        message: `Từ khóa chính "${primaryFk}" chỉ xuất hiện nguyên văn ${fkCount} lần trong bài (nên nhắc tự nhiên 3–5 lần thay vì chỉ gọi tắt).`,
      })
    }
  }

  return {
    passed: issues.length === 0,
    wordCount,
    internalLinkCount: internalUrls.size,
    externalLinkCount: externalUrls.size,
    issues,
  }
}

export function validateAndNormalizeArticle(
  article: GeneratedArticle,
  fallbackKeyword: string,
): GeneratedArticle {
  if (
    !article ||
    typeof article !== 'object' ||
    typeof article.seoTitle !== 'string' ||
    !article.seoTitle.trim() ||
    typeof article.h1 !== 'string' ||
    !article.h1.trim() ||
    typeof article.introduction !== 'string' ||
    !article.introduction.trim() ||
    typeof article.conclusion !== 'string' ||
    !article.conclusion.trim() ||
    typeof article.metaDescription !== 'string' ||
    !article.metaDescription.trim()
  ) {
    throw new Error('AI provider response is missing required SEO fields')
  }

  if (!Array.isArray(article.sections) || !Array.isArray(article.seoKeywords)) {
    throw new Error('AI provider response has invalid sections or keywords')
  }

  const seoKeywords = article.seoKeywords
    .map((item) => String(item ?? '').normalize('NFC').trim())
    .filter(Boolean)

  return {
    ...article,
    seoTitle: capitalizeFirstChar(sanitizeMetaText(article.seoTitle)),
    h1: article.h1.normalize('NFC').trim(),
    focusKeyword: (typeof article.focusKeyword === 'string' && article.focusKeyword.trim()
      ? article.focusKeyword
      : fallbackKeyword
    )
      .normalize('NFC')
      .trim(),
    metaDescription: sanitizeMetaText(article.metaDescription),
    seoKeywords,
    faq: Array.isArray(article.faq) ? article.faq : [],
  }
}

export function ensureBlogExternalLink(
  html: string,
  ownOrigin: string,
  externalLinks: VerifiedProductLinkItem[],
): string {
  if (externalLinks.length === 0) return html
  const ownHost = extractDomainHost(ownOrigin)
  for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[1])
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim()
    if (!rawHref || rawHref.startsWith('#') || /^tel:|^mailto:/i.test(rawHref)) continue
    try {
      const parsed = ownOrigin ? new URL(rawHref, ownOrigin) : new URL(rawHref)
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (!ownHost || host !== ownHost) return html
      }
    } catch {
      // ignore invalid URL
    }
  }

  const ext = externalLinks[0]
  const safeUrl = ext.url.replaceAll('"', '&quot;')
  const safeLabel = ext.label.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const extHtml = `<p>Tham khảo thêm thông tin chính thức tại <a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>.</p>`
  const faqHeadingMatch = /<h2\b[^>]*>[^<]*(?:câu hỏi thường gặp|faq)[^<]*<\/h2>/i.exec(html)
  if (faqHeadingMatch && faqHeadingMatch.index !== undefined) {
    return `${html.slice(0, faqHeadingMatch.index)}${extHtml}\n${html.slice(faqHeadingMatch.index)}`
  }
  return `${html}\n${extHtml}`
}

interface AiSelectedMediaResponse {
  featuredMediaId?: unknown
  inlineImages?: Array<{
    mediaId?: unknown
    heading?: unknown
    alt?: unknown
    caption?: unknown
  }>
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function normalizeMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function injectInlineImagesIntoHtml(
  html: string,
  inlineImages: ArticleInlineImageItem[],
): string {
  if (!inlineImages.length || !html.trim()) return html
  let output = html

  const findH2s = (src: string) => Array.from(src.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi))
  const isEligibleH2 = (innerHtml: string): boolean => {
    const plain = innerHtml.replace(/<[^>]+>/g, ' ').toLowerCase()
    return (
      !plain.includes('câu hỏi thường gặp') &&
      !plain.includes('faq') &&
      !plain.includes('xem thêm') &&
      !plain.includes('tham khảo thêm')
    )
  }

  // First pass: match images whose heading matches an H2 directly
  const matchedEntries: Array<{ img: ArticleInlineImageItem; targetNorm: string; matched: boolean }> =
    inlineImages.map((img) => ({
      img,
      targetNorm: normalizeMatchText(img.heading),
      matched: false,
    }))

  const initialH2s = findH2s(output)
  const usedHeadingIndices = new Set<number>()
  const planByHeadingIdx = new Map<number, ArticleInlineImageItem>()

  for (const entry of matchedEntries) {
    if (!entry.targetNorm || initialH2s.length === 0) continue
    for (let i = 0; i < initialH2s.length; i += 1) {
      if (usedHeadingIndices.has(i)) continue
      const headingNorm = normalizeMatchText(initialH2s[i][1].replace(/<[^>]+>/g, ' '))
      if (!headingNorm) continue
      if (
        headingNorm === entry.targetNorm ||
        headingNorm.includes(entry.targetNorm) ||
        entry.targetNorm.includes(headingNorm)
      ) {
        usedHeadingIndices.add(i)
        planByHeadingIdx.set(i, entry.img)
        entry.matched = true
        break
      }
    }
  }

  // Second pass: distribute unmatched images evenly across eligible non-FAQ H2s
  const unmatched = matchedEntries.filter((e) => !e.matched)
  if (unmatched.length > 0 && initialH2s.length > 0) {
    const eligibleIndices: number[] = []
    for (let i = 0; i < initialH2s.length; i += 1) {
      if (isEligibleH2(initialH2s[i][1])) {
        eligibleIndices.push(i)
      }
    }
    const pool = eligibleIndices.filter((i) => !usedHeadingIndices.has(i))
    if (pool.length > 0) {
      for (let u = 0; u < unmatched.length; u += 1) {
        const desiredPos = Math.floor((u * pool.length) / unmatched.length)
        let chosenIdx = pool[desiredPos]
        if (usedHeadingIndices.has(chosenIdx)) {
          const fallback = pool.find((idx) => !usedHeadingIndices.has(idx))
          if (fallback === undefined) break
          chosenIdx = fallback
        }
        usedHeadingIndices.add(chosenIdx)
        planByHeadingIdx.set(chosenIdx, unmatched[u].img)
      }
    }
  }

  // Apply insertions from bottom to top so earlier indices remain valid
  const planned = Array.from(planByHeadingIdx.entries()).sort((a, b) => b[0] - a[0])
  for (const [headingIdx, img] of planned) {
    const m = initialH2s[headingIdx]
    const insertAt = (m.index ?? 0) + m[0].length
    const figureHtml = [
      '<figure class="wp-block-image size-large">',
      `<img src="${escapeHtmlAttr(img.url)}" alt="${escapeHtmlAttr(img.alt)}" loading="lazy" />`,
      img.caption.trim() ? `<figcaption>${escapeHtmlText(img.caption.trim())}</figcaption>` : '',
      '</figure>',
    ]
      .filter(Boolean)
      .join('')
    output = `${output.slice(0, insertAt)}\n${figureHtml}\n${output.slice(insertAt)}`
  }

  return output
}

function sanitizeMediaAltBoilerplate(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/(?<![\p{L}\p{N}])(?:theo\s+)?công\s+bố(?![\p{L}\p{N}])\s*/giu, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim()
}

export function validateSelectedMedia(
  raw: AiSelectedMediaResponse | null | undefined,
  candidates: WordPressMediaCandidate[],
  fallbackAlt: string,
  options: { focusKeyword?: string; maxInlineImages?: number } = {},
): {
  featuredMediaId: number | null
  featuredMediaUrl: string | null
  inlineImages: ArticleInlineImageItem[]
} {
  const maxInlineImages = Math.max(1, Math.min(5, options.maxInlineImages ?? 3))
  const byId = new Map<number, WordPressMediaCandidate>()
  for (const item of candidates) {
    byId.set(item.id, item)
  }

  const rawFeaturedId = Number(raw?.featuredMediaId)
  const featuredCandidate =
    Number.isSafeInteger(rawFeaturedId) && rawFeaturedId > 0
      ? byId.get(rawFeaturedId) ?? null
      : null

  const seenInlineIds = new Set<number>()
  const inlineImages: ArticleInlineImageItem[] = []
  const rawInline = Array.isArray(raw?.inlineImages) ? raw.inlineImages : []

  for (const entry of rawInline) {
    if (inlineImages.length >= maxInlineImages) break
    const mediaId = Number(entry?.mediaId)
    if (!Number.isSafeInteger(mediaId) || mediaId <= 0 || seenInlineIds.has(mediaId)) continue
    const candidate = byId.get(mediaId)
    if (!candidate) continue
    seenInlineIds.add(mediaId)

    const rawAlt =
      (typeof entry?.alt === 'string' && entry.alt.trim()) ||
      candidate.altText ||
      candidate.title ||
      fallbackAlt
    const alt = sanitizeMediaAltBoilerplate(rawAlt) || fallbackAlt
    const rawCaption =
      typeof entry?.caption === 'string' ? entry.caption.normalize('NFC').trim() : ''
    const caption = rawCaption && rawCaption.toLowerCase() !== alt.normalize('NFC').trim().toLowerCase()
      ? rawCaption
      : ''
    const heading = typeof entry?.heading === 'string' ? entry.heading.trim() : ''

    inlineImages.push({
      mediaId: candidate.id,
      url: candidate.url,
      alt: alt.normalize('NFC').slice(0, 125),
      caption: caption.normalize('NFC').slice(0, 220),
      heading: heading.normalize('NFC').slice(0, 160),
    })
  }

  const fk = (options.focusKeyword ?? '').normalize('NFC').trim()
  if (fk && inlineImages.length > 0) {
    const fkLower = fk.toLowerCase()
    const alreadyHasFk = inlineImages.some((img) => img.alt.normalize('NFC').toLowerCase().includes(fkLower))
    if (!alreadyHasFk) {
      inlineImages[0].alt = `${fk} - ${inlineImages[0].alt}`
        .normalize('NFC')
        .slice(0, 125)
        .replace(/[\s,\-–]+$/g, '')
    }
  }

  return {
    featuredMediaId: featuredCandidate?.id ?? null,
    featuredMediaUrl: featuredCandidate?.url ?? null,
    inlineImages,
  }
}

export async function selectMediaForArticle(
  env: CloudflareEnv,
  params: {
    article: GeneratedArticle
    language: string
    candidates: WordPressMediaCandidate[]
    wordCount?: number
  },
): Promise<{
  featuredMediaId: number | null
  featuredMediaUrl: string | null
  inlineImages: ArticleInlineImageItem[]
  tokenUsage: AiTokenUsage | null
}> {
  if (params.candidates.length === 0) {
    return {
      featuredMediaId: null,
      featuredMediaUrl: null,
      inlineImages: [],
      tokenUsage: null,
    }
  }

  const maxInlineImages = (params.wordCount ?? 0) >= 1800 ? 4 : 3
  const h2Headings = (params.article.sections || [])
    .filter((sec) => sec.level !== 3)
    .map((sec) => String(sec.heading ?? '').trim())
    .filter(Boolean)

  const compactCandidates = params.candidates.map((item) => ({
    id: item.id,
    filename: item.filename,
    title: item.title,
    alt: item.altText,
    caption: item.caption,
    size: item.width && item.height ? `${item.width}x${item.height}` : undefined,
  }))

  const systemPrompt = [
    'Bạn là biên tập viên hình ảnh SEO cho website WordPress.',
    `Nhiệm vụ: từ danh sách ảnh WordPress Media được cung cấp, chọn 1 ảnh đại diện (featuredMediaId) và 2–${maxInlineImages} ảnh minh họa trong bài (inlineImages) rải đều qua các mục H2 khác nhau (không dồn hết vào 2 mục đầu, không chèn vào FAQ).`,
    'Chỉ được chọn id CÓ TRONG danh sách ứng viên. Nếu không có ảnh nào thực sự phù hợp, trả featuredMediaId: null và inlineImages: [].',
    'Viết alt và caption tự nhiên theo ngôn ngữ bài viết, mô tả đúng nội dung ảnh/bối cảnh mục H2. BẮT BUỘC ít nhất 1 ảnh inline có alt chứa nguyên văn từ khóa chính (focusKeyword) một cách tự nhiên (không nhồi nhét ở mọi ảnh). QUAN TRỌNG: caption phải ngắn gọn và KHÁC câu chữ của alt (không copy nguyên văn alt làm caption).',
    'Trả về DUY NHẤT JSON hợp lệ với cấu trúc: { "featuredMediaId": number | null, "inlineImages": [{ "mediaId": number, "heading": string, "alt": string, "caption": string }] }.',
  ].join('\n')

  const introPlain = (params.article.introduction || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400)

  const userContent = [
    `Ngôn ngữ bài viết: ${params.language || 'vi'}`,
    `Tiêu đề H1: ${params.article.h1}`,
    `Từ khóa chính: ${params.article.focusKeyword || ''}`,
    `Mở bài (tóm tắt): ${introPlain}`,
    `Các mục H2:\n${h2Headings.map((h, idx) => `${idx + 1}. ${h}`).join('\n') || '(Không có H2)'}`,
    `Danh sách ảnh ứng viên từ WordPress Media:\n${JSON.stringify(compactCandidates)}`,
  ].join('\n\n')

  const { data, tokenUsage } = await requestAiChatJson<AiSelectedMediaResponse>(env, {
    systemPrompt,
    userContent,
    defaultModel: 'gpt-6-luna',
    temperature: 0.2,
    timeoutMs: 45_000,
    errorPrefix: 'AI media selection',
  })

  const validated = validateSelectedMedia(
    data,
    params.candidates,
    params.article.focusKeyword || params.article.h1,
    { focusKeyword: params.article.focusKeyword, maxInlineImages },
  )

  return {
    ...validated,
    tokenUsage,
  }
}
