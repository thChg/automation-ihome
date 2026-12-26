import { HTTPException } from 'hono/http-exception'
import type { SeoSiteRecord, SiteWordPressCredentials } from './sites'
import { McpWordPressSeoAdapter } from './wp-adapter'

export interface GeneratedArticle {
  seoTitle: string
  h1: string
  focusKeyword?: string
  sections: Array<{ heading: string; level: 2 | 3; content: string }>
  introduction: string
  conclusion: string
  metaDescription: string
  seoKeywords: string[]
  faq?: Array<{ question: string; answer: string }>
  warnings?: string[]
}

export interface WpCategoryItem {
  id: number
  name: string
  slug: string
  parent: number
  count: number
}

export interface RenderGeneratedArticleHtmlOptions {
  internalLinks?: Array<{ label: string; url: string }>
  brandName?: string
}

export interface PublishArticleToWordPressParams {
  site: SeoSiteRecord | null
  credentials: SiteWordPressCredentials
  title: string
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  seoKeywords: string[]
  contentHtml: string
  slug: string
  publicationMode: 'DRAFT' | 'PUBLISH' | 'FUTURE'
  scheduledAt?: string | null
  existingWpPostId?: number | null
  featuredMediaId?: number | null
  categoryIds?: number[]
  conflictMode: 'CONFLICT_409' | 'UPSERT_BY_SLUG'
}

export interface SyncRankMathSeoMetaPayload {
  focusKeyword: string
  seoKeywords?: string[]
  seoTitle: string
  metaDescription: string
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function normalizeTitle(value: string): string {
  return value.normalize('NFC').replace(/<[^>]*>/g, '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function requireOk(response: Response, description: string): void {
  if (!response.ok) {
    throw new Error(`${description} failed with status ${response.status}`)
  }
}

function sanitizeAsciiSlug(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
}

function wrapParagraphIfPlain(content: string): string {
  const trimmed = String(content ?? '').trim()
  if (!trimmed) return ''
  if (/^<(?:p|ul|ol|table|blockquote|div|section|figure|dl|pre|hr|h[2-6])\b/i.test(trimmed)) {
    return trimmed
  }
  return `<p>${trimmed}</p>`
}

export function buildEvergreenSlug(
  source: string,
  fallbackPrefix = 'bai-viet',
  maxLength = 60,
): string {
  const withoutTrailingYears = sanitizeAsciiSlug(source)
    .replace(/(?:^|-)(?:19|20)\d{2}(?:-(?:19|20)\d{2})*$/g, '')
    .replace(/^-+|-+$/g, '')

  if (withoutTrailingYears) {
    if (withoutTrailingYears.length <= maxLength) {
      return withoutTrailingYears
    }
    const sliced = withoutTrailingYears.slice(0, maxLength)
    const lastDash = sliced.lastIndexOf('-')
    const trimmed = lastDash >= Math.floor(maxLength * 0.5) ? sliced.slice(0, lastDash) : sliced
    return trimmed.replace(/-+$/g, '')
  }

  const fallback = sanitizeAsciiSlug(fallbackPrefix)
  return fallback || 'bai-viet'
}

export function buildRankMathFocusKeywords(focusKeyword: string, seoKeywords: string[] = []): string {
  const primary = String(focusKeyword ?? '').trim()
  const extras = (seoKeywords || [])
    .map((item) => String(item ?? '').trim())
    .filter((item) => item && item.toLowerCase() !== primary.toLowerCase())
    .slice(0, 2)
  return [primary, ...extras].filter(Boolean).join(', ')
}

export async function syncRankMathSeoMeta(
  wpAdapter: McpWordPressSeoAdapter,
  postId: number,
  payload: SyncRankMathSeoMetaPayload,
): Promise<void> {
  const focusKeyword = buildRankMathFocusKeywords(payload.focusKeyword, payload.seoKeywords)
  const description = payload.metaDescription.replaceAll('&', 'và').trim().slice(0, 155)
  const seoTitle = payload.seoTitle.replaceAll('&', 'và').trim().slice(0, 65)

  try {
    await wpAdapter.updateSeoMeta(postId, {
      focusKeyword,
      seoTitle,
      description,
    })
  } catch (error) {
    console.warn(
      `Rank Math MCP SEO sync skipped for post ${postId}:`,
      error instanceof Error ? error.message : String(error),
    )
  }
}

export function renderGeneratedArticleHtml(
  article: GeneratedArticle,
  options?: RenderGeneratedArticleHtmlOptions,
): string {
  const faqItems = Array.isArray(article.faq)
    ? article.faq.filter((item) => item?.question?.trim() && item?.answer?.trim())
    : []
  const faqHtml = faqItems.length > 0
    ? [
      '<h2>Câu hỏi thường gặp</h2>',
      ...faqItems.map(
        (item) => `<h3>${escapeHtml(item.question.trim())}</h3>${wrapParagraphIfPlain(item.answer)}`,
      ),
    ].join('\n')
    : ''

  const sectionHtml = (article.sections || []).map((section) => {
    const level = section.level === 3 ? 3 : 2
    return `<h${level}>${escapeHtml(String(section.heading ?? '').trim())}</h${level}>${wrapParagraphIfPlain(section.content)}`
  })

  const bodyParts = [
    wrapParagraphIfPlain(article.introduction),
    ...sectionHtml,
    wrapParagraphIfPlain(article.conclusion),
    faqHtml,
  ].filter(Boolean)

  let content = bodyParts.join('\n')
  const internalLinks = options?.internalLinks
  if (Array.isArray(internalLinks) && internalLinks.length > 0) {
    const validLinks = internalLinks.filter((link) => link?.url && link?.label)
    const presentCount = validLinks.filter((link) => content.includes(link.url)).length
    const minRequired = Math.min(2, validLinks.length)

    if (presentCount < minRequired) {
      const missingLinks = validLinks
        .filter((link) => !content.includes(link.url))
        .slice(0, 3)
      if (missingLinks.length > 0) {
        const linksHtml = missingLinks
          .map((link) => `<li><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></li>`)
          .join('')
        const brandName = (options?.brandName ?? '').trim()
        const headingLabel = brandName
          ? `Tham khảo thêm tại ${escapeHtml(brandName)}:`
          : 'Tham khảo thêm:'
        const relatedBlock = `<p><strong>${headingLabel}</strong></p>\n<ul>${linksHtml}</ul>`
        const faqHeadingMatch = /<h2\b[^>]*>[^<]*(?:câu hỏi thường gặp|faq)[^<]*<\/h2>/i.exec(content)
        if (faqHeadingMatch && faqHeadingMatch.index !== undefined) {
          content = `${content.slice(0, faqHeadingMatch.index)}${relatedBlock}\n${content.slice(faqHeadingMatch.index)}`
        } else {
          content += `\n${relatedBlock}`
        }
      }
    }
  }

  return content
}

export async function publishArticleToWordPress(
  params: PublishArticleToWordPressParams,
): Promise<{ id: number; url: string }> {
  const { site, credentials } = params
  const base = new URL(credentials.siteUrl)
  const authorization = `Basic ${btoa(`${credentials.username}:${credentials.applicationPassword}`)}`
  const postsUrl = `${base.origin}/wp-json/wp/v2/posts`

  const postTitle = params.title.trim() || params.seoTitle.trim()
  const cleanExcerpt = params.metaDescription.replaceAll('&', 'và').trim().slice(0, 155)
  const slug = params.slug.trim()

  let targetPostId: number | null =
    typeof params.existingWpPostId === 'number' && Number.isSafeInteger(params.existingWpPostId) && params.existingWpPostId > 0
      ? params.existingWpPostId
      : null

  if (targetPostId === null) {
    let existing: Array<{ id: number; link: string }> = []

    if (slug) {
      const lookup = await fetch(
        `${postsUrl}?slug=${encodeURIComponent(slug)}&status=publish,draft,pending&_fields=id,link`,
        {
          headers: { authorization },
          signal: AbortSignal.timeout(30_000),
        },
      )
      requireOk(lookup, 'WordPress post lookup')
      existing = await lookup.json() as Array<{ id: number; link: string }>
    }

    if (!existing.length && postTitle) {
      const titleLookup = await fetch(
        `${postsUrl}?search=${encodeURIComponent(postTitle)}&status=publish,draft,pending&per_page=10&_fields=id,link,title`,
        { headers: { authorization }, signal: AbortSignal.timeout(30_000) },
      )
      if (titleLookup.ok) {
        const candidates = await titleLookup.json() as Array<{ id: number; link: string; title?: { rendered?: string } }>
        const targetNormalized = normalizeTitle(postTitle)
        const matched = candidates.find((item) => normalizeTitle(item.title?.rendered || '') === targetNormalized)
        if (matched) {
          existing = [{ id: matched.id, link: matched.link }]
        }
      }
    }

    if (existing.length > 0) {
      if (params.conflictMode === 'CONFLICT_409') {
        throw new HTTPException(409, {
          message: 'Bài viết với Slug hoặc Tiêu đề này đã tồn tại trên WordPress. Vui lòng đổi Slug hoặc Tiêu đề trước khi đẩy lên WordPress.',
        })
      }
      targetPostId = existing[0].id
    }
  }

  const wpStatus =
    params.publicationMode === 'PUBLISH'
      ? 'publish'
      : params.publicationMode === 'FUTURE'
        ? 'future'
        : 'draft'

  const postBody: Record<string, unknown> = {
    title: postTitle,
    content: params.contentHtml,
    excerpt: cleanExcerpt,
    slug,
    status: wpStatus,
  }
  if (params.publicationMode === 'FUTURE' && params.scheduledAt) {
    // WordPress REST API expects GMT ISO timestamp without trailing 'Z' when setting date_gmt
    const date = new Date(params.scheduledAt)
    if (!Number.isNaN(date.getTime())) {
      postBody.date_gmt = date.toISOString().replace(/\.\d{3}Z$/, '')
    }
  }
  if (
    typeof params.featuredMediaId === 'number' &&
    Number.isSafeInteger(params.featuredMediaId) &&
    params.featuredMediaId > 0
  ) {
    postBody.featured_media = params.featuredMediaId
  }
  const validCategoryIds = Array.isArray(params.categoryIds)
    ? [...new Set(params.categoryIds.filter((id) => Number.isSafeInteger(id) && id > 0))]
    : []
  if (validCategoryIds.length > 0) {
    postBody.categories = validCategoryIds
  }

  const targetUrl = targetPostId ? `${postsUrl}/${targetPostId}` : postsUrl
  const response = await fetch(targetUrl, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(postBody),
    signal: AbortSignal.timeout(60_000),
  })
  requireOk(response, 'WordPress post publish')

  const post = await response.json() as { id?: number; link?: string }
  if (!post.link || !post.id) {
    throw new Error('WordPress returned no post ID or URL')
  }

  await syncRankMathSeoMeta(
    new McpWordPressSeoAdapter(credentials, {
      mcpNamespace: site?.brandProfile.mcpNamespace,
      enabledPostTypes: site?.brandProfile.enabledPostTypes,
    }),
    post.id,
    {
      focusKeyword: params.focusKeyword,
      seoKeywords: params.seoKeywords,
      seoTitle: params.seoTitle,
      metaDescription: params.metaDescription,
    },
  )

  return { id: post.id, url: post.link }
}

export async function listWordPressCategories(
  creds: SiteWordPressCredentials,
): Promise<WpCategoryItem[]> {
  const base = new URL(creds.siteUrl)
  const authorization = `Basic ${btoa(`${creds.username}:${creds.applicationPassword}`)}`

  const response = await fetch(
    `${base.origin}/wp-json/wp/v2/categories?per_page=100&hide_empty=false`,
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
    throw new Error(`WordPress categories API HTTP ${response.status}: ${errText.slice(0, 160)}`)
  }

  const raw = (await response.json()) as unknown
  if (!Array.isArray(raw)) {
    throw new Error('WordPress categories API returned non-array payload')
  }

  const items: WpCategoryItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const id = Number(rec.id)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    items.push({
      id,
      name: typeof rec.name === 'string' ? rec.name.normalize('NFC').trim() : '',
      slug: typeof rec.slug === 'string' ? rec.slug.trim() : '',
      parent: Number.isSafeInteger(Number(rec.parent)) ? Number(rec.parent) : 0,
      count: Number.isSafeInteger(Number(rec.count)) ? Number(rec.count) : 0,
    })
  }

  return items.sort((a, b) => a.name.localeCompare(b.name, 'vi'))
}
