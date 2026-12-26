import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../../lib/auth'
import { nowIso, parseId } from '../../lib/db'
import { readJson, requiredString } from '../../lib/http'
import {
  listWooCommerceCategories,
  verifyWooCommerceConnection,
} from '../../products/wc-client'
import { expireStaleSeoRuns } from '../run-lock'
import {
  createSeoSite,
  ensureDefaultSeoSite,
  getSeoSiteById,
  getSiteWooCommerceCredentials,
  getSiteWordPressCredentials,
  listSeoSites,
  saveSiteWooCommerceCredentials,
  saveSiteWordPressCredentials,
  syncSiteGscJobs,
  updateSeoSite,
  type SeoBrandProfile,
} from '../sites'
import { verifyWordPressConnection } from '../wp-adapter'
import { listWordPressCategories } from '../wp-publisher'
import { assertSiteCanArchive, ensureSeoJobForSite } from './helpers'

export const seoSiteRoutes = new Hono<AppEnv>()

seoSiteRoutes.get('/sites', async (context) => {
  let sites = await listSeoSites(context.env.DB)
  if (sites.length === 0) {
    const hasAnySiteRow = await context.env.DB.prepare('SELECT 1 AS present FROM seo_sites LIMIT 1').first()
    if (!hasAnySiteRow) {
      const hasLegacy = await context.env.DB.prepare(`
        SELECT 1 AS present
        WHERE EXISTS (SELECT 1 FROM automation_integrations WHERE integration_type IN ('WORDPRESS', 'GOOGLE'))
           OR EXISTS (SELECT 1 FROM automation_jobs WHERE job_type IN ('SEO_GSC_OPTIMIZATION', 'SEO_ARTICLE_GENERATION'))
           OR EXISTS (SELECT 1 FROM seo_optimization_runs)
           OR EXISTS (SELECT 1 FROM seo_tracked_articles)
      `).first()
      if (hasLegacy) {
        await ensureDefaultSeoSite(context.env, context.get('user').id)
        sites = await listSeoSites(context.env.DB)
      }
    }
  }

  if (sites.length === 0) {
    return context.json([])
  }

  await expireStaleSeoRuns(context.env.DB)

  const [pendingRows, activeRunRows, jobRows] = await Promise.all([
    context.env.DB.prepare(`
      SELECT COALESCE(t.site_id, r.site_id) AS resolved_site_id, COUNT(*) AS cnt
      FROM seo_url_tasks t
      LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
      WHERE t.status IN ('PENDING_APPROVAL', 'NEEDS_REVIEW', 'DRY_RUN_READY')
      GROUP BY COALESCE(t.site_id, r.site_id)
    `).all<{ resolved_site_id: number | null; cnt: number }>(),
    context.env.DB.prepare(`
      SELECT id, site_id
      FROM seo_optimization_runs
      WHERE status = 'RUNNING'
      ORDER BY id DESC
    `).all<{ id: number; site_id: number | null }>(),
    context.env.DB.prepare(`
      SELECT site_id, next_execution_at
      FROM automation_jobs
      WHERE job_type = 'SEO_GSC_OPTIMIZATION' AND status = 'ACTIVE'
      ORDER BY id ASC
    `).all<{ site_id: number | null; next_execution_at: string }>(),
  ])

  const pendingBySite = new Map<number | null, number>()
  for (const row of pendingRows.results) {
    pendingBySite.set(row.resolved_site_id ?? null, Number(row.cnt || 0))
  }

  const enriched = sites.map((site) => {
    const pendingReviewCount =
      (pendingBySite.get(site.id) ?? 0) + (site.isDefault ? (pendingBySite.get(null) ?? 0) : 0)
    const activeRun = activeRunRows.results.find(
      (r) => r.site_id === site.id || (site.isDefault && r.site_id === null),
    )
    const job = jobRows.results.find(
      (j) => j.site_id === site.id || (site.isDefault && j.site_id === null),
    )
    return {
      ...site,
      pendingReviewCount,
      activeRunId: activeRun?.id ?? null,
      nextExecutionAt: job?.next_execution_at ?? null,
    }
  })

  return context.json(enriched)
})

seoSiteRoutes.post('/sites', async (context) => {
  const body = await readJson(context)
  const name = requiredString(body.name, 'name')

  if (body.slug !== undefined && typeof body.slug !== 'string') {
    throw new HTTPException(400, { message: 'slug phải là chuỗi' })
  }
  if (body.gscSiteUrl !== undefined && typeof body.gscSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'gscSiteUrl phải là chuỗi' })
  }
  if (body.wpSiteUrl !== undefined && typeof body.wpSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'wpSiteUrl phải là chuỗi' })
  }
  if (body.brandProfile !== undefined && (!body.brandProfile || typeof body.brandProfile !== 'object' || Array.isArray(body.brandProfile))) {
    throw new HTTPException(400, { message: 'brandProfile phải là object' })
  }
  if (body.isDefault !== undefined && typeof body.isDefault !== 'boolean') {
    throw new HTTPException(400, { message: 'isDefault phải là boolean' })
  }

  const userId = context.get('user').id
  const site = await createSeoSite(context.env, userId, {
    name,
    slug: typeof body.slug === 'string' ? body.slug : undefined,
    gscSiteUrl: typeof body.gscSiteUrl === 'string' ? body.gscSiteUrl : undefined,
    wpSiteUrl: typeof body.wpSiteUrl === 'string' ? body.wpSiteUrl : undefined,
    brandProfile: body.brandProfile as Partial<SeoBrandProfile> | undefined,
    isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
  })
  const job = await ensureSeoJobForSite(context.env, site.id, userId)

  return context.json(
    {
      ...site,
      pendingReviewCount: 0,
      activeRunId: null,
      nextExecutionAt: job.next_execution_at,
    },
    201,
  )
})

seoSiteRoutes.patch('/sites/:siteId', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const existing = await getSeoSiteById(context.env.DB, siteId)
  if (!existing) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  const body = await readJson(context)
  if (body.name !== undefined && typeof body.name !== 'string') {
    throw new HTTPException(400, { message: 'name phải là chuỗi' })
  }
  if (body.slug !== undefined && typeof body.slug !== 'string') {
    throw new HTTPException(400, { message: 'slug phải là chuỗi' })
  }
  if (body.gscSiteUrl !== undefined && typeof body.gscSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'gscSiteUrl phải là chuỗi' })
  }
  if (body.wpSiteUrl !== undefined && typeof body.wpSiteUrl !== 'string') {
    throw new HTTPException(400, { message: 'wpSiteUrl phải là chuỗi' })
  }
  if (body.brandProfile !== undefined && (!body.brandProfile || typeof body.brandProfile !== 'object' || Array.isArray(body.brandProfile))) {
    throw new HTTPException(400, { message: 'brandProfile phải là object' })
  }
  if (body.isDefault !== undefined && typeof body.isDefault !== 'boolean') {
    throw new HTTPException(400, { message: 'isDefault phải là boolean' })
  }
  if (body.status !== undefined && body.status !== 'ACTIVE' && body.status !== 'ARCHIVED') {
    throw new HTTPException(400, { message: 'Trạng thái website không hợp lệ' })
  }

  if (body.status === 'ARCHIVED' && existing.status !== 'ARCHIVED') {
    await assertSiteCanArchive(context.env.DB, existing)
  }

  const updated = await updateSeoSite(context.env, siteId, {
    name: typeof body.name === 'string' ? body.name : undefined,
    slug: typeof body.slug === 'string' ? body.slug : undefined,
    gscSiteUrl: typeof body.gscSiteUrl === 'string' ? body.gscSiteUrl : undefined,
    wpSiteUrl: typeof body.wpSiteUrl === 'string' ? body.wpSiteUrl : undefined,
    brandProfile: body.brandProfile as Partial<SeoBrandProfile> | undefined,
    isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
    status: body.status === 'ACTIVE' || body.status === 'ARCHIVED' ? body.status : undefined,
  })

  if (updated.gscSiteUrl !== existing.gscSiteUrl) {
    await syncSiteGscJobs(context.env.DB, siteId, updated.gscSiteUrl, updated.isDefault || existing.isDefault)
  }

  if (updated.status === 'ARCHIVED') {
    await context.env.DB.prepare(`
      UPDATE automation_jobs SET status = 'DISABLED', updated_at = ? WHERE site_id = ?
    `).bind(nowIso(), siteId).run()
  }

  return context.json(updated)
})

seoSiteRoutes.post('/sites/:siteId/wordpress', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const body = await readJson(context)
  const siteUrl = requiredString(body.siteUrl, 'siteUrl')
  const username = requiredString(body.username, 'username')
  const applicationPassword = requiredString(body.applicationPassword, 'applicationPassword')

  await verifyWordPressConnection({ siteUrl, username, applicationPassword })

  const saved = await saveSiteWordPressCredentials(context.env, siteId, {
    siteUrl,
    username,
    applicationPassword,
  })
  return context.json(saved)
})

seoSiteRoutes.post('/sites/:siteId/woocommerce', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const body = await readJson(context)
  const consumerKey = requiredString(body.consumerKey, 'consumerKey')
  const consumerSecret = requiredString(body.consumerSecret, 'consumerSecret')
  const rawSiteUrl = typeof body.siteUrl === 'string' && body.siteUrl.trim()
    ? body.siteUrl.trim()
    : site.wpSiteUrl
  if (!rawSiteUrl) {
    throw new HTTPException(400, { message: 'Website chưa cấu hình WordPress site URL' })
  }

  const categories = await verifyWooCommerceConnection({
    siteUrl: rawSiteUrl,
    consumerKey,
    consumerSecret,
  })

  const saved = await saveSiteWooCommerceCredentials(context.env, siteId, {
    siteUrl: rawSiteUrl,
    consumerKey,
    consumerSecret,
  })
  return context.json({
    ...saved,
    categories,
  })
})

seoSiteRoutes.get('/sites/:siteId/woocommerce/categories', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const creds = await getSiteWooCommerceCredentials(context.env, siteId)
  if (!creds) {
    throw new HTTPException(400, { message: 'Website chưa kết nối WooCommerce REST API' })
  }

  const categories = await listWooCommerceCategories(creds)
  return context.json({ categories })
})

seoSiteRoutes.get('/sites/:siteId/wordpress/categories', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })
  }

  const creds = await getSiteWordPressCredentials(context.env, siteId)
  if (!creds) {
    throw new HTTPException(400, { message: 'Website chưa kết nối WordPress' })
  }

  const categories = await listWordPressCategories(creds)
  return context.json({ categories })
})

seoSiteRoutes.delete('/sites/:siteId', async (context) => {
  const siteId = parseId(context.req.param('siteId'))
  if (!siteId) throw new HTTPException(400, { message: 'Invalid siteId' })

  const site = await getSeoSiteById(context.env.DB, siteId)
  if (!site) throw new HTTPException(404, { message: 'Không tìm thấy website SEO' })

  if (site.status === 'ARCHIVED') {
    await context.env.DB.prepare(`
      UPDATE automation_jobs SET status = 'DISABLED', updated_at = ? WHERE site_id = ? AND status != 'DISABLED'
    `).bind(nowIso(), siteId).run()
    return context.json(site)
  }

  await assertSiteCanArchive(context.env.DB, site)

  const archived = await updateSeoSite(context.env, siteId, { status: 'ARCHIVED' })
  await context.env.DB.prepare(`
    UPDATE automation_jobs SET status = 'DISABLED', updated_at = ? WHERE site_id = ?
  `).bind(nowIso(), siteId).run()

  return context.json(archived)
})
