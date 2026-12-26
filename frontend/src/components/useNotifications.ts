import { useCallback, useEffect, useState } from 'react'
import { notificationsApi, type SystemNotification } from '../api'

const POLL_INTERVAL_MS = 60_000

export function useNotifications() {
  const [items, setItems] = useState<SystemNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const { data } = await notificationsApi.list({ limit: 30 })
      setItems(data.items)
      setUnreadCount(data.unreadCount)
    } catch {
      // silent background refresh failure
    }
  }, [])

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const { data } = await notificationsApi.list({ limit: 30 })
        if (!active) return
        setItems(data.items)
        setUnreadCount(data.unreadCount)
      } catch {
        // silent initial failure
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()

    const timer = window.setInterval(() => {
      void refresh()
    }, POLL_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [refresh])

  const markRead = useCallback(async (id: number) => {
    const { data } = await notificationsApi.markRead(id)
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isRead: true, readAt: data.readAt } : item)),
    )
    setUnreadCount((prev) => Math.max(0, prev - 1))
  }, [])

  const markAllRead = useCallback(async () => {
    await notificationsApi.markAllRead()
    setItems((prev) => prev.map((item) => ({ ...item, isRead: true })))
    setUnreadCount(0)
  }, [])

  return {
    items,
    unreadCount,
    loading,
    refresh,
    markRead,
    markAllRead,
  }
}
