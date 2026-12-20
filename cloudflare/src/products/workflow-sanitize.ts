import { buildEvergreenSlug } from '../seo/wp-publisher'
import type { GeneratedWooProduct, ProductDraftImage, WcProductDraftDetail } from './types'
import {
  ensureDistinctImageAlts,
  type DiscoveredProductLinks,
  type VerifiedProductLinkItem,
  type WooProductSpec,
} from './wc-client'

const EDITORIAL_PLACEHOLDER_PARAGRAPH_RE =
  /<p\b[^>]*>\s*(?:<(?:em|i|strong|b)\b[^>]*>\s*)?\[\s*(?:Gợi ý ảnh|Ảnh minh họa|Hình minh họa|Chèn ảnh|Internal Link|External Link|Liên kết nội bộ|Liên kết ngoài|Cần bổ sung|Bổ sung|TODO|Placeholder|Ghi chú|Alt text)\b[^\]]*\]\s*(?:<\/(?:em|i|strong|b)>\s*)?<\/p>/giu

const EDITORIAL_PLACEHOLDER_INLINE_RE =
  /\[\s*(?:Gợi ý ảnh|Ảnh minh họa|Hình minh họa|Chèn ảnh|Internal Link|External Link|Liên kết nội bộ|Liên kết ngoài|Cần bổ sung|Bổ sung|TODO|Placeholder|Ghi chú|Alt text)\s*:?[^\]]*\]/giu

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function stripEditorialPlaceholders(rawHtml: string): string {
  return rawHtml
    .replace(EDITORIAL_PLACEHOLDER_PARAGRAPH_RE, '')
    .replace(EDITORIAL_PLACEHOLDER_INLINE_RE, '')
    .replace(/<p\b[^>]*>\s*(?:<(?:em|i|strong|b)\b[^>]*>\s*<\/(?:em|i|strong|b)>\s*)?<\/p>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function sanitizeProductHtml(rawHtml: string): string {
  return stripEditorialPlaceholders(
    rawHtml
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
      .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '<h2>$1</h2>'),
  )
}

function normalizeUrlForComparison(rawUrl: string, baseOrigin?: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = baseOrigin ? new URL(trimmed, baseOrigin) : new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const path = parsed.pathname.replace(/\/+$/, '').toLowerCase()
    return `${host}${path}`
  } catch {
    return null
  }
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

export function extractCompetitorDomains(draft: WcProductDraftDetail): string[] {
  const domains = new Set<string>()
  for (const item of draft.competitorPrices) {
    const host = extractDomainHost(item.link)
    if (host) domains.add(host)
  }
  return [...domains]
}

function sanitizeAndEnsureProductLinks(
  html: string,
  options: {
    ownOrigin: string
    discovered: DiscoveredProductLinks
    competitorDomains: string[]
    brandName: string
  },
): string {
  const ownHost = extractDomainHost(options.ownOrigin)
  const allowedExternalHosts = new Set(
    options.discovered.externalLinks
      .map((l) => extractDomainHost(l.url))
      .filter((h): h is string => Boolean(h)),
  )
  const competitorSet = new Set(
    options.competitorDomains
      .map((d) => d.toLowerCase())
      .filter((d) => !allowedExternalHosts.has(d)),
  )
  const verifiedInternalByKey = new Map<string, VerifiedProductLinkItem>()
  for (const link of options.discovered.internalLinks) {
    const key = normalizeUrlForComparison(link.url, options.ownOrigin)
    if (key) verifiedInternalByKey.set(key, link)
  }

  const hasVerifiedInternalPool = verifiedInternalByKey.size > 0
  const includedInternalKeys = new Set<string>()
  const includedExternalKeys = new Set<string>()

  let cleaned = html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (fullMatch, attrsRaw: string, innerHtml: string) => {
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrsRaw)
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim()
    if (!rawHref) return innerHtml

    if (/^#[a-zA-Z0-9_-]+$/.test(rawHref)) {
      return fullMatch
    }

    let parsed: URL
    try {
      parsed = options.ownOrigin ? new URL(rawHref, options.ownOrigin) : new URL(rawHref)
    } catch {
      return innerHtml
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return innerHtml
    }

    const linkHost = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (competitorSet.has(linkHost)) {
      return innerHtml
    }

    if (ownHost && linkHost === ownHost) {
      const key = normalizeUrlForComparison(parsed.href, options.ownOrigin)
      if (hasVerifiedInternalPool && (!key || !verifiedInternalByKey.has(key))) {
        return innerHtml
      }
      if (key) includedInternalKeys.add(key)
      return `<a href="${escapeHtml(parsed.href)}">${innerHtml}</a>`
    }

    const externalKey = normalizeUrlForComparison(parsed.href, options.ownOrigin)
    if (externalKey) includedExternalKeys.add(externalKey)
    return `<a href="${escapeHtml(parsed.href)}" target="_blank" rel="noopener noreferrer">${innerHtml}</a>`
  })

  const minRequiredInternal = Math.min(2, options.discovered.internalLinks.length)
  if (includedInternalKeys.size < minRequiredInternal) {
    const missingLinks = options.discovered.internalLinks
      .filter((item) => {
        const key = normalizeUrlForComparison(item.url, options.ownOrigin)
        return Boolean(key && !includedInternalKeys.has(key))
      })
      .slice(0, 3)

    if (missingLinks.length > 0) {
      const linksListHtml = [
        `<p><strong>Tham khảo thêm tại ${escapeHtml(options.brandName || 'cửa hàng')}:</strong></p>`,
        '<ul>',
        ...missingLinks.map(
          (item) => `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.label)}</a></li>`,
        ),
        '</ul>',
      ].join('\n')

      const faqHeadingMatch = /<h2\b[^>]*>[^<]*(?:câu hỏi thường gặp|faq)[^<]*<\/h2>/i.exec(cleaned)
      if (faqHeadingMatch && faqHeadingMatch.index !== undefined) {
        cleaned = `${cleaned.slice(0, faqHeadingMatch.index)}${linksListHtml}\n${cleaned.slice(faqHeadingMatch.index)}`
      } else {
        cleaned = `${cleaned}\n${linksListHtml}`
      }
    }
  }

  if (includedExternalKeys.size === 0 && options.discovered.externalLinks.length > 0) {
    const ext = options.discovered.externalLinks[0]
    const extHtml = `<p>Tham khảo thêm thông tin thương hiệu và tiêu chuẩn sản xuất tại <a href="${escapeHtml(ext.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ext.label)}</a>.</p>`
    const faqHeadingMatch = /<h2\b[^>]*>[^<]*(?:câu hỏi thường gặp|faq)[^<]*<\/h2>/i.exec(cleaned)
    if (faqHeadingMatch && faqHeadingMatch.index !== undefined) {
      cleaned = `${cleaned.slice(0, faqHeadingMatch.index)}${extHtml}\n${cleaned.slice(faqHeadingMatch.index)}`
    } else {
      cleaned = `${cleaned}\n${extHtml}`
    }
  }

  return cleaned
}

export function ensureRankMathTocBlock(html: string): string {
  if (/wp-block-rank-math-toc-block|id=["']rank-math-toc["']/i.test(html)) {
    return html
  }

  const h2Regex = /<h2(\b[^>]*)>([\s\S]*?)<\/h2>/gi
  const rawMatches = [...html.matchAll(h2Regex)]
  if (rawMatches.length < 2) {
    return html
  }

  const usedIds = new Set<string>(['rank-math-toc'])
  const tocEntries: Array<{ id: string; text: string }> = []

  const withHeadingIds = html.replace(h2Regex, (_full, attrsRaw: string, innerHtml: string) => {
    const plainText = innerHtml
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!plainText) {
      return `<h2${attrsRaw}>${innerHtml}</h2>`
    }

    const existingIdMatch = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrsRaw)
    let id = (existingIdMatch?.[1] ?? existingIdMatch?.[2] ?? '').trim()
    if (!id) {
      const baseSlug = buildEvergreenSlug(plainText, 'muc')
      id = baseSlug
      let counter = 2
      while (usedIds.has(id)) {
        id = `${baseSlug}-${counter}`
        counter += 1
      }
    }
    usedIds.add(id)
    tocEntries.push({ id, text: plainText })

    if (existingIdMatch) {
      return `<h2${attrsRaw}>${innerHtml}</h2>`
    }
    return `<h2 id="${escapeHtml(id)}"${attrsRaw}>${innerHtml}</h2>`
  })

  if (tocEntries.length < 2) {
    return html
  }

  const tocHtml = [
    '<!-- wp:rank-math/toc-block -->',
    '<div class="wp-block-rank-math-toc-block" id="rank-math-toc">',
    '<h2>Nội dung chính</h2>',
    '<nav>',
    '<ul>',
    ...tocEntries.map(
      (entry) => `<li><a href="#${escapeHtml(entry.id)}">${escapeHtml(entry.text)}</a></li>`,
    ),
    '</ul>',
    '</nav>',
    '</div>',
    '<!-- /wp:rank-math/toc-block -->',
  ].join('\n')

  const firstH2Idx = withHeadingIds.search(/<h2\b/i)
  if (firstH2Idx <= 0) {
    return `${tocHtml}\n${withHeadingIds}`
  }

  return `${withHeadingIds.slice(0, firstH2Idx).trimEnd()}\n\n${tocHtml}\n\n${withHeadingIds.slice(firstH2Idx)}`
}

function buildSpecsTableHtml(specs: WooProductSpec[]): string {
  if (specs.length === 0) return ''
  const rows = specs
    .map(
      (spec) =>
        `<tr><th>${escapeHtml(spec.name)}</th><td>${escapeHtml(spec.value)}</td></tr>`,
    )
    .join('\n')
  return `<h2>Thông số kỹ thuật</h2>\n<table>\n<tbody>\n${rows}\n</tbody>\n</table>`
}

function normalizeSpecsList(
  rawSpecs: unknown,
  fallbackSpecs: WooProductSpec[],
): WooProductSpec[] {
  const result: WooProductSpec[] = []
  if (Array.isArray(rawSpecs)) {
    for (const entry of rawSpecs) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const rec = entry as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.normalize('NFC').trim() : ''
      const value = rec.value !== undefined && rec.value !== null
        ? String(rec.value).normalize('NFC').trim()
        : ''
      if (name && value) {
        result.push({ name, value })
      }
    }
  }
  return result.length > 0 ? result : fallbackSpecs
}

function capitalizeFirstChar(value: string): string {
  if (!value) return value
  return value.charAt(0).toLocaleUpperCase('vi-VN') + value.slice(1)
}

function sanitizeRankMathMetaText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s*&\s*/g, ' và ')
    .replace(/\s+/g, ' ')
    .trim()
}

function resolveCommercialProductTitle(
  rawProductTitle: unknown,
  rawInputName: string,
  rawFocusKeyword: string,
): { productTitle: string; focusKeyword: string } {
  const cleanInputName = rawInputName.normalize('NFC').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  const candidateTitle =
    typeof rawProductTitle === 'string'
      ? rawProductTitle.normalize('NFC').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      : ''
  let focusKeyword = rawFocusKeyword
    .normalize('NFC')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/&/g, 'và')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!focusKeyword) {
    focusKeyword = cleanInputName
  }

  let productTitle = cleanInputName
  if (
    candidateTitle &&
    candidateTitle.length <= 180 &&
    (candidateTitle.toLowerCase().includes(cleanInputName.toLowerCase()) ||
      candidateTitle.toLowerCase().includes(focusKeyword.toLowerCase()))
  ) {
    productTitle = candidateTitle
  }

  if (!productTitle.toLowerCase().includes(focusKeyword.toLowerCase())) {
    if (productTitle.toLowerCase().includes(cleanInputName.toLowerCase())) {
      focusKeyword = cleanInputName
    } else {
      focusKeyword = productTitle
    }
  }

  return { productTitle, focusKeyword }
}

export function validateAndNormalizeProductOutput(
  raw: GeneratedWooProduct,
  draft: WcProductDraftDetail,
  bundleWarnings: string[],
  options: {
    ownOrigin: string
    brandName: string
    discovered: DiscoveredProductLinks
    competitorDomains: string[]
  },
): {
  normalized: GeneratedWooProduct
  resolvedProductName: string
  updatedImages: ProductDraftImage[]
} {
  if (!raw || typeof raw !== 'object' || typeof raw.descriptionHtml !== 'string' || !raw.descriptionHtml.trim()) {
    throw new Error('AI không trả về descriptionHtml hợp lệ cho sản phẩm.')
  }

  const rawFocusKeyword =
    typeof raw.focusKeyword === 'string' && raw.focusKeyword.trim()
      ? raw.focusKeyword
      : draft.name

  const { productTitle: resolvedProductName, focusKeyword } = resolveCommercialProductTitle(
    raw.productTitle ?? raw.name,
    draft.name,
    rawFocusKeyword,
  )

  const fallbackSpecs = draft.specs.length > 0 ? draft.specs : draft.sourceSpecs
  const specs = normalizeSpecsList(raw.specs, fallbackSpecs)

  let descriptionHtml = sanitizeProductHtml(raw.descriptionHtml)
  if (!descriptionHtml) {
    throw new Error('Nội dung descriptionHtml sau khi làm sạch bị rỗng.')
  }

  if (specs.length > 0 && !/<table\b/i.test(descriptionHtml)) {
    descriptionHtml = `${descriptionHtml}\n${buildSpecsTableHtml(specs)}`
  }

  descriptionHtml = sanitizeAndEnsureProductLinks(descriptionHtml, {
    ownOrigin: options.ownOrigin,
    discovered: options.discovered,
    competitorDomains: options.competitorDomains,
    brandName: options.brandName,
  })

  descriptionHtml = ensureRankMathTocBlock(descriptionHtml)

  let shortDescriptionHtml =
    typeof raw.shortDescriptionHtml === 'string'
      ? sanitizeProductHtml(raw.shortDescriptionHtml)
      : ''
  if (!shortDescriptionHtml) {
    const bulletItems = specs
      .slice(0, 4)
      .map((s) => `<li><strong>${escapeHtml(s.name)}:</strong> ${escapeHtml(s.value)}</li>`)
      .join('')
    shortDescriptionHtml = bulletItems
      ? `<p>${escapeHtml(resolvedProductName)} chính hãng.</p><ul>${bulletItems}</ul>`
      : `<p>${escapeHtml(resolvedProductName)} chính hãng, bảo hành đầy đủ.</p>`
  }

  const rawSeoTitle =
    sanitizeRankMathMetaText(
      typeof raw.seoTitle === 'string' && raw.seoTitle.trim() ? raw.seoTitle : resolvedProductName,
    ) || resolvedProductName
  const seoTitle = capitalizeFirstChar(rawSeoTitle)

  const metaDescription = sanitizeRankMathMetaText(
    typeof raw.metaDescription === 'string' && raw.metaDescription.trim()
      ? raw.metaDescription
      : `Mua ${focusKeyword} chính hãng, bảo hành đầy đủ và giao hàng nhanh toàn quốc.`,
  )

  const slug = buildEvergreenSlug(
    (typeof raw.slug === 'string' && raw.slug.trim() ? raw.slug : focusKeyword) || resolvedProductName,
    'san-pham',
  )

  const seoKeywordsRaw = Array.isArray(raw.seoKeywords) ? raw.seoKeywords : []
  const seenKw = new Set<string>()
  const seoKeywords: string[] = []
  for (const kw of seoKeywordsRaw) {
    if (typeof kw !== 'string') continue
    const clean = kw.normalize('NFC').trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seenKw.has(key)) continue
    seenKw.add(key)
    seoKeywords.push(clean)
  }

  const aiImageAlts = Array.isArray(raw.imageAlts)
    ? raw.imageAlts.filter((item): item is string => typeof item === 'string')
    : []
  const aiImageCaptions = Array.isArray(raw.imageCaptions)
    ? raw.imageCaptions.filter((item): item is string => typeof item === 'string')
    : []

  const distinctAlts = ensureDistinctImageAlts({
    images: draft.selectedImages,
    productName: resolvedProductName,
    rawInputName: draft.name,
    focusKeyword,
    aiImageAlts,
    specs,
  })

  const normalizedCaptions = draft.selectedImages.map((_img, idx) => {
    const rawCap = (aiImageCaptions[idx] ?? '').normalize('NFC').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    const alt = (distinctAlts[idx] ?? '').trim()
    if (!rawCap || rawCap.toLowerCase() === alt.toLowerCase()) return ''
    return rawCap.slice(0, 140)
  })

  const updatedImages: ProductDraftImage[] = draft.selectedImages.map((img, idx) => ({
    ...img,
    altText: distinctAlts[idx] || img.altText || resolvedProductName,
    caption: normalizedCaptions[idx] || undefined,
  }))

  return {
    normalized: {
      productTitle: resolvedProductName,
      shortDescriptionHtml,
      descriptionHtml,
      specs,
      imageAlts: distinctAlts.length > 0 ? distinctAlts : aiImageAlts,
      imageCaptions: normalizedCaptions,
      focusKeyword,
      seoTitle,
      metaDescription,
      seoKeywords,
      slug,
      warnings: bundleWarnings,
      regenerateInstruction: draft.regenerateInstruction,
    },
    resolvedProductName,
    updatedImages,
  }
}
