# Antigravity Onboarding Context & Deterministic Repo Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish a token-efficient Antigravity-native context layer (`AGENTS.md`, `.agents/rules/*.md`), unified root `package.json`, and deterministic auto-generated `docs/REPO_MAP.md` (with `npm run map` / `npm run map:check` wired into `npm test`) without modifying application runtime code.

**Architecture:** Use Antigravity's native progressive disclosure (`AGENTS.md` always-on at repo root + `.agents/rules/{cloudflare-backend,frontend-ui}.md` with `trigger: model_decision`) paired with a zero-dependency Node ESM static parser (`scripts/gen-repo-map.mjs`) that extracts API routes, D1 tables, Wrangler bindings, and frontend pages into `docs/REPO_MAP.md` deterministically.

**Tech Stack:** Node.js 24 built-in ESM (`node:fs`, `node:path`, `node:test`), Markdown, Antigravity Workspace Rules (`trigger: model_decision`).

**Spec:** [docs/superpowers/specs/2026-12-08-ai-agent-onboarding-context-design.md](file:///Users/chuongdz/Desktop/work/ihome-automation/docs/superpowers/specs/2026-12-08-ai-agent-onboarding-context-design.md)

## Global Constraints

- Antigravity-only: do NOT create `CLAUDE.md`, `.github/copilot-instructions.md`, or `.cursorignore`.
- Root `AGENTS.md` ≤ 100 lines; `.agents/rules/cloudflare-backend.md` ≤ 60 lines; `.agents/rules/frontend-ui.md` ≤ 60 lines.
- `scripts/gen-repo-map.mjs` uses zero external dependencies (Node.js 24 built-ins only), runs deterministically without timestamps, and supports `--check` (exiting non-zero when `docs/REPO_MAP.md` is stale).
- `AGENTS.md` must include the mandatory sync checklist: API endpoints (`cloudflare/src/routes/*`, `cloudflare/src/seo/routes.ts`, `cloudflare/src/api.ts`), D1 tables/bindings (`cloudflare/migrations/*.sql`, `cloudflare/wrangler.jsonc`), and UI pages/routes (`frontend/src/App.tsx`, `frontend/src/features/*`) require running `npm run map`; finishing any task/commit requires `npm run map:check` (integrated into root `npm test`).
- Do NOT move, rename, or alter application logic inside `cloudflare/src/` or `frontend/src/`.

## Review Focus

1. **False-positive route matches (`context.get('user')`):** Static parser must match only declared `new Hono` router identifiers (never `context.get(...)` or `workflow.get(...)`). (Pinned in Task 1 test.)
2. **Trailing-slash normalization when joining Hono mount prefixes:** Mounting `userRoutes.get('/')` under `/api/users` must render `/api/users`, not `/api/users/`. (Pinned in Task 1 test.)
3. **JSONC comments in `wrangler.jsonc`:** Strip `//` and `/* */` comments safely without mangling URLs or `/*` inside string literals like `"/api/*"`. (Pinned in Task 1 test.)
4. **Deterministic output & `--check` drift detection:** Running `generateRepoMap()` twice returns byte-identical output; `--check` exits `0` when fresh and `1` when `docs/REPO_MAP.md` is stale. (Pinned in Task 1 test.)
5. **Root `npm test` runs all suites + `map:check`:** Running `npm test` at root executes backend Vitest, frontend `node --test`, repo-map unit test, and `npm run map:check` cleanly. (Verified in Task 2 & Task 3.)

---

## File Structure

- Create: `scripts/gen-repo-map.mjs` — zero-dependency deterministic static extractor & CLI (`--check`) producing `docs/REPO_MAP.md`
- Create: `scripts/gen-repo-map.test.mjs` — `node:test` unit tests covering extraction, false-positive prevention, JSONC parsing, determinism, and `--check`
- Create: `docs/REPO_MAP.md` — generated codebase map committed to git
- Create: `package.json` — root private convenience scripts (`dev`, `dev:frontend`, `build`, `lint`, `typecheck`, `test`, `test:backend`, `test:frontend`, `deploy`, `map`, `map:check`)
- Create: `AGENTS.md` — concise always-on Antigravity root guide + Do Not Read list + mandatory map sync checklist
- Create: `.agents/rules/cloudflare-backend.md` — `trigger: model_decision` rules for `cloudflare/`
- Create: `.agents/rules/frontend-ui.md` — `trigger: model_decision` rules for `frontend/`
- Modify: `.gitignore` — add `.superpowers/`, `.DS_Store`
- Modify: `README.md` — sync directory tree with commit `2d17481` and document root scripts + `AGENTS.md` / `npm run map`

---

### Task 1: Build Deterministic Repo Map Generator (`scripts/gen-repo-map.mjs`) with TDD

**Files:**
- Create: `scripts/gen-repo-map.mjs`
- Create: `scripts/gen-repo-map.test.mjs`
- Create: `docs/REPO_MAP.md`

**Interfaces:**
- Produces `scripts/gen-repo-map.mjs` exporting:
  - `stripJsoncComments(text: string): string`
  - `joinRoutePath(prefix: string, subPath: string): string`
  - `extractHonoRoutes(source: string, prefix: string, relFile: string): Array<{ method: string; path: string; file: string }>`
  - `generateRepoMap(rootDir?: string): string`
- CLI behavior: `node scripts/gen-repo-map.mjs` writes `docs/REPO_MAP.md`; `node scripts/gen-repo-map.mjs --check` verifies `docs/REPO_MAP.md` matches byte-for-byte.

- [ ] **Step 1: Write failing unit tests in `scripts/gen-repo-map.test.mjs`**
- [ ] **Step 2: Run `node --test scripts/gen-repo-map.test.mjs` to confirm RED**
- [ ] **Step 3: Implement `scripts/gen-repo-map.mjs` and generate `docs/REPO_MAP.md`**
- [ ] **Step 4: Run `node --test scripts/gen-repo-map.test.mjs` and `node scripts/gen-repo-map.mjs --check` to confirm GREEN**
- [ ] **Step 5: Commit Task 1**

---

### Task 2: Create Root `package.json`, `.gitignore`, `AGENTS.md`, and `.agents/rules/*.md`

**Files:**
- Create: `package.json`
- Modify: `.gitignore`
- Create: `AGENTS.md`
- Create: `.agents/rules/cloudflare-backend.md`
- Create: `.agents/rules/frontend-ui.md`

- [ ] **Step 1: Create root `package.json` with `npm test` including `npm run map:check`**
- [ ] **Step 2: Update root `.gitignore` (`.wrangler/`, `.superpowers/`, `.DS_Store`)**
- [ ] **Step 3: Author concise `AGENTS.md` (≤ 100 lines) with mandatory map checklist and Do Not Read list**
- [ ] **Step 4: Author `.agents/rules/cloudflare-backend.md` and `.agents/rules/frontend-ui.md` (`trigger: model_decision`, ≤ 60 lines each)**
- [ ] **Step 5: Verify line budgets and run `npm test`**
- [ ] **Step 6: Commit Task 2**

---

### Task 3: Sync `README.md` with Refactored Layout & Full End-to-End Verification

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update `README.md` directory tree to match `2d17481`, document root `package.json` scripts, and add section on `AGENTS.md` + `docs/REPO_MAP.md` / `npm run map`**
- [ ] **Step 2: Run full verification suite (`npm test && npm run lint && npm run typecheck && npm run build`)**
- [ ] **Step 3: Commit Task 3 and report results**
