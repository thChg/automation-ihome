import { HTTPException } from 'hono/http-exception'
import { estimateSkillTokens } from './parser'
import {
  SKILL_HARD_CHAR_LIMIT,
  SKILL_SOFT_TOKEN_WARNING,
  type AiSkillRecord,
  type AiSkillScope,
  type AiSkillTaskBinding,
  type AiSkillTaskType,
  type AppliedSkillSnapshot,
  type ResolvedSkillBundle,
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

const VALID_TASK_TYPES = new Set<AiSkillTaskType>([
  'SEO_ARTICLE_WRITING',
  'SEO_AUDIT_OPTIMIZE',
  'COMPETITOR_RESEARCH',
])

const SQL_IN_CHUNK_SIZE = 50

function chunkNumbers(values: number[], size = SQL_IN_CHUNK_SIZE): number[][] {
  const chunks: number[][] = []
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size))
  }
  return chunks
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
    sourceFilename: row.source_filename === null || row.source_filename === undefined ? null : String(row.source_filename),
    contentChars,
    estimatedTokens: estimateSkillTokens(contentChars),
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    taskBindings,
  }
}

function normalizeCustomSkillIds(skillIds?: number[]): number[] {
  if (!Array.isArray(skillIds)) return []
  const seen = new Set<number>()
  const result: number[] = []
  for (const item of skillIds) {
    const id = Number(item)
    if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

function formatViNumber(value: number): string {
  return value.toLocaleString('vi-VN')
}

export async function resolveSkillBundle(
  db: D1Database,
  params: {
    taskType: AiSkillTaskType
    siteId: number | null
    override?: SkillOverride
  },
): Promise<ResolvedSkillBundle> {
  const { taskType, siteId, override } = params
  let orderedRows: SkillDbRow[] = []

  if (override?.mode === 'CUSTOM') {
    const requestedIds = normalizeCustomSkillIds(override.skillIds)
    if (requestedIds.length > 0) {
      const rowById = new Map<number, SkillDbRow>()
      for (const chunk of chunkNumbers(requestedIds)) {
        const placeholders = chunk.map(() => '?').join(', ')
        const sql = siteId !== null
          ? `SELECT id, slug, name, description, content_md, scope, site_id,
                    is_active, source_filename, content_chars, estimated_tokens,
                    created_by, created_at, updated_at
             FROM ai_skills
             WHERE id IN (${placeholders})
               AND is_active = 1
               AND (scope = 'GLOBAL' OR (scope = 'SITE' AND site_id = ?))`
          : `SELECT id, slug, name, description, content_md, scope, site_id,
                    is_active, source_filename, content_chars, estimated_tokens,
                    created_by, created_at, updated_at
             FROM ai_skills
             WHERE id IN (${placeholders})
               AND is_active = 1
               AND scope = 'GLOBAL'`

        const bindArgs = siteId !== null ? [...chunk, siteId] : [...chunk]
        const { results } = await db.prepare(sql).bind(...bindArgs).all<SkillDbRow>()
        for (const row of results) {
          rowById.set(Number(row.id), row)
        }
      }
      for (const id of requestedIds) {
        const matched = rowById.get(id)
        if (matched) orderedRows.push(matched)
      }
    }
  } else {
    const sql = siteId !== null
      ? `SELECT s.id, s.slug, s.name, s.description, s.content_md, s.scope, s.site_id,
                s.is_active, s.source_filename, s.content_chars, s.estimated_tokens,
                s.created_by, s.created_at, s.updated_at
         FROM ai_skills s
         JOIN ai_skill_task_bindings b ON b.skill_id = s.id
         WHERE s.is_active = 1
           AND b.task_type = ?
           AND b.is_enabled = 1
           AND (s.scope = 'GLOBAL' OR (s.scope = 'SITE' AND s.site_id = ?))
         ORDER BY CASE WHEN s.scope = 'GLOBAL' THEN 0 ELSE 1 END ASC, b.sort_order ASC, s.id ASC`
      : `SELECT s.id, s.slug, s.name, s.description, s.content_md, s.scope, s.site_id,
                s.is_active, s.source_filename, s.content_chars, s.estimated_tokens,
                s.created_by, s.created_at, s.updated_at
         FROM ai_skills s
         JOIN ai_skill_task_bindings b ON b.skill_id = s.id
         WHERE s.is_active = 1
           AND b.task_type = ?
           AND b.is_enabled = 1
           AND s.scope = 'GLOBAL'
         ORDER BY CASE WHEN s.scope = 'GLOBAL' THEN 0 ELSE 1 END ASC, b.sort_order ASC, s.id ASC`

    const bindArgs = siteId !== null ? [taskType, siteId] : [taskType]
    const { results } = await db.prepare(sql).bind(...bindArgs).all<SkillDbRow>()
    orderedRows = results
  }

  const skillIds = orderedRows.map((row) => Number(row.id))
  const bindingsMap = await loadBindingsBySkillIds(db, skillIds)
  const skills = orderedRows.map((row) => mapSkillRow(row, bindingsMap.get(Number(row.id)) ?? []))

  const totalChars = skills.reduce((sum, skill) => sum + skill.contentMd.length, 0)
  const estimatedTokens = estimateSkillTokens(totalChars)
  const exceedsSoftWarning = estimatedTokens > SKILL_SOFT_TOKEN_WARNING
  const exceedsHardLimit = totalChars > SKILL_HARD_CHAR_LIMIT

  const warnings: string[] = []
  if (exceedsHardLimit) {
    warnings.push(
      `Tổng dung lượng bộ Skill (${formatViNumber(totalChars)} ký tự) vượt quá giới hạn cứng 80.000 ký tự. Vui lòng tắt bớt hoặc rút gọn Skill trước khi chạy.`,
    )
  } else if (exceedsSoftWarning) {
    warnings.push(
      `Bộ Skill đang áp dụng ước tính ${formatViNumber(estimatedTokens)} token (vượt mức khuyến nghị 6.000 token), có thể làm tăng chi phí và thời gian xử lý AI.`,
    )
  }

  return {
    taskType,
    siteId,
    skills,
    totalChars,
    estimatedTokens,
    exceedsSoftWarning,
    exceedsHardLimit,
    warnings,
  }
}

export function assertWithinHardSkillLimit(bundle: ResolvedSkillBundle): void {
  if (bundle.exceedsHardLimit) {
    throw new HTTPException(400, {
      message: `Tổng dung lượng bộ Skill (${formatViNumber(bundle.totalChars)} ký tự) vượt quá giới hạn tối đa 80.000 ký tự. Vui lòng tắt bớt hoặc rút gọn Skill trước khi chạy.`,
    })
  }
}

export function toAppliedSkillSnapshots(bundle: ResolvedSkillBundle): AppliedSkillSnapshot[] {
  return bundle.skills.map((skill) => ({
    id: skill.id,
    name: skill.name,
    slug: skill.slug,
    scope: skill.scope,
  }))
}
