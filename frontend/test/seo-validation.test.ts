import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseSeoQuickSettings } from '../src/features/seo/seo-validation.ts'

describe('parseSeoQuickSettings', () => {
  it('rejects empty inputs instead of silently coercing "" to 0', () => {
    const emptyConf = parseSeoQuickSettings('15', '')
    assert.equal(emptyConf.ok, false)

    const emptyUrls = parseSeoQuickSettings('   ', '80')
    assert.equal(emptyUrls.ok, false)
  })

  it('rejects out-of-range or non-integer values', () => {
    assert.equal(parseSeoQuickSettings('0', '80').ok, false)
    assert.equal(parseSeoQuickSettings('21', '80').ok, false)
    assert.equal(parseSeoQuickSettings('10.5', '80').ok, false)
    assert.equal(parseSeoQuickSettings('15', '-1').ok, false)
    assert.equal(parseSeoQuickSettings('15', '101').ok, false)
  })

  it('accepts valid integer boundaries including 0 for minConfidenceScore', () => {
    assert.deepEqual(parseSeoQuickSettings('1', '0'), {
      ok: true,
      maxUrlsPerRun: 1,
      minConfidenceScore: 0,
    })
    assert.deepEqual(parseSeoQuickSettings('20', '100'), {
      ok: true,
      maxUrlsPerRun: 20,
      minConfidenceScore: 100,
    })
  })
})
