import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../../lib/auth'
import { parseId, serializeRows } from '../../lib/db'
import { rollbackHistoryRecord } from '../apply'
import {
  resolveTargetSite,
  resolveWordPressAdapterForSiteId,
  siteScopeClause,
} from './helpers'

export const seoHistoryRoutes = new Hono<AppEnv>()

seoHistoryRoutes.get('/history', async (context) => {
  const site = await resolveTargetSite(context.env, context.get('user').id, context.req.query('siteId'))
  const historySiteScope = siteScopeClause('COALESCE(h.site_id, t.site_id, r.site_id)', site)
  const rows = await context.env.DB.prepare(`
    SELECT h.*
    FROM seo_optimization_history h
    LEFT JOIN seo_url_tasks t ON t.id = h.task_id
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE ${historySiteScope.sql}
    ORDER BY h.applied_at DESC, h.id DESC
    LIMIT 100
  `).bind(...historySiteScope.bindings).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

seoHistoryRoutes.post('/history/:id/rollback', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid history id' })
  const historyMeta = await context.env.DB.prepare(`
    SELECT h.id, COALESCE(h.site_id, t.site_id, r.site_id) AS site_id
    FROM seo_optimization_history h
    LEFT JOIN seo_url_tasks t ON t.id = h.task_id
    LEFT JOIN seo_optimization_runs r ON r.id = t.run_id
    WHERE h.id = ?
  `).bind(id).first<{ id: number; site_id: number | null }>()
  if (!historyMeta) throw new HTTPException(404, { message: 'Không tìm thấy bản ghi lịch sử tối ưu' })

  const wpAdapter = await resolveWordPressAdapterForSiteId(context.env, historyMeta.site_id)
  const result = await rollbackHistoryRecord(context.env, wpAdapter, id, context.get('user').id)
  return context.json(result)
})

seoHistoryRoutes.get('/tracked-articles', async (context) => {
  const site = await resolveTargetSite(context.env, context.get('user').id, context.req.query('siteId'))
  const articleSiteScope = siteScopeClause('a.site_id', site)
  const snapshotSiteScope = siteScopeClause('s2.site_id', site)
  const rows = await context.env.DB.prepare(`
    SELECT
      a.id, a.site_id, a.execution_id, a.wp_post_id, a.url, a.title, a.focus_keyword,
      a.wp_status, a.last_synced_at, a.published_at,
      s.clicks, s.impressions, s.ctr, s.position, s.period_end_date
    FROM seo_tracked_articles a
    LEFT JOIN gsc_url_snapshots s
      ON s.id = (
        SELECT s2.id FROM gsc_url_snapshots s2
        WHERE s2.url = a.url
          AND ${snapshotSiteScope.sql}
        ORDER BY s2.period_end_date DESC, s2.id DESC
        LIMIT 1
      )
    WHERE ${articleSiteScope.sql}
    ORDER BY a.published_at DESC, a.id DESC
    LIMIT 100
  `).bind(...snapshotSiteScope.bindings, ...articleSiteScope.bindings).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})
