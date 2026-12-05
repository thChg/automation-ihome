# Thiết kế lại Giao diện `iHome Automation` với Tailwind CSS v4 + shadcn/ui

**Ngày:** 2026-12-05  
**Phạm vi:** Thiết kế lại đồng bộ toàn bộ 6 màn hình của `frontend/` (React 19.3 + Vite 8 + Cloudflare Static Assets) không thay đổi hợp đồng API backend.  
**Trạng thái:** Hoàn chỉnh sau rà soát kỹ thuật — chờ phê duyệt để lập kế hoạch triển khai.

---

## 1. Mục tiêu & Lý do xây dựng (Intent & Why)

Giao diện `frontend/` hiện tại đang viết bằng CSS thuần thủ công (`index.css`, `Automation.css`, `SeoDashboard.css`, `LoginScreen.css`, `UsersPage.css`, `ProfilePage.css`) và bộc lộ 4 vấn đề ảnh hưởng trực tiếp tới trải nghiệm vận hành hàng ngày:
1. **Font & cấp bậc chữ thiếu thống nhất:** Chưa có webfont tiếng Việt chuyên dụng, kích thước chữ nhảy lệch giữa các màn hình (`18px` root, `56px` h1, `30px` h1, `12px`/`13px` hỗn tạp).
2. **Tổ chức thông tin rối:** Màn hình `/` trộn thống kê tổng quan với bảng Jobs; màn hình `/seo` xếp chồng KPI + Biểu đồ + Cài đặt nhanh + Bảng + Log trên cùng một dòng dọc; `/configuration` gộp lẫn Google Search Console và Google Sheets mà không phân tách.
3. **Chưa tận dụng pop-up / ngăn kéo (Drawer / Modal / AlertDialog):** Các khối cấu hình phụ, log chi tiết và xác nhận thao tác nguy hiểm (Xóa job, Xóa user, 1-Click Rollback) hiện đang dàn trải trên trang hoặc dùng `window.confirm()` mặc định của trình duyệt.
4. **Phản hồi hành động kém:** Thiếu hệ thống Toast nổi góc màn hình, thiếu spinner/trạng thái loading đồng nhất trên nút bấm, nhiều thao tác (duyệt/từ chối/xóa user, bật/tắt/xóa job) không báo rõ thành công hay lỗi.

### Goals (Mục tiêu phải đạt)
- **G1 — Hệ thiết kế thống nhất (Design System):** Cài đặt **Tailwind CSS v4** (`@tailwindcss/vite`), bộ primitive **shadcn/ui** (dựa trên Radix UI), **Lucide Icons**, **Sonner Toast** và **Recharts**, đồng bộ font **Be Vietnam Pro** (tiếng Việt sắc nét) + **JetBrains Mono** (URL/log/ID) và màu thương hiệu `#72a440`.
- **G2 — Tối ưu bố cục bằng Pop-up / Slide-over Drawer / AlertDialog:** Giữ các màn hình chính sạch thoáng; đưa các phần phụ (Cài đặt nhanh SEO, Log chi tiết URL, Cấu hình từng tích hợp, Tạo/Sửa/Xem chi tiết Job, Diff lịch sử) vào **Sheet (Drawer)** hoặc **Dialog**; thay thế 100% `window.confirm()` bằng **AlertDialog**.
- **G3 — Phản hồi hành động tức thì & rõ ràng:** Mọi thao tác gọi API trên tất cả 6 màn hình đều hiển thị trạng thái loading trên nút và phát **Sonner Toast** (xanh thành công / đỏ kèm lý do lỗi cụ thể từ backend).
- **G4 — Chế độ Sáng/Tối chủ động:** Mặc định **Light mode** sạch thoáng, kèm nút chuyển **Sáng / Tối** ngay ở sidebar (lưu `localStorage`, áp class `.dark` lên `<html>`).
- **G5 — Không làm mất bất kỳ chức năng hiện có nào:** Toàn bộ luồng auth, Jobs, SEO Analytics/Optimization (Dry-Run, Sync, Approve/Reject/Retry, 1-Click Rollback, Bài mới AI), Configuration (Google GSC + Sheets, WordPress, AI, Zalo OA), Users và Profile hoạt động 100% với các API backend hiện tại.

### Non-Goals
- Không thay đổi API backend (`cloudflare/src/*`) hay schema D1.
- Không thêm thư viện state management nặng (Redux/Zustand) hay router mới — giữ nguyên React state/context và `react-router-dom` hiện có.
- Không thêm đa ngôn ngữ i18n — toàn bộ UI dùng tiếng Việt nhất quán, gọn gàng.

### Anti-Goals
- Xung đột dependency với **React 19.3 + Vite 8** hoặc làm vỡ `npm --prefix frontend run build` / `oxlint`.
- Giữ lại CSS thuần cũ xung đột với Tailwind v4 (CSS cascade đè màu chữ, margin `h1` 56px, `text-align: center` trên `#root`).
- Gây nặng bundle không cần thiết trên Cloudflare Static Assets (ưu tiên import chọn lọc từ Radix UI, Lucide và Recharts).

---

## 2. Phương án thư viện UI đã cân nhắc (Approaches)

| Phương án | Tóm tắt | Đánh đổi | Quyết định |
| :--- | :--- | :--- | :--- |
| **Phương án 1: Tailwind CSS v4 + shadcn/ui (Radix UI) + Lucide + Sonner + Recharts** | Bộ component sở hữu trực tiếp trong `frontend/src/components/ui/`, font Be Vietnam Pro, màu `#72a440`, Toast bằng Sonner, biểu đồ Recharts. | Cần dựng sẵn ~14 UI primitives trong `components/ui/`. | **ĐƯỢC CHỌN** — Tương thích tốt nhất với React 19 + Vite 8, bundle gọn, thẩm mỹ SaaS hiện đại, linh hoạt cao cho Diff Viewer và Drawer. |
| **Phương án 2: Mantine v8 + Lucide + Recharts** | Thư viện UI all-in-one mạnh về admin dashboard. | Phụ thuộc runtime/CSS Mantine, kém linh hoạt khi tùy biến Diff Viewer đặc thù. | Loại |
| **Phương án 3: Ant Design v5** | Bộ ERP quen thuộc tại VN, nhiều component bảng sẵn. | Bundle lớn, cần patch React 19 cho static API, thẩm mỹ nặng nét ERP. | Loại |

---

## 3. Hệ thiết kế & Kiến trúc Frontend (Design System)

### 3.1 Typography, Màu sắc & Theme
- **HTML & Fonts (`frontend/index.html`):**
  - Đổi `<html lang="vi">` và `<title>iHome Automation — Trung tâm Tự động hóa & SEO</title>`.
  - Nhúng Google Fonts: **Be Vietnam Pro** (weights `400;500;600;700`) cho toàn bộ UI và **JetBrains Mono** (`400;500`) cho URL, mã log, ID, biểu thức Cron.
- **Thang chữ thống nhất (Type Scale):**
  - Page Title (`H1`): `24px` (`text-2xl font-semibold tracking-tight`).
  - Section Title (`H2`): `16px` (`text-base font-semibold`).
  - Body / Table / Input: `14px` (`text-sm`).
  - Label / Caption / Badge / Meta: `12px` (`text-xs`).
- **Quy chuẩn Bố cục & Nhịp điệu Thị giác (Layout & Spatial Rhythm — khắc phục cảm giác kệch cỡm):**
  - **Khung trang thống nhất:** Loại bỏ hoàn toàn `text-align: center` ở `#root`; mọi trang đăng nhập rồi đều dùng chung một vùng chứa `max-w-[1240px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6` trên nền canvas `slate-50` (Light) / `#0f1117` (Dark) để các card trắng nổi khối rõ ràng, đồng đều lề giữa mọi màn hình.
  - **Lưới KPI cân đối 4 cột (không để 5 thẻ chật chội / lẻ hàng):** Tất cả hàng KPI dùng `grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4`, cùng chiều cao, số liệu dùng `tabular-nums`, icon tròn góc phải, badge tăng/giảm căn thẳng hàng dưới cùng. Trên `/seo`, 4 KPI chính là **Clicks**, **Impressions**, **CTR TB**, **Vị trí TB**; chỉ số **Hiệu quả 28 ngày & Chờ duyệt** đặt gọn trong dải tóm tắt thanh lịch ngay trên khu vực Tabs (không còn thẻ thứ 5 bị ép hẹp).
  - **Page Header 1 hàng gọn mắt:** Bên trái chỉ gồm Tiêu đề (`24px`) + mô tả 1 dòng ngắn; bên phải tối đa **1 nút Primary** (`#72a440`) + 1–2 nút phụ cùng chiều cao (`h-9`), căn giữa theo cùng một trục ngang, ngăn cách với nội dung bằng đường kẻ mảnh `border-b pb-5`.
  - **Thanh lọc & Bảng dữ liệu chuẩn mực:** Thanh tìm kiếm/lọc đặt **bên trong** `CardHeader` của bảng (không thả trôi rời rạc bên ngoài); cột số liệu căn phải (`text-right tabular-nums`), cột URL rút gọn `truncate` kèm tooltip, mỗi hàng chỉ để tối đa **1 nút hành động chính + nút menu `⋯`** để cột cuối không bao giờ bị vỡ dòng.
  - **Form & Modal/Sheet có Header/Footer cố định:** Nhóm các trường ngắn theo lưới 2 cột đều nhau (`grid-cols-1 sm:grid-cols-2 gap-4`), khoảng cách đồng nhất `space-y-5`, thanh nút hành động neo gọn ở đáy Modal/Sheet (`border-t`) khi nội dung dài cần cuộn.
- **Bảng màu Semantic Tokens (`frontend/src/index.css` theo Tailwind v4 `@theme`):**
  - `--primary`: `#72a440` (iHome green), `--primary-hover`: `#5f8c33`, `--primary-foreground`: `#ffffff`.
  - Light mode (mặc định): nền canvas `#f8fafc` (`slate-50`), bề mặt card `#ffffff`, viền `#e2e8f0`, chữ chính `#0f172a`, chữ phụ `#64748b`.
  - Dark mode (`.dark` trên `<html>`): nền canvas `#0f1117`, bề mặt card `#161922`, viền `#262b38`, chữ chính `#f1f5f9`, chữ phụ `#94a3b8`, giữ `--primary: #72a440` (sáng hơn nhẹ `#82b84d` khi hiển thị text trên nền tối).
  - Semantic status: Success (`#72a440`/emerald), Warning (amber `#d97706`), Destructive (red `#dc2626`), Info (sky `#0284c7`).
- **Theme Context (`frontend/src/context/ThemeContext.tsx`):** Mặc định `'light'`, lưu `localStorage('ihome-theme')`, hỗ trợ chuyển `'light' | 'dark'` từ nút ở Sidebar (và trên màn hình Login).

### 3.2 Bộ UI Primitives (`frontend/src/components/ui/`)
Cài đặt các gói gọn nhẹ, tương thích React 19 + Vite 8:
- `tailwindcss`, `@tailwindcss/vite`, `clsx`, `tailwind-merge`, `class-variance-authority`
- `@radix-ui/react-dialog`, `@radix-ui/react-alert-dialog`, `@radix-ui/react-tabs`, `@radix-ui/react-switch`, `@radix-ui/react-select`, `@radix-ui/react-tooltip`, `@radix-ui/react-dropdown-menu`
- `lucide-react`, `sonner`, `recharts`

Các component dùng chung đặt tại `frontend/src/components/ui/`:
- `button.tsx` (variants: `default`, `secondary`, `outline`, `ghost`, `destructive`, `sm`, `icon`, hỗ trợ prop `loading?: boolean` hiện spinner `Loader2` tự động)
- `card.tsx` (`Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`)
- `badge.tsx` (variants: `default`, `success`, `warning`, `destructive`, `secondary`, `outline`)
- `input.tsx`, `textarea.tsx`, `label.tsx`, `select.tsx`, `switch.tsx`
- `dialog.tsx` (Modal giữa màn hình cho Diff Viewer, Tạo/Sửa Job, Xem chi tiết lịch sử)
- `sheet.tsx` (Slide-over Drawer từ cạnh phải cho Cài đặt nhanh SEO, Logs chi tiết URL, Cấu hình từng Integration)
- `alert-dialog.tsx` (Xác nhận hành động nguy hiểm: Xóa Job, Xóa User, 1-Click Rollback)
- `tabs.tsx`, `table.tsx`, `skeleton.tsx`, `empty-state.tsx`, `confirm-dialog.tsx` (wrapper tái sử dụng gọn)
- `frontend/src/lib/utils.ts` (`cn(...)`, `extractApiError(error, fallback)` để chuẩn hóa thông báo lỗi tiếng Việt cho Sonner Toast).

### 3.3 Hệ thống Phản hồi Hành động (Feedback Contract)
- Gắn `<Toaster richColors position="top-right" closeButton duration={4000} />` ở root `App.tsx`.
- **Mọi mutation** (Login, Register, Logout, Tạo/Sửa/Bật-Tắt/Chạy/Xóa Job, Lưu cấu hình Google/GSC/WP/AI/Zalo, Test Zalo, Gạt Dry-Run, Đồng bộ GSC, Chạy tối ưu, Approve/Reject/Retry/Rollback SEO, Duyệt/Từ chối/Xóa User):
  1. Hiển thị spinner (`loading={true}`) và khóa nút đang bấm.
  2. Thành công → `toast.success(...)` mô tả rõ việc vừa hoàn tất.
  3. Thất bại → `toast.error(extractApiError(err, ...))` trích xuất đúng `response.data.message` hoặc `guardrailIssues` từ server.
- Thay thế **toàn bộ** `window.confirm(...)` bằng `ConfirmDialog` (Radix `AlertDialog`) có tiêu đề, mô tả tác động và nút xác nhận màu đỏ.
- Khi tải dữ liệu lần đầu, dùng `Skeleton` thay vì chữ `"Đang tải..."` trần.

---

## 4. Thiết kế lại Từng Màn hình (Information Architecture & Pop-up Strategy)

### 4.1 App Shell & Sidebar (`AppLayout.tsx`)
```text
┌───────────────┬───────────────────────────────────────────────────────────┐
│ [iH] iHome    │  <Page Content — max-w-7xl mx-auto px-6 py-6>             │
│               │                                                           │
│ ▸ Tổng quan   │  Mỗi trang có PageHeader thống nhất:                      │
│ ▸ SEO & GSC   │  [Breadcrumb/Eyebrow]                                     │
│ ▸ Tích hợp    │  [H1 24px]                       [Secondary] [Primary CTA]│
│ ▸ Người dùng* │                                                           │
│               │                                                           │
│ ───────────── │                                                           │
│ ☀ Sáng / Tối  │                                                           │
│ ◀ Thu gọn     │                                                           │
│ [AV] admin@.. │                                                           │
└───────────────┴───────────────────────────────────────────────────────────┘
```
- Nhãn điều hướng tiếng Việt rõ ràng, thống nhất icon Lucide (`LayoutDashboard`, `TrendingUp`, `Plug`, `Users`, `UserCircle`, `Sun`/`Moon`, `PanelLeftClose`).
- Trên mobile (`< 768px`), có nút hamburger mở Sidebar dạng slide-over `Sheet` (không bị ép cột 72px mất nhãn).

### 4.2 Đăng nhập & Yêu cầu tài khoản (`LoginScreen.tsx`, `RegisterScreen.tsx`)
- Card căn giữa nền sạch với logo `iH` xanh `#72a440`, input rõ ràng kèm nút ẩn/hiện mật khẩu (`Eye`/`EyeOff`), nút submit có spinner, báo lỗi trực quan + `toast.success('Đăng nhập thành công')` khi vào hệ thống.

### 4.3 Tổng quan & Quản lý Jobs (`AutomationPage.tsx`, `AutomationJobsPage.tsx`, `JobDraftForm.tsx`)
- **Phân lớp rõ ràng:**
  - Hàng trên: 4 KPI cards gọn có icon (Tổng Jobs, Đang hoạt động, Đang chạy, Lỗi gần nhất).
  - Khối chính: Card **Danh sách công việc** có thanh lọc (Search input + Select Trạng thái + Select Loại job) và nút primary **+ Tạo job mới**.
  - Bảng Jobs sạch với cột: Tên & mô tả ngắn, Loại (Badge), Chu kỳ & Lần chạy kế tiếp, Trạng thái (`Switch` bật/tắt trực tiếp có toast!), và nhóm nút gọn: **Chạy ngay** (gọi `automationApi.runJob(id)` có toast!), **Cấu hình** (mở **Dialog** với `JobDraftForm` hoặc điều hướng sang `/seo` với `SEO_GSC_OPTIMIZATION`), và menu `...` (Xem chi tiết trong **Sheet**, Xóa qua **AlertDialog**).
- `JobDraftForm` tách thành các card nhóm rõ ràng bên trong Dialog cuộn mượt, không còn `<fieldset>` thô.

### 4.4 SEO Analytics & Auto-Optimization (`/seo` — `SeoDashboardPage.tsx`, `SeoTrendChart.tsx`, `SeoDiffModal.tsx`)
- **Làm gọn màn hình chính bằng Drawer & Modal:**
  - **Page Header:** Tên trang + Badge Property đang dùng (`sc-domain:ihomestore.vn`), bên phải gồm:
    - Pill `Switch` **Dry-Run** (vàng khi BẬT An toàn / xanh khi TẮT Live — lưu trực tiếp vào job chính kèm toast xác nhận).
    - Nút icon **Cài đặt** → mở **Slide-over Sheet** (chứa Auto-Apply Meta, Số URL tối đa 1–20 dạng controlled input, Ngưỡng tự tin AI, Chọn nhóm Zalo OA — không còn chiếm diện tích trên trang!).
    - Nút **Đồng bộ GSC** (secondary) và nút **Đồng bộ & Chạy** (primary `#72a440`).
  - **Hàng 4 KPI Cards cân đối:** Clicks, Impressions, CTR TB, Vị trí TB (có icon, `tabular-nums`, badge tăng/giảm xanh/đỏ rõ ràng), kèm dải pill tóm tắt gọn **Hiệu quả 28 ngày (`IMPROVED/evaluated`) · Số URL chờ duyệt** ngay trên khối Tabs.
  - **Biểu đồ Recharts (`SeoTrendChart.tsx`):** `ResponsiveContainer` + `ComposedChart` (Area fill xanh `#72a440` cho Clicks + Line nét mảnh cho Impressions, tooltip nổi hiển thị đủ Ngày, Clicks, Impressions, CTR %, Vị trí TB, bộ chọn 28/56 ngày).
  - **Khối 3 Tabs (`Tabs`):**
    1. **Đợt chạy & Chờ duyệt:** Thanh chọn Run + Progress bar gọn; bảng URL sạch với nút **Xem / Duyệt** mở **Dialog Diff Viewer 2 cột**, nút **Retry** (với task `FAILED`), nút **Log** mở **Slide-over Sheet Logs** (không còn mở inline làm dài bảng!).
    2. **Lịch sử & Impact 28d:** Bảng lịch sử có nút **Xem Diff** (mở Dialog chỉ xem Trước/Sau của thay đổi đã áp dụng) và nút **Rollback** mở **AlertDialog xác nhận** rõ ràng (thay hoàn toàn `window.confirm()`).
    3. **Bài mới AI:** Bảng bài tạo từ `SeoArticleWorkflow` có badge trạng thái WP (`draft`/`publish`), từ khóa chính, và chỉ số GSC 28 ngày.
- **Cải thiện UX trong `SeoDiffModal.tsx`:**
  - Dùng Radix `Dialog` rộng (`max-w-4xl`), 2 cột Trước/Sau rõ ràng, bộ đếm ký tự màu động (`/60`, `/155`, báo đỏ ngay khi gõ `&`).
  - Nếu bài đã có FAQ: dùng Radio/Toggle trực quan (*"Chỉ cập nhật Meta (giữ nguyên FAQ cũ)"* vs *"Thay thế mục FAQ hiện có"*) thay vì 2 checkbox lồng nhau gây khó hiểu.
  - Checklist `content_recommendations` có link mở thẳng bài trong `wp-admin`.

### 4.5 Cấu hình Tích hợp (`/configuration` — `AutomationIntegrationsPage.tsx`)
- Lưới 2×2 các Card tích hợp lớn, rõ ràng: **Google (Search Console & Sheets)**, **WordPress**, **AI Provider**, **Zalo Official Account**.
- Mỗi card hiện icon đặc trưng, Badge trạng thái (`Đã kết nối` xanh / `Chưa kết nối` xám), tóm tắt thông tin đang cấu hình (VD: `sc-domain:ihomestore.vn`, `https://ihomestore.vn`, `gpt-4o-mini`), và nút **Cấu hình**.
- Nhấn **Cấu hình** mở **Slide-over Sheet** bên phải (gọn hơn modal cũ):
  - Riêng **Google Sheet Drawer** tách rõ 2 tab bên trong: **Search Console (SEO)** (cảnh báo thiếu scope `webmasters.readonly`, nút Kết nối lại, tải & chọn Property, giữ ưu tiên Property đang lưu) và **Google Sheets** (kiểm tra Spreadsheet ID & liệt kê sheets).
  - Hỗ trợ nút **Ngắt kết nối** qua `AlertDialog` xác nhận + Toast.

### 4.6 Quản lý Người dùng & Hồ sơ (`UsersPage.tsx`, `ProfilePage.tsx`)
- **UsersPage:** Bảng `Table` gọn với cột Email, Vai trò (Badge), Trạng thái (Badge), Ngày tạo, và hành động **Phê duyệt / Từ chối / Xóa** (nút Xóa mở **AlertDialog** xác nhận, mọi hành động có loading + **Sonner Toast**).
- **ProfilePage:** Card hồ sơ rõ ràng với avatar chữ cái đầu, email, vai trò, tùy chọn giao diện Sáng/Tối và nút Đăng xuất có toast.

---

## 5. Lộ trình thực hiện theo lớp (Implementation Sequence)

1. **Nền tảng Design System:** Cấu hình `@tailwindcss/vite`, Google Fonts (**Be Vietnam Pro** + **JetBrains Mono**), tokens Light/Dark trong `index.css`, `ThemeContext`, `cn`/`extractApiError`, `<Toaster />`, và bộ UI primitives `frontend/src/components/ui/*`.
2. **App Shell & Auth/Profile/Users:** Thiết kế lại `AppLayout` (Sidebar + Mobile Sheet + Theme toggle), `LoginScreen`, `RegisterScreen`, `ProfilePage`, `UsersPage` (kèm ConfirmDialog & Toast).
3. **Dashboard, Jobs & Configuration:** Thiết kế lại `AutomationPage`, `AutomationJobsPage` (Switch bật/tắt, Chạy ngay, Dialog tạo/sửa, Sheet xem chi tiết, AlertDialog xóa), `JobDraftForm`, và `AutomationIntegrationsPage` (Grid 2×2 + Slide-over Sheet + Google tabs).
4. **SEO Analytics (`/seo`):** Thiết kế lại `SeoDashboardPage`, nâng cấp `SeoTrendChart` sang Recharts, nâng cấp `SeoDiffModal` sang Radix Dialog (cùng History Diff Modal), chuyển Quick Settings và Task Logs sang Slide-over Sheet, thay Rollback confirm bằng AlertDialog.
5. **Dọn CSS cũ & Kiểm chứng:** Xóa các file CSS thủ công đã thay thế (`Automation.css`, `SeoDashboard.css`, `LoginScreen.css`, `UsersPage.css`, `ProfilePage.css`, `AppLayout.css`, `App.css`), chạy `npm --prefix frontend run lint`, `npm --prefix frontend run build`, và kiểm tra trực tiếp trên local server `http://localhost:8787`.

---

## 6. Phần để lại cho người triển khai (Left to the Builder)

- Cách tổ chức chi tiết class Tailwind và animation của từng primitive trong `frontend/src/components/ui/`.
- Exact breakpoint / responsive collapse giữa desktop sidebar và mobile drawer.
- Format ngày giờ (`vi-VN`) và số lượng hàng skeleton hiển thị khi đang tải.
