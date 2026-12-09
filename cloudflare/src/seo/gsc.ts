import { isUnsupportedSeoUrl, normalizeSeoUrl } from './guardrails'
import type { SeoImpactStatus, SeoIssueType, SeoJobConfig } from './types'

export interface GscMetricTotals {
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export interface GscDailyMetric extends GscMetricTotals {
  date: string
}

export interface GscPageMetric extends GscMetricTotals {
  url: string
}

export interface GscQueryMetric extends GscMetricTotals {
  query: string
}

export interface GscCandidateUrl extends GscPageMetric {
  prevClicks: number
  prevImpressions: number
  prevCtr: number
  prevPosition: number
  issueType: SeoIssueType
  opportunityScore: number
}

interface GscSearchAnalyticsRow {
  keys?: string[]
  clicks?: number
  impressions?: number
  ctr?: number
  position?: number
}

const GSC_BASE = 'https://www.googleapis.com/webmasters/v3'

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days))
}

export function addIsoDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`)
  return formatUtcDate(addUtcDays(date, days))
}

export function computeGscPeriodsFromEndDate(endDateIso: string): {
  currentStart: string
  currentEnd: string
  prevStart: string
  prevEnd: string
} {
  const currentEndDate = new Date(`${endDateIso}T00:00:00.000Z`)
  const currentStartDate = addUtcDays(currentEndDate, -27)
  const prevEndDate = addUtcDays(currentStartDate, -1)
  const prevStartDate = addUtcDays(prevEndDate, -27)
  return {
    currentStart: formatUtcDate(currentStartDate),
    currentEnd: formatUtcDate(currentEndDate),
    prevStart: formatUtcDate(prevStartDate),
    prevEnd: formatUtcDate(prevEndDate),
  }
}

export function computeGscPeriods(now = new Date()): {
  currentStart: string
  currentEnd: string
  prevStart: string
  prevEnd: string
} {
  const currentEndDate = addUtcDays(now, -3)
  return computeGscPeriodsFromEndDate(formatUtcDate(currentEndDate))
}

export async function listGscSites(accessToken: string): Promise<Array<{ siteUrl: string; permissionLevel: string }>> {
  const response = await fetch(`${GSC_BASE}/sites`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new Error(`GSC sites request failed with status ${response.status}`)
  }
  const data = (await response.json()) as { siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }> }
  return (data.siteEntry || [])
    .filter((entry) => typeof entry.siteUrl === 'string' && entry.siteUrl.length > 0)
    .map((entry) => ({
      siteUrl: String(entry.siteUrl),
      permissionLevel: String(entry.permissionLevel || 'unknown'),
    }))
}

async function querySearchAnalytics(
  accessToken: string,
  siteUrl: string,
  body: Record<string, unknown>,
): Promise<GscSearchAnalyticsRow[]> {
  const response = await fetch(`${GSC_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ dataState: 'final', ...body }),
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new Error(`GSC searchAnalytics request failed with status ${response.status}`)
  }
  const data = (await response.json()) as { rows?: GscSearchAnalyticsRow[] }
  return data.rows || []
}

export async function fetchGscDailySiteMetrics(
  accessToken: string,
  siteUrl: string,
  startDate: string,
  endDate: string,
): Promise<GscDailyMetric[]> {
  const rows = await querySearchAnalytics(accessToken, siteUrl, {
    startDate,
    endDate,
    dimensions: ['date'],
    rowLimit: 500,
  })
  return rows
    .filter((row) => row.keys?.[0])
    .map((row) => ({
      date: String(row.keys![0]),
      clicks: Math.round(Number(row.clicks || 0)),
      impressions: Math.round(Number(row.impressions || 0)),
      ctr: Number(row.ctr || 0),
      position: Number(row.position || 0),
    }))
}

export async function fetchGscPageMetrics(
  accessToken: string,
  siteUrl: string,
  startDate: string,
  endDate: string,
  pageFilterUrl?: string,
): Promise<GscPageMetric[]> {
  const payload: Record<string, unknown> = {
    startDate,
    endDate,
    dimensions: ['page'],
    rowLimit: 1000,
  }
  if (pageFilterUrl) {
    payload.dimensionFilterGroups = [
      {
        filters: [{ dimension: 'page', operator: 'equals', expression: pageFilterUrl }],
      },
    ]
  }
  const rows = await querySearchAnalytics(accessToken, siteUrl, payload)
  return rows
    .filter((row) => row.keys?.[0])
    .map((row) => ({
      url: String(row.keys![0]),
      clicks: Math.round(Number(row.clicks || 0)),
      impressions: Math.round(Number(row.impressions || 0)),
      ctr: Number(row.ctr || 0),
      position: Number(row.position || 0),
    }))
}

export async function fetchGscTopQueriesForUrl(
  accessToken: string,
  siteUrl: string,
  pageUrl: string,
  startDate: string,
  endDate: string,
  limit = 10,
): Promise<GscQueryMetric[]> {
  const rows = await querySearchAnalytics(accessToken, siteUrl, {
    startDate,
    endDate,
    dimensions: ['query'],
    rowLimit: limit,
    dimensionFilterGroups: [
      {
        filters: [{ dimension: 'page', operator: 'equals', expression: pageUrl }],
      },
    ],
  })
  return rows
    .filter((row) => row.keys?.[0])
    .map((row) => ({
      query: String(row.keys![0]),
      clicks: Math.round(Number(row.clicks || 0)),
      impressions: Math.round(Number(row.impressions || 0)),
      ctr: Number(row.ctr || 0),
      position: Number(row.position || 0),
    }))
}

export function classifyUrlIssue(
  current: GscMetricTotals,
  prev: GscMetricTotals,
  config: SeoJobConfig,
): { issueType: SeoIssueType; opportunityScore: number } | null {
  const { lowCtr, decay, quickWin } = config.rules

  if (
    current.position > 0
    && current.position <= lowCtr.maxPosition
    && current.impressions >= lowCtr.minImpressions
    && current.ctr < lowCtr.maxCtr
  ) {
    return {
      issueType: 'LOW_CTR',
      opportunityScore: Math.round(current.impressions * (1 - current.ctr) * 100) / 100,
    }
  }

  if (prev.clicks >= decay.minPrevClicks) {
    const dropRatio = (current.clicks - prev.clicks) / prev.clicks
    if (Number.isFinite(dropRatio) && dropRatio <= decay.maxClickDropRatio) {
      return {
        issueType: 'DECAY',
        opportunityScore: Math.max(0, prev.clicks - current.clicks) * 10,
      }
    }
  }

  if (
    current.position >= quickWin.minPosition
    && current.position <= quickWin.maxPosition
    && current.impressions >= quickWin.minImpressions
  ) {
    return {
      issueType: 'QUICK_WIN',
      opportunityScore: Math.round((current.impressions / Math.max(1, current.position)) * 100) / 100,
    }
  }

  return null
}

export function classifyAndRankCandidates(
  current: GscPageMetric[],
  previous: GscPageMetric[],
  config: SeoJobConfig,
  blockedUrls: Set<string>,
  extraExcludedPrefixes?: string[],
): GscCandidateUrl[] {
  const normalizedBlocked = new Set<string>()
  for (const url of blockedUrls) {
    try {
      normalizedBlocked.add(normalizeSeoUrl(url))
    } catch {
      normalizedBlocked.add(url)
    }
  }

  const prevByNorm = new Map<string, GscPageMetric>()
  for (const row of previous) {
    try {
      const norm = normalizeSeoUrl(row.url)
      const existing = prevByNorm.get(norm)
      if (!existing || row.impressions > existing.impressions) {
        prevByNorm.set(norm, row)
      }
    } catch {
      // ignore invalid URLs
    }
  }

  const seen = new Set<string>()
  const candidates: GscCandidateUrl[] = []

  for (const row of current) {
    let norm: string
    try {
      norm = normalizeSeoUrl(row.url)
    } catch {
      continue
    }
    if (seen.has(norm) || normalizedBlocked.has(norm) || isUnsupportedSeoUrl(norm, extraExcludedPrefixes)) continue
    seen.add(norm)

    const prev = prevByNorm.get(norm) || { clicks: 0, impressions: 0, ctr: 0, position: 0 }
    const classified = classifyUrlIssue(row, prev, config)
    if (!classified) continue

    candidates.push({
      url: norm,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
      prevClicks: prev.clicks,
      prevImpressions: prev.impressions,
      prevCtr: prev.ctr,
      prevPosition: prev.position,
      issueType: classified.issueType,
      opportunityScore: classified.opportunityScore,
    })
  }

  candidates.sort((a, b) => b.opportunityScore - a.opportunityScore)
  return candidates.slice(0, Math.min(20, Math.max(1, config.maxUrlsPerRun)))
}

export function evaluateImpactStatus(baseline: GscMetricTotals, post28d: GscMetricTotals): SeoImpactStatus {
  const ctrDelta = post28d.ctr - baseline.ctr
  const posImprovement = baseline.position > 0 && post28d.position > 0 ? baseline.position - post28d.position : 0

  if (baseline.clicks === 0) {
    if (post28d.clicks >= 3 || ctrDelta >= 0.005 || posImprovement >= 1.0) {
      return 'IMPROVED'
    }
    return 'NO_CHANGE'
  }

  const clickRatio = (post28d.clicks - baseline.clicks) / baseline.clicks
  if (clickRatio >= 0.1 || ctrDelta >= 0.005 || posImprovement >= 1.0) {
    return 'IMPROVED'
  }
  if (clickRatio <= -0.15) {
    return 'DECLINED'
  }
  return 'NO_CHANGE'
}
