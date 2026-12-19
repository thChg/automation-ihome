import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { requireAdmin, type AppEnv } from '../lib/auth'
import { nowIso, parseId, serializeRow, serializeRows } from '../lib/db'

export const userRoutes = new Hono<AppEnv>()

userRoutes.use('*', requireAdmin)

userRoutes.get('/', async (context) => {
  const rows = await context.env.DB.prepare(`
    SELECT id, email, role, status, approved_at, approved_by, created_at, updated_at
    FROM users ORDER BY created_at
  `).all<Record<string, unknown>>()
  return context.json(serializeRows(rows.results))
})

userRoutes.patch('/:id/approve', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<{ id: number; role: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(403, { message: 'Không thể thay đổi tài khoản admin' })
  const result = await context.env.DB.prepare(`
    UPDATE users SET status = 'active', approved_at = ?, approved_by = ?, updated_at = ?
    WHERE id = ? RETURNING id, email, role, status
  `).bind(nowIso(), context.get('user').id, nowIso(), id).first<Record<string, unknown>>()
  return context.json(serializeRow(result!))
})

userRoutes.patch('/:id/admin', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role, status FROM users WHERE id = ?').bind(id)
    .first<{ id: number; role: string; status: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(400, { message: 'Người dùng đã là admin' })
  if (target.status !== 'active') throw new HTTPException(400, { message: 'Người dùng phải ở trạng thái active' })
  const currentUserId = context.get('user').id
  if (id === currentUserId) throw new HTTPException(400, { message: 'Tài khoản đã là admin' })
  const timestamp = nowIso()
  await context.env.DB.batch([
    context.env.DB.prepare("UPDATE users SET role = 'user', updated_at = ? WHERE id = ?").bind(timestamp, currentUserId),
    context.env.DB.prepare(`
      UPDATE users SET role = 'admin', status = 'active', approved_at = ?, approved_by = ?, updated_at = ?
      WHERE id = ?
    `).bind(timestamp, currentUserId, timestamp, id),
  ])
  const promoted = await context.env.DB.prepare(`
    SELECT id, email, role, status, approved_at, approved_by, created_at, updated_at
    FROM users WHERE id = ?
  `).bind(id).first<Record<string, unknown>>()
  return context.json(serializeRow(promoted!))
})

userRoutes.patch('/:id/reject', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<{ id: number; role: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(403, { message: 'Không thể thay đổi tài khoản admin' })
  const result = await context.env.DB.prepare(`
    UPDATE users SET status = 'rejected', updated_at = ? WHERE id = ?
    RETURNING id, email, role, status
  `).bind(nowIso(), id).first<Record<string, unknown>>()
  return context.json(serializeRow(result!))
})

userRoutes.delete('/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'Invalid user id' })
  const target = await context.env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<{ id: number; role: string }>()
  if (!target) throw new HTTPException(404, { message: 'Không tìm thấy người dùng' })
  if (target.role === 'admin') throw new HTTPException(403, { message: 'Không thể xóa tài khoản admin' })
  if (id === context.get('user').id) throw new HTTPException(403, { message: 'Không thể xóa tài khoản của chính mình' })
  await context.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run()
  return context.body(null, 204)
})
