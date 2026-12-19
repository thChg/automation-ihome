import type { GeneratedWooProduct } from './types'
import type { DiscoveredProductLinks, WooProductSpec } from './wc-client'
import { extractDomainHost } from './workflow-sanitize'

export interface ProductSeoAuditIssue {
  code:
    | 'WORD_COUNT_LOW'
    | 'MISSING_KEYWORD_IN_SUBHEADING'
    | 'MISSING_FAQ'
    | 'MISSING_TABLE'
    | 'SEO_TITLE_LENGTH'
    | 'SEO_TITLE_MISSING_KEYWORD'
    | 'TITLE_MISSING_NUMBER'
    | 'META_DESC_LENGTH'
    | 'META_DESC_MISSING_KEYWORD'
    | 'INTERNAL_LINKS_LOW'
    | 'EXTERNAL_LINK_MISSING'
    | 'HARDCODED_PRICE'
    | 'META_LEAKAGE'
    | 'PASSIVE_SELLER_TONE'
    | 'KEYWORD_COUNT_LOW'
    | 'TABLE_MISSING_MENTIONED_FEATURE'
  message: string
}

export interface ProductSeoAuditResult {
  passed: boolean
  wordCount: number
  internalLinkCount: number
  externalLinkCount: number
  issues: ProductSeoAuditIssue[]
}

const HARDCODED_PRICE_RE =
  /(?:\d{1,3}(?:[.,]\d{3}){2,}\s*(?:₫|đ|vnd|vnđ))|(?:\bgiá\s*(?:gốc|bán|ưu đãi)\s*:?\s*\d)/iu

const META_LEAKAGE_RE =
  /(?:dữ liệu hiện có\s*(?:không|chưa)|(?:thông tin|tài liệu)\s*nguồn\s*(?:không|chưa)\s*(?:nêu|đề cập|xác nhận|ghi)|chưa có dữ liệu\s*(?:xác nhận|đo))/iu

const PASSIVE_SELLER_TONE_RE =
  /(?:khi mua,\s*hãy\s+(?:đối chiếu|hỏi)|hãy\s+hỏi\s+về\s+(?:điều kiện\s+)?bảo hành|hỏi\s+về\s+hướng dẫn sử dụng)/iu

const COMMERCIAL_POWER_WORD_RE =
  /(?:chính\s*hãng|giá\s*tốt|bảo\s*hành|ưu\s*đãi|giao\s*(?:nhanh|lắp)|trả\s*góp)/iu

const TABLE_FEATURE_SYNC_RULES: Array<{ label: string; mentionRe: RegExp; tableRe: RegExp }> = [
  {
    label: 'Điều hướng / bản đồ',
    mentionRe: /(?:camera\s+lập\s+bản\s+đồ|vslam|lidar|laser\s+lds|điều\s+hướng)/i,
    tableRe: /(?:điều\s+hướng|camera|vslam|lidar|laser|lds|bản\s+đồ)/i,
  },
  {
    label: 'Cảm biến',
    mentionRe: /(?:cảm\s+biến|chống\s+rơi|chống\s+va\s+chạm)/i,
    tableRe: /(?:cảm\s+biến|chống\s+rơi|chống\s+va\s+chạm)/i,
  },
  {
    label: 'Tự sạc & tiếp tục dọn',
    mentionRe: /(?:tự\s+về\s+sạc|tự\s+sạc|dọn\s+tiếp|tiếp\s+tục\s+(?:dọn|làm\s+sạch))/i,
    tableRe: /(?:tự\s+về\s+sạc|tự\s+sạc|sạc\s+và\s+tiếp\s+tục|dọn\s+tiếp)/i,
  },
  {
    label: 'Ứng dụng / Wi-Fi',
    mentionRe: /(?:ứng\s+dụng|app\s+[a-z0-9]|kết\s+nối\s+wi-?fi)/i,
    tableRe: /(?:ứng\s+dụng|\bapp\b|wi-?fi|kết\s+nối)/i,
  },
]

export function resolveProductMinWordCount(
  specs: WooProductSpec[],
  sourceContent: string,
): number {
  const sourceLen = (sourceContent || '').trim().length
  if (specs.length < 10 && sourceLen < 1200) return 850
  if (specs.length < 15 && sourceLen < 2000) return 950
  return 1100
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

export function countPlainTextWords(html: string): number {
  const plain = html
    .replace(/<div\b[^>]*class="[^"]*wp-block-rank-math-toc-block[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{\{\s*IMG_\d+\s*\}\}/gi, ' ')
    .replace(/&[a-z0-9#]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return 0
  return plain.split(' ').filter(Boolean).length
}

export function auditGeneratedProductSeo(
  normalized: GeneratedWooProduct,
  options: {
    ownOrigin: string
    discovered: DiscoveredProductLinks
    minWordCount?: number
  },
): ProductSeoAuditResult {
  const issues: ProductSeoAuditIssue[] = []
  const minWords = options.minWordCount ?? 1100
  const html = normalized.descriptionHtml || ''
  const wordCount = countPlainTextWords(html)
  const primaryFk = (normalized.focusKeyword || '').normalize('NFC').trim()
  const primaryFkLower = primaryFk.toLowerCase()
  const allKeywordsLower = [
    primaryFk,
    ...(normalized.seoKeywords || []),
  ]
    .map((k) => k.normalize('NFC').trim().toLowerCase())
    .filter(Boolean)

  if (wordCount < minWords) {
    issues.push({
      code: 'WORD_COUNT_LOW',
      message: `Nội dung hiện quá ngắn (${wordCount} âm tiết/từ). Hãy mở rộng tối thiểu ~1.400–1.800 âm tiết với phân tích tình huống sử dụng thực tế, không lặp lại ý sáo rỗng.`,
    })
  }

  const headingMatches = [...html.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi)]
  const hasKeywordInHeading = headingMatches.some((m) => {
    const plain = m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().normalize('NFC').toLowerCase()
    return allKeywordsLower.some((kw) => kw && plain.includes(kw))
  })
  if (allKeywordsLower.length > 0 && !hasKeywordInHeading) {
    issues.push({
      code: 'MISSING_KEYWORD_IN_SUBHEADING',
      message: `Chưa có thẻ <h2> hoặc <h3> nào chứa nguyên văn từ khóa "${primaryFk}" (hoặc từ khóa phụ). Hãy lồng tự nhiên vào ít nhất 1 thẻ <h2>.`,
    })
  }

  if (!/<table\b/i.test(html)) {
    issues.push({
      code: 'MISSING_TABLE',
      message: 'Thiếu bảng thông số kỹ thuật <table>.',
    })
  }

  const faqHeadingMatch = /<h2\b[^>]*>[^<]*(?:câu hỏi thường gặp|faq)[^<]*<\/h2>/i.exec(html)
  if (!faqHeadingMatch) {
    issues.push({
      code: 'MISSING_FAQ',
      message: 'Thiếu mục <h2>Câu hỏi thường gặp...</h2> kèm 3–4 câu hỏi <h3> thực tế.',
    })
  } else {
    const afterFaq = html.slice(faqHeadingMatch.index + faqHeadingMatch[0].length)
    const faqH3Count = (afterFaq.match(/<h3\b/gi) || []).length
    if (faqH3Count < 2) {
      issues.push({
        code: 'MISSING_FAQ',
        message: 'Mục Câu hỏi thường gặp cần tối thiểu 3 câu hỏi <h3> thực tế.',
      })
    }
  }

  const seoTitleLen = normalized.seoTitle.length
  if (seoTitleLen < 45 || seoTitleLen > 60) {
    issues.push({
      code: 'SEO_TITLE_LENGTH',
      message: `seoTitle hiện dài ${seoTitleLen} ký tự (yêu cầu 45–60 ký tự, không chứa ký tự "&").`,
    })
  }
  if (primaryFkLower && !normalized.seoTitle.normalize('NFC').toLowerCase().includes(primaryFkLower)) {
    issues.push({
      code: 'SEO_TITLE_MISSING_KEYWORD',
      message: `seoTitle phải chứa nguyên văn từ khóa chính "${primaryFk}".`,
    })
  }
  const hasNumericSpec = normalized.specs.some((s) => /\d/.test(s.value))
  const hasStandoutNumberInTitle =
    /(?:^|[\s|,\-–])(?:\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(?:pa|mah|ml|l|w|db|cm|mm|m²|phút|giờ|tháng|%|v))?(?=$|[\s|,\-–])/i.test(
      normalized.seoTitle,
    )
  const hasCommercialPowerWord = COMMERCIAL_POWER_WORD_RE.test(normalized.seoTitle)
  if (hasNumericSpec && !hasStandoutNumberInTitle && !hasCommercialPowerWord) {
    issues.push({
      code: 'TITLE_MISSING_NUMBER',
      message: `seoTitle nên chứa từ khóa thương mại (Chính Hãng, Giá Tốt, Bảo Hành) hoặc 1 thông số số liệu nổi bật có lợi thế cạnh tranh (48–58 ký tự).`,
    })
  }

  const metaDescLen = normalized.metaDescription.length
  if (metaDescLen < 130 || metaDescLen > 155) {
    issues.push({
      code: 'META_DESC_LENGTH',
      message: `metaDescription hiện dài ${metaDescLen} ký tự (yêu cầu 130–155 ký tự, không chứa ký tự "&").`,
    })
  }
  if (primaryFkLower && !normalized.metaDescription.normalize('NFC').toLowerCase().includes(primaryFkLower)) {
    issues.push({
      code: 'META_DESC_MISSING_KEYWORD',
      message: `metaDescription phải chứa nguyên văn từ khóa chính "${primaryFk}".`,
    })
  }

  const ownHost = extractDomainHost(options.ownOrigin)
  const internalUrls = new Set<string>()
  const externalUrls = new Set<string>()
  for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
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

  const minInternal = Math.min(3, options.discovered.internalLinks.length)
  if (minInternal > 0 && internalUrls.size < minInternal) {
    issues.push({
      code: 'INTERNAL_LINKS_LOW',
      message: `Hiện chỉ có ${internalUrls.size} liên kết nội bộ; cần chèn tự nhiên tối thiểu ${minInternal}–5 URL từ danh sách LIÊN KẾT ĐÃ XÁC THỰC.`,
    })
  }

  if (options.discovered.externalLinks.length > 0 && externalUrls.size === 0) {
    issues.push({
      code: 'EXTERNAL_LINK_MISSING',
      message: 'Thiếu 1 liên kết ngoài uy tín (trang chủ hãng) từ danh sách LIÊN KẾT ĐÃ XÁC THỰC.',
    })
  }

  if (HARDCODED_PRICE_RE.test(html)) {
    issues.push({
      code: 'HARDCODED_PRICE',
      message: 'Phát hiện con số giá tiền ghi cứng trong descriptionHtml. Hãy xóa toàn bộ con số giá bán (₫, VNĐ) khỏi HTML vì WooCommerce tự hiển thị giá động.',
    })
  }

  if (META_LEAKAGE_RE.test(html)) {
    issues.push({
      code: 'META_LEAKAGE',
      message: 'Phát hiện câu nói lộ giới hạn dữ liệu nguồn (kiểu "dữ liệu hiện có không nêu..."). Hãy viết lại tự nhiên theo góc độ tư vấn thực tế cho người mua.',
    })
  }

  const disclosureMatches = html.match(/\bcông\s*bố\b/giu) || []
  if (PASSIVE_SELLER_TONE_RE.test(html) || disclosureMatches.length >= 3) {
    issues.push({
      code: 'PASSIVE_SELLER_TONE',
      message: 'Giọng văn còn bị động / rào đón (kiểu "khi mua hãy hỏi về bảo hành" hoặc lặp từ "công bố" quá 2 lần). Hãy viết tự tin ở ngôi cửa hàng chính hãng tư vấn trực tiếp cho khách.',
    })
  }

  const bodyPlainNoToc = html
    .replace(/<div\b[^>]*class="[^"]*wp-block-rank-math-toc-block[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (primaryFk && wordCount >= 900) {
    const fkCount = countKeywordOccurrences(bodyPlainNoToc, primaryFk)
    if (fkCount < 3) {
      issues.push({
        code: 'KEYWORD_COUNT_LOW',
        message: `Từ khóa chính "${primaryFk}" chỉ xuất hiện nguyên văn ${fkCount} lần trong thân bài (nên nhắc tự nhiên 3–5 lần thay vì chỉ gọi tắt model).`,
      })
    }
  }

  const tableMatch = /<table\b[^>]*>[\s\S]*?<\/table>/i.exec(html)
  if (tableMatch) {
    const summaryCorpus = [
      normalized.shortDescriptionHtml || '',
      html.slice(0, 700),
    ]
      .join(' ')
      .replace(/<[^>]+>/g, ' ')
      .normalize('NFC')
    const tablePlain = tableMatch[0].replace(/<[^>]+>/g, ' ').normalize('NFC')
    const missingInTable = TABLE_FEATURE_SYNC_RULES.filter(
      (rule) => rule.mentionRe.test(summaryCorpus) && !rule.tableRe.test(tablePlain),
    ).map((rule) => rule.label)
    if (missingInTable.length > 0) {
      issues.push({
        code: 'TABLE_MISSING_MENTIONED_FEATURE',
        message: `Mở bài/mô tả ngắn có nhắc ${missingInTable.join(', ')} nhưng bảng thông số <table> chưa có dòng tương ứng. Hãy đồng bộ đầy đủ vào bảng <table>.`,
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
