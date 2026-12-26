import { afterEach, describe, expect, it, vi } from 'vitest'
import { listWordPressCategories, publishArticleToWordPress } from '../src/seo/wp-publisher'
import { parseCategoryIdsInput } from '../src/writer/mappers'
import { createDrafts, getDraftById, updateDraft } from '../src/writer/service'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

function createMockEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    SEO_DRAFT_WORKFLOW: {
      create: vi.fn(async ({ id }: { id: string }) => ({ id })),
    },
  } as unknown as CloudflareEnv
}

async function seedSite(db: D1Database): Promise<number> {
  const res = await db
    .prepare(
      `INSERT INTO seo_sites (name, slug, gsc_site_url, wp_site_url, wp_status, status, is_default, created_by)
       VALUES ('iHome Store', 'ihomestore', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', 'CONNECTED', 'ACTIVE', 1, 1)`,
    )
    .run()
  return Number(res.meta.last_row_id)
}

describe('parseCategoryIdsInput', () => {
  it('dedupes and parses positive integer strings', () => {
    expect(parseCategoryIdsInput([2, '5', 2, '12'])).toEqual([2, 5, 12])
    expect(parseCategoryIdsInput(undefined)).toEqual([])
    expect(parseCategoryIdsInput(null)).toEqual([])
  })

  it('rejects non-arrays and invalid IDs', () => {
    expect(() => parseCategoryIdsInput('12')).toThrow()
    expect(() => parseCategoryIdsInput([-1])).toThrow()
    expect(() => parseCategoryIdsInput(['abc'])).toThrow()
    expect(() => parseCategoryIdsInput([0])).toThrow()
  })
})

describe('listWordPressCategories', () => {
  it('fetches wp/v2/categories with Basic Auth and maps items', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { id: 15, name: 'Kinh nghiệm robot hút bụi', slug: 'kinh-nghiem-robot-hut-bui', parent: 0, count: 12 },
          { id: 1, name: 'Kinh nghiệm về camera an ninh', slug: 'kinh-nghiem-ve-camera-an-ninh', parent: 0, count: 4 },
          { id: -5, name: 'Invalid', slug: 'invalid', parent: 0, count: 0 },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await listWordPressCategories({
      siteUrl: 'https://ihomestore.vn',
      username: 'admin',
      applicationPassword: 'secret',
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      'https://ihomestore.vn/wp-json/wp/v2/categories?per_page=100&hide_empty=false',
    )
    expect(result).toHaveLength(2)
    expect(result.map((c) => c.id)).toEqual([15, 1])
  })
})

describe('writer drafts categoryIds persistence', () => {
  it('persists categoryIds on create and updates them on patch', async () => {
    const { db } = createTestD1()
    const siteId = await seedSite(db)
    const env = createMockEnv(db)

    const created = await createDrafts(env, 1, {
      siteId,
      keywords: ['mua Rapido R6S cũ'],
      categoryIds: [15, 22, 15],
    })

    expect(created.drafts[0]?.categoryIds).toEqual([15, 22])

    const draftId = created.drafts[0]!.id
    await db
      .prepare(`UPDATE seo_article_drafts SET status = 'READY' WHERE id = ?`)
      .bind(draftId)
      .run()

    const updated = await updateDraft(db, draftId, {
      categoryIds: [18],
    })
    expect(updated.categoryIds).toEqual([18])

    const reloaded = await getDraftById(db, draftId)
    expect(reloaded?.categoryIds).toEqual([18])
  })
})

describe('publishArticleToWordPress categories payload', () => {
  it('sends categories when provided and omits when empty', async () => {
    const bodies: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/wp-json/wp/v2/posts?')) {
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.endsWith('/wp-json/wp/v2/posts') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)))
        return new Response(JSON.stringify({ id: 99, link: 'https://ihomestore.vn/test-post/' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })

    const baseParams = {
      site: null,
      credentials: {
        siteUrl: 'https://ihomestore.vn',
        username: 'admin',
        applicationPassword: 'secret',
      },
      title: 'Test Post',
      seoTitle: 'Test Post SEO Title 2026',
      metaDescription: 'Mô tả test cho bài viết dài trên một trăm ba mươi ký tự để kiểm tra payload categories khi xuất bản.',
      focusKeyword: 'Test Post',
      seoKeywords: [],
      contentHtml: '<p>Nội dung test</p>',
      slug: 'test-post',
      publicationMode: 'DRAFT' as const,
      conflictMode: 'CONFLICT_409' as const,
    }

    await publishArticleToWordPress({ ...baseParams, categoryIds: [12, 18] })
    await publishArticleToWordPress({ ...baseParams, categoryIds: [] })

    expect(bodies[0]?.categories).toEqual([12, 18])
    expect('categories' in (bodies[1] ?? {})).toBe(false)
  })
})
