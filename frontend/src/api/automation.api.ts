import { apiClient } from './client'
import type { SkillOverride } from './skills.api'

export type JobType = 'SEO_ARTICLE_GENERATION' | 'ZALO_MESSAGING' | 'SEO_GSC_OPTIMIZATION'
export type JobStatus = 'ACTIVE' | 'DISABLED'
export type ScheduleType = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CRON'

export type AutomationJobConfig = Record<string, unknown> & {
  skillOverride?: SkillOverride
}

export type AutomationJob = {
  id: number
  siteId?: number | null
  name: string
  description: string | null
  jobType: JobType
  status: JobStatus
  scheduleType: ScheduleType
  cronExpression: string | null
  timezone: string
  scheduleConfig: Record<string, unknown>
  jobConfig: AutomationJobConfig
  retryLimit: number
  timeoutSeconds: number
  nextExecutionAt: string
  lastExecutionAt: string | null
  createdAt: string
  updatedAt: string
}

export type Execution = {
  id: number
  executionId: string
  jobId: number
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELLED'
  triggerType: 'MANUAL' | 'SCHEDULED'
  startedAt: string | null
  completedAt: string | null
  durationMs: number | null
  retryCount: number
  inputSnapshot: Record<string, unknown>
  outputSummary: Record<string, unknown>
  errorDetails: string | null
  createdAt: string
}

export type DashboardSummary = {
  totalJobs: number
  activeJobs: number
  disabledJobs: number
  runningExecutions: number
  successfulExecutions: number
  failedExecutions: number
  failedJobs: number
  recentExecutions: Execution[]
  upcomingJobs: AutomationJob[]
}

export type CreateAutomationJob = {
  siteId?: number | null
  name: string
  description?: string
  jobType: JobType
  status?: JobStatus
  scheduleType: ScheduleType
  cronExpression?: string
  timezone?: string
  scheduleConfig?: Record<string, unknown>
  jobConfig?: AutomationJobConfig
  retryLimit?: number
  timeoutSeconds?: number
}

export type Integration = {
  id: number
  integrationType: 'GOOGLE' | 'AI' | 'WORDPRESS' | 'ZALO' | 'SERPER' | 'BROWSER_RENDERING'
  name: string
  status: 'CONNECTED' | 'DISCONNECTED'
  config: Record<string, unknown>
  connected: boolean
  updatedAt: string
}

export const automationApi = {
  summary: () => apiClient.get<DashboardSummary>('/automation/jobs/dashboard'),
  listJobs: () => apiClient.get<AutomationJob[]>('/automation/jobs'),
  getJob: (id: number) => apiClient.get<AutomationJob>(`/automation/jobs/${id}`),
  createJob: (payload: CreateAutomationJob) => apiClient.post<AutomationJob>('/automation/jobs', payload),
  updateJob: (id: number, payload: Partial<CreateAutomationJob>) => apiClient.patch<AutomationJob>(`/automation/jobs/${id}`, payload),
  setJobStatus: (id: number, status: JobStatus) => apiClient.patch<AutomationJob>(`/automation/jobs/${id}/status`, { status }),
  deleteJob: (id: number) => apiClient.delete(`/automation/jobs/${id}`),
  runJob: (id: number) => apiClient.post<Execution>(`/automation/jobs/${id}/run`),
  listExecutions: () => apiClient.get<Execution[]>('/automation/executions'),
  getExecution: (id: number) => apiClient.get<Execution>(`/automation/executions/${id}`),
  listExecutionLogs: (id: number) => apiClient.get<Array<{ id: number; level: string; message: string; metadata: Record<string, unknown>; createdAt: string }>>(`/automation/executions/${id}/logs`),
  listIntegrations: () => apiClient.get<Integration[]>('/automation/integrations'),
  saveWordPress: (payload: { name?: string; siteUrl: string; username: string; applicationPassword: string }) => apiClient.post<Integration>('/automation/integrations/wordpress/wordpress', payload),
  saveAi: (payload: { name?: string; baseUrl?: string; model?: string }) => apiClient.post<Integration>('/automation/integrations/ai/ai', payload),
  saveZalo: (payload: { name?: string; oaId?: string }) => apiClient.post<Integration>('/automation/integrations/zalo', payload),
  saveSerperIntegration: (payload: { apiKey: string; name?: string }) => apiClient.post<Integration>('/automation/integrations/serper', payload),
  saveBrowserRenderingIntegration: (payload: { accountId: string; apiToken: string; name?: string }) => apiClient.post<Integration>('/automation/integrations/browser-rendering', payload),
  disconnectIntegration: (type: Integration['integrationType']) => apiClient.patch<Integration>(`/automation/integrations/${type}/disconnect`),
  googleAuthorize: () => apiClient.get<{ url: string }>('/automation/integrations/google/authorize'),
  googleSheets: (spreadsheetId: string) => apiClient.post<Array<{ title?: string; sheetId?: number }>>('/automation/integrations/google/sheets', { spreadsheetId }),
  googlePreview: (spreadsheetId: string, range: string) => apiClient.post<unknown[][]>('/automation/integrations/google/preview', { spreadsheetId, range }),
  zaloAuthorize: () => apiClient.get<{ state: string; appId: string; redirectUri: string; codeChallenge: string; limitation: string }>('/automation/integrations/zalo/authorize'),
  zaloRefresh: () => apiClient.post<Integration>('/automation/integrations/zalo/refresh'),
  zaloTestSend: (groupId: string, message: string) => apiClient.post<{ accepted: boolean; messageId?: string; deliveryStatus: string }>('/automation/integrations/zalo/test-send', { groupId, message }),
  listZaloGroups: () => apiClient.get<{ total: number; groups: Array<{ groupId: string; name: string }> }>('/automation/integrations/zalo/groups'),
}
