import { apiClient } from './client'

export type SeoRunMode = 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE'
export type SeoIssueType = 'LOW_CTR' | 'QUICK_WIN' | 'DECAY'
export type SeoActionScope = 'META_ONLY' | 'META_AND_FAQ'
export type SeoTaskStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'DRY_RUN_READY'
  | 'PENDING_APPROVAL'
  | 'NEEDS_REVIEW'
  | 'APPLIED'
  | 'SKIPPED'
  | 'FAILED'
export type SeoImpactStatus = 'IMPROVED' | 'NO_CHANGE' | 'DECLINED'
export type SeoRunStepKey = 'INIT' | 'SYNC_GSC' | 'AUX_SYNC' | 'PROCESS_URLS' | 'FINALIZE'
export type SeoRunStepStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'SKIPPED' | 'FAILED'

export interface SeoRunStepItem {
  key: SeoRunStepKey
  label: string
  status: SeoRunStepStatus
  startedAt: string | null
  finishedAt: string | null
  summary: string | null
}

export interface SeoRunGscPeriod {
  currentStart: string
  currentEnd: string
  prevStart: string
  prevEnd: string
  anchoredToLatestData?: boolean
}

export interface SeoJobConfig {
  siteUrl: string
  mode: SeoRunMode
  dryRun: boolean
  autoApplyMeta: boolean
  maxUrlsPerRun: number
  cooldownDays: number
  minConfidenceScore: number
  notifyZaloGroupIds: string[]
  rules: {
    lowCtr: { maxPosition: number; minImpressions: number; maxCtr: number }
    quickWin: { minPosition: number; maxPosition: number; minImpressions: number }
    decay: { minPrevClicks: number; maxClickDropRatio: number }
  }
}

export interface SeoConfigResponse {
  jobId: number
  name: string
  status: 'ACTIVE' | 'DISABLED'
  scheduleType: string
  timezone: string
  scheduleConfig: Record<string, unknown>
  nextExecutionAt: string
  lastExecutionAt: string | null
  config: SeoJobConfig
  updatedAt: string
}

export interface SeoDailyPoint {
  date: string
  clicks: number
  impressions: number
  ctr: number
  position: number
  period: 'current' | 'previous'
}

export interface SeoOptimizationRun {
  id: number
  executionId: number
  workflowInstanceId: string | null
  siteUrl: string
  mode: SeoRunMode
  dryRun: number
  status: 'RUNNING' | 'COMPLETED' | 'PARTIAL_FAILED' | 'FAILED' | 'CANCELLED'
  totalUrls: number
  processedUrls: number
  appliedUrls: number
  pendingApprovalUrls: number
  skippedUrls: number
  failedUrls: number
  totalTokens: number
  notifiedAt: string | null
  startedAt: string
  finishedAt: string | null
  errorDetails?: string | null
  currentStep?: SeoRunStepKey
  currentStepLabel?: string
  steps?: SeoRunStepItem[]
  gscPeriod?: SeoRunGscPeriod | null
  workflowEngineStatus?: string | null
}

export interface SeoOverviewResponse {
  siteUrl: string
  period: {
    currentStart: string
    currentEnd: string
    prevStart: string
    prevEnd: string
    days: number
  }
  kpis: {
    clicks: number
    prevClicks: number
    clicksDeltaPct: number
    impressions: number
    prevImpressions: number
    impressionsDeltaPct: number
    ctr: number
    prevCtr: number
    ctrDeltaPct: number
    position: number
    prevPosition: number
    positionDelta: number
  }
  pendingReviewCount: number
  impactSummary: {
    evaluated: number
    improved: number
    declined: number
    noChange: number
  }
  latestRun: SeoOptimizationRun | null
  dailySeries: SeoDailyPoint[]
}

export interface SeoAiProposal {
  reason: string
  action_scope: SeoActionScope
  new_rank_math_title: string
  new_rank_math_description: string
  suggested_faq_html?: string | null
  content_recommendations: string[]
  confidence_score: number
}

export interface SeoWpSnapshot {
  wpPostId: number
  postType: 'post' | 'product'
  slug: string
  link: string
  status: string
  title: string
  content: string
  excerpt: string
  rankMath: {
    focusKeyword: string | null
    seoTitle: string | null
    description: string | null
  }
  hasFlatsomeShortcodes: boolean
  hasExistingFaq: boolean
  gscBaseline?: {
    clicks: number
    impressions: number
    ctr: number
    position: number
    prevClicks: number
  }
}

export interface SeoUrlTask {
  id: number
  runId: number
  url: string
  wpPostId: number | null
  postType: 'post' | 'product' | null
  issueType: SeoIssueType
  actionScope: SeoActionScope | null
  hasExistingFaq: number
  currentStep: string
  status: SeoTaskStatus
  confidenceScore: number | null
  guardrailIssues: string[]
  topQueriesJson: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>
  beforeJson: SeoWpSnapshot | null
  proposalJson: SeoAiProposal | null
  tokenUsageJson: { promptTokens?: number; completionTokens?: number; totalTokens?: number }
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}

export interface SeoRunDetailResponse extends SeoOptimizationRun {
  tasks: SeoUrlTask[]
}

export interface SeoTaskLog {
  id: number
  taskId: number
  level: 'INFO' | 'WARN' | 'ERROR'
  stepName: string
  message: string
  metadata: Record<string, unknown>
  createdAt: string
}

export interface SeoHistoryItem {
  id: number
  taskId: number
  wpPostId: number
  postType: 'post' | 'product'
  url: string
  actionScope: SeoActionScope
  beforeJson: SeoWpSnapshot
  afterJson: {
    rankMath: { focusKeyword: string | null; seoTitle: string; description: string }
    content: string
    contentModified?: boolean
  }
  aiReasoning: string | null
  appliedBy: string
  appliedAt: string
  isRolledBack: number
  rolledBackAt: string | null
  baselineClicks: number
  baselineImpressions: number
  baselineCtr: number
  baselinePosition: number
  post28dClicks: number | null
  post28dImpressions: number | null
  post28dCtr: number | null
  post28dPosition: number | null
  impactStatus: SeoImpactStatus | null
  impactEvaluatedAt: string | null
}

export interface SeoTrackedArticle {
  id: number
  executionId: number | null
  wpPostId: number
  url: string
  title: string
  focusKeyword: string | null
  wpStatus: 'draft' | 'publish' | 'trash'
  lastSyncedAt: string | null
  publishedAt: string
  clicks: number | null
  impressions: number | null
  ctr: number | null
  position: number | null
  periodEndDate: string | null
}

export const seoApi = {
  getConfig: () => apiClient.get<SeoConfigResponse>('/automation/seo/config'),
  updateConfig: (payload: Partial<SeoJobConfig> & { status?: 'ACTIVE' | 'DISABLED' }) =>
    apiClient.patch<SeoConfigResponse>('/automation/seo/config', payload),
  startRun: (mode: SeoRunMode = 'SYNC_AND_OPTIMIZE') =>
    apiClient.post<{ runId: number; executionId: number; workflowInstanceId: string; mode: SeoRunMode; dryRun: boolean }>(
      '/automation/seo/runs',
      { mode },
    ),
  getOverview: (days = 28) => apiClient.get<SeoOverviewResponse>(`/automation/seo/overview?days=${days}`),
  listRuns: () => apiClient.get<SeoOptimizationRun[]>('/automation/seo/runs'),
  getRun: (id: number) => apiClient.get<SeoRunDetailResponse>(`/automation/seo/runs/${id}`),
  cancelRun: (id: number) =>
    apiClient.post<{ runId: number; status: 'CANCELLED'; terminatedEngine: boolean }>(`/automation/seo/runs/${id}/cancel`),
  getTaskLogs: (taskId: number) => apiClient.get<SeoTaskLog[]>(`/automation/seo/tasks/${taskId}/logs`),
  approveTask: (
    taskId: number,
    overrides?: { seoTitle?: string; seoDescription?: string; applyFaq?: boolean; replaceExistingFaq?: boolean; faqHtml?: string },
  ) => apiClient.post<{ historyId: number; actionScope: SeoActionScope }>(`/automation/seo/tasks/${taskId}/approve`, overrides || {}),
  rejectTask: (taskId: number) => apiClient.post<SeoUrlTask>(`/automation/seo/tasks/${taskId}/reject`),
  retryTask: (taskId: number) =>
    apiClient.post<{ taskId: number; runId: number; workflowInstanceId: string }>(`/automation/seo/tasks/${taskId}/retry`),
  listHistory: () => apiClient.get<SeoHistoryItem[]>('/automation/seo/history'),
  rollbackHistory: (historyId: number) =>
    apiClient.post<{ historyId: number; wpPostId: number; restoredContent: boolean }>(`/automation/seo/history/${historyId}/rollback`),
  listTrackedArticles: () => apiClient.get<SeoTrackedArticle[]>('/automation/seo/tracked-articles'),
  listGscSites: () => apiClient.get<{ sites: Array<{ siteUrl: string; permissionLevel: string }> }>('/automation/integrations/google/gsc-sites'),
  saveGscProperty: (siteUrl: string) => apiClient.post('/automation/integrations/google/gsc-property', { siteUrl }),
}
