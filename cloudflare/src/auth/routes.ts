import { compare, hash } from 'bcryptjs'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { clearSessionCookie, createSessionToken, getSessionUser, setSessionCookie, type AppEnv } from '../lib/auth'
import { nowIso, serializeRow } from '../lib/db'
import { readJson, requiredString } from '../lib/http'

export const authRoutes = new Hono<AppEnv>()

authRoutes.post('/register', async (context) => {
  const body = await readJson(context)
  const email = requiredString(body.email, 'email').toLowerCase()
  const password = requiredString(body.password, 'password')
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HTTPException(400, { message: 'Email không hợp lệ' })
  if (password.length < 8) throw new HTTPException(400, { message: 'Mật khẩu phải có ít nhất 8 ký tự' })

  const existing = await context.env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first()
  if (existing) throw new HTTPException(409, { message: 'Email đã được sử dụng' })
  const result = await context.env.DB.prepare(`
    INSERT INTO users (email, password_hash, role, status, created_at, updated_at)
    VALUES (?, ?, 'user', 'pending', ?, ?)
    RETURNING id, email, role, status
  `).bind(email, await hash(password, 12), nowIso(), nowIso()).first<Record<string, unknown>>()
  if (!result) throw new Error('Failed to create user')
  return context.json(serializeRow(result), 201)
})

authRoutes.post('/login', async (context) => {
  const body = await readJson(context)
  const email = requiredString(body.email, 'email').toLowerCase()
  const password = requiredString(body.password, 'password')
  const row = await context.env.DB.prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
    .bind(email).first<Record<string, unknown> & { password_hash: string; status: string }>()
  if (!row || !(await compare(password, row.password_hash))) {
    throw new HTTPException(401, { message: 'Email hoặc mật khẩu không đúng' })
  }
  if (row.status !== 'active') {
    throw new HTTPException(401, {
      message: row.status === 'pending'
        ? 'Tài khoản đang chờ quản trị viên phê duyệt'
        : 'Tài khoản không được phép đăng nhập',
    })
  }

  const user = { id: Number(row.id), email: String(row.email), role: String(row.role), status: row.status }
  const token = await createSessionToken(user, context.env.JWT_SECRET)
  setSessionCookie(context, token)
  return context.json({ user: { id: user.id, email: user.email, role: user.role } })
})

authRoutes.get('/me', async (context) => {
  const user = await getSessionUser(context.req.raw, context.env)
  if (!user) throw new HTTPException(401, { message: 'Unauthorized' })
  return context.json({ id: user.id, email: user.email, role: user.role })
})

authRoutes.post('/logout', (context) => {
  clearSessionCookie(context)
  return context.body(null, 204)
})
