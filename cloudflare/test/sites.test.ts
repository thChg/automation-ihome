import { HTTPException } from 'hono/http-exception'
import { describe, expect, it } from 'vitest'
import { encryptCredentials } from '../src/integrations/service'
import {
  createSeoSite,
  ensureDefaultSeoSite,
  getSeoSiteById,
  getSiteWordPressCredentials,
  listSeoSites,
  parseBrandProfile,
  resolveSeoSite,
  saveSiteWordPressCredentials,
  updateSeoSite,
} from '../src/seo/sites'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

function makeEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response('ok') },
    ZALO_QUEUE: { send: async () => {} },
    SEO_WORKFLOW: { create: async () => ({ id: 'wf-article' }) },
    SEO_OPT_WORKFLOW: { create: async () => ({ id: 'wf-seo' }) },
    JWT_SECRET: 'test-jwt-secret-key-minimum-length',
    INTEGRATION_ENCRYPTION_KEY: 'test-integration-encryption-key-secret',
  } as CloudflareEnv
}

describe('seo/sites registry, brand profile & per-site credentials', () => {
  it('creates multiple sites, normalizes slugs, enforces active gscSiteUrl uniqueness (409), and switches default atomically', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const siteA = await createSeoSite(env, 1, {
      name: 'Điện Máy ABC',
      gscSiteUrl: 'sc-domain:dienmayabc.vn',
      wpSiteUrl: 'https://dienmayabc.vn',
    })

    expect(siteA.slug).toBe('dien-may-abc')
    expect(siteA.gscSiteUrl).toBe('sc-domain:dienmayabc.vn')
    expect(siteA.wpSiteUrl).toBe('https://dienmayabc.vn')
    expect(siteA.wpStatus).toBe('DISCONNECTED')
    expect(siteA.isDefault).toBe(true)
    expect(siteA.status).toBe('ACTIVE')
    expect(siteA.brandProfile.domain).toBe('dienmayabc.vn')
    expect(siteA.brandProfile.allowedHotlines).toEqual([])
    expect(siteA.brandProfile.brandName).toBe('Điện Máy ABC')

    const parsedCompetitors = parseBrandProfile({
      brandName: 'iHome Store',
      competitorDomains: [
        'https://www.CellphoneS.com.vn/robot-hut-bui',
        'cellphones.com.vn',
        'http://gigadigital.vn/',
        '  mivietnam.vn  ',
        '',
      ],
    })
    expect(parsedCompetitors.competitorDomains).toEqual([
      'cellphones.com.vn',
      'gigadigital.vn',
      'mivietnam.vn',
    ])

    const siteB = await createSeoSite(env, 1, {
      name: 'Gia Dụng XYZ',
      slug: '  Gia Dung XYZ!! ',
      gscSiteUrl: 'https://giadungxyz.vn/',
      wpSiteUrl: 'https://giadungxyz.vn',
      isDefault: true,
    })

    expect(siteB.slug).toBe('gia-dung-xyz')
    expect(siteB.isDefault).toBe(true)

    const refreshedA = await getSeoSiteById(db, siteA.id)
    expect(refreshedA?.isDefault).toBe(false)

    // Duplicate active gscSiteUrl -> HTTP 409
    await expect(
      createSeoSite(env, 1, {
        name: 'Duplicate GSC',
        gscSiteUrl: 'sc-domain:dienmayabc.vn',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 409)

    // Explicit duplicate slug -> HTTP 409
    await expect(
      createSeoSite(env, 1, {
        name: 'Another Name',
        slug: 'gia-dung-xyz',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 409)

    // Multiple ACTIVE sites with empty gscSiteUrl are allowed
    const empty1 = await createSeoSite(env, 1, { name: 'Empty GSC 1' })
    const empty2 = await createSeoSite(env, 1, { name: 'Empty GSC 2' })
    expect(empty1.gscSiteUrl).toBe('')
    expect(empty2.gscSiteUrl).toBe('')

    const defaultCount = sqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_sites WHERE is_default = 1').get() as { cnt: number }
    expect(defaultCount.cnt).toBe(1)
  })

  it('encrypts and decrypts per-site WordPress credentials independently using AES-GCM without exposing secrets', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const siteA = await createSeoSite(env, 1, { name: 'Site A', wpSiteUrl: 'https://site-a.vn' })
    const siteB = await createSeoSite(env, 1, { name: 'Site B', wpSiteUrl: 'https://site-b.vn' })

    const updatedA = await saveSiteWordPressCredentials(env, siteA.id, {
      siteUrl: 'https://site-a.vn',
      username: 'user-a',
      applicationPassword: 'app-pass-a-secret',
    })
    const updatedB = await saveSiteWordPressCredentials(env, siteB.id, {
      siteUrl: 'https://site-b.vn',
      username: 'user-b',
      applicationPassword: 'app-pass-b-secret',
    })

    expect(updatedA.wpStatus).toBe('CONNECTED')
    expect(updatedA.wpUsername).toBe('user-a')
    expect(updatedB.wpStatus).toBe('CONNECTED')
    expect(updatedB.wpUsername).toBe('user-b')
    expect('encryptedWpCredentials' in updatedA).toBe(false)

    const rawRowA = sqlite.prepare('SELECT encrypted_wp_credentials FROM seo_sites WHERE id = ?').get(siteA.id) as {
      encrypted_wp_credentials: string
    }
    expect(rawRowA.encrypted_wp_credentials.split('.')).toHaveLength(3)
    expect(rawRowA.encrypted_wp_credentials).not.toContain('app-pass-a-secret')

    const credsA = await getSiteWordPressCredentials(env, siteA.id)
    const credsB = await getSiteWordPressCredentials(env, siteB.id)
    expect(credsA).toEqual({
      siteUrl: 'https://site-a.vn',
      username: 'user-a',
      applicationPassword: 'app-pass-a-secret',
    })
    expect(credsB).toEqual({
      siteUrl: 'https://site-b.vn',
      username: 'user-b',
      applicationPassword: 'app-pass-b-secret',
    })

    await expect(
      saveSiteWordPressCredentials(env, 9999, {
        siteUrl: 'https://missing.vn',
        username: 'u',
        applicationPassword: 'p',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 404)

    expect(await getSiteWordPressCredentials(env, 9999)).toBeNull()
  })

  it('resolves default site, explicit siteId, and throws 404 on unknown siteId', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    await expect(resolveSeoSite(db, undefined)).rejects.toSatisfy(
      (err: unknown) => err instanceof HTTPException && err.status === 404,
    )

    const siteA = await createSeoSite(env, 1, { name: 'Site A', isDefault: true })
    const siteB = await createSeoSite(env, 1, { name: 'Site B', isDefault: false })

    expect((await resolveSeoSite(db, undefined)).id).toBe(siteA.id)
    expect((await resolveSeoSite(db, null)).id).toBe(siteA.id)
    expect((await resolveSeoSite(db, '')).id).toBe(siteA.id)
    expect((await resolveSeoSite(db, siteB.id)).id).toBe(siteB.id)
    expect((await resolveSeoSite(db, String(siteB.id))).id).toBe(siteB.id)

    await expect(resolveSeoSite(db, 9999)).rejects.toSatisfy(
      (err: unknown) => err instanceof HTTPException && err.status === 404,
    )
    await expect(resolveSeoSite(db, 'invalid-id')).rejects.toSatisfy(
      (err: unknown) => err instanceof HTTPException && err.status === 400,
    )
  })

  it('updates sites, merges brandProfile, enforces active gscSiteUrl uniqueness, and filters archived sites', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    const siteA = await createSeoSite(env, 1, {
      name: 'Site A',
      gscSiteUrl: 'sc-domain:a.vn',
      wpSiteUrl: 'https://a.vn',
      brandProfile: {
        allowedHotlines: ['0901112222'],
        enabledPostTypes: ['post', 'page'],
      },
      isDefault: true,
    })
    const siteB = await createSeoSite(env, 1, {
      name: 'Site B',
      gscSiteUrl: 'sc-domain:b.vn',
      wpSiteUrl: 'https://b.vn',
      isDefault: false,
    })

    // Cannot update siteB gscSiteUrl to collide with active siteA
    await expect(
      updateSeoSite(env, siteB.id, { gscSiteUrl: 'sc-domain:a.vn' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 409)

    // Partial brandProfile update preserves unspecified fields
    const patchedA = await updateSeoSite(env, siteA.id, {
      brandProfile: {
        businessDescription: 'Thiết bị nhà bếp',
        customPromptNotes: 'Luôn ưu tiên bảo hành 24 tháng',
      },
    })
    expect(patchedA.brandProfile.allowedHotlines).toEqual(['0901112222'])
    expect(patchedA.brandProfile.enabledPostTypes).toEqual(['post', 'page'])
    expect(patchedA.brandProfile.businessDescription).toBe('Thiết bị nhà bếp')
    expect(patchedA.brandProfile.customPromptNotes).toBe('Luôn ưu tiên bảo hành 24 tháng')

    // Archiving siteA allows another active site to claim its gscSiteUrl
    const archivedA = await updateSeoSite(env, siteA.id, { status: 'ARCHIVED' })
    expect(archivedA.status).toBe('ARCHIVED')
    expect(archivedA.isDefault).toBe(false)

    expect((await listSeoSites(db)).map((s) => s.id)).toEqual([siteB.id])
    expect((await listSeoSites(db, true)).map((s) => s.id)).toEqual([siteB.id, siteA.id])

    const reclaimed = await updateSeoSite(env, siteB.id, { gscSiteUrl: 'sc-domain:a.vn', isDefault: true })
    expect(reclaimed.gscSiteUrl).toBe('sc-domain:a.vn')
    expect(reclaimed.isDefault).toBe(true)

    // Un-archiving siteA while siteB holds sc-domain:a.vn -> HTTP 409
    await expect(
      updateSeoSite(env, siteA.id, { status: 'ACTIVE' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 409)
  })

  it('rejects unsetting isDefault on the current active default site (400) and transfers default via isDefault: true', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const siteA = await createSeoSite(env, 1, { name: 'Default Site', isDefault: true })
    const siteB = await createSeoSite(env, 1, { name: 'Secondary Site', isDefault: false })

    // Cannot unset isDefault directly on the active default site
    await expect(
      updateSeoSite(env, siteA.id, { isDefault: false }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)

    const stillDefaultA = await getSeoSiteById(db, siteA.id)
    expect(stillDefaultA?.isDefault).toBe(true)

    // Transferring default via isDefault: true on siteB works cleanly
    const promotedB = await updateSeoSite(env, siteB.id, { isDefault: true })
    expect(promotedB.isDefault).toBe(true)
    expect((await getSeoSiteById(db, siteA.id))?.isDefault).toBe(false)

    // Unsetting isDefault on a non-default site remains allowed (no-op)
    const nonDefaultA = await updateSeoSite(env, siteA.id, { isDefault: false })
    expect(nonDefaultA.isDefault).toBe(false)

    const defaultCount = sqlite.prepare("SELECT COUNT(*) AS cnt FROM seo_sites WHERE status = 'ACTIVE' AND is_default = 1").get() as {
      cnt: number
    }
    expect(defaultCount.cnt).toBe(1)
  })

  it('resets connected WordPress credentials when wpSiteUrl changes and preserves them when unchanged', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const site = await createSeoSite(env, 1, {
      name: 'Connected Site',
      wpSiteUrl: 'https://old-site.vn',
    })
    const connected = await saveSiteWordPressCredentials(env, site.id, {
      siteUrl: 'https://old-site.vn',
      username: 'wp-user',
      applicationPassword: 'old-app-password',
    })
    expect(connected.wpStatus).toBe('CONNECTED')

    // Unchanged wpSiteUrl (omitted or identical) preserves connected credentials
    const renamed = await updateSeoSite(env, site.id, { name: 'Connected Site Renamed' })
    expect(renamed.wpStatus).toBe('CONNECTED')
    expect(renamed.wpUsername).toBe('wp-user')

    const sameUrl = await updateSeoSite(env, site.id, { wpSiteUrl: '  https://old-site.vn  ' })
    expect(sameUrl.wpStatus).toBe('CONNECTED')
    expect(sameUrl.wpUsername).toBe('wp-user')
    expect(await getSiteWordPressCredentials(env, site.id)).toEqual({
      siteUrl: 'https://old-site.vn',
      username: 'wp-user',
      applicationPassword: 'old-app-password',
    })

    // Changing wpSiteUrl resets wpStatus, wpUsername, and encrypted_wp_credentials
    const changedUrl = await updateSeoSite(env, site.id, { wpSiteUrl: 'https://new-site.vn' })
    expect(changedUrl.wpSiteUrl).toBe('https://new-site.vn')
    expect(changedUrl.wpStatus).toBe('DISCONNECTED')
    expect(changedUrl.wpUsername).toBe('')
    expect(await getSiteWordPressCredentials(env, site.id)).toBeNull()

    const rawRowAfterChange = sqlite.prepare(
      'SELECT wp_status, wp_username, encrypted_wp_credentials FROM seo_sites WHERE id = ?',
    ).get(site.id) as { wp_status: string; wp_username: string; encrypted_wp_credentials: string | null }
    expect(rawRowAfterChange).toEqual({
      wp_status: 'DISCONNECTED',
      wp_username: '',
      encrypted_wp_credentials: null,
    })

    // Re-authenticating and then clearing wpSiteUrl to '' also resets credentials
    await saveSiteWordPressCredentials(env, site.id, {
      siteUrl: 'https://new-site.vn',
      username: 'new-user',
      applicationPassword: 'new-app-password',
    })
    const clearedUrl = await updateSeoSite(env, site.id, { wpSiteUrl: '' })
    expect(clearedUrl.wpSiteUrl).toBe('')
    expect(clearedUrl.wpStatus).toBe('DISCONNECTED')
    expect(clearedUrl.wpUsername).toBe('')
    expect(await getSiteWordPressCredentials(env, site.id)).toBeNull()
  })

  it('ensureDefaultSeoSite is atomic under concurrency and migrates legacy integration settings when present', async () => {
    const { db, sqlite } = createTestD1()
    const env = makeEnv(db)

    const encryptedWp = await encryptCredentials(env, {
      siteUrl: 'https://shop-legacy.vn',
      username: 'legacy-admin',
      applicationPassword: 'legacy-app-password',
    })
    const now = '2026-12-01T00:00:00.000Z'
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by, created_at, updated_at)
      VALUES
        ('GOOGLE', 'Google', 'CONNECTED', '{"gscSiteUrl":"sc-domain:shop-legacy.vn"}', NULL, 1, ?, ?),
        ('WORDPRESS', 'WordPress', 'CONNECTED', '{"siteUrl":"https://shop-legacy.vn","username":"legacy-admin"}', ?, 1, ?, ?)
    `).run(now, now, encryptedWp, now, now)

    const [first, second] = await Promise.all([
      ensureDefaultSeoSite(env, 1),
      ensureDefaultSeoSite(env, 1),
    ])

    expect(first.id).toBe(second.id)
    expect(first.isDefault).toBe(true)
    expect(first.gscSiteUrl).toBe('sc-domain:shop-legacy.vn')
    expect(first.wpSiteUrl).toBe('https://shop-legacy.vn')
    expect(first.wpUsername).toBe('legacy-admin')
    expect(first.wpStatus).toBe('CONNECTED')

    const countRow = sqlite.prepare('SELECT COUNT(*) AS cnt FROM seo_sites').get() as { cnt: number }
    expect(countRow.cnt).toBe(1)

    const creds = await getSiteWordPressCredentials(env, first.id)
    expect(creds).toEqual({
      siteUrl: 'https://shop-legacy.vn',
      username: 'legacy-admin',
      applicationPassword: 'legacy-app-password',
    })
  })

  it('ensureDefaultSeoSite on an empty DB without integrations creates generic non-iHome defaults and validates WP URLs', async () => {
    const { db } = createTestD1()
    const env = makeEnv(db)

    const defaultSite = await ensureDefaultSeoSite(env, 1)
    expect(defaultSite.slug).toBe('default')
    expect(defaultSite.isDefault).toBe(true)
    expect(defaultSite.wpStatus).toBe('DISCONNECTED')
    expect(defaultSite.brandProfile.allowedHotlines).toEqual([])
    expect(defaultSite.brandProfile.domain).toBe('')

    await expect(
      createSeoSite(env, 1, { name: 'Bad URL Site', wpSiteUrl: 'ftp://invalid.vn' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)

    await expect(
      saveSiteWordPressCredentials(env, defaultSite.id, {
        siteUrl: 'https://user:pass@site.vn',
        username: 'admin',
        applicationPassword: 'secret',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HTTPException && err.status === 400)
  })

  it('parseBrandProfile uses generic clean defaults without hardcoding iHome for new sites', () => {
    const genericEmpty = parseBrandProfile({})
    expect(genericEmpty).toEqual({
      brandName: '',
      domain: '',
      businessDescription: '',
      language: 'vi',
      allowedHotlines: [],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'post',
      mcpNamespace: 'ihome',
    })

    const fromHttp = parseBrandProfile('not-valid-json', 'https://www.noithatxanh.vn/tin-tuc')
    expect(fromHttp.domain).toBe('www.noithatxanh.vn')
    expect(fromHttp.slugPrefix).toBe('noithatxanh')
    expect(fromHttp.allowedHotlines).toEqual([])
    expect(fromHttp.brandName).toBe('')

    const fromGsc = parseBrandProfile({
      brandName: 'Nội Thất Xanh',
      allowedHotlines: ['0909.888.777', '0909.888.777', ''],
      enabledPostTypes: ['post', 'page', 'unknown' as never],
      excludedUrlPrefixes: ['promo', '/gio-hang/'],
      customPromptNotes: '  Không dùng từ giá rẻ  ',
    }, 'sc-domain:noithatxanh.vn')

    expect(fromGsc).toEqual({
      brandName: 'Nội Thất Xanh',
      domain: 'noithatxanh.vn',
      businessDescription: '',
      language: 'vi',
      allowedHotlines: ['0909.888.777'],
      enabledPostTypes: ['post', 'page'],
      excludedUrlPrefixes: ['/promo', '/gio-hang/'],
      slugPrefix: 'noithatxanh',
      mcpNamespace: 'ihome',
      customPromptNotes: 'Không dùng từ giá rẻ',
    })
  })
})
