import type { SkillOverride } from '../../api/skills.api.ts'

export type JobDraft = {
  siteId: string
  name: string
  jobType: 'SEO_ARTICLE_GENERATION' | 'ZALO_MESSAGING'
  scheduleType: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CRON'
  cronExpression: string
  hour: string
  minute: string
  spreadsheetId: string
  sheetName: string
  keywordColumn: string
  statusColumn: string
  titleColumn: string
  urlColumn: string
  publicationMode: 'DRAFT' | 'PUBLISH'
  skillOverride: SkillOverride
  recipientGroupIds: string
  messageText: string
}

export function parseJobSkillOverride(raw: unknown): SkillOverride {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { mode: 'DEFAULT' }
  }
  const record = raw as Record<string, unknown>
  if (record.mode !== 'CUSTOM') {
    return { mode: 'DEFAULT' }
  }

  const seen = new Set<number>()
  const skillIds: number[] = []
  if (Array.isArray(record.skillIds)) {
    for (const item of record.skillIds) {
      const parsed =
        typeof item === 'number'
          ? item
          : typeof item === 'string' && /^\d+$/.test(item.trim())
            ? Number(item.trim())
            : Number.NaN
      if (Number.isSafeInteger(parsed) && parsed > 0 && !seen.has(parsed)) {
        seen.add(parsed)
        skillIds.push(parsed)
      }
    }
  }

  return { mode: 'CUSTOM', skillIds }
}

export function serializeJobSkillOverride(override: SkillOverride): SkillOverride {
  return override.mode === 'CUSTOM'
    ? { mode: 'CUSTOM', skillIds: [...(override.skillIds ?? [])] }
    : { mode: 'DEFAULT' }
}

export function emptyJobDraft(): JobDraft {
  return {
    siteId: '',
    name: '',
    jobType: 'SEO_ARTICLE_GENERATION',
    scheduleType: 'DAILY',
    cronExpression: '',
    hour: '9',
    minute: '0',
    spreadsheetId: '',
    sheetName: '',
    keywordColumn: 'Keyword',
    statusColumn: 'Status',
    titleColumn: 'Title',
    urlColumn: 'URL',
    publicationMode: 'DRAFT',
    skillOverride: { mode: 'DEFAULT' },
    recipientGroupIds: '',
    messageText: '',
  }
}

export function resolveDefaultJobSiteId(
  currentSiteId: string,
  sites: ReadonlyArray<{ id: number; isDefault?: boolean }>,
): string {
  if (currentSiteId.trim()) return currentSiteId
  const defaultSite = sites.find((site) => site.isDefault) ?? sites[0]
  return defaultSite ? String(defaultSite.id) : ''
}
