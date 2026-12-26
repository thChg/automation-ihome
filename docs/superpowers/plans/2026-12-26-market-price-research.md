# Market Price Research, WooCommerce Price Updates & Periodic Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 4-step market price research engine (Serper `/shopping` + Competitor URL Memory + 3-layer extraction with Cloudflare Browser Rendering REST API + AI variant verification), a dedicated `/pricing` page to compare and update prices on existing WooCommerce products, and scheduled periodic scans with in-app system notifications.

**Architecture:** All core price research logic lives in a modular `cloudflare/src/pricing/` package that backs both the existing `/api/automation/products/scan-prices` route (for new products) and new `/api/automation/pricing/*` + `/api/automation/notifications/*` routes (for existing WooCommerce products and system alerts). Scheduled monitoring runs via `PriceMonitorWorkflow` triggered from the existing minute-level Cron (`runScheduler`). Cloudflare Browser Rendering uses the native REST API (`/browser-rendering/markdown` and `/content`) with AES-GCM encrypted credentials in `automation_integrations` so zero heavy browser dependencies are added to the Worker bundle.

**Tech Stack:** Cloudflare Workers, Hono 4, D1 SQLite, Cloudflare Workflows, Cloudflare Browser Rendering REST API, Serper.dev (`/shopping` + `/search`), OpenAI-compatible AI client (`requestAiChatJson`), WooCommerce REST API v3, Vitest (`createTestD1`), React 19, TypeScript 7, Tailwind CSS v4, shadcn/ui, Recharts, Sonner, Oxlint.

**Spec:** `docs/superpowers/specs/2026-12-26-market-price-research-design.md`

## Global Constraints

- **Migration numbering:** New D1 schema MUST be `cloudflare/migrations/0009_market_price_research.sql` and registered in `cloudflare/test/helpers/d1-sqlite.ts` and `cloudflare/package.json`.
- **Zero extra npm browser packages:** Use Cloudflare Browser Rendering REST API via standard `fetch()`; do NOT install `@cloudflare/puppeteer` or add `nodejs_compat`.
- **SSRF & Secret hygiene:** Every external target URL MUST pass `assertSafeExternalUrl` before direct `fetch()` or Browser Rendering; never log or return decrypted API tokens/keys.
- **WooCommerce price-only safety:** Updating an existing product price MUST send ONLY `{ regular_price, sale_price }` to `PUT /wp-json/wc/v3/products/{id}` and reject `variable` products from accidental overwrite.
- **Workflow replay safety:** Every side effect in `PriceMonitorWorkflow` MUST run inside `step.do(...)` with deterministic step names (`scan-tracked-${id}`), isolating errors per product.
- **TypeScript 7 & Oxlint (`frontend/`):** `import type` for types, string union types (NO `enum`), custom hooks/constants in separate `.ts` files (`react/only-export-components`), no synchronous `setState` in `useEffect`, no `value=""` in Radix `<SelectItem>`, no `window.confirm`/`window.alert` (use `ConfirmDialog`), Recharts `<ResponsiveContainer>` wrapped in fixed-height `min-w-0` container.
- **Vietnamese UX copy:** All UI labels, error messages, empty states, notifications, and toasts MUST be natural Vietnamese.
- **Repo map & full checks:** After changing routes, migrations, `wrangler.jsonc`, or frontend pages, MUST run `npm run map` and pass `npm test && npm run lint && npm run typecheck && npm run build`.

## Review Focus

1. **Empty `link` in Serper `/shopping` responses:** Real Vietnam `/shopping` results leave `link` blank on ~95% of items and only provide Vietnamese display `source` (e.g., `"Điện máy XANH"`, `"Mi Việt Nam"`). Engine MUST NOT drop items with empty `link`, MUST match aliases cleanly, and MUST exclude own store by both domain and `brandName`. *(Pinned in Tasks 2 & 3)*
2. **Variant & model contamination:** `/shopping` mixes `"T90 Pro Omni with Auto Refill And Drain"` with standard `"T90 Pro Omni"`, `"T90s"` with `"T90"`, `"RR6"` with `"R6S"`, and foreign stores (`"Ecovacs Middle East"`, `"desertcart.com.sa"`). AI verifier + fallback heuristics MUST classify and exclude them from min/median calculations. *(Pinned in Task 3)*
3. **Browser Rendering unconfigured or blocked/CAPTCHA:** When `BROWSER_RENDERING` is not configured or returns HTTP 4xx/5xx/empty, scans MUST degrade gracefully to `BLOCKED` status with a Vietnamese warning — never crash the scan. *(Pinned in Tasks 1 & 3)*
4. **WooCommerce price-only update integrity & `variable` products:** Updating an existing product MUST NOT touch `description`, `images`, `attributes`, or Rank Math SEO meta, MUST clear `sale_price` (`""`) when `salePrice === null`, and MUST reject `salePrice >= regularPrice` or non-`simple` products with HTTP 400. *(Pinned in Tasks 4 & 5)*
5. **Duplicate scheduled alerts & manual URL preservation:** Re-running sync or auto-discovery MUST NEVER overwrite `source = 'MANUAL'` competitor links or user monitor settings; repeated scheduled scans at the same market price on the same day MUST deduplicate `system_notifications` via `dedupe_key`. *(Pinned in Tasks 4, 5 & 6)*

---

### Task 1: D1 Migration (`0009`), Env Types & Browser Rendering Integration

**Files:**
- Create: `cloudflare/migrations/0009_market_price_research.sql`
- Create: `cloudflare/src/pricing/browser-rendering.ts`
- Modify: `cloudflare/package.json` (add `d1:local:0009` and `d1:remote:0009`)
- Modify: `cloudflare/test/helpers/d1-sqlite.ts:17-26` (append `'0009_market_price_research.sql'`)
- Modify: `cloudflare/src/lib/types.ts:3-24` (add `PRICE_MONITOR_WORKFLOW`, `CF_ACCOUNT_ID?`, `CF_BROWSER_RENDERING_TOKEN?`)
- Modify: `cloudflare/src/integrations/service.ts:5` (add `'BROWSER_RENDERING'` to `IntegrationType`)
- Modify: `cloudflare/src/integrations/routes.ts:138-150` (add `POST /browser-rendering` and allow `'BROWSER_RENDERING'` in `PATCH /:type/disconnect`)
- Test: `cloudflare/test/pricing-migration-and-browser.test.ts`

**Interfaces:**
- Consumes: `assertSafeExternalUrl` (`src/lib/safe-fetch.ts`), `integrationCredentials`, `saveIntegration` (`src/integrations/service.ts`)
- Produces:
  - D1 tables: `price_tracked_products`, `price_competitor_links`, `price_scan_snapshots`, `system_notifications`, `price_monitor_schedules`
  - `resolveBrowserRenderingCredentials(env: CloudflareEnv): Promise<{ accountId: string; apiToken: string } | null>`
  - `renderPageWithCloudflareBrowser(env: CloudflareEnv, rawUrl: string, options?: { mode?: 'markdown' | 'content'; timeoutMs?: number }): Promise<{ ok: true; content: string; mode: 'markdown' | 'content' } | { ok: false; reason: string; status?: number }>`

- [ ] **Step 1: Write failing tests in `cloudflare/test/pricing-migration-and-browser.test.ts`**

Test assertions to include:
- `createTestD1()` creates all 5 tables (`price_tracked_products`, `price_competitor_links`, `price_scan_snapshots`, `system_notifications`, `price_monitor_schedules`) and enforces `UNIQUE(site_id, wc_product_id)`, `UNIQUE(tracked_product_id, competitor_domain)`, `UNIQUE(dedupe_key)`, and `UNIQUE(site_id)` on schedules.
- `POST /api/automation/integrations/browser-rendering` encrypts `{ accountId, apiToken }`, stores masked `tokenHint` + `accountId` in `config`, and `PATCH /api/automation/integrations/browser-rendering/disconnect` clears `encrypted_credentials`.
- `renderPageWithCloudflareBrowser` rejects SSRF URLs (`http://127.0.0.1/x`) before calling `fetch()`.
- `renderPageWithCloudflareBrowser` returns `{ ok: false, reason: 'Chưa cấu hình Cloudflare Browser Rendering' }` when neither DB integration nor env vars exist.
- `renderPageWithCloudflareBrowser` calls `POST https://api.cloudflare.com/client/v4/accounts/{accountId}/browser-rendering/markdown` with `Authorization: Bearer {apiToken}` and returns `{ ok: true, content, mode: 'markdown' }`; on HTTP 429/500 returns `{ ok: false, status, reason }` without throwing.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/pricing-migration-and-browser.test.ts`
Expected: FAIL (missing migration file and `browser-rendering.ts`).

- [ ] **Step 3: Create `cloudflare/migrations/0009_market_price_research.sql` and wire D1 test helper + package scripts**

Exact table columns:
- `price_tracked_products`: `id`, `site_id NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE`, `wc_product_id INTEGER NOT NULL`, `name TEXT NOT NULL`, `sku TEXT NOT NULL DEFAULT ''`, `slug TEXT NOT NULL DEFAULT ''`, `permalink TEXT NOT NULL DEFAULT ''`, `image_url TEXT NOT NULL DEFAULT ''`, `wc_type TEXT NOT NULL DEFAULT 'simple'`, `wc_status TEXT NOT NULL DEFAULT 'publish'`, `current_regular_price INTEGER`, `current_sale_price INTEGER`, `monitor_enabled INTEGER NOT NULL DEFAULT 0`, `alert_threshold_pct REAL NOT NULL DEFAULT 5`, `alert_threshold_vnd INTEGER NOT NULL DEFAULT 300000`, `exclude_marketplaces INTEGER NOT NULL DEFAULT 1`, `last_scanned_at TEXT`, `last_market_min_price INTEGER`, `last_market_median_price INTEGER`, `last_own_diff_pct REAL`, `last_scan_status TEXT NOT NULL DEFAULT 'NEVER'`, `created_at`, `updated_at`, `UNIQUE(site_id, wc_product_id)`.
- `price_competitor_links`: `id`, `tracked_product_id INTEGER NOT NULL REFERENCES price_tracked_products(id) ON DELETE CASCADE`, `competitor_domain TEXT NOT NULL`, `product_url TEXT NOT NULL`, `source TEXT NOT NULL DEFAULT 'AUTO' CHECK (source IN ('AUTO', 'MANUAL'))`, `last_status TEXT NOT NULL DEFAULT 'PENDING'`, `last_price INTEGER`, `last_regular_price INTEGER`, `last_extraction_source TEXT`, `last_checked_at TEXT`, `created_at`, `updated_at`, `UNIQUE(tracked_product_id, competitor_domain)`.
- `price_scan_snapshots`: `id`, `tracked_product_id INTEGER NOT NULL REFERENCES price_tracked_products(id) ON DELETE CASCADE`, `site_id INTEGER NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE`, `trigger_type TEXT NOT NULL CHECK (trigger_type IN ('MANUAL', 'SCHEDULED'))`, `scan_mode TEXT NOT NULL CHECK (scan_mode IN ('SHOPPING_ONLY', 'DEEP'))`, `own_regular_price INTEGER`, `own_sale_price INTEGER`, `market_min_price INTEGER`, `market_median_price INTEGER`, `market_max_price INTEGER`, `valid_count INTEGER NOT NULL DEFAULT 0`, `competitor_statuses_json TEXT NOT NULL DEFAULT '[]'`, `items_json TEXT NOT NULL DEFAULT '[]'`, `warnings_json TEXT NOT NULL DEFAULT '[]'`, `created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`.
- `system_notifications`: `id`, `site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE`, `category TEXT NOT NULL DEFAULT 'PRICE_ALERT' CHECK (category IN ('PRICE_ALERT', 'SYSTEM'))`, `severity TEXT NOT NULL DEFAULT 'WARNING' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL'))`, `title TEXT NOT NULL`, `message TEXT NOT NULL`, `metadata_json TEXT NOT NULL DEFAULT '{}'`, `action_url TEXT NOT NULL DEFAULT ''`, `is_read INTEGER NOT NULL DEFAULT 0`, `dedupe_key TEXT UNIQUE`, `created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`, `read_at TEXT`.
- `price_monitor_schedules`: `id`, `site_id INTEGER NOT NULL UNIQUE REFERENCES seo_sites(id) ON DELETE CASCADE`, `enabled INTEGER NOT NULL DEFAULT 0`, `cron_expression TEXT NOT NULL DEFAULT '0 8 * * *'`, `timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'`, `default_threshold_pct REAL NOT NULL DEFAULT 5`, `default_threshold_vnd INTEGER NOT NULL DEFAULT 300000`, `exclude_marketplaces INTEGER NOT NULL DEFAULT 1`, `max_products_per_run INTEGER NOT NULL DEFAULT 30`, `next_run_at TEXT`, `last_run_at TEXT`, `last_run_status TEXT`, `last_run_summary_json TEXT`, `updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`.
- Add indexes on `(site_id, monitor_enabled, last_own_diff_pct DESC)`, `(tracked_product_id, created_at DESC)`, `(is_read, created_at DESC)`, `(enabled, next_run_at)`.

- [ ] **Step 4: Implement `cloudflare/src/pricing/browser-rendering.ts`, update `types.ts` and `integrations/{service,routes}.ts`**

In `browser-rendering.ts`:
- `resolveBrowserRenderingCredentials` checks `integrationCredentials<{ accountId?: string; apiToken?: string }>(env, 'BROWSER_RENDERING')` first, then falls back to `env.CF_ACCOUNT_ID` + `env.CF_BROWSER_RENDERING_TOKEN`.
- `renderPageWithCloudflareBrowser` validates `rawUrl` with `assertSafeExternalUrl`, posts `{ url: parsed.toString(), gotoOptions: { waitUntil: 'networkidle2', timeout: timeoutMs } }` to `/browser-rendering/${mode}`, parses `{ success, result }`, and always returns a structured `{ ok: false, reason, status }` on non-2xx/timeout/network failure.

- [ ] **Step 5: Run tests & typecheck**

Run: `npm --prefix cloudflare test -- test/pricing-migration-and-browser.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add cloudflare/migrations/0009_market_price_research.sql cloudflare/package.json cloudflare/test/helpers/d1-sqlite.ts cloudflare/src/lib/types.ts cloudflare/src/integrations/service.ts cloudflare/src/integrations/routes.ts cloudflare/src/pricing/browser-rendering.ts cloudflare/test/pricing-migration-and-browser.test.ts
git commit -m "feat(pricing): add D1 migration 0009 and Cloudflare Browser Rendering integration"
```

---

### Task 2: Expanded Price Parser, Competitor Store Aliases & Product URL Scorer

**Files:**
- Modify: `cloudflare/src/products/pricing-parser.ts`
- Create: `cloudflare/src/pricing/competitor-aliases.ts`
- Create: `cloudflare/src/pricing/url-scorer.ts`
- Test: `cloudflare/test/pricing-parser-and-aliases.test.ts`

**Interfaces:**
- Consumes: `parseVndPrice` (`src/products/pricing-parser.ts`)
- Produces:
  - `PriceExtractionSource = 'json-ld' | 'meta' | 'microdata' | 'embedded-json' | 'dom' | 'ai-html' | 'browser-ai' | 'shopping' | 'snippet'`
  - `ExtractedProductPrice = { price: number; regularPrice?: number; source: 'json-ld' | 'meta' | 'microdata' | 'embedded-json' | 'dom' }`
  - `extractPriceFromProductHtml(html: string): ExtractedProductPrice | null` (extended with Microdata, `__NEXT_DATA__`/`__NUXT__`, WooCommerce/Haravan/Sapo DOM)
  - `extractReadablePriceText(html: string, maxChars?: number): string`
  - `normalizeDomain(raw?: string | null): string | null`
  - `matchStoreToCompetitorDomain(source: string, link: string, configuredDomains: readonly string[]): string | null`
  - `isMarketplaceSource(source: string, link: string): boolean`
  - `matchesOwnStore(source: string, link: string, ownDomain: string | null, ownBrandName?: string | null): boolean`
  - `scoreCandidateProductUrl(url: string, title: string, productName: string): number`

- [ ] **Step 1: Write failing tests in `cloudflare/test/pricing-parser-and-aliases.test.ts`**

Test assertions to include:
- `extractPriceFromProductHtml` extracts price from:
  1. Microdata `<span itemprop="price" content="13990000">13.990.000₫</span>` → `{ price: 13990000, source: 'microdata' }`
  2. `<script id="__NEXT_DATA__">` containing `{"props":{"pageProps":{"product":{"price":15390000,"compareAtPrice":24900000}}}}` → `{ price: 15390000, regularPrice: 24900000, source: 'embedded-json' }`
  3. WooCommerce DOM `<p class="price"><del><span class="woocommerce-Price-amount">28.900.000₫</span></del><ins><span class="woocommerce-Price-amount">13.890.000₫</span></ins></p>` → `{ price: 13890000, regularPrice: 28900000, source: 'dom' }`
- `matchStoreToCompetitorDomain` matches Vietnamese Google Shopping display names with empty `link`:
  - `("Điện máy XANH", "", ["dienmayxanh.com"])` → `"dienmayxanh.com"`
  - `("Mi Việt Nam 02", "", ["mivietnam.vn"])` → `"mivietnam.vn"`
  - `("Hoàng Hà Mobile", "", ["hoanghamobile.com"])` → `"hoanghamobile.com"`
  - `("Xlap Việt Nam", "", ["xlap.vn"])` → `"xlap.vn"`
  - `("Ecovacs Việt Nam", "", ["ecovac.vn"])` → `"ecovac.vn"`
- `isMarketplaceSource` returns `true` for `"Shopee"`, `"shopee.vn"`, `"Lazada Vietnam"`, `"Tiki"`, `"Sendo"` and `false` for `"Điện máy XANH"`, `"CellphoneS"`.
- `matchesOwnStore` returns `true` for `("iHome Store", "", "ihomestore.vn", "iHome Store")` and `("ihomestore.vn", "", "ihomestore.vn", "iHome Store")`.
- `scoreCandidateProductUrl` ranks `https://cellphones.com.vn/robot-hut-bui-ecovacs-deebot-t90-pro-omni.html` higher than `https://cellphones.com.vn/sforum/danh-gia-ecovacs-t90-pro-omni` and `https://cellphones.com.vn/phu-kien-ecovacs-t90-pro-omni`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/pricing-parser-and-aliases.test.ts`
Expected: FAIL (missing modules / unsupported sources).

- [ ] **Step 3: Implement updates in `pricing-parser.ts`, `competitor-aliases.ts`, and `url-scorer.ts`**

- In `pricing-parser.ts`: keep existing JSON-LD & meta logic first (highest confidence), add Microdata (`itemprop="price"` / `lowPrice` + currency check), embedded JSON (`__NEXT_DATA__`, `__NUXT__`, `data-product_variations`), and VN e-commerce DOM (`<del>`/`<ins>` inside `.price` or `.woocommerce-Price-amount` / `.product-price` / `.box-price`, requiring `>= 100_000` VND). Add `extractReadablePriceText(html, maxChars = 5000)` stripping `<script>/<style>/<svg>/<nav>/<footer>` and keeping title + first `maxChars` around price signals.
- In `competitor-aliases.ts`: normalize Vietnamese diacritics (`NFD` + strip combining marks + `đ -> d`), check exact/subdomain host match, maintain curated VN retailer alias table (`dienmayxanh.com`, `cellphones.com.vn`, `mivietnam.vn`, `hoanghamobile.com`, `xlap.vn`, `senbot.vn`, `homebot.vn`, `dienmaytinphat.com`, `meta.vn`, `rapido.vn`, `ecovacs.com.vn`/`ecovacsvietnam.vn`/`ecovac.vn`, `dreametech.vn`, `roborock.com.vn`, `dyson.vn`, `xiaomistorehanoi.com.vn`, `fptshop.com.vn`, `thegioididong.com`, `nguyenkim.com`, `mediamart.vn`, `hc.com.vn`, `gigadigital.vn`), plus generic stripped-slug token fallback.
- In `url-scorer.ts`: score URL + title using model token coverage, negative penalties for blog/news/forum/category/accessory segments (`/tin-tuc`, `/blog`, `/sforum`, `/danh-muc`, `/category`, `/tag`, `/phu-kien`, `/hoi-dap`), and positive boosts for product paths (`/san-pham`, `/product`, `.html`).

- [ ] **Step 4: Run tests to verify both new and existing pricing tests pass**

Run: `npm --prefix cloudflare test -- test/pricing-parser-and-aliases.test.ts test/wc-scraper-pricing.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/products/pricing-parser.ts cloudflare/src/pricing/competitor-aliases.ts cloudflare/src/pricing/url-scorer.ts cloudflare/test/pricing-parser-and-aliases.test.ts
git commit -m "feat(pricing): expand HTML price parser, VN retailer aliases, and product URL scorer"
```

---

### Task 3: 3-Layer Waterfall Price Engine, Serper `/shopping` & Strict AI Variant Verification

**Files:**
- Create: `cloudflare/src/pricing/types.ts`
- Create: `cloudflare/src/pricing/ai-price-extractor.ts`
- Create: `cloudflare/src/pricing/engine.ts`
- Modify: `cloudflare/src/products/pricing.ts` (delegate `searchGoogleShoppingPrices` to `scanMarketPrices` while preserving all existing exports & backward compatibility)
- Test: `cloudflare/test/pricing-engine.test.ts`

**Interfaces:**
- Consumes: `renderPageWithCloudflareBrowser` (Task 1), `extractPriceFromProductHtml`, `extractReadablePriceText`, `matchStoreToCompetitorDomain`, `isMarketplaceSource`, `matchesOwnStore`, `scoreCandidateProductUrl` (Task 2), `requestAiChatJson` (`src/lib/ai-client.ts`), `fetchSafeExternalResponse` (`src/lib/safe-fetch.ts`)
- Produces:
  - `PriceScanMode = 'SHOPPING_ONLY' | 'DEEP'`
  - `CompetitorCoverageStatus = 'FOUND_SHOPPING' | 'FOUND_DIRECT' | 'FOUND_BROWSER' | 'NOT_FOUND' | 'BLOCKED' | 'OUT_OF_STOCK'`
  - `VariantClassification = 'exact_match' | 'different_variant' | 'wrong_model' | 'accessory' | 'used_or_deposit' | 'foreign_store'`
  - `CompetitorDomainStatus = { domain: string; status: CompetitorCoverageStatus; productUrl: string | null; title: string | null; price: number | null; regularPrice?: number; extractionSource?: PriceExtractionSource; linkSource?: 'AUTO' | 'MANUAL' | 'SHOPPING'; detail?: string }`
  - `CompetitorPriceItem` (extends existing fields with optional `matchedDomain?: string | null`, `isMarketplace?: boolean`, `variantClassification?: VariantClassification`, `inStock?: boolean`)
  - `CompetitorPriceScanResult` (extends existing fields with `scanMode: PriceScanMode`, `marketMedianPrice: number | null`, `competitorStatuses: CompetitorDomainStatus[]`, `discoveredLinks: Array<{ domain: string; url: string; status: CompetitorCoverageStatus; price: number | null; regularPrice?: number; extractionSource?: PriceExtractionSource }>`)
  - `scanMarketPrices(env: CloudflareEnv, params: ScanMarketPricesParams): Promise<CompetitorPriceScanResult>`

- [ ] **Step 1: Write failing tests in `cloudflare/test/pricing-engine.test.ts`**

Test assertions to include:
- **Serper `/shopping` with empty `link` + Vietnamese aliases + own-store exclusion:** Mock `/shopping` returning `"Điện máy XANH"` (`18.490.000 ₫`, `link: ""`), `"iHome Store"` (`16.290.000 ₫`, `link: ""`), `"Shopee"` (`15.990.000 ₫`, `link: ""`), `"Ecovacs Middle East"` (`22.739.215 ₫`). Verify `"iHome Store"` is excluded (`included: false`), `"Shopee"` has `isMarketplace: true` and is excluded when `excludeMarketplaces: true`, `"Điện máy XANH"` marks `dienmayxanh.com` as `FOUND_SHOPPING`, and `"Ecovacs Middle East"` is excluded as `foreign_store`.
- **No 8-domain cutoff (`DEEP` mode with 12 configured domains):** Pass 12 `preferredDomains`; verify Serper `/search` is called in batches of 3 domains for all missing domains (domain #9..#12 included, NOT sliced off) and `competitorStatuses.length === 12`.
- **Saved `savedLinks` skips discovery:** Pass `savedLinks: [{ domain: 'cellphones.com.vn', url: 'https://cellphones.com.vn/ecovacs-t90.html', source: 'MANUAL' }]`; verify engine fetches that exact URL directly without needing a `site:cellphones.com.vn` search query.
- **3-layer waterfall:**
  - Layer 2 AI HTML extraction: direct fetch returns HTML without JSON-LD/meta/DOM selectors (plain text price `"Giá khuyến mãi: 13.890.000đ"`), mocked AI returns `{ salePrice: 13890000, regularPrice: 28900000, inStock: true, matchedTarget: true }` → `FOUND_DIRECT`, `extractionSource: 'ai-html'`.
  - Layer 3 Browser Rendering fallback: direct fetch returns HTTP 403 → mocked `renderPageWithCloudflareBrowser` returns markdown with price → mocked AI returns `13890000` → `FOUND_BROWSER`, `extractionSource: 'browser-ai'`.
  - Graceful `BLOCKED`: direct fetch returns 403 and Browser Rendering is unconfigured → `competitorStatuses` marks domain `BLOCKED` (does NOT throw or hide the domain).
- **Strict AI variant verification:** Mock AI verifier returning `different_variant` for `"Ecovacs T90 Pro Omni with Auto Refill And Drain"` (`18.490.000`) and `wrong_model` for `"Ecovacs T90s Pro Omni"` (`17.500.000`); verify both have `included: false` and `lowestValidPrice` / `marketMedianPrice` only use `exact_match` items.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/pricing-engine.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `types.ts`, `ai-price-extractor.ts`, `engine.ts`, and update `products/pricing.ts`**

Key design details pinned by spec:
- `extractPriceWithAiFromText(env, { productName, domain, text })` calls `requestAiChatJson` (`temperature: 0`, `timeoutMs: 12_000`) returning `{ salePrice: number | null; regularPrice: number | null; inStock: boolean; matchedTarget: boolean; variantNote?: string }`.
- `verifyMarketPriceCandidatesWithAi(env, { targetProduct, referencePrice, candidates })` calls `requestAiChatJson` (`temperature: 0`, `timeoutMs: 15_000`) returning `{ classifications: Array<{ id: string; classification: VariantClassification; reason?: string }> }`. Also run deterministic foreign-store guard (`Middle East`, `desertcart`, `.com.sa`, `.ae`, `amazon.com`) + accessory/used/deposit heuristics before AI so results stay safe even if AI call fails.
- Cap Browser Rendering calls to `MAX_BROWSER_FALLBACKS_PER_SCAN = 5` per scan and direct fetch cap to `3_000_000` bytes / `8_000` ms.
- In `DEEP` mode: run `/shopping` + chunked `site:` discovery (batches of 3 domains, up to 15 configured domains) for domains not yet found in `/shopping` and not in `savedLinks`; pick top-scored URL per domain via `scoreCandidateProductUrl` (keep runner-up if #1 fails).
- In `SHOPPING_ONLY` mode: run `/shopping` + direct fetch ONLY for `savedLinks` (no `site:` discovery queries).
- Ensure `cloudflare/src/products/pricing.ts` keeps all existing exports (`searchGoogleShoppingPrices`, `extractPriceFromProductHtml`, `extractVndPriceFromSnippet`, `parseVndPrice`, types) and adapts `searchGoogleShoppingPrices` to call `scanMarketPrices` with `scanMode: 'DEEP'`.

- [ ] **Step 4: Run tests to verify new engine & backward-compatible product pricing tests pass**

Run: `npm --prefix cloudflare test -- test/pricing-engine.test.ts test/wc-scraper-pricing.test.ts`
Expected: PASS (update any legacy mock in `wc-scraper-pricing.test.ts` ONLY if it asserts the old `/search`-only endpoint order; keep all behavior guarantees passing).

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/pricing/types.ts cloudflare/src/pricing/ai-price-extractor.ts cloudflare/src/pricing/engine.ts cloudflare/src/products/pricing.ts cloudflare/test/pricing-engine.test.ts cloudflare/test/wc-scraper-pricing.test.ts
git commit -m "feat(pricing): implement 4-step hybrid price engine with Shopping, 3-layer extraction, and AI variant verification"
```

---

### Task 4: WooCommerce Existing Products Catalog Sync & Price-Only Update Client

**Files:**
- Modify: `cloudflare/src/products/wc-client.ts` (add `listWooCommerceProducts` and `updateWooCommerceProductPrice`)
- Create: `cloudflare/src/pricing/catalog.ts`
- Test: `cloudflare/test/pricing-catalog.test.ts`

**Interfaces:**
- Consumes: `getSeoSiteById`, `getSiteWooCommerceCredentials` (`src/seo/sites.ts`), `parseVndPrice` (`src/products/pricing-parser.ts`)
- Produces:
  - `WooProductCatalogItem = { id: number; name: string; slug: string; sku: string; permalink: string; type: string; status: string; regularPrice: number | null; salePrice: number | null; imageUrl: string }`
  - `listWooCommerceProducts(creds: SiteWooCommerceCredentials, params?: { page?: number; perPage?: number; search?: string; status?: string; category?: number }): Promise<{ items: WooProductCatalogItem[]; total: number; totalPages: number }>`
  - `updateWooCommerceProductPrice(creds: SiteWooCommerceCredentials, productId: number, prices: { regularPrice: number; salePrice: number | null }): Promise<{ id: number; regularPrice: number | null; salePrice: number | null; permalink: string }>`
  - `syncSiteWooCommerceProducts(env: CloudflareEnv, siteId: number, options?: { maxPages?: number }): Promise<{ synced: number; created: number; updated: number; totalRemote: number }>`

- [ ] **Step 1: Write failing tests in `cloudflare/test/pricing-catalog.test.ts`**

Test assertions to include:
- `updateWooCommerceProductPrice` sends `PUT /wp-json/wc/v3/products/42` with JSON body **strictly** `{"regular_price":"16990000","sale_price":"13890000"}` (no `description`, `images`, `attributes`, or `name` keys).
- `updateWooCommerceProductPrice` sends `{"regular_price":"16990000","sale_price":""}` when `salePrice: null`.
- `updateWooCommerceProductPrice` rejects `salePrice >= regularPrice` or `regularPrice <= 0` with `HTTPException(400)`.
- `syncSiteWooCommerceProducts` paginates `GET /wp-json/wc/v3/products` across 2 pages, inserts into `price_tracked_products`, and on re-sync updates `name`, `current_regular_price`, `current_sale_price` WITHOUT resetting existing `monitor_enabled = 1`, `alert_threshold_pct`, or `price_competitor_links`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/pricing-catalog.test.ts`
Expected: FAIL (functions not exported).

- [ ] **Step 3: Implement `listWooCommerceProducts`, `updateWooCommerceProductPrice` in `wc-client.ts` and `syncSiteWooCommerceProducts` in `catalog.ts`**

- `listWooCommerceProducts`: `GET ${origin}/wp-json/wc/v3/products?per_page=${perPage}&page=${page}` (default `perPage = 50`, cap `100`), parse `X-WP-Total` and `X-WP-TotalPages`, normalize `regular_price`/`sale_price` with `parseVndPrice`.
- `updateWooCommerceProductPrice`: validate positive integer `productId`, `regularPrice > 0`, and if `salePrice !== null` require `salePrice > 0 && salePrice < regularPrice`. Send `PUT` with ONLY `{ regular_price, sale_price }`.
- `syncSiteWooCommerceProducts`: loop pages up to `Math.min(totalPages, maxPages ?? 10)` and upsert via `INSERT ... ON CONFLICT(site_id, wc_product_id) DO UPDATE SET name = excluded.name, sku = excluded.sku, slug = excluded.slug, permalink = excluded.permalink, image_url = excluded.image_url, wc_type = excluded.wc_type, wc_status = excluded.wc_status, current_regular_price = excluded.current_regular_price, current_sale_price = excluded.current_sale_price, updated_at = excluded.updated_at`.

- [ ] **Step 4: Run tests**

Run: `npm --prefix cloudflare test -- test/pricing-catalog.test.ts test/wc-client.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/products/wc-client.ts cloudflare/src/pricing/catalog.ts cloudflare/test/pricing-catalog.test.ts
git commit -m "feat(pricing): add WooCommerce product catalog sync and price-only update client"
```

---

### Task 5: System Notifications Inbox & Price Alert Evaluator

**Files:**
- Create: `cloudflare/src/notifications/service.ts`
- Create: `cloudflare/src/notifications/routes.ts`
- Modify: `cloudflare/src/api.ts:35-41` (mount `api.route('/api/automation/notifications', notificationsRoutes)`)
- Test: `cloudflare/test/notifications.test.ts`

**Interfaces:**
- Consumes: `system_notifications` D1 table (Task 1)
- Produces:
  - `SystemNotificationRecord = { id: number; siteId: number | null; category: 'PRICE_ALERT' | 'SYSTEM'; severity: 'INFO' | 'WARNING' | 'CRITICAL'; title: string; message: string; metadata: Record<string, unknown>; actionUrl: string; isRead: boolean; createdAt: string; readAt: string | null }`
  - `evaluateAndCreatePriceAlert(db: D1Database, params: { siteId: number; trackedProductId: number; productName: string; ownRegularPrice: number | null; ownSalePrice: number | null; marketMinPrice: number | null; lowestCompetitorName?: string | null; thresholdPct: number; thresholdVnd: number; now?: Date }): Promise<{ created: boolean; notificationId?: number }>`
  - `listNotifications(db: D1Database, filter?: { unreadOnly?: boolean; category?: string; limit?: number }): Promise<{ items: SystemNotificationRecord[]; unreadCount: number }>`
  - `markNotificationRead(db: D1Database, id: number): Promise<SystemNotificationRecord>`
  - `markAllNotificationsRead(db: D1Database, category?: string): Promise<{ updated: number }>`
  - `resolveProductPriceAlerts(db: D1Database, trackedProductId: number): Promise<number>`

- [ ] **Step 1: Write failing tests in `cloudflare/test/notifications.test.ts`**

Test assertions to include:
- `evaluateAndCreatePriceAlert` creates a `CRITICAL` notification when `ownSalePrice = 9_676_000` vs `marketMinPrice = 4_850_000` (diff > 15%), with `actionUrl = '/pricing?productId=...'` and Vietnamese title/message.
- Calling `evaluateAndCreatePriceAlert` twice on the same UTC/VN day with the same `marketMinPrice` returns `{ created: false }` on the second call (`dedupe_key` prevents spam).
- Does NOT create an alert when `ownEffectivePrice <= marketMinPrice` or when difference is below BOTH `thresholdPct` and `thresholdVnd`.
- Routes `GET /api/automation/notifications`, `PATCH /api/automation/notifications/:id/read`, and `POST /api/automation/notifications/read-all` return accurate `unreadCount` and mark rows read.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/notifications.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `cloudflare/src/notifications/{service,routes}.ts` and mount in `cloudflare/src/api.ts`**

- Dedupe key format: `price-alert:${trackedProductId}:${dateYmd}:${marketMinPrice}` using `INSERT INTO system_notifications ... ON CONFLICT(dedupe_key) DO NOTHING`.
- `resolveProductPriceAlerts` marks unread `PRICE_ALERT` rows whose `metadata_json` matches `trackedProductId` as read when the user applies a new price.

- [ ] **Step 4: Run tests**

Run: `npm --prefix cloudflare test -- test/notifications.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/notifications/service.ts cloudflare/src/notifications/routes.ts cloudflare/src/api.ts cloudflare/test/notifications.test.ts
git commit -m "feat(notifications): add in-app system notifications inbox and deduplicated price alert evaluator"
```

---

### Task 6: Tracked Products Service, Competitor URL Memory & Pricing API Routes

**Files:**
- Create: `cloudflare/src/pricing/service.ts`
- Create: `cloudflare/src/pricing/routes.ts`
- Modify: `cloudflare/src/products/routes.ts:48-57` (forward optional `scanMode`, `excludeMarketplaces`, `trackedProductId` in `POST /scan-prices`)
- Modify: `cloudflare/src/products/service.ts:51-88` (load saved links if `trackedProductId` passed; pass `ownBrandName`, `scanMode`, `excludeMarketplaces` to `scanMarketPrices`)
- Modify: `cloudflare/src/api.ts:35-41` (mount `api.route('/api/automation/pricing', pricingRoutes)`)
- Test: `cloudflare/test/pricing-routes.test.ts`

**Interfaces:**
- Consumes: `scanMarketPrices` (Task 3), `syncSiteWooCommerceProducts`, `updateWooCommerceProductPrice` (Task 4), `evaluateAndCreatePriceAlert`, `resolveProductPriceAlerts` (Task 5)
- Produces:
  - `listTrackedProducts(db, filter)`
  - `getTrackedProductDetail(db, id)`
  - `updateTrackedProductSettings(db, id, patch)`
  - `upsertCompetitorLink(db, trackedProductId, { competitorDomain, productUrl })`
  - `deleteCompetitorLink(db, trackedProductId, competitorDomain)`
  - `scanTrackedProduct(env, trackedProductId, options: { scanMode: PriceScanMode; triggerType: 'MANUAL' | 'SCHEDULED' })`
  - `applyTrackedProductPrice(env, trackedProductId, { regularPrice: number; salePrice: number | null })`
  - Routes under `/api/automation/pricing`:
    - `GET /products`
    - `POST /products/sync`
    - `GET /products/:id/detail`
    - `PATCH /products/:id`
    - `POST /products/:id/scan`
    - `PUT /products/:id/competitor-links`
    - `DELETE /products/:id/competitor-links/:domain`
    - `POST /products/:id/apply-price`

- [ ] **Step 1: Write failing tests in `cloudflare/test/pricing-routes.test.ts`**

Test assertions to include:
- `PUT /api/automation/pricing/products/:id/competitor-links` validates URL (`assertSafeExternalUrl`), normalizes domain, stores `source = 'MANUAL'`, and rejects a URL whose hostname does not match `competitorDomain` with HTTP 400.
- `POST /api/automation/pricing/products/:id/scan` saves `price_scan_snapshots`, auto-persists newly discovered URLs as `source = 'AUTO'` WITHOUT overwriting an existing `source = 'MANUAL'` row for that domain, updates `last_market_min_price` / `last_own_diff_pct`, and creates a `PRICE_ALERT` notification when own price exceeds market min above threshold.
- `POST /api/automation/pricing/products/:id/apply-price` calls WooCommerce `PUT` with only `{ regular_price, sale_price }`, updates `price_tracked_products`, marks open alerts for that product as read, and returns HTTP 400 if `wc_type !== 'simple'`.
- `GET /api/automation/pricing/products?filter=overpriced` returns only products where `last_own_diff_pct > 0` ordered by `last_own_diff_pct DESC`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/pricing-routes.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `cloudflare/src/pricing/{service,routes}.ts` and wire `api.ts` + `products/{routes,service}.ts`**

- When upserting auto-discovered links from a scan: use `ON CONFLICT(tracked_product_id, competitor_domain) DO UPDATE SET product_url = CASE WHEN price_competitor_links.source = 'MANUAL' THEN price_competitor_links.product_url ELSE excluded.product_url END, last_status = excluded.last_status, last_price = excluded.last_price, last_regular_price = excluded.last_regular_price, last_extraction_source = excluded.last_extraction_source, last_checked_at = excluded.last_checked_at, updated_at = excluded.updated_at`.
- `getTrackedProductDetail` returns `{ product, competitorLinks, latestSnapshot, history }` where `history` is the last 30 snapshots (lightweight columns without `items_json` to keep payload fast).

- [ ] **Step 4: Run tests**

Run: `npm --prefix cloudflare test -- test/pricing-routes.test.ts test/wc-products-routes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/pricing/service.ts cloudflare/src/pricing/routes.ts cloudflare/src/products/routes.ts cloudflare/src/products/service.ts cloudflare/src/api.ts cloudflare/test/pricing-routes.test.ts
git commit -m "feat(pricing): add tracked products API, competitor URL memory, and WC price update route"
```

---

### Task 7: Scheduled Periodic Price Monitor (`PriceMonitorWorkflow` + Cron Hook + Schedule API)

**Files:**
- Create: `cloudflare/src/pricing/schedule.ts`
- Create: `cloudflare/src/pricing/workflow.ts`
- Modify: `cloudflare/src/pricing/routes.ts` (add `GET /schedule`, `PUT /schedule`, `POST /schedule/run-now`)
- Modify: `cloudflare/src/jobs/scheduler.ts` (dispatch due `price_monitor_schedules`)
- Modify: `cloudflare/src/index.ts` (export `PriceMonitorWorkflow`)
- Modify: `cloudflare/wrangler.jsonc:42-63` (add `PRICE_MONITOR_WORKFLOW` binding for `PriceMonitorWorkflow`)
- Test: `cloudflare/test/pricing-schedule-workflow.test.ts`

**Interfaces:**
- Consumes: `calculateNextExecution` (`src/lib/schedule.ts`), `scanTrackedProduct` (Task 6)
- Produces:
  - `PriceMonitorWorkflow` (`WorkflowEntrypoint<CloudflareEnv, { siteId: number; trigger: 'SCHEDULED' | 'MANUAL' }>`)
  - `dispatchDuePriceMonitors(env: CloudflareEnv, now: Date): Promise<number>`
  - Routes: `GET /api/automation/pricing/schedule`, `PUT /api/automation/pricing/schedule`, `POST /api/automation/pricing/schedule/run-now`

- [ ] **Step 1: Write failing tests in `cloudflare/test/pricing-schedule-workflow.test.ts`**

Test assertions to include:
- `PUT /api/automation/pricing/schedule` validates `cronExpression` via `calculateNextExecution`, saves schedule with computed `nextRunAt`, and `GET /schedule` returns default disabled schedule when none exists yet.
- `dispatchDuePriceMonitors` finds schedules with `enabled = 1 AND next_run_at <= now`, atomically advances `next_run_at` (`WHERE next_run_at = ?`), and calls `env.PRICE_MONITOR_WORKFLOW.create` with deterministic ID `price-monitor-${siteId}-${dueTs}`; running twice at the same timestamp only dispatches once.
- `PriceMonitorWorkflow` scans each `monitor_enabled = 1` product in its own `step.do('scan-tracked-${id}', ...)`; if product #1 throws, product #2 still completes and `last_run_summary_json` records `{ scanned: 1, failed: 1, alertsCreated: ... }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/pricing-schedule-workflow.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `schedule.ts`, `workflow.ts`, hook `scheduler.ts`, export in `index.ts`, add binding to `wrangler.jsonc`, and add routes**

- In `PriceMonitorWorkflow`: run `scanTrackedProduct(this.env, product.id, { scanMode: 'SHOPPING_ONLY', triggerType: 'SCHEDULED' })` (uses `/shopping` + all saved `price_competitor_links` without expensive `site:` discovery per cron tick).
- Add `PRICE_MONITOR_WORKFLOW` mock to `makeEnv` helpers in existing test files if any construct `CloudflareEnv` strictly.

- [ ] **Step 4: Run backend tests & typecheck**

Run: `npm --prefix cloudflare test -- test/pricing-schedule-workflow.test.ts test/scheduler-queue.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/pricing/schedule.ts cloudflare/src/pricing/workflow.ts cloudflare/src/pricing/routes.ts cloudflare/src/jobs/scheduler.ts cloudflare/src/index.ts cloudflare/wrangler.jsonc cloudflare/test/pricing-schedule-workflow.test.ts
git commit -m "feat(pricing): add PriceMonitorWorkflow, Cron scheduler hook, and monitor schedule endpoints"
```

---

### Task 8: Frontend API Clients, Pure Helpers & Browser Rendering Integration UI

**Files:**
- Create: `frontend/src/api/pricing.api.ts`
- Create: `frontend/src/api/notifications.api.ts`
- Create: `frontend/src/features/pricing/pricing-helpers.ts`
- Create: `frontend/src/features/automation/integrations/BrowserRenderingIntegrationSheet.tsx`
- Modify: `frontend/src/api/products.api.ts:55-88` (extend `PriceExtractionSource`, `CompetitorPriceItem`, `CompetitorPriceScanResult`, `ScanCompetitorPricesInput`)
- Modify: `frontend/src/api/automation.api.ts` (add `'BROWSER_RENDERING'` to `Integration['integrationType']` and `saveBrowserRenderingIntegration`)
- Modify: `frontend/src/api/index.ts` (export `pricingApi`, `notificationsApi`, and new types)
- Modify: `frontend/src/features/automation/AutomationIntegrationsPage.tsx` (add Cloudflare Browser Rendering card + `BrowserRenderingIntegrationSheet`)
- Test: `frontend/test/pricing-helpers.test.ts`

**Interfaces:**
- Consumes: `apiClient` (`frontend/src/api/client.ts`), `extractApiError` (`frontend/src/lib/utils.ts`)
- Produces:
  - `pricingApi`: `listProducts`, `syncProducts`, `getProductDetail`, `updateProductSettings`, `scanProduct`, `upsertCompetitorLink`, `deleteCompetitorLink`, `applyProductPrice`, `getSchedule`, `saveSchedule`, `runScheduleNow`
  - `notificationsApi`: `list`, `markRead`, `markAllRead`
  - Pure helpers in `pricing-helpers.ts`: `computePriceDiff`, `formatExtractionSourceLabel`, `formatCoverageStatusMeta`, `buildScheduleCronFromPreset`

- [ ] **Step 1: Write failing tests in `frontend/test/pricing-helpers.test.ts`**

Test assertions to include:
- `computePriceDiff(9_676_000, 4_850_000)` returns `{ diffVnd: 4_826_000, diffPct: 99.5, direction: 'HIGHER' }`.
- `computePriceDiff(13_500_000, 13_990_000)` returns `{ diffVnd: -490_000, diffPct: -3.5, direction: 'LOWER' }`.
- `computePriceDiff(null, 13_990_000)` returns `null`.
- `formatExtractionSourceLabel` maps every `PriceExtractionSource` value (`shopping`, `json-ld`, `meta`, `microdata`, `embedded-json`, `dom`, `ai-html`, `browser-ai`, `snippet`) to a concise Vietnamese/technical badge label.
- `formatCoverageStatusMeta` returns `{ label, variant }` for all 6 `CompetitorCoverageStatus` values.
- `buildScheduleCronFromPreset` returns `'0 8 * * *'` (`DAILY`), `'0 8 */2 * *'` (`EVERY_2_DAYS`), `'0 8 * * 1'` (`WEEKLY`).

- [ ] **Step 2: Run frontend test to verify it fails**

Run: `npm run test:frontend`
Expected: FAIL (missing `pricing-helpers.ts`).

- [ ] **Step 3: Implement API clients, `pricing-helpers.ts`, and `BrowserRenderingIntegrationSheet.tsx`**

- Follow `SerperIntegrationSheet.tsx` pattern strictly for `BrowserRenderingIntegrationSheet.tsx`: inputs for `Cloudflare Account ID` + `API Token` (password toggle, masked hint when connected, Vietnamese copy explaining Browser Rendering permission `Account > Browser Rendering > Edit`), Sonner toasts, Radix Sheet Title & Description.
- Keep `import type` and union types throughout (no `enum`).

- [ ] **Step 4: Run frontend tests, lint, and build**

Run: `npm run test:frontend && npm run lint && npm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api/pricing.api.ts frontend/src/api/notifications.api.ts frontend/src/api/products.api.ts frontend/src/api/automation.api.ts frontend/src/api/index.ts frontend/src/features/pricing/pricing-helpers.ts frontend/src/features/automation/integrations/BrowserRenderingIntegrationSheet.tsx frontend/src/features/automation/AutomationIntegrationsPage.tsx frontend/test/pricing-helpers.test.ts
git commit -m "feat(frontend): add pricing/notifications API clients, helpers, and Browser Rendering config sheet"
```

---

### Task 9: In-App Notification Bell & Upgraded `/products` Price Scanner Box

**Files:**
- Create: `frontend/src/components/useNotifications.ts`
- Create: `frontend/src/components/NotificationBell.tsx`
- Modify: `frontend/src/components/AppLayout.tsx` (add `/pricing` nav item with `Tag` or `Scale` Lucide icon + render `NotificationBell` in desktop sidebar footer/header and mobile top bar)
- Modify: `frontend/src/features/products/create/ProductPriceScannerBox.tsx`
- Modify: `frontend/src/features/products/useProductsPage.ts`

**Interfaces:**
- Consumes: `notificationsApi` (Task 8), `formatExtractionSourceLabel`, `formatCoverageStatusMeta` (Task 8), `scanCompetitorPrices` (`products.api.ts`)
- Produces:
  - `useNotifications()` hook (loads notifications via async inner effect with `active` flag, polls every 60s, exposes `items`, `unreadCount`, `loading`, `markRead`, `markAllRead`, `refresh`)
  - `<NotificationBell compact?: boolean />` component (Sheet drawer listing alerts, unread red badge, click alert → `markRead` + `navigate(item.actionUrl)`)

- [ ] **Step 1: Implement `useNotifications.ts`, `NotificationBell.tsx`, and wire `AppLayout.tsx`**

- Remember Oxlint `react/only-export-components`: keep `useNotifications` strictly inside `useNotifications.ts`, and `NotificationBell` inside `NotificationBell.tsx`.
- Clicking a `PRICE_ALERT` notification marks it read and navigates to `/pricing?productId=...`.

- [ ] **Step 2: Upgrade `ProductPriceScannerBox.tsx` and `useProductsPage.ts`**

- Add a Switch/Checkbox `"Ẩn sàn TMĐT (Shopee/Lazada)"` (default checked) passed as `excludeMarketplaces` to `scanCompetitorPrices`.
- Render updated `extractionSource` badges using `formatExtractionSourceLabel` (`Shopping`, `JSON-LD`, `Microdata`, `DOM`, `AI`, `Browser`, `Snippet`).
- When `scanMeta.competitorStatuses` is non-empty, display a compact summary bar showing covered vs missing/blocked configured competitor domains (e.g., `"Đối thủ cấu hình: 9/15 có giá · 2 bị chặn · 4 chưa thấy"` with expandable pill list).

- [ ] **Step 3: Run frontend verification**

Run: `npm run lint && npm run build && npm run test:frontend`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/useNotifications.ts frontend/src/components/NotificationBell.tsx frontend/src/components/AppLayout.tsx frontend/src/features/products/create/ProductPriceScannerBox.tsx frontend/src/features/products/useProductsPage.ts
git commit -m "feat(frontend): add in-app NotificationBell and upgrade ProductPriceScannerBox with coverage summary"
```

---

### Task 10: Dedicated `/pricing` Page ("Nghiên cứu & Quản lý giá") + Repo Map & Full Verification

**Files:**
- Create: `frontend/src/features/pricing/usePricingPage.ts`
- Create: `frontend/src/features/pricing/PricingProductsTable.tsx`
- Create: `frontend/src/features/pricing/PricingDetailSheet.tsx`
- Create: `frontend/src/features/pricing/PricingHistoryChart.tsx`
- Create: `frontend/src/features/pricing/PricingSchedulePanel.tsx`
- Create: `frontend/src/features/pricing/PricingPage.tsx`
- Create: `frontend/src/features/pricing/index.ts`
- Modify: `frontend/src/App.tsx:62-77` (add `<Route path="/pricing" element={<PricingPage />} />`)
- Update (generated): `docs/REPO_MAP.md` (via `npm run map`)

**Interfaces:**
- Consumes: `pricingApi`, `seoApi`, `computePriceDiff`, `formatExtractionSourceLabel`, `formatCoverageStatusMeta`, `buildScheduleCronFromPreset` (Task 8)
- Produces: `/pricing` route (`PricingPage`) supporting deep link `/pricing?productId=<id>`

- [ ] **Step 1: Implement `usePricingPage.ts`**

State & actions:
- Loads active SEO sites (`seoApi.listSites()`) and tracked products (`pricingApi.listProducts`) via async inner `loadInitial()` with cleanup flag.
- Reads `?productId=` query param (`useSearchParams`) and automatically opens `PricingDetailSheet` for that product when present.
- Exposes `syncCatalog`, `scanSingleProduct(id, scanMode)`, `toggleMonitor(id, enabled)`, `saveCompetitorLink`, `removeCompetitorLink`, `applyPriceToWooCommerce`, `saveSchedule`, `runScheduleNow` — all with per-action loading state and Vietnamese Sonner toasts.

- [ ] **Step 2: Implement `PricingProductsTable.tsx`, `PricingHistoryChart.tsx`, `PricingDetailSheet.tsx`, `PricingSchedulePanel.tsx`, and `PricingPage.tsx`**

Key UI elements:
- **PageHeader** ("Nghiên cứu & Quản lý giá") with Site `<Select>` (never `value=""`), `"Đồng bộ từ WooCommerce"` button, and top KPI cards (Tổng sản phẩm đồng bộ / Đang cao hơn thị trường / Đang theo dõi định kỳ).
- **Tabs:** `"Danh mục sản phẩm"` and `"Lịch quét định kỳ"`.
- **Catalog filter bar:** Search input + filter pills (`Tất cả`, `Cao hơn thị trường`, `Đang theo dõi`, `Chưa quét`).
- **PricingProductsTable:** Product image + name + SKU + link to store, Giá hiện tại (sale/regular in `font-mono`), Giá thị trường (min – median), Chênh lệch (badge đỏ nếu cao hơn thị trường, xanh nếu cạnh tranh), Switch theo dõi định kỳ, buttons `"Quét nhanh"`, `"Chi tiết"`.
- **PricingDetailSheet (Radix Sheet with Title & Description):**
  - Header actions: `"Quét nhanh (Shopping)"` and `"Quét sâu (Đủ đối thủ + Browser)"`.
  - **Khối cập nhật giá WooCommerce:** inputs `Giá gốc` / `Giá bán`, nút áp dụng gợi ý min/median, mở `ConfirmDialog` xác nhận (hiển thị giá cũ → giá mới) trước khi gọi `applyProductPrice`. Khóa nút + hiện chú thích nếu `wcType !== 'simple'`.
  - **Sub-tabs:**
    1. `Đối thủ cấu hình`: bảng đầy đủ 100% `competitorStatuses`, badge trạng thái (`formatCoverageStatusMeta`), giá, link mở kiểm tra, và form inline `"Gắn / Sửa URL"` (lưu vào `price_competitor_links` với `source = 'MANUAL'`, có nút xóa link thủ công).
    2. `Thị trường Shopping`: danh sách `items` với toggle `"Ẩn sàn TMĐT (Shopee/Lazada)"`, toggle `"Hiện mục AI đã loại"`, badge phân loại biến thể & lý do loại.
    3. `Lịch sử giá`: `<PricingHistoryChart />` dùng Recharts `LineChart` (giá bán mình vs giá thấp nhất thị trường) bọc trong `<div className="h-[240px] w-full min-w-0"><ResponsiveContainer width="100%" height="100%">...`.
- **PricingSchedulePanel:** Toggle bật/tắt quét định kỳ, chọn tần suất (`Hằng ngày 8:00`, `2 ngày/lần`, `Hằng tuần Thứ 2`, hoặc Cron tùy chỉnh), ngưỡng cảnh báo mặc định (`%` & `VNĐ`), số sản phẩm tối đa mỗi lần quét, trạng thái lần chạy gần nhất, và nút `"Chạy quét ngay"`.

- [ ] **Step 3: Wire `/pricing` route in `frontend/src/App.tsx` and regenerate `docs/REPO_MAP.md`**

Run: `npm run map`
Expected: `docs/REPO_MAP.md` updated cleanly with new D1 tables, `PRICE_MONITOR_WORKFLOW` binding, `/api/automation/pricing/*` & `/api/automation/notifications/*` routes, and `/pricing` frontend route.

- [ ] **Step 4: Run full project verification suite**

Run: `npm test && npm run lint && npm run typecheck && npm run build`
Expected: 100% PASS across backend Vitest, frontend Node tests, `map:check`, Oxlint, backend `tsc --noEmit`, and frontend `tsc -b && vite build`.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/features/pricing/ frontend/src/App.tsx docs/REPO_MAP.md
git commit -m "feat(pricing): add /pricing market price research & WooCommerce price update page"
```

---

## Post-Implementation Deployment Checklist (For Operator)

1. Apply D1 migration on production:
   `npm --prefix cloudflare run d1:remote:0009`
2. Deploy Worker + updated frontend assets:
   `npm run deploy`
3. In `/configuration` → **Cloudflare Browser Rendering**, enter Account ID (`b8b8989adf680bd0d3200f810ae515e7`) and a Cloudflare API Token with permission `Account → Browser Rendering → Edit`.
4. In `/configuration` → **iHome Store** → Competitor Domains, fix typo `ecovac.vn` → `ecovacs.com.vn` / `ecovacsvietnam.vn` (and rotate Serper API Key if desired).
5. Open `/pricing` → click **"Đồng bộ từ WooCommerce"** → bật theo dõi các sản phẩm chủ lực → cấu hình **Lịch quét định kỳ**.
