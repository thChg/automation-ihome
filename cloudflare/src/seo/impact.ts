import { aggregateGscPageMetricsByNormalizedUrl, evaluateImpactStatus, fetchGscPageMetrics } from './gsc'
import { normalizeSeoUrl } from './guardrails'

function formatUtcIsoDate(date: Date): string {
  const yyyy = date.getUTCFullYear()
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(date.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export async function evaluatePending28DayImpacts(
  db: D1Database,
  accessToken: string,
  siteUrl: string,
  now = new Date(),
  fetchPagesFn: typeof fetchGscPageMetrics = fetchGscPageMetrics,
  siteId?: number,
): Promise<{ evaluated: number; improved: number; declined: number; noChange: number }> {
  const cutoffIso = new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000).toISOString()
  const conditions = [
    'is_rolled_back = 0',
    'impact_evaluated_at IS NULL',
    'applied_at <= ?',
  ]
  const bindings: unknown[] = [cutoffIso]
  if (siteId !== undefined) {
    conditions.push('site_id = ?')
    bindings.push(siteId)
  }

  const rows = await db.prepare(`
    SELECT id, url, applied_at, baseline_clicks, baseline_impressions, baseline_ctr, baseline_position
    FROM seo_optimization_history
    WHERE ${conditions.join(' AND ')}
    ORDER BY applied_at ASC
    LIMIT 30
  `).bind(...bindings).all<{
    id: number
    url: string
    applied_at: string
    baseline_clicks: number
    baseline_impressions: number
    baseline_ctr: number
    baseline_position: number
  }>()

  let evaluated = 0
  let improved = 0
  let declined = 0
  let noChange = 0
  const maxEnd = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)

  for (const row of rows.results) {
    const appliedDate = new Date(row.applied_at)
    const startDate = new Date(appliedDate.getTime() + 1 * 24 * 60 * 60 * 1000)
    const idealEnd = new Date(appliedDate.getTime() + 28 * 24 * 60 * 60 * 1000)
    const endDate = idealEnd < maxEnd ? idealEnd : maxEnd
    if (endDate <= startDate) continue

    const gscRows = aggregateGscPageMetricsByNormalizedUrl(
      await fetchPagesFn(
        accessToken,
        siteUrl,
        formatUtcIsoDate(startDate),
        formatUtcIsoDate(endDate),
        row.url,
      ),
    )
    const matched = gscRows.find((r) => {
      try {
        return normalizeSeoUrl(r.url) === normalizeSeoUrl(row.url)
      } catch {
        return r.url === row.url
      }
    }) || gscRows[0]

    const post28d = matched
      ? { clicks: matched.clicks, impressions: matched.impressions, ctr: matched.ctr, position: matched.position }
      : { clicks: 0, impressions: 0, ctr: 0, position: 0 }

    const status = evaluateImpactStatus(
      {
        clicks: Number(row.baseline_clicks || 0),
        impressions: Number(row.baseline_impressions || 0),
        ctr: Number(row.baseline_ctr || 0),
        position: Number(row.baseline_position || 0),
      },
      post28d,
    )

    await db.prepare(`
      UPDATE seo_optimization_history
      SET post_28d_clicks = ?, post_28d_impressions = ?, post_28d_ctr = ?, post_28d_position = ?,
          impact_status = ?, impact_evaluated_at = ?
      WHERE id = ?
    `).bind(
      post28d.clicks,
      post28d.impressions,
      post28d.ctr,
      post28d.position,
      status,
      now.toISOString(),
      row.id,
    ).run()

    evaluated += 1
    if (status === 'IMPROVED') improved += 1
    else if (status === 'DECLINED') declined += 1
    else noChange += 1
  }

  return { evaluated, improved, declined, noChange }
}
