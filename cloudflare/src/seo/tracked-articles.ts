import { nowIso } from '../lib/db'
import { normalizeSeoUrl } from './guardrails'
import type { WordPressSeoAdapter } from './wp-adapter'

async function resolveTrackedArticleSiteId(
  db: D1Database,
  siteId?: number | null,
): Promise<number | null> {
  if (siteId !== undefined) return siteId
  const row = await db.prepare(`
    SELECT id
    FROM seo_sites
    ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END ASC, is_default DESC, id ASC
    LIMIT 1
  `).first<{ id: number }>()
  return row?.id ?? null
}

export type TrackedArticleWpStatus = 'draft' | 'future' | 'publish' | 'trash'

export async function recordTrackedArticle(
  db: D1Database,
  input: {
    siteId?: number | null
    executionId: number | null
    wpPostId: number
    url: string
    title: string
    focusKeyword: string | null
    wpStatus: TrackedArticleWpStatus
  },
): Promise<void> {
  const ts = nowIso()
  let normalized = input.url
  if (input.wpStatus === 'publish') {
    try {
      normalized = normalizeSeoUrl(input.url)
    } catch {
      normalized = input.url
    }
  }

  const effectiveSiteId = await resolveTrackedArticleSiteId(db, input.siteId)
  if (effectiveSiteId !== null) {
    await db.prepare(`
      INSERT INTO seo_tracked_articles
        (site_id, execution_id, wp_post_id, url, title, focus_keyword, wp_status, last_synced_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(site_id, wp_post_id) DO UPDATE SET
        execution_id = COALESCE(excluded.execution_id, seo_tracked_articles.execution_id),
        url = excluded.url,
        title = excluded.title,
        focus_keyword = COALESCE(excluded.focus_keyword, seo_tracked_articles.focus_keyword),
        wp_status = excluded.wp_status,
        last_synced_at = excluded.last_synced_at
    `).bind(
      effectiveSiteId,
      input.executionId,
      input.wpPostId,
      normalized,
      input.title,
      input.focusKeyword,
      input.wpStatus,
      ts,
      ts,
    ).run()
    return
  }

  // SQLite UNIQUE(site_id, wp_post_id) treats NULL site_id values as distinct, so upsert manually when unattached to any site.
  const existing = await db.prepare(`
    SELECT id
    FROM seo_tracked_articles
    WHERE site_id IS NULL AND wp_post_id = ?
    LIMIT 1
  `).bind(input.wpPostId).first<{ id: number }>()

  if (existing) {
    await db.prepare(`
      UPDATE seo_tracked_articles
      SET execution_id = COALESCE(?, execution_id),
          url = ?,
          title = ?,
          focus_keyword = COALESCE(?, focus_keyword),
          wp_status = ?,
          last_synced_at = ?
      WHERE id = ?
    `).bind(
      input.executionId,
      normalized,
      input.title,
      input.focusKeyword,
      input.wpStatus,
      ts,
      existing.id,
    ).run()
    return
  }

  await db.prepare(`
    INSERT INTO seo_tracked_articles
      (site_id, execution_id, wp_post_id, url, title, focus_keyword, wp_status, last_synced_at, published_at)
    VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    input.executionId,
    input.wpPostId,
    normalized,
    input.title,
    input.focusKeyword,
    input.wpStatus,
    ts,
    ts,
  ).run()
}

export async function syncDraftTrackedArticles(
  db: D1Database,
  wpAdapter: WordPressSeoAdapter,
  limit = 10,
  siteId?: number,
): Promise<{ checked: number; promoted: number }> {
  const conditions = ["wp_status != 'publish'", "wp_status != 'trash'"]
  const bindings: unknown[] = []
  if (siteId !== undefined) {
    conditions.push('site_id = ?')
    bindings.push(siteId)
  }
  bindings.push(Math.min(20, Math.max(1, limit)))

  const rows = await db.prepare(`
    SELECT id, site_id, wp_post_id, url, title
    FROM seo_tracked_articles
    WHERE ${conditions.join(' AND ')}
    ORDER BY COALESCE(last_synced_at, published_at) ASC, id ASC
    LIMIT ?
  `).bind(...bindings).all<{ id: number; site_id: number | null; wp_post_id: number; url: string; title: string }>()

  let checked = 0
  let promoted = 0
  for (const row of rows.results) {
    checked += 1
    try {
      const live = await wpAdapter.resolvePostStatusById(row.wp_post_id)
      const ts = nowIso()
      if (!live) {
        await db.prepare(`UPDATE seo_tracked_articles SET last_synced_at = ? WHERE id = ?`).bind(ts, row.id).run()
        continue
      }
      if (live.status === 'publish') {
        let normalizedUrl = live.link
        try {
          normalizedUrl = normalizeSeoUrl(live.link)
        } catch {
          normalizedUrl = live.link
        }
        await db.prepare(`
          UPDATE seo_tracked_articles
          SET url = ?, title = COALESCE(NULLIF(?, ''), title), wp_status = 'publish', last_synced_at = ?, published_at = ?
          WHERE id = ?
        `).bind(normalizedUrl, live.title, ts, ts, row.id).run()
        if (row.site_id !== null) {
          await db.prepare(`
            UPDATE seo_article_drafts
            SET wp_status = 'publish', wp_url = ?, updated_at = ?
            WHERE site_id = ? AND wp_post_id = ? AND status = 'PUBLISHED' AND COALESCE(wp_status, '') != 'publish'
          `).bind(normalizedUrl, ts, row.site_id, row.wp_post_id).run()
        }
        promoted += 1
      } else {
        const nextStatus: TrackedArticleWpStatus =
          live.status === 'trash' ? 'trash' : live.status === 'future' ? 'future' : 'draft'
        await db.prepare(`
          UPDATE seo_tracked_articles SET wp_status = ?, last_synced_at = ? WHERE id = ?
        `).bind(nextStatus, ts, row.id).run()
        if (row.site_id !== null && (nextStatus === 'future' || nextStatus === 'draft')) {
          await db.prepare(`
            UPDATE seo_article_drafts
            SET wp_status = ?, updated_at = ?
            WHERE site_id = ? AND wp_post_id = ? AND status = 'PUBLISHED' AND COALESCE(wp_status, '') != ?
          `).bind(nextStatus, ts, row.site_id, row.wp_post_id, nextStatus).run()
        }
      }
    } catch {
      // non-blocking per article so one WP error never aborts GSC sync
    }
  }

  return { checked, promoted }
}
