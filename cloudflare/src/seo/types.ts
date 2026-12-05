export type SeoRunMode = 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE'
export type SeoIssueType = 'LOW_CTR' | 'QUICK_WIN' | 'DECAY'
export type SeoActionScope = 'META_ONLY' | 'META_AND_FAQ'
export type SeoPostType = 'post' | 'product'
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
  siteUrl: string
  mode: SeoRunMode
  dryRun: boolean
  autoApplyMeta: boolean
  maxUrlsPerRun: number
  cooldownDays: number
  minConfidenceScore: number
  notifyZaloGroupIds: string[]
  rules: SeoRuleThresholds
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

  return {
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
