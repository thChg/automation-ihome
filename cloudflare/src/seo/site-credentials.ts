import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'
import { decryptCredentials, encryptCredentials } from '../integrations/service'
import type { CloudflareEnv } from '../lib/types'
import {
  asPlainRecord,
  mapSiteRow,
  normalizeOptionalHttpUrl,
  SITE_PUBLIC_COLUMNS,
  type SeoSiteRecord,
  type SiteWooCommerceCredentials,
  type SiteWordPressCredentials,
} from './site-profile'

async function findSiteById(db: D1Database, siteId: number): Promise<SeoSiteRecord | null> {
  if (!Number.isSafeInteger(siteId) || siteId <= 0) return null
  const row = await db
    .prepare(`SELECT ${SITE_PUBLIC_COLUMNS} FROM seo_sites WHERE id = ? LIMIT 1`)
    .bind(siteId)
    .first<Record<string, unknown>>()
  return row ? mapSiteRow(row) : null
}

export async function saveSiteWordPressCredentials(
  env: CloudflareEnv,
  siteId: number,
  creds: SiteWordPressCredentials,
): Promise<SeoSiteRecord> {
  const existing = await findSiteById(env.DB, siteId)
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
  const existing = await findSiteById(env.DB, siteId)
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
