import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildScheduleCronFromPreset,
  computePriceDiff,
  formatCoverageStatusMeta,
  formatExtractionSourceLabel,
} from '../src/features/pricing/pricing-helpers.ts'

describe('pricing-helpers', () => {
  it('computes price difference accurately for higher, lower, and null inputs', () => {
    assert.deepEqual(computePriceDiff(9_676_000, 4_850_000), {
      diffVnd: 4_826_000,
      diffPct: 99.5,
      direction: 'HIGHER',
    })
    assert.deepEqual(computePriceDiff(13_500_000, 13_990_000), {
      diffVnd: -490_000,
      diffPct: -3.5,
      direction: 'LOWER',
    })
    assert.deepEqual(computePriceDiff(13_990_000, 13_990_000), {
      diffVnd: 0,
      diffPct: 0,
      direction: 'EQUAL',
    })
    assert.equal(computePriceDiff(null, 13_990_000), null)
    assert.equal(computePriceDiff(13_990_000, null), null)
  })

  it('formats all extraction source labels', () => {
    assert.equal(formatExtractionSourceLabel('shopping'), 'Shopping')
    assert.equal(formatExtractionSourceLabel('json-ld'), 'JSON-LD')
    assert.equal(formatExtractionSourceLabel('meta'), 'Meta')
    assert.equal(formatExtractionSourceLabel('microdata'), 'Microdata')
    assert.equal(formatExtractionSourceLabel('embedded-json'), 'JSON nhúng')
    assert.equal(formatExtractionSourceLabel('dom'), 'DOM')
    assert.equal(formatExtractionSourceLabel('ai-html'), 'AI đọc HTML')
    assert.equal(formatExtractionSourceLabel('browser-ai'), 'Browser + AI')
    assert.equal(formatExtractionSourceLabel('snippet'), 'Snippet')
    assert.equal(formatExtractionSourceLabel(undefined), null)
  })

  it('formats all competitor coverage statuses', () => {
    assert.equal(formatCoverageStatusMeta('FOUND_SHOPPING').variant, 'success')
    assert.equal(formatCoverageStatusMeta('FOUND_DIRECT').variant, 'success')
    assert.equal(formatCoverageStatusMeta('FOUND_BROWSER').variant, 'info')
    assert.equal(formatCoverageStatusMeta('OUT_OF_STOCK').variant, 'warning')
    assert.equal(formatCoverageStatusMeta('BLOCKED').variant, 'destructive')
    assert.equal(formatCoverageStatusMeta('NOT_FOUND').variant, 'secondary')
  })

  it('builds cron expressions from schedule presets', () => {
    assert.equal(buildScheduleCronFromPreset('DAILY'), '0 8 * * *')
    assert.equal(buildScheduleCronFromPreset('EVERY_2_DAYS'), '0 8 */2 * *')
    assert.equal(buildScheduleCronFromPreset('WEEKLY'), '0 8 * * 1')
  })
})
