import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../lib/db'
import { sanitizeSiteSlug } from '../seo/sites'
import { syncSkillTaskBindings } from './bindings'
import { findAvailableSkillSlug, findSkillByScopeSlug } from './import'
import { deriveSkillSlug, estimateSkillTokens, parseMarkdownSkill } from './parser'
import type { AiSkillRecord, AiSkillTaskType } from './types'
import { chunkNumbers, isEmptyOptionalValue, loadBindingsBySkillIds, mapSkillConstraintError, mapSkillRow, parseOptionalBoolean, parseOptionalSourceFilename, parsePositiveInt, parseSkillScope, parseSkillTaskType, parseSkillTaskTypes, resolveScopeSiteId, SKILL_COLUMNS, type CreateSkillInput, type ListSkillsFilter, type SkillDbRow, type UpdateSkillInput } from './validators'

export { previewTaskPrompt, reorderTaskSkills } from './bindings'
export { importSkills } from './import'
export { parseConflictStrategy, parsePositiveInt, parseSkillScope, parseSkillTaskType, parseSkillTaskTypes } from './validators'
export type { CreateSkillInput, ImportSkillFileInput, ImportSkillsInput, ImportSkillsResult, ImportSkillsSkippedItem, ListSkillsFilter, PreviewTaskPromptInput, PreviewTaskPromptResult, ReorderTaskSkillsInput, ReorderTaskSkillsResult, UpdateSkillInput } from './validators'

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

