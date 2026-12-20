import { HTTPException } from 'hono/http-exception'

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

export interface SafeFetchOptions {
  maxBytes: number
  timeoutMs: number
  headers?: Record<string, string>
  label: string
  validateResponse?: (response: Response) => void
}

export async function fetchSafeExternalResponse(
  rawUrl: string,
  options: SafeFetchOptions,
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
