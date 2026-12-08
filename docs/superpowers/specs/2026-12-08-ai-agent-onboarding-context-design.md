# Thiết kế Hệ thống Ngữ cảnh Antigravity & Bản đồ Repo Tự sinh (`AGENTS.md` + `.agents/rules/` + `REPO_MAP.md`)

**Ngày:** 2026-12-08  
**Phạm vi:** Tối ưu ngữ cảnh chuẩn **Antigravity** (Progressive Disclosure qua `AGENTS.md` + `.agents/rules/*.md` với `trigger: model_decision`) và script sinh bản đồ repo tự động cho toàn bộ team cộng tác viên, **không thay đổi cấu trúc code** `cloudflare/` và `frontend/` sau đợt refactor `2d17481`.

---

## 1. Mục tiêu & Lý do (Intent & Why)

Khi cộng tác viên pull code mới về và mở bằng Antigravity, agent thường tốn nhiều token khởi động để quét cây thư mục, dò API route / bảng D1, đọc nhầm file sinh tự động siêu nặng (`worker-configuration.d.ts` 639 KB, `package-lock.json`, `frontend/dist/`), và mắc lại các ràng buộc đặc thù của dự án (TS 7, `oxlint`, Tailwind v4, D1, MCP, Cloudflare Workflows).

Hệ thống ngữ cảnh chuẩn Antigravity này giúp mọi agent trong team:
- Nắm kiến trúc, bảng định tuyến nhanh, lệnh chuẩn và danh sách *Do Not Read* ngay khi mở repo qua **`AGENTS.md`** (~80–100 dòng, < 4 KB).
- Tận dụng cơ chế **Progressive Disclosure bản địa của Antigravity** (`.agents/rules/*.md` dùng `trigger: model_decision`): mặc định chỉ tốn ~15 token mô tả trong `<user_rules>`, và agent **chỉ đọc luật backend hoặc frontend khi thực sự đụng vào phần đó**.
- Luôn có bản đồ mã nguồn chính xác 100% (**`docs/REPO_MAP.md`**) được sinh tự động bằng 1 lệnh (`npm run map`), không bao giờ bị lệch sau các đợt `git pull` / refactor.

---

## 2. Mục tiêu, Phi mục tiêu & Điều cần tránh

### Goals (Phải đạt)
- **G1 — Ngữ cảnh phân tầng chuẩn Antigravity:**
  - `AGENTS.md` ở gốc ≤ 100 dòng (always-on, < 4 KB — nằm rất xa giới hạn 24 KB/file và 20.000 token của Antigravity).
  - `.agents/rules/cloudflare-backend.md` (≤ 60 dòng) & `.agents/rules/frontend-ui.md` (≤ 60 dòng) dùng YAML frontmatter `trigger: model_decision` để chỉ nạp theo ngữ cảnh công việc.
- **G2 — Sạch sẽ, chỉ phục vụ Antigravity:** Không tạo các file con trỏ thừa cho tool khác (`CLAUDE.md`, `.github/copilot-instructions.md`, `.cursorignore`).
- **G3 — Chặn đọc file nặng / nhiễu:** Mục **Do Not Read** rõ ràng ngay trong `AGENTS.md` loại trừ `cloudflare/worker-configuration.d.ts`, `**/package-lock.json`, `frontend/dist/`, `**/.wrangler/`, `.superpowers/`, `docs/superpowers/`.
- **G4 — Bản đồ repo tự sinh, tất định (deterministic):** Script `scripts/gen-repo-map.mjs` (Node.js thuần, 0 dependency ngoài, chạy < 300ms) tự động quét:
  1. Toàn bộ API routes (method + full path + file nguồn) từ `cloudflare/src/api.ts`, `cloudflare/src/routes/*.ts`, `cloudflare/src/seo/routes.ts`.
  2. Toàn bộ bảng D1 từ `cloudflare/migrations/*.sql`.
  3. Cloudflare Workflows, Queues, Cron, D1 bindings từ `cloudflare/wrangler.jsonc`.
  4. Routes UI từ `frontend/src/App.tsx` và danh sách modules trong `cloudflare/src/` + `frontend/src/features/`.
  5. Xuất `docs/REPO_MAP.md` ổn định (không gắn timestamp để tránh git diff vô nghĩa) và hỗ trợ cờ `--check` phát hiện map bị lệch.
- **G5 — Root `package.json` thống nhất lệnh thao tác:** Cung cấp lệnh ngắn ở thư mục gốc (`npm run dev`, `npm run dev:frontend`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run deploy`, `npm run map`, `npm run map:check`), trong đó **`npm test` gộp luôn `npm run map:check`** cùng backend test, frontend test và test script sinh map để mọi lần chạy test đều tự động xác minh bản đồ khớp 100%.
- **G6 — Checklist bắt buộc cập nhật bản đồ trong `AGENTS.md`:**
  - Khi thêm/sửa/xóa API endpoint (`cloudflare/src/routes/*`, `cloudflare/src/seo/routes.ts`, `cloudflare/src/api.ts`) → bắt buộc chạy `npm run map`.
  - Khi thêm/sửa bảng D1 hoặc binding (`cloudflare/migrations/*.sql`, `cloudflare/wrangler.jsonc`) → bắt buộc chạy `npm run map`.
  - Khi thêm/sửa trang hoặc route UI (`frontend/src/App.tsx`, `frontend/src/features/*`) → bắt buộc chạy `npm run map`.
  - Trước khi kết thúc task / commit: bắt buộc chạy `npm run map:check` (đã gộp sẵn vào `npm test`) để chắc chắn `docs/REPO_MAP.md` khớp 100% với code.
- **G7 — Đồng bộ `README.md` với cấu trúc sau refactor `2d17481`:** Cập nhật cây thư mục và hướng dẫn dùng root scripts + `npm run map`.

### Non-Goals (Không làm trong đợt này)
- Không di chuyển, đổi tên hay refactor code ứng dụng trong `cloudflare/src/` hoặc `frontend/src/`.
- Không thêm git hooks (`pre-commit` / `post-merge`) tự sửa file sau `git pull`.
- Không tạo file cấu hình cho các AI IDE/CLI khác ngoài Antigravity.

### Anti-Goals
- Viết `AGENTS.md` dài lê thê (>150 dòng) khiến mỗi phiên chat mới đều tốn nhiều token nền.
- Nhân bản cùng nội dung giữa `AGENTS.md`, `.agents/rules/*.md`, và `README.md`.
- Script sinh map gắn timestamp hoặc đổi thứ tự ngẫu nhiên gây merge conflict.

---

## 3. Các phương án đã cân nhắc (Approaches)

| Phương án | Mô tả | Đánh đổi |
| --- | --- | --- |
| **1. Tối giản (`AGENTS.md` đơn lẻ)** | Chỉ tạo 1 file `AGENTS.md` ở gốc. | Nhẹ nhưng bản đồ file/route dễ lỗi thời sau refactor và dồn cả luật FE/BE vào mọi lượt chat. |
| **2. Ngữ cảnh phân tầng chuẩn Antigravity + Bản đồ tự sinh *(Đã chọn)*** | `AGENTS.md` gốc + `.agents/rules/{cloudflare-backend,frontend-ui}.md` (`trigger: model_decision`) + root `package.json` + `scripts/gen-repo-map.mjs` → `docs/REPO_MAP.md` (có `--check`). | Thêm 1 script Node thuần (~120 dòng), nhưng tận dụng đúng Progressive Disclosure của Antigravity, tiết kiệm ~60–80% token dò repo và chống lệch tài liệu. |
| **3. Skill + Git Hook tự động** | Phương án 2 + git hooks `post-merge`/`pre-commit` + nhiều Workspace Skills. | Dễ tạo thay đổi ngoài ý muốn sau `git pull`. |

---

## 4. Thiết kế chi tiết (Các file sẽ tạo / cập nhật)

### Các file mới
1. **`AGENTS.md`** *(root, ≤ 100 dòng, always-on)*:
   - Tóm tắt kiến trúc 1 đoạn.
   - Quy trình tra cứu tiết kiệm token: đọc `docs/REPO_MAP.md` trước khi chạy `find`/`grep`; đọc rule `.agents/rules/` tương ứng khi sửa BE hoặc FE.
   - Danh sách **Do Not Read** (`cloudflare/worker-configuration.d.ts`, `**/package-lock.json`, `frontend/dist/`, `**/.wrangler/`, `.superpowers/`, `docs/superpowers/`).
   - Bảng lệnh chuẩn ở root (`npm run dev`, `npm test`, `npm run lint`, `npm run build`, `npm run map`, `npm run map:check`).
   - **Checklist bắt buộc đồng bộ bản đồ (`REPO_MAP.md`):**
     - Thêm/sửa/xóa API endpoint (`cloudflare/src/routes/*`, `cloudflare/src/seo/routes.ts`, `cloudflare/src/api.ts`) → chạy `npm run map`.
     - Thêm/sửa bảng D1 hoặc binding (`cloudflare/migrations/*.sql`, `cloudflare/wrangler.jsonc`) → chạy `npm run map`.
     - Thêm/sửa trang hoặc route UI (`frontend/src/App.tsx`, `frontend/src/features/*`) → chạy `npm run map`.
     - Trước khi kết thúc task / commit → chạy `npm run map:check` (đã tích hợp trong `npm test`).
   - Quy tắc an toàn (không commit `.dev.vars`, không lộ secret).
2. **`.agents/rules/cloudflare-backend.md`** *(≤ 60 dòng, `trigger: model_decision`)*:
   - Quy ước Hono routes (`routes/*`, `seo/*`), D1 migrations & in-memory SQLite tests (`test/helpers/d1-sqlite.ts`), AES-GCM credentials, Cloudflare Workflow replay determinism (`step.do`), WordPress MCP Streamable HTTP (`initialize` → `Mcp-Session-Id`), và Rank Math guardrails (`&` bị cấm, NFC/NFD, WooCommerce/Flatsome `META_ONLY`).
3. **`.agents/rules/frontend-ui.md`** *(≤ 60 dòng, `trigger: model_decision`)*:
   - Quy ước React 19 + TS 7 (`verbatimModuleSyntax` → `import type`, `erasableSyntaxOnly` → không dùng `enum`), `oxlint` (`react/only-export-components`, tránh `setState` đồng bộ trong `useEffect`), Tailwind v4 (`@custom-variant dark`), Radix UI (`<SelectItem>` cấm `value=""`, `ConfirmDialog` thay `window.confirm`), Sonner Toast + `extractApiError()`, Recharts wrapper `h-[260px] w-full min-w-0`, và copy UI tiếng Việt.
4. **`package.json`** *(root, `"private": true`, không có dependencies)*:
   - Gom toàn bộ scripts: `dev`, `dev:frontend`, `build`, `lint`, `typecheck`, `test`, `test:backend`, `test:frontend`, `deploy`, `map`, `map:check`.
5. **`scripts/gen-repo-map.mjs`** & **`scripts/gen-repo-map.test.mjs`**:
   - Script Node.js ESM thuần parse tĩnh routes API, bảng D1, bindings `wrangler.jsonc`, routes FE, và danh sách module → xuất `docs/REPO_MAP.md` (hỗ trợ `--check`).
   - Unit test chạy bằng `node --test scripts/gen-repo-map.test.mjs` kiểm tra trích xuất chính xác và tính tất định.
6. **`docs/REPO_MAP.md`** *(tự sinh & commit vào git)*:
   - Gọn (~120–160 dòng) để Antigravity đọc 1 phát nắm trọn vị trí mọi route/bảng/file ngay sau `git pull`.

### Các file cập nhật
- **`.gitignore`** *(root)*: bổ sung `.superpowers/`, `.DS_Store` (giữ `.wrangler/`).
- **`README.md`**: cập nhật cây thư mục khớp với commit refactor `2d17481` và bổ sung hướng dẫn dùng root `package.json` + `AGENTS.md` / `npm run map`.

---

## 5. Quyết định mặc định (Builder Calls)
- Dùng **`.agents/rules/*.md` với `trigger: model_decision`** (chuẩn bản địa của Antigravity) thay vì đặt `cloudflare/AGENTS.md` và `frontend/AGENTS.md` — vì khi mở workspace ở root, Antigravity chỉ tự nạp `AGENTS.md` dọc từ CWD lên root chứ không quét xuống thư mục con, trong khi `.agents/rules/*.md` được Antigravity tự phát hiện ở cấp workspace và nạp theo yêu cầu.
- Commit `docs/REPO_MAP.md` vào git để sau mỗi lần `git pull`, agent đọc được bản đồ mới ngay lập tức; dùng `npm run map:check` để xác minh đồng bộ.
- Viết `AGENTS.md` và `.agents/rules/*.md` bằng tiếng Anh kỹ thuật ngắn gọn để tiết kiệm ~30% token nền cho LLM (vẫn giữ nguyên quy tắc copy UI tiếng Việt).
