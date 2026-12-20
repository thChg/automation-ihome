# WooCommerce Product Creator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/products` — a WooCommerce Simple Product creator with official URL scraping + manual fallback, Google Shopping (Serper.dev) competitor lowest-price lookup with accessory filtering, dedicated `WOOCOMMERCE_PRODUCT_WRITING` AI Skills via Cloudflare Workflow, SEO-compliant WordPress Media upload + inline image insertion, WooCommerce REST v3 publishing + Attributes + Rank Math sync.

**Architecture:** Migration `0005_woocommerce_products.sql` adds encrypted WooCommerce credentials on `seo_sites`, extends `ai_skill_task_bindings` with `WOOCOMMERCE_PRODUCT_WRITING`, and creates `wc_product_drafts`. Backend `cloudflare/src/products/` houses SSRF-safe URL scraper (`scraper.ts`), Serper Google Shopping price scanner (`pricing.ts`), WooCommerce v3 + WP Media uploader (`wc-client.ts`), replay-safe `WcProductWorkflow` (`WC_PRODUCT_WORKFLOW`), and `/api/automation/products/*` routes. Frontend adds Serper config in `/configuration`, WooCommerce `ck_`/`cs_` config in `SeoSiteManagerSheet`, `WOOCOMMERCE_PRODUCT_WRITING` in `/skills`, and a dedicated `/products` page.

**Tech Stack:** Cloudflare Workers, Hono 4, D1 SQLite, Cloudflare Workflows, WooCommerce REST API v3, WordPress REST Media API, Serper.dev Google Shopping API, React 19, Vite 8, TS 7, Tailwind v4, shadcn/ui, Vitest 5, Node 24 tests, Oxlint.

**Spec:** `docs/superpowers/specs/2026-12-12-woocommerce-product-creator-design.md`

## Global Constraints

- Additive D1 migration `0005_woocommerce_products.sql` preserving all existing `ai_skill_task_bindings` and `seo_sites` rows; keep `d1-sqlite.ts`, `cloudflare/package.json`, and root `package.json` in sync.
- All new APIs live under `/api/automation/*` behind `requireUser`.
- SSRF guard on URL scraping and external image downloads: `http:`/`https:` only, block `localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`; HTML ≤ 2 MB; images ≤ 8 MB with valid `image/*` content-type.
- Atomic publish lock (`WHERE id = ? AND status = ?` binding `previousStatus`) + post-lock re-read + `WHERE status = 'PUBLISHING'` rollback; first-time publish (`wc_product_id IS NULL`) returns `409 Conflict` on slug or SKU collision on WooCommerce.
- Default WooCommerce publish mode `'DRAFT'` for new/draft products, `'PUBLISH'` when updating an already-live `'publish'` product (with warning banner if reverting live → draft), `ConfirmDialog` for `'PUBLISH'` and delete.
- Frontend: no TS `enum`, `import type`, hooks/helpers separate from `.tsx`, no `value=""` in `<SelectItem>`, sanitized HTML preview via `sanitizePreviewHtml`, natural Vietnamese copy.
- Do NOT modify `/writer` blog workflow; sync `docs/REPO_MAP.md` via `npm run map` and verify `npm test && npm run lint && npm run typecheck && npm run build`.

## Review Focus

1. **Migration `0005` preserving existing `ai_skill_task_bindings` rows & foreign keys** when rebuilding the table to add `WOOCOMMERCE_PRODUCT_WRITING` (pinned in Task 1).
2. **SSRF & oversized/non-image response protection** in `scraper.ts` and `wc-client.ts` media uploader (pinned in Tasks 2 & 3).
3. **Google Shopping accessory/outlier/own-domain price filtering** so a 150,000 VND brush or own store listing never sets a 20,000,000 VND robot's `sale_price` (pinned in Task 3).
4. **Atomic publish lock, partial media upload failure, and slug/SKU `409` collision rollback** in `products/service.ts` (pinned in Task 4).
5. **Polling & mutation race safety + live-to-draft unpublish warning** on `/products` UI (pinned in Tasks 6 & 7).

---

### Task 1: D1 Migration `0005_woocommerce_products.sql`, Skill Task Type & Serper Integration Backend

**Files:**
- Create: `cloudflare/migrations/0005_woocommerce_products.sql`
- Modify: `cloudflare/test/helpers/d1-sqlite.ts`
- Modify: `cloudflare/package.json`, `package.json`
- Modify: `cloudflare/src/types.ts` (`SERPER_API_KEY?`, `WC_PRODUCT_WORKFLOW`)
- Modify: `cloudflare/src/skills/types.ts`, `cloudflare/src/skills/compiler.ts` (add `WOOCOMMERCE_PRODUCT_WRITING` & `compileWooProductPrompt`)
- Modify: `cloudflare/src/integrations.ts` (`'SERPER'`), `cloudflare/src/routes/integrations.ts` (`POST /serper` & `GET /` public config)
- Test: `cloudflare/test/wc-migration-and-serper.test.ts`

**Interfaces:**
- Produces:
  - D1 columns `seo_sites.encrypted_wc_credentials`, `seo_sites.wc_status`, updated `ai_skill_task_bindings` CHECK, table `wc_product_drafts`.
  - `AiSkillTaskType` includes `'WOOCOMMERCE_PRODUCT_WRITING'`.
  - `compileWooProductPrompt(brand: SeoBrandProfile | null, bundle: ResolvedSkillBundle): CompiledPromptResult` in `cloudflare/src/skills/compiler.ts`.
  - `POST /api/automation/integrations/serper` (`{ apiKey: string }`) storing AES-GCM encrypted Serper key.

- [ ] **Step 1: Write failing tests in `cloudflare/test/wc-migration-and-serper.test.ts`** (testing Review Focus #1: existing `ai_skill_task_bindings` preserved, `WOOCOMMERCE_PRODUCT_WRITING` accepted, `wc_product_drafts` constraints, `compileWooProductPrompt` JSON contract & price accuracy rule, and `POST /api/automation/integrations/serper`).
- [ ] **Step 2: Run `npx --prefix cloudflare vitest run test/wc-migration-and-serper.test.ts` to verify RED.**
- [ ] **Step 3: Implement migration `0005`, skill task type + compiler, and Serper integration route.**
- [ ] **Step 4: Run `npm run test:backend && npm run typecheck` to verify GREEN.**

---

### Task 2: WooCommerce Site Credentials, Categories, Media Uploader & Product Publisher

**Files:**
- Create: `cloudflare/src/products/wc-client.ts`
- Modify: `cloudflare/src/seo/sites.ts` (`wcStatus` on `SeoSiteRecord`, `saveSiteWooCommerceCredentials`, `getSiteWooCommerceCredentials`)
- Modify: `cloudflare/src/seo/routes.ts` (`POST /sites/:siteId/woocommerce`, `GET /sites/:siteId/woocommerce/categories`)
- Test: `cloudflare/test/wc-client.test.ts`

**Interfaces:**
- Consumes: `encryptCredentials`/`decryptCredentials` (`integrations.ts`), `McpWordPressSeoAdapter` (`seo/wp-adapter.ts`), `buildEvergreenSlug` / `syncRankMathSeoMeta` (`seo/wp-publisher.ts`).
- Produces:
  - `SiteWooCommerceCredentials = { siteUrl: string; consumerKey: string; consumerSecret: string }`
  - `assertSafeExternalUrl(rawUrl: string): URL` (SSRF guard exported for Task 3!)
  - `verifyWooCommerceConnection(creds: SiteWooCommerceCredentials): Promise<WooCategoryItem[]>`
  - `listWooCommerceCategories(creds: SiteWooCommerceCredentials): Promise<WooCategoryItem[]>`
  - `uploadImageToWordPressMedia(params: { wpCredentials: SiteWordPressCredentials; sourceUrl?: string; base64Data?: string; contentType?: string; filenameSlug: string; index: number; altText: string }): Promise<{ mediaId: number; sourceUrl: string; altText: string }>`
  - `insertInlineImagesIntoHtml(html: string, images: Array<{ sourceUrl: string; altText: string }>): string`
  - `publishProductToWooCommerce(params: PublishWooProductParams): Promise<{ id: number; url: string; status: string }>` (409 on first-time slug/SKU conflict, PUT on existing `wcProductId`, syncs `attributes`, `images`, `categories`, `regular_price`, `sale_price`, `sku`, `stock_status`, and Rank Math MCP meta).

- [ ] **Step 1: Write failing tests in `cloudflare/test/wc-client.test.ts`** (SSRF blocking localhost/private IPs/non-image MIME/>8MB, WP Media ASCII filename + ALT upload, `insertInlineImagesIntoHtml`, WC `409` on slug or SKU collision, `PUT` update on existing `wcProductId`, `attributes` & `images` payload, and `POST /sites/:siteId/woocommerce` + `GET /categories`).
- [ ] **Step 2: Run `npx --prefix cloudflare vitest run test/wc-client.test.ts` to verify RED.**
- [ ] **Step 3: Implement `wc-client.ts`, `sites.ts` WC helpers, and `seo/routes.ts` WC endpoints.**
- [ ] **Step 4: Run `npm run test:backend && npm run typecheck` to verify GREEN.**

---

### Task 3: Official URL Scraper (`scraper.ts`) & Google Shopping Price Scanner (`pricing.ts`)

**Files:**
- Create: `cloudflare/src/products/scraper.ts`
- Create: `cloudflare/src/products/pricing.ts`
- Test: `cloudflare/test/wc-scraper-pricing.test.ts`

**Interfaces:**
- Consumes: `assertSafeExternalUrl` (`wc-client.ts`), `integrationCredentials` (`integrations.ts`), `requestAiChatJson` (`ai-client.ts`).
- Produces:
  - `scrapeProductSourceUrl(rawUrl: string): Promise<ScrapedProductSource>` (`title`, `sourceContent`, `specs: Array<{ name: string; value: string }>`, `images: Array<{ url: string; alt: string }>`, `detectedPrice?: number`).
  - `parseVndPrice(raw: unknown): number | null`
  - `searchGoogleShoppingPrices(env: CloudflareEnv, params: { productName: string; ownDomain?: string; referencePrice?: number | null }): Promise<CompetitorPriceScanResult>` (calls Serper `https://google.serper.dev/shopping` with `gl: 'vn', hl: 'vi', num: 20`, excludes `ownDomain`, filters accessories/used/outliers via heuristic + optional AI classification, returns `items: CompetitorPriceItem[]`, `lowestValidPrice`, `highestValidPrice`, `suggestedRegularPrice`, `suggestedSalePrice`).

- [ ] **Step 1: Write failing tests in `cloudflare/test/wc-scraper-pricing.test.ts`** (SSRF rejection, HTML + `<table>` + JSON-LD spec & image extraction, relative image URL resolution, VND price parsing, own-domain exclusion, accessory/outlier filtering so 150k accessory never beats 18.9M robot, `regularPrice`/`salePrice` calculation).
- [ ] **Step 2: Run `npx --prefix cloudflare vitest run test/wc-scraper-pricing.test.ts` to verify RED.**
- [ ] **Step 3: Implement `scraper.ts` and `pricing.ts`.**
- [ ] **Step 4: Run `npm run test:backend && npm run typecheck` to verify GREEN.**

---

### Task 4: WooCommerce Product Workflow (`WcProductWorkflow`) & `/api/automation/products` API

**Files:**
- Create: `cloudflare/src/products/types.ts`
- Create: `cloudflare/src/products/workflow.ts`
- Create: `cloudflare/src/products/service.ts`
- Create: `cloudflare/src/products/routes.ts`
- Modify: `cloudflare/wrangler.jsonc`, `cloudflare/src/index.ts`, `cloudflare/src/api.ts`
- Test: `cloudflare/test/wc-products-routes.test.ts`

**Interfaces:**
- Consumes: `skills/{types,resolver,compiler}`, `products/{wc-client,scraper,pricing}`, `seo/sites`.
- Produces:
  - Workflow `WcProductWorkflow` (`WC_PRODUCT_WORKFLOW` in `wrangler.jsonc`, `index.ts`, `types.ts`).
  - Mounted Hono routes at `/api/automation/products`:
    - `POST /scrape-url`
    - `POST /scan-prices`
    - `GET /drafts`, `GET /drafts/:id`, `POST /drafts`, `PATCH /drafts/:id`, `POST /drafts/:id/regenerate`, `POST /drafts/:id/publish`, `DELETE /drafts/:id`.

- [ ] **Step 1: Write failing tests in `cloudflare/test/wc-products-routes.test.ts`** (scrape & scan endpoints, draft create + hard 80k skill limit + archived site 404, `WcProductWorkflow` replay-safe paraphrase generating `shortDescriptionHtml` + `descriptionHtml` with specs table + Rank Math fields, `PATCH`, `regenerate`, atomic `READY -> PUBLISHING` lock + TOCTOU ABA guard + rollback on missing WC/WP credentials or WC `409`, full media upload + inline image insertion + WC publish + Rank Math sync, `DELETE`).
- [ ] **Step 2: Run `npx --prefix cloudflare vitest run test/wc-products-routes.test.ts` to verify RED.**
- [ ] **Step 3: Implement `products/{types,workflow,service,routes}.ts` and wire `wrangler.jsonc`, `index.ts`, `api.ts`.**
- [ ] **Step 4: Run `npm run test:backend && npm run typecheck` to verify GREEN.**

---

### Task 5: Frontend API Clients, Pure Helpers, Skill Task UI & Integration Config UI

**Files:**
- Create: `frontend/src/api/products.api.ts`
- Modify: `frontend/src/api/skills.api.ts`, `frontend/src/api/seo.api.ts`, `frontend/src/api/automation.api.ts`, `frontend/src/api/index.ts`
- Modify: `frontend/src/features/skills/skill-helpers.ts`, `useSkillsPage.ts`, `SkillEditorSheet.tsx`, `SkillBulkImportDialog.tsx`, `TaskSkillBundleTab.tsx` (add `WOOCOMMERCE_PRODUCT_WRITING` "Viết sản phẩm WooCommerce")
- Create: `frontend/src/features/automation/integrations/SerperIntegrationSheet.tsx`
- Modify: `frontend/src/features/automation/AutomationIntegrationsPage.tsx` (add Serper Google Shopping card + drawer)
- Modify: `frontend/src/features/seo/SeoSiteManagerSheet.tsx` (add WooCommerce `ck_`/`cs_` section + test/save button + `wcStatus` badge)
- Create: `frontend/src/features/products/product-helpers.ts`
- Test: `frontend/test/product-helpers.test.ts`

- [ ] **Step 1: Write failing tests in `frontend/test/product-helpers.test.ts`** (VND formatting, price recalculation from selected competitor checkboxes, specs text/pair parsing, `salePrice < regularPrice` validation).
- [ ] **Step 2: Run `npm run test:frontend` to verify RED.**
- [ ] **Step 3: Implement API clients, pure helpers, `/skills` 4th task type, `SerperIntegrationSheet`, and `SeoSiteManagerSheet` WooCommerce credentials.**
- [ ] **Step 4: Run `npm run test:frontend && npm run lint && npm run build` to verify GREEN.**

---

### Task 6: Frontend `/products` Page — Sourcing, Google Shopping Price Table, Image Picker & Draft List

**Files:**
- Create: `frontend/src/features/products/useProductsPage.ts`
- Create: `frontend/src/features/products/ProductCreatePanel.tsx`
- Create: `frontend/src/features/products/ProductDraftList.tsx`

- [ ] **Step 1: Create `useProductsPage.ts`** (race-safe polling every 3s for `QUEUED`/`GENERATING` drafts, `listSeqRef`/`detailSeqRef`/`selectedDraftIdRef` guards, dirty-edit preservation, categories loading per site, scrape-url & scan-prices actions).
- [ ] **Step 2: Create `ProductCreatePanel.tsx`** (site selector + WP/WC connection badges, official URL input + **"Lấy dữ liệu từ URL"** button + manual source content textarea, product name + **"Quét giá Google Shopping"** button + interactive competitor price table with check/uncheck auto-updating `salePrice`/`regularPrice`, manual price/SKU/stock/category fields, specs key-value editor, image picker grid supporting Featured selection + Gallery toggle + URL add + local file upload base64 + inline-images switch, `SkillOverrideSelector` for `WOOCOMMERCE_PRODUCT_WRITING`).
- [ ] **Step 3: Create `ProductDraftList.tsx`** (filter by site/status, status badges, click to preview, delete via `ConfirmDialog`).
- [ ] **Step 4: Verify `npm run lint && npm run build`.**

---

### Task 7: Frontend `/products` Page — Preview Pane, Regenerate, WooCommerce Publish & Navigation

**Files:**
- Create: `frontend/src/features/products/ProductPreviewPane.tsx`
- Create: `frontend/src/features/products/ProductRegenerateDialog.tsx`
- Create: `frontend/src/features/products/ProductsPage.tsx`
- Create: `frontend/src/features/products/index.ts`
- Modify: `frontend/src/App.tsx`, `frontend/src/components/AppLayout.tsx`

- [ ] **Step 1: Create `ProductPreviewPane.tsx` and `ProductRegenerateDialog.tsx`** (Rank Math Pre-Flight bar, editable Name/SKU/Regular & Sale Price/Stock/Categories/Specs/Short Description/Description HTML + sanitized live preview via `sanitizePreviewHtml`, selected images summary + inline-images toggle, Save/Regenerate/Push to WooCommerce with `'DRAFT'` default for new drafts, `'PUBLISH'` default for already-live products + warning banner if reverting live → draft + `ConfirmDialog` for `'PUBLISH'` and delete).
- [ ] **Step 2: Create `ProductsPage.tsx`, `index.ts`, wire `/products` route in `App.tsx`, and add Sidebar link `Sản phẩm Woo` (`ShoppingBag` icon) in `AppLayout.tsx`.**
- [ ] **Step 3: Verify `npm run test:frontend && npm run lint && npm run build`.**

---

### Task 8: Repo Map Sync & Full Verification Suite

**Files:**
- Modify: `docs/REPO_MAP.md` (via `npm run map`)

- [ ] **Step 1: Run `npm run map` and full verification `npm test && npm run lint && npm run typecheck && npm run build`.**
- [ ] **Step 2: Run Final Whole-Branch Review.**
