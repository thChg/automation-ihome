import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'

export type NotificationCategory = 'PRICE_ALERT' | 'SYSTEM'
export type NotificationSeverity = 'INFO' | 'WARNING' | 'CRITICAL'

export interface SystemNotificationRecord {
  id: number
  siteId: number | null
  category: NotificationCategory
  severity: NotificationSeverity
  title: string
  message: string
  metadata: Record<string, unknown>
  actionUrl: string
  isRead: boolean
  createdAt: string
  readAt: string | null
}

interface NotificationDbRow {
  id: number
  site_id: number | null
  category: string
  severity: string
  title: string
  message: string
  metadata_json: string
  action_url: string
  is_read: number
  created_at: string
  read_at: string | null
}

function safeParseObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // ignore malformed json
  }
  return {}
}

function mapNotificationRow(row: NotificationDbRow): SystemNotificationRecord {
  const category: NotificationCategory = row.category === 'SYSTEM' ? 'SYSTEM' : 'PRICE_ALERT'
  const severity: NotificationSeverity =
    row.severity === 'CRITICAL' ? 'CRITICAL' : row.severity === 'INFO' ? 'INFO' : 'WARNING'
  return {
    id: Number(row.id),
    siteId: row.site_id === null ? null : Number(row.site_id),
    category,
    severity,
    title: row.title,
    message: row.message,
    metadata: safeParseObject(row.metadata_json),
    actionUrl: row.action_url,
    isRead: Number(row.is_read) === 1,
    createdAt: row.created_at,
    readAt: row.read_at,
  }
}

function formatVndSimple(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}₫`
}

function vnDateYmd(date: Date): string {
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000)
  return shifted.toISOString().slice(0, 10)
}

export async function evaluateAndCreatePriceAlert(
  db: D1Database,
  params: {
    siteId: number
    trackedProductId: number
    productName: string
    ownRegularPrice: number | null
    ownSalePrice: number | null
    marketMinPrice: number | null
    lowestCompetitorName?: string | null
    thresholdPct: number
    thresholdVnd: number
    now?: Date
  },
): Promise<{ created: boolean; notificationId?: number }> {
  const ownEffectivePrice = params.ownSalePrice ?? params.ownRegularPrice
  const marketMinPrice = params.marketMinPrice
  if (!ownEffectivePrice || ownEffectivePrice <= 0 || !marketMinPrice || marketMinPrice <= 0) {
    return { created: false }
  }

  const diffVnd = ownEffectivePrice - marketMinPrice
  if (diffVnd <= 0) return { created: false }

  const diffPct = Number(((diffVnd / marketMinPrice) * 100).toFixed(1))
  const meetsPct = params.thresholdPct > 0 && diffPct >= params.thresholdPct
  const meetsVnd = params.thresholdVnd > 0 && diffVnd >= params.thresholdVnd
  if (!meetsPct && !meetsVnd) {
    return { created: false }
  }

  const now = params.now ?? new Date()
  const dedupeKey = `price-alert:${params.trackedProductId}:${vnDateYmd(now)}:${Math.round(marketMinPrice)}`
  const severity: NotificationSeverity = diffPct >= 15 ? 'CRITICAL' : 'WARNING'
  const compLabel = params.lowestCompetitorName?.trim()
    ? ` tại ${params.lowestCompetitorName.trim()}`
    : ' trên thị trường'
  const title = `Cảnh báo giá: ${params.productName} cao hơn ${diffPct}%`
  const message =
    `Giá hiện tại ${formatVndSimple(ownEffectivePrice)} đang cao hơn mức thấp nhất ` +
    `${formatVndSimple(marketMinPrice)}${compLabel} (+${formatVndSimple(diffVnd)} / +${diffPct}%).`
  const metadata = {
    trackedProductId: params.trackedProductId,
    ownEffectivePrice,
    marketMinPrice,
    diffVnd,
    diffPct,
    lowestCompetitorName: params.lowestCompetitorName ?? null,
  }
  const timestamp = now.toISOString()

  const info = await db
    .prepare(
      `INSERT INTO system_notifications
         (site_id, category, severity, title, message, metadata_json, action_url, is_read, dedupe_key, created_at)
       VALUES (?, 'PRICE_ALERT', ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(dedupe_key) DO NOTHING`,
    )
    .bind(
      params.siteId,
      severity,
      title,
      message,
      json(metadata),
      `/pricing?productId=${params.trackedProductId}`,
      dedupeKey,
      timestamp,
    )
    .run()

  if ((info.meta?.changes ?? 0) === 0) {
    return { created: false }
  }

  return { created: true, notificationId: Number(info.meta?.last_row_id || 0) }
}

export async function listNotifications(
  db: D1Database,
  filter?: { unreadOnly?: boolean; category?: string; limit?: number },
): Promise<{ items: SystemNotificationRecord[]; unreadCount: number }> {
  const conditions: string[] = []
  const bindings: unknown[] = []

  if (filter?.unreadOnly) {
    conditions.push('is_read = 0')
  }
  if (filter?.category === 'PRICE_ALERT' || filter?.category === 'SYSTEM') {
    conditions.push('category = ?')
    bindings.push(filter.category)
  }

  const limit = Math.max(1, Math.min(100, filter?.limit ?? 40))
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const [listRes, countRow] = await Promise.all([
    db
      .prepare(
        `SELECT id, site_id, category, severity, title, message, metadata_json, action_url, is_read, created_at, read_at
         FROM system_notifications
         ${whereSql}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .bind(...bindings, limit)
      .all<NotificationDbRow>(),
    db
      .prepare('SELECT COUNT(*) AS cnt FROM system_notifications WHERE is_read = 0')
      .first<{ cnt: number }>(),
  ])

  return {
    items: listRes.results.map(mapNotificationRow),
    unreadCount: Number(countRow?.cnt ?? 0),
  }
}

export async function markNotificationRead(
  db: D1Database,
  id: number,
): Promise<SystemNotificationRecord> {
  const timestamp = nowIso()
  const row = await db
    .prepare(
      `UPDATE system_notifications
       SET is_read = 1, read_at = COALESCE(read_at, ?)
       WHERE id = ?
       RETURNING id, site_id, category, severity, title, message, metadata_json, action_url, is_read, created_at, read_at`,
    )
    .bind(timestamp, id)
    .first<NotificationDbRow>()
  if (!row) {
    throw new HTTPException(404, { message: 'Không tìm thấy thông báo.' })
  }
  return mapNotificationRow(row)
}

export async function markAllNotificationsRead(
  db: D1Database,
  category?: string,
): Promise<{ updated: number }> {
  const timestamp = nowIso()
  const validCat = category === 'PRICE_ALERT' || category === 'SYSTEM' ? category : null
  const result = validCat
    ? await db
        .prepare(
          'UPDATE system_notifications SET is_read = 1, read_at = ? WHERE is_read = 0 AND category = ?',
        )
        .bind(timestamp, validCat)
        .run()
    : await db
        .prepare('UPDATE system_notifications SET is_read = 1, read_at = ? WHERE is_read = 0')
        .bind(timestamp)
        .run()

  return { updated: Number(result.meta?.changes ?? 0) }
}

export async function resolveProductPriceAlerts(
  db: D1Database,
  trackedProductId: number,
): Promise<number> {
  const timestamp = nowIso()
  const actionUrl = `/pricing?productId=${trackedProductId}`
  const result = await db
    .prepare(
      `UPDATE system_notifications
       SET is_read = 1, read_at = ?
       WHERE is_read = 0 AND category = 'PRICE_ALERT' AND action_url = ?`,
    )
    .bind(timestamp, actionUrl)
    .run()
  return Number(result.meta?.changes ?? 0)
}
