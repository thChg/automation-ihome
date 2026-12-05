import { compare, hash } from 'bcryptjs'
import { deleteCookie, setCookie } from 'hono/cookie'
import { jwtVerify, SignJWT } from 'jose'
import type { Context, MiddlewareHandler } from 'hono'
import type { CloudflareEnv, SessionUser } from './types'

export const SESSION_COOKIE = 'ihome_session'

type AppVariables = { user: SessionUser }
export type AppEnv = { Bindings: CloudflareEnv; Variables: AppVariables }

function jwtKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret)
}

export async function createSessionToken(user: SessionUser, secret: string): Promise<string> {
  return new SignJWT({ email: user.email, role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(jwtKey(secret))
}

export async function getSessionUser(request: Request, env: CloudflareEnv): Promise<SessionUser | null> {
  const cookie = request.headers.get('cookie')
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1)
  if (!cookie) return null

  let id: number
  try {
    const { payload } = await jwtVerify(cookie, jwtKey(env.JWT_SECRET))
    id = Number(payload.sub)
  } catch {
    return null
  }

  if (!Number.isSafeInteger(id) || id < 1) return null
  const row = await env.DB.prepare(
    'SELECT id, email, role, status FROM users WHERE id = ? LIMIT 1',
  ).bind(id).first<SessionUser>()
  return row?.status === 'active' ? row : null
}

export const requireUser: MiddlewareHandler<AppEnv> = async (context, next) => {
  const user = await getSessionUser(context.req.raw, context.env)
  if (!user) return context.json({ message: 'Unauthorized', error: 'Unauthorized', statusCode: 401 }, 401)
  context.set('user', user)
  await next()
}

export const requireAdmin: MiddlewareHandler<AppEnv> = async (context, next) => {
  const user = context.get('user')
  if (user.role !== 'admin') {
    return context.json({ message: 'Forbidden', error: 'Forbidden', statusCode: 403 }, 403)
  }
  await next()
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, 12)
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return compare(password, passwordHash)
}

export function setSessionCookie(context: Context<AppEnv>, token: string): void {
  setCookie(context, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(context.req.url).protocol === 'https:',
    path: '/',
    maxAge: 60 * 60,
  })
}

export function clearSessionCookie(context: Context<AppEnv>): void {
  deleteCookie(context, SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(context.req.url).protocol === 'https:',
    path: '/',
  })
}
