# iHome Automation — Agent Guide (Antigravity)

Cloudflare-native monorepo serving both API and React SPA on one origin:
- **`cloudflare/`**: Cloudflare Worker (Hono 4, TS 5.7), D1 SQLite, Workflows (`SeoArticleWorkflow`, `SeoOptimizationRunWorkflow`), Queues (`ZALO_QUEUE`), Cron (`* * * * *`).
- **`frontend/`**: React 19, Vite 8, TS 7, Tailwind CSS v4, shadcn/ui (Radix UI), Lucide, Sonner, Recharts, `oxlint`. Builds to `frontend/dist` served via Worker Static Assets.

## Fast Navigation (Save Tokens)

1. **Read [`docs/REPO_MAP.md`](docs/REPO_MAP.md) first** instead of running repo-wide `find`/`grep` — it lists every API route, D1 table, Cloudflare binding, frontend route, and source module.
2. **Load scoped rules on demand** (auto-discovered via Antigravity `trigger: model_decision`):
   - Editing `cloudflare/` → read `.agents/rules/cloudflare-backend.md`
   - Editing `frontend/` → read `.agents/rules/frontend-ui.md`
3. **Do Not Read (noisy / auto-generated):**
   - `cloudflare/worker-configuration.d.ts` (639 KB generated types)
   - `**/package-lock.json`, `frontend/dist/`, `**/.wrangler/`, `**/node_modules/`
   - `docs/superpowers/` (historical specs/plans — only read if explicitly referenced)
   - `cloudflare/.dev.vars` (local secrets — never print or commit)

## Standard Root Commands

| Task | Command |
| --- | --- |
| Full local app (FE build + Worker `:8787`) | `npm run dev` |
| Init local D1 (`0001` + `0002`) | `npm run d1:local` |
| All tests + `docs/REPO_MAP.md` drift check | `npm test` |
| Frontend lint (`oxlint`) | `npm run lint` |
| Backend typecheck (`tsc --noEmit`) | `npm run typecheck` |
| Frontend build (`tsc -b && vite build`) | `npm run build` |
| Regenerate / verify repo map | `npm run map` / `npm run map:check` |
| Deploy to Cloudflare Workers | `npm run deploy` |

## Mandatory Checklist — Keep `docs/REPO_MAP.md` in Sync

- [ ] Adding, editing, or deleting any API endpoint (`cloudflare/src/*/routes.ts`, `cloudflare/src/seo/routes/*.ts`, `cloudflare/src/api.ts`) → **run `npm run map`**.
- [ ] Adding or modifying any D1 table or Wrangler binding (`cloudflare/migrations/*.sql`, `cloudflare/wrangler.jsonc`) → **run `npm run map`**.
- [ ] Adding or modifying any UI page or route (`frontend/src/App.tsx`, `frontend/src/features/*`) → **run `npm run map`**.
- [ ] Before finishing any task or committing → **run `npm run map:check`** (also enforced automatically inside `npm test`) so `docs/REPO_MAP.md` stays 100% accurate.

## Safety & Conventions

- Never commit `cloudflare/.dev.vars`, OAuth tokens, or API keys.
- All end-user UI copy and toast/error messages are in **Vietnamese** (`lang="vi"`).
- Always verify changes with `npm test && npm run lint && npm run typecheck && npm run build` before committing.
