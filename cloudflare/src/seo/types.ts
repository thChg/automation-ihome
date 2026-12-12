import { parseSkillOverride, type SkillOverride } from '../skills/types'

export type SeoRunMode = 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE'
export type SeoIssueType = 'LOW_CTR' | 'QUICK_WIN' | 'DECAY'
export type SeoActionScope = 'META_ONLY' | 'META_AND_FAQ'
export type SeoPostType = 'post' | 'product' | 'page'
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

export interface SeoRunProgress {
  currentStep: SeoRunStepKey
  currentStepLabel: string
  steps: SeoRunStepItem[]
  gscPeriod?: SeoRunGscPeriod
}

export const SEO_RUN_STEP_DEFINITIONS: ReadonlyArray<{ key: SeoRunStepKey; label: string }> = [
  { key: 'INIT', label: 'Khởi tạo & Khóa đợt' },
  { key: 'SYNC_GSC', label: 'Đồng bộ GSC & Lọc URL' },
  { key: 'AUX_SYNC', label: 'Bài nháp AI & Impact 28d' },
  { key: 'PROCESS_URLS', label: 'Phân tích AI & Tối ưu URL' },
  { key: 'FINALIZE', label: 'Tổng kết & Thông báo Zalo' },
]

export function getSeoRunStepLabel(key: SeoRunStepKey): string {
  return SEO_RUN_STEP_DEFINITIONS.find((s) => s.key === key)?.label ?? key
}

export function createInitialRunProgress(startedAt: string, initialSummary?: string): SeoRunProgress {
  const steps: SeoRunStepItem[] = SEO_RUN_STEP_DEFINITIONS.map((def, index) => ({
    key: def.key,
    label: def.label,
    status: index === 0 ? 'RUNNING' : 'PENDING',
    startedAt: index === 0 ? startedAt : null,
    finishedAt: null,
    summary: index === 0 ? (initialSummary ?? 'Đang chờ Cloudflare Workflow khởi chạy…') : null,
  }))
  return {
    currentStep: 'INIT',
    currentStepLabel: getSeoRunStepLabel('INIT'),
    steps,
  }
}

export interface SeoRuleThresholds {
  lowCtr: {
    maxPosition: number
    minImpressions: number
    maxCtr: number
  }
  quickWin: {
    minPosition: number
    maxPosition: number
    minImpressions: number
  }
  decay: {
    minPrevClicks: number
    maxClickDropRatio: number
  }
}

export interface SeoJobConfig {
  siteId?: number
  siteUrl: string
  mode: SeoRunMode
  dryRun: boolean
  autoApplyMeta: boolean
  maxUrlsPerRun: number
  cooldownDays: number
  minConfidenceScore: number
  notifyZaloGroupIds: string[]
  rules: SeoRuleThresholds
  skillOverride?: SkillOverride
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
  postType: SeoPostType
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
    prevImpressions: number
    prevCtr: number
    prevPosition: number
  }
}

export interface SeoWorkflowParams {
  executionId: number
  runId?: number
  retryTaskId?: number
}

export const DEFAULT_SEO_JOB_CONFIG: SeoJobConfig = {
  siteUrl: '',
  mode: 'SYNC_AND_OPTIMIZE',
  dryRun: true,
  autoApplyMeta: false,
  maxUrlsPerRun: 15,
  cooldownDays: 28,
  minConfidenceScore: 80,
  notifyZaloGroupIds: [],
  rules: {
    lowCtr: { maxPosition: 5, minImpressions: 200, maxCtr: 0.02 },
    quickWin: { minPosition: 5.01, maxPosition: 20, minImpressions: 150 },
    decay: { minPrevClicks: 20, maxClickDropRatio: -0.30 },
  },
}

function asObj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clampNumber(value, fallback, min, max))
}

export function parseSeoJobConfig(raw: unknown): SeoJobConfig {
  const input = asObj(raw)
  const rulesInput = asObj(input.rules)
  const lowCtrInput = asObj(rulesInput.lowCtr)
  const quickWinInput = asObj(rulesInput.quickWin)
  const decayInput = asObj(rulesInput.decay)

  const mode: SeoRunMode = input.mode === 'SYNC_ONLY' ? 'SYNC_ONLY' : 'SYNC_AND_OPTIMIZE'
  const rawGroups = Array.isArray(input.notifyZaloGroupIds) ? input.notifyZaloGroupIds : []
  const notifyZaloGroupIds = [...new Set(rawGroups.map((v) => String(v ?? '').trim()).filter(Boolean))]

  const rawSiteId = typeof input.siteId === 'number'
    ? input.siteId
    : typeof input.siteId === 'string' && /^\d+$/.test(input.siteId.trim())
      ? Number(input.siteId.trim())
      : NaN
  const siteId = Number.isSafeInteger(rawSiteId) && rawSiteId > 0 ? rawSiteId : undefined
  const skillOverride = parseSkillOverride(input.skillOverride)

  return {
    ...(siteId !== undefined ? { siteId } : {}),
    ...(skillOverride ? { skillOverride } : {}),
    siteUrl: typeof input.siteUrl === 'string' ? input.siteUrl.trim() : DEFAULT_SEO_JOB_CONFIG.siteUrl,
    mode,
    dryRun: typeof input.dryRun === 'boolean' ? input.dryRun : DEFAULT_SEO_JOB_CONFIG.dryRun,
    autoApplyMeta: typeof input.autoApplyMeta === 'boolean' ? input.autoApplyMeta : DEFAULT_SEO_JOB_CONFIG.autoApplyMeta,
    maxUrlsPerRun: clampInt(input.maxUrlsPerRun, DEFAULT_SEO_JOB_CONFIG.maxUrlsPerRun, 1, 20),
    cooldownDays: clampInt(input.cooldownDays, DEFAULT_SEO_JOB_CONFIG.cooldownDays, 1, 90),
    minConfidenceScore: clampInt(input.minConfidenceScore, DEFAULT_SEO_JOB_CONFIG.minConfidenceScore, 0, 100),
    notifyZaloGroupIds,
    rules: {
      lowCtr: {
        maxPosition: clampNumber(lowCtrInput.maxPosition, DEFAULT_SEO_JOB_CONFIG.rules.lowCtr.maxPosition, 1, 50),
        minImpressions: clampInt(lowCtrInput.minImpressions, DEFAULT_SEO_JOB_CONFIG.rules.lowCtr.minImpressions, 1, 1_000_000),
        maxCtr: clampNumber(lowCtrInput.maxCtr, DEFAULT_SEO_JOB_CONFIG.rules.lowCtr.maxCtr, 0.001, 1),
      },
      quickWin: {
        minPosition: clampNumber(quickWinInput.minPosition, DEFAULT_SEO_JOB_CONFIG.rules.quickWin.minPosition, 1, 50),
        maxPosition: clampNumber(quickWinInput.maxPosition, DEFAULT_SEO_JOB_CONFIG.rules.quickWin.maxPosition, 2, 100),
        minImpressions: clampInt(quickWinInput.minImpressions, DEFAULT_SEO_JOB_CONFIG.rules.quickWin.minImpressions, 1, 1_000_000),
      },
      decay: {
        minPrevClicks: clampInt(decayInput.minPrevClicks, DEFAULT_SEO_JOB_CONFIG.rules.decay.minPrevClicks, 1, 1_000_000),
        maxClickDropRatio: clampNumber(decayInput.maxClickDropRatio, DEFAULT_SEO_JOB_CONFIG.rules.decay.maxClickDropRatio, -0.99, -0.05),
      },
    },
  }
}
