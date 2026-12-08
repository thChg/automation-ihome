# Cloudflare deployment

`cloudflare/` is the backend runtime for iHome Automation, targeting Cloudflare Workers (Hono), D1, Cron Triggers, Queues, Workflows, and Static Assets (`../frontend/dist`).

## Provision resources

1. Install dependencies with `npm install` in this directory.
2. Create the production D1 database named `ihome-automation` and configure `database_id` in `wrangler.jsonc`.
3. Create queues `ihome-zalo` and `ihome-zalo-dlq`.
4. Apply migrations with `npx wrangler d1 migrations apply ihome-automation --remote` (or `npm run d1:remote` and `npm run d1:remote:0002`).
5. Add secrets with `npx wrangler secret put`: `JWT_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `ZALO_APP_ID`, `ZALO_SECRET_KEY`, `ZALO_REDIRECT_URI`, `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL`.
6. Build and deploy with `npm run deploy`.

Use long, random values for `JWT_SECRET` and `INTEGRATION_ENCRYPTION_KEY`. Keep these values in Cloudflare secrets and local `.dev.vars`; do not commit them.

## Local development

Run `npm run d1:local` and `npm run d1:local:0002` to initialize the local D1 schema. Copy `.dev.vars.example` to `.dev.vars`, fill in the local secret values, and run `npm run dev` to build `frontend/` and start Wrangler on `http://localhost:8787`.

## Initial administrator

After registering the first account, promote it with a one-time D1 command:

```sh
npx wrangler d1 execute ihome-automation --remote --command "UPDATE users SET role = 'admin', status = 'active' WHERE email = 'admin@example.com'"
```

Replace the example email with the account you registered. Do not expose D1 credentials or use this update as a public application endpoint.

## Scheduling model

Dynamic schedules remain rows in `automation_jobs`. The fixed one-minute Cron Trigger scans due jobs. SEO article generation and GSC SEO optimization runs are started as Cloudflare Workflow instances (`SEO_WORKFLOW`, `SEO_OPT_WORKFLOW`); Zalo notifications are sent via Queues (`ZALO_QUEUE`) per recipient group.
