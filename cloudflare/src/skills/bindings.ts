import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../lib/db'
import { getSeoSiteById } from '../seo/sites'
import { compileTaskPromptPreview } from './compiler'
import { resolveSkillBundle } from './resolver'
import { parseSkillOverride, type AiSkillRecord, type AiSkillScope, type AiSkillTaskType, type SkillOverride } from './types'
import { listSkills } from './service'
import { chunkNumbers, isEmptyOptionalValue, loadBindingsBySkillIds, mapSkillRow, parsePositiveInt, parseSkillScope, parseSkillTaskType, resolveActiveSite, resolveScopeSiteId, SKILL_COLUMNS, type PreviewTaskPromptInput, type PreviewTaskPromptResult, type ReorderTaskSkillsInput, type ReorderTaskSkillsResult, type SkillDbRow } from './validators'

export async function getNextSortOrderForTask(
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

export async function syncSkillTaskBindings(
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
