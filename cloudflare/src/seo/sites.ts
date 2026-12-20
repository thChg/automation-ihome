import { HTTPException } from 'hono/http-exception'
import { json, nowIso, serializeRow } from '../db'
import {
  decryptCredentials,
  encryptCredentials,
  integrationConfig,
  integrationCredentials,
} from '../integrations'
import type { CloudflareEnv } from '../types'
import type { SeoPostType } from './types'

export interface SeoBrandProfile {
  brandName: string
  domain: string
  businessDescription: string
  language: string
  allowedHotlines: string[]
  enabledPostTypes: SeoPostType[]
  excludedUrlPrefixes: string[]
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

const SITE_PUBLIC_COLUMNS = `
  id, slug, name, gsc_site_url, wp_site_url, wp_username,
  wp_status, wc_status, brand_profile_json, is_default, status, created_at, updated_at
`

const VALID_POST_TYPES = new Set<SeoPostType>(['post', 'product', 'page'])

const LEGACY_IHOME_BRAND_DEFAULTS: Partial<SeoBrandProfile> = {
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

function asPlainRecord(value: unknown): Record<string, unknown> {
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

function deriveDomainFromUrl(rawUrl?: string): string {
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

function normalizeOptionalHttpUrl(raw: string, label: string): string {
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

function parsePositiveId(value: number | string): number | null {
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

function isLegacyIhomeDomain(domain: string): boolean {
  const normalized = domain.toLowerCase()
  return normalized === 'ihomestore.vn' || normalized.endsWith('.ihomestore.vn')
}

function deriveDefaultSlugPrefix(domain: string, brandName: string): string {
  if (domain) {
    const primaryLabel = domain.replace(/^www\./i, '').split('.')[0] || ''
    const fromDomain = sanitizeSiteSlug(primaryLabel)
    if (fromDomain) return fromDomain
  }
  const fromBrand = sanitizeSiteSlug(brandName)
  if (fromBrand) return fromBrand
  return 'post'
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
    slugPrefix,
    mcpNamespace,
    ...(customPromptNotes !== undefined ? { customPromptNotes } : {}),
  }
}

function mapSiteRow(row: Record<string, unknown>): SeoSiteRecord {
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

function mapSiteConstraintError(error: unknown): never {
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

async function ensureUniqueGscSiteUrl(db: D1Database, gscSiteUrl: string, excludeSiteId?: number): Promise<void> {
  if (!gscSiteUrl) return
  const query = excludeSiteId !== undefined
    ? `SELECT id, name FROM seo_sites WHERE status = 'ACTIVE' AND gsc_site_url = ? AND id != ? LIMIT 1`
    : `SELECT id, name FROM seo_sites WHERE status = 'ACTIVE' AND gsc_site_url = ? LIMIT 1`
  const stmt = excludeSiteId !== undefined
    ? db.prepare(query).bind(gscSiteUrl, excludeSiteId)
    : db.prepare(query).bind(gscSiteUrl)
  const conflict = await stmt.first<{ id: number; name: string }>()
  if (conflict) {
    throw new HTTPException(409, {
      message: `GSC Site URL "${gscSiteUrl}" đã được gán cho website "${conflict.name}"`,
    })
  }
}

async function findAvailableAutoSlug(db: D1Database, baseSlug: string): Promise<string> {
  const cleanBase = baseSlug || 'site'
  const existingRows = await db.prepare('SELECT slug FROM seo_sites WHERE slug = ? OR slug LIKE ?')
    .bind(cleanBase, `${cleanBase}-%`)
    .all<{ slug: string }>()
  const used = new Set(existingRows.results.map((r) => r.slug))
  if (!used.has(cleanBase)) return cleanBase
  for (let suffix = 2; suffix <= 500; suffix += 1) {
    const candidate = `${cleanBase}-${suffix}`
    if (!used.has(candidate)) return candidate
  }
  return `${cleanBase}-${Date.now()}`
}

function mergeDefinedBrandProfile(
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

export async function listSeoSites(db: D1Database, includeArchived = false): Promise<SeoSiteRecord[]> {
  const query = includeArchived
    ? `SELECT ${SITE_PUBLIC_COLUMNS} FROM seo_sites ORDER BY is_default DESC, id ASC`
    : `SELECT ${SITE_PUBLIC_COLUMNS} FROM seo_sites WHERE status = 'ACTIVE' ORDER BY is_default DESC, id ASC`
  const result = await db.prepare(query).all<Record<string, unknown>>()
  return result.results.map(mapSiteRow)
}

export async function getSeoSiteById(db: D1Database, siteId: number): Promise<SeoSiteRecord | null> {
  if (!Number.isSafeInteger(siteId) || siteId <= 0) return null
  const row = await db.prepare(`
    SELECT ${SITE_PUBLIC_COLUMNS} FROM seo_sites WHERE id = ? LIMIT 1
  `).bind(siteId).first<Record<string, unknown>>()
  return row ? mapSiteRow(row) : null
}

export async function resolveSeoSite(db: D1Database, siteIdParam?: number | string | null): Promise<SeoSiteRecord> {
  if (siteIdParam === undefined || siteIdParam === null || (typeof siteIdParam === 'string' && siteIdParam.trim() === '')) {
    const defaultRow = await db.prepare(`
      SELECT ${SITE_PUBLIC_COLUMNS}
      FROM seo_sites
      WHERE status = 'ACTIVE'
      ORDER BY is_default DESC, id ASC
      LIMIT 1
    `).first<Record<string, unknown>>()
    if (!defaultRow) {
      throw new HTTPException(404, { message: 'Chưa có website SEO nào được cấu hình' })
    }
    return mapSiteRow(defaultRow)
  }

  const parsedId = parsePositiveId(siteIdParam)
  if (!parsedId) {
    throw new HTTPException(400, { message: 'siteId không hợp lệ' })
  }
  const site = await getSeoSiteById(db, parsedId)
  if (!site) {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }
  return site
}

export async function ensureDefaultSeoSite(env: CloudflareEnv, userId: number): Promise<SeoSiteRecord> {
  const existing = await env.DB.prepare(`
    SELECT ${SITE_PUBLIC_COLUMNS}
    FROM seo_sites
    ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END ASC, is_default DESC, id ASC
    LIMIT 1
  `).first<Record<string, unknown>>()
  if (existing) return mapSiteRow(existing)

  const [googleCfg, wpCfg, wpCreds] = await Promise.all([
    integrationConfig(env, 'GOOGLE'),
    integrationConfig(env, 'WORDPRESS'),
    integrationCredentials<Partial<SiteWordPressCredentials>>(env, 'WORDPRESS'),
  ])

  let gscSiteUrl = typeof googleCfg.gscSiteUrl === 'string' ? googleCfg.gscSiteUrl.trim() : ''
  if (!gscSiteUrl) {
    const legacySeoJob = await env.DB.prepare(`
      SELECT job_config FROM automation_jobs WHERE job_type = 'SEO_GSC_OPTIMIZATION' ORDER BY id ASC LIMIT 1
    `).first<{ job_config: string }>()
    if (legacySeoJob?.job_config) {
      try {
        const parsed = JSON.parse(legacySeoJob.job_config) as { siteUrl?: unknown }
        if (typeof parsed.siteUrl === 'string') gscSiteUrl = parsed.siteUrl.trim()
      } catch {
        // ignore invalid legacy job_config
      }
    }
  }

  const wpSiteUrl = typeof wpCreds?.siteUrl === 'string' && wpCreds.siteUrl.trim()
    ? wpCreds.siteUrl.trim()
    : typeof wpCfg.siteUrl === 'string'
      ? wpCfg.siteUrl.trim()
      : ''
  const wpUsername = typeof wpCreds?.username === 'string' && wpCreds.username.trim()
    ? wpCreds.username.trim()
    : typeof wpCfg.username === 'string'
      ? wpCfg.username.trim()
      : ''

  let encryptedWpCredentials: string | null = null
  if (wpSiteUrl && wpUsername && typeof wpCreds?.applicationPassword === 'string' && wpCreds.applicationPassword.trim()) {
    encryptedWpCredentials = await encryptCredentials(env, {
      siteUrl: wpSiteUrl,
      username: wpUsername,
      applicationPassword: wpCreds.applicationPassword.trim(),
    })
  }
  const wpStatus = encryptedWpCredentials ? 'CONNECTED' : 'DISCONNECTED'

  const fallbackUrl = wpSiteUrl || gscSiteUrl
  const derivedDomain = deriveDomainFromUrl(fallbackUrl)
  const isLegacyIhome = isLegacyIhomeDomain(derivedDomain)
  const slug = isLegacyIhome
    ? 'ihomestore'
    : derivedDomain
      ? deriveDefaultSlugPrefix(derivedDomain, '')
      : 'default'
  const name = isLegacyIhome
    ? 'iHome Store'
    : derivedDomain || 'Website chính'
  const brandProfile = isLegacyIhome
    ? parseBrandProfile(LEGACY_IHOME_BRAND_DEFAULTS, fallbackUrl)
    : parseBrandProfile({ brandName: name, domain: derivedDomain }, fallbackUrl)

  const timestamp = nowIso()
  await env.DB.prepare(`
    INSERT INTO seo_sites (
      slug, name, gsc_site_url, wp_site_url, wp_username,
      encrypted_wp_credentials, wp_status, brand_profile_json,
      is_default, status, created_by, created_at, updated_at
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, 1, 'ACTIVE', ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM seo_sites)
  `).bind(
    slug,
    name,
    gscSiteUrl,
    wpSiteUrl,
    wpUsername,
    encryptedWpCredentials,
    wpStatus,
    json(brandProfile),
    userId,
    timestamp,
    timestamp,
  ).run()

  const created = await env.DB.prepare(`
    SELECT ${SITE_PUBLIC_COLUMNS}
    FROM seo_sites
    ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END ASC, is_default DESC, id ASC
    LIMIT 1
  `).first<Record<string, unknown>>()
  if (!created) throw new Error('Không thể khởi tạo website SEO mặc định')
  return mapSiteRow(created)
}

export async function createSeoSite(
  env: CloudflareEnv,
  userId: number,
  input: {
    name: string
    slug?: string
    gscSiteUrl?: string
    wpSiteUrl?: string
    brandProfile?: Partial<SeoBrandProfile>
    isDefault?: boolean
  },
): Promise<SeoSiteRecord> {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) throw new HTTPException(400, { message: 'Tên website là bắt buộc' })

  let slug: string
  if (input.slug !== undefined && input.slug.trim() !== '') {
    slug = sanitizeSiteSlug(input.slug)
    if (!slug) throw new HTTPException(400, { message: 'Slug website không hợp lệ' })
    const dupSlug = await env.DB.prepare('SELECT id FROM seo_sites WHERE slug = ? LIMIT 1').bind(slug).first()
    if (dupSlug) throw new HTTPException(409, { message: `Slug "${slug}" đã tồn tại` })
  } else {
    slug = await findAvailableAutoSlug(env.DB, sanitizeSiteSlug(name) || 'site')
  }

  const gscSiteUrl = typeof input.gscSiteUrl === 'string' ? input.gscSiteUrl.trim() : ''
  await ensureUniqueGscSiteUrl(env.DB, gscSiteUrl)

  const wpSiteUrl = typeof input.wpSiteUrl === 'string'
    ? normalizeOptionalHttpUrl(input.wpSiteUrl, 'WordPress site URL')
    : ''

  const fallbackUrl = wpSiteUrl || gscSiteUrl
  const brandInput = input.brandProfile ? mergeDefinedBrandProfile({} as SeoBrandProfile, input.brandProfile) : {}
  if (typeof brandInput.brandName !== 'string' || !brandInput.brandName.trim()) {
    brandInput.brandName = name
  }
  const brandProfile = parseBrandProfile(brandInput, fallbackUrl)

  let shouldBeDefault = input.isDefault === true
  if (input.isDefault === undefined) {
    const existingDefault = await env.DB.prepare(
      "SELECT id FROM seo_sites WHERE status = 'ACTIVE' AND is_default = 1 LIMIT 1",
    ).first()
    shouldBeDefault = !existingDefault
  }

  const timestamp = nowIso()
  const statements = []
  if (shouldBeDefault) {
    statements.push(
      env.DB.prepare('UPDATE seo_sites SET is_default = 0, updated_at = ? WHERE is_default = 1').bind(timestamp),
    )
  }
  statements.push(
    env.DB.prepare(`
      INSERT INTO seo_sites (
        slug, name, gsc_site_url, wp_site_url, wp_username,
        encrypted_wp_credentials, wp_status, brand_profile_json,
        is_default, status, created_by, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, '', NULL, 'DISCONNECTED', ?, ?, 'ACTIVE', ?, ?, ?)
      RETURNING ${SITE_PUBLIC_COLUMNS}
    `).bind(
      slug,
      name,
      gscSiteUrl,
      wpSiteUrl,
      json(brandProfile),
      shouldBeDefault ? 1 : 0,
      userId,
      timestamp,
      timestamp,
    ),
  )

  try {
    const batchResults = await env.DB.batch<Record<string, unknown>>(statements)
    const insertedRow = batchResults[batchResults.length - 1]?.results?.[0]
    if (!insertedRow) throw new Error('Không thể tạo website SEO')
    return mapSiteRow(insertedRow)
  } catch (error) {
    mapSiteConstraintError(error)
  }
}

export async function updateSeoSite(
  env: CloudflareEnv,
  siteId: number,
  patch: {
    name?: string
    slug?: string
    gscSiteUrl?: string
    wpSiteUrl?: string
    brandProfile?: Partial<SeoBrandProfile>
    isDefault?: boolean
    status?: 'ACTIVE' | 'ARCHIVED'
  },
): Promise<SeoSiteRecord> {
  const existing = await getSeoSiteById(env.DB, siteId)
  if (!existing) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  let nextName = existing.name
  if (patch.name !== undefined) {
    nextName = patch.name.trim()
    if (!nextName) throw new HTTPException(400, { message: 'Tên website không được để trống' })
  }

  let nextSlug = existing.slug
  if (patch.slug !== undefined) {
    nextSlug = sanitizeSiteSlug(patch.slug)
    if (!nextSlug) throw new HTTPException(400, { message: 'Slug website không hợp lệ' })
    if (nextSlug !== existing.slug) {
      const dupSlug = await env.DB.prepare('SELECT id FROM seo_sites WHERE slug = ? AND id != ? LIMIT 1')
        .bind(nextSlug, siteId)
        .first()
      if (dupSlug) throw new HTTPException(409, { message: `Slug "${nextSlug}" đã tồn tại` })
    }
  }

  let nextStatus: 'ACTIVE' | 'ARCHIVED' = existing.status
  if (patch.status !== undefined) {
    if (patch.status !== 'ACTIVE' && patch.status !== 'ARCHIVED') {
      throw new HTTPException(400, { message: 'Trạng thái website không hợp lệ' })
    }
    nextStatus = patch.status
  }

  if (nextStatus === 'ARCHIVED' && patch.isDefault === true) {
    throw new HTTPException(400, { message: 'Website đã lưu trữ không thể đặt làm mặc định' })
  }
  if (existing.isDefault && patch.isDefault === false && nextStatus !== 'ARCHIVED') {
    throw new HTTPException(400, {
      message: 'Không thể tắt mặc định của website đang là mặc định. Hãy đặt một website khác làm mặc định.',
    })
  }

  const nextGscSiteUrl = patch.gscSiteUrl !== undefined ? patch.gscSiteUrl.trim() : existing.gscSiteUrl
  if (nextStatus === 'ACTIVE' && nextGscSiteUrl) {
    await ensureUniqueGscSiteUrl(env.DB, nextGscSiteUrl, siteId)
  }

  const nextWpSiteUrl = patch.wpSiteUrl !== undefined
    ? normalizeOptionalHttpUrl(patch.wpSiteUrl, 'WordPress site URL')
    : existing.wpSiteUrl
  const wpSiteUrlChanged = patch.wpSiteUrl !== undefined && nextWpSiteUrl !== existing.wpSiteUrl

  const fallbackUrl = nextWpSiteUrl || nextGscSiteUrl
  const nextBrandProfile = patch.brandProfile
    ? parseBrandProfile(mergeDefinedBrandProfile(existing.brandProfile, patch.brandProfile), fallbackUrl)
    : parseBrandProfile(existing.brandProfile, fallbackUrl)

  const nextIsDefault = nextStatus === 'ARCHIVED'
    ? false
    : patch.isDefault !== undefined
      ? patch.isDefault
      : existing.isDefault

  const timestamp = nowIso()
  const statements = []
  if (nextIsDefault) {
    statements.push(
      env.DB.prepare('UPDATE seo_sites SET is_default = 0, updated_at = ? WHERE id != ? AND is_default = 1')
        .bind(timestamp, siteId),
    )
  }
  const wpConnectionResetSql = wpSiteUrlChanged
    ? `,
          wp_status = 'DISCONNECTED',
          wp_username = '',
          encrypted_wp_credentials = NULL,
          wc_status = 'DISCONNECTED',
          encrypted_wc_credentials = NULL`
    : ''
  const updateIndex = statements.length
  statements.push(
    env.DB.prepare(`
      UPDATE seo_sites
      SET slug = ?,
          name = ?,
          gsc_site_url = ?,
          wp_site_url = ?,
          brand_profile_json = ?,
          is_default = ?,
          status = ?,
          updated_at = ?${wpConnectionResetSql}
      WHERE id = ?
      RETURNING ${SITE_PUBLIC_COLUMNS}
    `).bind(
      nextSlug,
      nextName,
      nextGscSiteUrl,
      nextWpSiteUrl,
      json(nextBrandProfile),
      nextIsDefault ? 1 : 0,
      nextStatus,
      timestamp,
      siteId,
    ),
  )

  if (nextStatus === 'ARCHIVED' && existing.isDefault) {
    statements.push(
      env.DB.prepare(`
        UPDATE seo_sites
        SET is_default = 1, updated_at = ?
        WHERE id = (
          SELECT id FROM seo_sites WHERE status = 'ACTIVE' AND id != ? ORDER BY is_default DESC, id ASC LIMIT 1
        )
          AND NOT EXISTS (SELECT 1 FROM seo_sites WHERE status = 'ACTIVE' AND is_default = 1)
      `).bind(timestamp, siteId),
    )
  }

  try {
    const batchResults = await env.DB.batch<Record<string, unknown>>(statements)
    const updatedRow = batchResults[updateIndex]?.results?.[0]
    if (!updatedRow) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
    return mapSiteRow(updatedRow)
  } catch (error) {
    mapSiteConstraintError(error)
  }
}

export async function saveSiteWordPressCredentials(
  env: CloudflareEnv,
  siteId: number,
  creds: SiteWordPressCredentials,
): Promise<SeoSiteRecord> {
  const existing = await getSeoSiteById(env.DB, siteId)
  if (!existing) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  const siteUrl = typeof creds.siteUrl === 'string'
    ? normalizeOptionalHttpUrl(creds.siteUrl, 'WordPress site URL')
    : ''
  if (!siteUrl) throw new HTTPException(400, { message: 'WordPress site URL là bắt buộc' })

  const username = typeof creds.username === 'string' ? creds.username.trim() : ''
  const applicationPassword = typeof creds.applicationPassword === 'string' ? creds.applicationPassword.trim() : ''
  if (!username || !applicationPassword) {
    throw new HTTPException(400, { message: 'Username và Application Password WordPress là bắt buộc' })
  }

  const encrypted = await encryptCredentials(env, {
    siteUrl,
    username,
    applicationPassword,
  })
  const timestamp = nowIso()

  const row = await env.DB.prepare(`
    UPDATE seo_sites
    SET wp_site_url = ?,
        wp_username = ?,
        encrypted_wp_credentials = ?,
        wp_status = 'CONNECTED',
        updated_at = ?
    WHERE id = ?
    RETURNING ${SITE_PUBLIC_COLUMNS}
  `).bind(siteUrl, username, encrypted, timestamp, siteId).first<Record<string, unknown>>()
  if (!row) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  return mapSiteRow(row)
}

export async function getSiteWordPressCredentials(
  env: CloudflareEnv,
  siteId: number,
): Promise<SiteWordPressCredentials | null> {
  if (!Number.isSafeInteger(siteId) || siteId <= 0) return null
  const row = await env.DB.prepare(`
    SELECT wp_site_url, wp_username, encrypted_wp_credentials, wp_status
    FROM seo_sites
    WHERE id = ?
    LIMIT 1
  `).bind(siteId).first<{
    wp_site_url: string
    wp_username: string
    encrypted_wp_credentials: string | null
    wp_status: string
  }>()
  if (!row || row.wp_status !== 'CONNECTED' || !row.encrypted_wp_credentials) return null

  const decrypted = await decryptCredentials<Partial<SiteWordPressCredentials>>(env, row.encrypted_wp_credentials)
  const siteUrl = (decrypted.siteUrl || row.wp_site_url || '').trim()
  const username = (decrypted.username || row.wp_username || '').trim()
  const applicationPassword = typeof decrypted.applicationPassword === 'string'
    ? decrypted.applicationPassword.trim()
    : ''
  if (!siteUrl || !username || !applicationPassword) return null

  return {
    siteUrl,
    username,
    applicationPassword,
  }
}

export async function saveSiteWooCommerceCredentials(
  env: CloudflareEnv,
  siteId: number,
  creds: { consumerKey: string; consumerSecret: string; siteUrl?: string },
): Promise<SeoSiteRecord> {
  const existing = await getSeoSiteById(env.DB, siteId)
  if (!existing) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  const rawSiteUrl = typeof creds.siteUrl === 'string' && creds.siteUrl.trim()
    ? creds.siteUrl.trim()
    : existing.wpSiteUrl
  const siteUrl = rawSiteUrl ? normalizeOptionalHttpUrl(rawSiteUrl, 'WooCommerce site URL') : ''
  if (!siteUrl) {
    throw new HTTPException(400, { message: 'Website chưa có WordPress site URL' })
  }

  const consumerKey = typeof creds.consumerKey === 'string' ? creds.consumerKey.trim() : ''
  const consumerSecret = typeof creds.consumerSecret === 'string' ? creds.consumerSecret.trim() : ''
  if (!consumerKey || !consumerSecret) {
    throw new HTTPException(400, { message: 'Consumer Key và Consumer Secret WooCommerce là bắt buộc' })
  }

  const encrypted = await encryptCredentials(env, {
    siteUrl,
    consumerKey,
    consumerSecret,
  })
  const timestamp = nowIso()

  const row = await env.DB.prepare(`
    UPDATE seo_sites
    SET encrypted_wc_credentials = ?,
        wc_status = 'CONNECTED',
        updated_at = ?
    WHERE id = ?
    RETURNING ${SITE_PUBLIC_COLUMNS}
  `).bind(encrypted, timestamp, siteId).first<Record<string, unknown>>()
  if (!row) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  return mapSiteRow(row)
}

export async function getSiteWooCommerceCredentials(
  env: CloudflareEnv,
  siteId: number,
): Promise<SiteWooCommerceCredentials | null> {
  if (!Number.isSafeInteger(siteId) || siteId <= 0) return null
  const row = await env.DB.prepare(`
    SELECT wp_site_url, encrypted_wc_credentials, wc_status
    FROM seo_sites
    WHERE id = ?
    LIMIT 1
  `).bind(siteId).first<{
    wp_site_url: string
    encrypted_wc_credentials: string | null
    wc_status: string
  }>()
  if (!row || row.wc_status !== 'CONNECTED' || !row.encrypted_wc_credentials) return null

  const decrypted = await decryptCredentials<Partial<SiteWooCommerceCredentials>>(env, row.encrypted_wc_credentials)
  const siteUrl = (decrypted.siteUrl || row.wp_site_url || '').trim()
  const consumerKey = typeof decrypted.consumerKey === 'string' ? decrypted.consumerKey.trim() : ''
  const consumerSecret = typeof decrypted.consumerSecret === 'string' ? decrypted.consumerSecret.trim() : ''
  if (!siteUrl || !consumerKey || !consumerSecret) return null

  return {
    siteUrl,
    consumerKey,
    consumerSecret,
  }
}

export async function syncSiteGscJobs(
  db: D1Database,
  siteId: number,
  gscSiteUrl: string,
  includeUnattached = false,
): Promise<void> {
  const jobs = await db.prepare(`
    SELECT id, job_config
    FROM automation_jobs
    WHERE job_type = 'SEO_GSC_OPTIMIZATION'
      AND (site_id = ? OR (? = 1 AND site_id IS NULL))
  `).bind(siteId, includeUnattached ? 1 : 0).all<{ id: number; job_config: string }>()

  if (jobs.results.length === 0) return

  const ts = nowIso()
  await db.batch(
    jobs.results.map((job) => {
      const cfg = asPlainRecord(job.job_config)
      return db.prepare(`
        UPDATE automation_jobs
        SET job_config = ?, updated_at = ?
        WHERE id = ?
      `).bind(json({ ...cfg, siteId, siteUrl: gscSiteUrl }), ts, job.id)
    }),
  )
}
