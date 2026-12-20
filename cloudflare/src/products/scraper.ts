import { HTTPException } from 'hono/http-exception'
import { parseVndPrice } from './pricing'
import { fetchSafeExternalResponse } from './wc-client'

const MAX_HTML_BYTES = 2 * 1024 * 1024
const SCRAPE_TIMEOUT_MS = 15_000
const MAX_SPECS = 50
const MAX_IMAGES = 30
const MAX_SOURCE_CONTENT_CHARS = 15_000

export interface ScrapedProductImage {
  url: string
  alt: string
}

export interface ScrapedProductSpec {
  name: string
  value: string
}

export interface ScrapedProductSource {
  sourceUrl: string
  title: string
  sourceContent: string
  specs: ScrapedProductSpec[]
  images: ScrapedProductImage[]
  detectedPrice: number | null
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  times: '×',
  deg: '°',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16)
      try {
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : ''
      } catch {
        return ''
      }
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10)
      try {
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : ''
      } catch {
        return ''
      }
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => {
      const mapped = NAMED_ENTITIES[name.toLowerCase()]
      return mapped !== undefined ? mapped : match
    })
}

function stripTagsAndClean(htmlFragment: string): string {
  return decodeHtmlEntities(htmlFragment.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function parseAttributes(tagStr: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  let match: RegExpExecArray | null
  while ((match = attrRegex.exec(tagStr)) !== null) {
    const key = match[1].toLowerCase()
    const val = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[key] = decodeHtmlEntities(val).trim()
  }
  return attrs
}

function extractMetaContent(html: string, key: string): string {
  const metaRegex = /<meta\b[^>]*>/gi
  let match: RegExpExecArray | null
  const target = key.toLowerCase()
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = parseAttributes(match[0])
    const prop = (attrs.property || attrs.name || '').toLowerCase()
    if (prop === target && attrs.content) {
      return attrs.content.trim()
    }
  }
  return ''
}

function collectJsonLdProducts(node: unknown, out: Array<Record<string, unknown>>): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdProducts(item, out)
    return
  }
  const rec = node as Record<string, unknown>
  const typeVal = rec['@type']
  const isProduct =
    typeVal === 'Product' ||
    (Array.isArray(typeVal) && typeVal.some((t) => String(t).toLowerCase() === 'product'))
  if (isProduct) {
    out.push(rec)
  }
  if (Array.isArray(rec['@graph'])) {
    collectJsonLdProducts(rec['@graph'], out)
  }
  if (rec.mainEntity && typeof rec.mainEntity === 'object') {
    collectJsonLdProducts(rec.mainEntity, out)
  }
}

function extractJsonLdProducts(html: string): Array<Record<string, unknown>> {
  const products: Array<Record<string, unknown>> = []
  const scriptRegex = /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi
  let match: RegExpExecArray | null
  while ((match = scriptRegex.exec(html)) !== null) {
    const rawJson = match[1]?.trim()
    if (!rawJson) continue
    try {
      const parsed = JSON.parse(rawJson) as unknown
      collectJsonLdProducts(parsed, products)
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return products
}

function extractPriceFromOffers(offers: unknown): number | null {
  if (!offers || typeof offers !== 'object') return null
  if (Array.isArray(offers)) {
    for (const item of offers) {
      const price = extractPriceFromOffers(item)
      if (price !== null) return price
    }
    return null
  }
  const rec = offers as Record<string, unknown>
  const rawCurrency =
    typeof rec.priceCurrency === 'string' ? rec.priceCurrency.trim().toUpperCase() : ''
  if (rawCurrency && rawCurrency !== 'VND') {
    return null
  }
  for (const field of ['price', 'lowPrice', 'highPrice']) {
    if (rec[field] !== undefined && rec[field] !== null) {
      const parsed = parseVndPrice(rec[field])
      if (parsed !== null) return parsed
    }
  }
  if (rec.offers) {
    return extractPriceFromOffers(rec.offers)
  }
  return null
}

function isJunkImageUrl(resolvedUrl: URL): boolean {
  const hrefLower = resolvedUrl.href.toLowerCase()
  const pathLower = resolvedUrl.pathname.toLowerCase()

  if (pathLower.endsWith('.svg') || pathLower.endsWith('.ico')) return true

  const junkPatterns = [
    /(?:^|[/._-])logo(?:[/._-]|$)/,
    /(?:^|[/._-])icon(?:s)?(?:[/._-]|$)/,
    /(?:^|[/._-])favicon(?:[/._-]|$)/,
    /(?:^|[/._-])avatar(?:[/._-]|$)/,
    /(?:^|[/._-])placeholder(?:[/._-]|$)/,
    /(?:^|[/._-])spinner(?:[/._-]|$)/,
    /(?:^|[/._-])loading(?:[/._-]|$)/,
    /(?:^|[/._-])badge(?:[/._-]|$)/,
    /(?:^|[/._-])sprite(?:[/._-]|$)/,
    /(?:^|[/._-])pixel(?:[/._-]|$)/,
    /(?:^|[/._-])spacer(?:[/._-]|$)/,
    /blank\.gif/,
    /1x1/,
    /doubleclick\.net/,
    /facebook\.com\/tr/,
    /google-analytics\.com/,
    /googletagmanager\.com/,
  ]

  return junkPatterns.some((re) => re.test(hrefLower))
}

function pickHighestResFromSrcset(srcset: string): string | null {
  const entries = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  let bestUrl: string | null = null
  let bestScore = -1

  for (const entry of entries) {
    const tokens = entry.split(/\s+/).filter(Boolean)
    if (tokens.length === 0) continue
    const url = tokens[0]
    if (!url || url.startsWith('data:')) continue
    const descriptor = tokens[1] ?? ''
    let score = 1
    const widthMatch = /^(\d+)w$/i.exec(descriptor)
    const densityMatch = /^(\d+(?:\.\d+)?)x$/i.exec(descriptor)
    if (widthMatch) {
      score = Number(widthMatch[1])
    } else if (densityMatch) {
      score = Number(densityMatch[1]) * 1000
    }
    if (score > bestScore) {
      bestScore = score
      bestUrl = url
    }
  }
  return bestUrl
}

const SPEC_HEADER_NAMES = new Set([
  'thông số',
  'thông số kỹ thuật',
  'tên thông số',
  'chi tiết',
  'giá trị',
  'mô tả',
  'specification',
  'specifications',
  'parameter',
  'feature',
  'property',
])

function normalizeSpecKey(name: string): string {
  return name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[:：]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isValidHtmlContentType(rawContentType: string | null): boolean {
  if (!rawContentType) return true
  const mime = rawContentType.split(';')[0]?.trim().toLowerCase() || ''
  if (!mime) return true
  return (
    mime === 'text/html' ||
    mime === 'application/xhtml+xml' ||
    mime === 'text/plain' ||
    mime === 'application/xml' ||
    mime === 'text/xml'
  )
}

function extractCleanSourceContent(html: string): string {
  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '\n')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, '\n')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, '\n')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '\n')

  // Preserve readable paragraph / heading / list / table row breaks
  cleaned = cleaned.replace(
    /<\/?(?:p|div|section|article|main|aside|h[1-6]|li|ul|ol|tr|table|blockquote|br|hr|dt|dd)\b[^>]*>/gi,
    '\n',
  )
  cleaned = cleaned.replace(/<[^>]+>/g, ' ')
  cleaned = decodeHtmlEntities(cleaned)

  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())

  const outputLines: string[] = []
  let previousWasEmpty = true
  for (const line of lines) {
    if (!line) {
      if (!previousWasEmpty) {
        outputLines.push('')
        previousWasEmpty = true
      }
      continue
    }
    outputLines.push(line)
    previousWasEmpty = false
  }

  return outputLines.join('\n').trim().slice(0, MAX_SOURCE_CONTENT_CHARS)
}

export async function scrapeProductSourceUrl(rawUrl: string): Promise<ScrapedProductSource> {
  const fetched = await fetchSafeExternalResponse(rawUrl, {
    maxBytes: MAX_HTML_BYTES,
    timeoutMs: SCRAPE_TIMEOUT_MS,
    label: 'trang nguồn sản phẩm',
    headers: {
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'vi-VN,vi;q=0.9,en;q=0.8',
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    validateResponse: (response) => {
      if (!isValidHtmlContentType(response.headers.get('content-type'))) {
        throw new HTTPException(400, {
          message: 'URL nguồn không trả về trang web HTML hợp lệ',
        })
      }
    },
  })

  const html = new TextDecoder('utf-8').decode(fetched.bytes)
  const baseUrl = fetched.finalUrl

  const jsonLdProducts = extractJsonLdProducts(html)
  const primaryProduct = jsonLdProducts[0] ?? null

  // 1. Title: JSON-LD Product name -> <h1> -> og:title -> <title>
  const jsonLdName =
    primaryProduct && typeof primaryProduct.name === 'string'
      ? decodeHtmlEntities(primaryProduct.name).replace(/\s+/g, ' ').trim()
      : ''
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  const h1Title = h1Match ? stripTagsAndClean(h1Match[1]) : ''
  const ogTitle = extractMetaContent(html, 'og:title')
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const docTitle = titleMatch ? stripTagsAndClean(titleMatch[1]) : ''

  const title = jsonLdName || h1Title || ogTitle || docTitle || ''

  // 2. Detected Price from JSON-LD offers
  let detectedPrice: number | null = null
  for (const product of jsonLdProducts) {
    const price = extractPriceFromOffers(product.offers)
    if (price !== null) {
      detectedPrice = price
      break
    }
  }

  // 3. Specs from JSON-LD additionalProperty, <table>, and <dl>
  const specs: ScrapedProductSpec[] = []
  const seenSpecKeys = new Set<string>()

  const addSpec = (rawName: string, rawValue: string) => {
    if (specs.length >= MAX_SPECS) return
    const cleanName = rawName.replace(/[:：]+$/, '').replace(/\s+/g, ' ').trim()
    const cleanValue = rawValue.replace(/\s+/g, ' ').trim()
    if (!cleanName || !cleanValue) return
    if (cleanName.length > 80 || cleanValue.length > 400) return
    const key = normalizeSpecKey(cleanName)
    if (!key || SPEC_HEADER_NAMES.has(key) || seenSpecKeys.has(key)) return
    seenSpecKeys.add(key)
    specs.push({ name: cleanName, value: cleanValue })
  }

  for (const product of jsonLdProducts) {
    const additional = product.additionalProperty
    const list = Array.isArray(additional) ? additional : additional ? [additional] : []
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue
      const rec = entry as Record<string, unknown>
      if (typeof rec.name === 'string' && rec.value !== undefined && rec.value !== null) {
        addSpec(decodeHtmlEntities(rec.name), decodeHtmlEntities(String(rec.value)))
      }
    }
  }

  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  let trMatch: RegExpExecArray | null
  while ((trMatch = trRegex.exec(html)) !== null && specs.length < MAX_SPECS) {
    const rowHtml = trMatch[1]
    const cells: string[] = []
    const cellRegex = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi
    let cellMatch: RegExpExecArray | null
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      cells.push(stripTagsAndClean(cellMatch[1]))
    }
    if (cells.length === 2) {
      addSpec(cells[0], cells[1])
    }
  }

  const dlRegex = /<dl\b[^>]*>([\s\S]*?)<\/dl>/gi
  let dlMatch: RegExpExecArray | null
  while ((dlMatch = dlRegex.exec(html)) !== null && specs.length < MAX_SPECS) {
    const dlHtml = dlMatch[1]
    const termRegex = /<(dt|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi
    let termMatch: RegExpExecArray | null
    let currentTerm = ''
    while ((termMatch = termRegex.exec(dlHtml)) !== null && specs.length < MAX_SPECS) {
      const tag = termMatch[1].toLowerCase()
      const text = stripTagsAndClean(termMatch[2])
      if (tag === 'dt') {
        currentTerm = text
      } else if (tag === 'dd' && currentTerm) {
        addSpec(currentTerm, text)
        currentTerm = ''
      }
    }
  }

  // 4. Images from JSON-LD, og:image, and <img> tags
  const images: ScrapedProductImage[] = []
  const imageIndexByUrl = new Map<string, number>()

  const addImage = (rawCandidate: string | null | undefined, rawAlt = '') => {
    if (!rawCandidate) return
    const trimmed = rawCandidate.trim()
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return

    let resolved: URL
    try {
      resolved = new URL(trimmed, baseUrl)
    } catch {
      return
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return
    if (isJunkImageUrl(resolved)) return

    const finalHref = resolved.href
    const cleanAlt = rawAlt.replace(/\s+/g, ' ').trim()
    const existingIdx = imageIndexByUrl.get(finalHref)
    if (existingIdx !== undefined) {
      if (!images[existingIdx].alt && cleanAlt) {
        images[existingIdx].alt = cleanAlt
      }
      return
    }
    if (images.length >= MAX_IMAGES) return
    imageIndexByUrl.set(finalHref, images.length)
    images.push({ url: finalHref, alt: cleanAlt })
  }

  const collectJsonLdImages = (imgField: unknown) => {
    if (!imgField) return
    if (typeof imgField === 'string') {
      addImage(imgField, title)
      return
    }
    if (Array.isArray(imgField)) {
      for (const item of imgField) collectJsonLdImages(item)
      return
    }
    if (typeof imgField === 'object') {
      const rec = imgField as Record<string, unknown>
      if (typeof rec.url === 'string') {
        const alt =
          typeof rec.caption === 'string'
            ? rec.caption
            : typeof rec.name === 'string'
              ? rec.name
              : title
        addImage(rec.url, decodeHtmlEntities(alt))
      }
    }
  }

  for (const product of jsonLdProducts) {
    collectJsonLdImages(product.image)
  }

  addImage(extractMetaContent(html, 'og:image'), title)
  addImage(extractMetaContent(html, 'og:image:secure_url'), title)

  const imgRegex = /<img\b[^>]*>/gi
  let imgMatch: RegExpExecArray | null
  while ((imgMatch = imgRegex.exec(html)) !== null && images.length < MAX_IMAGES) {
    const attrs = parseAttributes(imgMatch[0])
    const widthNum = Number(attrs.width)
    const heightNum = Number(attrs.height)
    if (
      (Number.isFinite(widthNum) && widthNum > 0 && widthNum <= 40) ||
      (Number.isFinite(heightNum) && heightNum > 0 && heightNum <= 40)
    ) {
      continue
    }

    const alt = attrs.alt || ''
    const bestSrcset =
      (attrs['data-srcset'] ? pickHighestResFromSrcset(attrs['data-srcset']) : null) ||
      (attrs.srcset ? pickHighestResFromSrcset(attrs.srcset) : null)

    const primaryUrl =
      bestSrcset ||
      attrs['data-src'] ||
      attrs['data-lazy-src'] ||
      attrs['data-original'] ||
      attrs.src

    addImage(primaryUrl, alt)
  }

  // 5. Clean source content
  const sourceContent = extractCleanSourceContent(html)

  return {
    sourceUrl: baseUrl.toString(),
    title,
    sourceContent,
    specs,
    images,
    detectedPrice,
  }
}
