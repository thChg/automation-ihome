# Blog Writer Pipeline Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate the 7 root-cause defects in the SEO Blog Writer pipeline (default WP category `id: 1`, off-topic WooCommerce internal links, `Xem thêm` polluting Rank Math TOC, missing keyword in image ALT, missing number in SEO title, clustered inline images, and generic AI-sounding copy) by porting proven patterns from the WooCommerce Product pipeline.

**Architecture:** Mirror the WooCommerce Product pipeline (`cloudflare/src/products/`) across 4 layers: (1) WordPress categories API + `category_ids_json` on `seo_article_drafts` + auto-category resolution + UI picker, (2) relevance-filtered `discoverVerifiedProductLinks` + clean `<p><strong>` related-links block placed before FAQ, (3) hardened `auditGeneratedBlogSeo` with `warnings` persistence to UI + deterministic `keywordInImageAlt` & even H2 image distribution, and (4) WooCommerce product grounding injected into `buildWriterUserContent` when a blog keyword matches a shop product.

**Tech Stack:** Cloudflare Workers (Hono 4, TS 5.7, Workflows, D1 SQLite, Vitest), React 19, Vite 8, TS 7 (`verbatimModuleSyntax`, `erasableSyntaxOnly`), Tailwind CSS v4, shadcn/ui, Oxlint.

## Global Constraints

- Follow `.agents/rules/cloudflare-backend.md` and `.agents/rules/frontend-ui.md` strictly.
- All end-user UI copy, validation errors, and toast messages MUST be in **Vietnamese**.
- Never commit `cloudflare/.dev.vars`, tokens, or API keys.
- Every D1 schema change MUST be an additive migration (`0007_writer_categories.sql`) and registered in `cloudflare/test/helpers/d1-sqlite.ts`.
- Never use TS `enum` or non-type imports for types in `frontend/`. Never pass `value=""` to Radix `<SelectItem>`.
- After changing any API route, migration, or frontend module, run `npm run map` so `docs/REPO_MAP.md` stays in sync.
- Final verification gate: `npm test && npm run lint && npm run typecheck && npm run build`.

## Review Focus

- **Empty or default-only category selection:** When a user creates a blog draft without picking a category (or WP only returns `id: 1` plus real categories), auto-selection MUST prefer a matching non-default category (`id !== 1`) and never crash if WP categories API fails or returns `[]`.
- **Unrelated WooCommerce products in blog link discovery:** When `discoverVerifiedProductLinks` is called without `categoryIds` (blog flow), `&search=` MUST be sent and results MUST match at least one meaningful brand/product token so unrelated items (e.g. an air fryer for a robot vacuum article) are never returned.
- **TOC & duplicate related-links block:** `renderGeneratedArticleHtml` MUST NOT append a `Xem thêm` block when the article already has enough internal links, and when it does append one, it MUST use `<p><strong>` (never `<h2>`) placed before `<h2>Câu hỏi thường gặp</h2>` so `ensureRankMathTocBlock` never adds it to the TOC.
- **Image ALT keyword guarantee without stuffing:** When AI media selection returns inline images whose ALTs lack `focusKeyword`, `validateSelectedMedia` MUST inject `focusKeyword` cleanly into the first inline image's ALT (≤ 125 chars) without duplicating if already present (NFC, case-insensitive).
- **Graceful degradation when WooCommerce is disconnected:** Blog sites without WooCommerce credentials MUST skip product grounding cleanly without throwing or delaying `SeoDraftWorkflow`.

## File Structure

- **Create:** `cloudflare/migrations/0007_writer_categories.sql` — additive `category_ids_json` column on `seo_article_drafts`.
- **Modify:** `cloudflare/test/helpers/d1-sqlite.ts` — load `0007_writer_categories.sql` in test D1.
- **Modify:** `cloudflare/src/seo/wp-publisher.ts` — add `listWordPressCategories`, `warnings?: string[]` on `GeneratedArticle`, `categoryIds?: number[]` on `PublishArticleToWordPressParams`, clean fallback links block (`<p><strong>` before FAQ, only when internal links < min).
- **Modify:** `cloudflare/src/seo/routes/sites.ts` — add `GET /sites/:siteId/wordpress/categories`.
- **Modify:** `cloudflare/src/writer/types.ts`, `mappers.ts`, `service.ts`, `routes.ts`, `publish.ts` — parse, persist, return, and publish `categoryIds` (plus preserve `warnings` in `article_json`).
- **Modify:** `cloudflare/src/products/link-discovery.ts` — relevance-filtered WC product search when `categoryIds` is empty.
- **Modify:** `cloudflare/src/skills/compiler.ts` — anti-redundancy rule for `conclusion` and stronger anti-hedging rule in `compileArticleWritingPrompt`.
- **Modify:** `cloudflare/src/writer/workflow-sanitize.ts` — `TITLE_MISSING_NUMBER` check, expanded hedging detection, `keywordInImageAlt` deterministic fallback, 3–4 inline image cap by word count, and even H2 fallback distribution.
- **Modify:** `cloudflare/src/writer/workflow-prompts.ts` — `fetchWooProductGrounding` + `THÔNG TIN SẢN PHẨM THỰC TẾ TẠI SHOP` section in `buildWriterUserContent`.
- **Modify:** `cloudflare/src/writer/workflow.ts` — wire WP categories auto-suggestion, WC product grounding, `detectOfficialBrandLinkFromSerper` fallback, `stripEditorialPlaceholders`, `finalAudit` + `warnings` persistence.
- **Modify:** `frontend/src/api/seo.api.ts`, `frontend/src/api/writer.api.ts`, `frontend/src/api/index.ts` — `WpCategoryItem`, `seoApi.listWordPressCategories`, `categoryIds` & `warnings` types.
- **Modify:** `frontend/src/features/writer/useWriterPage.ts`, `WriterCreateCard.tsx`, `WriterPreviewPane.tsx` — WP category picker + missing-category warning + SEO audit warnings banner.
- **Create Tests:** `cloudflare/test/writer-categories.test.ts`, `cloudflare/test/writer-link-discovery.test.ts`, `cloudflare/test/writer-audit.test.ts`, `cloudflare/test/writer-media.test.ts`, `cloudflare/test/writer-grounding.test.ts`, `frontend/test/writer-categories.test.ts`.

---

### Task 1: WordPress Categories API, D1 Migration & Publish Category Wiring

**Files:**
- Create: `cloudflare/migrations/0007_writer_categories.sql`
- Modify: `cloudflare/test/helpers/d1-sqlite.ts:17-27`
- Modify: `cloudflare/src/seo/wp-publisher.ts:5-37,178-270`
- Modify: `cloudflare/src/seo/routes/sites.ts:259-276`
- Modify: `cloudflare/src/writer/types.ts:34-180`
- Modify: `cloudflare/src/writer/mappers.ts:21-263`
- Modify: `cloudflare/src/writer/service.ts:130-455,457-576`
- Modify: `cloudflare/src/writer/routes.ts:89-136`
- Modify: `cloudflare/src/writer/publish.ts:135-150`
- Test: `cloudflare/test/writer-categories.test.ts`

**Interfaces:**
- Produces:
  - `WpCategoryItem { id: number; name: string; slug: string; parent: number; count: number }` exported from `cloudflare/src/seo/wp-publisher.ts`
  - `listWordPressCategories(creds: SiteWordPressCredentials): Promise<WpCategoryItem[]>` exported from `cloudflare/src/seo/wp-publisher.ts`
  - `GET /api/automation/seo/sites/:siteId/wordpress/categories` returning `{ categories: WpCategoryItem[] }`
  - `GeneratedArticle.warnings?: string[]`
  - `SeoDraftListItem.categoryIds: number[]` and `PublishArticleToWordPressParams.categoryIds?: number[]`
  - `parseCategoryIdsInput(raw: unknown): number[]` exported from `cloudflare/src/writer/mappers.ts`

- [ ] **Step 1: Write failing tests in `cloudflare/test/writer-categories.test.ts`**

Test cases to assert:
1. `parseCategoryIdsInput([2, "5", 2])` returns `[2, 5]`; invalid values (`[-1]`, `["abc"]`, `"not-array"`) throw `HTTPException(400)`.
2. `listWordPressCategories` fetches `${origin}/wp-json/wp/v2/categories?per_page=100&hide_empty=false` with Basic Auth and maps `{ id, name, slug, parent, count }`.
3. `createDrafts` + `updateDraft` + `getDraftById` persist and return `categoryIds` in `seo_article_drafts.category_ids_json`.
4. `publishArticleToWordPress` includes `categories: [12, 18]` in the POST JSON body to `/wp-json/wp/v2/posts` when `categoryIds: [12, 18]` is passed, and omits `categories` when empty.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cloudflare/test/writer-categories.test.ts`
Expected: FAIL (missing migration column / missing exports).

- [ ] **Step 3: Add migration `cloudflare/migrations/0007_writer_categories.sql` and register in `d1-sqlite.ts`**

```sql
ALTER TABLE seo_article_drafts ADD COLUMN category_ids_json TEXT NOT NULL DEFAULT '[]';
```

Add `'0007_writer_categories.sql'` to the migration list in `cloudflare/test/helpers/d1-sqlite.ts`.

- [ ] **Step 4: Implement `listWordPressCategories` and `categories` publish payload in `cloudflare/src/seo/wp-publisher.ts`**

- Add `warnings?: string[]` to `GeneratedArticle`.
- Add `categoryIds?: number[]` to `PublishArticleToWordPressParams`.
- Implement `export async function listWordPressCategories(creds: SiteWordPressCredentials): Promise<WpCategoryItem[]>` calling `/wp-json/wp/v2/categories?per_page=100&hide_empty=false` (25s timeout, Basic Auth, filter valid positive IDs, sort by name).
- In `publishArticleToWordPress`, when `params.categoryIds` has valid positive integers, set `postBody.categories = validCategoryIds`.

- [ ] **Step 5: Add `GET /sites/:siteId/wordpress/categories` in `cloudflare/src/seo/routes/sites.ts`**

Mirror `GET /sites/:siteId/woocommerce/categories`: validate `siteId`, check active site, load `getSiteWordPressCredentials(context.env, siteId)` (400 Vietnamese error if not connected), return `context.json({ categories })`.

- [ ] **Step 6: Wire `categoryIds` and `warnings` through `writer/{types,mappers,service,routes,publish}.ts`**

- Add `category_ids_json?: string | null` to `DraftDbRow`, select `d.category_ids_json` in `DRAFT_SELECT_COLUMNS`.
- Add `categoryIds: number[]` to `SeoDraftListItem`, `categoryIds?: unknown` to `CreateDraftsInput`, `UpdateDraftInput`, `RegenerateDraftInput`.
- Implement `parseCategoryIdsInput` in `writer/mappers.ts` (dedupe positive integers, max 10 categories) and preserve `warnings: string[]` in `parseArticleJson`.
- Persist `category_ids_json` in `createDrafts`, `updateDraft`, and `regenerateDraft`; forward `body.categoryIds` in `writer/routes.ts`; pass `categoryIds: lockedDraft.categoryIds` in `writer/publish.ts`.

- [ ] **Step 7: Run tests and verify pass**

Run: `npx vitest run cloudflare/test/writer-categories.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add cloudflare/migrations/0007_writer_categories.sql cloudflare/test/helpers/d1-sqlite.ts cloudflare/src/seo/wp-publisher.ts cloudflare/src/seo/routes/sites.ts cloudflare/src/writer/ cloudflare/test/writer-categories.test.ts
git commit -m "feat(writer): add WordPress categories API, D1 storage, and publish wiring"
```

---

### Task 2: Relevance-Filtered Link Discovery & Clean Fallback Block (No TOC Pollution)

**Files:**
- Modify: `cloudflare/src/products/link-discovery.ts:144-180`
- Modify: `cloudflare/src/seo/wp-publisher.ts:129-176`
- Modify: `cloudflare/src/writer/workflow.ts:168-176`
- Test: `cloudflare/test/writer-link-discovery.test.ts`

**Interfaces:**
- Consumes: `tokenizeVietnameseForMatch` from `cloudflare/src/products/media.ts`, `stripEditorialPlaceholders` from `cloudflare/src/products/workflow-sanitize.ts`
- Produces:
  - `discoverVerifiedProductLinks` (same signature, relevance-filtered when `categoryIds` is empty)
  - `renderGeneratedArticleHtml` (same signature, `<p><strong>` fallback block before FAQ only when internal links < `Math.min(2, internalLinks.length)`)

- [ ] **Step 1: Write failing tests in `cloudflare/test/writer-link-discovery.test.ts`**

Test cases to assert:
1. Calling `discoverVerifiedProductLinks` with `productName: "mua Rapido R6S cũ"` and NO `categoryIds`:
   - Sends `&search=` query to `/wp-json/wc/v3/products`.
   - Excludes unrelated product `"Nồi Chiên Hơi Nước 2GOOD S200 - AeroCore Dynamics 32L"` even if mocked in WC response.
   - Keeps relevant product `"Robot hút bụi lau nhà Rapido R6S"`.
2. `renderGeneratedArticleHtml` when body already contains 2+ internal links from `options.internalLinks` does **NOT** append any `Xem thêm` / `Tham khảo thêm` block.
3. `renderGeneratedArticleHtml` when body contains 0 internal links appends at most 3 links wrapped in `<p><strong>Tham khảo thêm tại iHome Store:</strong></p><ul>...</ul>` placed **before** `<h2>Câu hỏi thường gặp</h2>` and **never** creates an `<h2>Xem thêm...</h2>` tag.
4. Running `ensureRankMathTocBlock(renderGeneratedArticleHtml(...))` produces a TOC that does **NOT** contain `Xem thêm` or `Tham khảo thêm`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cloudflare/test/writer-link-discovery.test.ts`
Expected: FAIL.

- [ ] **Step 3: Fix WC product discovery in `cloudflare/src/products/link-discovery.ts`**

In Step 2 (lines 144–180):
- When `categoryIds.length === 0`:
  - Build `searchTokens = tokenizeVietnameseForMatch(params.productName)` (strip generic Vietnamese stop-words like `mua`, `cu`, `moi`, `gia`, `tot`, `kinh`, `nghiem`, `cach`, `chon`, `danh`, `gia`, `review`, `huong`, `dan`, `kiem`, `tra`).
  - If `searchTokens.length === 0`, skip Step 2 (do not fetch random products).
  - Pass `&search=${encodeURIComponent(searchTokens.slice(0, 4).join(' '))}` to `/wp-json/wc/v3/products?status=publish&per_page=6`.
  - For each returned product, tokenize `prodName` with `tokenizeVietnameseForMatch` and require at least 1 overlapping token with `searchTokens` before calling `addInternal(...)`.

- [ ] **Step 4: Fix fallback links block in `cloudflare/src/seo/wp-publisher.ts` and strip placeholders in `writer/workflow.ts`**

In `renderGeneratedArticleHtml`:
- Count how many unique URLs from `options.internalLinks` already appear in `content`.
- Only if `presentCount < Math.min(2, internalLinks.length)`:
  - Pick up to `3` missing links (prioritizing non-duplicate URLs).
  - Render `<p><strong>Tham khảo thêm tại ${escapeHtml(brandName || 'cửa hàng')}:</strong></p>\n<ul>${linksHtml}</ul>` (no `<h2>`).
  - Insert before `<h2>Câu hỏi thường gặp</h2>` if present, otherwise append at end.
- In `cloudflare/src/writer/workflow.ts` (`renderWithInfrastructure`), wrap `baseHtml` with `stripEditorialPlaceholders(...)` before `ensureBlogExternalLink` and `ensureRankMathTocBlock`.

- [ ] **Step 5: Run tests and verify pass**

Run: `npx vitest run cloudflare/test/writer-link-discovery.test.ts cloudflare/test/writer.test.ts`
Expected: PASS (update any legacy assertion in existing tests expecting `<h2>Xem thêm` if present).

- [ ] **Step 6: Commit**

```bash
git add cloudflare/src/products/link-discovery.ts cloudflare/src/seo/wp-publisher.ts cloudflare/src/writer/workflow.ts cloudflare/test/writer-link-discovery.test.ts
git commit -m "fix(writer): filter unrelated WC links and keep related links out of Rank Math TOC"
```

---

### Task 3: Blog SEO Audit Hardening, Anti-AI-Smell Guardrails & Warnings Persistence

**Files:**
- Modify: `cloudflare/src/skills/compiler.ts:98-115`
- Modify: `cloudflare/src/writer/workflow-sanitize.ts:9-31,121-221`
- Modify: `cloudflare/src/writer/workflow.ts:181-209`
- Test: `cloudflare/test/writer-audit.test.ts`

**Interfaces:**
- Produces:
  - `BlogSeoAuditIssue['code']` adds `'TITLE_MISSING_NUMBER'`
  - `auditGeneratedBlogSeo` detects repeated LLM hedging phrases (`>= 3` occurrences) under `'PASSIVE_SELLER_TONE'` and missing number in guide/checklist titles under `'TITLE_MISSING_NUMBER'`
  - `SeoDraftWorkflow` persists post-repair audit issues to `article.warnings`

- [ ] **Step 1: Write failing tests in `cloudflare/test/writer-audit.test.ts`**

Test cases to assert:
1. `auditGeneratedBlogSeo` flags `TITLE_MISSING_NUMBER` when `keyword` or `seoTitle` is a checklist/guide/experience topic (e.g. `"mua Rapido R6S cũ"`, `seoTitle: "Mua Rapido R6S cũ: Checklist kiểm tra trước khi trả tiền"`) and `seoTitle` contains no standalone number (digits like `5`, `7`, `2026` — excluding model codes like `R6S`).
2. `auditGeneratedBlogSeo` passes `TITLE_MISSING_NUMBER` when `seoTitle` is `"Mua Rapido R6S cũ: 5 bước kiểm tra trước khi trả tiền"`.
3. `auditGeneratedBlogSeo` flags `PASSIVE_SELLER_TONE` when body contains ≥ 3 LLM hedging phrases (`"nếu còn đọc được"`, `"nếu giấy tờ có ghi"`, `"nếu ứng dụng hiển thị"`, `"theo hướng dẫn sử dụng"`), and passes when ≤ 2.
4. `compileArticleWritingPrompt` system prompt explicitly forbids repeating intro summary bullets in `conclusion` before FAQ and forbids excessive hedging phrases.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cloudflare/test/writer-audit.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `compileArticleWritingPrompt` in `cloudflare/src/skills/compiler.ts`**

- In item `6` (anti-AI-smell): add explicit ban on repetitive cautious hedging (*"nếu còn đọc được"*, *"nếu giấy tờ có ghi"*, *"nếu ứng dụng hiển thị"*, *"theo hướng dẫn sử dụng"*, *"chỉ đáng cân nhắc khi"*).
- Add item `8` for `conclusion`: limit `conclusion` to 2–3 concise decision/CTA sentences; forbid recapping bullets already covered in `introduction` or `sections` right before `faq`.

- [ ] **Step 4: Harden `auditGeneratedBlogSeo` in `cloudflare/src/writer/workflow-sanitize.ts`**

- Add `'TITLE_MISSING_NUMBER'` to `BlogSeoAuditIssue['code']`.
- Check `GUIDE_TITLE_INTENT_RE = /(?:kinh\s*nghiệm|hướng\s*dẫn|checklist|kiểm\s*tra|cách\s|lưu\s*ý|tiêu\s*chí|bước|top\s|so\s*sánh)/iu` against `${article.focusKeyword} ${article.seoTitle}`; if matched, verify standalone number via `/(?:^|[\s:,\-–])\d+(?=$|[\s:,\-–])/`.
- Add `HEDGING_PHRASE_RE = /(?:nếu\s+còn\s+đọc\s+được|nếu\s+giấy\s+tờ\s+có\s+ghi|nếu\s+ứng\s+dụng\s+hiển\s+thị|theo\s+hướng\s+dẫn\s+sử\s+dụng|là\s+dấu\s+hiệu\s+hữu\s+ích|chỉ\s+đáng\s+cân\s+nhắc\s+khi)/giu`; trigger `PASSIVE_SELLER_TONE` if hedging matches `>= 3`.

- [ ] **Step 5: Persist `warnings` after repair in `cloudflare/src/writer/workflow.ts`**

Mirror `products/workflow.ts:214-229`:
- Run `finalAudit = auditGeneratedBlogSeo(...)` after repair succeeds; if `!finalAudit.passed`, set `article = { ...article, warnings: [...(bundle.warnings ?? []), ...finalAudit.issues.map((i) => \`Kiểm tra SEO: \${i.message}\`)] }`.
- In the `catch` block of repair, preserve `initialAudit.issues` as `article.warnings` instead of swallowing silently.

- [ ] **Step 6: Run tests and verify pass**

Run: `npx vitest run cloudflare/test/writer-audit.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add cloudflare/src/skills/compiler.ts cloudflare/src/writer/workflow-sanitize.ts cloudflare/src/writer/workflow.ts cloudflare/test/writer-audit.test.ts
git commit -m "feat(writer): harden blog SEO audit, anti-hedging rules, and warnings persistence"
```

---

### Task 4: Rank Math Image ALT Guarantee & Even Inline Image Distribution

**Files:**
- Modify: `cloudflare/src/writer/workflow-sanitize.ts:336-543`
- Modify: `cloudflare/src/writer/workflow.ts:221-235`
- Test: `cloudflare/test/writer-media.test.ts`

**Interfaces:**
- Produces:
  - `validateSelectedMedia` (exported for direct unit testing) accepts `maxInlineImages?: number` and guarantees ≥ 1 inline image ALT contains `focusKeyword` (NFC, case-insensitive, ≤ 125 chars).
  - `selectMediaForArticle` accepts optional `wordCount?: number` and passes `maxInlineImages = wordCount >= 1800 ? 4 : 3`.
  - `injectInlineImagesIntoHtml` distributes unmatched fallback images evenly across eligible non-FAQ H2 headings.

- [ ] **Step 1: Write failing tests in `cloudflare/test/writer-media.test.ts`**

Test cases to assert:
1. `validateSelectedMedia` with 2 inline images whose ALTs lack `"mua Rapido R6S cũ"` rewrites the first image's ALT to include `"mua Rapido R6S cũ"` (≤ 125 chars) while leaving the second ALT unchanged.
2. `validateSelectedMedia` leaves ALTs untouched when at least one already contains `"mua Rapido R6S cũ"` (case-insensitive NFC).
3. `validateSelectedMedia` respects `maxInlineImages: 4` (allows 4 images) vs default `3`.
4. `injectInlineImagesIntoHtml` with 5 eligible H2s + 1 FAQ H2 and 2 images whose `heading` does not match any H2 places them at spaced H2 indices (e.g. H2 #1 and H2 #3, NOT H2 #1 and H2 #2) and never inside FAQ.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cloudflare/test/writer-media.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement ALT guarantee, dynamic image cap, and even H2 spacing in `cloudflare/src/writer/workflow-sanitize.ts`**

- Export `validateSelectedMedia(raw, candidates, fallbackAlt, options?: { focusKeyword?: string; maxInlineImages?: number })`.
- After building `inlineImages`, if `focusKeyword` is non-empty and no item's `alt.normalize('NFC').toLowerCase()` includes `focusKeyword.normalize('NFC').toLowerCase()`, update `inlineImages[0].alt` to `${focusKeyword} - ${inlineImages[0].alt}`.slice(0, 125) (trimming trailing punctuation cleanly).
- Update `selectMediaForArticle` prompt: explicitly require **at least 1 inline image ALT to naturally contain `focusKeyword`** and request `2–${maxInlineImages}` images spread across distinct H2s.
- In `injectInlineImagesIntoHtml`: collect eligible H2 matches (excluding `câu hỏi thường gặp|faq|xem thêm|tham khảo thêm`); for unmatched images, pick target slot index `Math.floor((unmatchedIdx * eligible.length) / totalUnmatched)` (falling back to next unused eligible H2 if occupied).
- In `cloudflare/src/writer/workflow.ts`, pass `wordCount: initialAudit.wordCount` into `selectMediaForArticle`.

- [ ] **Step 4: Run tests and verify pass**

Run: `npx vitest run cloudflare/test/writer-media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/writer/workflow-sanitize.ts cloudflare/src/writer/workflow.ts cloudflare/test/writer-media.test.ts
git commit -m "feat(writer): guarantee focus keyword in image ALT and evenly space inline images"
```

---

### Task 5: WooCommerce Product Grounding, Auto-Category Resolution & Serper Brand Fallback

**Files:**
- Modify: `cloudflare/src/writer/workflow-prompts.ts:1-160`
- Modify: `cloudflare/src/writer/workflow.ts:130-165,244-278`
- Test: `cloudflare/test/writer-grounding.test.ts`

**Interfaces:**
- Consumes: `listWordPressCategories` (Task 1), `detectOfficialBrandLinkFromSerper` from `cloudflare/src/products/workflow-prompts.ts`, `tokenizeVietnameseForMatch` from `cloudflare/src/products/media.ts`
- Produces:
  - `WooProductGrounding { name: string; permalink: string; regularPrice: string; salePrice: string; shortDescription: string; attributes: Array<{ name: string; value: string }> }`
  - `fetchWooProductGrounding(wcCredentials: SiteWooCommerceCredentials | null, keyword: string): Promise<WooProductGrounding | null>` exported from `cloudflare/src/writer/workflow-prompts.ts`
  - `resolveAutoBlogCategoryIds(categories: WpCategoryItem[], keyword: string, h1: string): number[]` exported from `cloudflare/src/writer/workflow-prompts.ts`

- [ ] **Step 1: Write failing tests in `cloudflare/test/writer-grounding.test.ts`**

Test cases to assert:
1. `fetchWooProductGrounding(null, "mua Rapido R6S cũ")` returns `null` without making any `fetch` call.
2. `fetchWooProductGrounding(creds, "mua Rapido R6S cũ")` searches WC, skips unrelated product `"Nồi Chiên Hơi Nước 2GOOD S200"`, returns structured `{ name, regularPrice, salePrice, shortDescription, attributes, permalink }` for `"Robot hút bụi lau nhà Rapido R6S"`.
3. `buildWriterUserContent` includes a `THÔNG TIN SẢN PHẨM THỰC TẾ TẠI SHOP` block when `productGrounding` is provided.
4. `resolveAutoBlogCategoryIds` given `[{ id: 1, name: "Kinh nghiệm về camera an ninh", ... }, { id: 15, name: "Kinh nghiệm robot hút bụi", ... }]` and keyword `"mua Rapido R6S cũ"` + `h1: "Kinh nghiệm mua robot hút bụi Rapido R6S cũ"` selects `[15]` (never `[1]`). When no category matches by token, returns `[]` (never silently forces `id: 1`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run cloudflare/test/writer-grounding.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `fetchWooProductGrounding`, `resolveAutoBlogCategoryIds`, and prompt block in `cloudflare/src/writer/workflow-prompts.ts`**

- `fetchWooProductGrounding`: extract meaningful tokens from `keyword`, call `/wp-json/wc/v3/products?status=publish&search=...&per_page=3` (8s timeout), pick product with highest token overlap (`>= 1`, preferring model-code overlap like `r6s`), strip HTML from `short_description`, map `attributes` (`name` + joined `options`).
- `resolveAutoBlogCategoryIds`: filter out `id === 1` (and slug `uncategorized`), score remaining categories by normalized token overlap against `${keyword} ${h1}` (plus synonym hints: `robot|hut bui|lau nha|rapido|ecovacs|roborock|dreame` → `robot`, `camera` → `camera`, `noi chien|bep` → `gia dung`), return `[best.id]` if score > 0 else `[]`.
- Update `buildWriterUserContent` options to accept `productGrounding?: WooProductGrounding | null` and append `THÔNG TIN SẢN PHẨM THỰC TẾ TẠI SHOP (dùng số liệu thật này để phân tích chênh lệch giá máy mới/cũ và thông số thực tế, không bịa thông số ngoài nguồn): ...`.

- [ ] **Step 4: Wire grounding, Serper external brand fallback, and auto-category into `cloudflare/src/writer/workflow.ts`**

- Call `fetchWooProductGrounding(wcCredentials, draft.keyword)` alongside `fetchBlogSerperGrounding`.
- If `discovered.externalLinks.length === 0 && grounding.snippets.length > 0`, call `detectOfficialBrandLinkFromSerper` and push if found.
- If `draft.categoryIds.length === 0 && wpCredentials`, fetch `listWordPressCategories(wpCredentials)` (non-fatal try/catch), compute `resolvedCategoryIds = resolveAutoBlogCategoryIds(wpCategories, draft.keyword, article.h1)`, and persist `category_ids_json` in the `UPDATE seo_article_drafts ... SET status = 'READY'` statement.

- [ ] **Step 5: Run tests and verify pass**

Run: `npx vitest run cloudflare/test/writer-grounding.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add cloudflare/src/writer/workflow-prompts.ts cloudflare/src/writer/workflow.ts cloudflare/test/writer-grounding.test.ts
git commit -m "feat(writer): add WooCommerce product grounding and auto WordPress category resolution"
```

---

### Task 6: Frontend — WordPress Category Picker & SEO Warnings Banner on Writer Page

**Files:**
- Modify: `frontend/src/api/seo.api.ts`
- Modify: `frontend/src/api/writer.api.ts:36-181`
- Modify: `frontend/src/api/index.ts`
- Modify: `frontend/src/features/writer/useWriterPage.ts`
- Modify: `frontend/src/features/writer/WriterCreateCard.tsx`
- Modify: `frontend/src/features/writer/WriterPreviewPane.tsx`
- Modify: `frontend/src/features/writer/WriterPage.tsx`
- Modify: `frontend/src/features/writer/writer-helpers.ts`
- Test: `frontend/test/writer-categories.test.ts`

**Interfaces:**
- Consumes: `GET /api/automation/seo/sites/:siteId/wordpress/categories` (Task 1), `SeoDraftListItem.categoryIds` (Task 1), `GeneratedArticle.warnings` (Task 3)
- Produces:
  - `WpCategoryItem` type and `seoApi.listWordPressCategories(siteId)`
  - Pure helper `getCategoryPublishWarning(categoryIds: number[], categories: WpCategoryItem[]): string | null` in `frontend/src/features/writer/writer-helpers.ts`

- [ ] **Step 1: Write failing frontend unit tests in `frontend/test/writer-categories.test.ts`**

Test cases to assert:
1. `getCategoryPublishWarning([], categories)` returns Vietnamese warning prompting user to select a category.
2. `getCategoryPublishWarning([1], categories)` returns Vietnamese warning noting category `#1` is WordPress default.
3. `getCategoryPublishWarning([15], categories)` returns `null`.

- [ ] **Step 2: Run frontend test to verify it fails**

Run: `npm run test:frontend`
Expected: FAIL (`getCategoryPublishWarning` not exported).

- [ ] **Step 3: Update API types & client (`seo.api.ts`, `writer.api.ts`, `index.ts`)**

- Add `export interface WpCategoryItem { id: number; name: string; slug: string; parent: number; count: number }` and `listWordPressCategories: (siteId: number) => apiClient.get<{ categories: WpCategoryItem[] }>(\`/automation/seo/sites/${siteId}/wordpress/categories\`)`.
- Add `warnings?: string[]` to `GeneratedArticle` and `categoryIds: number[]` to `SeoDraftListItem` (`categoryIds?: number[]` on create/update/regenerate payloads).

- [ ] **Step 4: Implement `getCategoryPublishWarning` and wire WP categories + warnings UI**

- Add `getCategoryPublishWarning` in `frontend/src/features/writer/writer-helpers.ts`.
- In `useWriterPage.ts`: load WP categories for active connected site(s) using `async function loadCategories()` with `let active = true` cleanup (avoid synchronous `setState` in `useEffect` per Oxlint rule), cache by `siteId`, and expose `wpCategoriesBySite` + `loadingCategories`.
- In `WriterCreateCard.tsx`: add compact multi-select / badge-toggle WordPress category picker inside the options area (default empty = *"Tự động gợi ý theo từ khóa"*). Pass `categoryIds` in `onCreateDrafts`.
- In `WriterPreviewPane.tsx`:
  - Add WordPress category selector synced with `draft.categoryIds`, included in dirty check & `onSave` payload.
  - Display amber alert banner if `getCategoryPublishWarning(categoryIds, wpCategories)` is non-null.
  - Display amber SEO warnings card listing `draft.articleJson?.warnings` when non-empty (matching `ProductPreviewPane` style).

- [ ] **Step 5: Run frontend tests, lint, and build**

Run: `npm run test:frontend && npm run lint && npm run build`
Expected: PASS with 0 errors and 0 warnings.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/api/ frontend/src/features/writer/ frontend/test/writer-categories.test.ts
git commit -m "feat(frontend): add WordPress category picker and SEO warnings banner in Writer"
```

---

### Task 7: Repo Map Sync & Full Verification Gate

**Files:**
- Modify: `docs/REPO_MAP.md` (auto-generated)

- [ ] **Step 1: Regenerate `docs/REPO_MAP.md`**

Run: `npm run map`
Expected: `docs/REPO_MAP.md` includes `GET /api/automation/seo/sites/:siteId/wordpress/categories` and `0007_writer_categories.sql`.

- [ ] **Step 2: Run full repository verification suite**

Run: `npm test && npm run lint && npm run typecheck && npm run build`
Expected: All backend Vitest suites, frontend Node tests, `map:check`, Oxlint, TypeScript check, and Vite build pass with 0 errors.

- [ ] **Step 3: Commit `docs/REPO_MAP.md` (if changed)**

```bash
git add docs/REPO_MAP.md
git commit -m "chore: sync REPO_MAP.md for writer categories endpoint and migration"
```
