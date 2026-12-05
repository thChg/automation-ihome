# Frontend UI Redesign (Tailwind CSS v4 + shadcn/ui + Be Vietnam Pro) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign all 6 screens of `frontend/` onto a unified Tailwind CSS v4 + shadcn/ui (Radix UI) + Lucide + Sonner + Recharts design system using the Be Vietnam Pro Vietnamese font, `#72a440` brand accent, Pop-up/Drawer/AlertDialog layouts, and consistent Toast + loading feedback without changing backend APIs.

**Architecture:** Install `@tailwindcss/vite` v4 and Radix UI primitives into `frontend/`, establish semantic Light/Dark CSS tokens (`.dark` class on `<html>` via `ThemeContext`), build reusable primitives under `frontend/src/components/ui/` compliant with TypeScript 7 (`verbatimModuleSyntax`, `erasableSyntaxOnly`) and `oxlint` (`react/only-export-components`), then migrate all 6 screens feature-by-feature and delete all 7 legacy hand-written CSS files.

**Tech Stack:** React 19.3, Vite 8.3, TypeScript 7, Tailwind CSS v4 (`@tailwindcss/vite`), Radix UI (`dialog`, `alert-dialog`, `tabs`, `switch`, `select`, `dropdown-menu`, `tooltip`), `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `recharts`, `oxlint`.

**Spec:** [docs/superpowers/specs/2026-12-05-frontend-ui-redesign-design.md](file:///Users/chuongdz/Desktop/work/ihome-automation/docs/superpowers/specs/2026-12-05-frontend-ui-redesign-design.md)

## Global Constraints

- Typography: load **Be Vietnam Pro** (`400;500;600;700`) for UI and **JetBrains Mono** (`400;500`) for URLs/IDs/logs/cron in `frontend/index.html` (`<html lang="vi">`); enforce unified type scale (`24px` H1, `16px` H2, `14px` body/table/input, `12px` caption/badge).
- Layout & Visual Rhythm (zero clunky/misaligned UI):
  - Unified page canvas `max-w-[1240px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6` (`text-left`, zero `#root` center alignment).
  - Balanced 4-column KPI grids (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4`, uniform padding, `tabular-nums`, icon badge top-right) — never cramped 5-column cards.
  - Single-row aligned `PageHeader` (`border-b pb-5`, `h-9` uniform action controls, at most 1 primary `#72a440` button).
  - Filter bars embedded inside Table `CardHeader` (never floating loose); numeric table columns right-aligned (`text-right tabular-nums`), URLs truncated with `title` tooltip, at most 1 primary inline row action + compact `MoreHorizontal` dropdown so rows never wrap awkwardly.
  - Sticky header & sticky `border-t` action footer inside all scrollable `Dialog` and `Sheet` components; short form inputs paired cleanly in 2-column grids (`grid-cols-1 sm:grid-cols-2 gap-4`).
- Brand & Theme: primary accent `#72a440` (hover `#5f8c33`), default **Light mode** with persistent Light/Dark toggle (`localStorage('ihome-theme')`) applying `.dark` on `<html>`.
- Feedback Contract: global `<Toaster richColors position="top-right" closeButton duration={4000} />` via Sonner; every API mutation disables/spins its button and fires `toast.success(...)` or `toast.error(extractApiError(...))`; zero `window.confirm()` calls anywhere in `frontend/src/` (all destructive/risky actions use Radix `AlertDialog` via `ConfirmDialog`).
- Strict TypeScript 7 & Oxlint hygiene: use `import type` (`verbatimModuleSyntax`), avoid TS `enum` (`erasableSyntaxOnly`), keep non-component exports (contexts, hooks, CVA variant maps) in separate `.ts` files to satisfy `react/only-export-components`, and avoid `setState` synchronously inside `useEffect`.
- Zero backend API/D1 changes; preserve 100% of existing features across Login/Register, Dashboard & Jobs, SEO Analytics, Configuration, Users, and Profile.
- Every task ends with `npm --prefix frontend run lint` (0 warnings, 0 errors) and `npm --prefix frontend run build` passing cleanly.

## Review Focus

1. **Dark mode contrast & Tailwind v4 `@custom-variant dark`:** Tailwind v4 defaults `dark:` to `prefers-color-scheme`; without `@custom-variant dark (&:where(.dark, .dark *));` in `index.css`, toggling `.dark` on `<html>` will fail to switch Light/Dark styles. (Verified in Task 1.)
2. **Radix Select empty-string value crash:** `@radix-ui/react-select` throws a runtime error if a `<SelectItem value="">` is rendered (e.g., `"-- Chọn property --"` in Google GSC selector). Use placeholder on `<SelectValue>` and non-empty sentinel values. (Pinned in Task 2 & Task 6.)
3. **API error extraction for both Hono errors and Rank Math `guardrailIssues`:** `extractApiError` must gracefully handle Axios errors carrying `{ guardrailIssues: string[] }`, `{ message: string }`, non-Axios `Error`, and unknown thrown values so Toasts never print `[object Object]` or blank messages. (Pinned with unit test in Task 1.)
4. **Deleting legacy CSS breaking shared classes prematurely:** Keep legacy CSS imports intact on unmigrated pages until Task 7 deletes the last legacy CSS files, while removing `index.css`'s legacy `#root { text-align: center }` and `h1 { font-size: 56px }` cleanly in Task 1. (Verified across Tasks 1–7.)
5. **Recharts container sizing & React 19 build compatibility:** `ResponsiveContainer` inside flex/grid parents requires an explicit pixel-height wrapper (`h-[260px] w-full min-w-0`) so charts never collapse to 0px height on initial render or mobile resize. (Pinned in Task 7.)

---

## File Structure

- **Setup & Core (`frontend/`):**
  - Modify: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/index.html`, `frontend/src/index.css`, `frontend/src/App.tsx`, `frontend/src/context/index.ts`
  - Create: `frontend/src/lib/utils.ts`, `frontend/test/utils.test.ts`, `frontend/src/context/theme-context.ts`, `frontend/src/context/ThemeContext.tsx`, `frontend/src/context/useTheme.ts`
- **UI Primitives (`frontend/src/components/ui/`):**
  - Create: `button-variants.ts`, `button.tsx`, `badge-variants.ts`, `badge.tsx`, `card.tsx`, `input.tsx`, `textarea.tsx`, `label.tsx`, `switch.tsx`, `select.tsx`, `dialog.tsx`, `sheet.tsx`, `alert-dialog.tsx`, `confirm-dialog.tsx`, `tabs.tsx`, `table.tsx`, `dropdown-menu.tsx`, `skeleton.tsx`, `empty-state.tsx`, `index.ts`
- **Redesigned Screens:**
  - Modify: `frontend/src/components/AppLayout.tsx`, `frontend/src/components/ProtectedRoute.tsx`
  - Modify: `frontend/src/features/auth/LoginScreen.tsx`, `frontend/src/features/auth/RegisterScreen.tsx`
  - Modify: `frontend/src/features/profile/ProfilePage.tsx`
  - Modify: `frontend/src/features/users/UsersPage.tsx`
  - Modify: `frontend/src/features/automation/AutomationPage.tsx`, `AutomationJobsPage.tsx`, `JobDraftForm.tsx`, `AutomationIntegrationsPage.tsx`
  - Modify: `frontend/src/features/seo/SeoDashboardPage.tsx`, `SeoTrendChart.tsx`, `SeoDiffModal.tsx`
  - Create: `frontend/src/features/seo/SeoHistoryDiffModal.tsx`
- **Legacy CSS Deleted (Task 3–7):**
  - Delete: `AppLayout.css`, `LoginScreen.css`, `ProfilePage.css`, `UsersPage.css`, `Automation.css`, `SeoDashboard.css`, `App.css`

---

### Task 1: Tailwind CSS v4, Be Vietnam Pro Fonts, Utilities (`extractApiError`) & ThemeContext

**Files:**
- Modify: `frontend/package.json`
- Modify: `frontend/vite.config.ts`
- Modify: `frontend/index.html`
- Modify: `frontend/src/index.css`
- Modify: `frontend/src/context/index.ts`
- Modify: `frontend/src/App.tsx`
- Create: `frontend/src/lib/utils.ts`
- Create: `frontend/src/context/theme-context.ts`
- Create: `frontend/src/context/ThemeContext.tsx`
- Create: `frontend/src/context/useTheme.ts`
- Test: `frontend/test/utils.test.ts`

**Interfaces:**
- Produces:
  - `frontend/src/lib/utils.ts`: `cn(...inputs: ClassValue[]): string`, `extractApiError(error: unknown, fallback: string): string`, `formatNumber(value: number | null | undefined): string`, `formatDateVi(iso: string | null | undefined, withTime?: boolean): string`
  - `frontend/src/context/useTheme.ts`: `useTheme(): { theme: 'light' | 'dark'; setTheme: (t: 'light' | 'dark') => void; toggleTheme: () => void }`
  - Global `<ThemeProvider>` and Sonner `<Toaster richColors position="top-right" closeButton duration={4000} />` mounted in `App.tsx`

- [ ] **Step 1: Install UI packages in `frontend/`**

Run:
```bash
npm --prefix frontend install tailwindcss @tailwindcss/vite clsx tailwind-merge class-variance-authority lucide-react sonner recharts react-is @radix-ui/react-dialog @radix-ui/react-alert-dialog @radix-ui/react-tabs @radix-ui/react-switch @radix-ui/react-select @radix-ui/react-dropdown-menu @radix-ui/react-tooltip
```
Expected: Install succeeds with exit code 0 and zero peer-dependency resolution errors.

- [ ] **Step 2: Write failing utility test in `frontend/test/utils.test.ts` (Node built-in `node:test`)**

Test `extractApiError` (joins `guardrailIssues` array when present, returns `response.data.message` string when present, handles `Error`, falls back cleanly on unknown/empty objects) and `cn` (merges conflicting Tailwind classes, e.g. `cn('px-2 py-1', 'px-4') === 'py-1 px-4'`).

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test frontend/test/utils.test.ts`
Expected: FAIL with missing `../src/lib/utils.ts`.

- [ ] **Step 4: Implement `utils.ts`, Tailwind v4 config, Google Fonts, semantic tokens, `ThemeContext`, and `<Toaster />`**

- Implement `frontend/src/lib/utils.ts`.
- Add `tailwindcss()` plugin from `@tailwindcss/vite` to `frontend/vite.config.ts`.
- Update `frontend/index.html` (`<html lang="vi">`, `<title>iHome Automation — Trung tâm Tự động hóa & SEO</title>`, Google Fonts links for `Be Vietnam Pro` 400–700 and `JetBrains Mono` 400–500).
- Replace `frontend/src/index.css` with `@import "tailwindcss";`, `@custom-variant dark (&:where(.dark, .dark *));`, `@theme` font-sans (`'Be Vietnam Pro', system-ui, sans-serif`), font-mono (`'JetBrains Mono', ui-monospace, monospace`), and semantic Light/Dark custom properties (`--primary: #72a440`, `--background`, `--card`, `--border`, `--foreground`, `--muted-foreground`, etc.) while keeping fallback `--bg`, `--text`, `--text-h`, `--accent` aliases temporarily until legacy CSS files are removed in Task 7.
- Implement `theme-context.ts`, `ThemeContext.tsx` (defaults to `'light'`, persists `ihome-theme`, toggles `.dark` on `document.documentElement`), `useTheme.ts`, and mount `<ThemeProvider>` + `<Toaster />` in `App.tsx`.

- [ ] **Step 5: Verify utility test, lint, and build**

Run:
```bash
node --test frontend/test/utils.test.ts
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: All `utils.test.ts` cases PASS; 0 lint warnings/errors; build succeeds.

- [ ] **Step 6: Commit**

```bash
git add frontend/package.json frontend/package-lock.json frontend/vite.config.ts frontend/index.html frontend/src/index.css frontend/src/lib/utils.ts frontend/test/utils.test.ts frontend/src/context/ frontend/src/App.tsx
git commit -m "feat(ui): set up Tailwind CSS v4, Be Vietnam Pro font, theme tokens, and Sonner toaster"
```

---

### Task 2: Core shadcn/ui Primitives (`frontend/src/components/ui/*`)

**Files:**
- Create: `frontend/src/components/ui/button-variants.ts`, `button.tsx`
- Create: `frontend/src/components/ui/badge-variants.ts`, `badge.tsx`
- Create: `frontend/src/components/ui/card.tsx`
- Create: `frontend/src/components/ui/input.tsx`, `textarea.tsx`, `label.tsx`
- Create: `frontend/src/components/ui/switch.tsx`, `select.tsx`
- Create: `frontend/src/components/ui/dialog.tsx`, `sheet.tsx`, `alert-dialog.tsx`, `confirm-dialog.tsx`
- Create: `frontend/src/components/ui/tabs.tsx`, `table.tsx`, `dropdown-menu.tsx`, `skeleton.tsx`, `empty-state.tsx`, `index.ts`

**Interfaces:**
- Consumes: `cn` from `frontend/src/lib/utils.ts`
- Produces: Barrel export `frontend/src/components/ui/index.ts` exporting `Button`, `Badge`, `Card*`, `Input`, `Textarea`, `Label`, `Switch`, `Select*`, `Dialog*`, `Sheet*`, `AlertDialog*`, `ConfirmDialog`, `Tabs*`, `Table*`, `DropdownMenu*`, `Skeleton`, `EmptyState`, `PageHeader`.
- Key details:
  - `Button` accepts `loading?: boolean`, automatically disabling the button and showing `<Loader2 className="h-4 w-4 animate-spin" />`.
  - `ConfirmDialog` accepts `{ open, onOpenChange, title, description, confirmLabel, cancelLabel?, variant?: 'destructive' | 'default', loading?, onConfirm }`.
  - `SheetContent` supports `side?: 'right' | 'left'` with smooth slide/fade transitions and scrollable body.
  - Separate `button-variants.ts` and `badge-variants.ts` so `oxlint` `react/only-export-components` stays 100% clean.

- [ ] **Step 1: Create all primitives under `frontend/src/components/ui/` and barrel `index.ts`**
- [ ] **Step 2: Verify lint and TypeScript build**

Run:
```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: 0 warnings, 0 errors; build succeeds.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/ui/
git commit -m "feat(ui): add shadcn/ui Radix primitives, Sheet drawer, and ConfirmDialog"
```

---

### Task 3: App Shell (`AppLayout`), Auth Screens & `ProfilePage`

**Files:**
- Modify: `frontend/src/components/AppLayout.tsx`, `frontend/src/components/ProtectedRoute.tsx`
- Modify: `frontend/src/features/auth/LoginScreen.tsx`, `frontend/src/features/auth/RegisterScreen.tsx`
- Modify: `frontend/src/features/profile/ProfilePage.tsx`
- Delete: `frontend/src/components/AppLayout.css`, `frontend/src/features/auth/LoginScreen.css`, `frontend/src/features/profile/ProfilePage.css`

**Interfaces:**
- Consumes: `Button`, `Card*`, `Input`, `Label`, `Badge`, `Sheet*`, `Switch` from `frontend/src/components/ui/index.ts`; `useTheme` from `frontend/src/context`; `toast` from `sonner`; `extractApiError` from `frontend/src/lib/utils.ts`

- [ ] **Step 1: Rebuild `AppLayout.tsx` & `ProtectedRoute.tsx`**

- Desktop collapsible sidebar (`w-64` expanded, `w-[72px]` collapsed) with `#72a440` brand badge (`iH`), Lucide nav items (`Tổng quan` `/`, `SEO & GSC` `/seo`, `Tích hợp` `/configuration`, admin-only `Người dùng` `/users`), Light/Dark toggle button, collapse button, and bottom profile link.
- Mobile header bar (`md:hidden`) with menu button opening a left `Sheet` drawer containing the same nav links.
- Clean full-screen loading spinner in `ProtectedRoute.tsx`.

- [ ] **Step 2: Rebuild `LoginScreen.tsx`, `RegisterScreen.tsx`, and `ProfilePage.tsx`**

- `LoginScreen` & `RegisterScreen`: centered `Card` on subtle canvas, brand header, email/password fields with `Eye`/`EyeOff` visibility toggle, submit `Button` with `loading`, theme toggle icon in top-right corner, `toast.success` / `toast.error` feedback.
- `ProfilePage`: `PageHeader`, profile `Card` with initial avatar, email, role `Badge`, Light/Dark theme `Switch`, and Logout `Button` with loading + `toast.success('Đã đăng xuất')`.

- [ ] **Step 3: Delete `AppLayout.css`, `LoginScreen.css`, `ProfilePage.css` and verify lint + build**

Run:
```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: 0 warnings, 0 errors; build succeeds.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/ frontend/src/features/auth/ frontend/src/features/profile/
git commit -m "feat(ui): redesign AppLayout sidebar, mobile drawer, auth screens, and ProfilePage"
```

---

### Task 4: Users Administration (`UsersPage`)

**Files:**
- Modify: `frontend/src/features/users/UsersPage.tsx`
- Delete: `frontend/src/features/users/UsersPage.css`

**Interfaces:**
- Consumes: `PageHeader`, `Card`, `Table*`, `Badge`, `Button`, `Skeleton`, `EmptyState`, `ConfirmDialog` from `frontend/src/components/ui/index.ts`; `usersApi` from `frontend/src/api`; `toast` from `sonner`; `extractApiError` from `frontend/src/lib/utils.ts`

- [ ] **Step 1: Rebuild `UsersPage.tsx` with Table, Skeleton loading, ConfirmDialog & Toast feedback**

- Replace plain divs with `Card` + `Table` (`Email`, `Vai trò`, `Trạng thái`, `Ngày tạo`, `Thao tác`).
- Track `actionUserId` loading state so Approve/Reject/Delete buttons show spinners.
- Deleting a user opens `ConfirmDialog` (`variant="destructive"`) naming the user's email; Approve/Reject/Delete all emit clear Vietnamese `toast.success` / `toast.error` notifications.

- [ ] **Step 2: Delete `UsersPage.css` and verify lint + build**

Run:
```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: 0 warnings, 0 errors; build succeeds.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/features/users/
git commit -m "feat(ui): redesign UsersPage with Table, ConfirmDialog, and Sonner toast feedback"
```

---

### Task 5: Dashboard & Automation Jobs (`AutomationPage`, `AutomationJobsPage`, `JobDraftForm`)

**Files:**
- Modify: `frontend/src/features/automation/AutomationPage.tsx`
- Modify: `frontend/src/features/automation/AutomationJobsPage.tsx`
- Modify: `frontend/src/features/automation/JobDraftForm.tsx`

**Interfaces:**
- Consumes: `PageHeader`, `Card*`, `Table*`, `Badge`, `Button`, `Input`, `Select*`, `Switch`, `Dialog*`, `Sheet*`, `DropdownMenu*`, `ConfirmDialog`, `Skeleton`, `EmptyState` from `frontend/src/components/ui/index.ts`; `automationApi` from `frontend/src/api`; `toast` from `sonner`; `extractApiError` from `frontend/src/lib/utils.ts`

- [ ] **Step 1: Rebuild `AutomationPage.tsx` & `JobDraftForm.tsx`**

- `AutomationPage`: `PageHeader` (`Tổng quan hệ thống`) + 4 KPI `Card`s with Lucide icons (`Tổng số Jobs`, `Đang hoạt động`, `Đang chạy`, `Lỗi gần nhất`) + `Skeleton` during load + `<AutomationJobsPage />`.
- `JobDraftForm`: clean grouped sections with Tailwind grids, `Input`, `Textarea`, `Label`, native/Radix `Select`, Zalo GMF group checkboxes, and primary/secondary `Button` footer with `submitting` spinner.

- [ ] **Step 2: Rebuild `AutomationJobsPage.tsx` with Switch, Run Now, Dialog, Sheet & ConfirmDialog**

- Filter bar: search `Input`, status `Select` (`ALL`, `ACTIVE`, `DISABLED`), job type `Select` (`ALL`, `SEO_ARTICLE_GENERATION`, `SEO_GSC_OPTIMIZATION`, `ZALO_MESSAGING`), and primary `+ Tạo job mới` button opening a `Dialog`.
- Table columns: `Tên công việc`, `Loại` (`Badge`), `Lịch chạy`, `Trạng thái` (interactive `Switch` toggling ACTIVE/DISABLED with `toast.success`/`toast.error`), `Thao tác` (**Chạy ngay** button calling `automationApi.runJob(job.id)` + toast; **Mở SEO** for `SEO_GSC_OPTIMIZATION` or **Cấu hình** opening edit `Dialog`; `DropdownMenu` with **Xem chi tiết** opening a right `Sheet` and **Xóa** opening `ConfirmDialog`).

- [ ] **Step 3: Verify lint and build**

Run:
```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: 0 warnings, 0 errors; build succeeds.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/features/automation/AutomationPage.tsx frontend/src/features/automation/AutomationJobsPage.tsx frontend/src/features/automation/JobDraftForm.tsx
git commit -m "feat(ui): redesign Dashboard, Jobs table, Drawer details, and Create/Edit Dialog"
```

---

### Task 6: Configuration & Integrations (`AutomationIntegrationsPage`)

**Files:**
- Modify: `frontend/src/features/automation/AutomationIntegrationsPage.tsx`

**Interfaces:**
- Consumes: `PageHeader`, `Card*`, `Badge`, `Button`, `Input`, `Textarea`, `Label`, `Tabs*`, `Sheet*`, `Select*`, `ConfirmDialog`, `Skeleton` from `frontend/src/components/ui/index.ts`; `automationApi`, `seoApi` from `frontend/src/api`; `toast` from `sonner`; `extractApiError` from `frontend/src/lib/utils.ts`

- [ ] **Step 1: Rebuild `AutomationIntegrationsPage.tsx` with 2×2 Cards, Slide-over Sheet & Google Tabs**

- 2×2 responsive Card grid (`Google`, `WordPress`, `AI Provider`, `Zalo Official Account`) with Lucide icons, colored `Badge` (`Đã kết nối` / `Chưa kết nối`), active config preview (`gscSiteUrl`, `siteUrl`, `model`, `oaId`), and `Cấu hình` button opening a right `Sheet`.
- Inside Google `Sheet`: clean `Tabs` splitting **Search Console (SEO)** (amber alert if `webmasters.readonly` scope missing, `Kết nối lại Google` button, `Tải danh sách Properties`, Radix `Select` using non-empty values and preserving `savedGscSiteUrl` when loading sites, `Lưu GSC Property`) and **Google Sheets** (`Spreadsheet ID`, `Liệt kê sheets`).
- WordPress, AI Provider, and Zalo OA forms inside their `Sheet` with loading buttons, **Ngắt kết nối** via `ConfirmDialog`, and Sonner `toast.success` / `toast.error` on every action.

- [ ] **Step 2: Verify lint and build**

Run:
```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```
Expected: 0 warnings, 0 errors; build succeeds.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/features/automation/AutomationIntegrationsPage.tsx
git commit -m "feat(ui): redesign Configuration page with 2x2 integration cards and Slide-over Sheets"
```

---

### Task 7: SEO Analytics (`/seo`) Redesign, Recharts, Drawers & Legacy CSS Cleanup

**Files:**
- Modify: `frontend/src/features/seo/SeoTrendChart.tsx`
- Modify: `frontend/src/features/seo/SeoDiffModal.tsx`
- Create: `frontend/src/features/seo/SeoHistoryDiffModal.tsx`
- Modify: `frontend/src/features/seo/SeoDashboardPage.tsx`
- Modify: `frontend/src/App.tsx` (remove `import './App.css'`)
- Delete: `frontend/src/features/seo/SeoDashboard.css`, `frontend/src/features/automation/Automation.css`, `frontend/src/App.css`
- Modify: `frontend/src/index.css` (remove temporary legacy variable aliases if no longer referenced)

**Interfaces:**
- Consumes: `PageHeader`, `Card*`, `Badge`, `Button`, `Input`, `Textarea`, `Label`, `Switch`, `Tabs*`, `Table*`, `Dialog*`, `Sheet*`, `ConfirmDialog`, `Skeleton`, `EmptyState` from `frontend/src/components/ui/index.ts`; `recharts` (`ResponsiveContainer`, `ComposedChart`, `Area`, `Line`, `XAxis`, `YAxis`, `CartesianGrid`, `Tooltip`); `seoApi`, `automationApi` from `frontend/src/api`; `toast` from `sonner`

- [ ] **Step 1: Upgrade `SeoTrendChart.tsx` to Recharts**

Render a `Card` with 28/56-day segmented buttons and a `h-[260px] w-full min-w-0` wrapper containing Recharts `<ResponsiveContainer width="100%" height="100%">` + `<ComposedChart>`: `#72a440` gradient `<Area>` for `clicks` (left axis), subtle slate dashed `<Line>` for `impressions` (right axis), custom styled Vietnamese tooltip showing Ngày, Clicks, Impressions, CTR %, Vị trí TB, and clean `EmptyState` when no GSC data exists.

- [ ] **Step 2: Rebuild `SeoDiffModal.tsx` and create `SeoHistoryDiffModal.tsx`**

- `SeoDiffModal`: Radix `Dialog` (`max-w-4xl`), 2-column Before/After cards, live character counters (`/60` & `/155` with instant red badge on `&`), clean two-choice toggle/radio when `hasExistingFaq` is true (*"Chỉ cập nhật Meta (giữ nguyên FAQ cũ)"* vs *"Thay thế mục FAQ hiện có"*), read-only `content_recommendations` checklist with wp-admin link, Top 10 GSC query badges, and Approve/Reject `Button`s with `loading` state.
- `SeoHistoryDiffModal`: read-only Radix `Dialog` showing Before vs After SEO Title, Meta Description, AI reasoning, and 28-day Impact metrics for any `SeoHistoryItem`.

- [ ] **Step 3: Rebuild `SeoDashboardPage.tsx` with Quick Settings Sheet, Task Logs Sheet & Rollback ConfirmDialog**

- `PageHeader` with GSC property badge, persistent Dry-Run `Switch` pill, icon button opening **Cài đặt nhanh Sheet** (controlled inputs for `maxUrlsPerRun` & `minConfidenceScore` synced from server response, Auto-Apply Meta `Switch`, Zalo group checkboxes, explicit `Lưu cài đặt` button + toast), `Đồng bộ GSC`, and `Đồng bộ & Chạy` buttons with loading spinners.
- 4 balanced KPI `Card`s (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4`, `tabular-nums`, delta badges), `SeoTrendChart`, compact 28-day impact & pending-review summary strip, and 3 `Tabs`:
  1. `Đợt chạy & Chờ duyệt`: Run selector + progress bar + `Table` (`Xem / Duyệt` → `SeoDiffModal`, `Retry` → toast, `Log` → **Task Logs Slide-over Sheet**).
  2. `Lịch sử & Impact 28d`: `Table` with `Xem Diff` (`SeoHistoryDiffModal`) and `Rollback` (`ConfirmDialog`, zero `window.confirm()`!).
  3. `Bài mới AI`: `Table` of tracked articles with WP status badge and GSC metrics.
- Every action fires Sonner `toast.success` / `toast.error`.

- [ ] **Step 4: Delete legacy CSS files and run full verification**

Delete `SeoDashboard.css`, `Automation.css`, `App.css`, verify zero remaining `window.confirm` or legacy CSS imports, and run:
```bash
node --test frontend/test/utils.test.ts
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix cloudflare test
npm --prefix cloudflare run typecheck
```
Expected: All tests PASS; 0 lint warnings/errors; frontend build & cloudflare typecheck succeed.

- [ ] **Step 5: Commit**

```bash
git add frontend/
git commit -m "feat(ui): redesign /seo dashboard with Recharts, Drawers, Diff Dialogs, and remove legacy CSS"
```
