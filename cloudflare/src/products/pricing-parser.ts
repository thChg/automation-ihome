export type PriceExtractionSource =
  | 'json-ld'
  | 'meta'
  | 'microdata'
  | 'embedded-json'
  | 'dom'
  | 'ai-html'
  | 'browser-ai'
  | 'shopping'
  | 'snippet'

export interface ExtractedProductPrice {
  price: number
  regularPrice?: number
  source: 'json-ld' | 'meta' | 'microdata' | 'embedded-json' | 'dom'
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

function extractMicrodataPrice(html: string): ExtractedProductPrice | null {
  const currencyMatch =
    /<meta\b[^>]*itemprop\s*=\s*(?:"priceCurrency"|'priceCurrency'|priceCurrency)[^>]*content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(
      html,
    ) ??
    /<meta\b[^>]*content\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*itemprop\s*=\s*(?:"priceCurrency"|'priceCurrency'|priceCurrency)/i.exec(
      html,
    )
  const currency = (currencyMatch?.[1] ?? currencyMatch?.[2] ?? '').trim().toUpperCase()
  if (currency && currency !== 'VND') return null

  const tagRegex = /<(?:span|meta|div|p|strong|ins|data)\b[^>]*itemprop\s*=\s*(?:"(?:price|lowPrice)"|'(?:price|lowPrice)'|(?:price|lowPrice))[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(html)) !== null) {
    const tag = match[0]
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const rawAttr = (contentMatch?.[1] ?? contentMatch?.[2] ?? '').trim()
    if (rawAttr) {
      const parsed = parseVndPrice(rawAttr)
      if (parsed !== null && parsed >= 100_000 && parsed <= 500_000_000) {
        return { price: parsed, source: 'microdata' }
      }
    }
    if (!/^<meta\b/i.test(tag)) {
      const after = html.slice(match.index + tag.length, match.index + tag.length + 120)
      const endIdx = after.indexOf('<')
      const inner = (endIdx >= 0 ? after.slice(0, endIdx) : after).trim()
      const parsedInner = parseVndPrice(inner)
      if (parsedInner !== null && parsedInner >= 100_000 && parsedInner <= 500_000_000) {
        return { price: parsedInner, source: 'microdata' }
      }
    }
  }
  return null
}

function findProductPriceInObject(
  node: unknown,
  depth = 0,
): { price: number; regularPrice?: number } | null {
  if (!node || typeof node !== 'object' || depth > 6) return null
  if (Array.isArray(node)) {
    for (const item of node.slice(0, 10)) {
      const found = findProductPriceInObject(item, depth + 1)
      if (found) return found
    }
    return null
  }
  const rec = node as Record<string, unknown>
  const saleKeys = ['salePrice', 'sale_price', 'finalPrice', 'final_price', 'specialPrice', 'special_price', 'display_price', 'price']
  const regKeys = ['compareAtPrice', 'compare_at_price', 'regularPrice', 'regular_price', 'originalPrice', 'original_price', 'oldPrice', 'old_price', 'listPrice', 'display_regular_price']

  let foundPrice: number | null = null
  for (const key of saleKeys) {
    if (key in rec) {
      const p = parseVndPrice(rec[key])
      if (p !== null && p >= 100_000 && p <= 500_000_000) {
        foundPrice = p
        break
      }
    }
  }
  if (foundPrice !== null) {
    let regPrice: number | undefined
    for (const key of regKeys) {
      if (key in rec) {
        const rp = parseVndPrice(rec[key])
        if (rp !== null && rp > foundPrice && rp <= 500_000_000) {
          regPrice = rp
          break
        }
      }
    }
    return { price: foundPrice, ...(regPrice !== undefined ? { regularPrice: regPrice } : {}) }
  }

  for (const key of ['product', 'data', 'props', 'pageProps', 'item', 'offer']) {
    if (key in rec && rec[key] && typeof rec[key] === 'object') {
      const found = findProductPriceInObject(rec[key], depth + 1)
      if (found) return found
    }
  }
  return null
}

function extractEmbeddedJsonPrice(html: string): ExtractedProductPrice | null {
  // __NEXT_DATA__
  const nextMatch = /<script\b[^>]*id\s*=\s*(?:"__NEXT_DATA__"|'__NEXT_DATA__')[^>]*>([\s\S]*?)<\/script>/i.exec(html)
  if (nextMatch?.[1]) {
    try {
      const parsed = JSON.parse(nextMatch[1].trim()) as unknown
      const found = findProductPriceInObject(parsed)
      if (found) {
        return { ...found, source: 'embedded-json' }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  // __NUXT__ JSON or object with price fields
  const nuxtMatch = /window\.__NUXT__\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/i.exec(html)
  if (nuxtMatch?.[1]) {
    try {
      const parsed = JSON.parse(nuxtMatch[1].trim()) as unknown
      const found = findProductPriceInObject(parsed)
      if (found) {
        return { ...found, source: 'embedded-json' }
      }
    } catch {
      // ignore non-strict JS object literals
    }
  }

  // WooCommerce data-product_variations
  const varMatch = /data-product_variations\s*=\s*"([^"]+)"/i.exec(html)
  if (varMatch?.[1]) {
    try {
      const unescaped = varMatch[1]
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&#039;/g, "'")
      const parsed = JSON.parse(unescaped) as unknown
      const found = findProductPriceInObject(parsed)
      if (found) {
        return { ...found, source: 'embedded-json' }
      }
    } catch {
      // ignore invalid variation JSON
    }
  }

  return null
}

function decodePriceText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#8363;|&#x20ab;|&dong;/gi, '₫')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractFirstVndFromBlock(fragment: string): number | null {
  const cleaned = decodePriceText(fragment)
  const hit = extractVndPriceFromSnippet(cleaned)
  return hit?.price ?? null
}

function extractDomPrice(html: string): ExtractedProductPrice | null {
  // 1. WooCommerce / common <p|div|span class="...price..."> block with <del> and <ins>
  const priceBlockRegex =
    /<(p|div|span)\b[^>]*class\s*=\s*(?:"[^"]*\b(?:price|product-price|box-price|special-price|price-box)\b[^"]*"|'[^']*\b(?:price|product-price|box-price|special-price|price-box)\b[^']*')[^>]*>([\s\S]{0,1200}?)<\/\1>/gi
  let match: RegExpExecArray | null
  while ((match = priceBlockRegex.exec(html)) !== null) {
    const inner = match[2]
    const insMatch = /<ins\b[^>]*>([\s\S]*?)<\/ins>/i.exec(inner)
    const delMatch = /<del\b[^>]*>([\s\S]*?)<\/del>/i.exec(inner)
    if (insMatch) {
      const salePrice = extractFirstVndFromBlock(insMatch[1])
      const regPrice = delMatch ? extractFirstVndFromBlock(delMatch[1]) : null
      if (salePrice !== null && salePrice >= 100_000) {
        return {
          price: salePrice,
          ...(regPrice !== null && regPrice > salePrice ? { regularPrice: regPrice } : {}),
          source: 'dom',
        }
      }
    }
    const singlePrice = extractFirstVndFromBlock(inner)
    if (singlePrice !== null && singlePrice >= 100_000) {
      return { price: singlePrice, source: 'dom' }
    }
  }

  // 2. Direct .woocommerce-Price-amount
  const wooAmount = /class\s*=\s*(?:"[^"]*woocommerce-Price-amount[^"]*"|'[^']*woocommerce-Price-amount[^']*')[^>]*>([\s\S]{0,160}?)<\/span>/i.exec(
    html,
  )
  if (wooAmount?.[1]) {
    const price = extractFirstVndFromBlock(wooAmount[1])
    if (price !== null && price >= 100_000) {
      return { price, source: 'dom' }
    }
  }

  return null
}

export function extractReadablePriceText(html: string, maxChars = 5_000): string {
  if (!html || typeof html !== 'string') return ''
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const titleText = titleMatch?.[1] ? decodePriceText(titleMatch[1]) : ''

  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '\n')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '\n')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, '\n')
    .replace(/<\/?(?:p|div|section|article|main|aside|h[1-6]|li|tr|br|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#8363;|&#x20ab;/gi, '₫')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;/g, "'")

  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter((line) => line.length > 0)

  const header = titleText ? `TITLE: ${titleText}\n` : ''
  return `${header}${lines.join('\n')}`.slice(0, maxChars).trim()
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

  // 3. Schema Microdata (itemprop="price")
  const microdata = extractMicrodataPrice(html)
  if (microdata) return microdata

  // 4. Embedded JSON (__NEXT_DATA__, __NUXT__, WooCommerce variations)
  const embedded = extractEmbeddedJsonPrice(html)
  if (embedded) return embedded

  // 5. Common VN e-commerce DOM patterns (WooCommerce, Haravan, Sapo)
  const dom = extractDomPrice(html)
  if (dom) return dom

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
