import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  aggregateGscPageMetricsByNormalizedUrl,
  classifyAndRankCandidates,
  computeGscPeriods,
  evaluateImpactStatus,
  fetchGscDailySiteMetrics,
  fetchGscPageMetrics,
  fetchGscTopQueriesForUrl,
  listGscSites,
} from '../src/seo/gsc'
import { DEFAULT_SEO_JOB_CONFIG } from '../src/seo/types'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('computeGscPeriods', () => {
  it('computes two 28-day inclusive windows ending 3 days before now', () => {
    const periods = computeGscPeriods(new Date('2026-12-05T00:00:00Z'))
    expect(periods).toEqual({
      currentStart: '2026-11-05',
      currentEnd: '2026-12-02',
      prevStart: '2026-10-08',
      prevEnd: '2026-11-04',
    })
  })
})

describe('classifyAndRankCandidates', () => {
  it('prioritizes LOW_CTR over DECAY over QUICK_WIN, excludes blocked/unsupported, and caps by maxUrlsPerRun', () => {
    const current = [
      { url: 'https://ihomestore.vn/', clicks: 10, impressions: 5000, ctr: 0.002, position: 1.5 },
      { url: 'https://ihomestore.vn/gio-hang/', clicks: 1, impressions: 500, ctr: 0.002, position: 2 },
      { url: 'https://ihomestore.vn/cooldown-url/', clicks: 2, impressions: 600, ctr: 0.003, position: 2 },
      { url: 'https://ihomestore.vn/low-ctr-and-decay/', clicks: 5, impressions: 1000, ctr: 0.005, position: 3 },
      { url: 'https://ihomestore.vn/decay-post/', clicks: 20, impressions: 400, ctr: 0.05, position: 4 },
      { url: 'https://ihomestore.vn/quick-win-post/', clicks: 12, impressions: 500, ctr: 0.024, position: 9.5 },
    ]
    const previous = [
      { url: 'https://ihomestore.vn/low-ctr-and-decay/', clicks: 40, impressions: 1000, ctr: 0.04, position: 3 },
      { url: 'https://ihomestore.vn/decay-post/', clicks: 50, impressions: 600, ctr: 0.083, position: 3.5 },
      { url: 'https://ihomestore.vn/quick-win-post/', clicks: 10, impressions: 450, ctr: 0.022, position: 10 },
    ]
    const blocked = new Set(['https://ihomestore.vn/cooldown-url/'])
    const results = classifyAndRankCandidates(
      current,
      previous,
      { ...DEFAULT_SEO_JOB_CONFIG, maxUrlsPerRun: 2 },
      blocked,
    )

    expect(results).toHaveLength(2)
    expect(results.map((r) => r.url)).not.toContain('https://ihomestore.vn/')
    expect(results.map((r) => r.url)).not.toContain('https://ihomestore.vn/gio-hang/')
    expect(results.map((r) => r.url)).not.toContain('https://ihomestore.vn/cooldown-url/')

    const allResults = classifyAndRankCandidates(current, previous, DEFAULT_SEO_JOB_CONFIG, blocked)
    const byUrl = Object.fromEntries(allResults.map((r) => [r.url, r]))
    expect(byUrl['https://ihomestore.vn/low-ctr-and-decay/']?.issueType).toBe('LOW_CTR')
    expect(byUrl['https://ihomestore.vn/decay-post/']?.issueType).toBe('DECAY')
    expect(byUrl['https://ihomestore.vn/quick-win-post/']?.issueType).toBe('QUICK_WIN')
  })

  it('handles zero previous clicks safely without NaN or false DECAY', () => {
    const current = [
      { url: 'https://ihomestore.vn/new-post/', clicks: 0, impressions: 300, ctr: 0, position: 11 },
    ]
    const results = classifyAndRankCandidates(current, [], DEFAULT_SEO_JOB_CONFIG, new Set())
    expect(results).toHaveLength(1)
    expect(results[0].issueType).toBe('QUICK_WIN')
    expect(Number.isFinite(results[0].opportunityScore)).toBe(true)
  })

  it('excludes per-site extraExcludedPrefixes when classifying candidates', () => {
    const current = [
      { url: 'https://bepxanh.vn/promo/flash-sale/', clicks: 2, impressions: 900, ctr: 0.002, position: 2 },
      { url: 'https://bepxanh.vn/bep-tu-bosch/', clicks: 4, impressions: 600, ctr: 0.006, position: 3 },
    ]
    const results = classifyAndRankCandidates(current, [], DEFAULT_SEO_JOB_CONFIG, new Set(), ['/promo/'])
    expect(results.map((r) => r.url)).toEqual(['https://bepxanh.vn/bep-tu-bosch/'])
  })

  it('aggregates duplicate normalized URLs (fragment, query, trailing slash) instead of overwriting', () => {
    const aggregated = aggregateGscPageMetricsByNormalizedUrl([
      { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/', clicks: 8, impressions: 495, ctr: 8 / 495, position: 6.0 },
      { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/#buoc-1', clicks: 0, impressions: 2, ctr: 0, position: 4.5 },
      { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay?utm_source=zalo', clicks: 2, impressions: 3, ctr: 2 / 3, position: 2.0 },
      { url: 'not-a-valid-url', clicks: 5, impressions: 50, ctr: 0.1, position: 3.0 },
    ])

    expect(aggregated).toHaveLength(1)
    expect(aggregated[0].url).toBe('https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/')
    expect(aggregated[0].clicks).toBe(10)
    expect(aggregated[0].impressions).toBe(500)
    expect(aggregated[0].ctr).toBeCloseTo(10 / 500, 6)
    expect(aggregated[0].position).toBeCloseTo((6 * 495 + 4.5 * 2 + 2 * 3) / 500, 6)

    const candidates = classifyAndRankCandidates(
      [
        { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/', clicks: 8, impressions: 495, ctr: 8 / 495, position: 6.0 },
        { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/#buoc-1', clicks: 0, impressions: 2, ctr: 0, position: 4.5 },
      ],
      [
        { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/', clicks: 25, impressions: 400, ctr: 25 / 400, position: 5.5 },
        { url: 'https://ihomestore.vn/cach-khac-phuc-loi-robot-hut-bui-khong-chay/#faq', clicks: 5, impressions: 20, ctr: 0.25, position: 4.0 },
      ],
      DEFAULT_SEO_JOB_CONFIG,
      new Set(),
    )

    expect(candidates).toHaveLength(1)
    expect(candidates[0].clicks).toBe(8)
    expect(candidates[0].impressions).toBe(497)
    expect(candidates[0].prevClicks).toBe(30)
    expect(candidates[0].prevImpressions).toBe(420)
    expect(candidates[0].issueType).toBe('DECAY')
  })
})

describe('evaluateImpactStatus', () => {
  it('classifies IMPROVED, DECLINED, and NO_CHANGE accurately', () => {
    expect(
      evaluateImpactStatus(
        { clicks: 100, impressions: 2000, ctr: 0.05, position: 6.0 },
        { clicks: 115, impressions: 2100, ctr: 0.054, position: 5.8 },
      ),
    ).toBe('IMPROVED')

    expect(
      evaluateImpactStatus(
        { clicks: 100, impressions: 2000, ctr: 0.05, position: 6.0 },
        { clicks: 102, impressions: 1800, ctr: 0.056, position: 6.0 },
      ),
    ).toBe('IMPROVED')

    expect(
      evaluateImpactStatus(
        { clicks: 100, impressions: 2000, ctr: 0.05, position: 8.5 },
        { clicks: 100, impressions: 2000, ctr: 0.05, position: 7.2 },
      ),
    ).toBe('IMPROVED')

    expect(
      evaluateImpactStatus(
        { clicks: 100, impressions: 2000, ctr: 0.05, position: 5.0 },
        { clicks: 80, impressions: 1900, ctr: 0.042, position: 5.4 },
      ),
    ).toBe('DECLINED')

    expect(
      evaluateImpactStatus(
        { clicks: 100, impressions: 2000, ctr: 0.05, position: 5.0 },
        { clicks: 98, impressions: 1980, ctr: 0.049, position: 5.1 },
      ),
    ).toBe('NO_CHANGE')
  })

  it('handles zero-baseline clicks safely without NaN', () => {
    expect(
      evaluateImpactStatus(
        { clicks: 0, impressions: 100, ctr: 0, position: 15 },
        { clicks: 0, impressions: 120, ctr: 0, position: 15 },
      ),
    ).toBe('NO_CHANGE')

    expect(
      evaluateImpactStatus(
        { clicks: 0, impressions: 100, ctr: 0, position: 15 },
        { clicks: 4, impressions: 120, ctr: 0.033, position: 12 },
      ),
    ).toBe('IMPROVED')
  })
})

describe('GSC HTTP client helpers', () => {
  it('calls Search Analytics API with dataState=final and maps rows', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/sites')) {
        return new Response(JSON.stringify({ siteEntry: [{ siteUrl: 'sc-domain:ihomestore.vn', permissionLevel: 'siteOwner' }] }))
      }
      if (url.includes('searchAnalytics/query')) {
        return new Response(
          JSON.stringify({
            rows: [{ keys: ['2026-12-01'], clicks: 10, impressions: 200, ctr: 0.05, position: 4.2 }],
          }),
        )
      }
      return new Response('not found', { status: 404 })
    })

    const sites = await listGscSites('tok')
    expect(sites).toEqual([{ siteUrl: 'sc-domain:ihomestore.vn', permissionLevel: 'siteOwner' }])

    const daily = await fetchGscDailySiteMetrics('tok', 'sc-domain:ihomestore.vn', '2026-11-05', '2026-12-02')
    expect(daily[0]).toEqual({ date: '2026-12-01', clicks: 10, impressions: 200, ctr: 0.05, position: 4.2 })

    const pages = await fetchGscPageMetrics('tok', 'sc-domain:ihomestore.vn', '2026-11-05', '2026-12-02')
    expect(pages).toHaveLength(1)

    const queries = await fetchGscTopQueriesForUrl('tok', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn/test/', '2026-11-05', '2026-12-02')
    expect(queries).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})
