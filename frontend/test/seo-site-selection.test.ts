import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { pickInitialSiteId } from '../src/features/seo/seo-validation.ts'

const SAMPLE_SITES = [
  { id: 1, isDefault: false },
  { id: 2, isDefault: true },
  { id: 3, isDefault: false },
]

describe('pickInitialSiteId', () => {
  it('returns null when sites list is empty even if query or storage has IDs', () => {
    assert.equal(pickInitialSiteId([], '1', '2'), null)
    assert.equal(pickInitialSiteId([], null, null), null)
  })

  it('prefers valid querySiteId over storedSiteId and default site', () => {
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '3', '1'), 3)
  })

  it('falls back to valid storedSiteId when querySiteId is missing or invalid', () => {
    assert.equal(pickInitialSiteId(SAMPLE_SITES, null, '1'), 1)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '', '1'), 1)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, 'abc', '1'), 1)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '0', '1'), 1)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '-2', '1'), 1)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '2.5', '1'), 1)
  })

  it('falls back to default site when querySiteId and storedSiteId are no longer in sites (deleted/archived)', () => {
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '99', '88'), 2)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, '99', null), 2)
    assert.equal(pickInitialSiteId(SAMPLE_SITES, null, '88'), 2)
  })

  it('falls back to first site when no site is marked isDefault and query/storage have no match', () => {
    const noDefaultSites = [
      { id: 10, isDefault: false },
      { id: 20, isDefault: false },
    ]
    assert.equal(pickInitialSiteId(noDefaultSites, null, null), 10)
    assert.equal(pickInitialSiteId(noDefaultSites, '999', '888'), 10)
  })
})
