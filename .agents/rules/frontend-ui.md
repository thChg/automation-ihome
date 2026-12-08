---
trigger: model_decision
description: Conventions, TypeScript 7 / Oxlint constraints, Tailwind v4, shadcn/ui, and UX rules for editing React frontend code in frontend/.
---

# Frontend UI Rules (`frontend/`)

## Stack & Toolchain Constraints
- **TypeScript 7 (`tsconfig.app.json`):**
  - `verbatimModuleSyntax: true` → always use `import type` for type-only imports.
  - `erasableSyntaxOnly: true` → never use TS `enum`; use union string literal types.
- **Oxlint (`.oxlintrc.json`):**
  - `react/only-export-components` → keep CVA variant maps (`*-variants.ts`), React contexts (`*-context.ts`), and custom hooks (`use*.ts`) in separate `.ts` files from `.tsx` components.
  - Avoid calling `setState` synchronously inside `useEffect`; use an inner `async function loadInitial()` with `let active = true` cleanup.
- **Tailwind CSS v4 (`src/index.css`):**
  - Keep `@custom-variant dark (&:where(.dark, .dark *));` so Light/Dark toggle (`localStorage('ihome-theme')` + `.dark` on `<html>`) works independently of OS theme.
  - No hand-written per-feature CSS files — style everything with Tailwind tokens (`#72a440` primary, Be Vietnam Pro UI font, JetBrains Mono for URLs/IDs/logs).

## UI Primitives & Feedback Contract
- Reuse primitives from `frontend/src/components/ui/` (`Button`, `Badge`, `Card`, `Table`, `Tabs`, `Dialog`, `Sheet`, `ConfirmDialog`, `Select`, `Switch`, `DropdownMenu`, `Skeleton`, `EmptyState`, `PageHeader`).
- **Radix `<Select>`:** Never pass `value=""` to `<SelectItem>` (crashes at runtime). Use `placeholder` on `<SelectValue>` and non-empty values.
- **Dialogs & Drawers:** Every Radix `Dialog`/`Sheet` must include a Title and Description (`sr-only` if hidden). Reset local form drafts from server state when opening a drawer/modal (never overwrite open drafts during background polling).
- **Feedback & Safety:**
  - Never use `window.confirm()` or `window.alert()` — use `ConfirmDialog` (`AlertDialog`).
  - Every mutation shows a loading state on its trigger button and fires Sonner `toast.success(...)` or `toast.error(extractApiError(err, 'Thông báo tiếng Việt'))`.
- **Recharts (`SeoTrendChart.tsx`):** Always wrap `<ResponsiveContainer width="100%" height="100%">` inside an explicit pixel-height `min-w-0` container (e.g. `h-[260px] w-full min-w-0`).
- **Copy:** All labels, errors, empty states, and toasts must be natural Vietnamese.

## Testing & Verification
- Pure logic tests live in `frontend/test/*.test.ts` (run natively on Node 24 via `npm run test:frontend`, using `.ts` import extensions).
- Run `npm run lint && npm run build && npm run test:frontend` (or root `npm test`).
- Remember: after changing routes in `App.tsx` or adding/removing feature files, run `npm run map`.
