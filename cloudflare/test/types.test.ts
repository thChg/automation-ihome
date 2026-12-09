import { describe, expect, it } from 'vitest'
import { DEFAULT_SEO_JOB_CONFIG, parseSeoJobConfig } from '../src/seo/types'

describe('parseSeoJobConfig', () => {
  it('applies safe defaults when config is empty', () => {
    const cfg = parseSeoJobConfig({})
    expect(cfg.dryRun).toBe(true)
    expect(cfg.autoApplyMeta).toBe(false)
    expect(cfg.maxUrlsPerRun).toBe(15)
    expect(cfg.cooldownDays).toBe(28)
    expect(cfg.minConfidenceScore).toBe(80)
    expect(cfg.rules.lowCtr).toEqual({ maxPosition: 5, minImpressions: 200, maxCtr: 0.02 })
    expect(cfg.rules.quickWin).toEqual({ minPosition: 5.01, maxPosition: 20, minImpressions: 150 })
    expect(cfg.rules.decay).toEqual({ minPrevClicks: 20, maxClickDropRatio: -0.30 })
  })

  it('clamps maxUrlsPerRun to hard ceiling 20 and preserves valid overrides', () => {
    const cfg = parseSeoJobConfig({ dryRun: false, autoApplyMeta: true, maxUrlsPerRun: 99, notifyZaloGroupIds: ['g1', 'g1', ''] })
    expect(cfg.dryRun).toBe(false)
    expect(cfg.autoApplyMeta).toBe(true)
    expect(cfg.maxUrlsPerRun).toBe(20)
    expect(cfg.notifyZaloGroupIds).toEqual(['g1'])
  })

  it('exposes DEFAULT_SEO_JOB_CONFIG matching spec defaults', () => {
    expect(DEFAULT_SEO_JOB_CONFIG.mode).toBe('SYNC_AND_OPTIMIZE')
  })

  it('parses optional positive siteId and ignores invalid values', () => {
    expect(parseSeoJobConfig({}).siteId).toBeUndefined()
    expect(parseSeoJobConfig({ siteId: 4 }).siteId).toBe(4)
    expect(parseSeoJobConfig({ siteId: '7' }).siteId).toBe(7)
    expect(parseSeoJobConfig({ siteId: -1 }).siteId).toBeUndefined()
    expect(parseSeoJobConfig({ siteId: 'abc' }).siteId).toBeUndefined()
  })
})
