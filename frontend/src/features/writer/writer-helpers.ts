export interface RankMathCheckItem {
  key: string
  label: string
  ok: boolean
  detail: string
}

export const WRITER_SEO_TITLE_MIN = 45
export const WRITER_SEO_TITLE_MAX = 60
export const WRITER_META_DESC_MIN = 130
export const WRITER_META_DESC_MAX = 155
export const DEFAULT_MAX_KEYWORDS = 10

const ASCII_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const YEAR_SEGMENT_RE = /(?:^|-)(?:19|20)\d{2}(?:-|$)/

export function evaluateRankMathPreflight(input: {
  h1: string
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  slug: string
}): RankMathCheckItem[] {
  const h1 = String(input.h1 ?? '').normalize('NFC').trim()
  const seoTitle = String(input.seoTitle ?? '').normalize('NFC').trim()
  const metaDescription = String(input.metaDescription ?? '').normalize('NFC').trim()
  const focusKeyword = String(input.focusKeyword ?? '').normalize('NFC').trim()
  const slug = String(input.slug ?? '').trim()

  const h1HasKeyword =
    focusKeyword.length > 0 && h1.toLowerCase().includes(focusKeyword.toLowerCase())
  const h1Detail = !focusKeyword
    ? 'Chưa nhập Focus Keyword'
    : !h1
      ? 'Chưa có tiêu đề H1'
      : h1HasKeyword
        ? 'H1 chứa nguyên văn Focus Keyword (NFC)'
        : 'H1 chưa chứa nguyên văn Focus Keyword'

  const titleLen = seoTitle.length
  const titleHasAmp = seoTitle.includes('&')
  const titleOk =
    titleLen >= WRITER_SEO_TITLE_MIN && titleLen <= WRITER_SEO_TITLE_MAX && !titleHasAmp
  const titleDetail = titleHasAmp
    ? `${titleLen} ký tự — Không được chứa ký tự "&"`
    : titleLen < WRITER_SEO_TITLE_MIN
      ? `${titleLen}/${WRITER_SEO_TITLE_MIN}–${WRITER_SEO_TITLE_MAX} ký tự (quá ngắn)`
      : titleLen > WRITER_SEO_TITLE_MAX
        ? `${titleLen}/${WRITER_SEO_TITLE_MIN}–${WRITER_SEO_TITLE_MAX} ký tự (quá dài)`
        : `${titleLen} ký tự (đạt chuẩn)`

  const descLen = metaDescription.length
  const descHasAmp = metaDescription.includes('&')
  const descOk =
    descLen >= WRITER_META_DESC_MIN && descLen <= WRITER_META_DESC_MAX && !descHasAmp
  const descDetail = descHasAmp
    ? `${descLen} ký tự — Không được chứa ký tự "&"`
    : descLen < WRITER_META_DESC_MIN
      ? `${descLen}/${WRITER_META_DESC_MIN}–${WRITER_META_DESC_MAX} ký tự (quá ngắn)`
      : descLen > WRITER_META_DESC_MAX
        ? `${descLen}/${WRITER_META_DESC_MIN}–${WRITER_META_DESC_MAX} ký tự (quá dài)`
        : `${descLen} ký tự (đạt chuẩn)`

  const slugAsciiOk = slug.length > 0 && ASCII_SLUG_RE.test(slug)
  const slugHasYear = slugAsciiOk && YEAR_SEGMENT_RE.test(slug)
  const slugOk = slugAsciiOk && !slugHasYear
  const slugDetail = !slug
    ? 'Chưa có đường dẫn (slug)'
    : !slugAsciiOk
      ? 'Slug phải là chữ thường ASCII không dấu, nối bằng dấu "-"'
      : slugHasYear
        ? 'Slug không nên chứa năm (ví dụ -2026) để giữ evergreen'
        : 'Slug ASCII không dấu, chuẩn evergreen'

  return [
    {
      key: 'focus_keyword_in_h1',
      label: 'Focus Keyword trong H1',
      ok: h1HasKeyword,
      detail: h1Detail,
    },
    {
      key: 'seo_title',
      label: 'SEO Title (45–60 ký tự)',
      ok: titleOk,
      detail: titleDetail,
    },
    {
      key: 'meta_description',
      label: 'Meta Description (130–155 ký tự, không "&")',
      ok: descOk,
      detail: descDetail,
    },
    {
      key: 'evergreen_slug',
      label: 'Slug chuẩn evergreen',
      ok: slugOk,
      detail: slugDetail,
    },
  ]
}

const ALLOWED_HTML_TAGS = new Set([
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'blockquote',
  'figure',
  'figcaption',
  'img',
  'br',
  'hr',
  'code',
  'pre',
])

const VOID_HTML_TAGS = new Set(['br', 'hr', 'img'])
const DROP_TO_EOF_TAGS = new Set(['script', 'style'])
const DROP_BLOCK_IF_CLOSED_TAGS = new Set([
  'iframe',
  'object',
  'embed',
  'noscript',
  'svg',
  'math',
  'template',
])

const SAFE_REL_TOKENS = new Set(['noopener', 'noreferrer', 'nofollow', 'ugc', 'sponsored'])
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
}

function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z]+);)/gi,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex) {
        const code = Number.parseInt(hex, 16)
        if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code)
        }
        return match
      }
      if (dec) {
        const code = Number.parseInt(dec, 10)
        if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code)
        }
        return match
      }
      if (named) {
        const replacement = NAMED_ENTITIES[named.toLowerCase()]
        if (replacement !== undefined) return replacement
      }
      return match
    },
  )
}

function escapeAttrValue(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function sanitizeHref(rawValue: string): string | null {
  const decoded = decodeHtmlEntities(rawValue).trim()
  if (!decoded || hasControlChar(decoded)) return null

  if (/^#[a-zA-Z0-9_-]{1,120}$/.test(decoded)) {
    return decoded
  }

  const normalizedForScheme = decoded.replace(/\s+/g, '')
  if (/^\/(?![/\\])/.test(decoded)) {
    return decoded
  }
  if (/^https?:\/\//i.test(normalizedForScheme)) {
    try {
      const parsed = new URL(decoded)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return decoded
      }
    } catch {
      return null
    }
  }
  return null
}

function parseAttributes(rawAttrs: string): Array<{ name: string; value: string }> {
  const attrs: Array<{ name: string; value: string }> = []
  let i = 0
  const len = rawAttrs.length

  while (i < len) {
    while (i < len && /[\s/]/.test(rawAttrs[i])) i++
    if (i >= len) break

    const nameStart = i
    while (i < len && !/[\s=/>"'<]/.test(rawAttrs[i])) i++
    const name = rawAttrs.slice(nameStart, i).toLowerCase()
    if (!name) {
      i++
      continue
    }

    while (i < len && /\s/.test(rawAttrs[i])) i++
    let value = ''
    if (i < len && rawAttrs[i] === '=') {
      i++
      while (i < len && /\s/.test(rawAttrs[i])) i++
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        const quote = rawAttrs[i++]
        const valStart = i
        while (i < len && rawAttrs[i] !== quote) i++
        value = rawAttrs.slice(valStart, i)
        if (i < len && rawAttrs[i] === quote) i++
      } else {
        const valStart = i
        while (i < len && !/[\s>]/.test(rawAttrs[i])) i++
        value = rawAttrs.slice(valStart, i)
      }
    }

    attrs.push({ name, value })
  }

  return attrs
}

function serializeSanitizedAttributes(tag: string, rawAttrs: string): string {
  if (!rawAttrs.trim()) return ''
  const parsed = parseAttributes(rawAttrs)
  if (parsed.length === 0) return ''

  if (tag === 'img') {
    let src: string | null = null
    let alt = ''
    let loading: string | null = null

    for (const attr of parsed) {
      if (attr.name.startsWith('on')) continue
      if (attr.name === 'src') {
        const candidate = sanitizeHref(attr.value)
        if (candidate && /^https?:\/\//i.test(candidate)) {
          src = candidate
        }
      } else if (attr.name === 'alt') {
        alt = decodeHtmlEntities(attr.value).trim()
      } else if (attr.name === 'loading') {
        const norm = attr.value.trim().toLowerCase()
        if (norm === 'lazy' || norm === 'eager') loading = norm
      }
    }

    if (!src) return ''
    const parts: string[] = [`src="${escapeAttrValue(src)}"`, `alt="${escapeAttrValue(alt)}"`]
    if (loading) parts.push(`loading="${loading}"`)
    return ` ${parts.join(' ')}`
  }

  if (tag === 'a') {
    let href: string | null = null
    let title: string | null = null
    let target: string | null = null
    let relTokens: string[] = []

    for (const attr of parsed) {
      if (attr.name.startsWith('on')) continue
      if (attr.name === 'href') {
        href = sanitizeHref(attr.value)
      } else if (attr.name === 'title') {
        const cleanTitle = decodeHtmlEntities(attr.value).trim()
        if (cleanTitle) title = cleanTitle
      } else if (attr.name === 'target') {
        const normalizedTarget = attr.value.trim().toLowerCase()
        if (normalizedTarget === '_blank' || normalizedTarget === '_self') {
          target = normalizedTarget
        }
      } else if (attr.name === 'rel') {
        relTokens = attr.value
          .toLowerCase()
          .split(/\s+/)
          .filter((token) => SAFE_REL_TOKENS.has(token))
      }
    }

    if (target === '_blank') {
      const merged = new Set(relTokens)
      merged.add('noopener')
      merged.add('noreferrer')
      relTokens = Array.from(merged)
    }

    const parts: string[] = []
    if (href !== null) parts.push(`href="${escapeAttrValue(href)}"`)
    if (title !== null) parts.push(`title="${escapeAttrValue(title)}"`)
    if (target !== null) parts.push(`target="${target}"`)
    if (relTokens.length > 0) parts.push(`rel="${relTokens.join(' ')}"`)
    return parts.length > 0 ? ` ${parts.join(' ')}` : ''
  }

  if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
    for (const attr of parsed) {
      if (attr.name === 'id') {
        const cleanId = decodeHtmlEntities(attr.value).trim()
        if (/^[a-zA-Z0-9_-]{1,120}$/.test(cleanId)) {
          return ` id="${escapeAttrValue(cleanId)}"`
        }
      }
    }
    return ''
  }

  if (tag === 'th' || tag === 'td') {
    const parts: string[] = []
    for (const attr of parsed) {
      if (attr.name === 'colspan' || attr.name === 'rowspan') {
        const trimmed = attr.value.trim()
        if (/^\d{1,3}$/.test(trimmed)) {
          const num = Number(trimmed)
          if (num >= 1 && num <= 100) {
            parts.push(`${attr.name}="${num}"`)
          }
        }
      }
    }
    return parts.length > 0 ? ` ${parts.join(' ')}` : ''
  }

  return ''
}

function findTagCloseIndex(html: string, startIndex: number): number {
  let quote: '"' | "'" | null = null
  for (let i = startIndex; i < html.length; i++) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '<') return -1
    if (ch === '>') return i
  }
  return -1
}

function findClosingTagEnd(html: string, tag: string, fromIndex: number): number {
  const re = new RegExp(`</${tag}\\b[^>]*>`, 'gi')
  re.lastIndex = fromIndex
  const match = re.exec(html)
  return match ? match.index + match[0].length : -1
}

export function sanitizePreviewHtml(rawHtml: string): string {
  const source = String(rawHtml ?? '')
  if (!source) return ''

  let out = ''
  let i = 0
  const len = source.length

  while (i < len) {
    const lt = source.indexOf('<', i)
    if (lt === -1) {
      out += source.slice(i)
      break
    }

    if (lt > i) {
      out += source.slice(i, lt)
    }

    // HTML comment: <!-- ... -->
    if (source.startsWith('<!--', lt)) {
      const commentEnd = source.indexOf('-->', lt + 4)
      i = commentEnd === -1 ? len : commentEnd + 3
      continue
    }

    // Doctype / declaration / processing instruction: <! ... > or <? ... >
    const nextChar = source[lt + 1]
    if (nextChar === '!' || nextChar === '?') {
      const end = source.indexOf('>', lt + 2)
      i = end === -1 ? len : end + 1
      continue
    }

    const isClosing = nextChar === '/'
    const nameStart = isClosing ? lt + 2 : lt + 1
    if (nameStart >= len || !/[a-zA-Z]/.test(source[nameStart])) {
      out += '&lt;'
      i = lt + 1
      continue
    }

    let nameEnd = nameStart + 1
    while (nameEnd < len && /[a-zA-Z0-9:-]/.test(source[nameEnd])) {
      nameEnd++
    }
    const tag = source.slice(nameStart, nameEnd).toLowerCase()

    const tagClose = findTagCloseIndex(source, nameEnd)
    if (tagClose === -1) {
      out += '&lt;'
      i = lt + 1
      continue
    }

    const afterTag = tagClose + 1

    if (!isClosing && DROP_TO_EOF_TAGS.has(tag)) {
      const closingEnd = findClosingTagEnd(source, tag, afterTag)
      i = closingEnd === -1 ? len : closingEnd
      continue
    }

    if (!isClosing && DROP_BLOCK_IF_CLOSED_TAGS.has(tag)) {
      const closingEnd = findClosingTagEnd(source, tag, afterTag)
      i = closingEnd === -1 ? afterTag : closingEnd
      continue
    }

    if (!ALLOWED_HTML_TAGS.has(tag)) {
      i = afterTag
      continue
    }

    if (isClosing) {
      if (!VOID_HTML_TAGS.has(tag)) {
        out += `</${tag}>`
      }
      i = afterTag
      continue
    }

    if (VOID_HTML_TAGS.has(tag)) {
      if (tag === 'img') {
        const rawAttrs = source.slice(nameEnd, tagClose).replace(/\/\s*$/, '')
        const safeAttrs = serializeSanitizedAttributes(tag, rawAttrs)
        if (safeAttrs) out += `<img${safeAttrs}>`
      } else {
        out += `<${tag}>`
      }
      i = afterTag
      continue
    }

    const rawAttrs = source.slice(nameEnd, tagClose).replace(/\/\s*$/, '')
    const safeAttrs = serializeSanitizedAttributes(tag, rawAttrs)
    out += `<${tag}${safeAttrs}>`
    i = afterTag
  }

  return out
}

export function parseKeywordLines(raw: string, maxCount = DEFAULT_MAX_KEYWORDS): string[] {
  const limit =
    typeof maxCount === 'number' && Number.isFinite(maxCount)
      ? Math.max(0, Math.floor(maxCount))
      : DEFAULT_MAX_KEYWORDS
  if (limit === 0) return []

  const seen = new Set<string>()
  const result: string[] = []

  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const trimmed = line.normalize('NFC').trim()
    if (!trimmed) continue
    const dedupeKey = trimmed.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    result.push(trimmed)
    if (result.length >= limit) break
  }

  return result
}

export function getCategoryPublishWarning(
  categoryIds: number[],
  categories: Array<{ id: number; name: string }>,
): string | null {
  const validIds = Array.isArray(categoryIds)
    ? categoryIds.filter((id) => Number.isSafeInteger(id) && id > 0)
    : []
  if (validIds.length === 0) {
    return 'Bài viết chưa được gán chuyên mục WordPress. Hãy chọn chuyên mục trước khi đăng để tránh rơi vào danh mục mặc định.'
  }
  if (validIds.length === 1 && validIds[0] === 1) {
    const defaultCat = categories.find((c) => c.id === 1)
    const label = defaultCat?.name ? ` "${defaultCat.name}"` : ''
    return `Bài viết đang chọn chuyên mục mặc định (#1${label}). Hãy kiểm tra lại xem đã đúng chủ đề chưa.`
  }
  return null
}
