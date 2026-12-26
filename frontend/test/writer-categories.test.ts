import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getCategoryPublishWarning } from '../src/features/writer/writer-helpers.ts'

const sampleCategories = [
  { id: 1, name: 'Kinh nghiệm về camera an ninh' },
  { id: 15, name: 'Kinh nghiệm robot hút bụi' },
]

describe('getCategoryPublishWarning', () => {
  it('warns when no category is selected', () => {
    const msg = getCategoryPublishWarning([], sampleCategories)
    assert.ok(msg && msg.includes('chưa được gán chuyên mục'))
  })

  it('warns when only default category #1 is selected', () => {
    const msg = getCategoryPublishWarning([1], sampleCategories)
    assert.ok(msg && msg.includes('#1') && msg.includes('Kinh nghiệm về camera an ninh'))
  })

  it('returns null when a non-default category is selected', () => {
    const msg = getCategoryPublishWarning([15], sampleCategories)
    assert.equal(msg, null)
  })
})
