import { HTTPException } from 'hono/http-exception'
import { json, serializeRow } from '../lib/db'
import type { CloudflareEnv, JsonRecord } from '../lib/types'

export type IntegrationType = 'GOOGLE' | 'AI' | 'WORDPRESS' | 'ZALO' | 'SERPER' | 'BROWSER_RENDERING'

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

async function encryptionKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('INTEGRATION_ENCRYPTION_KEY is not configured')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))
  const rawKey = new ArrayBuffer(digest.byteLength)
  new Uint8Array(rawKey).set(digest)
  return crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptCredentials(env: CloudflareEnv, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertextWithTag = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await encryptionKey(env.INTEGRATION_ENCRYPTION_KEY),
    new TextEncoder().encode(JSON.stringify(value)),
  ))
  const tag = ciphertextWithTag.slice(-16)
  const ciphertext = ciphertextWithTag.slice(0, -16)
  return `${encodeBase64Url(iv)}.${encodeBase64Url(tag)}.${encodeBase64Url(ciphertext)}`
}

export async function decryptCredentials<T>(env: CloudflareEnv, value: string): Promise<T> {
  const [ivText, tagText, ciphertextText] = value.split('.')
  if (!ivText || !tagText || !ciphertextText) throw new Error('Invalid encrypted credential')
  const ivBytes = decodeBase64Url(ivText)
  const iv = new Uint8Array(new ArrayBuffer(ivBytes.byteLength))
  iv.set(ivBytes)
  const tag = decodeBase64Url(tagText)
  const ciphertext = decodeBase64Url(ciphertextText)
  const combined = new Uint8Array(ciphertext.length + tag.length)
  combined.set(ciphertext)
  combined.set(tag, ciphertext.length)
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    await encryptionKey(env.INTEGRATION_ENCRYPTION_KEY),
    combined,
  )
  return JSON.parse(new TextDecoder().decode(plaintext)) as T
}

export async function integrationCredentials<T>(env: CloudflareEnv, type: IntegrationType): Promise<T | null> {
  const row = await env.DB.prepare(
    "SELECT encrypted_credentials FROM automation_integrations WHERE integration_type = ? AND status = 'CONNECTED' LIMIT 1",
  ).bind(type).first<{ encrypted_credentials: string | null }>()
  if (!row?.encrypted_credentials) return null
  return decryptCredentials<T>(env, row.encrypted_credentials)
}

export async function integrationConfig(env: CloudflareEnv, type: IntegrationType): Promise<JsonRecord> {
  const row = await env.DB.prepare(
    'SELECT config FROM automation_integrations WHERE integration_type = ? LIMIT 1',
  ).bind(type).first<{ config: string }>()
  if (!row) return {}
  return JSON.parse(row.config) as JsonRecord
}

export async function saveIntegration(
  env: CloudflareEnv,
  userId: number,
  type: IntegrationType,
  name: string,
  config: JsonRecord,
  credentials: unknown,
): Promise<JsonRecord> {
  const encrypted = credentials == null ? null : await encryptCredentials(env, credentials)
  const timestamp = new Date().toISOString()
  const row = await env.DB.prepare(`
    INSERT INTO automation_integrations
      (integration_type, name, status, config, encrypted_credentials, created_by, created_at, updated_at)
    VALUES (?, ?, 'CONNECTED', ?, ?, ?, ?, ?)
    ON CONFLICT(integration_type) DO UPDATE SET
      name = excluded.name,
      status = 'CONNECTED',
      config = excluded.config,
      encrypted_credentials = excluded.encrypted_credentials,
      updated_at = excluded.updated_at
    RETURNING id, integration_type, name, status, config, created_by, created_at, updated_at
  `).bind(type, name, json(config), encrypted, userId, timestamp, timestamp).first<Record<string, unknown>>()
  if (!row) throw new Error('Failed to save integration')
  return serializeRow<JsonRecord>(row)
}

export async function googleAccessToken(env: CloudflareEnv, refreshToken: string): Promise<string> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new HTTPException(503, { message: 'Google OAuth environment variables are not configured' })
  }
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  const data = await response.json() as { access_token?: string; error_description?: string }
  if (!response.ok || !data.access_token) {
    throw new HTTPException(502, { message: data.error_description || 'Could not refresh Google access token' })
  }
  return data.access_token
}

export async function saveRotatedCredentials(
  env: CloudflareEnv,
  type: IntegrationType,
  credentials: unknown,
): Promise<void> {
  const encrypted = await encryptCredentials(env, credentials)
  const result = await env.DB.prepare(`
    UPDATE automation_integrations
    SET encrypted_credentials = ?, status = 'CONNECTED', updated_at = ?
    WHERE integration_type = ?
  `).bind(encrypted, new Date().toISOString(), type).run()
  if (!result.meta.changes) throw new HTTPException(404, { message: `${type} integration is not configured` })
}
