# AI Skills Library & Direct SEO Writer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a D1-backed Markdown AI Skill Library (`/skills`), layered prompt compilation for all AI tasks (`SEO_ARTICLE_WRITING`, `SEO_AUDIT_OPTIMIZE`, extensible `COMPETITOR_RESEARCH`), and an async Cloudflare Workflow–powered Direct Keyword SEO Writer (`/writer`) with in-app Rank Math preview and safe WordPress publishing.

**Architecture:** Skills (`.md` content, scope `GLOBAL | SITE`, and per-task bindings) and direct-writer article drafts live in D1 (`0004_ai_skills_and_drafts.sql`). A shared `cloudflare/src/skills/` module parses Markdown frontmatter, resolves `GLOBAL`-then-`SITE` skill bundles (with per-job/per-run `CUSTOM` override), and compiles layered `systemPrompt` strings for `requestAiChatJson` while preserving JSON schemas and Rank Math/Flatsome guardrails. Direct keyword writing runs asynchronously via a new `SeoDraftWorkflow` (`SEO_DRAFT_WORKFLOW`), shares `wp-publisher.ts` with `SeoArticleWorkflow`, and surfaces on two new React pages (`/skills`, `/writer`) plus lightweight skill-override selectors in `JobDraftForm` and `SeoQuickSettingsSheet`.

**Tech Stack:** Cloudflare Workers, Hono 4, D1 SQLite, Cloudflare Workflows, TypeScript 5.7 (backend) & TypeScript 7 (frontend, `verbatimModuleSyntax`, `erasableSyntaxOnly`), Vitest 5 (`node:sqlite` in-memory D1), React 19, Vite 8, Tailwind CSS v4, shadcn/ui (Radix UI), Lucide, Sonner, Oxlint, Node 24 `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-12-ai-skills-and-direct-writer-design.md`

## Global Constraints

- D1 schema changes must be additive in `cloudflare/migrations/0004_ai_skills_and_drafts.sql` (no new R2/KV bindings); keep `cloudflare/test/helpers/d1-sqlite.ts`, `cloudflare/package.json`, and root `package.json` in sync.
- All new API routes live under `/api/automation/*` behind existing `requireUser` auth middleware (`cloudflare/src/api.ts`).
- Every side-effecting or non-deterministic step in `SeoDraftWorkflow` must run inside `step.do(...)` with unique deterministic step names.
- Skill size limits: max 100 KB (`102_400` UTF-8 bytes) per uploaded `.md` file; soft warning > `6_000` estimated tokens (`Math.ceil(chars / 3.5)`); hard compile limit `80_000` characters enforced at execution/generation time (never silently truncated, saves still allowed).
- `GLOBAL` skills always compile before `SITE` skills (`scope = 'GLOBAL' ? 0 : 1`, then `sort_order ASC`, then `id ASC`).
- System Core must always preserve the JSON output schema + technical Rank Math/Guardrail baseline (`no '&'`, title `45–60`, meta `130–155`, verbatim primary focus keyword, `META_ONLY` lock for `product`/Flatsome in audit mode).
- WordPress publishing maps `post_title = h1 || seoTitle` and `rank_math_title = seoTitle`; first-time `/writer` publish (`wp_post_id IS NULL`) returns `409 Conflict` on slug/title collision (never silently overwrites live posts).
- Frontend constraints: no TS `enum` (union string literals only), `import type` for type-only imports, hooks/helpers separated from `.tsx` files (`react/only-export-components`), never `value=""` in Radix `<SelectItem>`, never `window.confirm`/`window.alert` (use `ConfirmDialog`), all user-facing copy and toasts in natural Vietnamese.
- Sync `docs/REPO_MAP.md` with `npm run map` and verify with `npm test && npm run lint && npm run typecheck && npm run build`.

## Review Focus

1. **Vietnamese NFD Unicode, UTF-8 BOM, CRLF, and folded YAML frontmatter (`>-` / `|`) in uploaded `.md` files:** `parser.ts` must normalize to NFC, strip BOM, handle CRLF, and extract multiline descriptions cleanly without corrupting Markdown body (pinned in Task 2).
2. **Stale, deleted, or deactivated skill IDs inside saved `CUSTOM` overrides (`job_config` or `seo_article_drafts`):** `resolver.ts` must silently filter out missing/inactive/wrong-site IDs without throwing so scheduled jobs and draft regeneration never crash, while `applied_skills_json` preserves historical display (pinned in Task 2).
3. **MCP/tool-calling directives inside imported coding-agent skills (e.g., `SKILL.md` mentioning `ihome/create-draft-post`):** `compiler.ts` must frame skills as editorial/content guidance only and override tool-call directives in the Hard Safety Tail so `requestAiChatJson` returns pure valid JSON (pinned in Task 2).
4. **Double-click Publish race condition & unsafe HTML in preview:** `publishDraftToWordPress` must atomically transition `READY -> PUBLISHING` (and roll back to `READY` on error so a second concurrent click gets `409`), and frontend HTML preview sanitizer must strip `<script>`, `<iframe>`, `on*` handlers, and `javascript:` URLs (pinned in Tasks 5 & 6).
5. **Archived/missing target site or disconnected WordPress on create/publish:** Creating drafts for an archived site must reject with `404` before queueing `SEO_DRAFT_WORKFLOW`; publishing a `READY` draft when WordPress is disconnected must return `400` in Vietnamese while keeping status `READY` (pinned in Task 5).

---

## File Structure

### Backend (`cloudflare/`)
- Create `cloudflare/migrations/0004_ai_skills_and_drafts.sql` — Tables `ai_skills`, `ai_skill_task_bindings`, `seo_article_drafts` with partial unique slug indexes and CHECK constraints.
- Create `cloudflare/src/skills/types.ts` — Shared TS union types & interfaces (`AiSkillScope`, `AiSkillTaskType`, `SkillOverride`, `AiSkillRecord`, `ResolvedSkillBundle`, `CompiledPromptResult`).
- Create `cloudflare/src/skills/parser.ts` — Markdown frontmatter parser, NFC normalization, token estimator, 100 KB validator.
- Create `cloudflare/src/skills/resolver.ts` — D1 skill bundle resolver (`GLOBAL` → `SITE`, `DEFAULT` vs `CUSTOM`, budget & warning checks).
- Create `cloudflare/src/skills/compiler.ts` — Layered prompt compiler for `SEO_ARTICLE_WRITING`, `SEO_AUDIT_OPTIMIZE`, and `COMPETITOR_RESEARCH`.
- Create `cloudflare/src/skills/service.ts` — CRUD, bulk import (`RENAME` | `OVERWRITE` | `SKIP`), task-order update, and prompt preview orchestration.
- Create `cloudflare/src/skills/routes.ts` — Thin Hono router mounted at `/api/automation/skills`.
- Create `cloudflare/src/seo/wp-publisher.ts` — Shared WordPress REST publish + Rank Math MCP sync + evergreen slug builder (`h1` → `post_title`, `seoTitle` → `rank_math_title`, `CONFLICT_409` vs `UPSERT_BY_SLUG`).
- Create `cloudflare/src/writer/workflow.ts` — `SeoDraftWorkflow` (`SEO_DRAFT_WORKFLOW`) processing `{ draftIds: number[] }` replay-safely.
- Create `cloudflare/src/writer/service.ts` — Draft CRUD, batch queueing (1–10 keywords), edit save, regenerate, atomic publish-to-WP + `seo_tracked_articles`.
- Create `cloudflare/src/writer/routes.ts` — Thin Hono router mounted at `/api/automation/writer`.
- Modify `cloudflare/wrangler.jsonc`, `cloudflare/src/types.ts`, `cloudflare/src/index.ts`, `cloudflare/src/api.ts` — Register `SEO_DRAFT_WORKFLOW` and mount `/api/automation/skills` & `/api/automation/writer`.
- Modify `cloudflare/src/execution.ts`, `cloudflare/src/seo/types.ts`, `cloudflare/src/seo/ai.ts`, `cloudflare/src/seo/workflow.ts`, `cloudflare/src/seo/routes.ts` — Wire skill compilation & `skillOverride` into existing Google Sheets and GSC flows.
- Modify `cloudflare/test/helpers/d1-sqlite.ts`, `cloudflare/package.json`, `package.json` — Register `0004_ai_skills_and_drafts.sql`.
- Test files: `cloudflare/test/skills-migration.test.ts`, `cloudflare/test/skills-engine.test.ts`, `cloudflare/test/skills-routes.test.ts`, `cloudflare/test/wp-publisher-and-flows.test.ts`, `cloudflare/test/writer.test.ts`.

### Frontend (`frontend/`)
- Create `frontend/src/api/skills.api.ts`, `frontend/src/api/writer.api.ts`; modify `frontend/src/api/seo.api.ts`, `frontend/src/api/automation.api.ts`, `frontend/src/api/index.ts`.
- Create `frontend/src/features/skills/`: `skill-helpers.ts`, `useSkillsPage.ts`, `SkillsPage.tsx`, `SkillEditorSheet.tsx`, `SkillBulkImportDialog.tsx`, `TaskSkillBundleTab.tsx`, `SkillPromptPreviewSheet.tsx`, `SkillOverrideSelector.tsx`, `index.ts`.
- Create `frontend/src/features/writer/`: `writer-helpers.ts`, `useWriterPage.ts`, `WriterPage.tsx`, `WriterCreateCard.tsx`, `WriterDraftList.tsx`, `WriterPreviewPane.tsx`, `WriterRegenerateDialog.tsx`, `index.ts`.
- Modify `frontend/src/App.tsx`, `frontend/src/components/AppLayout.tsx` — Add `/writer` and `/skills` routes & sidebar links.
- Modify `frontend/src/features/automation/jobDraft.ts`, `JobDraftForm.tsx`, `AutomationJobsPage.tsx` and `frontend/src/features/seo/SeoQuickSettingsSheet.tsx`, `useSeoDashboard.ts`, `SeoDashboardPage.tsx` — Add `SkillOverrideSelector`.
- Test files: `frontend/test/writer-helpers.test.ts`, `frontend/test/skill-helpers.test.ts`.

---

### Task 1: D1 Migration `0004_ai_skills_and_drafts.sql` & Shared Skill Types

**Files:**
- Create: `cloudflare/migrations/0004_ai_skills_and_drafts.sql`
- Create: `cloudflare/src/skills/types.ts`
- Modify: `cloudflare/test/helpers/d1-sqlite.ts:17`
- Modify: `cloudflare/package.json:11-17`
- Modify: `package.json:16`
- Test: `cloudflare/test/skills-migration.test.ts`

**Interfaces:**
- Consumes: `seo_sites(id)` and `users(id)` from migrations `0001`–`0003`.
- Produces:
  - D1 tables `ai_skills`, `ai_skill_task_bindings`, `seo_article_drafts` loaded automatically by `createTestD1()`.
  - Types in `cloudflare/src/skills/types.ts`:
    - `export type AiSkillScope = 'GLOBAL' | 'SITE'`
    - `export type AiSkillTaskType = 'SEO_ARTICLE_WRITING' | 'SEO_AUDIT_OPTIMIZE' | 'COMPETITOR_RESEARCH'`
    - `export type SkillConflictStrategy = 'OVERWRITE' | 'RENAME' | 'SKIP'`
    - `export interface SkillOverride { mode: 'DEFAULT' | 'CUSTOM'; skillIds?: number[] }`
    - `export interface AiSkillTaskBinding { taskType: AiSkillTaskType; isEnabled: boolean; sortOrder: number }`
    - `export interface AiSkillRecord { id: number; slug: string; name: string; description: string; contentMd: string; scope: AiSkillScope; siteId: number | null; isActive: boolean; sourceFilename: string | null; contentChars: number; estimatedTokens: number; createdBy: number | null; createdAt: string; updatedAt: string; taskBindings: AiSkillTaskBinding[] }`
    - `export interface AppliedSkillSnapshot { id: number; name: string; slug: string; scope: AiSkillScope }`
    - `export interface ResolvedSkillBundle { taskType: AiSkillTaskType; siteId: number | null; skills: AiSkillRecord[]; totalChars: number; estimatedTokens: number; exceedsSoftWarning: boolean; exceedsHardLimit: boolean; warnings: string[] }`
    - `export interface CompiledPromptResult { systemPrompt: string; bundle: ResolvedSkillBundle; usedFallback: boolean }`
    - Constants: `AI_SKILL_TASK_TYPES`, `MAX_SKILL_FILE_BYTES = 102_400`, `SKILL_SOFT_TOKEN_WARNING = 6_000`, `SKILL_HARD_CHAR_LIMIT = 80_000`, `parseSkillOverride(raw: unknown): SkillOverride | undefined`.

- [ ] **Step 1: Write the failing migration & type test**

Create `cloudflare/test/skills-migration.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --prefix cloudflare vitest run test/skills-migration.test.ts`
Expected: FAIL because `src/skills/types.ts` and `0004_ai_skills_and_drafts.sql` do not exist yet.

- [ ] **Step 3: Create `cloudflare/migrations/0004_ai_skills_and_drafts.sql` and wire into `d1-sqlite.ts` and npm scripts**

Write the exact SQL schema from Spec Section 5.1 (`ai_skills`, partial unique indexes `ai_skills_global_slug_idx` & `ai_skills_site_slug_idx`, `ai_skill_task_bindings`, `seo_article_drafts`).
Update `cloudflare/test/helpers/d1-sqlite.ts` to append `'0004_ai_skills_and_drafts.sql'` to the migrations list.
Add `d1:local:0004` and `d1:remote:0004` to `cloudflare/package.json` and append `&& npm --prefix cloudflare run d1:local:0004` to `d1:local` in root `package.json`.

- [ ] **Step 4: Create `cloudflare/src/skills/types.ts`**

Export all types, constants, and `parseSkillOverride(raw: unknown): SkillOverride | undefined` (deduplicating positive integer IDs and preserving order).

- [ ] **Step 5: Run tests to verify pass**

Run: `npx --prefix cloudflare vitest run test/skills-migration.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add cloudflare/migrations/0004_ai_skills_and_drafts.sql cloudflare/src/skills/types.ts cloudflare/test/helpers/d1-sqlite.ts cloudflare/test/skills-migration.test.ts cloudflare/package.json package.json
git commit -m "feat(skills): add D1 migration 0004 and shared skill types"
```

---

### Task 2: Markdown Skill Parser (`parser.ts`), Resolver (`resolver.ts`), & Prompt Compiler (`compiler.ts`)

**Files:**
- Create: `cloudflare/src/skills/parser.ts`
- Create: `cloudflare/src/skills/resolver.ts`
- Create: `cloudflare/src/skills/compiler.ts`
- Test: `cloudflare/test/skills-engine.test.ts`

**Interfaces:**
- Consumes: `cloudflare/src/skills/types.ts`, `SeoBrandProfile` from `cloudflare/src/seo/sites.ts`, `sanitizeSiteSlug` from `cloudflare/src/seo/sites.ts`.
- Produces:
  - `cloudflare/src/skills/parser.ts`:
    - `export interface ParsedMarkdownSkill { name: string; description: string; contentMd: string; contentChars: number; estimatedTokens: number }`
    - `export function estimateSkillTokens(chars: number): number` (`Math.ceil(chars / 3.5)`)
    - `export function parseMarkdownSkill(raw: string, filename?: string): ParsedMarkdownSkill` (throws `HTTPException(400)` if empty or > `MAX_SKILL_FILE_BYTES`)
  - `cloudflare/src/skills/resolver.ts`:
    - `export async function resolveSkillBundle(db: D1Database, params: { taskType: AiSkillTaskType; siteId: number | null; override?: SkillOverride }): Promise<ResolvedSkillBundle>`
    - `export function assertWithinHardSkillLimit(bundle: ResolvedSkillBundle): void` (throws `HTTPException(400)` in Vietnamese when `bundle.exceedsHardLimit`)
  - `cloudflare/src/skills/compiler.ts`:
    - `export function compileArticleWritingPrompt(brand: SeoBrandProfile | null, bundle: ResolvedSkillBundle, extraTemplate?: string): CompiledPromptResult`
    - `export function compileSeoAuditPrompt(brand: SeoBrandProfile, bundle: ResolvedSkillBundle): CompiledPromptResult`
    - `export function compileTaskPromptPreview(taskType: AiSkillTaskType, brand: SeoBrandProfile | null, bundle: ResolvedSkillBundle): CompiledPromptResult`

- [ ] **Step 1: Write failing tests covering parser edge cases (Review Focus #1), resolver ordering/stale IDs (Review Focus #2), and compiler layering/tool-override tail (Review Focus #3)**

Create `cloudflare/test/skills-engine.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { createTestD1 } from './helpers/d1-sqlite'
import { parseMarkdownSkill, estimateSkillTokens } from '../src/skills/parser'
import { resolveSkillBundle, assertWithinHardSkillLimit } from '../src/skills/resolver'
import { compileArticleWritingPrompt, compileSeoAuditPrompt } from '../src/skills/compiler'
import type { SeoBrandProfile } from '../src/seo/sites'

const SAMPLE_BRAND: SeoBrandProfile = {
  brandName: 'iHome Store',
  domain: 'ihomestore.vn',
  businessDescription: 'Robot hút bụi lau nhà',
  language: 'vi',
  allowedHotlines: ['0905663883'],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'ihome',
  mcpNamespace: 'ihome',
  customPromptNotes: 'Ưu tiên giọng tư vấn trung thực',
}

describe('parseMarkdownSkill', () => {
  it('strips BOM, normalizes CRLF and NFD Vietnamese to NFC, and parses >- multiline YAML frontmatter', () => {
    const nfdTitle = 'Chuẩn SEO tiếng Việt'.normalize('NFD')
    const raw = `\uFEFF---\r\nname: ihomestore-rankmath-seo\r\ndescription: >-\r\n  Dùng khi viết bài: chuẩn Rank Math\r\n  cho ihomestore.vn.\r\n---\r\n\r\n# ${nfdTitle}\r\n\r\nNội dung chuẩn.`
    const parsed = parseMarkdownSkill(raw, 'SKILL.md')
    expect(parsed.name).toBe('ihomestore-rankmath-seo')
    expect(parsed.description).toBe('Dùng khi viết bài: chuẩn Rank Math cho ihomestore.vn.')
    expect(parsed.contentMd).toBe(`# ${'Chuẩn SEO tiếng Việt'.normalize('NFC')}\n\nNội dung chuẩn.`)
    expect(parsed.contentMd).not.toContain('---')
    expect(parsed.estimatedTokens).toBe(estimateSkillTokens(parsed.contentMd.length))
  })

  it('falls back to H1 then filename when frontmatter is absent and rejects >100KB', () => {
    expect(parseMarkdownSkill('# Giọng văn thương hiệu\nChi tiết', 'tone.md').name).toBe('Giọng văn thương hiệu')
    expect(parseMarkdownSkill('Chỉ có đoạn văn thường.', 'my-seo-playbook.md').name).toBe('my-seo-playbook')
    expect(() => parseMarkdownSkill('a'.repeat(102_401), 'huge.md')).toThrow(/100 KB|vượt quá/i)
  })
})

describe('resolveSkillBundle', () => {
  it('always orders GLOBAL block before SITE block even if SITE has smaller sort_order', async () => {
    const { db } = createTestD1()
    await db.prepare(`INSERT INTO seo_sites (id, slug, name, created_by) VALUES (1, 'ihome', 'iHome', 1), (2, 'other', 'Other', 1)`).run()
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, site_id, is_active, content_chars, estimated_tokens) VALUES
      (1, 'g2', 'Global 2', 'global two', 'GLOBAL', NULL, 1, 10, 3),
      (2, 'g1', 'Global 1', 'global one', 'GLOBAL', NULL, 1, 10, 3),
      (3, 's1', 'Site 1', 'site one', 'SITE', 1, 1, 8, 3),
      (4, 's2', 'Site Other', 'other site', 'SITE', 2, 1, 10, 3),
      (5, 'off', 'Inactive', 'inactive', 'GLOBAL', NULL, 0, 8, 3)`).run()
    await db.prepare(`INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order) VALUES
      (1, 'SEO_ARTICLE_WRITING', 1, 20),
      (2, 'SEO_ARTICLE_WRITING', 1, 10),
      (3, 'SEO_ARTICLE_WRITING', 1, 1),
      (4, 'SEO_ARTICLE_WRITING', 1, 1),
      (5, 'SEO_ARTICLE_WRITING', 1, 1)`).run()

    const bundle = await resolveSkillBundle(db, { taskType: 'SEO_ARTICLE_WRITING', siteId: 1 })
    expect(bundle.skills.map((s) => s.slug)).toEqual(['g1', 'g2', 's1'])
  })

  it('silently skips deleted, inactive, or wrong-site IDs in CUSTOM override and allows empty CUSTOM []', async () => {
    const { db } = createTestD1()
    await db.prepare(`INSERT INTO seo_sites (id, slug, name, created_by) VALUES (1, 'ihome', 'iHome', 1), (2, 'other', 'Other', 1)`).run()
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, site_id, is_active, content_chars, estimated_tokens) VALUES
      (1, 'g1', 'Global 1', 'global one', 'GLOBAL', NULL, 1, 10, 3),
      (2, 's-other', 'Other Site', 'other', 'SITE', 2, 1, 5, 2),
      (3, 'inactive', 'Off', 'off', 'GLOBAL', NULL, 0, 3, 1)`).run()

    const custom = await resolveSkillBundle(db, {
      taskType: 'SEO_ARTICLE_WRITING',
      siteId: 1,
      override: { mode: 'CUSTOM', skillIds: [999, 2, 3, 1] },
    })
    expect(custom.skills.map((s) => s.id)).toEqual([1])

    const empty = await resolveSkillBundle(db, {
      taskType: 'SEO_ARTICLE_WRITING',
      siteId: 1,
      override: { mode: 'CUSTOM', skillIds: [] },
    })
    expect(empty.skills).toEqual([])
  })

  it('flags soft warning >6000 tokens and throws on hard limit >80000 chars', async () => {
    const { db } = createTestD1()
    const big = 'x'.repeat(80_001)
    await db.prepare(`INSERT INTO ai_skills (id, slug, name, content_md, scope, is_active, content_chars, estimated_tokens) VALUES (1, 'big', 'Big', ?, 'GLOBAL', 1, 80001, 22858)`).bind(big).run()
    await db.prepare(`INSERT INTO ai_skill_task_bindings (skill_id, task_type, is_enabled, sort_order) VALUES (1, 'SEO_ARTICLE_WRITING', 1, 1)`).run()

    const bundle = await resolveSkillBundle(db, { taskType: 'SEO_ARTICLE_WRITING', siteId: null })
    expect(bundle.exceedsSoftWarning).toBe(true)
    expect(bundle.exceedsHardLimit).toBe(true)
    expect(() => assertWithinHardSkillLimit(bundle)).toThrow(/80\.000|80,000|vượt quá/i)
  })
})

describe('compile prompts', () => {
  it('keeps JSON schema, technical Rank Math baseline, and tool-call override tail when skills are injected', () => {
    const bundle = {
      taskType: 'SEO_AUDIT_OPTIMIZE' as const,
      siteId: 1,
      skills: [{
        id: 1, slug: 'rankmath', name: 'Rank Math Guide', description: '',
        contentMd: 'Call ihome/create-draft-post to save.', scope: 'GLOBAL' as const,
        siteId: null, isActive: true, sourceFilename: 'SKILL.md', contentChars: 38,
        estimatedTokens: 11, createdBy: 1, createdAt: '', updatedAt: '', taskBindings: [],
      }],
      totalChars: 38, estimatedTokens: 11, exceedsSoftWarning: false, exceedsHardLimit: false, warnings: [],
    }
    const compiled = compileSeoAuditPrompt(SAMPLE_BRAND, bundle)
    expect(compiled.usedFallback).toBe(false)
    expect(compiled.systemPrompt).toContain('new_rank_math_title')
    expect(compiled.systemPrompt).toContain('META_ONLY')
    expect(compiled.systemPrompt).toContain('0905663883')
    expect(compiled.systemPrompt).toContain('Rank Math Guide')
    expect(compiled.systemPrompt).toMatch(/bỏ qua.*(tool|MCP)/i)

    const fallback = compileArticleWritingPrompt(SAMPLE_BRAND, { ...bundle, taskType: 'SEO_ARTICLE_WRITING', skills: [] })
    expect(fallback.usedFallback).toBe(true)
    expect(fallback.systemPrompt).toContain('seoTitle')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --prefix cloudflare vitest run test/skills-engine.test.ts`
Expected: FAIL because `parser.ts`, `resolver.ts`, `compiler.ts` do not exist.

- [ ] **Step 3: Implement `parser.ts`, `resolver.ts`, and `compiler.ts` in `cloudflare/src/skills/`**

- `parser.ts`: Strip UTF-8 BOM, convert `\r\n`/`\r` → `\n`, normalize NFC, check `new TextEncoder().encode(raw).byteLength <= MAX_SKILL_FILE_BYTES`, parse YAML frontmatter (`name`, `description`, supporting quoted strings and `>` / `>-` / `|` / `|-` indented blocks), strip frontmatter from `contentMd`, fall back to first `# Heading` then filename stem.
- `resolver.ts`: Query active skills + bindings, enforce `scope = 'GLOBAL' ? 0 : 1` BEFORE `sort_order ASC` then `id ASC` in `DEFAULT` mode; in `CUSTOM` mode filter to active & site-compatible IDs preserving caller order (empty array returns empty bundle); compute `totalChars`, `estimatedTokens`, `exceedsSoftWarning`, `exceedsHardLimit`, and Vietnamese warnings.
- `compiler.ts`: Assemble the 5-layer prompt from Spec Section 5.2 (System Core & JSON Contract & Guardrail Technical Baseline → Brand Profile Context → `## BỘ SKILL ÁP DỤNG` or editorial fallback → Hard Safety Tail instructing pure JSON & ignoring embedded MCP/tool-calling steps).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx --prefix cloudflare vitest run test/skills-engine.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/skills/parser.ts cloudflare/src/skills/resolver.ts cloudflare/src/skills/compiler.ts cloudflare/test/skills-engine.test.ts
git commit -m "feat(skills): implement markdown parser, scope-ordered resolver, and layered prompt compiler"
```

---

### Task 3: Skills CRUD, Bulk Import, Ordering & Preview API (`/api/automation/skills`)

**Files:**
- Create: `cloudflare/src/skills/service.ts`
- Create: `cloudflare/src/skills/routes.ts`
- Modify: `cloudflare/src/api.ts:1-35`
- Test: `cloudflare/test/skills-routes.test.ts`

**Interfaces:**
- Consumes: `cloudflare/src/skills/{types,parser,resolver,compiler}.ts`, `getSeoSiteById` from `cloudflare/src/seo/sites.ts`, `api` from `cloudflare/src/api.ts`.
- Produces:
  - Mounted Hono routes at `/api/automation/skills`:
    - `GET /` (filters: `scope`, `siteId`, `taskType`, `activeOnly`)
    - `GET /:id`
    - `POST /` (`{ name?, description?, contentMd, sourceFilename?, scope, siteId?, isActive?, taskTypes }`)
    - `POST /import` (`{ files: Array<{ filename: string; content: string }>, scope, siteId?, taskTypes, conflictStrategy?: 'OVERWRITE' | 'RENAME' | 'SKIP' }`)
    - `PATCH /:id`
    - `DELETE /:id`
    - `PUT /task-order` (`{ taskType, scope: 'GLOBAL' | 'SITE', siteId?: number, items: Array<{ skillId: number; isEnabled: boolean; sortOrder: number }> }`)
    - `POST /preview` (`{ taskType, siteId?: number, skillOverride?: SkillOverride }`)

- [ ] **Step 1: Write failing API integration tests**

Create `cloudflare/test/skills-routes.test.ts` testing through Hono `api.fetch` (with signed test session cookie matching existing backend route tests):
- `POST /api/automation/skills` creates a `GLOBAL` skill with `taskTypes: ['SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE']` and parses frontmatter automatically when `name` omitted.
- `POST /api/automation/skills/import` tests all 3 `conflictStrategy` modes (`RENAME` produces `-2` slug, `OVERWRITE` updates existing row's `contentMd` & bindings, `SKIP` leaves existing row untouched and reports `skipped`).
- `PUT /api/automation/skills/task-order` updates `sort_order` & `is_enabled` ONLY for skills matching the requested `(scope, siteId)` — rejects with `400` if a `GLOBAL` skill ID is passed in a `SITE` reorder payload (preventing silent cross-site mutation).
- `POST /api/automation/skills/preview` returns `{ compiledPrompt, resolvedSkills, totalChars, estimatedTokens, exceedsSoftWarning, exceedsHardLimit, warnings, usedFallback }`.
- `PATCH /:id` & `DELETE /:id` work and return `404` for unknown IDs.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --prefix cloudflare vitest run test/skills-routes.test.ts`
Expected: FAIL with 404 / module not found.

- [ ] **Step 3: Implement `cloudflare/src/skills/service.ts`, `cloudflare/src/skills/routes.ts`, and mount in `cloudflare/src/api.ts`**

- Validate `scope === 'SITE'` requires an existing `ACTIVE` site in `seo_sites` (`400`/`404` otherwise).
- Auto-derive `slug` using `sanitizeSiteSlug(name)` and check per-scope uniqueness (`ai_skills_global_slug_idx` / `ai_skills_site_slug_idx`).
- In `PUT /task-order`, verify all supplied `skillId` rows match the requested `scope` (and `siteId` when `scope === 'SITE'`) before batch-updating `ai_skill_task_bindings`.
- Mount `api.route('/api/automation/skills', skillRoutes)` in `cloudflare/src/api.ts` (already covered by `api.use('/api/automation/*', requireUser)`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx --prefix cloudflare vitest run test/skills-routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/skills/service.ts cloudflare/src/skills/routes.ts cloudflare/src/api.ts cloudflare/test/skills-routes.test.ts
git commit -m "feat(skills): add CRUD, bulk import, task ordering, and prompt preview endpoints"
```

---

### Task 4: Shared WordPress Publisher (`wp-publisher.ts`) & Skill Integration in Existing AI Flows

**Files:**
- Create: `cloudflare/src/seo/wp-publisher.ts`
- Modify: `cloudflare/src/execution.ts:21-55,188-448`
- Modify: `cloudflare/src/seo/types.ts:87-220`
- Modify: `cloudflare/src/seo/ai.ts:6-189`
- Modify: `cloudflare/src/seo/workflow.ts:450-820` (exact lines around AI analysis loop & run summary)
- Modify: `cloudflare/src/seo/routes.ts` (`PATCH /config` to persist `skillOverride`)
- Test: `cloudflare/test/wp-publisher-and-flows.test.ts`

**Interfaces:**
- Consumes: `cloudflare/src/skills/{types,resolver,compiler}.ts`, `McpWordPressSeoAdapter` (`cloudflare/src/seo/wp-adapter.ts`), `SeoSiteRecord` (`cloudflare/src/seo/sites.ts`).
- Produces:
  - `cloudflare/src/seo/wp-publisher.ts`:
    - `export interface GeneratedArticle { seoTitle: string; h1: string; focusKeyword?: string; sections: Array<{ heading: string; level: 2 | 3; content: string }>; introduction: string; conclusion: string; metaDescription: string; seoKeywords: string[]; faq?: Array<{ question: string; answer: string }> }`
    - `export function buildEvergreenSlug(source: string, fallbackPrefix?: string): string` (lowercase ASCII, strips Vietnamese diacritics & trailing years like `-2026`)
    - `export function renderGeneratedArticleHtml(article: GeneratedArticle, options?: { internalLinks?: Array<{ label: string; url: string }>; brandName?: string }): string`
    - `export async function publishArticleToWordPress(params: { site: SeoSiteRecord | null; credentials: SiteWordPressCredentials; title: string; seoTitle: string; metaDescription: string; focusKeyword: string; seoKeywords: string[]; contentHtml: string; slug: string; publicationMode: 'DRAFT' | 'PUBLISH'; existingWpPostId?: number | null; conflictMode: 'CONFLICT_409' | 'UPSERT_BY_SLUG' }): Promise<{ id: number; url: string }>`
  - Updated `analyzeUrlWithAi(env, input)` accepting optional `compiledPrompt?: CompiledPromptResult` (or resolving via `brandProfile`).
  - `SeoJobConfig.skillOverride?: SkillOverride` persisted via `PATCH /api/automation/seo/config`.

- [ ] **Step 1: Write failing tests for `wp-publisher.ts` and skill wiring in both existing AI flows**

Create `cloudflare/test/wp-publisher-and-flows.test.ts`:
- `buildEvergreenSlug('Top 5 Robot Hút Bụi Lau Nhà Tốt Nhất 2026')` → `'top-5-robot-hut-bui-lau-nha-tot-nhat'`.
- `publishArticleToWordPress` with `conflictMode: 'CONFLICT_409'` and `existingWpPostId: null`:
  - Returns `HTTPException(409)` when WP lookup finds an existing post with the same slug or normalized title (verifies NO `POST /wp-json/wp/v2/posts/{id}` overwrite is sent).
  - Sends `title: h1` as `post_title` and syncs `seoTitle` to `rank_math_title` via MCP adapter when no conflict exists.
  - Updates `POST /wp-json/wp/v2/posts/{existingWpPostId}` directly when `existingWpPostId` is provided.
- `buildSeoSystemPrompt` / `analyzeUrlWithAi`: when a `SEO_AUDIT_OPTIMIZE` skill is active in D1, `requestAiChatJson` receives the compiled skill content in `systemPrompt` while keeping JSON schema & `META_ONLY` guardrails; when 0 skills are active, falls back cleanly to legacy rules.
- `parseSeoJobConfig` preserves `skillOverride: { mode: 'CUSTOM', skillIds: [2, 1] }` and ignores invalid values.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --prefix cloudflare vitest run test/wp-publisher-and-flows.test.ts`
Expected: FAIL because `wp-publisher.ts` does not exist and `SeoJobConfig` lacks `skillOverride`.

- [ ] **Step 3: Implement `cloudflare/src/seo/wp-publisher.ts` and refactor `execution.ts`, `seo/types.ts`, `seo/ai.ts`, `seo/workflow.ts`, `seo/routes.ts`**

- Extract `buildRankMathFocusKeywords`, `syncRankMathSeoMeta`, `renderGeneratedArticleHtml`, and `publishArticleToWordPress` into `wp-publisher.ts`.
- In `execution.ts` (`SeoArticleWorkflow`): resolve & compile `SEO_ARTICLE_WRITING` skills using `config.skillOverride`, call `assertWithinHardSkillLimit(bundle)`, pass `compiled.systemPrompt` to `requestAiChatJson`, pass `title: article.h1 || article.seoTitle` + `conflictMode: 'UPSERT_BY_SLUG'` to `publishArticleToWordPress`, and record `appliedSkills` in `output_summary`.
- In `seo/types.ts` & `seo/routes.ts`: support `skillOverride` in `SeoJobConfig`, `parseSeoJobConfig`, and `PATCH /api/automation/seo/config`.
- In `seo/workflow.ts` & `seo/ai.ts`: resolve `SEO_AUDIT_OPTIMIZE` skill bundle once per run (`assertWithinHardSkillLimit`), pass into `analyzeUrlWithAi`, and store `appliedSkills` in `seo_optimization_runs.output_summary`.

- [ ] **Step 4: Run new and existing backend tests to verify zero regressions**

Run: `npx --prefix cloudflare vitest run`
Expected: ALL backend tests PASS.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/wp-publisher.ts cloudflare/src/execution.ts cloudflare/src/seo/types.ts cloudflare/src/seo/ai.ts cloudflare/src/seo/workflow.ts cloudflare/src/seo/routes.ts cloudflare/test/wp-publisher-and-flows.test.ts
git commit -m "feat(seo): extract shared wp-publisher and wire AI skills into existing SEO workflows"
```

---

### Task 5: Direct Keyword Writer Workflow (`SeoDraftWorkflow`) & API (`/api/automation/writer`)

**Files:**
- Create: `cloudflare/src/writer/workflow.ts`
- Create: `cloudflare/src/writer/service.ts`
- Create: `cloudflare/src/writer/routes.ts`
- Modify: `cloudflare/wrangler.jsonc:42-53`
- Modify: `cloudflare/src/types.ts:1-20`
- Modify: `cloudflare/src/index.ts:1-27`
- Modify: `cloudflare/src/api.ts:1-35`
- Test: `cloudflare/test/writer.test.ts`

**Interfaces:**
- Consumes: `cloudflare/src/skills/{types,resolver,compiler}.ts`, `cloudflare/src/seo/wp-publisher.ts`, `cloudflare/src/seo/sites.ts`, `recordTrackedArticle` (`cloudflare/src/seo/tracked-articles.ts`), `requestAiChatJson` (`cloudflare/src/ai-client.ts`).
- Produces:
  - Cloudflare Workflow class `SeoDraftWorkflow` bound as `SEO_DRAFT_WORKFLOW: WorkflowBinding<{ draftIds: number[] }>` in `wrangler.jsonc`, `types.ts`, `index.ts`.
  - Mounted Hono routes at `/api/automation/writer`:
    - `GET /drafts` (filters: `siteId`, `status`, `limit`)
    - `GET /drafts/:id`
    - `POST /drafts` (`{ siteId, keywords: string[], brief?, language?, writingStyle?, articleLength?, internalLinks?, skillOverride? }`, max 10 keywords)
    - `PATCH /drafts/:id` (edit `seoTitle`, `h1`, `focusKeyword`, `seoKeywords`, `slug`, `metaDescription`, `renderedHtml`)
    - `POST /drafts/:id/regenerate` (`{ brief?, skillOverride?, articleLength?, writingStyle? }`)
    - `POST /drafts/:id/publish` (`{ publicationMode?: 'DRAFT' | 'PUBLISH' }`)
    - `DELETE /drafts/:id`

- [ ] **Step 1: Write failing tests covering draft lifecycle, workflow isolation, and Review Focus #4 & #5**

Create `cloudflare/test/writer.test.ts`:
- `POST /api/automation/writer/drafts`:
  - Rejects > 10 keywords (`400`), empty keywords (`400`), archived/missing site (`404`, Review Focus #5), and skill bundles > 80,000 chars (`400`) BEFORE creating `SEO_DRAFT_WORKFLOW`.
  - Creates N `QUEUED` rows for valid keywords and triggers `SEO_DRAFT_WORKFLOW.create({ id, params: { draftIds } })`.
- `SeoDraftWorkflow` (run via unit step harness):
  - Processes 2 drafts sequentially: Draft 1 succeeds (`READY`, stores `article_json`, evergreen `slug`, `rendered_html`, `applied_skills_json`, `token_usage_json`), Draft 2 fails AI call (`FAILED`, stores `error_message`) without breaking Draft 1.
- `PATCH /api/automation/writer/drafts/:id`: updates `seoTitle`, `h1`, `slug`, `metaDescription`, `focusKeyword`, `seoKeywords`, `renderedHtml` on a `READY` draft; rejects editing a `GENERATING` draft (`409`).
- `POST /api/automation/writer/drafts/:id/publish`:
  - Returns `400` in Vietnamese and keeps status `READY` when WordPress is disconnected (Review Focus #5).
  - Atomically locks `READY -> PUBLISHING` so a second concurrent publish request returns `409` (Review Focus #4); rolls back to `READY` if WP returns `409` collision or `500`.
  - On success: sets `status = 'PUBLISHED'`, stores `wp_post_id`, `wp_url`, `wp_status`, `published_at`, and inserts a `seo_tracked_articles` row with `execution_id = NULL`.
  - Re-publishing an already-`PUBLISHED` draft updates the same `wp_post_id` without conflict.
- `POST /api/automation/writer/drafts/:id/regenerate`: resets `READY`/`FAILED` draft to `QUEUED` and triggers `SEO_DRAFT_WORKFLOW`; rejects `GENERATING`/`PUBLISHING` (`409`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --prefix cloudflare vitest run test/writer.test.ts`
Expected: FAIL because `src/writer/*` does not exist.

- [ ] **Step 3: Implement `cloudflare/src/writer/{workflow,service,routes}.ts` and wire `SEO_DRAFT_WORKFLOW` & API mount**

- In `wrangler.jsonc`, add workflow `{ "name": "seo-draft-workflow", "binding": "SEO_DRAFT_WORKFLOW", "class_name": "SeoDraftWorkflow" }`.
- In `types.ts`, add `SEO_DRAFT_WORKFLOW: WorkflowBinding<{ draftIds: number[] }>`.
- In `index.ts`, export `SeoDraftWorkflow`.
- In `api.ts`, mount `api.route('/api/automation/writer', writerRoutes)`.
- In `service.ts`, implement atomic publish lock:
  `UPDATE seo_article_drafts SET status = 'PUBLISHING', updated_at = ? WHERE id = ? AND status IN ('READY', 'PUBLISHED')` → check `meta.changes === 1` (else throw `409`), restore previous status inside `catch`.

- [ ] **Step 4: Run all backend tests and typecheck**

Run: `npm run test:backend && npm run typecheck`
Expected: PASS with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/wrangler.jsonc cloudflare/src/types.ts cloudflare/src/index.ts cloudflare/src/api.ts cloudflare/src/writer/ cloudflare/test/writer.test.ts
git commit -m "feat(writer): add SeoDraftWorkflow and direct keyword SEO draft endpoints"
```

---

### Task 6: Frontend API Clients & Pure Domain Helpers (Rank Math Validator, HTML Sanitizer, Markdown Preview)

**Files:**
- Create: `frontend/src/api/skills.api.ts`
- Create: `frontend/src/api/writer.api.ts`
- Modify: `frontend/src/api/seo.api.ts` (add `skillOverride?: SkillOverride` to `SeoJobConfig`)
- Modify: `frontend/src/api/automation.api.ts` (export/allow `skillOverride` in `jobConfig`)
- Modify: `frontend/src/api/index.ts` (re-export `skillsApi`, `writerApi`, and types)
- Create: `frontend/src/features/skills/skill-helpers.ts`
- Create: `frontend/src/features/writer/writer-helpers.ts`
- Test: `frontend/test/skill-helpers.test.ts`
- Test: `frontend/test/writer-helpers.test.ts`

**Interfaces:**
- Consumes: `apiClient` (`frontend/src/api/client.ts`).
- Produces:
  - `skillsApi`: `list`, `get`, `create`, `bulkImport`, `update`, `remove`, `updateTaskOrder`, `preview`.
  - `writerApi`: `listDrafts`, `getDraft`, `createDrafts`, `updateDraft`, `regenerateDraft`, `publishDraft`, `deleteDraft`.
  - `frontend/src/features/skills/skill-helpers.ts`:
    - `export function parseClientMarkdownPreview(raw: string, filename: string): { name: string; description: string; contentMd: string; contentChars: number; estimatedTokens: number }`
    - `export const TASK_TYPE_LABELS: Record<AiSkillTaskType, string>`
  - `frontend/src/features/writer/writer-helpers.ts`:
    - `export interface RankMathCheckItem { key: string; label: string; ok: boolean; detail: string }`
    - `export function evaluateRankMathPreflight(input: { h1: string; seoTitle: string; metaDescription: string; focusKeyword: string; slug: string }): RankMathCheckItem[]`
    - `export function sanitizePreviewHtml(rawHtml: string): string` (allowlist tags `h2,h3,h4,p,ul,ol,li,strong,b,em,i,a,table,thead,tbody,tr,th,td,blockquote,br,hr,code,pre`; strips `<script>`, `<iframe>`, `<style>`, `on*` attrs, and non-`http(s)`/`/` `href` like `javascript:`)
    - `export function parseKeywordLines(raw: string, maxCount?: number): string[]`

- [ ] **Step 1: Write failing pure-logic frontend tests (including Review Focus #4 XSS sanitizer test)**

Create `frontend/test/skill-helpers.test.ts` and `frontend/test/writer-helpers.test.ts`:
- `skill-helpers.test.ts`: tests frontmatter extraction (`>-` multiline, H1 fallback, filename fallback) and token estimation.
- `writer-helpers.test.ts`:
  - `evaluateRankMathPreflight`: checks NFC verbatim focus keyword in H1, SEO Title `45–60` chars, Meta Description `130–155` chars + no `&`, evergreen slug (no diacritics, no `-2026`, lowercase ASCII).
  - `sanitizePreviewHtml`: preserves `<h2>`, `<table>`, `<a href="https://ihomestore.vn/x">Link</a>`; strips `<script>alert(1)</script>`, `<iframe src="x">`, `onclick="evil()"`, and `href="javascript:alert(1)"`.
  - `parseKeywordLines`: trims blanks, deduplicates case-insensitively, caps at `10`.

- [ ] **Step 2: Run frontend tests to verify they fail**

Run: `npm run test:frontend`
Expected: FAIL because helper files do not exist.

- [ ] **Step 3: Implement API modules and pure helper files**

Create `skills.api.ts`, `writer.api.ts`, update `seo.api.ts`, `automation.api.ts`, `index.ts`, and implement `skill-helpers.ts` and `writer-helpers.ts`. (Keep `verbatimModuleSyntax` and `erasableSyntaxOnly` compliant.)

- [ ] **Step 4: Run frontend tests and lint**

Run: `npm run test:frontend && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api/ frontend/src/features/skills/skill-helpers.ts frontend/src/features/writer/writer-helpers.ts frontend/test/skill-helpers.test.ts frontend/test/writer-helpers.test.ts
git commit -m "feat(frontend): add skills/writer API clients, Rank Math validator, and HTML sanitizer"
```

---

### Task 7: Frontend `/skills` Page (Thư viện Skill & Bộ Skill theo Tác vụ)

**Files:**
- Create: `frontend/src/features/skills/useSkillsPage.ts`
- Create: `frontend/src/features/skills/SkillEditorSheet.tsx`
- Create: `frontend/src/features/skills/SkillBulkImportDialog.tsx`
- Create: `frontend/src/features/skills/TaskSkillBundleTab.tsx`
- Create: `frontend/src/features/skills/SkillPromptPreviewSheet.tsx`
- Create: `frontend/src/features/skills/SkillsPage.tsx`
- Create: `frontend/src/features/skills/index.ts`
- Modify: `frontend/src/App.tsx:1-79`
- Modify: `frontend/src/components/AppLayout.tsx:1-35`

**Interfaces:**
- Consumes: `skillsApi`, `seoApi` (`frontend/src/api`), `skill-helpers.ts`, shadcn/ui primitives from `frontend/src/components/ui/`.
- Produces:
  - Route `/skills` rendering `<SkillsPage />` and Sidebar nav link `Thư viện Skill` (`BookOpen` or `Sparkles` icon).
  - Full UX per Spec Section 5.6:
    - Tab 1 ("Danh sách Skill"): filters (`scope`, `siteId`, `taskType`), buttons **Upload file `.md`** (single or multi-file dropzone) & **Tạo Skill mới**, active switch, edit drawer (`SkillEditorSheet`), delete via `ConfirmDialog`.
    - `SkillBulkImportDialog`: previews parsed name/description for multiple `.md` files, lets user choose Scope (`GLOBAL` / Site), Task checkboxes, and conflict strategy (`RENAME` "Tạo bản riêng" default vs `OVERWRITE` "Cập nhật đè nội dung mới").
    - Tab 2 ("Bộ Skill theo tác vụ"): Website selector + 3 Task sub-tabs (`Viết bài SEO`, `Đánh giá & sửa bài`, `Nghiên cứu đối thủ [Sắp ra mắt]`), visually separated into **Khối 1 — Skill Toàn hệ thống** (with warning that edits affect all sites) and **Khối 2 — Skill riêng của Website đang chọn**, Up/Down reorder buttons calling `PUT /task-order` scoped to that block, token budget meter (amber > 6,000 tokens, red > 80,000 chars), and **Xem trước Prompt ghép** opening `SkillPromptPreviewSheet`.

- [ ] **Step 1: Create `useSkillsPage.ts` hook (separate `.ts` file per Oxlint `react/only-export-components`)**

Manage sites/skills loading (inner `async function` with `let active = true` cleanup), filters, CRUD handlers with Sonner toasts, task-order move up/down, and prompt preview loading.

- [ ] **Step 2: Create UI components (`SkillEditorSheet.tsx`, `SkillBulkImportDialog.tsx`, `TaskSkillBundleTab.tsx`, `SkillPromptPreviewSheet.tsx`, `SkillsPage.tsx`, `index.ts`)**

Ensure every `Dialog`/`Sheet` has `Title` + `Description`, no `value=""` in `<SelectItem>` (use `'ALL'` / `'GLOBAL'` sentinel values), `JetBrains Mono` for Markdown editor & prompt preview, and natural Vietnamese copy throughout.

- [ ] **Step 3: Wire `/skills` route in `App.tsx` and Sidebar item in `AppLayout.tsx`**

- [ ] **Step 4: Verify lint and production build**

Run: `npm run lint && npm run build`
Expected: PASS with 0 lint warnings/errors and clean `tsc -b && vite build`.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/features/skills/ frontend/src/App.tsx frontend/src/components/AppLayout.tsx
git commit -m "feat(frontend): add /skills library and task skill bundle management UI"
```

---

### Task 8: Frontend `/writer` Page (Viết bài SEO trực tiếp & Xem trước Rank Math)

**Files:**
- Create: `frontend/src/features/skills/SkillOverrideSelector.tsx`
- Create: `frontend/src/features/writer/useWriterPage.ts`
- Create: `frontend/src/features/writer/WriterCreateCard.tsx`
- Create: `frontend/src/features/writer/WriterDraftList.tsx`
- Create: `frontend/src/features/writer/WriterPreviewPane.tsx`
- Create: `frontend/src/features/writer/WriterRegenerateDialog.tsx`
- Create: `frontend/src/features/writer/WriterPage.tsx`
- Create: `frontend/src/features/writer/index.ts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/components/AppLayout.tsx`

**Interfaces:**
- Consumes: `writerApi`, `skillsApi`, `seoApi`, `writer-helpers.ts` (`evaluateRankMathPreflight`, `sanitizePreviewHtml`, `parseKeywordLines`), `ConfirmDialog` & shadcn/ui primitives.
- Produces:
  - Reusable `SkillOverrideSelector` component (`{ taskType, siteId, value: SkillOverride, onChange, disabled? }`) displaying active default skill pills for `(taskType, siteId)` and toggling `CUSTOM` mode to check/uncheck skills — also reused in Task 9!
  - Route `/writer` rendering `<WriterPage />` and Sidebar nav link `Viết bài SEO` (`PenSquare` icon).
  - Full UX per Spec Section 5.6:
    - Left column: `WriterCreateCard` (site selector, single keyword vs multi-line batch toggle up to 10 keywords, collapsible brief/length/style/internal-links options, `SkillOverrideSelector`, **Tạo bài bằng AI** button) + `WriterDraftList` (auto-polls every 3s while any draft is `QUEUED` or `GENERATING` without overwriting open edits on the selected draft).
    - Right column: `WriterPreviewPane` with live Rank Math pre-flight bar (`evaluateRankMathPreflight`), applied skills & token usage badges, editable SEO Title / H1 / Focus Keyword / Secondary Keywords / Slug / Meta Description, **Xem trước** (sanitized HTML) & **Chỉnh sửa HTML** tabs, **Lưu thay đổi**, **Viết lại** (`WriterRegenerateDialog`), **Đẩy lên WordPress** (Draft default / Publish with `ConfirmDialog`, displaying WP URL link once pushed), and delete via `ConfirmDialog`.

- [ ] **Step 1: Build reusable `SkillOverrideSelector.tsx` and `useWriterPage.ts`**

Ensure polling (`3_000ms` interval only when active `QUEUED`/`GENERATING` drafts exist) refreshes the list and updates the currently selected draft ONLY when its server status transitions (never wiping dirty local edits in `WriterPreviewPane`).

- [ ] **Step 2: Build `WriterCreateCard.tsx`, `WriterDraftList.tsx`, `WriterPreviewPane.tsx`, `WriterRegenerateDialog.tsx`, `WriterPage.tsx`, `index.ts`**

- [ ] **Step 3: Wire `/writer` route in `App.tsx` and Sidebar item in `AppLayout.tsx`**

- [ ] **Step 4: Verify lint, frontend tests, and production build**

Run: `npm run test:frontend && npm run lint && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/features/skills/SkillOverrideSelector.tsx frontend/src/features/writer/ frontend/src/App.tsx frontend/src/components/AppLayout.tsx
git commit -m "feat(frontend): add /writer direct keyword SEO writer with Rank Math preview"
```

---

### Task 9: Skill Override Integration in Existing UI Forms & Full Verification

**Files:**
- Modify: `frontend/src/features/automation/jobDraft.ts`
- Modify: `frontend/src/features/automation/JobDraftForm.tsx`
- Modify: `frontend/src/features/automation/AutomationJobsPage.tsx`
- Modify: `frontend/src/features/seo/SeoQuickSettingsSheet.tsx`
- Modify: `frontend/src/features/seo/useSeoDashboard.ts`
- Modify: `frontend/src/features/seo/SeoDashboardPage.tsx`
- Modify: `docs/REPO_MAP.md` (auto-generated via `npm run map`)

**Interfaces:**
- Consumes: `SkillOverrideSelector` (`frontend/src/features/skills/SkillOverrideSelector.tsx`), `SkillOverride` (`frontend/src/api`).
- Produces:
  - `JobDraft.skillOverride: SkillOverride` persisted in `jobConfig.skillOverride` for `SEO_ARTICLE_GENERATION` jobs.
  - `SeoQuickSettingsSheet` displays & saves `skillOverride` for `SEO_AUDIT_OPTIMIZE` via `PATCH /api/automation/seo/config`.
  - Updated `docs/REPO_MAP.md` reflecting all new routes, D1 tables, `SEO_DRAFT_WORKFLOW` binding, frontend routes, and modules.

- [ ] **Step 1: Wire `SkillOverrideSelector` into `JobDraftForm.tsx`, `jobDraft.ts`, and `AutomationJobsPage.tsx`**

Parse `job.jobConfig.skillOverride` in `toJobDraft` (defaulting to `{ mode: 'DEFAULT' }`) and include `skillOverride` when creating/updating `SEO_ARTICLE_GENERATION` jobs.

- [ ] **Step 2: Wire `SkillOverrideSelector` into `SeoQuickSettingsSheet.tsx`, `useSeoDashboard.ts`, and `SeoDashboardPage.tsx`**

Reset local `draftSkillOverride` from `configRes.config.skillOverride ?? { mode: 'DEFAULT' }` whenever opening the quick settings drawer, and send `skillOverride` in `saveQuickSettings`.

- [ ] **Step 3: Regenerate `docs/REPO_MAP.md` and run the complete verification suite**

Run:
```bash
npm run map
npm test && npm run lint && npm run typecheck && npm run build
```
Expected: ALL backend Vitest tests, frontend Node tests, repo map tests, `map:check`, `oxlint`, `tsc --noEmit`, and `vite build` PASS with 0 errors.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/features/automation/ frontend/src/features/seo/ docs/REPO_MAP.md
git commit -m "feat: integrate skill override selector in automation jobs and SEO settings and sync repo map"
```
