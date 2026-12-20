# AI-Friendly Codebase Refactor Implementation Plan (Approach B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` (or `superpowers:subagent-driven-development`) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Execution model note:** Designed specifically to be executed safely and deterministically by **Gemini Helium** — every file path, export contract, invariant, and verification command is explicit.

**Goal:** Refactor all 15 source files exceeding 800 lines across `cloudflare/src/` and `frontend/src/` into focused modules (target ≤ 300–450 lines each) AND unify `cloudflare/src/` into a consistent feature-folder + `lib/` architecture so future AI sessions consume minimal read quota with zero behavior change.

**Architecture:**
- Pure structural refactor (zero API contract changes, zero D1 schema changes, zero UI/UX changes).
- Every task preserves existing public exports via either clean re-exports (barrel/facade) or atomic import updates across `src/` and `test/`, ending with a green build/test/lint/map gate and a single commit.
- `scripts/gen-repo-map.mjs` is upgraded first (Task 1) to recursively follow nested Hono `.route(...)` mounts so splitting `seo/routes.ts` keeps `docs/REPO_MAP.md` 100% accurate.

**Tech Stack:** Cloudflare Workers (Hono 4, TS 5.7, Vitest + in-memory D1 SQLite), React 19, Vite 8, TS 7 (`verbatimModuleSyntax`, `erasableSyntaxOnly`), Tailwind CSS v4, Oxlint (`react/only-export-components`), Node 24 native test runner.

---

## Global Constraints (Non-Negotiable Invariants)

1. **Zero behavior change:** No API path, HTTP status, JSON response shape, D1 query semantics, or Vietnamese UI copy may change.
2. **Cloudflare Workflow replay safety:** In `products/workflow.ts`, `writer/workflow.ts`, `seo/workflow.ts`, and `jobs/execution.ts` (`SeoArticleWorkflow`), **NEVER rename any `step.do('<name>', ...)` or `step.sleep('<name>', ...)` string identifier**.
3. **Wrangler entry exports:** `cloudflare/src/index.ts` MUST keep exporting `{ SeoArticleWorkflow, SeoOptimizationRunWorkflow, SeoDraftWorkflow, WcProductWorkflow }` and `default worker` so `cloudflare/wrangler.jsonc` bindings remain valid.
4. **TypeScript 7 & Oxlint (`frontend/`):**
   - Always use `import type` for type-only imports (`verbatimModuleSyntax: true`).
   - Never use TS `enum` (`erasableSyntaxOnly: true`).
   - Never export non-component helpers/constants/hooks from `.tsx` files (`react/only-export-components`). Put them in `.ts` files.
   - `frontend/test/*.test.ts` runs natively on Node 24 — any module imported by `frontend/test/*.test.ts` must keep `.ts`-compatible relative imports (no bundler-only aliases).
5. **Repo map always in sync:** After any task that adds, deletes, or moves files, run `npm run map` before `npm test`.
6. **Standard verification gate (run at end of every task):**
   - Backend tasks: `npm run map && npm run test:backend && npm run test:map && npm run map:check && npm run typecheck`
   - Frontend tasks: `npm run map && npm run test:frontend && npm run map:check && npm run lint && npm run build`
   - Cross-cutting / final task: `npm test && npm run lint && npm run typecheck && npm run build`

## Review Focus (Failure Modes to Guard Against)

1. **Nested Hono routers dropped from `docs/REPO_MAP.md`:** Splitting `seo/routes.ts` into sub-routers without recursive mount traversal in `scripts/gen-repo-map.mjs` would silently erase 21 routes from the map → pinned by Task 1 unit test.
2. **Oxlint `react/only-export-components` failure:** Leaving helper functions or constants exported from newly split `.tsx` files breaks `npm run lint` → pinned by running `npm run lint` in every frontend task.
3. **Circular imports during service/mapper splits:** Moving shared types into `types.ts` (zero runtime imports from `service.ts`) prevents circular dependency bugs in Vitest/Wrangler.
4. **Broken relative imports in `cloudflare/test/*.test.ts` during Phase 4 root reorg:** Moving `cloudflare/src/{auth,db,http,ai-client,execution,scheduler,queue,integrations,zalo,routes/*}.ts` touches many test files → pinned by running full `npm run test:backend && npm run typecheck` after every Phase 4 task.
5. **Form draft reset / state drift in split React panes:** Splitting `ProductPreviewPane`, `ProductCreatePanel`, `WriterPreviewPane`, and `SeoSiteManagerSheet` into sub-components must keep state ownership and `key`-based reset semantics identical (no `useEffect` calling synchronous `setState`).

---

## Target Folder Structure (End State)

```text
cloudflare/src/
├── api.ts                        # Root Hono router mounting all domain routers
├── index.ts                      # Worker entry + Workflow class exports
├── lib/                          # Shared core infrastructure (no domain logic)
│   ├── ai-client.ts
│   ├── auth.ts
│   ├── db.ts
│   ├── http.ts
│   ├── safe-fetch.ts             # Extracted from products/wc-client.ts
│   ├── schedule.ts
│   └── types.ts
├── auth/
│   └── routes.ts                 # Moved from routes/auth.ts
├── users/
│   └── routes.ts                 # Moved from routes/users.ts
├── integrations/
│   ├── routes.ts                 # Moved from routes/integrations.ts
│   ├── service.ts                # Moved from integrations.ts
│   ├── zalo.ts                   # Moved from zalo.ts
│   └── queue.ts                  # Moved from queue.ts
├── jobs/
│   ├── routes.ts                 # Moved from routes/jobs.ts
│   ├── execution.ts              # Moved from execution.ts (SeoArticleWorkflow)
│   └── scheduler.ts              # Moved from scheduler.ts
├── products/
│   ├── link-discovery.ts         # Extracted from wc-client.ts
│   ├── media.ts                  # Extracted from wc-client.ts
│   ├── pricing-parser.ts         # Extracted from pricing.ts
│   ├── pricing.ts
│   ├── publish.ts                # Extracted from service.ts
│   ├── routes.ts
│   ├── scraper.ts
│   ├── service-mappers.ts        # Extracted from service.ts
│   ├── service.ts
│   ├── types.ts
│   ├── wc-client.ts              # Pure WooCommerce REST client
│   ├── workflow-prompts.ts       # Extracted from workflow.ts
│   ├── workflow-sanitize.ts      # Extracted from workflow.ts
│   └── workflow.ts
├── writer/
│   ├── mappers.ts                # Extracted from service.ts
│   ├── publish.ts                # Extracted from service.ts
│   ├── routes.ts
│   ├── service.ts
│   ├── topic-suggestions.ts      # Extracted from service.ts
│   ├── types.ts                  # Extracted from service.ts
│   ├── workflow-prompts.ts       # Extracted from workflow.ts
│   ├── workflow-sanitize.ts      # Extracted from workflow.ts
│   └── workflow.ts
├── seo/
│   ├── routes/
│   │   ├── config.ts
│   │   ├── helpers.ts
│   │   ├── history.ts
│   │   ├── runs.ts
│   │   ├── sites.ts
│   │   └── tasks.ts
│   ├── routes.ts                 # Thin router mounting seo/routes/* + re-exports
│   ├── site-credentials.ts       # Extracted from sites.ts
│   ├── site-profile.ts           # Extracted from sites.ts
│   ├── sites.ts
│   ├── workflow-helpers.ts       # Extracted from workflow.ts
│   ├── workflow.ts
│   └── (existing ai.ts, apply.ts, gsc.ts, guardrails.ts, impact.ts, progress.ts, run-lock.ts, tracked-articles.ts, types.ts, wp-adapter.ts, wp-media.ts, wp-publisher.ts)
└── skills/
    ├── bindings.ts               # Extracted from service.ts
    ├── compiler.ts
    ├── import.ts                 # Extracted from service.ts
    ├── parser.ts
    ├── resolver.ts
    ├── routes.ts
    ├── service.ts
    ├── types.ts
    └── validators.ts             # Extracted from service.ts

frontend/src/
├── lib/
│   ├── content-helpers.ts        # Shared parseCommaKeywords, serializeCommaKeywords, countRoughWords
│   └── utils.ts
└── features/
    ├── products/
    │   ├── create/               # Sub-components of ProductCreatePanel
    │   ├── preview/              # Sub-components of ProductPreviewPane
    │   ├── product-constants.ts  # Extracted from useProductsPage.ts
    │   └── (existing page, list, dialog, helpers, hook)
    ├── writer/
    │   ├── preview/              # Sub-components of WriterPreviewPane
    │   ├── writer-constants.ts   # Extracted from useWriterPage.ts
    │   └── (existing page, create, list, dialogs, helpers, hook)
    └── seo/
        ├── site-manager/         # Sub-components of SeoSiteManagerSheet
        └── (existing dashboard, modals, tables, sheets, hook)
```

---

## Phase 0: Tooling Preparation

### Task 1: Support recursive nested Hono `.route(...)` in `scripts/gen-repo-map.mjs`

**Files:**
- Modify: `scripts/gen-repo-map.mjs:97-131`
- Test: `scripts/gen-repo-map.test.mjs`

**Interfaces:**
- Produces: `extractApiRoutes(rootDir)` (internal to `generateRepoMap`) recursively resolves `routerVar.route(subPrefix, childRouterVar)` to arbitrary depth (with a `visited` Set guard against cycles) and resolves both `${relImport}.ts` and `${relImport}/index.ts`.

- [ ] **Step 1: Inspect `scripts/gen-repo-map.test.mjs` and add a failing test for nested `.route()` mounting**
  Add a test case creating a temporary fixture directory with `cloudflare/src/api.ts` → `seo/routes.ts` → `seo/routes/sites.ts` where `seoRoutes.route('/sites', seoSiteRoutes)` mounts `GET /` and `POST /:siteId/wordpress`, asserting `generateRepoMap(tmpDir)` outputs `| GET | \`/api/automation/seo/sites\` | \`cloudflare/src/seo/routes/sites.ts\` |` and `| POST | \`/api/automation/seo/sites/:siteId/wordpress\` | \`cloudflare/src/seo/routes/sites.ts\` |`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npm run test:map`
  Expected: FAIL — nested routes missing from generated map.
- [ ] **Step 3: Implement recursive router resolution in `scripts/gen-repo-map.mjs`**
  Refactor `extractApiRoutes(rootDir)` into a recursive helper `extractMountedRoutes(rootDir, relFile, prefix, visited)`:
  - Extract direct routes in `relFile` using `extractHonoRoutes(source, prefix, relFile)`.
  - Parse `import { ... } from '...'` map for `relFile`.
  - Find all declared router names in `relFile` (`const <name> = new Hono...`) and match `<routerName>.route('<subPrefix>', <childVar>)`.
  - Resolve target file (`${relImport}.ts` or `${relImport}/index.ts`), join prefix via `joinRoutePath(prefix, subPrefix)`, and recurse if not in `visited`.
- [ ] **Step 4: Run tests and verify existing `docs/REPO_MAP.md` is unchanged**
  Run: `npm run test:map && npm run map:check`
  Expected: PASS, 0 diff in `docs/REPO_MAP.md`.
- [ ] **Step 5: Commit**
  ```bash
  git add scripts/gen-repo-map.mjs scripts/gen-repo-map.test.mjs
  git commit -m "chore(map): support recursive Hono sub-router discovery in gen-repo-map"
  ```

---

## Phase 1: `/products` Refactor (Backend & Frontend)

### Task 2: Extract `cloudflare/src/lib/safe-fetch.ts` and split `cloudflare/src/products/wc-client.ts` (1.315 lines)

**Files:**
- Create: `cloudflare/src/lib/safe-fetch.ts` (~250 lines)
- Create: `cloudflare/src/products/media.ts` (~430 lines)
- Create: `cloudflare/src/products/link-discovery.ts` (~270 lines)
- Modify: `cloudflare/src/products/wc-client.ts` (shrink to ~250 lines: pure WooCommerce REST client + re-exports for backward compatibility with tests)
- Test: `cloudflare/test/wc-client.test.ts`, `cloudflare/test/wc-products-routes.test.ts`, `cloudflare/test/wc-product-quality-gate.test.ts`

**Interfaces:**
- `cloudflare/src/lib/safe-fetch.ts` exports: `assertSafeExternalUrl(rawUrl: string): URL`, `fetchSafeExternalResponse(...)`, `SafeFetchOptions` (if exported).
- `cloudflare/src/products/media.ts` exports: `MAX_IMAGE_UPLOAD_BYTES`, `uploadImageToWordPressMedia(...)`, `stripImagePlaceholders(html: string): string`, `insertInlineImagesIntoHtml(...)`, `ensureDistinctImageAlts(...)`, and their param types.
- `cloudflare/src/products/link-discovery.ts` exports: `discoverVerifiedProductLinks(...)` and its param/result types.
- `cloudflare/src/products/wc-client.ts` keeps: `listWooCommerceCategories(...)`, `verifyWooCommerceConnection(...)`, `publishProductToWooCommerce(...)`, AND re-exports moved symbols from `../lib/safe-fetch`, `./media`, `./link-discovery` so no existing caller or test breaks.

- [ ] **Step 1: Move SSRF guard & safe fetch (`isBlockedIpv4`, `parseIpv6Hextets`, `isBlockedIpv6`, `assertSafeExternalUrl`, `fetchSafeExternalResponse`) into `cloudflare/src/lib/safe-fetch.ts`**
- [ ] **Step 2: Move WP media upload, inline image insertion, and alt-text helpers (`MAX_IMAGE_UPLOAD_BYTES`, `IMAGE_MIME_TO_EXT`, `decodeBase64ToBytes`, `uploadImageToWordPressMedia`, `stripImagePlaceholders`, `tokenizeVietnameseForMatch`, `insertInlineImagesIntoHtml`, `clampAltText`, `ensureDistinctImageAlts`) into `cloudflare/src/products/media.ts`** (importing `fetchSafeExternalResponse` from `../lib/safe-fetch`).
- [ ] **Step 3: Move `OFFICIAL_BRAND_HOMEPAGES`, `POLICY_OR_SERVICE_SLUG_RE`, `EXCLUDED_LEGAL_SLUG_RE`, `stripBasicHtml`, `discoverVerifiedProductLinks` into `cloudflare/src/products/link-discovery.ts`**.
- [ ] **Step 4: Trim `cloudflare/src/products/wc-client.ts`** to keep WooCommerce REST helpers (`buildBasicAuth`, `parseHttpSiteOrigin`, `listWooCommerceCategories`, `verifyWooCommerceConnection`, `formatWooPrice`, `publishProductToWooCommerce`) plus `export { ... } from '../lib/safe-fetch'`, `./media`, `./link-discovery`.
- [ ] **Step 5: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: All tests PASS, `wc-client.ts` ≤ 300 lines.
- [ ] **Step 6: Commit**
  ```bash
  git add cloudflare/src/lib/safe-fetch.ts cloudflare/src/products/wc-client.ts cloudflare/src/products/media.ts cloudflare/src/products/link-discovery.ts docs/REPO_MAP.md
  git commit -m "refactor(products): split wc-client into safe-fetch, media, and link-discovery"
  ```

### Task 3: Split `cloudflare/src/products/pricing.ts` (839 lines)

**Files:**
- Create: `cloudflare/src/products/pricing-parser.ts` (~350 lines)
- Modify: `cloudflare/src/products/pricing.ts` (shrink to ~450 lines)
- Test: `cloudflare/test/wc-scraper-pricing.test.ts`

**Interfaces:**
- `cloudflare/src/products/pricing-parser.ts` exports: `PriceExtractionSource`, `ExtractedProductPrice`, `parseVndPrice(raw: unknown): number | null`, `extractPriceFromProductHtml(html: string): ExtractedProductPrice | null`, `extractVndPriceFromSnippet(text: string): { price: number; rawPrice: string } | null`.
- `cloudflare/src/products/pricing.ts` re-exports those types/functions and keeps Serper search, domain/keyword heuristics, and `searchGoogleShoppingPrices(...)`.

- [ ] **Step 1: Move pure price parsing & HTML/JSON-LD/meta/snippet extraction functions + types into `cloudflare/src/products/pricing-parser.ts`**.
- [ ] **Step 2: Update `cloudflare/src/products/pricing.ts`** to import and re-export from `./pricing-parser`, keeping `searchGoogleShoppingPrices` and retailer heuristics.
- [ ] **Step 3: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 4: Commit**
  ```bash
  git add cloudflare/src/products/pricing.ts cloudflare/src/products/pricing-parser.ts docs/REPO_MAP.md
  git commit -m "refactor(products): extract HTML and VND price parser from pricing.ts"
  ```

### Task 4: Split `cloudflare/src/products/service.ts` (1.272 lines)

**Files:**
- Create: `cloudflare/src/products/service-mappers.ts` (~380 lines)
- Create: `cloudflare/src/products/publish.ts` (~320 lines)
- Modify: `cloudflare/src/products/service.ts` (shrink to ~480 lines)
- Test: `cloudflare/test/wc-products-routes.test.ts`

**Interfaces:**
- `cloudflare/src/products/service-mappers.ts` exports: `PRODUCT_DRAFT_SELECT_COLUMNS`, `ProductDraftDbRow`, `parsePositiveIntParam`, `parseProductDraftStatusFilter`, input validators/normalizers (`normalizeManualSlug`, `parseOptionalPrice`, `assertValidPrices`, `parseOptionalString`, `parseStockStatus`, specs/images/categories/skillOverride parsers), and row mappers (`mapProductDraftRowToSummary`, `mapProductDraftRowToDetail`).
- `cloudflare/src/products/publish.ts` exports: `publishProductDraft(...)`.
- `cloudflare/src/products/service.ts` keeps CRUD + regenerate (`listProductDrafts`, `getProductDraftById`, `createProductDraft`, `updateProductDraft`, `regenerateProductDraft`, `deleteProductDraft`) and re-exports `publishProductDraft`, `parsePositiveIntParam`, `parseProductDraftStatusFilter`, and mappers.

- [ ] **Step 1: Move constants, DB row interface, input parsers/validators, and row-to-DTO mappers into `cloudflare/src/products/service-mappers.ts`**.
- [ ] **Step 2: Move `publishProductDraft` and its publish-specific helpers into `cloudflare/src/products/publish.ts`**.
- [ ] **Step 3: Slim `cloudflare/src/products/service.ts`** to import from `./service-mappers` and re-export `./publish` + parser/mapper exports.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add cloudflare/src/products/service.ts cloudflare/src/products/service-mappers.ts cloudflare/src/products/publish.ts docs/REPO_MAP.md
  git commit -m "refactor(products): split service into mappers, publish, and CRUD"
  ```

### Task 5: Split `cloudflare/src/products/workflow.ts` (1.316 lines)

**Files:**
- Create: `cloudflare/src/products/workflow-sanitize.ts` (~350 lines)
- Create: `cloudflare/src/products/workflow-prompts.ts` (~400 lines)
- Modify: `cloudflare/src/products/workflow.ts` (shrink to ~450 lines)
- Test: `cloudflare/test/wc-product-quality-gate.test.ts`, `cloudflare/test/wc-products-routes.test.ts`

**Interfaces:**
- `workflow-sanitize.ts` exports: `stripEditorialPlaceholders(rawHtml: string): string`, HTML/URL sanitizers, spec/FAQ/link cleanup helpers, and AI JSON response normalizers.
- `workflow-prompts.ts` exports: system/user prompt builder functions for product generation and regeneration.
- `workflow.ts` exports: `WcProductWorkflow` (class) + re-exports any helper currently imported by tests (e.g., `stripEditorialPlaceholders`). **Preserve every `step.do(...)` step name verbatim.**

- [ ] **Step 1: Extract HTML sanitization, placeholder stripping, URL normalization, and AI output normalization helpers into `cloudflare/src/products/workflow-sanitize.ts`**.
- [ ] **Step 2: Extract prompt construction functions into `cloudflare/src/products/workflow-prompts.ts`**.
- [ ] **Step 3: Update `cloudflare/src/products/workflow.ts`** to import from both modules and re-export any test-consumed helpers. Double-check all `step.do('...')` strings are unchanged.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add cloudflare/src/products/workflow.ts cloudflare/src/products/workflow-sanitize.ts cloudflare/src/products/workflow-prompts.ts docs/REPO_MAP.md
  git commit -m "refactor(products): extract workflow prompts and sanitizers"
  ```

### Task 6: Extract shared `frontend/src/lib/content-helpers.ts` and split `frontend/src/features/products/useProductsPage.ts` (868 lines)

**Files:**
- Create: `frontend/src/lib/content-helpers.ts` (~60 lines)
- Create: `frontend/src/features/products/product-constants.ts` (~100 lines)
- Modify: `frontend/src/features/products/useProductsPage.ts` (shrink to ~450–550 lines, or split polling/mutations into `useProductDraftActions.ts` if still > 500 lines)
- Test: `frontend/test/product-helpers.test.ts`, `frontend/test/utils.test.ts`

**Interfaces:**
- `frontend/src/lib/content-helpers.ts` exports: `parseCommaKeywords(raw: string): string[]`, `serializeCommaKeywords(keywords: string[]): string`, `countRoughWords(html: string): number`, `formatPriceForInput(amount: number | null | undefined): string`.
- `frontend/src/features/products/product-constants.ts` exports: `ProductStatusFilter`, `PRODUCTS_POLL_INTERVAL_MS`, `PRODUCTS_LIST_LIMIT`, `PRODUCT_STOCK_STATUS_OPTIONS`, `PRODUCT_STATUS_META`, `PRODUCT_STATUS_FILTER_OPTIONS`, `isProductDraftInProgress`.
- `useProductsPage.ts` re-exports all constants/types from `./product-constants` so existing imports keep working.

- [ ] **Step 1: Create `frontend/src/lib/content-helpers.ts`** with the 4 shared pure functions (deduplicating `ProductPreviewPane.tsx`, `ProductCreatePanel.tsx`, and `WriterPreviewPane.tsx`).
- [ ] **Step 2: Move constants, status metadata, and `isProductDraftInProgress` into `frontend/src/features/products/product-constants.ts`**.
- [ ] **Step 3: If `useProductsPage.ts` remains > 500 lines after extracting constants and `toSummary`/`pickDefaultSiteId`/`extractHttpStatus` (move pure mappers into `product-helpers.ts`), extract CRUD/scrape/scan mutation handlers into `frontend/src/features/products/useProductMutations.ts`**.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:frontend && npm run map:check && npm run lint && npm run build`
  Expected: PASS with 0 Oxlint warnings/errors.
- [ ] **Step 5: Commit**
  ```bash
  git add frontend/src/lib/content-helpers.ts frontend/src/features/products/ docs/REPO_MAP.md
  git commit -m "refactor(frontend/products): extract content-helpers and product constants/mutations"
  ```

### Task 7: Split `ProductCreatePanel.tsx` (1.429 lines) and `ProductPreviewPane.tsx` (1.531 lines)

**Files:**
- Create: `frontend/src/features/products/create/ProductUrlScraperBox.tsx` (~220 lines)
- Create: `frontend/src/features/products/create/ProductPriceScannerBox.tsx` (~240 lines)
- Create: `frontend/src/features/products/create/ProductCreateImagesSection.tsx` (~280 lines)
- Create: `frontend/src/features/products/create/ProductCreateSpecsSection.tsx` (~200 lines)
- Create: `frontend/src/features/products/create/create-helpers.ts` (~90 lines — `LocalProductImage`, `SpecRow`, `makeLocalId`, `extractOwnDomain`, `readFileAsDataUrl`, `toPayloadImage`, constants)
- Modify: `frontend/src/features/products/ProductCreatePanel.tsx` (shrink to ~350 lines: form orchestration & layout)
- Create: `frontend/src/features/products/preview/ProductMetaStrip.tsx` (~80 lines)
- Create: `frontend/src/features/products/preview/ProductPricingStockSection.tsx` (~220 lines)
- Create: `frontend/src/features/products/preview/ProductSeoMetaSection.tsx` (~220 lines)
- Create: `frontend/src/features/products/preview/ProductPreviewImagesSection.tsx` (~260 lines)
- Create: `frontend/src/features/products/preview/ProductPreviewSpecsSection.tsx` (~200 lines)
- Create: `frontend/src/features/products/preview/ProductHtmlContentSection.tsx` (~240 lines)
- Create: `frontend/src/features/products/preview/preview-helpers.ts` (~80 lines — `EditableSpecRow`, `makeSpecRowId`, compare normalizers)
- Modify: `frontend/src/features/products/ProductPreviewPane.tsx` (shrink to ~350 lines: state/dirty tracking, action bar, composing preview sections)

**Interfaces:**
- `ProductCreatePanel` and `ProductPreviewPane` keep their exact existing exported prop types (`ProductCreatePanelProps`, `ProductPreviewPaneProps`) and component signatures.
- All pure helpers/types live in `.ts` files (`create-helpers.ts`, `preview-helpers.ts`, `../../lib/content-helpers.ts`) to satisfy `react/only-export-components`.

- [ ] **Step 1: Split `ProductCreatePanel.tsx` into `create/` sub-components + `create/create-helpers.ts`**, importing `formatPriceForInput` from `../../lib/content-helpers`.
- [ ] **Step 2: Run lint & build checkpoint**
  Run: `npm run lint && npm run build`
  Expected: PASS.
- [ ] **Step 3: Split `ProductPreviewPane.tsx` into `preview/` sub-components + `preview/preview-helpers.ts`**, importing `parseCommaKeywords`, `serializeCommaKeywords`, `countRoughWords`, `formatPriceForInput` from `../../lib/content-helpers`.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:frontend && npm run map:check && npm run lint && npm run build`
  Expected: PASS, every file in `features/products/` ≤ 450 lines.
- [ ] **Step 5: Commit**
  ```bash
  git add frontend/src/features/products/ docs/REPO_MAP.md
  git commit -m "refactor(frontend/products): decompose ProductCreatePanel and ProductPreviewPane"
  ```

---

## Phase 2: `/writer` Refactor (Backend & Frontend)

### Task 8: Split `cloudflare/src/writer/service.ts` (1.454 lines)

**Files:**
- Create: `cloudflare/src/writer/types.ts` (~180 lines)
- Create: `cloudflare/src/writer/mappers.ts` (~260 lines)
- Create: `cloudflare/src/writer/publish.ts` (~250 lines)
- Create: `cloudflare/src/writer/topic-suggestions.ts` (~280 lines)
- Modify: `cloudflare/src/writer/service.ts` (shrink to ~420 lines: CRUD + regenerate + re-exports)
- Test: `cloudflare/test/writer.test.ts`

**Interfaces:**
- `writer/types.ts` exports: `SeoDraftStatus`, `SEO_DRAFT_STATUSES`, `MAX_DRAFT_KEYWORDS`, `InternalLinkItem`, `SeoDraftListItem`, `SeoDraftDetail`, `CreateDraftItemInput`, `CreateDraftsInput`, `CreateDraftsResult`, `ListDraftsFilter`, `UpdateDraftInput`, `SuggestTopicsInput`, `SuggestedTopicItem`, `SuggestTopicsResult`, `RegenerateDraftInput`, `PublishDraftInput`, `DraftDbRow`.
- `writer/mappers.ts` exports: `DRAFT_SELECT_COLUMNS`, `parsePositiveIntParam`, `parseDraftStatusFilter`, input parsers, `mapDraftRowToListItem`, `mapDraftRowToDetail`.
- `writer/publish.ts` exports: `publishDraft(...)`.
- `writer/topic-suggestions.ts` exports: `listSiteMedia(...)`, `suggestTopics(...)` + dedup/Serper helpers.
- `writer/service.ts` re-exports all types and functions from `./types`, `./mappers`, `./publish`, `./topic-suggestions` so `writer/routes.ts` and `cloudflare/test/writer.test.ts` stay unbroken.

- [ ] **Step 1: Create `writer/types.ts`** with all interfaces/types/constants from lines 30–205 of `writer/service.ts`.
- [ ] **Step 2: Create `writer/mappers.ts`** with parsers and row mappers.
- [ ] **Step 3: Create `writer/publish.ts`** with `publishDraft`.
- [ ] **Step 4: Create `writer/topic-suggestions.ts`** with dedup helpers, `fetchTopicSerperHints`, `listSiteMedia`, `suggestTopics`.
- [ ] **Step 5: Slim `writer/service.ts`** to CRUD (`listDrafts`, `getDraftById`, `createDrafts`, `updateDraft`, `regenerateDraft`, `deleteDraft`) + re-exports.
- [ ] **Step 6: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 7: Commit**
  ```bash
  git add cloudflare/src/writer/ docs/REPO_MAP.md
  git commit -m "refactor(writer): split service into types, mappers, publish, and topic-suggestions"
  ```

### Task 9: Split `cloudflare/src/writer/workflow.ts` (952 lines)

**Files:**
- Create: `cloudflare/src/writer/workflow-prompts.ts` (~320 lines)
- Create: `cloudflare/src/writer/workflow-sanitize.ts` (~250 lines)
- Modify: `cloudflare/src/writer/workflow.ts` (shrink to ~380 lines)
- Test: `cloudflare/test/writer.test.ts`

**Interfaces:**
- `writer/workflow.ts` keeps `SeoDraftWorkflow` (preserving all `step.do(...)` step names verbatim!) and re-exports any helper imported by tests.

- [ ] **Step 1: Move prompt builders into `cloudflare/src/writer/workflow-prompts.ts`**.
- [ ] **Step 2: Move HTML/SEO normalization & sanitization helpers into `cloudflare/src/writer/workflow-sanitize.ts`**.
- [ ] **Step 3: Slim `cloudflare/src/writer/workflow.ts`** to workflow orchestration. Verify zero `step.do` step name changes.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add cloudflare/src/writer/ docs/REPO_MAP.md
  git commit -m "refactor(writer): extract workflow prompts and sanitizers"
  ```

### Task 10: Split `WriterPreviewPane.tsx` (1.043 lines) and `useWriterPage.ts` (687 lines)

**Files:**
- Create: `frontend/src/features/writer/writer-constants.ts` (~90 lines)
- Create: `frontend/src/features/writer/preview/DraftMetaStrip.tsx` (~80 lines)
- Create: `frontend/src/features/writer/preview/WriterSeoMetaSection.tsx` (~220 lines)
- Create: `frontend/src/features/writer/preview/WriterContentEditorSection.tsx` (~280 lines)
- Create: `frontend/src/features/writer/preview/WriterPublishControls.tsx` (~200 lines)
- Modify: `frontend/src/features/writer/WriterPreviewPane.tsx` (shrink to ~300 lines)
- Modify: `frontend/src/features/writer/useWriterPage.ts` (shrink to ~450 lines; extract constants + pure `toListItem`/`pickDefaultSiteId` into `writer-constants.ts` / `writer-helpers.ts`)
- Test: `frontend/test/writer-helpers.test.ts`

**Interfaces:**
- `WriterPreviewPane` and `useWriterPage` keep exact public exports and prop types.
- `WriterPreviewPane` imports `parseCommaKeywords`, `serializeCommaKeywords`, `countRoughWords` from `../../lib/content-helpers` (removing duplicate implementations).

- [ ] **Step 1: Extract constants/options/status meta into `writer-constants.ts`** and re-export from `useWriterPage.ts`.
- [ ] **Step 2: Decompose `WriterPreviewPane.tsx`** into `preview/` sub-components and switch to shared `../../lib/content-helpers`.
- [ ] **Step 3: Verify**
  Run: `npm run map && npm run test:frontend && npm run map:check && npm run lint && npm run build`
  Expected: PASS.
- [ ] **Step 4: Commit**
  ```bash
  git add frontend/src/features/writer/ docs/REPO_MAP.md
  git commit -m "refactor(frontend/writer): decompose WriterPreviewPane and extract constants"
  ```

---

## Phase 3: `/seo` & `/skills` Refactor (Backend & Frontend)

### Task 11: Split `cloudflare/src/seo/routes.ts` (1.248 lines) into sub-routers

**Files:**
- Create: `cloudflare/src/seo/routes/helpers.ts` (~260 lines — `ensureSeoJobForSite`, `ensurePrimarySeoJob`, `resolveTargetSite`, `siteScopeClause`, `findActiveRunForSiteRecord`, `assertSiteCanArchive`, `resolveWordPressAdapterForSiteId`, `syncRunTaskCounters`, `formatPrimaryConfigResponse`, `formatRunWithProgress`)
- Create: `cloudflare/src/seo/routes/sites.ts` (~250 lines — 7 `/sites*` endpoints)
- Create: `cloudflare/src/seo/routes/config.ts` (~120 lines — 2 `/config` endpoints)
- Create: `cloudflare/src/seo/routes/runs.ts` (~240 lines — `/overview`, `/runs`, `/runs/:id`, `/runs/:id/cancel`)
- Create: `cloudflare/src/seo/routes/tasks.ts` (~200 lines — `/tasks/:id/{logs,approve,retry,reject}`)
- Create: `cloudflare/src/seo/routes/history.ts` (~180 lines — `/history`, `/history/:id/rollback`, `/tracked-articles`)
- Modify: `cloudflare/src/seo/routes.ts` (shrink to ~40 lines: mount sub-routers via `seoRoutes.route('/', ...)` + re-export `ensureSeoJobForSite`, `ensurePrimarySeoJob`)
- Test: `cloudflare/test/seo-routes.test.ts`, `cloudflare/test/seo-progress-routes.test.ts`

**Interfaces:**
- `cloudflare/src/seo/routes.ts` keeps exporting `seoRoutes`, `ensureSeoJobForSite`, `ensurePrimarySeoJob`.
- All 21 `/api/automation/seo/*` endpoints keep exact HTTP methods, paths, and responses, and appear in `docs/REPO_MAP.md` pointing to their respective `cloudflare/src/seo/routes/*.ts` files (verified by Task 1's recursive map generator).

- [ ] **Step 1: Move shared route helpers (`ensureSeoJobForSite`, `ensurePrimarySeoJob`, formatters, site resolvers) into `cloudflare/src/seo/routes/helpers.ts`**.
- [ ] **Step 2: Create the 5 sub-router files (`sites.ts`, `config.ts`, `runs.ts`, `tasks.ts`, `history.ts`)**, each creating a `new Hono<AppEnv>()` and registering its route group.
- [ ] **Step 3: Slim `cloudflare/src/seo/routes.ts`** to mount all 5 sub-routers (`seoRoutes.route('/', seoSiteRoutes)`, etc.) and re-export `ensureSeoJobForSite`, `ensurePrimarySeoJob`.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:backend && npm run test:map && npm run map:check && npm run typecheck`
  Check `docs/REPO_MAP.md`: verify all 21 `/api/automation/seo/*` routes are still present!
- [ ] **Step 5: Commit**
  ```bash
  git add cloudflare/src/seo/routes.ts cloudflare/src/seo/routes/ docs/REPO_MAP.md
  git commit -m "refactor(seo): split routes.ts into domain sub-routers"
  ```

### Task 12: Split `cloudflare/src/seo/workflow.ts` (1.052 lines) and `cloudflare/src/seo/sites.ts` (860 lines)

**Files:**
- Create: `cloudflare/src/seo/workflow-helpers.ts` (~420 lines — pure scoring, URL selection, diff/snapshot helpers, log/task state helpers)
- Modify: `cloudflare/src/seo/workflow.ts` (shrink to ~500 lines — `SeoOptimizationRunWorkflow` orchestration; preserve all `step.do` / `step.sleep` names verbatim!)
- Create: `cloudflare/src/seo/site-profile.ts` (~280 lines — URL/domain/slug normalization, `parseBrandProfile`, `mergeDefinedBrandProfile`, `mapSiteRow`, `mapSiteConstraintError`)
- Create: `cloudflare/src/seo/site-credentials.ts` (~220 lines — `saveSiteWordPressCredentials`, `getSiteWordPressCredentials`, `saveSiteWooCommerceCredentials`, `getSiteWooCommerceCredentials`, `syncSiteGscJobs`)
- Modify: `cloudflare/src/seo/sites.ts` (shrink to ~350 lines — CRUD `listSeoSites`, `getSeoSiteById`, `resolveSeoSite`, `ensureDefaultSeoSite`, `createSeoSite`, `updateSeoSite` + re-exports from `./site-profile` and `./site-credentials`)
- Test: `cloudflare/test/workflow.test.ts`, `cloudflare/test/sites.test.ts`, `cloudflare/test/migration-multi-site.test.ts`

- [ ] **Step 1: Extract pure/DB helper functions from `seo/workflow.ts` into `seo/workflow-helpers.ts`**. Verify zero `step.do` / `step.sleep` name changes.
- [ ] **Step 2: Extract profile/normalizer helpers into `seo/site-profile.ts` and WP/WC credentials + GSC job sync into `seo/site-credentials.ts`**. Re-export them from `seo/sites.ts`.
- [ ] **Step 3: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 4: Commit**
  ```bash
  git add cloudflare/src/seo/ docs/REPO_MAP.md
  git commit -m "refactor(seo): extract workflow-helpers, site-profile, and site-credentials"
  ```

### Task 13: Split `cloudflare/src/skills/service.ts` (1.113 lines)

**Files:**
- Create: `cloudflare/src/skills/validators.ts` (~200 lines — `parseSkillScope`, `parseSkillTaskType`, `parseSkillTaskTypes`, `parseConflictStrategy`, `parsePositiveInt`, optional parsers, `mapSkillRow`, `mapSkillConstraintError`)
- Create: `cloudflare/src/skills/bindings.ts` (~260 lines — `loadBindingsBySkillIds`, `getNextSortOrderForTask`, `syncSkillTaskBindings`, `reorderTaskSkills`, `previewTaskPrompt`)
- Create: `cloudflare/src/skills/import.ts` (~250 lines — `importSkills`, `findSkillByScopeSlug`, `findAvailableSkillSlug`)
- Modify: `cloudflare/src/skills/service.ts` (shrink to ~350 lines — `listSkills`, `getSkillById`, `createSkill`, `updateSkill`, `deleteSkill` + re-exports)
- Test: `cloudflare/test/skills-engine.test.ts`, `cloudflare/test/skills-routes.test.ts`, `cloudflare/test/skills-pack.test.ts`

- [ ] **Step 1: Move validators/mappers to `skills/validators.ts`**.
- [ ] **Step 2: Move task bindings, reorder, and prompt preview to `skills/bindings.ts`**.
- [ ] **Step 3: Move batch import & slug resolution to `skills/import.ts`**.
- [ ] **Step 4: Slim `skills/service.ts` and re-export all public functions/validators**.
- [ ] **Step 5: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add cloudflare/src/skills/ docs/REPO_MAP.md
  git commit -m "refactor(skills): split service into validators, bindings, import, and CRUD"
  ```

### Task 14: Split `frontend/src/features/seo/SeoSiteManagerSheet.tsx` (933 lines)

**Files:**
- Create: `frontend/src/features/seo/site-manager/site-form-state.ts` (~90 lines — `SiteFormState`, `POST_TYPE_OPTIONS`, `createInitialFormState`, `parseListInput`)
- Create: `frontend/src/features/seo/site-manager/SiteBasicFields.tsx` (~220 lines)
- Create: `frontend/src/features/seo/site-manager/SiteBrandProfileFields.tsx` (~240 lines)
- Create: `frontend/src/features/seo/site-manager/SiteCredentialsFields.tsx` (~240 lines — WordPress + WooCommerce + GSC)
- Modify: `frontend/src/features/seo/SeoSiteManagerSheet.tsx` (shrink to ~220 lines)

- [ ] **Step 1: Move `SiteFormState`, `POST_TYPE_OPTIONS`, `createInitialFormState`, `parseListInput` into `site-manager/site-form-state.ts`**.
- [ ] **Step 2: Split form sections into `SiteBasicFields.tsx`, `SiteBrandProfileFields.tsx`, and `SiteCredentialsFields.tsx`**.
- [ ] **Step 3: Slim `SeoSiteManagerSheet.tsx`** to sheet wrapper + form submit orchestration.
- [ ] **Step 4: Verify**
  Run: `npm run map && npm run test:frontend && npm run map:check && npm run lint && npm run build`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add frontend/src/features/seo/ docs/REPO_MAP.md
  git commit -m "refactor(frontend/seo): decompose SeoSiteManagerSheet into section components"
  ```

---

## Phase 4: Backend Root Reorganization (Approach B)

> **Important for Helium:** In Phase 4, move files in small logical batches, update imports across `cloudflare/src/` and `cloudflare/test/` immediately, and run the full backend test + typecheck gate after every single task. Do NOT leave stale duplicate files at the old paths.

### Task 15: Move shared core utilities to `cloudflare/src/lib/`

**Files:**
- Move: `cloudflare/src/ai-client.ts` → `cloudflare/src/lib/ai-client.ts`
- Move: `cloudflare/src/auth.ts` → `cloudflare/src/lib/auth.ts`
- Move: `cloudflare/src/db.ts` → `cloudflare/src/lib/db.ts`
- Move: `cloudflare/src/http.ts` → `cloudflare/src/lib/http.ts`
- Move: `cloudflare/src/schedule.ts` → `cloudflare/src/lib/schedule.ts`
- Move: `cloudflare/src/types.ts` → `cloudflare/src/lib/types.ts`
- Modify: All relative imports in `cloudflare/src/**` and `cloudflare/test/**` referencing those 6 files.

- [ ] **Step 1: Move the 6 core files into `cloudflare/src/lib/`** (`git mv`).
- [ ] **Step 2: Update all relative imports inside `cloudflare/src/lib/*`, `cloudflare/src/**`, and `cloudflare/test/**`** (verify with `grep -rnE "from '\.\.?/(ai-client|auth|db|http|schedule|types)'" cloudflare/src cloudflare/test`).
- [ ] **Step 3: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS, zero missing modules.
- [ ] **Step 4: Commit**
  ```bash
  git add cloudflare/ docs/REPO_MAP.md
  git commit -m "refactor(cloudflare): consolidate shared core utilities into src/lib"
  ```

### Task 16: Move `auth`, `users`, and `integrations` + `zalo` + `queue` into feature folders

**Files:**
- Move: `cloudflare/src/routes/auth.ts` → `cloudflare/src/auth/routes.ts`
- Move: `cloudflare/src/routes/users.ts` → `cloudflare/src/users/routes.ts`
- Move: `cloudflare/src/routes/integrations.ts` → `cloudflare/src/integrations/routes.ts`
- Move: `cloudflare/src/integrations.ts` → `cloudflare/src/integrations/service.ts`
- Move: `cloudflare/src/zalo.ts` → `cloudflare/src/integrations/zalo.ts`
- Move: `cloudflare/src/queue.ts` → `cloudflare/src/integrations/queue.ts`
- Modify: `cloudflare/src/api.ts`, `cloudflare/src/index.ts`, and all imports in `cloudflare/src/**` + `cloudflare/test/**`.

- [ ] **Step 1: Move the 6 files into `auth/`, `users/`, and `integrations/`** (`git mv`).
- [ ] **Step 2: Update all imports in `cloudflare/src/**` and `cloudflare/test/**`** (especially `api.ts`, `index.ts`, `seo/*`, `products/*`, `writer/*`, `execution.ts`, `scheduler.ts`).
- [ ] **Step 3: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 4: Commit**
  ```bash
  git add cloudflare/ docs/REPO_MAP.md
  git commit -m "refactor(cloudflare): organize auth, users, and integrations into feature folders"
  ```

### Task 17: Move `jobs` (`routes/jobs.ts`, `execution.ts`, `scheduler.ts`) into `cloudflare/src/jobs/`

**Files:**
- Move: `cloudflare/src/routes/jobs.ts` → `cloudflare/src/jobs/routes.ts`
- Move: `cloudflare/src/execution.ts` → `cloudflare/src/jobs/execution.ts`
- Move: `cloudflare/src/scheduler.ts` → `cloudflare/src/jobs/scheduler.ts`
- Delete empty directory: `cloudflare/src/routes/`
- Modify: `cloudflare/src/api.ts`, `cloudflare/src/index.ts` (keep `export { SeoArticleWorkflow, ... }` intact!), and all imports in `cloudflare/src/**` + `cloudflare/test/**`.

- [ ] **Step 1: Move the 3 files into `cloudflare/src/jobs/`** (`git mv`) and remove empty `cloudflare/src/routes/`.
- [ ] **Step 2: Update all imports in `cloudflare/src/**` and `cloudflare/test/**`**. Confirm `cloudflare/src/index.ts` still exports `SeoArticleWorkflow`, `SeoOptimizationRunWorkflow`, `SeoDraftWorkflow`, `WcProductWorkflow`.
- [ ] **Step 3: Verify**
  Run: `npm run map && npm run test:backend && npm run map:check && npm run typecheck`
  Expected: PASS.
- [ ] **Step 4: Commit**
  ```bash
  git add cloudflare/ docs/REPO_MAP.md
  git commit -m "refactor(cloudflare): organize jobs, execution, and scheduler into src/jobs"
  ```

### Task 18: Sync Agent Docs & Final Verification Audit

**Files:**
- Modify: `AGENTS.md` (update route path examples from `cloudflare/src/routes/*` to `cloudflare/src/*/routes.ts`)
- Modify: `.agents/rules/cloudflare-backend.md` (update paths: `src/lib/auth.ts`, `src/integrations/service.ts`, `src/jobs/execution.ts`, `src/seo/routes/*`)
- Modify: `docs/REPO_MAP.md` (regenerated via `npm run map`)

- [ ] **Step 1: Update path references in `AGENTS.md` and `.agents/rules/cloudflare-backend.md`** so future AI sessions never look for deleted `cloudflare/src/routes/*` or root `execution.ts` paths.
- [ ] **Step 2: Regenerate `docs/REPO_MAP.md` and run the full repo verification suite**
  Run: `npm run map && npm test && npm run lint && npm run typecheck && npm run build`
  Expected: 100% PASS, 0 errors, 0 warnings.
- [ ] **Step 3: Run line-count audit to verify refactor goal**
  Run: `find cloudflare/src frontend/src -type f \( -name "*.ts" -o -name "*.tsx" \) -exec wc -l {} + | sort -rn | head -n 20`
  Expected: Zero refactored files remain > 600 lines; every top-priority > 800-line monolith is eliminated.
- [ ] **Step 4: Commit**
  ```bash
  git add AGENTS.md .agents/rules/cloudflare-backend.md docs/REPO_MAP.md
  git commit -m "docs: update agent rules and repo map after Approach B refactor"
  ```
