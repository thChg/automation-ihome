import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from './auth'
import type { JsonRecord } from './types'

export async function readJson(context: Context<AppEnv>): Promise<JsonRecord> {
  try {
    const body: unknown = await context.req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HTTPException(400, { message: 'Request body must be a JSON object' })
    }
    return body as JsonRecord
  } catch (error) {
    if (error instanceof HTTPException) throw error
    throw new HTTPException(400, { message: 'Invalid JSON request body' })
  }
}

export function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new HTTPException(400, { message: `${name} is required` })
  return value.trim()
}

export function asRecord(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as JsonRecord
}

export function parseDbJson<T>(value: string): T {
  return JSON.parse(value) as T
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
