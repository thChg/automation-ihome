import { HTTPException } from 'hono/http-exception'
import { getSeoSiteById, type SeoSiteRecord } from '../seo/sites'
import { estimateSkillTokens } from './parser'
import { AI_SKILL_TASK_TYPES, type AiSkillRecord, type AiSkillScope, type AiSkillTaskBinding, type AiSkillTaskType, type SkillConflictStrategy, type SkillOverride } from './types'

export interface SkillDbRow {
  id: number
  slug: string
  name: string
  description: string
  content_md: string
  scope: string
  site_id: number | null
  is_active: number
  source_filename: string | null
  content_chars: number
  estimated_tokens: number
  created_by: number | null
  created_at: string
  updated_at: string
}

export interface BindingDbRow {
  skill_id: number
  task_type: string
  is_enabled: number
  sort_order: number
}

export interface ListSkillsFilter {
  scope?: AiSkillScope
  siteId?: number
  includeGlobal?: boolean
  taskType?: AiSkillTaskType
  activeOnly?: boolean
}

export interface CreateSkillInput {
  name?: unknown
  description?: unknown
  slug?: unknown
  contentMd: unknown
  sourceFilename?: unknown
  scope?: unknown
  siteId?: unknown
  isActive?: unknown
  taskTypes?: unknown
}

export interface UpdateSkillInput {
  name?: unknown
  description?: unknown
  slug?: unknown
  contentMd?: unknown
  sourceFilename?: unknown
  scope?: unknown
  siteId?: unknown
  isActive?: unknown
  taskTypes?: unknown
}

export interface ImportSkillFileInput {
  filename: unknown
  content: unknown
}

export interface ImportSkillsInput {
  files: unknown
  scope?: unknown
  siteId?: unknown
  taskTypes?: unknown
  conflictStrategy?: unknown
  isActive?: unknown
}

export interface ImportSkillsSkippedItem {
  filename: string
  slug: string
  existingSkillId: number
  reason: string
}

export interface ImportSkillsResult {
  conflictStrategy: SkillConflictStrategy
  created: AiSkillRecord[]
  updated: AiSkillRecord[]
  skipped: ImportSkillsSkippedItem[]
  summary: {
    total: number
    createdCount: number
    updatedCount: number
    skippedCount: number
  }
}

export interface ReorderTaskSkillsInput {
  taskType: unknown
  scope: unknown
  siteId?: unknown
  items: unknown
}

export interface ReorderTaskSkillsResult {
  taskType: AiSkillTaskType
  scope: AiSkillScope
  siteId: number | null
  items: AiSkillRecord[]
}

export interface PreviewTaskPromptInput {
  taskType: unknown
  siteId?: unknown
  skillOverride?: unknown
}

export interface PreviewTaskPromptResult {
  taskType: AiSkillTaskType
  siteId: number | null
  compiledPrompt: string
  resolvedSkills: AiSkillRecord[]
  totalChars: number
  estimatedTokens: number
  exceedsSoftWarning: boolean
  exceedsHardLimit: boolean
  warnings: string[]
  usedFallback: boolean
}

export const VALID_SCOPES = new Set<AiSkillScope>(['GLOBAL', 'SITE'])
export const VALID_TASK_TYPES = new Set<AiSkillTaskType>(AI_SKILL_TASK_TYPES)
export const VALID_CONFLICT_STRATEGIES = new Set<SkillConflictStrategy>(['OVERWRITE', 'RENAME', 'SKIP'])

export const MAX_IMPORT_BATCH_FILES = 50
export const SQL_IN_CHUNK_SIZE = 50

export const SKILL_COLUMNS = `
  id, slug, name, description, content_md, scope, site_id,
  is_active, source_filename, content_chars, estimated_tokens,
  created_by, created_at, updated_at
`

export function chunkNumbers(values: number[], size = SQL_IN_CHUNK_SIZE): number[][] {
  const chunks: number[][] = []
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size))
  }
  return chunks
}

export function parseSkillScope(value: unknown, defaultScope?: AiSkillScope): AiSkillScope {
  if (value === undefined || value === null || value === '') {
    if (defaultScope) return defaultScope
    throw new HTTPException(400, { message: 'Phạm vi Skill (scope) phải là GLOBAL hoặc SITE.' })
  }
  if (typeof value === 'string' && VALID_SCOPES.has(value as AiSkillScope)) {
    return value as AiSkillScope
  }
  throw new HTTPException(400, { message: 'Phạm vi Skill (scope) phải là GLOBAL hoặc SITE.' })
}

export function parseSkillTaskType(value: unknown): AiSkillTaskType {
  if (typeof value === 'string' && VALID_TASK_TYPES.has(value as AiSkillTaskType)) {
    return value as AiSkillTaskType
  }
  throw new HTTPException(400, {
    message: 'Loại tác vụ (taskType) không hợp lệ. Chỉ chấp nhận SEO_ARTICLE_WRITING, SEO_AUDIT_OPTIMIZE, COMPETITOR_RESEARCH hoặc WOOCOMMERCE_PRODUCT_WRITING.',
  })
}

export function parseSkillTaskTypes(value: unknown): AiSkillTaskType[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    throw new HTTPException(400, { message: 'Danh sách tác vụ (taskTypes) phải là một mảng.' })
  }
  const seen = new Set<AiSkillTaskType>()
  const result: AiSkillTaskType[] = []
  for (const item of value) {
    const taskType = parseSkillTaskType(item)
    if (!seen.has(taskType)) {
      seen.add(taskType)
      result.push(taskType)
    }
  }
  return result
}

export function parseConflictStrategy(value: unknown): SkillConflictStrategy {
  if (value === undefined || value === null || value === '') return 'RENAME'
  if (typeof value === 'string' && VALID_CONFLICT_STRATEGIES.has(value as SkillConflictStrategy)) {
    return value as SkillConflictStrategy
  }
  throw new HTTPException(400, {
    message: 'Chế độ xử lý trùng lặp (conflictStrategy) phải là OVERWRITE, RENAME hoặc SKIP.',
  })
}

export function parsePositiveInt(value: unknown, fieldLabel: string): number {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value > 0) return value
    throw new HTTPException(400, { message: `${fieldLabel} không hợp lệ.` })
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed)
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
    }
  }
  throw new HTTPException(400, { message: `${fieldLabel} không hợp lệ.` })
}

export function isEmptyOptionalValue(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

export function parseOptionalSourceFilename(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new HTTPException(400, { message: 'Tên file nguồn (sourceFilename) không hợp lệ.' })
  }
  const trimmed = value.normalize('NFC').trim()
  return trimmed ? trimmed.slice(0, 255) : null
}

export function parseOptionalBoolean(value: unknown, fieldLabel: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new HTTPException(400, { message: `${fieldLabel} phải là giá trị boolean.` })
  }
  return value
}

export async function resolveActiveSite(db: D1Database, rawSiteId: unknown): Promise<SeoSiteRecord> {
  const siteId = parsePositiveInt(rawSiteId, 'siteId')
  const site = await getSeoSiteById(db, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO đang hoạt động.' })
  }
  return site
}

export async function resolveScopeSiteId(
  db: D1Database,
  scope: AiSkillScope,
  rawSiteId: unknown,
): Promise<number | null> {
  if (scope === 'GLOBAL') {
    if (!isEmptyOptionalValue(rawSiteId)) {
      throw new HTTPException(400, { message: 'Skill toàn hệ thống (GLOBAL) không được gán siteId.' })
    }
    return null
  }
  if (isEmptyOptionalValue(rawSiteId)) {
    throw new HTTPException(400, { message: 'Skill phạm vi Website yêu cầu chọn website hợp lệ (siteId).' })
  }
  const site = await resolveActiveSite(db, rawSiteId)
  return site.id
}

export async function loadBindingsBySkillIds(
  db: D1Database,
  skillIds: number[],
): Promise<Map<number, AiSkillTaskBinding[]>> {
  const map = new Map<number, AiSkillTaskBinding[]>()
  if (skillIds.length === 0) return map

  for (const chunk of chunkNumbers(skillIds)) {
    const placeholders = chunk.map(() => '?').join(', ')
    const { results } = await db
      .prepare(
        `SELECT skill_id, task_type, is_enabled, sort_order
         FROM ai_skill_task_bindings
         WHERE skill_id IN (${placeholders})
         ORDER BY sort_order ASC, id ASC`,
      )
      .bind(...chunk)
      .all<BindingDbRow>()

    for (const row of results) {
      const taskType = row.task_type as AiSkillTaskType
      if (!VALID_TASK_TYPES.has(taskType)) continue
      const skillId = Number(row.skill_id)
      const list = map.get(skillId) ?? []
      list.push({
        taskType,
        isEnabled: Boolean(row.is_enabled),
        sortOrder: Number(row.sort_order),
      })
      map.set(skillId, list)
    }
  }

  return map
}

export function mapSkillRow(row: SkillDbRow, taskBindings: AiSkillTaskBinding[]): AiSkillRecord {
  const contentMd = String(row.content_md ?? '')
  const contentChars = contentMd.length
  const scope: AiSkillScope = row.scope === 'SITE' ? 'SITE' : 'GLOBAL'
  return {
    id: Number(row.id),
    slug: String(row.slug ?? ''),
    name: String(row.name ?? ''),
    description: String(row.description ?? ''),
    contentMd,
    scope,
    siteId: row.site_id === null || row.site_id === undefined ? null : Number(row.site_id),
    isActive: Boolean(row.is_active),
    sourceFilename:
      row.source_filename === null || row.source_filename === undefined ? null : String(row.source_filename),
    contentChars,
    estimatedTokens: estimateSkillTokens(contentChars),
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    taskBindings,
  }
}

export function mapSkillConstraintError(error: unknown): never {
  if (error instanceof HTTPException) throw error
  const message = error instanceof Error ? error.message : String(error)
  if (/unique/i.test(message)) {
    throw new HTTPException(409, { message: 'Slug Skill đã tồn tại trong phạm vi này.' })
  }
  throw error
}

