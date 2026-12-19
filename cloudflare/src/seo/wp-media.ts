import type { SiteWordPressCredentials } from './sites'

export interface WordPressMediaCandidate {
  id: number
  url: string
  title: string
  altText: string
  caption: string
  filename: string
  width: number | null
  height: number | null
}

export interface WordPressExistingPost {
  id: number
  slug: string
  title: string
  url: string
}

export interface ArticleInlineImageItem {
  mediaId: number
  url: string
  alt: string
  caption: string
  heading: string
}

interface RawWpMediaItem {
  id?: unknown
  source_url?: unknown
  title?: { rendered?: unknown }
  alt_text?: unknown
  caption?: { rendered?: unknown }
  slug?: unknown
  media_details?: {
    width?: unknown
    height?: unknown
    file?: unknown
  }
}

interface RawWpPostItem {
  id?: unknown
  slug?: unknown
  link?: unknown
  title?: { rendered?: unknown }
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function extractFilenameFromUrl(url: string, fallbackFile?: string): string {
  if (fallbackFile && fallbackFile.trim()) {
    const parts = fallbackFile.trim().split('/')
    return parts[parts.length - 1] || fallbackFile.trim()
  }
  try {
    const pathname = new URL(url).pathname
    const parts = pathname.split('/').filter(Boolean)
    return parts[parts.length - 1] || ''
  } catch {
    return ''
  }
}

function mapRawMediaItem(item: RawWpMediaItem): WordPressMediaCandidate | null {
  const id = Number(item?.id)
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const url = typeof item?.source_url === 'string' ? item.source_url.trim() : ''
  if (!isSafeHttpUrl(url)) return null

  const title = typeof item?.title?.rendered === 'string' ? stripHtmlTags(item.title.rendered) : ''
  const altText = typeof item?.alt_text === 'string' ? stripHtmlTags(item.alt_text) : ''
  const caption = typeof item?.caption?.rendered === 'string' ? stripHtmlTags(item.caption.rendered) : ''
  const rawFile = typeof item?.media_details?.file === 'string' ? item.media_details.file : ''
  const filename = extractFilenameFromUrl(url, rawFile)
  const width =
    typeof item?.media_details?.width === 'number' && Number.isFinite(item.media_details.width)
      ? Math.round(item.media_details.width)
      : null
  const height =
    typeof item?.media_details?.height === 'number' && Number.isFinite(item.media_details.height)
      ? Math.round(item.media_details.height)
      : null

  return {
    id,
    url,
    title,
    altText,
    caption,
    filename,
    width,
    height,
  }
}

export async function fetchWordPressMediaCandidates(
  credentials: SiteWordPressCredentials,
  keyword = '',
  options: { limit?: number; timeoutMs?: number } = {},
): Promise<WordPressMediaCandidate[]> {
  const limit = Math.min(60, Math.max(1, options.limit ?? 40))
  const timeoutMs = options.timeoutMs ?? 12_000
  const base = new URL(credentials.siteUrl)
  const authorization = `Basic ${btoa(`${credentials.username}:${credentials.applicationPassword}`)}`
  const mediaEndpoint = `${base.origin}/wp-json/wp/v2/media`
  const fields = 'id,source_url,title,alt_text,caption,slug,media_details'

  const byId = new Map<number, WordPressMediaCandidate>()
  const trimmedKeyword = keyword.normalize('NFC').trim()

  const fetchBatch = async (search: string | null, perPage: number): Promise<void> => {
    const params = new URLSearchParams({
      media_type: 'image',
      per_page: String(Math.min(50, Math.max(1, perPage))),
      _fields: fields,
      orderby: 'date',
      order: 'desc',
    })
    if (search) {
      params.set('search', search)
    }

    const res = await fetch(`${mediaEndpoint}?${params.toString()}`, {
      headers: { authorization },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return
    const items = (await res.json()) as unknown
    if (!Array.isArray(items)) return
    for (const raw of items) {
      const mapped = mapRawMediaItem(raw as RawWpMediaItem)
      if (!mapped || byId.has(mapped.id)) continue
      byId.set(mapped.id, mapped)
      if (byId.size >= limit) break
    }
  }

  try {
    if (trimmedKeyword) {
      await fetchBatch(trimmedKeyword, Math.min(25, limit))
    }
    if (byId.size < limit) {
      await fetchBatch(null, limit)
    }
  } catch {
    // Graceful degradation: return whatever was fetched before failure
  }

  return Array.from(byId.values()).slice(0, limit)
}

export async function fetchExistingWordPressPosts(
  credentials: SiteWordPressCredentials,
  options: { maxPages?: number; timeoutMs?: number } = {},
): Promise<WordPressExistingPost[]> {
  const maxPages = Math.min(5, Math.max(1, options.maxPages ?? 3))
  const timeoutMs = options.timeoutMs ?? 12_000
  const base = new URL(credentials.siteUrl)
  const authorization = `Basic ${btoa(`${credentials.username}:${credentials.applicationPassword}`)}`
  const postsEndpoint = `${base.origin}/wp-json/wp/v2/posts`

  const byId = new Map<number, WordPressExistingPost>()

  try {
    for (let page = 1; page <= maxPages; page++) {
      const params = new URLSearchParams({
        status: 'publish,draft,pending',
        per_page: '100',
        page: String(page),
        _fields: 'id,slug,title,link',
      })
      const res = await fetch(`${postsEndpoint}?${params.toString()}`, {
        headers: { authorization },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) break
      const items = (await res.json()) as unknown
      if (!Array.isArray(items) || items.length === 0) break

      for (const raw of items) {
        const item = raw as RawWpPostItem
        const id = Number(item?.id)
        if (!Number.isSafeInteger(id) || id <= 0 || byId.has(id)) continue
        const title = typeof item?.title?.rendered === 'string' ? stripHtmlTags(item.title.rendered) : ''
        const slug = typeof item?.slug === 'string' ? item.slug.trim() : ''
        const url = typeof item?.link === 'string' ? item.link.trim() : ''
        if (!title && !slug) continue
        byId.set(id, { id, slug, title, url })
      }

      if (items.length < 100) break
    }
  } catch {
    // Return partial results gracefully
  }

  return Array.from(byId.values())
}
