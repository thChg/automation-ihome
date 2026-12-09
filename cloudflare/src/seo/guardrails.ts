import type { SeoBrandProfile } from './sites'
import type { SeoActionScope, SeoAiProposal, SeoPostType } from './types'

const UNSUPPORTED_PREFIXES = [
  '/category/',
  '/tag/',
  '/danh-muc/',
  '/danh-muc-san-pham/',
  '/tu-khoa-san-pham/',
  '/search',
  '/cart',
  '/gio-hang',
  '/checkout',
  '/thanh-toan',
  '/my-account',
  '/tai-khoan',
  '/wp-admin',
  '/wp-content',
  '/author/',
  '/page/',
]

const FLATSOME_SHORTCODE_RE = /\[(section\b|ux_[a-z0-9_]*\b|row\b|col\b)/i
const SINGLE_H2_RE = /<h2\b[^>]*>(?:(?!<\/?h2\b)[\s\S])*?<\/h2>/gi
const FAQ_PHRASE_RE = /câu\s+hỏi\s+thường\s+gặp/i
const FAQ_MARKER_START = '<!-- auto-seo-faq:start -->'
const FAQ_MARKER_END = '<!-- auto-seo-faq:end -->'
const FAQ_MARKER_BLOCK_RE = /<!--\s*(auto-seo-faq|ihome-seo-faq):start\s*-->[\s\S]*?<!--\s*\1:end\s*-->/i
const ALLOWED_FAQ_TAGS = new Set(['h2', 'h3', 'p', 'ul', 'li', 'strong', 'b', 'br'])
const PHONE_RE = /\b0\d{2,3}[.\-\s]?\d{3}[.\-\s]?\d{3,4}\b/g
const FAKE_DISCOUNT_RE = /(?:giảm|sale|ưu\s*đãi)\s*(?:sốc\s*)?(?:đến\s*)?\d{1,2}\s*%/i
const HTML_TAG_OR_ENTITY_RE = /<[^>]+>|&[a-z#0-9]+;/i

export function normalizeSeoUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim())
  const host = parsed.host.toLowerCase()
  const protocol = parsed.protocol.toLowerCase()
  let pathname = parsed.pathname || '/'
  if (!pathname.endsWith('/')) {
    pathname += '/'
  }
  return `${protocol}//${host}${pathname}`
}

export function isUnsupportedSeoUrl(rawUrl: string, extraExcludedPrefixes?: string[]): boolean {
  try {
    const parsed = new URL(normalizeSeoUrl(rawUrl))
    const pathLower = parsed.pathname.toLowerCase()
    if (pathLower === '/') return true
    const normalizedExtra = (extraExcludedPrefixes || [])
      .map((prefix) => String(prefix ?? '').trim().toLowerCase())
      .filter(Boolean)
      .map((prefix) => (prefix.startsWith('/') ? prefix : `/${prefix}`))
      .filter((prefix) => prefix !== '/')
    const prefixes = [...UNSUPPORTED_PREFIXES, ...normalizedExtra]
    return prefixes.some((prefix) => pathLower === `${prefix}/` || pathLower.startsWith(prefix))
  } catch {
    return true
  }
}

export function hasFlatsomeShortcodes(html: string): boolean {
  return FLATSOME_SHORTCODE_RE.test(html || '')
}

export function hasExistingFaqSection(html: string): boolean {
  const source = html || ''
  SINGLE_H2_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SINGLE_H2_RE.exec(source)) !== null) {
    if (FAQ_PHRASE_RE.test(match[0].normalize('NFC'))) {
      return true
    }
  }
  return false
}

function validateFaqHtml(faqHtml: string): string[] {
  const issues: string[] = []
  const trimmed = faqHtml.trim()
  if (!trimmed) return issues

  if (/<(script|style|iframe|h1)\b/i.test(trimmed) || /\son[a-z]+\s*=/i.test(trimmed)) {
    issues.push('FAQ HTML chứa thẻ hoặc thuộc tính bị cấm (<script>, <style>, <iframe>, <h1>, event handler)')
  }
  if (/\[[a-z_][a-z0-9_-]*(?:\s[^\]]*)?\]/i.test(trimmed)) {
    issues.push('FAQ HTML không được chứa WordPress shortcode')
  }

  const tagMatches = trimmed.matchAll(/<\/?([a-z0-9]+)\b[^>]*>/gi)
  for (const match of tagMatches) {
    const tag = match[1].toLowerCase()
    if (!ALLOWED_FAQ_TAGS.has(tag)) {
      issues.push(`FAQ HTML chứa thẻ không được phép: <${tag}>`)
      break
    }
  }
  return issues
}

function normalizePhoneDigits(value: string): string {
  return value.replace(/\D/g, '')
}

function findDisallowedHotlines(text: string, allowedHotlines?: string[]): string[] {
  const allowedDigits = new Set(
    (allowedHotlines || []).map((item) => normalizePhoneDigits(item)).filter(Boolean),
  )
  if (allowedDigits.size === 0) return []
  const found: string[] = []
  const matches = text.match(PHONE_RE) || []
  for (const raw of matches) {
    const digits = normalizePhoneDigits(raw)
    if (!allowedDigits.has(digits)) {
      found.push(raw)
    }
  }
  return found
}

export interface ValidateProposalInput {
  postType: SeoPostType
  hasFlatsome: boolean
  hasExistingFaq: boolean
  focusKeyword: string | null
  proposal: SeoAiProposal
  minConfidenceScore: number
  allowReplaceFaq?: boolean
  brandProfile?: Pick<SeoBrandProfile, 'allowedHotlines'> & Partial<Pick<SeoBrandProfile, 'enabledPostTypes'>>
}

export interface ValidateProposalResult {
  passed: boolean
  effectiveScope: SeoActionScope
  issues: string[]
}

export function validateSeoProposal(input: ValidateProposalInput): ValidateProposalResult {
  const issues: string[] = []
  const title = (input.proposal.new_rank_math_title || '').normalize('NFC').trim()
  const desc = (input.proposal.new_rank_math_description || '').normalize('NFC').trim()

  if (title.length < 35 || title.length > 60) {
    issues.push(`SEO Title phải từ 35–60 ký tự (hiện tại: ${title.length})`)
  }
  if (title.includes('&') || HTML_TAG_OR_ENTITY_RE.test(title)) {
    issues.push('SEO Title không được chứa ký tự & hoặc HTML tags/entities')
  }

  if (desc.length < 120 || desc.length > 155) {
    issues.push(`Meta Description phải từ 120–155 ký tự (hiện tại: ${desc.length})`)
  }
  if (desc.includes('&')) {
    issues.push('Meta Description không được chứa ký tự & (WordPress sẽ encode thành &amp; làm vượt giới hạn ký tự)')
  }
  if (/<[^>]+>/.test(desc)) {
    issues.push('Meta Description không được chứa thẻ HTML')
  }

  const primaryFk = (input.focusKeyword || '')
    .split(',')[0]
    ?.normalize('NFC')
    .trim()
    .toLowerCase()
  if (primaryFk && !title.toLowerCase().includes(primaryFk)) {
    issues.push(`SEO Title phải chứa nguyên văn từ khóa trọng tâm "${primaryFk}"`)
  }

  const combinedText = `${title}\n${desc}\n${input.proposal.suggested_faq_html || ''}`
  const allowedHotlines = input.brandProfile?.allowedHotlines
  const badHotlines = findDisallowedHotlines(combinedText, allowedHotlines)
  if (badHotlines.length > 0) {
    const allowedDisplay = (allowedHotlines || []).map((item) => item.trim()).filter(Boolean).join(', ')
    issues.push(`Phát hiện số hotline không hợp lệ (${badHotlines.join(', ')}); chỉ cho phép ${allowedDisplay}`)
  }
  if (FAKE_DISCOUNT_RE.test(`${title}\n${desc}`)) {
    issues.push('Không được tự bịa khuyến mãi phần trăm cụ thể trong Title/Meta Description')
  }

  if (
    typeof input.proposal.confidence_score !== 'number'
    || !Number.isFinite(input.proposal.confidence_score)
    || input.proposal.confidence_score < input.minConfidenceScore
  ) {
    issues.push(`Điểm tự tin AI (${input.proposal.confidence_score}) thấp hơn ngưỡng yêu cầu (${input.minConfidenceScore})`)
  }

  let effectiveScope: SeoActionScope = input.proposal.action_scope === 'META_AND_FAQ' ? 'META_AND_FAQ' : 'META_ONLY'
  if (input.postType === 'product' || input.hasFlatsome) {
    effectiveScope = 'META_ONLY'
  } else if (effectiveScope === 'META_AND_FAQ') {
    const faqHtml = (input.proposal.suggested_faq_html || '').trim()
    if (!faqHtml) {
      effectiveScope = 'META_ONLY'
    } else if (input.hasExistingFaq && !input.allowReplaceFaq) {
      effectiveScope = 'META_ONLY'
    } else {
      issues.push(...validateFaqHtml(faqHtml))
    }
  }

  return {
    passed: issues.length === 0,
    effectiveScope,
    issues,
  }
}

export function mergeFaqIntoContent(html: string, faqHtml: string, mode: 'append' | 'replace'): string {
  const wrapped = `${FAQ_MARKER_START}\n${faqHtml.trim()}\n${FAQ_MARKER_END}`
  const current = html || ''

  if (mode === 'replace') {
    if (FAQ_MARKER_BLOCK_RE.test(current)) {
      return current.replace(FAQ_MARKER_BLOCK_RE, () => wrapped)
    }
    SINGLE_H2_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = SINGLE_H2_RE.exec(current)) !== null) {
      if (FAQ_PHRASE_RE.test(match[0].normalize('NFC'))) {
        const startIndex = match.index
        const afterHeadingIndex = startIndex + match[0].length
        const rest = current.slice(afterHeadingIndex)
        const nextH2Match = /<h2\b/i.exec(rest)
        const endIndex = nextH2Match ? afterHeadingIndex + nextH2Match.index : current.length
        const before = current.slice(0, startIndex).replace(/\s+$/, '')
        const after = current.slice(endIndex).replace(/^\s+/, '')
        return [before, wrapped, after].filter(Boolean).join('\n')
      }
    }
  }

  const trimmed = current.trimEnd()
  return trimmed ? `${trimmed}\n${wrapped}` : wrapped
}
