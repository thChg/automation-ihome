import { apiClient } from './client'

export type NotificationCategory = 'PRICE_ALERT' | 'SYSTEM'
export type NotificationSeverity = 'INFO' | 'WARNING' | 'CRITICAL'

export interface SystemNotification {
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

export interface NotificationsListResponse {
  items: SystemNotification[]
  unreadCount: number
}

export const notificationsApi = {
  list: (params?: { unreadOnly?: boolean; category?: NotificationCategory; limit?: number }) => {
    const query = new URLSearchParams()
    if (params?.unreadOnly) query.set('unreadOnly', 'true')
    if (params?.category) query.set('category', params.category)
    if (params?.limit != null) query.set('limit', String(params.limit))
    const qs = query.toString()
    return apiClient.get<NotificationsListResponse>(
      qs ? `/automation/notifications?${qs}` : '/automation/notifications',
    )
  },
  markRead: (id: number) =>
    apiClient.patch<SystemNotification>(`/automation/notifications/${id}/read`),
  markAllRead: (category?: NotificationCategory) =>
    apiClient.post<{ updated: number }>('/automation/notifications/read-all', category ? { category } : {}),
}
