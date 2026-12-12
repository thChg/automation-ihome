export type AiSkillScope = 'GLOBAL' | 'SITE'

export type AiSkillTaskType =
  | 'SEO_ARTICLE_WRITING'
  | 'SEO_AUDIT_OPTIMIZE'
  | 'COMPETITOR_RESEARCH'
  | 'WOOCOMMERCE_PRODUCT_WRITING'

export type SkillConflictStrategy = 'OVERWRITE' | 'RENAME' | 'SKIP'

export interface SkillOverride {
  mode: 'DEFAULT' | 'CUSTOM'
  skillIds?: number[]
}

export interface AiSkillTaskBinding {
  taskType: AiSkillTaskType
  isEnabled: boolean
  sortOrder: number
}

export interface AiSkillRecord {
  id: number
  slug: string
  name: string
  description: string
  contentMd: string
  scope: AiSkillScope
  siteId: number | null
  isActive: boolean
  sourceFilename: string | null
  contentChars: number
  estimatedTokens: number
  createdBy: number | null
  createdAt: string
  updatedAt: string
  taskBindings: AiSkillTaskBinding[]
}

export interface AppliedSkillSnapshot {
  id: number
  name: string
  slug: string
  scope: AiSkillScope
}

export interface ResolvedSkillBundle {
  taskType: AiSkillTaskType
  siteId: number | null
  skills: AiSkillRecord[]
  totalChars: number
  estimatedTokens: number
  exceedsSoftWarning: boolean
  exceedsHardLimit: boolean
  warnings: string[]
}

export interface CompiledPromptResult {
  systemPrompt: string
  bundle: ResolvedSkillBundle
  usedFallback: boolean
}

export const AI_SKILL_TASK_TYPES: readonly AiSkillTaskType[] = [
  'SEO_ARTICLE_WRITING',
  'SEO_AUDIT_OPTIMIZE',
  'COMPETITOR_RESEARCH',
  'WOOCOMMERCE_PRODUCT_WRITING',
] as const

export const MAX_SKILL_FILE_BYTES = 102_400
export const SKILL_SOFT_TOKEN_WARNING = 6_000
export const SKILL_HARD_CHAR_LIMIT = 80_000

/**
 * Parses an untrusted skillOverride payload into a validated SkillOverride,
 * deduplicating positive integer skillIds while preserving their original order.
 */
export function parseSkillOverride(raw: unknown): SkillOverride | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const input = raw as Record<string, unknown>
  if (input.mode === 'DEFAULT') {
    return { mode: 'DEFAULT' }
  }
  if (input.mode !== 'CUSTOM') {
    return undefined
  }

  const seen = new Set<number>()
  const skillIds: number[] = []
  if (Array.isArray(input.skillIds)) {
    for (const item of input.skillIds) {
      let id = NaN
      if (typeof item === 'number') {
        id = item
      } else if (typeof item === 'string') {
        const trimmed = item.trim()
        if (/^\d+$/.test(trimmed)) {
          id = Number(trimmed)
        }
      }
      if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id)
        skillIds.push(id)
      }
    }
  }

  return { mode: 'CUSTOM', skillIds }
}
