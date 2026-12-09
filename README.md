# iHome Automation

Hệ thống tự động hóa vận hành, xuất bản nội dung AI, tối ưu hóa SEO khép kín theo dữ liệu **Google Search Console (GSC)** và gửi thông báo **Zalo Official Account (OA)** cho **iHome Store (`ihomestore.vn`)**.

Toàn bộ hệ thống chạy trên nền tảng **Cloudflare** (Workers + D1 + Workflows + Queues + Cron Triggers + Static Assets), phục vụ đồng thời cả Backend API và giao diện React SPA trên cùng một origin.

---

## 1. Tính năng chính

- **Xác thực & Phân quyền (RBAC):** Đăng nhập/đăng ký bằng phiên cookie HTTP-only (`ihome_session`), tài khoản đăng ký mới ở trạng thái `pending` chờ Admin phê duyệt, quản lý người dùng (`/users`) và hồ sơ cá nhân (`/profile`).
- **Quản lý công việc tự động hóa (`/`):**
  - Lên lịch định kỳ (Cron / Hàng tuần / Hàng ngày theo múi giờ `Asia/Ho_Chi_Minh`) hoặc chạy thủ công (**Chạy ngay**).
  - Hỗ trợ 3 loại job: `SEO_ARTICLE_GENERATION` (tạo bài chuẩn SEO từ Google Sheets → AI → WordPress), `SEO_GSC_OPTIMIZATION` (đồng bộ GSC & tối ưu SEO khép kín), và `ZALO_MESSAGING` (gửi tin nhắn nhóm Zalo GMF).
- **Trung tâm SEO Analytics & Tối ưu khép kín (`/seo`):**
  - Hỗ trợ **Đa website (Multi-Site):** quản lý nhiều website WordPress + Search Console Property + Brand Profile & Guardrails tách biệt trên cùng workspace; chuyển đổi qua lại trực tiếp trên Site Switcher tại `/seo` hoặc `/configuration`.
  - Biểu đồ xu hướng **28 ngày / 56 ngày** (Clicks, Impressions, CTR, Vị trí TB) so sánh kỳ trước.
  - Tự động phân loại URL cơ hội (`LOW_CTR`, `QUICK_WIN`, `DECAY`) và chấm điểm ưu tiên.
  - **Workflow Live Monitor:** Theo dõi trực tiếp 5 bước chạy, hiển thị lỗi chi tiết, tự động bắn Toast khi hoàn tất và nút **Ngừng chạy** (`Cancel Run`) bất cứ lúc nào.
  - **An toàn Rank Math & Bảo vệ trang bán hàng:** Hỗ trợ chế độ **Dry-Run** (chạy thử chưa ghi WordPress), kiểm duyệt Guardrail (giới hạn ký tự title ≤ 60 / description ≤ 155, cấm ký tự `&` trong meta, khóa `META_ONLY` cho sản phẩm WooCommerce và bài Flatsome UX Builder).
  - **Duyệt Diff & 1-Click Rollback:** Xem so sánh Trước/Sau, chỉnh sửa tay trước khi áp dụng lên WordPress, theo dõi bài mới AI và tự động đánh giá hiệu quả sau 28 ngày (`IMPROVED` / `NO_CHANGE` / `DECLINED`) kèm khôi phục nguyên bản 1 click.
- **Quản lý tích hợp (`/configuration`):** Cấu hình kết nối dùng chung qua Slide-over Drawer cho **Google** (Search Console + Sheets OAuth 2.0), **AI Provider** (OpenAI-compatible), **Zalo OA** và quản lý danh sách **Websites (WordPress & Search Console)** cho từng site.

---

## 2. Kiến trúc hệ thống & Tech Stack

```mermaid
flowchart LR
  User["Trình duyệt (React SPA)"] -->|"/api/*"| Worker["Cloudflare Worker (Hono)"]
  User -->|"Static Assets"| Assets["frontend/dist"]
  Worker --> D1[("Cloudflare D1 (SQLite)")]
  Cron["Cron Trigger (* * * * *)"] --> Worker
  Worker --> WfArticle["SeoArticleWorkflow"]
  Worker --> WfSeo["SeoOptimizationRunWorkflow"]
  Worker --> Queue["ZALO_QUEUE (+ DLQ)"]

  WfSeo --> GSC["Google Search Console API"]
  WfSeo --> WP["WordPress (REST + MCP Streamable HTTP)"]
  WfSeo --> AI["AI Provider (OpenAI-compatible)"]
  WfSeo --> Zalo["Zalo OA API"]
  WfArticle --> Sheets["Google Sheets API"]
  WfArticle --> AI
  WfArticle --> WP
  Queue --> Zalo
```

### Tech Stack

| Thành phần | Công nghệ chính |
| --- | --- |
| **Backend (`cloudflare/`)** | Cloudflare Workers, Hono 4, TypeScript 5.7, Cloudflare D1, Cloudflare Workflows, Cloudflare Queues, Cron Triggers, `bcryptjs`, `jose`, `cron-parser`, Vitest |
| **Frontend (`frontend/`)** | React 19, Vite 8, TypeScript 7, Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui (Radix UI), Lucide Icons, Sonner Toast, Recharts, Axios, `oxlint`, font **Be Vietnam Pro** & **JetBrains Mono** |
| **Lưu trữ mật khẩu & Token** | Password hash bằng `bcryptjs`; thông tin tích hợp (OAuth refresh token, WordPress Application Password, Zalo token) mã hóa **AES-GCM** trong D1 bằng `INTEGRATION_ENCRYPTION_KEY` |

---

## 3. Cấu trúc thư mục

*(Danh sách đầy đủ tất cả API endpoints, bảng D1 và route UI luôn được cập nhật tự động trong [docs/REPO_MAP.md](docs/REPO_MAP.md) qua lệnh `npm run map`.)*

```text
ihome-automation/
├── AGENTS.md                    # Điểm vào ngữ cảnh ngắn gọn cho Antigravity
├── package.json                 # Lệnh chuẩn ở root (dev, test, lint, build, map, deploy)
├── scripts/
│   ├── gen-repo-map.mjs         # Script sinh docs/REPO_MAP.md tất định (0 dependency)
│   └── gen-repo-map.test.mjs    # Unit test cho script sinh bản đồ repo
├── .agents/
│   ├── rules/                   # Antigravity conditional rules (cloudflare-backend, frontend-ui)
│   └── skills/                  # Workspace skills (VD: quy chuẩn Rank Math SEO)
├── cloudflare/                  # Backend Worker + Workflows + Queues + D1 migrations
│   ├── migrations/              # 0001_initial.sql, 0002_seo_optimization.sql, 0003_multi_site.sql
│   ├── src/
│   │   ├── index.ts             # Worker entrypoint (fetch, scheduled, queue, workflows)
│   │   ├── api.ts               # Gắn router gốc /api/*
│   │   ├── routes/              # auth.ts, users.ts, integrations.ts, jobs.ts
│   │   ├── seo/                 # Module SEO khép kín (routes, workflow, gsc, wp-adapter, ai, guardrails, apply, impact, progress, run-lock, tracked-articles, types)
│   │   └── *.ts                 # auth, db, http, integrations, execution, queue, schedule, scheduler, types
│   ├── test/                    # Vitest suite (in-memory SQLite mô phỏng D1)
│   ├── .dev.vars.example        # Mẫu biến môi trường local
│   └── wrangler.jsonc           # Cấu hình Workers, D1, Queues, Workflows, Cron, Assets
├── frontend/                    # Ứng dụng React SPA (build vào frontend/dist)
│   ├── src/
│   │   ├── api/                 # Axios client & endpoints (auth, users, automation, seo)
│   │   ├── components/          # AppLayout, ProtectedRoute & UI primitives (components/ui/)
│   │   ├── context/             # AuthContext, ThemeContext (Light/Dark)
│   │   ├── features/            # auth, automation (+ integrations/*Sheet), profile, seo (modular), users
│   │   └── lib/                 # cn(), extractApiError(), formatNumber(), formatDateVi()
│   └── test/                    # Unit tests chạy bằng Node built-in `node:test`
└── docs/
    ├── REPO_MAP.md              # Bản đồ repo tự sinh (routes, D1, bindings, modules)
    ├── PROJECT_MEMORY.md        # Tóm tắt kiến trúc & trạng thái dự án
    └── superpowers/             # Design specs & implementation plans
```

---

## 4. Hướng dẫn cài đặt & chạy Local (cho người mới)

### Yêu cầu môi trường
- **Node.js >= 24** (dùng cho `node --test` chạy trực tiếp `.ts`, Vite 8 và Wrangler 4).
- **npm** đi kèm Node.js.
- Tài khoản Cloudflare (chỉ bắt buộc khi deploy lên production; chạy local không cần).

### Bước 1: Cài đặt dependencies
Chạy tại thư mục gốc repository:

```bash
npm --prefix frontend install
npm --prefix cloudflare install
```

### Bước 2: Khởi tạo cơ sở dữ liệu D1 local
Chạy đầy đủ các file migration (`0001_initial.sql`, `0002_seo_optimization.sql`, `0003_multi_site.sql`) vào D1 local (lưu trong `cloudflare/.wrangler/state/`):

```bash
npm run d1:local
```

*(Hoặc chạy lẻ từng migration từ `cloudflare/`: `npm --prefix cloudflare run d1:local:0003`.)*

### Bước 3: Cấu hình biến môi trường local (`cloudflare/.dev.vars`)
Sao chép file mẫu và điền thông tin:

```bash
cp cloudflare/.dev.vars.example cloudflare/.dev.vars
```

Bảng mô tả các biến trong `cloudflare/.dev.vars`:

| Biến | Bắt buộc? | Mô tả |
| --- | --- | --- |
| `JWT_SECRET` | **Có** | Chuỗi bí mật dài, ngẫu nhiên để ký JWT phiên đăng nhập (`ihome_session`) |
| `INTEGRATION_ENCRYPTION_KEY` | **Có** | Chuỗi bí mật riêng (khác `JWT_SECRET`) để mã hóa AES-GCM token tích hợp trong D1 |
| `GOOGLE_CLIENT_ID` | Khi dùng Google | OAuth 2.0 Client ID (Google Cloud Console) |
| `GOOGLE_CLIENT_SECRET` | Khi dùng Google | OAuth 2.0 Client Secret |
| `GOOGLE_REDIRECT_URI` | Khi dùng Google | Local: `http://localhost:8787/api/automation/integrations/google/callback` |
| `AI_API_KEY` | Khi dùng AI | API Key của AI Provider (OpenAI hoặc tương thích OpenAI API) |
| `AI_BASE_URL` | Khi dùng AI | Base URL của AI Provider (VD: `https://api.openai.com/v1`) |
| `AI_MODEL` | Khi dùng AI | Tên model mặc định (có thể ghi đè trong màn hình **Cấu hình → AI**) |
| `ZALO_APP_ID` | Tùy chọn | Zalo App ID (nếu dùng gửi thông báo Zalo OA) |
| `ZALO_SECRET_KEY` | Tùy chọn | Zalo App Secret Key |
| `ZALO_REDIRECT_URI` | Tùy chọn | Local: `http://localhost:8787/api/automation/integrations/zalo/callback` |

> **Lưu ý bảo mật:** File `cloudflare/.dev.vars` đã nằm trong `.gitignore`. **Tuyệt đối không commit** file này hoặc bất kỳ API key/secret nào lên Git.

### Bước 4: Khởi chạy ứng dụng local
Lệnh sau sẽ build `frontend/` vào `frontend/dist` và khởi chạy Cloudflare Worker + Workflows + D1 local tại **http://localhost:8787**:

```bash
npm run dev
```

*(Tùy chọn khi làm UI cần Hot Reload nhanh)*: mở thêm terminal thứ 2 chạy Vite dev server (đã cấu hình sẵn proxy `/api` → `http://127.0.0.1:8787`):

```bash
npm run dev:frontend
```

### Bước 5: Tạo tài khoản Admin đầu tiên trên local
1. Mở http://localhost:8787/register và đăng ký một tài khoản (mặc định sẽ ở trạng thái `pending`, vai trò `user`).
2. Nâng tài khoản đó thành `admin` và kích hoạt (`active`) trong D1 local:

```bash
cd cloudflare && npx wrangler d1 execute DB --local --command \
  "UPDATE users SET role = 'admin', status = 'active' WHERE email = 'your-email@example.com';"
```

3. Đăng nhập tại http://localhost:8787/login.

### Bước 6: Kết nối các dịch vụ tích hợp trong `/configuration`
Sau khi đăng nhập, vào mục **Cấu hình** (`/configuration`) để thiết lập:
1. **Google (Search Console & Sheets):**
   - Bấm **Kết nối Google** để cấp quyền OAuth (`spreadsheets` + `webmasters.readonly`).
   - Tại tab **Search Console (SEO)**, bấm **Tải từ Google** và **ưu tiên chọn Domain Property** (dạng `sc-domain:ihomestore.vn`) thay vì URL-prefix (`https://...`) để tránh bị thiếu ngày dữ liệu.
2. **WordPress:**
   - Nhập Site URL (VD: `https://ihomestore.vn`), Username và **WordPress Application Password**.
   - Lưu ý: Site WordPress cần bật **WordPress MCP Adapter** (`/wp-json/mcp/mcp-adapter-default-server`) cùng các ability `ihome/*` và `rank-math/*`. Hệ thống tự động bắt tay phiên chuẩn MCP Streamable HTTP (`initialize` → `Mcp-Session-Id`).
3. **AI Provider:** Kiểm tra/cập nhật Base URL và Model (API Key được đọc an toàn từ `AI_API_KEY`).
4. **Zalo OA (tùy chọn):** Kết nối OA để nhận báo cáo tóm tắt sau mỗi đợt tối ưu SEO.

---

## 5. Luồng hoạt động chính của hệ thống

### 5.1. Luồng tối ưu SEO khép kín (`/seo` → `SeoOptimizationRunWorkflow`)
Khi bấm **Đồng bộ & Chạy** (hoặc đến lịch Cron):
1. **Bước 1 — Khởi tạo & Khóa đợt:** Kiểm tra khóa chống chạy trùng (tự giải phóng nếu đợt cũ treo > 2 giờ) và khởi tạo tiến độ 5 bước.
2. **Bước 2 — Đồng bộ GSC & Lọc URL:** Kéo chuỗi ngày **112 ngày** (phục vụ đủ cả biểu đồ 28 ngày và 56 ngày so sánh kỳ trước) và chỉ số từng URL, phân loại `LOW_CTR` / `QUICK_WIN` / `DECAY`, loại trừ URL đang trong cooldown và chọn tối đa `maxUrlsPerRun` URL (1–20).
3. **Bước 3 — Bài nháp AI & Impact 28d:** Kiểm tra trạng thái xuất bản của các bài nháp AI cũ và đánh giá hiệu quả 28 ngày sau tối ưu cho các bản ghi lịch sử đủ hạn.
4. **Bước 4 — Phân tích AI & Tối ưu URL:**
   - Chạy `preflight-wordpress` (fail-fast nếu chưa kết nối WordPress để tránh retry vô ích).
   - Với từng URL (nghỉ 3 giây giữa các URL): đọc nội dung từ WordPress MCP + Top 10 truy vấn GSC → gọi AI đề xuất SEO Title / Meta Description / FAQ → kiểm duyệt Guardrail → gắn trạng thái `DRY_RUN_READY` / `PENDING_APPROVAL` / `NEEDS_REVIEW` hoặc tự động áp dụng (`APPLIED`) nếu tắt Dry-Run + bật `autoApplyMeta` + phạm vi `META_ONLY`.
   - Có thể bấm **Ngừng chạy** (`POST /api/automation/seo/runs/:id/cancel`) bất cứ lúc nào để dừng workflow và giải phóng khóa.
5. **Bước 5 — Tổng kết & Thông báo Zalo:** Chốt số liệu đợt chạy và gửi tóm tắt qua Zalo OA (nếu có chọn nhóm).

### 5.2. Kích hoạt Cron trên local
Wrangler dev không tự chạy Cron Trigger. Nếu cần test bộ lập lịch định kỳ trên local:

```bash
curl "http://localhost:8787/cdn-cgi/local/scheduled"
```

---

## 6. Kiểm thử, Lint & Làm việc với Antigravity

Chạy toàn bộ bộ kiểm tra từ thư mục gốc trước khi tạo commit / Pull Request (`npm test` đã bao gồm kiểm thử backend, frontend, script map và `npm run map:check`):

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

### Tối ưu cho Antigravity & cộng tác viên sau mỗi lần `git pull`
- **[AGENTS.md](AGENTS.md):** Hướng dẫn khởi động ngắn gọn được Antigravity tự động nạp; liệt kê các file nặng không cần đọc (`worker-configuration.d.ts`, `package-lock.json`, `frontend/dist/`) và checklist cập nhật bản đồ.
- **[.agents/rules/](.agents/rules/):** Hai rule nạp theo ngữ cảnh (`trigger: model_decision`) cho [cloudflare-backend.md](.agents/rules/cloudflare-backend.md) và [frontend-ui.md](.agents/rules/frontend-ui.md).
- **[docs/REPO_MAP.md](docs/REPO_MAP.md):** Bản đồ tự sinh tất định toàn bộ API routes, bảng D1, bindings Cloudflare và routes/modules FE. Khi thêm/sửa/xóa API endpoint, bảng D1, binding hoặc trang UI, chạy:
  ```bash
  npm run map
  ```
  Và kiểm tra khớp 100% trước khi commit bằng `npm run map:check` (hoặc `npm test`).

### Lưu ý kỹ thuật quan trọng cho người mới
- **TypeScript 7 (`frontend/tsconfig.app.json`):** Bật `verbatimModuleSyntax: true` (phải dùng `import type` cho type-only imports) và `erasableSyntaxOnly: true` (không dùng `enum` của TypeScript, hãy dùng union string literals).
- **Oxlint (`frontend/`):** Yêu cầu `react/only-export-components` (tách CVA variants, React Context và custom hooks ra file `.ts` riêng) và tránh gọi `setState` đồng bộ trực tiếp trong `useEffect`.
- **Tailwind CSS v4:** Khai báo `@custom-variant dark (&:where(.dark, .dark *));` trong `frontend/src/index.css` để công tắc Sáng/Tối hoạt động độc lập với cấu hình hệ điều hành.
- **Radix UI `<Select>`:** Không bao giờ truyền `value=""` cho `<SelectItem>` (sẽ gây lỗi runtime); luôn dùng `placeholder` trên `<SelectValue>` và giá trị khác rỗng.
- **Thông báo & Xác nhận:** Mọi hành động gọi API đều dùng **Sonner Toast** (`toast.success` / `toast.error(extractApiError(...))`), không dùng `window.alert()` hay `window.confirm()` (dùng `ConfirmDialog` từ `frontend/src/components/ui/`).

---

## 7. Deploy lên Cloudflare Production

1. Đảm bảo đã đăng nhập Wrangler (`npx --prefix cloudflare wrangler login`) và kiểm tra `database_id` / queue names trong [cloudflare/wrangler.jsonc](cloudflare/wrangler.jsonc).
2. Áp dụng migration lên D1 remote:
   ```bash
   npm --prefix cloudflare run d1:remote
   npm --prefix cloudflare run d1:remote:0002
   npm --prefix cloudflare run d1:remote:0003
   ```
3. Thiết lập secrets trên Cloudflare (chạy trong `cloudflare/`):
   ```bash
   npx wrangler secret put JWT_SECRET
   npx wrangler secret put INTEGRATION_ENCRYPTION_KEY
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put GOOGLE_REDIRECT_URI
   npx wrangler secret put AI_API_KEY
   npx wrangler secret put AI_BASE_URL
   npx wrangler secret put AI_MODEL
   # Tùy chọn nếu dùng Zalo OA:
   npx wrangler secret put ZALO_APP_ID
   npx wrangler secret put ZALO_SECRET_KEY
   npx wrangler secret put ZALO_REDIRECT_URI
   ```
4. Build frontend & deploy Worker:
   ```bash
   npm --prefix cloudflare run deploy
   ```

Xem thêm chi tiết vận hành Cloudflare tại [cloudflare/README.md](cloudflare/README.md).

---

## 8. Xử lý lỗi thường gặp (Troubleshooting)

| Triệu chứng | Nguyên nhân & Cách xử lý |
| --- | --- |
| Đăng nhập local báo lỗi 500 (`no such table: users`) | Chưa chạy migration D1 local. Chạy `npm run d1:local` (hoặc chạy lần lượt `d1:local`, `d1:local:0002`, `d1:local:0003` trong `cloudflare/`). |
| Kết nối Google báo 503 (`Google OAuth environment variables are not configured`) | Chưa điền `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` trong `cloudflare/.dev.vars`, hoặc chưa khởi động lại `npm --prefix cloudflare run dev` sau khi sửa `.dev.vars`. |
| Biểu đồ GSC bị thiếu nhiều ngày | Kiểm tra lại Property trong **Cấu hình → Google**: chuyển từ URL-prefix (`https://...`) sang Domain Property (`sc-domain:...`), lưu lại rồi bấm **Đồng bộ GSC**. |
| Bước 4 báo `Chưa kết nối WordPress` | Vào **Cấu hình → WordPress** để nhập Site URL, Username và Application Password trước khi bấm **Đồng bộ & Chạy** (chế độ **Đồng bộ GSC** không cần WordPress). |
| Giao diện vẫn hiện bản cũ sau khi build | Khởi động lại `npm --prefix cloudflare run dev` và hard-refresh trình duyệt (`Cmd/Ctrl + Shift + R`). |
