import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyJobDraft } from '../src/features/automation/jobDraft.ts'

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
