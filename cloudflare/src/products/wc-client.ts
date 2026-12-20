import { HTTPException } from 'hono/http-exception'
import type {
  SeoSiteRecord,
  SiteWooCommerceCredentials,
  SiteWordPressCredentials,
} from '../seo/sites'
import { McpWordPressSeoAdapter } from '../seo/wp-adapter'
import { buildEvergreenSlug, syncRankMathSeoMeta } from '../seo/wp-publisher'

export const MAX_IMAGE_UPLOAD_BYTES = 8 * 1024 * 1024

const IMAGE_MIME_TO_EXT: Record<string, { mime: string; ext: string }> = {
  'image/jpeg': { mime: 'image/jpeg', ext: 'jpg' },
  'image/jpg': { mime: 'image/jpeg', ext: 'jpg' },
  'image/png': { mime: 'image/png', ext: 'png' },
  'image/webp': { mime: 'image/webp', ext: 'webp' },
  'image/gif': { mime: 'image/gif', ext: 'gif' },
  'image/avif': { mime: 'image/avif', ext: 'avif' },
}

export interface WooCategoryItem {
  id: number
  name: string
  slug: string
  parent: number
  count: number
}

export interface WooProductSpec {
  name: string
  value: string
}

export interface PublishWooProductParams {
  site: SeoSiteRecord | null
  wcCredentials: SiteWooCommerceCredentials
  wpCredentials: SiteWordPressCredentials
  name: string
  slug: string
  shortDescriptionHtml: string
  descriptionHtml: string
  regularPrice?: number | null
  salePrice?: number | null
  sku?: string
  stockStatus?: 'instock' | 'outofstock'
  categoryIds?: number[]
  mediaIds?: number[]
  specs?: WooProductSpec[]
  publicationMode: 'DRAFT' | 'PUBLISH'
  existingWcProductId?: number | null
  focusKeyword?: string
  seoKeywords?: string[]
  seoTitle?: string
  metaDescription?: string
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function isBlockedIpv4(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  if (a === 0) return true // 0.0.0.0/8
  if (a === 10) return true // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true // 192.168.0.0/16 private
  if (a >= 224) return true // multicast / reserved
  return false
}

function parseIpv6Hextets(rawHost: string): number[] | null {
  const withoutZone = rawHost.split('%')[0]
  if (!withoutZone.includes(':')) return null

  // Handle dotted-quad IPv4 suffix in IPv6 (e.g. ::ffff:127.0.0.1)
  let normalized = withoutZone
  const lastColon = normalized.lastIndexOf(':')
  const tail = normalized.slice(lastColon + 1)
  if (tail.includes('.')) {
    const ipv4Parts = tail.split('.').map((p) => Number(p))
    if (ipv4Parts.length !== 4 || ipv4Parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null
    }
    const hi = ((ipv4Parts[0] << 8) | ipv4Parts[1]).toString(16)
    const lo = ((ipv4Parts[2] << 8) | ipv4Parts[3]).toString(16)
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const halves = normalized.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null

  const fullParts = halves.length === 2
    ? [...left, ...Array<string>(missing).fill('0'), ...right]
    : left
  if (fullParts.length !== 8) return null

  const hextets: number[] = []
  for (const part of fullParts) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null
    hextets.push(Number.parseInt(part, 16))
  }
  return hextets
}

function isBlockedIpv6(rawHost: string): boolean {
  const hextets = parseIpv6Hextets(rawHost)
  if (!hextets) return true

  const allZero = hextets.every((h) => h === 0)
  if (allZero) return true // :: unspecified

  const isLoopback = hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1
  if (isLoopback) return true // ::1

  const h0 = hextets[0]
  if ((h0 & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
  if ((h0 & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((h0 & 0xff00) === 0xff00) return true // ff00::/8 multicast

  // ::ffff:0:0/96 IPv4-mapped IPv6
  const isIpv4Mapped =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff
  if (isIpv4Mapped) {
    const a = (hextets[6] >> 8) & 0xff
    const b = hextets[6] & 0xff
    const c = (hextets[7] >> 8) & 0xff
    const d = hextets[7] & 0xff
    return isBlockedIpv4(a, b, c, d)
  }

  return false
}

export function assertSafeExternalUrl(rawUrl: string): URL {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) {
    throw new HTTPException(400, { message: 'URL không hợp lệ' })
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new HTTPException(400, { message: 'URL không hợp lệ' })
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HTTPException(400, { message: 'Chỉ hỗ trợ URL giao thức http hoặc https' })
  }

  if (parsed.username || parsed.password) {
    throw new HTTPException(400, { message: 'URL không được chứa thông tin đăng nhập' })
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  if (!host) {
    throw new HTTPException(400, { message: 'URL không hợp lệ' })
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new HTTPException(400, { message: 'Không được phép truy cập địa chỉ nội bộ (SSRF blocked)' })
  }

  if (host.startsWith('[') && host.endsWith(']')) {
    if (isBlockedIpv6(host.slice(1, -1))) {
      throw new HTTPException(400, { message: 'Không được phép truy cập địa chỉ IPv6 nội bộ (SSRF blocked)' })
    }
    return parsed
  }

  if (host.includes(':')) {
    if (isBlockedIpv6(host)) {
      throw new HTTPException(400, { message: 'Không được phép truy cập địa chỉ IPv6 nội bộ (SSRF blocked)' })
    }
    return parsed
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const [a, b, c, d] = host.split('.').map((part) => Number(part))
    if (isBlockedIpv4(a, b, c, d)) {
      throw new HTTPException(400, { message: 'Không được phép truy cập địa chỉ IP nội bộ (SSRF blocked)' })
    }
  }

  return parsed
}

const MAX_EXTERNAL_REDIRECTS = 5
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])

export async function fetchSafeExternalResponse(
  rawUrl: string,
  options: {
    maxBytes: number
    timeoutMs: number
    headers?: Record<string, string>
    label: string
    validateResponse?: (response: Response) => void
  },
): Promise<{ response: Response; finalUrl: URL; bytes: Uint8Array }> {
  let currentUrl = assertSafeExternalUrl(rawUrl)

  for (let hop = 0; hop <= MAX_EXTERNAL_REDIRECTS; hop += 1) {
    let response: Response
    try {
      response = await fetch(currentUrl.toString(), {
        redirect: 'manual',
        headers: options.headers,
        signal: AbortSignal.timeout(options.timeoutMs),
      })
    } catch {
      throw new HTTPException(400, {
        message: `Không thể tải ${options.label} từ ${currentUrl.hostname}`,
      })
    }

    if (REDIRECT_STATUS_CODES.has(response.status)) {
      await response.body?.cancel().catch(() => {})
      const location = response.headers.get('location')
      if (!location) {
        throw new HTTPException(400, {
          message: `${options.label} trả về chuyển hướng thiếu Location`,
        })
      }
      if (hop === MAX_EXTERNAL_REDIRECTS) {
        throw new HTTPException(400, {
          message: `${options.label} chuyển hướng quá nhiều lần (tối đa ${MAX_EXTERNAL_REDIRECTS} lần)`,
        })
      }
      let nextUrlStr: string
      try {
        nextUrlStr = new URL(location, currentUrl).toString()
      } catch {
        throw new HTTPException(400, { message: 'URL chuyển hướng không hợp lệ' })
      }
      currentUrl = assertSafeExternalUrl(nextUrlStr)
      continue
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new HTTPException(400, {
        message: `Không thể tải ${options.label} (HTTP ${response.status})`,
      })
    }

    if (options.validateResponse) {
      try {
        options.validateResponse(response)
      } catch (err) {
        await response.body?.cancel().catch(() => {})
        throw err
      }
    }

    const declaredLength = Number(response.headers.get('content-length') || '0')
    if (Number.isFinite(declaredLength) && declaredLength > options.maxBytes) {
      await response.body?.cancel().catch(() => {})
      throw new HTTPException(400, {
        message: `${options.label} vượt quá dung lượng tối đa`,
      })
    }

    let bytes: Uint8Array
    if (response.body) {
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value && value.byteLength > 0) {
            total += value.byteLength
            if (total > options.maxBytes) {
              await reader.cancel().catch(() => {})
              throw new HTTPException(400, {
                message: `${options.label} vượt quá dung lượng tối đa`,
              })
            }
            chunks.push(value)
          }
        }
      } finally {
        reader.releaseLock()
      }
      bytes = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
    } else {
      const buf = await response.arrayBuffer()
      if (buf.byteLength > options.maxBytes) {
        throw new HTTPException(400, {
          message: `${options.label} vượt quá dung lượng tối đa`,
        })
      }
      bytes = new Uint8Array(buf)
    }

    return { response, finalUrl: currentUrl, bytes }
  }

  throw new HTTPException(400, {
    message: `${options.label} chuyển hướng quá nhiều lần`,
  })
}

function buildBasicAuth(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`
}

function parseHttpSiteOrigin(rawUrl: string, label: string): string {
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

export async function listWooCommerceCategories(
  creds: SiteWooCommerceCredentials,
): Promise<WooCategoryItem[]> {
  const origin = parseHttpSiteOrigin(creds.siteUrl, 'WooCommerce site URL')
  const authorization = buildBasicAuth(creds.consumerKey, creds.consumerSecret)

  const response = await fetch(
    `${origin}/wp-json/wc/v3/products/categories?per_page=100&hide_empty=false`,
    {
      headers: {
        authorization,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(25_000),
    },
  )

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`WooCommerce categories API HTTP ${response.status}: ${errText.slice(0, 160)}`)
  }

  const raw = (await response.json()) as unknown
  if (!Array.isArray(raw)) {
    throw new Error('WooCommerce categories API returned non-array payload')
  }

  return raw
    .map((item) => {
      const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      return {
        id: Number(rec.id),
        name: String(rec.name ?? '').trim(),
        slug: String(rec.slug ?? '').trim(),
        parent: Number(rec.parent ?? 0),
        count: Number(rec.count ?? 0),
      }
    })
    .filter((cat) => Number.isSafeInteger(cat.id) && cat.id > 0 && cat.name.length > 0)
}

export async function verifyWooCommerceConnection(
  creds: SiteWooCommerceCredentials,
): Promise<WooCategoryItem[]> {
  parseHttpSiteOrigin(creds.siteUrl, 'WooCommerce site URL')
  if (!creds.consumerKey.trim() || !creds.consumerSecret.trim()) {
    throw new HTTPException(400, { message: 'Consumer Key và Consumer Secret WooCommerce là bắt buộc' })
  }

  try {
    return await listWooCommerceCategories(creds)
  } catch (error) {
    if (error instanceof HTTPException) throw error
    const detail = error instanceof Error ? error.message : String(error)
    throw new HTTPException(400, {
      message: `Kết nối WooCommerce thất bại. Vui lòng kiểm tra Consumer Key/Secret và quyền Read/Write (${detail.slice(0, 120)})`,
    })
  }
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

export function insertInlineImagesIntoHtml(
  html: string,
  images: Array<{ sourceUrl: string; altText: string }>,
): string {
  const sourceHtml = String(html ?? '')
  const pending = images.filter(
    (img) => img?.sourceUrl && img.sourceUrl.trim() && !sourceHtml.includes(img.sourceUrl.trim()),
  )
  if (pending.length === 0) return sourceHtml

  const makeFigure = (img: { sourceUrl: string; altText: string }) =>
    `<figure class="wp-block-image"><img src="${escapeHtmlAttr(img.sourceUrl.trim())}" alt="${escapeHtmlAttr(img.altText.trim())}" /></figure>`

  const h2Matches = [...sourceHtml.matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/gi)]

  let slots: number[] = []
  if (h2Matches.length > 0) {
    slots = h2Matches.map((match, idx) => {
      const h2End = (match.index ?? 0) + match[0].length
      const nextH2Start = idx + 1 < h2Matches.length
        ? (h2Matches[idx + 1].index ?? sourceHtml.length)
        : sourceHtml.length
      const segment = sourceHtml.slice(h2End, nextH2Start)
      const firstBlockClose = /<\/(?:p|ul|ol|table|blockquote|figure|div)>/i.exec(segment)
      if (firstBlockClose && firstBlockClose.index !== undefined) {
        return h2End + firstBlockClose.index + firstBlockClose[0].length
      }
      return h2End
    })
  } else {
    const pCloseMatches = [...sourceHtml.matchAll(/<\/p>/gi)]
    slots = pCloseMatches.map((m) => (m.index ?? 0) + m[0].length)
  }

  if (slots.length === 0) {
    return `${sourceHtml}\n${pending.map(makeFigure).join('\n')}`.trim()
  }

  // Distribute pending images evenly across available slots
  const insertionsByOffset = new Map<number, string[]>()
  const slotCount = slots.length
  const imgCount = pending.length

  for (let i = 0; i < imgCount; i += 1) {
    const slotIdx = imgCount <= slotCount
      ? Math.min(slotCount - 1, Math.floor((i * slotCount) / imgCount))
      : i % slotCount
    const offset = slots[slotIdx]
    const list = insertionsByOffset.get(offset) ?? []
    list.push(makeFigure(pending[i]))
    insertionsByOffset.set(offset, list)
  }

  // Apply insertions from highest offset to lowest so indices stay valid
  const sortedOffsets = [...insertionsByOffset.keys()].sort((a, b) => b - a)
  let output = sourceHtml
  for (const offset of sortedOffsets) {
    const figures = insertionsByOffset.get(offset) ?? []
    output = `${output.slice(0, offset)}\n${figures.join('\n')}${output.slice(offset)}`
  }
  return output
}

function formatWooPrice(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
  return String(Math.round(value))
}

export async function publishProductToWooCommerce(
  params: PublishWooProductParams,
): Promise<{ id: number; url: string; status: string }> {
  const origin = parseHttpSiteOrigin(params.wcCredentials.siteUrl, 'WooCommerce site URL')
  const wcAuth = buildBasicAuth(params.wcCredentials.consumerKey, params.wcCredentials.consumerSecret)
  const productsUrl = `${origin}/wp-json/wc/v3/products`

  const name = params.name.trim()
  if (!name) {
    throw new HTTPException(400, { message: 'Tên sản phẩm là bắt buộc' })
  }

  const slug = params.slug.trim()
  const sku = (params.sku ?? '').trim()
  const existingId =
    typeof params.existingWcProductId === 'number' &&
    Number.isSafeInteger(params.existingWcProductId) &&
    params.existingWcProductId > 0
      ? params.existingWcProductId
      : null

  if (!existingId) {
    if (slug) {
      const slugLookup = await fetch(
        `${productsUrl}?slug=${encodeURIComponent(slug)}&status=any`,
        {
          headers: { authorization: wcAuth, accept: 'application/json' },
          signal: AbortSignal.timeout(25_000),
        },
      )
      if (!slugLookup.ok) {
        throw new Error(`WooCommerce slug lookup failed with status ${slugLookup.status}`)
      }
      const existingBySlug = (await slugLookup.json()) as Array<{ id?: number }>
      if (Array.isArray(existingBySlug) && existingBySlug.length > 0) {
        throw new HTTPException(409, {
          message: `Sản phẩm với Slug "${slug}" đã tồn tại trên WooCommerce. Vui lòng đổi Slug trước khi đẩy lên.`,
        })
      }
    }

    if (sku) {
      const skuLookup = await fetch(
        `${productsUrl}?sku=${encodeURIComponent(sku)}&status=any`,
        {
          headers: { authorization: wcAuth, accept: 'application/json' },
          signal: AbortSignal.timeout(25_000),
        },
      )
      if (!skuLookup.ok) {
        throw new Error(`WooCommerce SKU lookup failed with status ${skuLookup.status}`)
      }
      const existingBySku = (await skuLookup.json()) as Array<{ id?: number }>
      if (Array.isArray(existingBySku) && existingBySku.length > 0) {
        throw new HTTPException(409, {
          message: `Sản phẩm với mã SKU "${sku}" đã tồn tại trên WooCommerce. Vui lòng đổi SKU trước khi đẩy lên.`,
        })
      }
    }
  }

  const status = params.publicationMode === 'PUBLISH' ? 'publish' : 'draft'
  const categoryIds = (params.categoryIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)
  const mediaIds = (params.mediaIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)
  const attributes = (params.specs ?? [])
    .filter((spec) => spec?.name?.trim() && spec?.value?.trim())
    .map((spec, idx) => ({
      name: spec.name.trim(),
      position: idx,
      visible: true,
      variation: false,
      options: [spec.value.trim()],
    }))

  const payload = {
    name,
    type: 'simple',
    status,
    slug,
    regular_price: formatWooPrice(params.regularPrice),
    sale_price: formatWooPrice(params.salePrice),
    sku,
    stock_status: params.stockStatus === 'outofstock' ? 'outofstock' : 'instock',
    manage_stock: false,
    categories: categoryIds.map((id) => ({ id })),
    short_description: params.shortDescriptionHtml,
    description: params.descriptionHtml,
    images: mediaIds.map((id) => ({ id })),
    attributes,
  }

  const targetUrl = existingId ? `${productsUrl}/${existingId}` : productsUrl
  const method = existingId ? 'PUT' : 'POST'
  const response = await fetch(targetUrl, {
    method,
    headers: {
      authorization: wcAuth,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  })

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`WooCommerce product ${method} failed (${response.status}): ${errText.slice(0, 200)}`)
  }

  const product = (await response.json()) as {
    id?: number
    permalink?: string
    link?: string
    status?: string
  }
  const productUrl = product.permalink || product.link || ''
  if (!product.id || !productUrl) {
    throw new Error('WooCommerce returned no product ID or URL')
  }

  const hasSeoMeta = Boolean(
    params.focusKeyword?.trim() || params.seoTitle?.trim() || params.metaDescription?.trim(),
  )
  if (hasSeoMeta) {
    await syncRankMathSeoMeta(
      new McpWordPressSeoAdapter(params.wpCredentials, {
        mcpNamespace: params.site?.brandProfile.mcpNamespace,
        enabledPostTypes: params.site?.brandProfile.enabledPostTypes,
      }),
      product.id,
      {
        focusKeyword: params.focusKeyword ?? '',
        seoKeywords: params.seoKeywords ?? [],
        seoTitle: params.seoTitle ?? '',
        metaDescription: params.metaDescription ?? '',
      },
    )
  }

  return {
    id: product.id,
    url: productUrl,
    status: product.status || status,
  }
}
