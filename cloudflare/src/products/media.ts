import { HTTPException } from 'hono/http-exception'
import { fetchSafeExternalResponse } from '../lib/safe-fetch'
import type { SiteWordPressCredentials } from '../seo/sites'
import { buildEvergreenSlug } from '../seo/wp-publisher'

export const MAX_IMAGE_UPLOAD_BYTES = 8 * 1024 * 1024

const IMAGE_MIME_TO_EXT: Record<string, { mime: string; ext: string }> = {
  'image/jpeg': { mime: 'image/jpeg', ext: 'jpg' },
  'image/jpg': { mime: 'image/jpeg', ext: 'jpg' },
  'image/png': { mime: 'image/png', ext: 'png' },
  'image/webp': { mime: 'image/webp', ext: 'webp' },
  'image/gif': { mime: 'image/gif', ext: 'gif' },
  'image/avif': { mime: 'image/avif', ext: 'avif' },
}

export function buildBasicAuth(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`
}

export function parseHttpSiteOrigin(rawUrl: string, label: string): string {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new HTTPException(400, { message: `${label} không hợp lệ` })
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new HTTPException(400, { message: `${label} không hợp lệ` })
  }
  return parsed.origin
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function resolveImageMime(rawContentType?: string): { mime: string; ext: string } | null {
  if (!rawContentType) return null
  const clean = rawContentType.split(';')[0]?.trim().toLowerCase() || ''
  return IMAGE_MIME_TO_EXT[clean] ?? null
}

function decodeBase64ToBytes(rawBase64: string, maxBytes: number): Uint8Array {
  const cleaned = rawBase64.replace(/\s+/g, '')
  if (!cleaned) {
    throw new HTTPException(400, { message: 'Dữ liệu ảnh base64 trống' })
  }
  const maxEncodedLen = Math.ceil(maxBytes / 3) * 4 + 4
  if (cleaned.length > maxEncodedLen) {
    throw new HTTPException(400, { message: 'Ảnh vượt quá dung lượng tối đa 8 MB' })
  }
  let binary: string
  try {
    binary = atob(cleaned)
  } catch {
    throw new HTTPException(400, { message: 'Dữ liệu ảnh base64 không hợp lệ' })
  }
  if (binary.length > maxBytes) {
    throw new HTTPException(400, { message: 'Ảnh vượt quá dung lượng tối đa 8 MB' })
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export async function uploadImageToWordPressMedia(params: {
  wpCredentials: SiteWordPressCredentials
  sourceUrl?: string
  base64Data?: string
  contentType?: string
  filenameSlug: string
  index: number
  altText: string
}): Promise<{ mediaId: number; sourceUrl: string; altText: string }> {
  const wpOrigin = parseHttpSiteOrigin(params.wpCredentials.siteUrl, 'WordPress site URL')
  const wpAuth = buildBasicAuth(params.wpCredentials.username, params.wpCredentials.applicationPassword)

  let bytes: Uint8Array
  let imageMeta: { mime: string; ext: string } | null = null

  if (typeof params.base64Data === 'string' && params.base64Data.trim()) {
    const trimmed = params.base64Data.trim()
    const dataUrlMatch = /^data:([^;]+);base64,(.+)$/is.exec(trimmed)
    const rawMime = dataUrlMatch ? dataUrlMatch[1] : params.contentType
    const rawPayload = dataUrlMatch ? dataUrlMatch[2] : trimmed
    imageMeta = resolveImageMime(rawMime)
    if (!imageMeta) {
      throw new HTTPException(400, {
        message: 'Định dạng ảnh không được hỗ trợ (chỉ hỗ trợ JPEG, PNG, WebP, GIF, AVIF)',
      })
    }
    bytes = decodeBase64ToBytes(rawPayload, MAX_IMAGE_UPLOAD_BYTES)
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
      throw new HTTPException(400, {
        message: 'Ảnh vượt quá dung lượng tối đa 8 MB hoặc dữ liệu không hợp lệ',
      })
    }
  } else if (typeof params.sourceUrl === 'string' && params.sourceUrl.trim()) {
    const fetched = await fetchSafeExternalResponse(params.sourceUrl, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      timeoutMs: 25_000,
      label: 'ảnh từ URL nguồn',
      validateResponse: (res) => {
        const meta = resolveImageMime(res.headers.get('content-type') || params.contentType)
        if (!meta) {
          throw new HTTPException(400, {
            message: 'URL nguồn không trả về định dạng ảnh hợp lệ (JPEG, PNG, WebP, GIF, AVIF)',
          })
        }
        imageMeta = meta
      },
    })
    if (!imageMeta) {
      throw new HTTPException(400, {
        message: 'URL nguồn không trả về định dạng ảnh hợp lệ (JPEG, PNG, WebP, GIF, AVIF)',
      })
    }
    if (fetched.bytes.byteLength === 0) {
      throw new HTTPException(400, { message: 'Ảnh từ URL nguồn bị rỗng' })
    }
    bytes = fetched.bytes
  } else {
    throw new HTTPException(400, { message: 'Cần cung cấp sourceUrl hoặc base64Data cho ảnh' })
  }

  const asciiSlug = buildEvergreenSlug(params.filenameSlug, 'san-pham').slice(0, 60).replace(/-+$/g, '') || 'san-pham'
  const safeIndex = Number.isSafeInteger(params.index) && params.index >= 0 ? params.index : 1
  const filename = `${asciiSlug}-${safeIndex}.${imageMeta.ext}`

  const uploadRes = await fetch(`${wpOrigin}/wp-json/wp/v2/media`, {
    method: 'POST',
    headers: {
      authorization: wpAuth,
      'content-type': imageMeta.mime,
      'content-disposition': `attachment; filename="${filename}"`,
    },
    body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    signal: AbortSignal.timeout(45_000),
  })

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '')
    throw new Error(`WordPress media upload failed (${uploadRes.status}): ${errText.slice(0, 160)}`)
  }

  const uploaded = (await uploadRes.json()) as { id?: number; source_url?: string }
  if (!uploaded.id || !uploaded.source_url) {
    throw new Error('WordPress media upload returned no media ID or source_url')
  }

  const cleanAlt = String(params.altText ?? '').trim().slice(0, 125)
  if (cleanAlt) {
    const altRes = await fetch(`${wpOrigin}/wp-json/wp/v2/media/${uploaded.id}`, {
      method: 'POST',
      headers: {
        authorization: wpAuth,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ alt_text: cleanAlt }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!altRes.ok) {
      console.warn(`WordPress media alt_text update failed for media ${uploaded.id}: HTTP ${altRes.status}`)
    }
  }

  return {
    mediaId: uploaded.id,
    sourceUrl: uploaded.source_url,
    altText: cleanAlt,
  }
}

export function stripImagePlaceholders(html: string): string {
  return String(html ?? '')
    .replace(/<p\b[^>]*>\s*\{\{\s*IMG_\d+\s*\}\}\s*<\/p>/gi, '')
    .replace(/\{\{\s*IMG_\d+\s*\}\}/gi, '')
    .replace(/\n{3,}/g, '\n\n')
}

export function tokenizeVietnameseForMatch(text: string): string[] {
  const stopWords = new Set([
    'của', 'và', 'với', 'cho', 'trên', 'trong', 'dưới', 'tại', 'khi', 'các',
    'những', 'một', 'này', 'nào', 'như', 'được', 'làm', 'hình', 'ảnh', 'chính',
    'hãng', 'máy', 'sản', 'phẩm', 'thực', 'tế', 'chi', 'tiết', 'công', 'nghệ',
  ])
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ\s]/gi, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !stopWords.has(token))
}

export function insertInlineImagesIntoHtml(
  html: string,
  images: Array<{ sourceUrl: string; altText: string; caption?: string }>,
  options: { maxInlineImages?: number } = {},
): string {
  let sourceHtml = String(html ?? '')
  if (images.length === 0) return stripImagePlaceholders(sourceHtml)

  const maxInlineImages =
    typeof options.maxInlineImages === 'number' && Number.isFinite(options.maxInlineImages)
      ? Math.max(1, Math.floor(options.maxInlineImages))
      : images.length

  const makeFigure = (img: { sourceUrl: string; altText: string; caption?: string }) => {
    const cleanAlt = img.altText.trim()
    let captionText = ''
    if (img.caption !== undefined) {
      const candidate = img.caption.trim()
      if (candidate && candidate.toLowerCase() !== cleanAlt.toLowerCase()) {
        captionText = candidate
      }
    } else if (cleanAlt.length >= 20) {
      captionText = cleanAlt
    }
    const caption = captionText ? `<figcaption>${escapeHtmlAttr(captionText)}</figcaption>` : ''
    return `<figure class="wp-block-image"><img src="${escapeHtmlAttr(img.sourceUrl.trim())}" alt="${escapeHtmlAttr(cleanAlt)}" />${caption}</figure>`
  }

  // Pass 1: honor semantic {{IMG_1}}..{{IMG_N}} placeholders emitted by AI
  const placedIndices = new Set<number>()
  for (let i = 0; i < images.length; i += 1) {
    const img = images[i]
    if (!img?.sourceUrl?.trim()) continue
    const tokenRe = new RegExp(
      `(?:<p\\b[^>]*>\\s*)?\\{\\{\\s*IMG_${i + 1}\\s*\\}\\}(?:\\s*<\\/p>)?`,
      'i',
    )
    if (tokenRe.test(sourceHtml)) {
      if (placedIndices.size < maxInlineImages && !sourceHtml.includes(img.sourceUrl.trim())) {
        sourceHtml = sourceHtml.replace(tokenRe, makeFigure(img))
        placedIndices.add(i)
      } else {
        sourceHtml = sourceHtml.replace(tokenRe, '')
      }
    }
  }

  // Strip any leftover out-of-range or duplicate placeholders
  sourceHtml = stripImagePlaceholders(sourceHtml)

  const remainingBudget = Math.max(0, maxInlineImages - placedIndices.size)
  if (remainingBudget === 0) return sourceHtml

  const pending = images
    .filter(
      (img, idx) =>
        !placedIndices.has(idx) &&
        img?.sourceUrl &&
        img.sourceUrl.trim() &&
        !sourceHtml.includes(img.sourceUrl.trim()),
    )
    .slice(0, remainingBudget)
  if (pending.length === 0) return sourceHtml

  // Exclude Rank Math TOC blocks and HTML tables so images never break TOC or table markup
  const excludedRanges: Array<[number, number]> = []
  for (const match of sourceHtml.matchAll(
    /<div\b[^>]*class="[^"]*wp-block-rank-math-toc-block[^"]*"[^>]*>[\s\S]*?<\/div>/gi,
  )) {
    const start = match.index ?? 0
    excludedRanges.push([start, start + match[0].length])
  }
  for (const match of sourceHtml.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const start = match.index ?? 0
    excludedRanges.push([start, start + match[0].length])
  }

  const isInsideExcluded = (pos: number, strictlyInside = false) =>
    excludedRanges.some(([start, end]) =>
      strictlyInside ? pos > start && pos < end : pos >= start && pos < end,
    )

  const endsWithColonParagraph = (offset: number): boolean => {
    const sliceBefore = sourceHtml.slice(Math.max(0, offset - 260), offset)
    const lastPMatch = /<p\b[^>]*>([\s\S]*?)<\/p>\s*$/i.exec(sliceBefore)
    if (!lastPMatch) return false
    const plain = lastPMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    return /[:：]$/.test(plain)
  }

  interface CandidateSlot {
    offset: number
    headingText: string
  }

  const collectHeadingSlots = (headingRegex: RegExp): CandidateSlot[] => {
    const matches = [...sourceHtml.matchAll(headingRegex)].filter(
      (m) => !isInsideExcluded(m.index ?? 0),
    )
    const found: CandidateSlot[] = []
    for (let idx = 0; idx < matches.length; idx += 1) {
      const match = matches[idx]
      const headingText = (match[1] ?? match[0]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      const headingEnd = (match.index ?? 0) + match[0].length
      const nextHeadingStart =
        idx + 1 < matches.length ? (matches[idx + 1].index ?? sourceHtml.length) : sourceHtml.length
      const segment = sourceHtml.slice(headingEnd, nextHeadingStart)
      const blockCloseRe = /<\/(?:p|ul|ol|table|blockquote|figure|div)>/gi
      let chosenSlot: number | null = null
      let closeMatch: RegExpExecArray | null
      while ((closeMatch = blockCloseRe.exec(segment)) !== null) {
        const candidateOffset = headingEnd + closeMatch.index + closeMatch[0].length
        if (isInsideExcluded(candidateOffset, true)) continue
        if (endsWithColonParagraph(candidateOffset)) continue
        chosenSlot = candidateOffset
        break
      }
      if (chosenSlot !== null) {
        found.push({ offset: chosenSlot, headingText })
      }
    }
    return found
  }

  const dedupeSortedSlots = (candidates: CandidateSlot[]): CandidateSlot[] => {
    const seen = new Set<number>()
    const sorted = candidates
      .filter((c) => {
        if (seen.has(c.offset)) return false
        seen.add(c.offset)
        return true
      })
      .sort((a, b) => a.offset - b.offset)
    // Filter out slots adjacent to an existing <figure> or after a ":" lead sentence
    return sorted.filter((slot) => {
      if (endsWithColonParagraph(slot.offset)) return false
      const before = sourceHtml.slice(Math.max(0, slot.offset - 32), slot.offset)
      const after = sourceHtml.slice(slot.offset, Math.min(sourceHtml.length, slot.offset + 32))
      return !/<\/figure>\s*$/i.test(before) && !/^\s*<figure\b/i.test(after)
    })
  }

  let slots = dedupeSortedSlots(collectHeadingSlots(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi))

  if (pending.length > slots.length) {
    slots = dedupeSortedSlots([
      ...slots,
      ...collectHeadingSlots(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi),
    ])
  }

  if (pending.length > slots.length) {
    const blockCloses: CandidateSlot[] = [...sourceHtml.matchAll(/<\/(?:p|ul|ol|table|blockquote)>/gi)]
      .map((m) => ({ offset: (m.index ?? 0) + m[0].length, headingText: '' }))
      .filter((slot) => !isInsideExcluded(slot.offset, true))
    slots = dedupeSortedSlots([...slots, ...blockCloses])
  }

  if (slots.length === 0) {
    return `${sourceHtml}\n${makeFigure(pending[0])}`.trim()
  }

  // Never stack multiple figures at the same slot: at most 1 image per slot
  const imagesToInsert = pending.slice(0, slots.length)
  const usedSlotIndices = new Set<number>()
  const insertions: Array<{ offset: number; figureHtml: string }> = []

  // Pass 2: assign each pending image to the best matching unused heading slot when score > 0
  for (let i = 0; i < imagesToInsert.length; i += 1) {
    const imgTokens = new Set(tokenizeVietnameseForMatch(imagesToInsert[i].altText))
    let bestSlotIdx = -1
    let bestScore = 0
    if (imgTokens.size > 0) {
      for (let s = 0; s < slots.length; s += 1) {
        if (usedSlotIndices.has(s) || !slots[s].headingText) continue
        const headingTokens = tokenizeVietnameseForMatch(slots[s].headingText)
        const overlap = headingTokens.filter((t) => imgTokens.has(t)).length
        if (overlap > bestScore) {
          bestScore = overlap
          bestSlotIdx = s
        }
      }
    }
    if (bestSlotIdx >= 0) {
      usedSlotIndices.add(bestSlotIdx)
      insertions.push({ offset: slots[bestSlotIdx].offset, figureHtml: makeFigure(imagesToInsert[i]) })
    } else {
      insertions.push({ offset: -1, figureHtml: makeFigure(imagesToInsert[i]) })
    }
  }

  // Fill any unmatched images evenly into remaining unused slots
  const remainingSlotIndices = slots.map((_, idx) => idx).filter((idx) => !usedSlotIndices.has(idx))
  let remCursor = 0
  for (const ins of insertions) {
    if (ins.offset >= 0) continue
    if (remCursor >= remainingSlotIndices.length) break
    ins.offset = slots[remainingSlotIndices[remCursor]].offset
    remCursor += 1
  }

  const validInsertions = insertions
    .filter((ins) => ins.offset >= 0)
    .sort((a, b) => a.offset - b.offset)

  let output = sourceHtml
  for (let i = validInsertions.length - 1; i >= 0; i -= 1) {
    const { offset, figureHtml } = validInsertions[i]
    output = `${output.slice(0, offset)}\n${figureHtml}${output.slice(offset)}`
  }
  return output
}

export interface EnsureDistinctImageAltsParams {
  images: Array<{ altText?: string | null }>
  productName: string
  rawInputName?: string
  focusKeyword?: string
  aiImageAlts?: string[]
  specs?: Array<{ name: string; value: string }>
}

function clampAltText(raw: string): string {
  return raw.normalize('NFC').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 125).trim()
}

export function ensureDistinctImageAlts(params: EnsureDistinctImageAltsParams): string[] {
  const total = params.images.length
  if (total === 0) return []

  const productName = clampAltText(params.productName || 'Sản phẩm') || 'Sản phẩm'
  const rawInputName = clampAltText(params.rawInputName || '')
  const focusKeyword = clampAltText(params.focusKeyword || '') || productName

  const bareNameSet = new Set(
    [productName, rawInputName, focusKeyword]
      .map((s) => s.toLowerCase())
      .filter(Boolean),
  )

  const cleanedExisting = params.images.map((img) => clampAltText(String(img?.altText ?? '')))
  const freq = new Map<string, number>()
  for (const alt of cleanedExisting) {
    if (!alt) continue
    const key = alt.toLowerCase()
    freq.set(key, (freq.get(key) ?? 0) + 1)
  }

  const aiPool = (params.aiImageAlts ?? [])
    .map((item) => clampAltText(String(item ?? '')))
    .filter((item) => item.length >= 8 && !bareNameSet.has(item.toLowerCase()))

  const specPool = (params.specs ?? [])
    .filter((spec) => spec?.name?.trim() && spec?.value?.trim())
    .filter((spec) => !/^(?:tên sản phẩm|model|thương hiệu|bộ sản phẩm|thành phần hộp)/i.test(spec.name.trim()))
    .map((spec) => clampAltText(`${focusKeyword} - ${spec.name.trim()} ${spec.value.trim()}`))
    .filter((item) => item.length >= 10)

  const fallbackTemplates = [
    clampAltText(`${productName} chính hãng`),
    clampAltText(`Thiết kế tổng thể ${productName}`),
    clampAltText(`Trải nghiệm sử dụng thực tế ${focusKeyword}`),
    clampAltText(`Chi tiết cấu tạo và công nghệ trên ${focusKeyword}`),
    clampAltText(`Phụ kiện và trạm đi kèm ${focusKeyword}`),
  ]

  const candidatePool = [...aiPool, ...specPool, ...fallbackTemplates]
  const usedLower = new Set<string>()
  const result = new Array<string>(total).fill('')

  // Tokens used to confirm an existing ALT actually identifies the product (rejects bare 2-4 word generic ALTs)
  const identityTokens = tokenizeVietnameseForMatch(`${focusKeyword} ${productName}`).filter(
    (t) => t.length >= 3,
  )
  const hasProductIdentity = (alt: string): boolean => {
    if (identityTokens.length === 0) return true
    const lower = alt.toLowerCase()
    return identityTokens.some((tok) => lower.includes(tok))
  }

  // Pass 1: preserve genuinely descriptive, unique, non-bare user ALTs (>= 25 chars and identifies the product)
  for (let i = 0; i < total; i += 1) {
    const current = cleanedExisting[i]
    if (!current) continue
    const lower = current.toLowerCase()
    const isDuplicate = (freq.get(lower) ?? 0) > 1
    const isBare = bareNameSet.has(lower)
    const isRichEnough = current.length >= 25 && hasProductIdentity(current)
    if (!isDuplicate && !isBare && (isRichEnough || (aiPool.length === 0 && specPool.length === 0))) {
      result[i] = current
      usedLower.add(lower)
    } else if (!isDuplicate && isBare && total === 1 && aiPool.length === 0 && specPool.length === 0) {
      result[i] = current
      usedLower.add(lower)
    }
  }

  // Pass 2: assign distinct descriptive Vietnamese ALTs to remaining images
  let poolCursor = 0
  for (let i = 0; i < total; i += 1) {
    if (result[i]) continue

    let picked = ''
    while (poolCursor < candidatePool.length) {
      const candidate = candidatePool[poolCursor]
      poolCursor += 1
      if (candidate && !usedLower.has(candidate.toLowerCase())) {
        picked = candidate
        break
      }
    }

    if (!picked) {
      let suffix = i + 1
      while (!picked) {
        const synthesized = clampAltText(`${productName} - Hình chi tiết ${suffix}`)
        if (!usedLower.has(synthesized.toLowerCase())) {
          picked = synthesized
        }
        suffix += 1
      }
    }

    result[i] = picked
    usedLower.add(picked.toLowerCase())
  }

  return result
}
