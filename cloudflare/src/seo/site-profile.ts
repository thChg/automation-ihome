import { HTTPException } from 'hono/http-exception'
import { serializeRow } from '../lib/db'
import type { SeoPostType } from './types'

export interface SeoBrandProfile {
  brandName: string
  domain: string
  businessDescription: string
  language: string
  allowedHotlines: string[]
  enabledPostTypes: SeoPostType[]
  excludedUrlPrefixes: string[]
  competitorDomains?: string[]
  slugPrefix: string
  mcpNamespace: string
  customPromptNotes?: string
}

export interface SeoSiteRecord {
  id: number
  slug: string
  name: string
  gscSiteUrl: string
  wpSiteUrl: string
  wpUsername: string
  wpStatus: 'CONNECTED' | 'DISCONNECTED'
  wcStatus: 'CONNECTED' | 'DISCONNECTED'
  brandProfile: SeoBrandProfile
  isDefault: boolean
  status: 'ACTIVE' | 'ARCHIVED'
  createdAt: string
  updatedAt: string
}

export interface SiteWordPressCredentials {
  siteUrl: string
  username: string
  applicationPassword: string
}

export interface SiteWooCommerceCredentials {
  siteUrl: string
  consumerKey: string
  consumerSecret: string
}

export const SITE_PUBLIC_COLUMNS = `
  id, slug, name, gsc_site_url, wp_site_url, wp_username,
  wp_status, wc_status, brand_profile_json, is_default, status, created_at, updated_at
`

const VALID_POST_TYPES = new Set<SeoPostType>(['post', 'product', 'page'])

export const LEGACY_IHOME_BRAND_DEFAULTS: Partial<SeoBrandProfile> = {
  brandName: 'iHome Store',
  domain: 'ihomestore.vn',
  businessDescription: 'Robot hút bụi lau nhà, máy tăm nước, gia dụng thông minh chính hãng',
  language: 'vi',
  allowedHotlines: ['0905663883'],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'ihome',
  mcpNamespace: 'ihome',
}

export function asPlainRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return {}
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
      return {}
    } catch {
      return {}
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

export function sanitizeSiteSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function deriveDomainFromUrl(rawUrl?: string): string {
  if (typeof rawUrl !== 'string') return ''
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  if (/^sc-domain:/i.test(trimmed)) {
    return trimmed.slice('sc-domain:'.length).trim().replace(/\/+$/, '').toLowerCase()
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.toLowerCase()
    }
  } catch {
    // ignore invalid fallback URL
  }
  return ''
}

export function normalizeOptionalHttpUrl(raw: string, label: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new HTTPException(400, { message: `${label} không hợp lệ` })
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new HTTPException(400, { message: `${label} không hợp lệ` })
  }
  return trimmed
}

export function parsePositiveId(value: number | string): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

function dedupeStrings(values: unknown[], transform?: (item: string) => string): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of values) {
    const base = String(raw ?? '').trim()
    if (!base) continue
    const normalized = transform ? transform(base) : base
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

export function isLegacyIhomeDomain(domain: string): boolean {
  const normalized = domain.toLowerCase()
  return normalized === 'ihomestore.vn' || normalized.endsWith('.ihomestore.vn')
}

export function deriveDefaultSlugPrefix(domain: string, brandName: string): string {
  if (domain) {
    const primaryLabel = domain.replace(/^www\./i, '').split('.')[0] || ''
    const fromDomain = sanitizeSiteSlug(primaryLabel)
    if (fromDomain) return fromDomain
  }
  const fromBrand = sanitizeSiteSlug(brandName)
  if (fromBrand) return fromBrand
  return 'post'
}

function normalizeCompetitorDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return ''
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withProto)
    return parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '')
  } catch {
    return trimmed
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[/?#].*$/, '')
      .replace(/:\d+$/, '')
      .replace(/\.+$/, '')
  }
}

export function parseBrandProfile(raw: unknown, fallbackSiteUrl?: string): SeoBrandProfile {
  const input = asPlainRecord(raw)
  const brandName = typeof input.brandName === 'string' ? input.brandName.trim() : ''
  const rawDomain = typeof input.domain === 'string' ? input.domain.trim() : ''
  const domain = rawDomain || deriveDomainFromUrl(fallbackSiteUrl)
  const businessDescription = typeof input.businessDescription === 'string' ? input.businessDescription.trim() : ''
  const language = typeof input.language === 'string' && input.language.trim() ? input.language.trim() : 'vi'

  const allowedHotlines = Array.isArray(input.allowedHotlines)
    ? dedupeStrings(input.allowedHotlines)
    : []

  const rawPostTypes = Array.isArray(input.enabledPostTypes)
    ? input.enabledPostTypes.filter((item): item is SeoPostType => typeof item === 'string' && VALID_POST_TYPES.has(item as SeoPostType))
    : []
  const enabledPostTypes: SeoPostType[] = rawPostTypes.length > 0
    ? [...new Set(rawPostTypes)]
    : ['post', 'product']

  const excludedUrlPrefixes = Array.isArray(input.excludedUrlPrefixes)
    ? dedupeStrings(input.excludedUrlPrefixes, (item) => (item.startsWith('/') ? item : `/${item}`))
    : []

  const competitorDomains = Array.isArray(input.competitorDomains)
    ? dedupeStrings(input.competitorDomains, normalizeCompetitorDomain)
    : []

  const rawSlugPrefix = typeof input.slugPrefix === 'string' ? sanitizeSiteSlug(input.slugPrefix) : ''
  const slugPrefix = rawSlugPrefix || deriveDefaultSlugPrefix(domain, brandName)

  const mcpNamespace = typeof input.mcpNamespace === 'string' && input.mcpNamespace.trim()
    ? input.mcpNamespace.trim()
    : 'ihome'

  const customPromptNotes = typeof input.customPromptNotes === 'string' && input.customPromptNotes.trim()
    ? input.customPromptNotes.trim()
    : undefined

  return {
    brandName,
    domain,
    businessDescription,
    language,
    allowedHotlines,
    enabledPostTypes,
    excludedUrlPrefixes,
    ...(competitorDomains.length > 0 ? { competitorDomains } : {}),
    slugPrefix,
    mcpNamespace,
    ...(customPromptNotes !== undefined ? { customPromptNotes } : {}),
  }
}

export function mapSiteRow(row: Record<string, unknown>): SeoSiteRecord {
  const s = serializeRow<Record<string, unknown>>(row)
  const gscSiteUrl = String(s.gscSiteUrl ?? '')
  const wpSiteUrl = String(s.wpSiteUrl ?? '')
  const fallbackUrl = wpSiteUrl || gscSiteUrl
  return {
    id: Number(s.id),
    slug: String(s.slug ?? ''),
    name: String(s.name ?? ''),
    gscSiteUrl,
    wpSiteUrl,
    wpUsername: String(s.wpUsername ?? ''),
    wpStatus: s.wpStatus === 'CONNECTED' ? 'CONNECTED' : 'DISCONNECTED',
    wcStatus: s.wcStatus === 'CONNECTED' ? 'CONNECTED' : 'DISCONNECTED',
    brandProfile: parseBrandProfile(s.brandProfileJson, fallbackUrl),
    isDefault: Boolean(s.isDefault),
    status: s.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
    createdAt: String(s.createdAt ?? ''),
    updatedAt: String(s.updatedAt ?? ''),
  }
}

export function mapSiteConstraintError(error: unknown): never {
  if (error instanceof HTTPException) throw error
  const message = error instanceof Error ? error.message : String(error)
  if (/unique/i.test(message)) {
    if (/gsc_site_url|seo_sites_active_gsc_site_url_idx/i.test(message)) {
      throw new HTTPException(409, { message: 'GSC Site URL đã được gán cho một website đang hoạt động khác' })
    }
    if (/slug/i.test(message)) {
      throw new HTTPException(409, { message: 'Slug website đã tồn tại' })
    }
    throw new HTTPException(409, { message: 'Website SEO bị trùng thông tin duy nhất' })
  }
  throw error
}

export function mergeDefinedBrandProfile(
  base: SeoBrandProfile,
  patch: Partial<SeoBrandProfile>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      merged[key] = value
    }
  }
  return merged
}
