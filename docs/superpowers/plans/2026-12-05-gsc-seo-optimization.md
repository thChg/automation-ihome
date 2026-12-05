# GSC SEO Analysis, Optimization & Analytics Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the closed-loop GSC SEO analysis, safe auto/semi-automated WordPress/Rank Math optimization, 1-Click Rollback, Zalo OA summary notifications, 28-day impact tracking, and `/seo` analytics dashboard directly inside `ihome-automation`.

**Architecture:** Extend the existing Cloudflare Worker (`cloudflare/`) and React/Vite SPA (`frontend/`) with migration `0002_seo_optimization.sql`, a single run-level durable `SeoOptimizationRunWorkflow` (enforcing strict concurrency-1 against `ihomestore.vn`'s LiteSpeed hosting via sequential `step.do` + `step.sleep('3 seconds')` + a D1 active-run lock), a decoupled `WordPressSeoAdapter` backed by the live `ihome/*` + `rank-math/*` MCP JSON-RPC endpoint, and a unified `/seo` dashboard bound to one primary `SEO_GSC_OPTIMIZATION` job.

**Tech Stack:** Cloudflare Workers, Cloudflare Workflows, Cloudflare D1 (SQLite), Hono 4, TypeScript 5.7, Vitest (unit tests in `cloudflare/`), React 19, Vite 8, Axios, Oxlint, Google Search Console API v3, WordPress MCP Adapter JSON-RPC 2.0, Zalo OA API v3.

**Spec:** [docs/superpowers/specs/2026-12-05-gsc-seo-optimization-design.md](file:///Users/chuongdz/Desktop/work/ihome-automation/docs/superpowers/specs/2026-12-05-gsc-seo-optimization-design.md)

## Global Constraints

- Execute all WordPress calls strictly sequentially (`concurrency = 1`) with `3 seconds` Workflow pacing between URLs and exponential backoff (`15s → 45s → 90s`) on `503`/`429`/WAF `text/plain` responses.
- Optimize only `post` and `product` URLs; auto-skip `page`, homepage `/`, category/tag/search/cart/checkout/my-account URLs, and never modify `post_content` on `product` or any post containing Flatsome UX Builder shortcodes (`[section`, `[ux_`, `[row`, `[col`).
- Enforce Rank Math 100/100 guardrails: SEO Title `35–60` chars (no HTML/`&`, contains existing primary focus keyword verbatim NFC case-insensitive when present), Meta Description `120–155` chars (strictly no `&`), never modify `post_title` or `rank_math_focus_keyword`, no hotline other than `0905.663.883`, FAQ HTML restricted to `<h2>`, `<h3>`, `<p>`, `<ul>`, `<li>`, `<strong>`, default `minConfidenceScore = 80`.
- Cap candidate URLs per run at `min(maxUrlsPerRun, 20)` (default `15`) and enforce `cooldownDays = 28` against non-rolled-back `seo_optimization_history` entries and active `PENDING_APPROVAL`/`RUNNING` tasks.
- GSC queries use `dataState: "final"` ending at `today - 3 days`, comparing 28-day current vs 28-day previous periods.
- Primary `SEO_GSC_OPTIMIZATION` job defaults to `dryRun: true`, `autoApplyMeta: false`, weekly Mondays 02:00 `Asia/Ho_Chi_Minh`; toggling Dry-Run on `/seo` persists directly to that job's `job_config.dryRun`.
- Approve & Apply writes only Rank Math Title/Description + optional FAQ block wrapped in `<!-- ihome-seo-faq:start -->...<!-- ihome-seo-faq:end -->`; `content_recommendations` is strictly read-only.
- Notifications go through the existing Zalo OA integration (`notifyZaloGroupIds`); no Telegram/Slack, no Cloudflare R2, no new Cloudflare Queue, no GA4/WooCommerce conversions in Phases 1–3.
- Frontend matches existing `ihome-automation` styling (`#72a440` accent) and passes `npm --prefix frontend run build` and `npm --prefix frontend run lint`; Worker passes `npm --prefix cloudflare run typecheck` and `npm --prefix cloudflare test`.

## Review Focus

1. **Vietnamese NFD vs NFC & `&` entity overflow in Guardrails:** A primary focus keyword stored in decomposed NFD Unicode must still match NFC `new_rank_math_title`, and any `&` in `new_rank_math_title` or `new_rank_math_description` must fail validation because WordPress encodes `&` as `&amp;` (+4 chars). (Pinned in Task 2.)
2. **Stale `RUNNING` D1 lock after an abnormally crashed Workflow:** If a previous `seo_optimization_runs` row stays `RUNNING` for more than 2 hours, `acquireRunLock` must expire it to `FAILED` instead of permanently deadlocking all future runs and retries. (Pinned in Task 6.)
3. **LiteSpeed WAF returning non-JSON `text/plain` or `503`/`429` HTML on WordPress calls:** `McpWordPressSeoAdapter` must throw a typed retryable `WordPressRateLimitError` instead of crashing on `JSON.parse` so `step.do` retries cleanly with backoff. (Pinned in Task 4.)
4. **FAQ replacement preserving content after an existing FAQ block and byte-exact rollback:** Replacing an existing `<h2>Câu hỏi thường gặp</h2>` section in a post that has another `<h2>` afterwards must replace only up to the next `<h2>`, preserving all surrounding images/links, and rollback must restore exact `before_json.content`. (Pinned in Task 2 & Task 7.)
5. **Zero-baseline division by zero in Rule Engine & 28-Day Impact Tracking:** URLs with `prev_clicks = 0` or `baseline_clicks = 0` must never yield `NaN`/`Infinity` in `DECAY` drop ratios or `IMPROVED`/`DECLINED` classification. (Pinned in Task 3 & Task 9.)

---

## File Structure

**Backend (`cloudflare/`):**
- Create: `cloudflare/migrations/0002_seo_optimization.sql` — 7 D1 tables (`gsc_daily_site_metrics`, `gsc_url_snapshots`, `seo_optimization_runs`, `seo_url_tasks`, `seo_optimization_history`, `seo_task_logs`, `seo_tracked_articles`) and indexes.
- Create: `cloudflare/vitest.config.ts` — Vitest config for Worker TypeScript unit tests.
- Create: `cloudflare/src/seo/types.ts` — Shared DTOs, config schema, `DEFAULT_SEO_JOB_CONFIG`, and `parseSeoJobConfig`.
- Create: `cloudflare/src/seo/guardrails.ts` — URL normalization, unsupported URL filter, Flatsome/FAQ detection, deterministic Rank Math 100/100 guardrail validator, safe FAQ append/replace helper.
- Create: `cloudflare/src/seo/gsc.ts` — GSC API client (site list, daily site metrics, page snapshots, top-10 queries per URL), 28d date window calculator, Rule Engine (`LOW_CTR`/`DECAY`/`QUICK_WIN`), opportunity scoring, 28-day impact evaluator.
- Create: `cloudflare/src/seo/wp-adapter.ts` — `WordPressSeoAdapter` interface, `WordPressRateLimitError`, `McpWordPressSeoAdapter` (URL → `post`/`product` resolution, `ihome/*` & `rank-math/*` MCP JSON-RPC calls, draft post status resolver).
- Create: `cloudflare/src/seo/ai.ts` — OpenAI-compatible structured JSON analyzer with HTML length truncation (12,000 chars preserving intro/H2/H3/conclusion) and Rank Math system prompt.
- Create: `cloudflare/src/seo/apply.ts` — Shared `applyTaskToWordPress`, `rollbackHistoryRecord`, and `sendZaloRunSummary`.
- Create: `cloudflare/src/seo/workflow.ts` — `SeoOptimizationRunWorkflow` (`acquireRunLock`, GSC sync, draft article permalink sync, 28d impact eval, sequential per-URL `step.do` + `step.sleep('3 seconds')`, single-URL retry mode, finalize + Zalo notify).
- Create: `cloudflare/src/seo/routes.ts` — Hono router mounted at `/api/automation/seo` (config auto-provision, runs, overview, tasks, logs, approve, reject, retry, history, rollback, tracked-articles).
- Modify: `cloudflare/package.json` — Add `vitest`, `test`, `d1:local:0002`, `d1:remote:0002`.
- Modify: `cloudflare/wrangler.jsonc` — Register `SEO_OPT_WORKFLOW` (`SeoOptimizationRunWorkflow`).
- Modify: `cloudflare/src/types.ts` — Add `SEO_OPT_WORKFLOW` binding type.
- Modify: `cloudflare/src/db.ts` — Add new SEO JSON columns to `JSON_COLUMNS`.
- Modify: `cloudflare/src/index.ts` — Export `SeoOptimizationRunWorkflow`.
- Modify: `cloudflare/src/queue.ts` — Dispatch `SEO_GSC_OPTIMIZATION` to `SEO_OPT_WORKFLOW`.
- Modify: `cloudflare/src/api.ts` — Allow `SEO_GSC_OPTIMIZATION` in job routes, add `webmasters.readonly` Google OAuth scope, add `/api/automation/integrations/google/gsc-sites` and `/gsc-property`, mount `seoRoutes`.
- Modify: `cloudflare/src/execution.ts` — Upsert `seo_tracked_articles` after WordPress post publish/draft.
- Tests: `cloudflare/test/*.test.ts` (one focused test suite per module).

**Frontend (`frontend/`):**
- Create: `frontend/src/api/seo.api.ts` — Typed Axios client for `/automation/seo/*` and Google GSC endpoints.
- Create: `frontend/src/features/seo/SeoTrendChart.tsx` — Lightweight SVG dual-series trend chart (Clicks & Impressions, current 28d vs previous 28d, `#72a440` accent).
- Create: `frontend/src/features/seo/SeoDiffModal.tsx` — Side-by-side Before/After Diff drawer with editable Title/Meta/FAQ, existing FAQ keep/replace toggle, read-only `content_recommendations` checklist, Top 10 GSC queries, guardrail badges, Approve & Reject buttons.
- Create: `frontend/src/features/seo/SeoDashboardPage.tsx`, `SeoDashboard.css`, `index.ts` — Unified `/seo` page with KPI cards, persistent `[Dry-Run]` toggle, `[Đồng bộ & Chạy]` / `[Chỉ đồng bộ GSC]`, 5s live polling, 3 tabs (`Đợt chạy & Chờ duyệt`, `Lịch sử & Impact 28d` with 1-Click Rollback, `Bài mới AI`), and inline task log viewer.
- Modify: `frontend/src/api/automation.api.ts`, `frontend/src/api/index.ts` — Add `SEO_GSC_OPTIMIZATION` to `JobType` and export `seoApi`.
- Modify: `frontend/src/features/automation/AutomationIntegrationsPage.tsx` — Show GSC scope status, reconnect prompt if missing `webmasters.readonly`, and GSC Property selector (`gsc-sites` + `gsc-property`).
- Modify: `frontend/src/components/AppLayout.tsx`, `frontend/src/App.tsx` — Add `/seo` nav item and route.

---

## Phase 1: Foundation, GSC Sync, Dry-Run Workflow & Dashboard

### Task 1: D1 Migration, Shared SEO Types & Test Harness Setup

**Files:**
- Create: `cloudflare/migrations/0002_seo_optimization.sql`
- Create: `cloudflare/vitest.config.ts`
- Create: `cloudflare/src/seo/types.ts`
- Modify: `cloudflare/package.json`
- Modify: `cloudflare/wrangler.jsonc`
- Modify: `cloudflare/src/types.ts`
- Modify: `cloudflare/src/db.ts`
- Test: `cloudflare/test/types.test.ts`

**Interfaces:**
- Consumes: `JsonRecord` from `cloudflare/src/types.ts`
- Produces:
  - D1 tables defined verbatim in Spec §4.6
  - `cloudflare/src/seo/types.ts`: `SeoRunMode`, `SeoIssueType`, `SeoActionScope`, `SeoTaskStatus`, `SeoImpactStatus`, `SeoJobConfig`, `DEFAULT_SEO_JOB_CONFIG`, `parseSeoJobConfig(raw: unknown): SeoJobConfig`, `SeoAiProposal`, `SeoWpSnapshot`, `SeoWorkflowParams` (`{ executionId: number; runId?: number; retryTaskId?: number }`)
  - `cloudflare/src/types.ts`: `SEO_OPT_WORKFLOW: WorkflowBinding<SeoWorkflowParams>`

- [ ] **Step 1: Install Vitest & add scripts in `cloudflare/package.json`**

Run: `npm --prefix cloudflare install -D vitest`
Add scripts to `cloudflare/package.json`: `"test": "vitest run"`, `"d1:local:0002": "wrangler d1 execute ihome-automation --local --file=migrations/0002_seo_optimization.sql"`, `"d1:remote:0002": "wrangler d1 execute ihome-automation --remote --file=migrations/0002_seo_optimization.sql"`.
Create `cloudflare/vitest.config.ts` targeting `test/**/*.test.ts` with `environment: 'node'`.

- [ ] **Step 2: Write the failing test in `cloudflare/test/types.test.ts`**

```ts
import { describe, expect, it } from 'vitest'
import { DEFAULT_SEO_JOB_CONFIG, parseSeoJobConfig } from '../src/seo/types'

describe('parseSeoJobConfig', () => {
  it('applies safe defaults when config is empty', () => {
    const cfg = parseSeoJobConfig({})
    expect(cfg.dryRun).toBe(true)
    expect(cfg.autoApplyMeta).toBe(false)
    expect(cfg.maxUrlsPerRun).toBe(15)
    expect(cfg.cooldownDays).toBe(28)
    expect(cfg.minConfidenceScore).toBe(80)
    expect(cfg.rules.lowCtr).toEqual({ maxPosition: 5, minImpressions: 200, maxCtr: 0.02 })
    expect(cfg.rules.quickWin).toEqual({ minPosition: 5.01, maxPosition: 20, minImpressions: 150 })
    expect(cfg.rules.decay).toEqual({ minPrevClicks: 20, maxClickDropRatio: -0.30 })
  })

  it('clamps maxUrlsPerRun to hard ceiling 20 and preserves valid overrides', () => {
    const cfg = parseSeoJobConfig({ dryRun: false, autoApplyMeta: true, maxUrlsPerRun: 99, notifyZaloGroupIds: ['g1', 'g1', ''] })
    expect(cfg.dryRun).toBe(false)
    expect(cfg.autoApplyMeta).toBe(true)
    expect(cfg.maxUrlsPerRun).toBe(20)
    expect(cfg.notifyZaloGroupIds).toEqual(['g1'])
  })

  it('exposes DEFAULT_SEO_JOB_CONFIG matching spec defaults', () => {
    expect(DEFAULT_SEO_JOB_CONFIG.mode).toBe('SYNC_AND_OPTIMIZE')
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/types.test.ts`
Expected: FAIL with module `../src/seo/types` not found.

- [ ] **Step 4: Create `cloudflare/migrations/0002_seo_optimization.sql` and `cloudflare/src/seo/types.ts`, update `wrangler.jsonc`, `src/types.ts`, `src/db.ts`**

- Copy the 7 SQL tables and indexes verbatim from Spec §4.6 into `cloudflare/migrations/0002_seo_optimization.sql`.
- Implement `cloudflare/src/seo/types.ts` with all exported types and `parseSeoJobConfig(raw: unknown): SeoJobConfig` clamping `maxUrlsPerRun` to `[1, 20]`, `cooldownDays` to `[1, 90]`, `minConfidenceScore` to `[0, 100]`, deduplicating `notifyZaloGroupIds`.
- Update `cloudflare/src/types.ts`: make `WorkflowBinding<T = { executionId: number }>` generic and add `SEO_OPT_WORKFLOW: WorkflowBinding<SeoWorkflowParams>`.
- Update `cloudflare/wrangler.jsonc`: add `{ "name": "seo-optimization-run-workflow", "binding": "SEO_OPT_WORKFLOW", "class_name": "SeoOptimizationRunWorkflow" }` to `workflows`.
- Update `cloudflare/src/db.ts`: add `'guardrail_issues'`, `'top_queries_json'`, `'before_json'`, `'proposal_json'`, `'after_json'`, `'token_usage_json'` to `JSON_COLUMNS`.

- [ ] **Step 5: Apply migration locally and verify tests + typecheck pass**

Run:
```bash
npm --prefix cloudflare run d1:local:0002
npm --prefix cloudflare test -- test/types.test.ts
npm --prefix cloudflare run typecheck
```
Expected: SQL executes with 0 errors; all tests in `types.test.ts` PASS; `typecheck` exits 0.

- [ ] **Step 6: Commit**

```bash
git add cloudflare/migrations/0002_seo_optimization.sql cloudflare/vitest.config.ts cloudflare/src/seo/types.ts cloudflare/test/types.test.ts cloudflare/package.json cloudflare/wrangler.jsonc cloudflare/src/types.ts cloudflare/src/db.ts
git commit -m "feat(seo): add D1 migration, SEO config types, and vitest harness"
```

---

### Task 2: Guardrails, URL Normalization & Safe FAQ Merge Helpers

**Files:**
- Create: `cloudflare/src/seo/guardrails.ts`
- Test: `cloudflare/test/guardrails.test.ts`

**Interfaces:**
- Consumes: `SeoAiProposal`, `SeoActionScope`, `SeoJobConfig` from `cloudflare/src/seo/types.ts`
- Produces:
  - `normalizeSeoUrl(rawUrl: string): string` (strips query/hash, normalizes trailing slash, lowercases host)
  - `isUnsupportedSeoUrl(rawUrl: string): boolean` (true for `/`, `/category/`, `/tag/`, `/danh-muc/`, `/search`, `/cart`, `/gio-hang`, `/checkout`, `/thanh-toan`, `/my-account`, `/tai-khoan`, `/wp-admin`, `/page/`)
  - `hasFlatsomeShortcodes(html: string): boolean`
  - `hasExistingFaqSection(html: string): boolean`
  - `validateSeoProposal(input: { postType: 'post' | 'product'; hasFlatsome: boolean; hasExistingFaq: boolean; focusKeyword: string | null; proposal: SeoAiProposal; minConfidenceScore: number }): { passed: boolean; effectiveScope: SeoActionScope; issues: string[] }`
  - `mergeFaqIntoContent(html: string, faqHtml: string, mode: 'append' | 'replace'): string`

- [ ] **Step 1: Write the failing tests in `cloudflare/test/guardrails.test.ts`**

Include tests covering:
1. `normalizeSeoUrl` strips `?utm_source=x#top`, lowercases host, normalizes trailing slash; `isUnsupportedSeoUrl` flags `/`, `/gio-hang/`, `/danh-muc/robot/`, `/checkout/`, and allows `/ecovacs-deebot-t30-pro/` and `/top-robot-hut-bui/`.
2. `hasFlatsomeShortcodes` detects `[section`, `[ux_banner`, `[row`, `[col` case-insensitively and returns false on clean HTML.
3. `validateSeoProposal`:
   - Passes valid `META_ONLY` proposal (title 48 chars containing primary focus keyword, description 142 chars without `&`, confidence 88).
   - **Review Focus #1 (NFD/NFC + `&` overflow):** Matches NFD-decomposed Vietnamese primary focus keyword (`'ma\u0301y ta\u0306m nu\u031bo\u031b\u0301c'`) against NFC title (`'Đánh giá máy tăm nước chính hãng tại iHome Store'`), AND rejects any `&` inside `new_rank_math_title` or `new_rank_math_description`.
   - Rejects title `< 35` or `> 60` chars, description `< 120` or `> 155` chars, `confidence_score < minConfidenceScore`, non-allowed hotline (e.g. `0988.111.222`), and disallowed FAQ tags (`<script>`, `<h1>`, `[ux_text]`).
   - Forces `effectiveScope = 'META_ONLY'` when `postType === 'product'` or `hasFlatsome === true`, ignoring `suggested_faq_html`.
   - Defaults `effectiveScope = 'META_ONLY'` when `hasExistingFaq === true` unless explicitly replacing.
4. **Review Focus #4 (FAQ merge & next-H2 preservation):**
   - `mergeFaqIntoContent(html, faq, 'append')` wraps FAQ in `<!-- ihome-seo-faq:start -->...<!-- ihome-seo-faq:end -->` at end of content without touching existing images/`alt`/links.
   - `mergeFaqIntoContent(htmlWithFaqAndNextH2, newFaq, 'replace')` replaces only from `<h2>Câu hỏi thường gặp</h2>` up to (not including) the following `<h2>Xem thêm tại iHome Store</h2>`, preserving `<img alt="...">` and links after it.
   - Replacing a previously marker-wrapped FAQ replaces only the marker block cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/guardrails.test.ts`
Expected: FAIL with module `../src/seo/guardrails` not found.

- [ ] **Step 3: Implement `cloudflare/src/seo/guardrails.ts`**

Implement all 6 exported functions matching the exact spec values:
- Primary focus keyword extraction: split `focusKeyword` by `,`, take index `0`, `.trim().normalize('NFC').toLowerCase()`. Compare against `new_rank_math_title.normalize('NFC').toLowerCase()`.
- Hotline regex: detect Vietnamese phone patterns (`0\d{2,3}[.\-\s]?\d{3}[.\-\s]?\d{3,4}`) and flag any digits sequence not equal to `0905663883`.
- FAQ HTML sanitizer/validator: reject `<script`, `<style`, `<iframe`, `<h1`, `on\w+=`, or `[a-z_]+` WP shortcodes; allow only `h2`, `h3`, `p`, `ul`, `li`, `strong`, `b`, `br`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm --prefix cloudflare test -- test/guardrails.test.ts`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/guardrails.ts cloudflare/test/guardrails.test.ts
git commit -m "feat(seo): add Rank Math guardrails, URL filters, and safe FAQ merge"
```

---

### Task 3: GSC API Client, 28-Day Rule Engine & Google OAuth Scope Expansion

**Files:**
- Create: `cloudflare/src/seo/gsc.ts`
- Modify: `cloudflare/src/api.ts:441-531`
- Test: `cloudflare/test/gsc.test.ts`

**Interfaces:**
- Consumes: `googleAccessToken`, `integrationCredentials`, `integrationConfig` from `cloudflare/src/integrations.ts`; `SeoJobConfig`, `SeoIssueType`, `SeoImpactStatus` from `cloudflare/src/seo/types.ts`; `normalizeSeoUrl`, `isUnsupportedSeoUrl` from `cloudflare/src/seo/guardrails.ts`
- Produces:
  - `computeGscPeriods(now?: Date): { currentStart: string; currentEnd: string; prevStart: string; prevEnd: string }` (`currentEnd = today - 3 days`, 28-day inclusive windows)
  - `listGscSites(accessToken: string): Promise<Array<{ siteUrl: string; permissionLevel: string }>>`
  - `fetchGscDailySiteMetrics(accessToken: string, siteUrl: string, startDate: string, endDate: string): Promise<GscDailyMetric[]>`
  - `fetchGscPageMetrics(accessToken: string, siteUrl: string, startDate: string, endDate: string): Promise<GscPageMetric[]>`
  - `fetchGscTopQueriesForUrl(accessToken: string, siteUrl: string, pageUrl: string, startDate: string, endDate: string, limit?: number): Promise<GscQueryMetric[]>`
  - `classifyAndRankCandidates(current: GscPageMetric[], previous: GscPageMetric[], config: SeoJobConfig, blockedUrls: Set<string>): GscCandidateUrl[]`
  - `evaluateImpactStatus(baseline: GscMetricTotals, post28d: GscMetricTotals): SeoImpactStatus`
  - API routes in `cloudflare/src/api.ts`:
    - Updated `GET /api/automation/integrations/google/authorize` scope: `'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/webmasters.readonly'` (and callback saves `scopes: ['spreadsheets', 'webmasters.readonly']`)
    - `GET /api/automation/integrations/google/gsc-sites`
    - `POST /api/automation/integrations/google/gsc-property` (`{ siteUrl }`)

- [ ] **Step 1: Write the failing tests in `cloudflare/test/gsc.test.ts`**

Include tests covering:
1. `computeGscPeriods(new Date('2026-12-05T00:00:00Z'))` returns `currentEnd: '2026-12-02'`, `currentStart: '2026-11-05'`, `prevEnd: '2026-11-04'`, `prevStart: '2026-10-08'` (each 28 days inclusive).
2. `classifyAndRankCandidates`:
   - Prioritizes `LOW_CTR` (`position <= 5`, `impressions >= 200`, `ctr < 0.02`) over `DECAY` (`prev_clicks >= 20`, drop `<= -0.30`) over `QUICK_WIN` (`5 < position <= 20`, `impressions >= 150`).
   - Excludes URLs in `blockedUrls` (cooldown/active tasks) and unsupported URLs (`/`, `/gio-hang/`).
   - Caps output at `min(config.maxUrlsPerRun, 20)` sorted by `opportunityScore` descending.
   - **Review Focus #5 (Zero-baseline division by zero):** URL with `prev_clicks: 0` does NOT trigger `DECAY` and produces finite `opportunityScore` (no `NaN`/`Infinity`).
3. `evaluateImpactStatus`:
   - Returns `'IMPROVED'` when clicks grow `>= +10%`, OR CTR increases `>= +0.005`, OR position improves `>= 1.0` (lower number).
   - Returns `'DECLINED'` when clicks drop `<= -15%` (with `baseline.clicks > 0`).
   - **Review Focus #5:** When `baseline.clicks === 0` and `post28d.clicks === 0`, returns `'NO_CHANGE'` (no `NaN`); when `baseline.clicks === 0` and `post28d.clicks >= 3`, returns `'IMPROVED'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/gsc.test.ts`
Expected: FAIL with module `../src/seo/gsc` not found.

- [ ] **Step 3: Implement `cloudflare/src/seo/gsc.ts` and update `cloudflare/src/api.ts`**

- Implement GSC Search Analytics requests (`dataState: 'final'`, `rowLimit: 1000`, `AbortSignal.timeout(30_000)`), pure `computeGscPeriods`, `classifyAndRankCandidates`, and `evaluateImpactStatus`.
- In `cloudflare/src/api.ts`: update Google OAuth scope to include `https://www.googleapis.com/auth/webmasters.readonly`, store both scopes in callback config (preserving existing `gscSiteUrl` if already set), and add `GET /api/automation/integrations/google/gsc-sites` + `POST /api/automation/integrations/google/gsc-property`.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npm --prefix cloudflare test -- test/gsc.test.ts
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/gsc.ts cloudflare/src/api.ts cloudflare/test/gsc.test.ts
git commit -m "feat(seo): add GSC API client, 28d rule engine, and webmasters OAuth scope"
```

---

### Task 4: WordPress SEO Adapter (`McpWordPressSeoAdapter`) & AI Analyzer

**Files:**
- Create: `cloudflare/src/seo/wp-adapter.ts`
- Create: `cloudflare/src/seo/ai.ts`
- Test: `cloudflare/test/wp-adapter.test.ts`
- Test: `cloudflare/test/ai.test.ts`

**Interfaces:**
- Consumes: `integrationCredentials`, `integrationConfig` from `cloudflare/src/integrations.ts`; `hasFlatsomeShortcodes`, `hasExistingFaqSection`, `normalizeSeoUrl` from `cloudflare/src/seo/guardrails.ts`; `SeoAiProposal`, `SeoWpSnapshot`, `SeoIssueType` from `cloudflare/src/seo/types.ts`
- Produces:
  - `cloudflare/src/seo/wp-adapter.ts`:
    - `WordPressRateLimitError extends Error` (`statusCode: number`, `retryable: true`)
    - `WordPressSeoAdapter` interface (`resolveAndFetchByUrl`, `resolvePostStatusById`, `updateSeoMeta`, `updatePostContent`, `analyzePostSeo`, `purgePostCache`)
    - `createWordPressSeoAdapter(env: CloudflareEnv): Promise<WordPressSeoAdapter>` (returns `McpWordPressSeoAdapter`)
  - `cloudflare/src/seo/ai.ts`:
    - `truncateHtmlForPrompt(html: string, maxChars?: number): string` (default `12000`, preserves intro, all `<h2>`/`<h3>`, conclusion)
    - `analyzeUrlWithAi(env: CloudflareEnv, input: { snapshot: SeoWpSnapshot; issueType: SeoIssueType; gscMetrics: { clicks: number; impressions: number; ctr: number; position: number; prevClicks: number }; topQueries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }> }): Promise<{ proposal: SeoAiProposal; tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number } }>`

- [ ] **Step 1: Write the failing tests in `cloudflare/test/wp-adapter.test.ts` and `cloudflare/test/ai.test.ts`**

In `wp-adapter.test.ts` (mocking global `fetch`):
1. `resolveAndFetchByUrl` extracts slug, checks `/wp-json/wp/v2/posts?slug=...` then `/wp-json/wp/v2/product?slug=...` sequentially (never in parallel), verifies normalized `link` matches requested URL, then calls `ihome/get-post-content` via JSON-RPC and sets `hasFlatsomeShortcodes` and `hasExistingFaq`.
2. Returns `null` when URL slug does not match any `post` or `product` (or when `link` path differs).
3. **Review Focus #3 (LiteSpeed WAF 503 / `text/plain`):** When `fetch` returns HTTP `503`, `429`, or HTTP `200` with `content-type: text/plain`, adapter throws `WordPressRateLimitError` (`retryable === true`) instead of raw `SyntaxError`.
4. `updateSeoMeta` calls `ihome/update-post-seo`, `updatePostContent` calls `ihome/update-post-content`, `purgePostCache` calls `ihome/purge-cache` with `{ scope: 'post', post_id }`, `analyzePostSeo` calls `rank-math/analyze-post-content`, and `resolvePostStatusById` fetches `/wp-json/wp/v2/posts/{id}?_fields=status,link,title`.

In `ai.test.ts` (mocking global `fetch` and D1 `AI` integration config):
1. `truncateHtmlForPrompt` preserves intro paragraph, all `<h2>`/`<h3>` headings, and concluding paragraph while staying `<= 12000` chars on a 30,000-char HTML input.
2. `analyzeUrlWithAi` parses structured JSON response (`reason`, `action_scope`, `new_rank_math_title`, `new_rank_math_description`, `suggested_faq_html`, `content_recommendations`, `confidence_score`) and extracts `usage.prompt_tokens`/`completion_tokens`/`total_tokens`; throws descriptive error if required fields are missing.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm --prefix cloudflare test -- test/wp-adapter.test.ts test/ai.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `cloudflare/src/seo/wp-adapter.ts` and `cloudflare/src/seo/ai.ts`**

- In `wp-adapter.ts`: execute every HTTP call strictly sequentially with `AbortSignal.timeout(25_000)` and handle both JSON and SSE (`data: {...}`) MCP Adapter responses cleanly. Classify `status === 503 || status === 429` or non-JSON/non-SSE content-type as `WordPressRateLimitError`.
- In `ai.ts`: reuse existing `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` and `integrationConfig(env, 'AI')`; embed the `ihomestore-rankmath-seo` rules (Vietnamese, SEO title 45–60 chars containing primary focus keyword, meta description 130–155 chars without `&`, iHome Store brand, `product` = `META_ONLY`) in the system prompt.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npm --prefix cloudflare test -- test/wp-adapter.test.ts test/ai.test.ts
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/wp-adapter.ts cloudflare/src/seo/ai.ts cloudflare/test/wp-adapter.test.ts cloudflare/test/ai.test.ts
git commit -m "feat(seo): add MCP WordPress SEO adapter and structured AI analyzer"
```

---

### Task 5: Primary SEO Config, Run Trigger & Read APIs (`/api/automation/seo/*`)

**Files:**
- Create: `cloudflare/src/seo/routes.ts`
- Modify: `cloudflare/src/api.ts:250-305` (allow `SEO_GSC_OPTIMIZATION` job type and mount `seoRoutes`)
- Modify: `cloudflare/src/queue.ts:55-68` (dispatch `SEO_GSC_OPTIMIZATION` to `SEO_OPT_WORKFLOW`)
- Test: `cloudflare/test/seo-routes.test.ts`

**Interfaces:**
- Consumes: `parseSeoJobConfig`, `DEFAULT_SEO_JOB_CONFIG` from `cloudflare/src/seo/types.ts`; `calculateNextExecution` from `cloudflare/src/schedule.ts`; `dispatchExecution` from `cloudflare/src/queue.ts`; `serializeRow`, `serializeRows`, `parseId`, `nowIso`, `json` from `cloudflare/src/db.ts`
- Produces:
  - `ensurePrimarySeoJob(env: CloudflareEnv, userId: number): Promise<PrimarySeoJobRow>` (auto-provisions default `SEO_GSC_OPTIMIZATION` job on Monday 02:00 `Asia/Ho_Chi_Minh`, `dryRun: true`, `autoApplyMeta: false` if missing)
  - Hono sub-router `seoRoutes` mounted at `/api/automation/seo`:
    - `GET /config` & `PATCH /config` (persists `dryRun`, `autoApplyMeta`, `siteUrl`, `maxUrlsPerRun`, `cooldownDays`, `minConfidenceScore`, `notifyZaloGroupIds`, `rules`, `status`, `scheduleConfig`)
    - `POST /runs` (`{ mode?: 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE' }` → `409` if a non-stale `RUNNING` run exists, otherwise persists effective `{ ...jobConfig, mode }` into `automation_executions.input_snapshot`, creates run + dispatches workflow and returns `202`)
    - `GET /overview?days=28` (site KPIs + deltas vs prior window, daily chart series, pending approval count, 28d impact summary, latest active/completed run)
    - `GET /runs` & `GET /runs/:id` (run metadata + ordered `seo_url_tasks`)
    - `GET /tasks/:id/logs`
    - `POST /tasks/:id/reject` (marks task `SKIPPED`)
    - `GET /history`
    - `GET /tracked-articles`

- [ ] **Step 1: Write the failing tests in `cloudflare/test/seo-routes.test.ts`**

Using an in-memory D1 stub / SQLite mock for `seoRoutes.fetch(...)`:
1. `GET /config` auto-provisions one `SEO_GSC_OPTIMIZATION` job with `dryRun: true`, `autoApplyMeta: false`, `timezone: 'Asia/Ho_Chi_Minh'` when none exists, and returns the existing job on subsequent calls.
2. `PATCH /config` with `{ dryRun: false }` persists directly to `automation_jobs.job_config` so subsequent `GET /config` returns `dryRun: false` and rejects invalid `maxUrlsPerRun` or preserves clamping `<= 20`.
3. `POST /runs` returns `409` when an active `RUNNING` row exists in `seo_optimization_runs` (started `< 2 hours` ago), and returns `202` + invokes `SEO_OPT_WORKFLOW.create` when idle.
4. `GET /overview?days=28` aggregates current vs previous 28-day totals (`clicks`, `impressions`, `ctr`, `position`) cleanly when tables are empty (zeros, no `NaN`) and when populated.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/seo-routes.test.ts`
Expected: FAIL with module `../src/seo/routes` not found.

- [ ] **Step 3: Implement `cloudflare/src/seo/routes.ts` and wire into `api.ts` and `queue.ts`**

- Implement all Phase 1 read/config/run/reject endpoints (Approve, Retry, Rollback endpoints will be attached in Tasks 7–8 to keep each task strictly testable).
- In `cloudflare/src/api.ts`: add `'SEO_GSC_OPTIMIZATION'` to the allowed `jobType` arrays in `POST/PATCH /api/automation/jobs` and mount `api.route('/api/automation/seo', seoRoutes)`.
- In `cloudflare/src/queue.ts`: handle `row.job_type === 'SEO_GSC_OPTIMIZATION'` by invoking `env.SEO_OPT_WORKFLOW.create({ id: row.execution_id, params: { executionId: row.id } })` and marking `automation_execution_queue.status = 'RUNNING'`.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npm --prefix cloudflare test -- test/seo-routes.test.ts
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/routes.ts cloudflare/src/api.ts cloudflare/src/queue.ts cloudflare/test/seo-routes.test.ts
git commit -m "feat(seo): add primary SEO config, run trigger, and overview API routes"
```

---

### Task 6: Sequential `SeoOptimizationRunWorkflow` (Phase 1 Dry-Run & Lock)

**Files:**
- Create: `cloudflare/src/seo/workflow.ts`
- Modify: `cloudflare/src/index.ts` (export `SeoOptimizationRunWorkflow`)
- Test: `cloudflare/test/workflow.test.ts`

**Interfaces:**
- Consumes: `parseSeoJobConfig`, `SeoWorkflowParams` from `cloudflare/src/seo/types.ts`; `computeGscPeriods`, `fetchGscDailySiteMetrics`, `fetchGscPageMetrics`, `fetchGscTopQueriesForUrl`, `classifyAndRankCandidates` from `cloudflare/src/seo/gsc.ts`; `createWordPressSeoAdapter` from `cloudflare/src/seo/wp-adapter.ts`; `analyzeUrlWithAi` from `cloudflare/src/seo/ai.ts`; `validateSeoProposal` from `cloudflare/src/seo/guardrails.ts`
- Produces:
  - `STALE_RUN_TIMEOUT_MS = 2 * 60 * 60 * 1000` (2 hours)
  - `acquireRunLock(db: D1Database, currentRunId: number, now?: Date): Promise<{ acquired: boolean; expiredRunIds: number[] }>`
  - `SeoOptimizationRunWorkflow extends WorkflowEntrypoint<CloudflareEnv, SeoWorkflowParams>`
  - Helper `processSingleUrlTask(...)` cleanly separable for Phase 2 Auto-Apply & Single-URL Retry hooks

- [ ] **Step 1: Write the failing tests in `cloudflare/test/workflow.test.ts`**

1. **Review Focus #2 (Stale `RUNNING` lock expiration):**
   - `acquireRunLock` returns `{ acquired: false }` when another `seo_optimization_runs` row is `RUNNING` with `started_at` 10 minutes ago.
   - `acquireRunLock` expires a `RUNNING` row with `started_at` 3 hours ago (`> 2 hours`) to `status = 'FAILED'`, returns `{ acquired: true, expiredRunIds: [staleId] }`.
2. Dry-Run end-to-end orchestration test (with mocked `step.do`, `step.sleep`, GSC, WP adapter, AI analyzer):
   - Runs `gsc-sync-and-filter`, inserts `gsc_daily_site_metrics`, `gsc_url_snapshots`, and `seo_url_tasks`.
   - Processes 2 URLs **strictly sequentially**, calling `step.sleep('pace-...', '3 seconds')` between them.
   - When `dryRun: true`, never calls `wpAdapter.updateSeoMeta` or `wpAdapter.updatePostContent`, sets task status `DRY_RUN_READY`, records `before_json`, `proposal_json`, `token_usage_json`, and writes `seo_task_logs`.
   - When URL #1 throws an unrecoverable error, marks URL #1 `FAILED`, continues to URL #2, and finalizes run as `PARTIAL_FAILED` with accurate counters.
   - When `mode === 'SYNC_ONLY'`, skips per-URL WP/AI loop and completes run cleanly after GSC sync.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/workflow.test.ts`
Expected: FAIL with module `../src/seo/workflow` not found.

- [ ] **Step 3: Implement `cloudflare/src/seo/workflow.ts` and export from `cloudflare/src/index.ts`**

- Implement `SeoOptimizationRunWorkflow` reading effective run config from `automation_executions.input_snapshot` (falling back to `automation_jobs.job_config`), with durable `step.do` retry options (`limit: 3`, `delay: '15 seconds'`, `backoff: 'exponential'`) for WordPress/GSC steps and isolated `step.do` for `ai-analyze-${taskId}` so WordPress failures never re-spend AI tokens.
- Add `step.sleep(\`pace-\${task.id}\`, '3 seconds')` after every WordPress-touching task.
- Export `SeoOptimizationRunWorkflow` from `cloudflare/src/index.ts`.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npm --prefix cloudflare test -- test/workflow.test.ts
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/workflow.ts cloudflare/src/index.ts cloudflare/test/workflow.test.ts
git commit -m "feat(seo): implement sequential SeoOptimizationRunWorkflow with D1 lock and Dry-Run"
```

---

## Phase 2: Auto-Apply Metadata, 1-Click Rollback, Single-URL Retry & Zalo OA Notifications

### Task 7: Shared Apply Engine, 1-Click Rollback & Zalo OA Summary Service

**Files:**
- Create: `cloudflare/src/seo/apply.ts`
- Test: `cloudflare/test/apply.test.ts`

**Interfaces:**
- Consumes: `WordPressSeoAdapter` from `cloudflare/src/seo/wp-adapter.ts`; `validateSeoProposal`, `mergeFaqIntoContent` from `cloudflare/src/seo/guardrails.ts`; `integrationCredentials` from `cloudflare/src/integrations.ts`; `SeoWpSnapshot`, `SeoAiProposal` from `cloudflare/src/seo/types.ts`
- Produces:
  - `applyTaskToWordPress(env: CloudflareEnv, wpAdapter: WordPressSeoAdapter, input: { taskId: number; appliedBy: string; overrides?: { seoTitle?: string; seoDescription?: string; applyFaq?: boolean; replaceExistingFaq?: boolean; faqHtml?: string }; skipDryRunCheck?: boolean }): Promise<{ historyId: number; actionScope: SeoActionScope; rankMathSummary: unknown }>`
  - `rollbackHistoryRecord(env: CloudflareEnv, wpAdapter: WordPressSeoAdapter, historyId: number, userId: number): Promise<{ historyId: number; wpPostId: number; restoredContent: boolean }>`
  - `sendZaloRunSummary(env: CloudflareEnv, input: { runId: number; dryRun: boolean; totalUrls: number; appliedUrls: number; pendingApprovalUrls: number; failedUrls: number; totalTokens: number; groupIds: string[]; dashboardUrl?: string }): Promise<{ sent: number; failed: number }>`

- [ ] **Step 1: Write the failing tests in `cloudflare/test/apply.test.ts`**

1. `applyTaskToWordPress` (`META_ONLY`, `appliedBy: 'AUTO'`): re-runs `validateSeoProposal`, calls `wpAdapter.updateSeoMeta`, `wpAdapter.purgePostCache`, and `wpAdapter.analyzePostSeo` (non-blocking if analyze throws), inserts `seo_optimization_history` with `before_json`, `after_json`, baseline GSC metrics, and updates `seo_url_tasks.status = 'APPLIED'`.
2. `applyTaskToWordPress` for `product` rejects/strips FAQ even if `overrides.applyFaq = true` and never calls `wpAdapter.updatePostContent`.
3. **Review Focus #4 (Byte-exact rollback):**
   - `rollbackHistoryRecord` on a `META_AND_FAQ` history item calls `wpAdapter.updateSeoMeta` with exact `before_json.rankMath`, calls `wpAdapter.updatePostContent` with exact byte-for-byte `before_json.content`, calls `wpAdapter.purgePostCache`, sets `is_rolled_back = 1`, `rolled_back_by = userId`, and logs to `seo_task_logs`.
   - `rollbackHistoryRecord` on a `META_ONLY` history item calls `wpAdapter.updateSeoMeta` and does NOT call `wpAdapter.updatePostContent`.
   - Calling `rollbackHistoryRecord` twice on an already rolled-back record throws `409`.
4. `sendZaloRunSummary` posts a concise Vietnamese summary (`<= 1800` chars) to `https://openapi.zalo.me/v3.0/oa/group/message` for each unique `groupId` using `ZALO` credentials, and silently returns `{ sent: 0, failed: 0 }` when `groupIds` is empty or Zalo is disconnected.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/apply.test.ts`
Expected: FAIL with module `../src/seo/apply` not found.

- [ ] **Step 3: Implement `cloudflare/src/seo/apply.ts`**

Implement `applyTaskToWordPress`, `rollbackHistoryRecord`, and `sendZaloRunSummary` ensuring every WordPress call executes sequentially and `analyzePostSeo` errors are logged as `WARN` without failing the apply.

- [ ] **Step 4: Run tests and typecheck**

Run:
```bash
npm --prefix cloudflare test -- test/apply.test.ts
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/apply.ts cloudflare/test/apply.test.ts
git commit -m "feat(seo): add WordPress apply engine, 1-click rollback, and Zalo OA summary"
```

---

### Task 8: Wire Auto-Apply, Single-URL Retry, Approve & Rollback into Workflow & Routes

**Files:**
- Modify: `cloudflare/src/seo/workflow.ts`
- Modify: `cloudflare/src/seo/routes.ts`
- Test: `cloudflare/test/workflow.test.ts` (extend)
- Test: `cloudflare/test/seo-routes.test.ts` (extend)

**Interfaces:**
- Consumes: `applyTaskToWordPress`, `rollbackHistoryRecord`, `sendZaloRunSummary` from `cloudflare/src/seo/apply.ts`
- Produces:
  - Workflow Auto-Apply branch (`dryRun: false && autoApplyMeta: true && effectiveScope === 'META_ONLY' && passed`) + Finalize Zalo OA summary step + `retryTaskId` single-URL retry execution path
  - API routes in `cloudflare/src/seo/routes.ts`:
    - `POST /api/automation/seo/tasks/:id/approve`
    - `POST /api/automation/seo/tasks/:id/retry` (`409` if another run is active, creates workflow `id: seo-retry-${taskId}-${Date.now()}`)
    - `POST /api/automation/seo/history/:id/rollback`

- [ ] **Step 1: Add failing tests to `cloudflare/test/workflow.test.ts` and `cloudflare/test/seo-routes.test.ts`**

In `workflow.test.ts`:
1. When `dryRun: false` and `autoApplyMeta: true`: a `LOW_CTR` `product` passing guardrails is auto-applied via `applyTaskToWordPress` (`status = 'APPLIED'`), while a `QUICK_WIN` `post` with `META_AND_FAQ` stops at `PENDING_APPROVAL`, and a proposal with `confidence_score = 70` stops at `NEEDS_REVIEW`.
2. At run completion (`mode === 'SYNC_AND_OPTIMIZE'`), calls `sendZaloRunSummary` once and sets `seo_optimization_runs.notified_at`.
3. Retry mode (`params: { executionId, runId, retryTaskId }`) skips GSC sync, re-runs only `retryTaskId`, and updates parent run counters.

In `seo-routes.test.ts`:
1. `POST /tasks/:id/approve` applies edited overrides (`seoTitle`, `seoDescription`, `applyFaq`, `replaceExistingFaq`, `faqHtml`) and returns `400` with `guardrailIssues` if overrides violate guardrails (e.g. `&` in `seoDescription`).
2. `POST /tasks/:id/retry` returns `400` if task is not `FAILED`, `409` if another run is `RUNNING`, and `202` with new workflow instance ID when valid.
3. `POST /history/:id/rollback` invokes `rollbackHistoryRecord` and returns `{ historyId, wpPostId, restoredContent }`.

- [ ] **Step 2: Run tests to verify new cases fail**

Run: `npm --prefix cloudflare test -- test/workflow.test.ts test/seo-routes.test.ts`
Expected: New tests FAIL.

- [ ] **Step 3: Update `cloudflare/src/seo/workflow.ts` and `cloudflare/src/seo/routes.ts`**

Wire `applyTaskToWordPress`, `sendZaloRunSummary`, and `retryTaskId` handling into `workflow.ts`, and add `POST /tasks/:id/approve`, `POST /tasks/:id/retry`, and `POST /history/:id/rollback` to `routes.ts`.

- [ ] **Step 4: Run full backend test suite & typecheck**

Run:
```bash
npm --prefix cloudflare test
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/workflow.ts cloudflare/src/seo/routes.ts cloudflare/test/workflow.test.ts cloudflare/test/seo-routes.test.ts
git commit -m "feat(seo): wire Auto-Apply, Approve, Retry, Rollback, and Zalo notifications"
```

---

## Phase 3: 28-Day Impact Tracking & `SeoArticleWorkflow` Linkage

### Task 9: 28-Day Impact Tracking & Draft Article Permalink Sync

**Files:**
- Modify: `cloudflare/src/seo/workflow.ts` (Step 2: draft article sync + Step 3: 28-day impact evaluator)
- Modify: `cloudflare/src/execution.ts:318-324` (upsert `seo_tracked_articles` when `SeoArticleWorkflow` saves a post)
- Test: `cloudflare/test/impact.test.ts`

**Interfaces:**
- Consumes: `evaluateImpactStatus`, `fetchGscPageMetrics` from `cloudflare/src/seo/gsc.ts`; `WordPressSeoAdapter.resolvePostStatusById` from `cloudflare/src/seo/wp-adapter.ts`
- Produces:
  - `syncDraftTrackedArticles(db: D1Database, wpAdapter: WordPressSeoAdapter, limit?: number): Promise<{ checked: number; promoted: number }>` (sequential, default `limit = 10`)
  - `evaluatePending28DayImpacts(db: D1Database, accessToken: string, siteUrl: string, now?: Date): Promise<{ evaluated: number; improved: number; declined: number; noChange: number }>`
  - `recordTrackedArticle(db: D1Database, input: { executionId: number; wpPostId: number; url: string; title: string; focusKeyword: string; wpStatus: 'draft' | 'publish' }): Promise<void>`

- [ ] **Step 1: Write the failing tests in `cloudflare/test/impact.test.ts`**

1. `syncDraftTrackedArticles` queries up to 10 `wp_status != 'publish'` rows sequentially; when `resolvePostStatusById` returns `{ status: 'publish', link: 'https://ihomestore.vn/bai-viet-moi/' }`, updates `url`, `wp_status = 'publish'`, `last_synced_at`; leaves still-draft posts unchanged.
2. `evaluatePending28DayImpacts` selects only `is_rolled_back = 0 AND impact_evaluated_at IS NULL AND applied_at <= now - 28 days`, fetches post-28d GSC metrics for each URL, updates `post_28d_*`, `impact_status`, and `impact_evaluated_at`.
3. **Review Focus #5:** Handles URLs with `baseline_clicks = 0` or missing from post-28d GSC rows (treated as `0` clicks/impressions) cleanly without `NaN` or exceptions.
4. `recordTrackedArticle` upserts by `wp_post_id` so re-running an article execution updates the existing row cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --prefix cloudflare test -- test/impact.test.ts`
Expected: FAIL with missing exports.

- [ ] **Step 3: Implement Step 2 & Step 3 helpers in `cloudflare/src/seo/workflow.ts` and hook `recordTrackedArticle` in `cloudflare/src/execution.ts`**

- Export `syncDraftTrackedArticles`, `evaluatePending28DayImpacts`, and `recordTrackedArticle`, and invoke Steps 2 & 3 inside `SeoOptimizationRunWorkflow.run` (both `SYNC_ONLY` and `SYNC_AND_OPTIMIZE`).
- In `cloudflare/src/execution.ts`, after `syncRankMathSeoMeta`, call `recordTrackedArticle` inside `createWordPressPost` (non-blocking `try/catch` so tracking errors never fail post publishing).

- [ ] **Step 4: Run full backend test suite & typecheck**

Run:
```bash
npm --prefix cloudflare test
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; `typecheck` exits 0.

- [ ] **Step 5: Commit**

```bash
git add cloudflare/src/seo/workflow.ts cloudflare/src/execution.ts cloudflare/test/impact.test.ts
git commit -m "feat(seo): add 28-day impact evaluator and draft-to-publish article tracking"
```

---

## Frontend Dashboard & Configuration UI

### Task 10: Frontend API Client, Configuration GSC Selector & Navigation Wiring

**Files:**
- Create: `frontend/src/api/seo.api.ts`
- Modify: `frontend/src/api/automation.api.ts`
- Modify: `frontend/src/api/index.ts`
- Modify: `frontend/src/features/automation/AutomationIntegrationsPage.tsx`
- Modify: `frontend/src/components/AppLayout.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `apiClient` from `frontend/src/api/client.ts`
- Produces:
  - `seoApi` (`getConfig`, `updateConfig`, `startRun`, `getOverview`, `listRuns`, `getRun`, `getTaskLogs`, `approveTask`, `rejectTask`, `retryTask`, `listHistory`, `rollbackHistory`, `listTrackedArticles`, `listGscSites`, `saveGscProperty`)
  - Sidebar navigation link `SEO Analytics` → `/seo`
  - GSC Property selector card inside Google section of `/configuration` (with notice to reconnect Google if `webmasters.readonly` is missing from `config.scopes`)

- [ ] **Step 1: Create `frontend/src/api/seo.api.ts` and update `automation.api.ts` + `index.ts`**

Define typed request/response models matching all routes in Tasks 3, 5, and 8; add `'SEO_GSC_OPTIMIZATION'` to `JobType` in `automation.api.ts`; export `seoApi` and types from `frontend/src/api/index.ts`.

- [ ] **Step 2: Add GSC Property selector to `AutomationIntegrationsPage.tsx`**

In the Google configuration panel, inspect `googleIntegration.config.scopes`:
- If `webmasters.readonly` is absent, show a clear Vietnamese prompt to click **Kết nối lại Google** to grant Search Console read permission.
- Add a **"Tải danh sách Search Console Properties"** button calling `seoApi.listGscSites()`, a `<select>` dropdown of returned properties, and a **"Lưu GSC Property"** button calling `seoApi.saveGscProperty(siteUrl)`.

- [ ] **Step 3: Wire `/seo` route in `App.tsx` and sidebar link in `AppLayout.tsx`**

Add a placeholder/lazy or direct import to `SeoDashboardPage` (created in Task 11; if implementing Task 10 independently, export a minimal shell first or land alongside Task 11 — create a minimal `frontend/src/features/seo/SeoDashboardPage.tsx` & `index.ts` shell here so `frontend build` stays green at this commit!).

- [ ] **Step 4: Verify frontend build and lint**

Run:
```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: 0 lint warnings/errors, Vite + `tsc -b` build succeeds.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api/seo.api.ts frontend/src/api/automation.api.ts frontend/src/api/index.ts frontend/src/features/automation/AutomationIntegrationsPage.tsx frontend/src/components/AppLayout.tsx frontend/src/App.tsx frontend/src/features/seo/SeoDashboardPage.tsx frontend/src/features/seo/index.ts
git commit -m "feat(frontend): add SEO API client, GSC property setup, and /seo route"
```

---

### Task 11: Unified `/seo` Dashboard UI (Trend Chart, Live Run Tracker, Diff Viewer, Rollback & Tracked Articles)

**Files:**
- Create: `frontend/src/features/seo/SeoTrendChart.tsx`
- Create: `frontend/src/features/seo/SeoDiffModal.tsx`
- Create: `frontend/src/features/seo/SeoDashboard.css`
- Modify: `frontend/src/features/seo/SeoDashboardPage.tsx`

**Interfaces:**
- Consumes: `seoApi` from `frontend/src/api/seo.api.ts` and `automationApi.listZaloGroups` from `frontend/src/api/automation.api.ts`
- Produces: Complete `/seo` Dashboard matching the wireframe in Spec §4.7

- [ ] **Step 1: Build `SeoTrendChart.tsx`**

Create a clean, zero-dependency responsive SVG chart plotting daily `clicks` (primary `#72a440` line/area) and `impressions` (subtle secondary line) over the selected window (`28` or `56` days), with hover tooltips showing exact date, Clicks, Impressions, CTR %, and Average Position, plus an empty-state callout when no GSC data has been synced yet.

- [ ] **Step 2: Build `SeoDiffModal.tsx`**

Create the side-by-side **Trước vs. Sau** modal/drawer for any `seo_url_task`:
- Displays URL, `post_type` badge (`post` / `product`), `issue_type`, `confidence_score`, AI `reason`, Top 10 GSC queries table, and any `guardrail_issues` warnings.
- Two-column comparison for **SEO Title** (live char counter `/60`) and **Meta Description** (live char counter `/155` + instant warning if `&` is typed), editable before clicking **Approve & Apply**.
- For `post` (non-Flatsome): shows proposed FAQ HTML preview, and if `hasExistingFaq === true`, shows explicit checkbox *"Thay thế mục FAQ hiện có (mặc định chỉ cập nhật Meta)"*.
- Read-only **"Gợi ý chỉnh sửa nội dung thủ công (`content_recommendations`)"** checklist with a direct link to open the post in wp-admin.
- Action buttons: **Approve & Apply**, **Từ chối (Skip)**, **Đóng**.

- [ ] **Step 3: Implement full `SeoDashboardPage.tsx` & `SeoDashboard.css`**

Implement all controls from Spec §4.7:
- Header with persistent **`[Dry-Run: BẬT/TẮT]`** toggle (calls `seoApi.updateConfig({ dryRun })`), **`[Chỉ đồng bộ GSC]`** (`SYNC_ONLY`), **`[Đồng bộ & Chạy]`** (`SYNC_AND_OPTIMIZE`), and collapsible **Cài đặt nhanh** drawer (Auto-Apply Meta toggle, `maxUrlsPerRun`, `minConfidenceScore`, Zalo notification group checkboxes).
- 5 KPI cards: `Clicks (28d)`, `Impressions (28d)`, `CTR TB`, `Vị trí TB` (all with % / delta badge vs prior 28d), and `Hiệu quả sau 28 ngày` (`IMPROVED / tổng đã đánh giá`).
- `SeoTrendChart` section.
- 3 tabs:
  1. **Đợt chạy & Chờ duyệt:** Active run progress bar (`processed / total`, token count, Zalo status), auto-polling every **5 seconds** while `status === 'RUNNING'`, task table with live step badges, `[Xem/Duyệt]` (opens `SeoDiffModal`), `[Retry]` for `FAILED`, and expandable `[Log]` viewer (`seoApi.getTaskLogs`).
  2. **Lịch sử & Impact 28d:** Table of `seo_optimization_history` with baseline vs post-28d deltas, `IMPROVED`/`NO_CHANGE`/`DECLINED` badges, Diff preview, and **1-Click Rollback** button (with confirmation prompt).
  3. **Bài mới AI:** Table of `seo_tracked_articles` joined with latest GSC snapshot (title, `wp_status` badge, published date, Clicks, Impressions, CTR, Position).

- [ ] **Step 4: Run full end-to-end verification (Backend + Frontend + Build)**

Run:
```bash
npm --prefix cloudflare test
npm --prefix cloudflare run typecheck
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: All backend tests PASS, `cloudflare` typecheck exits 0, `frontend` lint has 0 errors/warnings, and `frontend` production build succeeds into `frontend/dist`.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/features/seo/
git commit -m "feat(frontend): build /seo analytics dashboard, diff modal, and rollback controls"
```
