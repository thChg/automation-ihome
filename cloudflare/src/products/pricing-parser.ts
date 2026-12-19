export type PriceExtractionSource = 'json-ld' | 'meta' | 'snippet' | 'shopping'

export interface ExtractedProductPrice {
  price: number
  regularPrice?: number
  source: 'json-ld' | 'meta'
}

export function parseVndPrice(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null
  }
  if (typeof raw !== 'string') return null

  const normalized = raw.normalize('NFC').trim().toLowerCase()
  if (!normalized) return null

  // Reject negative values explicitly
  if (/^\s*-|-\s*\d/.test(normalized)) return null

  // Handle Vietnamese million shorthand: "18.9 triệu", "18,9tr"
  const millionMatch = /^(\d+(?:[.,]\d{1,3})?)\s*(?:triệu|trieu|tr)(?:\s*(?:vnđ|vnd|đồng|₫|đ))?$/u.exec(normalized)
  if (millionMatch) {
    const val = Number(millionMatch[1].replace(',', '.'))
    if (Number.isFinite(val) && val > 0) {
      return Math.round(val * 1_000_000)
    }
    return null
  }

  // Strip currency labels
  const stripped = normalized
    .replace(/vnđ|vnd|đồng|₫|đ/gu, ' ')
    .replace(/(?<=\d)\s*d\b/gu, ' ')
    .trim()

  if (!stripped || !/^\d[\d.,\s]*$/.test(stripped)) return null

  const compact = stripped.replace(/\s+/g, '')
  let numericStr = compact

  const hasDot = compact.includes('.')
  const hasComma = compact.includes(',')

  if (hasDot && hasComma) {
    const lastDot = compact.lastIndexOf('.')
    const lastComma = compact.lastIndexOf(',')
    if (lastComma > lastDot && compact.length - lastComma - 1 <= 2) {
      numericStr = compact.replaceAll('.', '').replace(',', '.')
    } else if (lastDot > lastComma && compact.length - lastDot - 1 <= 2) {
      numericStr = compact.replaceAll(',', '')
    } else {
      numericStr = compact.replace(/[.,]/g, '')
    }
  } else if (hasDot) {
    const parts = compact.split('.')
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      numericStr = compact
    } else {
      numericStr = compact.replaceAll('.', '')
    }
  } else if (hasComma) {
    const parts = compact.split(',')
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      numericStr = compact.replace(',', '.')
    } else {
      numericStr = compact.replaceAll(',', '')
    }
  }

  const parsed = Number(numericStr)
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null
}

function parseMetaTags(html: string): Record<string, string> {
  const meta: Record<string, string> = {}
  const tagRegex = /<meta\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(html)) !== null) {
    const tag = match[0]
    const keyMatch = /\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag)
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? '').trim().toLowerCase()
    const content = (contentMatch?.[1] ?? contentMatch?.[2] ?? '').trim()
    if (key && content && !meta[key]) {
      meta[key] = content
    }
  }
  return meta
}

function collectJsonLdNodes(node: unknown, out: Array<Record<string, unknown>>): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdNodes(item, out)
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
    collectJsonLdNodes(rec['@graph'], out)
  }
  if (rec.mainEntity && typeof rec.mainEntity === 'object') {
    collectJsonLdNodes(rec.mainEntity, out)
  }
}

function extractOfferPrices(offers: unknown): { price: number; regularPrice?: number } | null {
  if (!offers || typeof offers !== 'object') return null
  if (Array.isArray(offers)) {
    for (const item of offers) {
      const found = extractOfferPrices(item)
      if (found) return found
    }
    return null
  }
  const rec = offers as Record<string, unknown>
  const rawCurrency =
    typeof rec.priceCurrency === 'string' ? rec.priceCurrency.trim().toUpperCase() : ''
  if (rawCurrency && rawCurrency !== 'VND') {
    return null
  }

  const primaryPrice =
    parseVndPrice(rec.price) ??
    parseVndPrice(rec.lowPrice) ??
    parseVndPrice(rec.highPrice)

  if (primaryPrice !== null && primaryPrice >= 10_000) {
    const highPrice = parseVndPrice(rec.highPrice)
    const regularPrice =
      highPrice !== null && highPrice > primaryPrice ? highPrice : undefined
    return {
      price: primaryPrice,
      ...(regularPrice !== undefined ? { regularPrice } : {}),
    }
  }

  if (rec.offers) {
    return extractOfferPrices(rec.offers)
  }
  return null
}

export function extractPriceFromProductHtml(html: string): ExtractedProductPrice | null {
  if (!html || typeof html !== 'string') return null

  // 1. JSON-LD Product offers (highest confidence)
  const scriptRegex =
    /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi
  let match: RegExpExecArray | null
  while ((match = scriptRegex.exec(html)) !== null) {
    const rawJson = match[1]?.trim()
    if (!rawJson) continue
    try {
      const parsed = JSON.parse(rawJson) as unknown
      const products: Array<Record<string, unknown>> = []
      collectJsonLdNodes(parsed, products)
      for (const product of products) {
        const offer = extractOfferPrices(product.offers)
        if (offer) {
          return {
            price: offer.price,
            ...(offer.regularPrice !== undefined ? { regularPrice: offer.regularPrice } : {}),
            source: 'json-ld',
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  // 2. OpenGraph / Product meta tags
  const meta = parseMetaTags(html)
  const metaCurrency = (
    meta['product:price:currency'] ||
    meta['og:price:currency'] ||
    meta['pricecurrency'] ||
    ''
  ).toUpperCase()
  if (!metaCurrency || metaCurrency === 'VND') {
    for (const key of ['product:price:amount', 'og:price:amount', 'twitter:data1']) {
      const rawVal = meta[key]
      if (!rawVal) continue
      const parsed = parseVndPrice(rawVal)
      if (parsed !== null && parsed >= 50_000) {
        return {
          price: parsed,
          source: 'meta',
        }
      }
    }
  }

  return null
}

export function extractVndPriceFromSnippet(text: string): { price: number; rawPrice: string } | null {
  if (!text) return null
  const normalized = text.normalize('NFC')

  // Priority 1: Explicit VND currency formatted amounts (e.g. "18.900.000 ₫", "18.900.000đ", "18,900,000 VNĐ")
  const explicitVndRe =
    /(?<!\d)(\d{1,3}(?:[.,]\d{3})+|\d{5,9})\s*(?:₫|vnđ|vnd|đồng|đ)(?![\p{L}\p{N}])/giu
  const candidates: Array<{ price: number; rawPrice: string }> = []
  let m: RegExpExecArray | null
  while ((m = explicitVndRe.exec(normalized)) !== null) {
    const parsed = parseVndPrice(m[0])
    if (parsed !== null && parsed >= 100_000 && parsed <= 500_000_000) {
      candidates.push({ price: parsed, rawPrice: m[0].trim() })
    }
  }

  // Priority 2: Vietnamese million shorthand (e.g. "18.9 triệu", "10,5tr")
  if (candidates.length === 0) {
    const millionRe = /(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:triệu|trieu|tr)(?![\p{L}\p{N}])/giu
    while ((m = millionRe.exec(normalized)) !== null) {
      const parsed = parseVndPrice(m[0])
      if (parsed !== null && parsed >= 500_000 && parsed <= 500_000_000) {
        candidates.push({ price: parsed, rawPrice: m[0].trim() })
      }
    }
  }

  return candidates[0] ?? null
}
