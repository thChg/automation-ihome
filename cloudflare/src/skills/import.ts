import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../lib/db'
import { deriveSkillSlug, estimateSkillTokens, parseMarkdownSkill } from './parser'
import { syncSkillTaskBindings } from './bindings'
import type { AiSkillRecord, AiSkillScope, AiSkillTaskType } from './types'
import { loadBindingsBySkillIds, mapSkillConstraintError, mapSkillRow, MAX_IMPORT_BATCH_FILES, parseConflictStrategy, parseOptionalBoolean, parseOptionalSourceFilename, parseSkillScope, parseSkillTaskTypes, resolveScopeSiteId, SKILL_COLUMNS, type ImportSkillFileInput, type ImportSkillsInput, type ImportSkillsResult, type ImportSkillsSkippedItem, type SkillDbRow } from './validators'

export async function findSkillByScopeSlug(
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

export async function findAvailableSkillSlug(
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

