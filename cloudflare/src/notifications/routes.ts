import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../lib/auth'
import { parseId } from '../lib/db'
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from './service'

export const notificationsRoutes = new Hono<AppEnv>()

notificationsRoutes.get('/', async (context) => {
  const unreadOnly = context.req.query('unreadOnly') === 'true'
  const category = context.req.query('category')
  const limitRaw = context.req.query('limit')
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined
  const result = await listNotifications(context.env.DB, {
    unreadOnly,
    category,
    ...(limit && Number.isFinite(limit) ? { limit } : {}),
  })
  return context.json(result)
})

notificationsRoutes.patch('/:id/read', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID thông báo không hợp lệ.' })
  const updated = await markNotificationRead(context.env.DB, id)
  return context.json(updated)
})

notificationsRoutes.post('/read-all', async (context) => {
  let category: string | undefined
  const raw = await context.req.text()
  if (raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as { category?: unknown }
      if (typeof parsed?.category === 'string') category = parsed.category
    } catch {
      throw new HTTPException(400, { message: 'Dữ liệu JSON không hợp lệ.' })
    }
  }
  const result = await markAllNotificationsRead(context.env.DB, category)
  return context.json(result)
})
