---
trigger: model_decision
description: Conventions, invariants, and gotchas for editing Cloudflare Worker backend code, D1 migrations, Workflows, WordPress MCP, and Vitest tests in cloudflare/.
---

# Cloudflare Backend Rules (`cloudflare/`)

## Architecture & Routing
- Entry: `cloudflare/src/index.ts` routes `/api/*` to Hono `api` (`cloudflare/src/api.ts`) and everything else to `env.ASSETS`.
- Feature routers live in `cloudflare/src/{auth,users,integrations,jobs,products,skills,writer}/routes.ts` and `cloudflare/src/seo/routes/*` (mounted via `src/seo/routes.ts`). Shared core utilities live in `cloudflare/src/lib/`. Keep route handlers thin and move domain logic into dedicated modules.
- Auth sessions use HTTP-only JWT cookie `ihome_session` (`src/lib/auth.ts`). All `/api/users*` and `/api/automation/*` routes sit behind `requireUser`.
- Sensitive integration credentials are AES-GCM encrypted (`iv.tag.ciphertext` base64url) via `INTEGRATION_ENCRYPTION_KEY` in `src/integrations/service.ts`. Never log raw tokens or secrets.

## D1 Migrations & Concurrency
- Schema lives in `cloudflare/migrations/0001_initial.sql` and `0002_seo_optimization.sql`. Prefer additive migrations or existing JSON columns (`automation_executions.output_summary`) when avoiding breaking schema changes.
- Prevent duplicate singletons with atomic SQLite `INSERT ... SELECT ... WHERE NOT EXISTS (...)` (see `ensurePrimarySeoJob` in `src/seo/routes.ts`).
- Enforce single active SEO run via `src/seo/run-lock.ts` (auto-expires stale runs > 2h).

## Workflows, GSC & WordPress MCP Invariants
- **Cloudflare Workflow replay safety (`src/seo/workflow.ts`, `src/jobs/execution.ts`, `src/writer/workflow.ts`, `src/products/workflow.ts`):** Every side-effecting or non-deterministic operation must run inside `step.do(...)` with unique deterministic step names so replay after `step.sleep(...)` is idempotent.
- **Fail-fast config & cancellation:** Run `preflight-wordpress` (no retries) before per-URL loops and check `isRunCancelled` before each task/sleep so users can stop runs via `POST /api/automation/seo/runs/:id/cancel`.
- **WordPress MCP Streamable HTTP (`src/seo/wp-adapter.ts`, `src/jobs/execution.ts`):** Always perform `initialize` to obtain `Mcp-Session-Id` before `tools/call`, and retry once on expired-session `400/404`. Unwrap `{ success: true, data }` envelopes.
- **Rank Math Guardrails (`src/seo/guardrails.ts`):** Reject `&` in SEO title/description, normalize Vietnamese Unicode to NFC before keyword matching, lock WooCommerce products & Flatsome shortcodes to `META_ONLY`, and wrap inserted FAQ blocks in rollback markers.
- **GSC Sync (`src/seo/gsc.ts`, `src/seo/workflow.ts`):** Fetch 112 days of daily site metrics so both 28d and 56d overview comparisons have complete previous periods; sync `gscSiteUrl` changes to `SEO_GSC_OPTIMIZATION` `job_config`.

## Testing & Verification
- Unit/integration tests live in `cloudflare/test/*.test.ts` using in-memory SQLite (`test/helpers/d1-sqlite.ts`) that mirrors real D1 migrations.
- Run `npm run test:backend && npm run typecheck` (or root `npm test`) after any backend edit.
- Remember: after changing routes, migrations, or `wrangler.jsonc`, run `npm run map`.
