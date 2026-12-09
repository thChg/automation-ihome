import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyJobDraft, resolveDefaultJobSiteId } from '../src/features/automation/jobDraft.ts'

test('emptyJobDraft provides safe default mappings for SEO and Zalo automation jobs', () => {
  const draft = emptyJobDraft()

  assert.equal(draft.siteId, '')
  assert.equal(draft.jobType, 'SEO_ARTICLE_GENERATION')
  assert.equal(draft.scheduleType, 'DAILY')
  assert.equal(draft.publicationMode, 'DRAFT')
  assert.equal(draft.keywordColumn, 'Keyword')
  assert.equal(draft.statusColumn, 'Status')
  assert.equal(draft.titleColumn, 'Title')
  assert.equal(draft.urlColumn, 'URL')
  assert.equal(draft.hour, '9')
  assert.equal(draft.minute, '0')
})

test('resolveDefaultJobSiteId auto-selects default or first site only when currentSiteId is empty', () => {
  const sites = [
    { id: 10, isDefault: false },
    { id: 20, isDefault: true },
  ]

  assert.equal(resolveDefaultJobSiteId('', sites), '20')
  assert.equal(resolveDefaultJobSiteId('10', sites), '10')
  assert.equal(resolveDefaultJobSiteId('', [{ id: 10, isDefault: false }, { id: 30, isDefault: false }]), '10')
  assert.equal(resolveDefaultJobSiteId('', []), '')
})
