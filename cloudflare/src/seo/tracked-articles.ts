import { nowIso } from '../db'
import { normalizeSeoUrl } from './guardrails'
import type { WordPressSeoAdapter } from './wp-adapter'

export async function recordTrackedArticle(
  db: D1Database,
  input: {
    executionId: number | null
    wpPostId: number
    url: string
    title: string
    focusKeyword: string | null
    wpStatus: 'draft' | 'publish' | 'trash'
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
  await db.prepare(`
    INSERT INTO seo_tracked_articles
      (execution_id, wp_post_id, url, title, focus_keyword, wp_status, last_synced_at, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(wp_post_id) DO UPDATE SET
      execution_id = COALESCE(excluded.execution_id, seo_tracked_articles.execution_id),
      url = excluded.url,
      title = excluded.title,
      focus_keyword = COALESCE(excluded.focus_keyword, seo_tracked_articles.focus_keyword),
      wp_status = excluded.wp_status,
      last_synced_at = excluded.last_synced_at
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
): Promise<{ checked: number; promoted: number }> {
  const rows = await db.prepare(`
    SELECT id, wp_post_id, url, title
    FROM seo_tracked_articles
    WHERE wp_status != 'publish' AND wp_status != 'trash'
    ORDER BY COALESCE(last_synced_at, published_at) ASC, id ASC
    LIMIT ?
  `).bind(Math.min(20, Math.max(1, limit))).all<{ id: number; wp_post_id: number; url: string; title: string }>()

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
        promoted += 1
      } else {
        const nextStatus = live.status === 'trash' ? 'trash' : 'draft'
        await db.prepare(`
          UPDATE seo_tracked_articles SET wp_status = ?, last_synced_at = ? WHERE id = ?
        `).bind(nextStatus, ts, row.id).run()
      }
    } catch {
      // non-blocking per article so one WP error never aborts GSC sync
    }
  }

  return { checked, promoted }
}
