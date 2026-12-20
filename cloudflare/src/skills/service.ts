import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../db'
import { getSeoSiteById, sanitizeSiteSlug, type SeoSiteRecord } from '../seo/sites'
import { compileTaskPromptPreview } from './compiler'
import { deriveSkillSlug, estimateSkillTokens, parseMarkdownSkill } from './parser'
import { resolveSkillBundle } from './resolver'
import {
  AI_SKILL_TASK_TYPES,
  parseSkillOverride,
  type AiSkillRecord,
  type AiSkillScope,
  type AiSkillTaskBinding,
  type AiSkillTaskType,
  type SkillConflictStrategy,
  type SkillOverride,
} from './types'

interface SkillDbRow {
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

interface BindingDbRow {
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

const VALID_SCOPES = new Set<AiSkillScope>(['GLOBAL', 'SITE'])
const VALID_TASK_TYPES = new Set<AiSkillTaskType>(AI_SKILL_TASK_TYPES)
const VALID_CONFLICT_STRATEGIES = new Set<SkillConflictStrategy>(['OVERWRITE', 'RENAME', 'SKIP'])

const MAX_IMPORT_BATCH_FILES = 50
const SQL_IN_CHUNK_SIZE = 50

const SKILL_COLUMNS = `
  id, slug, name, description, content_md, scope, site_id,
  is_active, source_filename, content_chars, estimated_tokens,
  created_by, created_at, updated_at
`

function chunkNumbers(values: number[], size = SQL_IN_CHUNK_SIZE): number[][] {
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

function isEmptyOptionalValue(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

function parseOptionalSourceFilename(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new HTTPException(400, { message: 'Tên file nguồn (sourceFilename) không hợp lệ.' })
  }
  const trimmed = value.normalize('NFC').trim()
  return trimmed ? trimmed.slice(0, 255) : null
}

function parseOptionalBoolean(value: unknown, fieldLabel: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new HTTPException(400, { message: `${fieldLabel} phải là giá trị boolean.` })
  }
  return value
}

async function resolveActiveSite(db: D1Database, rawSiteId: unknown): Promise<SeoSiteRecord> {
  const siteId = parsePositiveInt(rawSiteId, 'siteId')
  const site = await getSeoSiteById(db, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO đang hoạt động.' })
  }
  return site
}

async function resolveScopeSiteId(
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

async function loadBindingsBySkillIds(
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

function mapSkillRow(row: SkillDbRow, taskBindings: AiSkillTaskBinding[]): AiSkillRecord {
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

function mapSkillConstraintError(error: unknown): never {
  if (error instanceof HTTPException) throw error
  const message = error instanceof Error ? error.message : String(error)
  if (/unique/i.test(message)) {
    throw new HTTPException(409, { message: 'Slug Skill đã tồn tại trong phạm vi này.' })
  }
  throw error
}

async function findSkillByScopeSlug(
  db: D1Database,
  scope: AiSkillScope,
  siteId: number | null,
  slug: string,
  excludeId?: number,
): Promise<SkillDbRow | null> {
  if (scope === 'GLOBAL') {
    const sql = excludeId !== undefined
      ? `SELECT ${SKILL_COLUMNS} FROM ai_skills WHERE scope = 'GLOBAL' AND slug = ? AND id != ? LIMIT 1`
      : `SELECT ${SKILL_COLUMNS} FROM ai_skills WHERE scope = 'GLOBAL' AND slug = ? LIMIT 1`
    const stmt = excludeId !== undefined ? db.prepare(sql).bind(slug, excludeId) : db.prepare(sql).bind(slug)
    return stmt.first<SkillDbRow>()
  }

  const sql = excludeId !== undefined
    ? `SELECT ${SKILL_COLUMNS} FROM ai_skills WHERE scope = 'SITE' AND site_id = ? AND slug = ? AND id != ? LIMIT 1`
    : `SELECT ${SKILL_COLUMNS} FROM ai_skills WHERE scope = 'SITE' AND site_id = ? AND slug = ? LIMIT 1`
  const stmt = excludeId !== undefined
    ? db.prepare(sql).bind(siteId, slug, excludeId)
    : db.prepare(sql).bind(siteId, slug)
  return stmt.first<SkillDbRow>()
}

async function findAvailableSkillSlug(
  db: D1Database,
  scope: AiSkillScope,
  siteId: number | null,
  baseSlug: string,
): Promise<string> {
  const cleanBase = baseSlug || 'skill'
  const rows = scope === 'GLOBAL'
    ? await db
        .prepare(`SELECT slug FROM ai_skills WHERE scope = 'GLOBAL' AND (slug = ? OR slug LIKE ?)`)
        .bind(cleanBase, `${cleanBase}-%`)
        .all<{ slug: string }>()
    : await db
        .prepare(`SELECT slug FROM ai_skills WHERE scope = 'SITE' AND site_id = ? AND (slug = ? OR slug LIKE ?)`)
        .bind(siteId, cleanBase, `${cleanBase}-%`)
        .all<{ slug: string }>()

  const used = new Set(rows.results.map((row) => row.slug))
  if (!used.has(cleanBase)) return cleanBase
  for (let suffix = 2; suffix <= 500; suffix += 1) {
    const candidate = `${cleanBase}-${suffix}`
    if (!used.has(candidate)) return candidate
  }
  return `${cleanBase}-${Date.now()}`
}

async function getNextSortOrderForTask(
  db: D1Database,
  scope: AiSkillScope,
  siteId: number | null,
  taskType: AiSkillTaskType,
): Promise<number> {
  const row = scope === 'GLOBAL'
    ? await db
        .prepare(
          `SELECT COALESCE(MAX(b.sort_order), 0) AS max_order
           FROM ai_skill_task_bindings b
           JOIN ai_skills s ON s.id = b.skill_id
           WHERE s.scope = 'GLOBAL' AND b.task_type = ?`,
        )
        .bind(taskType)
        .first<{ max_order: number | null }>()
    : await db
        .prepare(
          `SELECT COALESCE(MAX(b.sort_order), 0) AS max_order
           FROM ai_skill_task_bindings b
           JOIN ai_skills s ON s.id = b.skill_id
           WHERE s.scope = 'SITE' AND s.site_id = ? AND b.task_type = ?`,
        )
        .bind(siteId, taskType)
        .first<{ max_order: number | null }>()

  return Number(row?.max_order ?? 0) + 10
}

async function syncSkillTaskBindings(
  db: D1Database,
  skillId: number,
  scope: AiSkillScope,
  siteId: number | null,
  taskTypes: AiSkillTaskType[],
  timestamp: string,
): Promise<void> {
  const existingRows = await db
    .prepare('SELECT task_type FROM ai_skill_task_bindings WHERE skill_id = ?')
    .bind(skillId)
    .all<{ task_type: string }>()

  const existingSet = new Set(existingRows.results.map((r) => r.task_type))
  const desiredSet = new Set<string>(taskTypes)
  const statements: D1PreparedStatement[] = []

  for (const oldTaskType of existingSet) {
    if (!desiredSet.has(oldTaskType)) {
      statements.push(
        db
          .prepare('DELETE FROM ai_skill_task_bindings WHERE skill_id = ? AND task_type = ?')
          .bind(skillId, oldTaskType),
      )
    }
  }

  for (const taskType of taskTypes) {
    if (!existingSet.has(taskType)) {
      const nextSortOrder = await getNextSortOrderForTask(db, scope, siteId, taskType)
      statements.push(
        db
          .prepare(
            `INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order, created_at, updated_at)
             VALUES (?, ?, 1, ?, ?, ?)`,
          )
          .bind(skillId, taskType, nextSortOrder, timestamp, timestamp),
      )
    }
  }

  if (statements.length > 0) {
    await db.batch(statements)
  }
}

export async function listSkills(
  db: D1Database,
  filter: ListSkillsFilter = {},
): Promise<AiSkillRecord[]> {
  const whereClauses: string[] = []
  const bindings: unknown[] = []

  if (filter.scope === 'GLOBAL') {
    whereClauses.push(`s.scope = 'GLOBAL'`)
  } else if (filter.scope === 'SITE') {
    whereClauses.push(`s.scope = 'SITE'`)
    if (filter.siteId !== undefined) {
      whereClauses.push('s.site_id = ?')
      bindings.push(filter.siteId)
    }
  } else if (filter.siteId !== undefined) {
    if (filter.includeGlobal) {
      whereClauses.push(`(s.scope = 'GLOBAL' OR (s.scope = 'SITE' AND s.site_id = ?))`)
      bindings.push(filter.siteId)
    } else {
      whereClauses.push(`s.scope = 'SITE' AND s.site_id = ?`)
      bindings.push(filter.siteId)
    }
  }

  if (filter.activeOnly) {
    whereClauses.push('s.is_active = 1')
  }

  let sql: string
  if (filter.taskType) {
    whereClauses.push('b.task_type = ?')
    bindings.push(filter.taskType)
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
    sql = `
      SELECT s.id, s.slug, s.name, s.description, s.content_md, s.scope, s.site_id,
             s.is_active, s.source_filename, s.content_chars, s.estimated_tokens,
             s.created_by, s.created_at, s.updated_at
      FROM ai_skills s
      JOIN ai_skill_task_bindings b ON b.skill_id = s.id
      ${whereSql}
      ORDER BY CASE WHEN s.scope = 'GLOBAL' THEN 0 ELSE 1 END ASC, b.sort_order ASC, s.id ASC
    `
  } else {
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
    sql = `
      SELECT s.id, s.slug, s.name, s.description, s.content_md, s.scope, s.site_id,
             s.is_active, s.source_filename, s.content_chars, s.estimated_tokens,
             s.created_by, s.created_at, s.updated_at
      FROM ai_skills s
      ${whereSql}
      ORDER BY CASE WHEN s.scope = 'GLOBAL' THEN 0 ELSE 1 END ASC, COALESCE(s.site_id, 0) ASC, s.id ASC
    `
  }

  const { results } = await db.prepare(sql).bind(...bindings).all<SkillDbRow>()
  const skillIds = results.map((row) => Number(row.id))
  const bindingsMap = await loadBindingsBySkillIds(db, skillIds)
  return results.map((row) => mapSkillRow(row, bindingsMap.get(Number(row.id)) ?? []))
}

export async function getSkillById(db: D1Database, skillId: number): Promise<AiSkillRecord | null> {
  if (!Number.isSafeInteger(skillId) || skillId <= 0) return null
  const row = await db
    .prepare(`SELECT ${SKILL_COLUMNS} FROM ai_skills WHERE id = ? LIMIT 1`)
    .bind(skillId)
    .first<SkillDbRow>()
  if (!row) return null
  const bindingsMap = await loadBindingsBySkillIds(db, [Number(row.id)])
  return mapSkillRow(row, bindingsMap.get(Number(row.id)) ?? [])
}

export async function createSkill(
  db: D1Database,
  userId: number,
  input: CreateSkillInput,
): Promise<AiSkillRecord> {
  const scope = parseSkillScope(input.scope, 'GLOBAL')
  const siteId = await resolveScopeSiteId(db, scope, input.siteId)
  const sourceFilename = parseOptionalSourceFilename(input.sourceFilename)
  const isActive = parseOptionalBoolean(input.isActive, 'isActive', true)
  const taskTypes = parseSkillTaskTypes(input.taskTypes)

  if (typeof input.contentMd !== 'string') {
    throw new HTTPException(400, { message: 'Nội dung Markdown (contentMd) là bắt buộc.' })
  }
  const parsed = parseMarkdownSkill(input.contentMd, sourceFilename ?? undefined)

  if (input.name !== undefined && input.name !== null && typeof input.name !== 'string') {
    throw new HTTPException(400, { message: 'Tên Skill (name) không hợp lệ.' })
  }
  const explicitName = typeof input.name === 'string' ? input.name.normalize('NFC').trim() : ''
  const name = explicitName || parsed.name

  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    throw new HTTPException(400, { message: 'Mô tả Skill (description) không hợp lệ.' })
  }
  const description = typeof input.description === 'string'
    ? input.description.normalize('NFC').trim()
    : parsed.description

  let slug: string
  if (typeof input.slug === 'string' && input.slug.trim()) {
    slug = sanitizeSiteSlug(input.slug)
    if (!slug) throw new HTTPException(400, { message: 'Slug Skill không hợp lệ.' })
  } else {
    slug = deriveSkillSlug(name, sourceFilename ?? undefined)
  }

  const existing = await findSkillByScopeSlug(db, scope, siteId, slug)
  if (existing) {
    throw new HTTPException(409, { message: `Slug Skill "${slug}" đã tồn tại trong phạm vi này.` })
  }

  const timestamp = nowIso()
  try {
    const inserted = await db
      .prepare(
        `INSERT INTO ai_skills (
           slug, name, description, content_md, scope, site_id, is_active,
           source_filename, content_chars, estimated_tokens, created_by, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING ${SKILL_COLUMNS}`,
      )
      .bind(
        slug,
        name,
        description,
        parsed.contentMd,
        scope,
        siteId,
        isActive ? 1 : 0,
        sourceFilename,
        parsed.contentChars,
        parsed.estimatedTokens,
        userId,
        timestamp,
        timestamp,
      )
      .first<SkillDbRow>()

    if (!inserted) {
      throw new Error('Không thể tạo Skill mới.')
    }

    if (taskTypes.length > 0) {
      await syncSkillTaskBindings(db, Number(inserted.id), scope, siteId, taskTypes, timestamp)
    }

    const bindingsMap = await loadBindingsBySkillIds(db, [Number(inserted.id)])
    return mapSkillRow(inserted, bindingsMap.get(Number(inserted.id)) ?? [])
  } catch (error) {
    mapSkillConstraintError(error)
  }
}

export async function updateSkill(
  db: D1Database,
  skillId: number,
  patch: UpdateSkillInput,
): Promise<AiSkillRecord> {
  const existing = await getSkillById(db, skillId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy Skill.' })
  }

  const nextScope = patch.scope !== undefined ? parseSkillScope(patch.scope) : existing.scope
  let nextSiteId: number | null
  if (nextScope === 'GLOBAL') {
    if (patch.siteId !== undefined && !isEmptyOptionalValue(patch.siteId)) {
      throw new HTTPException(400, { message: 'Skill toàn hệ thống (GLOBAL) không được gán siteId.' })
    }
    nextSiteId = null
  } else if (patch.scope !== undefined || patch.siteId !== undefined) {
    const candidateSiteId = patch.siteId !== undefined ? patch.siteId : existing.siteId
    nextSiteId = await resolveScopeSiteId(db, 'SITE', candidateSiteId)
  } else {
    nextSiteId = existing.siteId
  }

  const nextSourceFilename = patch.sourceFilename !== undefined
    ? parseOptionalSourceFilename(patch.sourceFilename)
    : existing.sourceFilename

  let nextContentMd = existing.contentMd
  let nextContentChars = existing.contentChars
  let nextEstimatedTokens = existing.estimatedTokens

  if (patch.contentMd !== undefined) {
    if (typeof patch.contentMd !== 'string') {
      throw new HTTPException(400, { message: 'Nội dung Markdown (contentMd) không hợp lệ.' })
    }
    const parsedFromContent = parseMarkdownSkill(patch.contentMd, nextSourceFilename ?? undefined)
    nextContentMd = parsedFromContent.contentMd
    nextContentChars = parsedFromContent.contentChars
    nextEstimatedTokens = parsedFromContent.estimatedTokens
  }

  let nextName = existing.name
  if (patch.name !== undefined) {
    if (typeof patch.name !== 'string' || !patch.name.trim()) {
      throw new HTTPException(400, { message: 'Tên Skill không được để trống.' })
    }
    nextName = patch.name.normalize('NFC').trim()
  }

  let nextDescription = existing.description
  if (patch.description !== undefined) {
    if (typeof patch.description !== 'string') {
      throw new HTTPException(400, { message: 'Mô tả Skill (description) không hợp lệ.' })
    }
    nextDescription = patch.description.normalize('NFC').trim()
  }

  let nextSlug = existing.slug
  if (patch.slug !== undefined) {
    if (typeof patch.slug !== 'string' || !patch.slug.trim()) {
      throw new HTTPException(400, { message: 'Slug Skill không hợp lệ.' })
    }
    nextSlug = sanitizeSiteSlug(patch.slug)
    if (!nextSlug) {
      throw new HTTPException(400, { message: 'Slug Skill không hợp lệ.' })
    }
  }

  const scopeOrSlugChanged =
    nextSlug !== existing.slug || nextScope !== existing.scope || nextSiteId !== existing.siteId
  if (scopeOrSlugChanged) {
    const conflict = await findSkillByScopeSlug(db, nextScope, nextSiteId, nextSlug, skillId)
    if (conflict) {
      throw new HTTPException(409, { message: `Slug Skill "${nextSlug}" đã tồn tại trong phạm vi này.` })
    }
  }

  const nextIsActive = parseOptionalBoolean(patch.isActive, 'isActive', existing.isActive)
  const nextTaskTypes = patch.taskTypes !== undefined ? parseSkillTaskTypes(patch.taskTypes) : undefined

  const timestamp = nowIso()
  try {
    const updated = await db
      .prepare(
        `UPDATE ai_skills
         SET slug = ?,
             name = ?,
             description = ?,
             content_md = ?,
             scope = ?,
             site_id = ?,
             is_active = ?,
             source_filename = ?,
             content_chars = ?,
             estimated_tokens = ?,
             updated_at = ?
         WHERE id = ?
         RETURNING ${SKILL_COLUMNS}`,
      )
      .bind(
        nextSlug,
        nextName,
        nextDescription,
        nextContentMd,
        nextScope,
        nextSiteId,
        nextIsActive ? 1 : 0,
        nextSourceFilename,
        nextContentChars,
        nextEstimatedTokens,
        timestamp,
        skillId,
      )
      .first<SkillDbRow>()

    if (!updated) {
      throw new HTTPException(404, { message: 'Không tìm thấy Skill.' })
    }

    if (nextTaskTypes !== undefined) {
      await syncSkillTaskBindings(db, skillId, nextScope, nextSiteId, nextTaskTypes, timestamp)
    }

    const bindingsMap = await loadBindingsBySkillIds(db, [skillId])
    return mapSkillRow(updated, bindingsMap.get(skillId) ?? [])
  } catch (error) {
    mapSkillConstraintError(error)
  }
}

export async function deleteSkill(
  db: D1Database,
  skillId: number,
): Promise<{ deleted: true; id: number; slug: string }> {
  const deleted = await db
    .prepare('DELETE FROM ai_skills WHERE id = ? RETURNING id, slug')
    .bind(skillId)
    .first<{ id: number; slug: string }>()
  if (!deleted) {
    throw new HTTPException(404, { message: 'Không tìm thấy Skill.' })
  }
  return {
    deleted: true,
    id: Number(deleted.id),
    slug: String(deleted.slug),
  }
}

export async function importSkills(
  db: D1Database,
  userId: number,
  input: ImportSkillsInput,
): Promise<ImportSkillsResult> {
  if (!Array.isArray(input.files) || input.files.length === 0) {
    throw new HTTPException(400, { message: 'Cần cung cấp ít nhất một file Markdown để nhập.' })
  }
  if (input.files.length > MAX_IMPORT_BATCH_FILES) {
    throw new HTTPException(400, {
      message: `Chỉ hỗ trợ nhập tối đa ${MAX_IMPORT_BATCH_FILES} file trong một lần.`,
    })
  }

  const scope = parseSkillScope(input.scope, 'GLOBAL')
  const siteId = await resolveScopeSiteId(db, scope, input.siteId)
  const hasExplicitTaskTypes = input.taskTypes !== undefined
  const taskTypes = parseSkillTaskTypes(input.taskTypes)
  const conflictStrategy = parseConflictStrategy(input.conflictStrategy)
  const hasExplicitIsActive = input.isActive !== undefined
  const isActive = parseOptionalBoolean(input.isActive, 'isActive', true)

  const parsedFiles = input.files.map((rawFile, index) => {
    if (!rawFile || typeof rawFile !== 'object' || Array.isArray(rawFile)) {
      throw new HTTPException(400, { message: `Phần tử file #${index + 1} không hợp lệ.` })
    }
    const file = rawFile as ImportSkillFileInput
    if (typeof file.filename !== 'string' || !file.filename.trim()) {
      throw new HTTPException(400, { message: `Thiếu tên file ở phần tử #${index + 1}.` })
    }
    if (typeof file.content !== 'string') {
      throw new HTTPException(400, { message: `Nội dung file "${file.filename}" không hợp lệ.` })
    }
    const filename = file.filename.normalize('NFC').trim().slice(0, 255)
    try {
      const parsed = parseMarkdownSkill(file.content, filename)
      return { filename, parsed }
    } catch (error) {
      if (error instanceof HTTPException) {
        throw new HTTPException(error.status, {
          message: `File "${filename}": ${error.message}`,
        })
      }
      throw error
    }
  })

  const created: AiSkillRecord[] = []
  const updatedMap = new Map<number, AiSkillRecord>()
  const skipped: ImportSkillsSkippedItem[] = []

  for (const { filename, parsed } of parsedFiles) {
    const baseSlug = deriveSkillSlug(parsed.name, filename)
    const existing = await findSkillByScopeSlug(db, scope, siteId, baseSlug)
    const timestamp = nowIso()

    if (!existing) {
      try {
        const inserted = await db
          .prepare(
            `INSERT INTO ai_skills (
               slug, name, description, content_md, scope, site_id, is_active,
               source_filename, content_chars, estimated_tokens, created_by, created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             RETURNING ${SKILL_COLUMNS}`,
          )
          .bind(
            baseSlug,
            parsed.name,
            parsed.description,
            parsed.contentMd,
            scope,
            siteId,
            isActive ? 1 : 0,
            filename,
            parsed.contentChars,
            parsed.estimatedTokens,
            userId,
            timestamp,
            timestamp,
          )
          .first<SkillDbRow>()

        if (!inserted) throw new Error('Không thể nhập Skill.')
        if (taskTypes.length > 0) {
          await syncSkillTaskBindings(db, Number(inserted.id), scope, siteId, taskTypes, timestamp)
        }
        const bindingsMap = await loadBindingsBySkillIds(db, [Number(inserted.id)])
        created.push(mapSkillRow(inserted, bindingsMap.get(Number(inserted.id)) ?? []))
      } catch (error) {
        mapSkillConstraintError(error)
      }
      continue
    }

    if (conflictStrategy === 'SKIP') {
      skipped.push({
        filename,
        slug: baseSlug,
        existingSkillId: Number(existing.id),
        reason: `Slug "${baseSlug}" đã tồn tại trong phạm vi này.`,
      })
      continue
    }

    if (conflictStrategy === 'RENAME') {
      const nextSlug = await findAvailableSkillSlug(db, scope, siteId, baseSlug)
      try {
        const inserted = await db
          .prepare(
            `INSERT INTO ai_skills (
               slug, name, description, content_md, scope, site_id, is_active,
               source_filename, content_chars, estimated_tokens, created_by, created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             RETURNING ${SKILL_COLUMNS}`,
          )
          .bind(
            nextSlug,
            parsed.name,
            parsed.description,
            parsed.contentMd,
            scope,
            siteId,
            isActive ? 1 : 0,
            filename,
            parsed.contentChars,
            parsed.estimatedTokens,
            userId,
            timestamp,
            timestamp,
          )
          .first<SkillDbRow>()

        if (!inserted) throw new Error('Không thể nhập Skill.')
        if (taskTypes.length > 0) {
          await syncSkillTaskBindings(db, Number(inserted.id), scope, siteId, taskTypes, timestamp)
        }
        const bindingsMap = await loadBindingsBySkillIds(db, [Number(inserted.id)])
        created.push(mapSkillRow(inserted, bindingsMap.get(Number(inserted.id)) ?? []))
      } catch (error) {
        mapSkillConstraintError(error)
      }
      continue
    }

    // conflictStrategy === 'OVERWRITE'
    const existingId = Number(existing.id)
    const nextIsActive = hasExplicitIsActive ? (isActive ? 1 : 0) : Number(existing.is_active)
    const overwritten = await db
      .prepare(
        `UPDATE ai_skills
         SET name = ?,
             description = ?,
             content_md = ?,
             is_active = ?,
             source_filename = ?,
             content_chars = ?,
             estimated_tokens = ?,
             updated_at = ?
         WHERE id = ?
         RETURNING ${SKILL_COLUMNS}`,
      )
      .bind(
        parsed.name,
        parsed.description,
        parsed.contentMd,
        nextIsActive,
        filename,
        parsed.contentChars,
        parsed.estimatedTokens,
        timestamp,
        existingId,
      )
      .first<SkillDbRow>()

    if (!overwritten) {
      throw new Error('Không thể cập nhật đè Skill.')
    }
    if (hasExplicitTaskTypes) {
      await syncSkillTaskBindings(db, existingId, scope, siteId, taskTypes, timestamp)
    }
    const bindingsMap = await loadBindingsBySkillIds(db, [existingId])
    updatedMap.set(existingId, mapSkillRow(overwritten, bindingsMap.get(existingId) ?? []))
  }

  const updated = Array.from(updatedMap.values())
  return {
    conflictStrategy,
    created,
    updated,
    skipped,
    summary: {
      total: parsedFiles.length,
      createdCount: created.length,
      updatedCount: updated.length,
      skippedCount: skipped.length,
    },
  }
}

export async function reorderTaskSkills(
  db: D1Database,
  input: ReorderTaskSkillsInput,
): Promise<ReorderTaskSkillsResult> {
  const taskType = parseSkillTaskType(input.taskType)
  const scope = parseSkillScope(input.scope)
  const siteId = await resolveScopeSiteId(db, scope, input.siteId)

  if (!Array.isArray(input.items)) {
    throw new HTTPException(400, { message: 'Danh sách sắp xếp (items) phải là một mảng.' })
  }

  const seenSkillIds = new Set<number>()
  const normalizedItems = input.items.map((rawItem, index) => {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new HTTPException(400, { message: `Phần tử thứ tự #${index + 1} không hợp lệ.` })
    }
    const item = rawItem as Record<string, unknown>
    const skillId = parsePositiveInt(item.skillId, `items[${index}].skillId`)
    if (seenSkillIds.has(skillId)) {
      throw new HTTPException(400, { message: `Skill #${skillId} bị lặp trong danh sách sắp xếp.` })
    }
    seenSkillIds.add(skillId)

    if (typeof item.isEnabled !== 'boolean') {
      throw new HTTPException(400, { message: `items[${index}].isEnabled phải là giá trị boolean.` })
    }
    if (typeof item.sortOrder !== 'number' || !Number.isSafeInteger(item.sortOrder) || item.sortOrder < 0) {
      throw new HTTPException(400, { message: `items[${index}].sortOrder phải là số nguyên không âm.` })
    }
    return {
      skillId,
      isEnabled: item.isEnabled,
      sortOrder: item.sortOrder,
    }
  })

  if (normalizedItems.length > 0) {
    const skillIds = normalizedItems.map((item) => item.skillId)
    const foundSkills = new Map<number, { scope: string; site_id: number | null }>()

    for (const chunk of chunkNumbers(skillIds)) {
      const placeholders = chunk.map(() => '?').join(', ')
      const { results } = await db
        .prepare(`SELECT id, scope, site_id FROM ai_skills WHERE id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ id: number; scope: string; site_id: number | null }>()

      for (const row of results) {
        foundSkills.set(Number(row.id), {
          scope: String(row.scope),
          site_id: row.site_id === null || row.site_id === undefined ? null : Number(row.site_id),
        })
      }
    }

    for (const item of normalizedItems) {
      const target = foundSkills.get(item.skillId)
      if (!target) {
        throw new HTTPException(400, { message: `Không tìm thấy Skill #${item.skillId} trong danh sách sắp xếp.` })
      }
      if (scope === 'GLOBAL') {
        if (target.scope !== 'GLOBAL' || target.site_id !== null) {
          throw new HTTPException(400, {
            message: `Skill #${item.skillId} không thuộc phạm vi toàn hệ thống (GLOBAL), không thể sắp xếp chéo phạm vi.`,
          })
        }
      } else if (target.scope !== 'SITE' || target.site_id !== siteId) {
        throw new HTTPException(400, {
          message: `Skill #${item.skillId} không thuộc website đang chọn, không thể cập nhật thứ tự chéo phạm vi.`,
        })
      }
    }

    const timestamp = nowIso()
    await db.batch(
      normalizedItems.map((item) =>
        db
          .prepare(
            `INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(skill_id, task_type) DO UPDATE SET
               is_enabled = excluded.is_enabled,
               sort_order = excluded.sort_order,
               updated_at = excluded.updated_at`,
          )
          .bind(item.skillId, taskType, item.isEnabled ? 1 : 0, item.sortOrder, timestamp, timestamp),
      ),
    )
  }

  const items = await listSkills(db, {
    scope,
    siteId: siteId ?? undefined,
    taskType,
  })

  return {
    taskType,
    scope,
    siteId,
    items,
  }
}

export async function previewTaskPrompt(
  db: D1Database,
  input: PreviewTaskPromptInput,
): Promise<PreviewTaskPromptResult> {
  const taskType = parseSkillTaskType(input.taskType)
  const site = isEmptyOptionalValue(input.siteId) ? null : await resolveActiveSite(db, input.siteId)

  let override: SkillOverride | undefined
  if (input.skillOverride !== undefined && input.skillOverride !== null) {
    override = parseSkillOverride(input.skillOverride)
    if (!override) {
      throw new HTTPException(400, { message: 'Cấu hình skillOverride không hợp lệ.' })
    }
  }

  const bundle = await resolveSkillBundle(db, {
    taskType,
    siteId: site?.id ?? null,
    override,
  })
  const compiled = compileTaskPromptPreview(taskType, site?.brandProfile ?? null, bundle)

  return {
    taskType,
    siteId: site?.id ?? null,
    compiledPrompt: compiled.systemPrompt,
    resolvedSkills: bundle.skills,
    totalChars: bundle.totalChars,
    estimatedTokens: bundle.estimatedTokens,
    exceedsSoftWarning: bundle.exceedsSoftWarning,
    exceedsHardLimit: bundle.exceedsHardLimit,
    warnings: bundle.warnings,
    usedFallback: compiled.usedFallback,
  }
}
