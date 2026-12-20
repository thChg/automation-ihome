import { apiClient } from './client'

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

export interface ListSkillsParams {
  scope?: AiSkillScope
  siteId?: number
  includeGlobal?: boolean
  taskType?: AiSkillTaskType
  activeOnly?: boolean
}

export interface CreateSkillPayload {
  name?: string
  description?: string
  slug?: string
  contentMd: string
  sourceFilename?: string | null
  scope?: AiSkillScope
  siteId?: number | null
  isActive?: boolean
  taskTypes?: AiSkillTaskType[]
}

export interface UpdateSkillPayload {
  name?: string
  description?: string
  slug?: string
  contentMd?: string
  sourceFilename?: string | null
  scope?: AiSkillScope
  siteId?: number | null
  isActive?: boolean
  taskTypes?: AiSkillTaskType[]
}

export interface BulkImportSkillFile {
  filename: string
  content: string
}

export interface BulkImportSkillsPayload {
  files: BulkImportSkillFile[]
  scope?: AiSkillScope
  siteId?: number | null
  taskTypes?: AiSkillTaskType[]
  conflictStrategy?: SkillConflictStrategy
  isActive?: boolean
}

export interface BulkImportSkillsSkippedItem {
  filename: string
  slug: string
  existingSkillId: number
  reason: string
}

export interface BulkImportSkillsResponse {
  conflictStrategy: SkillConflictStrategy
  created: AiSkillRecord[]
  updated: AiSkillRecord[]
  skipped: BulkImportSkillsSkippedItem[]
  summary: {
    total: number
    createdCount: number
    updatedCount: number
    skippedCount: number
  }
}

export interface DeleteSkillResponse {
  deleted: true
  id: number
  slug: string
}

export interface UpdateTaskOrderItem {
  skillId: number
  isEnabled: boolean
  sortOrder: number
}

export interface UpdateTaskOrderPayload {
  taskType: AiSkillTaskType
  scope: AiSkillScope
  siteId?: number | null
  items: UpdateTaskOrderItem[]
}

export interface UpdateTaskOrderResponse {
  taskType: AiSkillTaskType
  scope: AiSkillScope
  siteId: number | null
  items: AiSkillRecord[]
}

export interface PreviewSkillsPayload {
  taskType: AiSkillTaskType
  siteId?: number | null
  skillOverride?: SkillOverride
}

export interface PreviewSkillsResponse {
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

function buildSkillsListUrl(params?: ListSkillsParams): string {
  if (!params) return '/automation/skills'
  const query = new URLSearchParams()
  if (params.scope) query.set('scope', params.scope)
  if (params.siteId != null) query.set('siteId', String(params.siteId))
  if (params.includeGlobal !== undefined) query.set('includeGlobal', String(params.includeGlobal))
  if (params.taskType) query.set('taskType', params.taskType)
  if (params.activeOnly !== undefined) query.set('activeOnly', String(params.activeOnly))
  const qs = query.toString()
  return qs ? `/automation/skills?${qs}` : '/automation/skills'
}

export const skillsApi = {
  list: (params?: ListSkillsParams) =>
    apiClient.get<AiSkillRecord[]>(buildSkillsListUrl(params)),
  get: (id: number) =>
    apiClient.get<AiSkillRecord>(`/automation/skills/${id}`),
  create: (payload: CreateSkillPayload) =>
    apiClient.post<AiSkillRecord>('/automation/skills', payload),
  bulkImport: (payload: BulkImportSkillsPayload) =>
    apiClient.post<BulkImportSkillsResponse>('/automation/skills/import', payload),
  update: (id: number, payload: UpdateSkillPayload) =>
    apiClient.patch<AiSkillRecord>(`/automation/skills/${id}`, payload),
  remove: (id: number) =>
    apiClient.delete<DeleteSkillResponse>(`/automation/skills/${id}`),
  updateTaskOrder: (payload: UpdateTaskOrderPayload) =>
    apiClient.put<UpdateTaskOrderResponse>('/automation/skills/task-order', payload),
  preview: (payload: PreviewSkillsPayload) =>
    apiClient.post<PreviewSkillsResponse>('/automation/skills/preview', payload),
}
