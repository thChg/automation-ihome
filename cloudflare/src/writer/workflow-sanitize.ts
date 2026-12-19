import { requestAiChatJson, type AiTokenUsage } from '../lib/ai-client'
import type { VerifiedProductLinkItem } from '../products/wc-client'
import { countPlainTextWords } from '../products/workflow'
import type { ArticleInlineImageItem, WordPressMediaCandidate } from '../seo/wp-media'
import type { GeneratedArticle } from '../seo/wp-publisher'
import type { CloudflareEnv } from '../lib/types'
import { extractDomainHost } from './workflow-prompts'

const META_LEAKAGE_RE =
  /(?:dữ liệu hiện có\s*(?:không|chưa)|(?:thông tin|tài liệu)\s*nguồn\s*(?:không|chưa)\s*(?:nêu|đề cập|xác nhận|ghi)|chưa có dữ liệu\s*(?:xác nhận|đo))/iu

const PASSIVE_SELLER_TONE_RE =
  /(?:khi mua,\s*hãy\s+(?:đối chiếu|hỏi)|hãy\s+hỏi\s+về\s+(?:điều kiện\s+)?bảo hành|hỏi\s+về\s+hướng dẫn sử dụng)/iu

export interface BlogSeoAuditIssue {
  code:
    | 'WORD_COUNT_LOW'
    | 'MISSING_KEYWORD_IN_INTRO'
    | 'MISSING_KEYWORD_IN_SUBHEADING'
    | 'SEO_TITLE_LENGTH'
    | 'SEO_TITLE_MISSING_KEYWORD'
    | 'META_DESC_LENGTH'
    | 'META_DESC_MISSING_KEYWORD'
    | 'INTERNAL_LINKS_LOW'
    | 'EXTERNAL_LINK_MISSING'
    | 'META_LEAKAGE'
    | 'PASSIVE_SELLER_TONE'
    | 'KEYWORD_COUNT_LOW'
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
  },
): BlogSeoAuditResult {
  const issues: BlogSeoAuditIssue[] = []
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
  if (PASSIVE_SELLER_TONE_RE.test(renderedHtml) || disclosureMatches.length >= 3) {
    issues.push({
      code: 'PASSIVE_SELLER_TONE',
      message: 'Giọng văn còn bị động / rào đón (kiểu "khi mua hãy hỏi về bảo hành" hoặc lặp từ "công bố" quá 2 lần). Hãy viết tự tin, trực diện và tự nhiên như người có kinh nghiệm thực tế.',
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

  const usedPositions = new Set<number>()
  for (const img of inlineImages) {
    const figureHtml = [
      '<figure class="wp-block-image size-large">',
      `<img src="${escapeHtmlAttr(img.url)}" alt="${escapeHtmlAttr(img.alt)}" loading="lazy" />`,
      img.caption.trim() ? `<figcaption>${escapeHtmlText(img.caption.trim())}</figcaption>` : '',
      '</figure>',
    ].filter(Boolean).join('')

    const targetNorm = normalizeMatchText(img.heading)
    const h2Matches = Array.from(output.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi))
    let insertAt = -1

    if (targetNorm && h2Matches.length > 0) {
      for (const m of h2Matches) {
        const headingPlain = m[1].replace(/<[^>]+>/g, ' ')
        const headingNorm = normalizeMatchText(headingPlain)
        if (!headingNorm) continue
        if (
          headingNorm === targetNorm ||
          headingNorm.includes(targetNorm) ||
          targetNorm.includes(headingNorm)
        ) {
          const endPos = (m.index ?? 0) + m[0].length
          if (!usedPositions.has(endPos)) {
            insertAt = endPos
            break
          }
        }
      }
    }

    if (insertAt === -1 && h2Matches.length > 0) {
      for (const m of h2Matches) {
        const headingPlain = m[1].replace(/<[^>]+>/g, ' ').toLowerCase()
        if (headingPlain.includes('câu hỏi thường gặp') || headingPlain.includes('faq') || headingPlain.includes('xem thêm')) {
          continue
        }
        const endPos = (m.index ?? 0) + m[0].length
        if (!usedPositions.has(endPos)) {
          insertAt = endPos
          break
        }
      }
    }

    if (insertAt !== -1) {
      const nextUsed = new Set<number>()
      const insertion = `\n${figureHtml}\n`
      for (const pos of usedPositions) {
        nextUsed.add(pos > insertAt ? pos + insertion.length : pos)
      }
      nextUsed.add(insertAt)
      usedPositions.clear()
      for (const pos of nextUsed) usedPositions.add(pos)
      output = `${output.slice(0, insertAt)}${insertion}${output.slice(insertAt)}`
    }
  }

  return output
}

function validateSelectedMedia(
  raw: AiSelectedMediaResponse | null | undefined,
  candidates: WordPressMediaCandidate[],
  fallbackAlt: string,
): {
  featuredMediaId: number | null
  featuredMediaUrl: string | null
  inlineImages: ArticleInlineImageItem[]
} {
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
    if (inlineImages.length >= 3) break
    const mediaId = Number(entry?.mediaId)
    if (!Number.isSafeInteger(mediaId) || mediaId <= 0 || seenInlineIds.has(mediaId)) continue
    const candidate = byId.get(mediaId)
    if (!candidate) continue
    seenInlineIds.add(mediaId)

    const alt =
      (typeof entry?.alt === 'string' && entry.alt.trim()) ||
      candidate.altText ||
      candidate.title ||
      fallbackAlt
    const rawCaption =
      typeof entry?.caption === 'string' ? entry.caption.normalize('NFC').trim() : ''
    const caption = rawCaption && rawCaption.toLowerCase() !== alt.normalize('NFC').trim().toLowerCase()
      ? rawCaption
      : ''
    const heading = typeof entry?.heading === 'string' ? entry.heading.trim() : ''

    inlineImages.push({
      mediaId: candidate.id,
      url: candidate.url,
      alt: alt.normalize('NFC').slice(0, 180),
      caption: caption.normalize('NFC').slice(0, 220),
      heading: heading.normalize('NFC').slice(0, 160),
    })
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
    'Nhiệm vụ: từ danh sách ảnh WordPress Media được cung cấp, chọn 1 ảnh đại diện (featuredMediaId) và 0–3 ảnh minh họa trong bài (inlineImages) phù hợp nhất với chủ đề và từng mục H2.',
    'Chỉ được chọn id CÓ TRONG danh sách ứng viên. Nếu không có ảnh nào thực sự phù hợp, trả featuredMediaId: null và inlineImages: [].',
    'Viết alt và caption tự nhiên theo ngôn ngữ bài viết, mô tả đúng nội dung ảnh/bối cảnh mục H2, không nhồi nhét từ khóa. QUAN TRỌNG: caption phải ngắn gọn và KHÁC câu chữ của alt (không copy nguyên văn alt làm caption).',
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
  )

  return {
    ...validated,
    tokenUsage,
  }
}
