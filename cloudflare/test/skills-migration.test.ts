import { describe, expect, it } from 'vitest'
import { createTestD1 } from './helpers/d1-sqlite'
import { parseSkillOverride, MAX_SKILL_FILE_BYTES, SKILL_HARD_CHAR_LIMIT, SKILL_SOFT_TOKEN_WARNING } from '../src/skills/types'

describe('0004_ai_skills_and_drafts migration & types', () => {
  it('enforces scope/site_id check and per-scope unique slug indexes', async () => {
    const { db } = createTestD1()
    await db.prepare(`INSERT INTO seo_sites (id, slug, name, created_by) VALUES (1, 'site-a', 'Site A', 1), (2, 'site-b', 'Site B', 1)`).run()

    // Valid GLOBAL skill & two SITE skills sharing the same slug on different sites
    await db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('brand-voice', 'Global Voice', 'md', 'GLOBAL', NULL)`).run()
    await db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('brand-voice', 'Site A Voice', 'md', 'SITE', 1)`).run()
    await db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('brand-voice', 'Site B Voice', 'md', 'SITE', 2)`).run()

    // Duplicate GLOBAL slug fails
    await expect(
      db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('brand-voice', 'Dup Global', 'md', 'GLOBAL', NULL)`).run(),
    ).rejects.toThrow(/UNIQUE/i)

    // Duplicate SITE slug on same site fails
    await expect(
      db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('brand-voice', 'Dup Site A', 'md', 'SITE', 1)`).run(),
    ).rejects.toThrow(/UNIQUE/i)

    // Invalid scope/site_id combinations fail CHECK
    await expect(
      db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('bad-1', 'Bad', 'md', 'GLOBAL', 1)`).run(),
    ).rejects.toThrow(/CHECK/i)
    await expect(
      db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope, site_id) VALUES ('bad-2', 'Bad', 'md', 'SITE', NULL)`).run(),
    ).rejects.toThrow(/CHECK/i)
  })

  it('cascades deleting a skill to task bindings and enforces valid draft statuses', async () => {
    const { db } = createTestD1()
    await db.prepare(`INSERT INTO seo_sites (id, slug, name, created_by) VALUES (1, 'site-a', 'Site A', 1)`).run()
    const inserted = await db.prepare(`INSERT INTO ai_skills (slug, name, content_md, scope) VALUES ('seo', 'SEO', 'md', 'GLOBAL')`).run()
    await db.prepare(`INSERT INTO ai_skill_task_bindings (skill_id, task_type, sort_order) VALUES (?, 'SEO_ARTICLE_WRITING', 10)`).bind(inserted.meta.last_row_id).run()
    await db.prepare(`DELETE FROM ai_skills WHERE id = ?`).bind(inserted.meta.last_row_id).run()
    const remaining = await db.prepare(`SELECT COUNT(*) AS cnt FROM ai_skill_task_bindings`).first<{ cnt: number }>()
    expect(remaining?.cnt).toBe(0)

    await expect(
      db.prepare(`INSERT INTO seo_article_drafts (site_id, keyword, status) VALUES (1, 'robot', 'INVALID')`).run(),
    ).rejects.toThrow(/CHECK/i)
  })

  it('exposes exact spec limits and parses SkillOverride safely', () => {
    expect(MAX_SKILL_FILE_BYTES).toBe(102_400)
    expect(SKILL_SOFT_TOKEN_WARNING).toBe(6_000)
    expect(SKILL_HARD_CHAR_LIMIT).toBe(80_000)
    expect(parseSkillOverride(undefined)).toBeUndefined()
    expect(parseSkillOverride({ mode: 'DEFAULT' })).toEqual({ mode: 'DEFAULT' })
    expect(parseSkillOverride({ mode: 'CUSTOM', skillIds: [3, '2', -1, 3, 'abc'] })).toEqual({ mode: 'CUSTOM', skillIds: [3, 2] })
  })
})
