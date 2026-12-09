import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  parseSeoQuickSettings,
  validateSeoMetaDraft,
  validateSiteWpCredentialsSubmission,
} from '../src/features/seo/seo-validation.ts'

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

describe('validateSeoMetaDraft', () => {
  it('checks title (35-60), description (120-155), and forbids & character', () => {
    const valid = validateSeoMetaDraft(
      'Robot Hút Bụi Lau Nhà Dreame X40 Chính Hãng',
      'Mua robot hút bụi lau nhà Dreame X40 Ultra chính hãng tại iHome Store, lực hút mạnh, tự giặt giẻ và bảo hành tận nơi toàn quốc.',
    )
    assert.equal(valid.titleValid, true)
    assert.equal(valid.descValid, true)
    assert.equal(valid.titleHasAmp, false)
    assert.equal(valid.descHasAmp, false)

    const withAmp = validateSeoMetaDraft(
      'Robot Hút Bụi & Lau Nhà Dreame X40 Chính Hãng',
      'Mua robot hút bụi & lau nhà Dreame X40 Ultra chính hãng tại iHome Store, lực hút mạnh, tự giặt giẻ và bảo hành tận nơi toàn quốc.',
    )
    assert.equal(withAmp.titleHasAmp, true)
    assert.equal(withAmp.descHasAmp, true)
    assert.equal(withAmp.titleValid, false)
    assert.equal(withAmp.descValid, false)
  })
})

describe('validateSiteWpCredentialsSubmission', () => {
  it('skips WP credential save in edit mode when username is unchanged and password is empty', () => {
    assert.deepEqual(
      validateSiteWpCredentialsSubmission({
        isEditMode: true,
        persistedWpUsername: 'admin',
        wpSiteUrl: 'https://example.com',
        wpUsername: 'admin',
        applicationPassword: '   ',
      }),
      { ok: true, shouldSaveWp: false },
    )
  })

  it('requires all 3 WP fields in edit mode when applicationPassword is entered or wpUsername changed', () => {
    const missingPasswordOnUsernameChange = validateSiteWpCredentialsSubmission({
      isEditMode: true,
      persistedWpUsername: 'admin',
      wpSiteUrl: 'https://example.com',
      wpUsername: 'editor',
      applicationPassword: '',
    })
    assert.equal(missingPasswordOnUsernameChange.ok, false)

    const missingUrlOnPasswordChange = validateSiteWpCredentialsSubmission({
      isEditMode: true,
      persistedWpUsername: 'admin',
      wpSiteUrl: '   ',
      wpUsername: 'admin',
      applicationPassword: 'xxxx xxxx',
    })
    assert.equal(missingUrlOnPasswordChange.ok, false)

    const missingUsernameOnPasswordChange = validateSiteWpCredentialsSubmission({
      isEditMode: true,
      persistedWpUsername: 'admin',
      wpSiteUrl: 'https://example.com',
      wpUsername: '',
      applicationPassword: 'xxxx xxxx',
    })
    assert.equal(missingUsernameOnPasswordChange.ok, false)
  })

  it('saves WP credentials in edit mode when all 3 fields are provided and password or username changed', () => {
    assert.deepEqual(
      validateSiteWpCredentialsSubmission({
        isEditMode: true,
        persistedWpUsername: 'admin',
        wpSiteUrl: 'https://example.com',
        wpUsername: 'admin',
        applicationPassword: 'xxxx xxxx',
      }),
      { ok: true, shouldSaveWp: true },
    )
  })

  it('validates partial vs complete WP credentials in create mode', () => {
    assert.deepEqual(
      validateSiteWpCredentialsSubmission({
        isEditMode: false,
        wpSiteUrl: '',
        wpUsername: '',
        applicationPassword: '',
      }),
      { ok: true, shouldSaveWp: false },
    )

    assert.equal(
      validateSiteWpCredentialsSubmission({
        isEditMode: false,
        wpSiteUrl: 'https://example.com',
        wpUsername: 'admin',
        applicationPassword: '',
      }).ok,
      false,
    )

    assert.deepEqual(
      validateSiteWpCredentialsSubmission({
        isEditMode: false,
        wpSiteUrl: 'https://example.com',
        wpUsername: 'admin',
        applicationPassword: 'xxxx xxxx',
      }),
      { ok: true, shouldSaveWp: true },
    )
  })
})
