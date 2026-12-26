# Nghiên cứu Giá Thị trường, Cập nhật Giá Sản phẩm Cũ & Cảnh báo Định kỳ — Design Spec

**Date:** 2026-12-26  
**Project:** `ihome-automation` (Cloudflare Workers + D1 + Workflows + React 19 SPA)  
**Target Site:** Multi-site (`seo_sites`), khởi điểm `iHome Store` (`ihomestore.vn`)

---

## 1. Intent & Why

Hiện tại hệ thống chỉ có 1 nút quét giá gắn trong bước 2 của trang Tạo sản phẩm mới (`/products`), dựa trên `google.serper.dev/search` + `fetch()` HTML thuần. Kiểm tra thực tế cho thấy 4 lỗi chí mạng:
1. Không gọi Serper `/shopping`, dù Google Shopping trả về 40 mức giá thị trường trong 1 lần gọi (VD: test thực tế phát hiện `Rapido R6S` trên `ihomestore.vn` đang để `9.676.000đ` trong khi thị trường là `4.850.000đ – 5.990.000đ`).
2. Cắt danh sách đối thủ cấu hình ở `.slice(0, 8)` (làm rơi 7/15 domain của `iHome Store`) và chỉ lấy 1 URL đầu mỗi domain (dễ dính bài blog/danh mục).
3. `fetch()` thuần bị chặn 403/WAF hoặc gặp web render JS (CellphoneS, Điện Máy Xanh...), còn parser chỉ đọc `JSON-LD` + 3 thẻ `<meta>`.
4. Không có quy trình quét giá, so sánh và cập nhật giá cho **sản phẩm cũ đang bán trên WooCommerce**, cũng như không có **quét định kỳ và thông báo cảnh báo trong hệ thống**.

**Mục tiêu:** Xây dựng bộ máy nghiên cứu giá 4 bước khép kín (Serper `/shopping` + Bộ nhớ URL đối thủ + Thác nước trích xuất 3 lớp có Cloudflare Browser Rendering + AI đối chiếu biến thể), dùng chung cho:
- Trang **Tạo sản phẩm mới** (`/products` — nâng cấp trực tiếp, giữ tương thích ngược),
- Trang **Nghiên cứu & Quản lý giá** (`/pricing` — đồng bộ sản phẩm cũ từ WooCommerce, so sánh giá, duyệt cập nhật trực tiếp `regular_price` / `sale_price`),
- **Quét định kỳ (Cron + Workflow)** sinh **Thông báo hệ thống trong app** (không phụ thuộc Zalo).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Phủ **100% đối thủ đã cấu hình** trong báo cáo trạng thái (`FOUND_SHOPPING`, `FOUND_DIRECT`, `FOUND_BROWSER`, `NOT_FOUND`, `BLOCKED`, `OUT_OF_STOCK`), không bao giờ âm thầm làm biến mất đối thủ.
- Lưu **Competitor URL Mapping** (`price_competitor_links`) để quét lại nhanh, đúng sản phẩm, cho phép người dùng gắn/sửa tay URL đối thủ.
- Dùng **thác nước 3 lớp** (HTML mở rộng → AI trích xuất text → Cloudflare Browser Rendering REST API) để giải quyết trang thiếu JSON-LD hoặc render bằng JS.
- Kết hợp **Serper `/shopping`** (map tên hiển thị shop ↔ domain đối thủ, tách toggle sàn `Shopee / Lazada`, AI lọc chặt đúng model & đúng phiên bản).
- Cập nhật **chỉ `regular_price` & `sale_price`** lên WooCommerce cho sản phẩm cũ (tuyệt đối không ghi đè mô tả, ảnh, thuộc tính, hay Rank Math SEO meta).
- Quét định kỳ qua Cloudflare Cron + `PriceMonitorWorkflow`, tạo **Thông báo hệ thống trong app** (`system_notifications`) có chống spam (dedupe).

### Non-Goals
- Không tự động đổi giá trên WooCommerce khi chưa có người bấm duyệt (`human-in-the-loop` bắt buộc).
- Không vượt CAPTCHA / anti-bot challenge bằng thủ thuật (nếu trang vẫn chặn CAPTCHA sau Browser Rendering → báo rõ `BLOCKED` kèm link mở tay).
- Không gửi cảnh báo qua Zalo ở giai đoạn này (có thể cắm thêm channel Zalo sau trên cùng bảng `system_notifications`).
- Không hỗ trợ sản phẩm biến thể WooCommerce phức tạp (`variable` variations) ở phase 1 — tập trung vào sản phẩm `simple` (khớp với `wc-client.ts` hiện tại), sản phẩm `variable` vẫn hiển thị giá hiện tại để theo dõi nhưng khóa nút ghi đè nếu không phải `simple`.

### Anti-Goals
- Không được để 1 đối thủ lỗi/timeout làm hỏng cả phiên quét hoặc làm lệch giá min/max do lọt phụ kiện, sai model (`T90s` vs `T90`, `RR6` vs `R6S`), khác biến thể (bản cấp xả nước tự động vs bản thường), hoặc cửa hàng nước ngoài (`Middle East`, `desertcart.com.sa`).
- Không được để quét định kỳ tiêu tốn credit quá mức (chế độ định kỳ mặc định dùng `SHOPPING_ONLY` + các link đối thủ đã lưu, không chạy discovery `site:` hàng loạt mỗi đêm).

---

## 3. Approaches Considered

| Phương án | Mô tả | Đánh đổi | Quyết định |
| --- | --- | --- | --- |
| **A. Shopping-Only + AI** | Chỉ gọi Serper `/shopping` + AI lọc biến thể | Rẻ & nhanh nhất (1 credit/SP), nhưng thiếu đối thủ không chạy Google Shopping Ads (CellphoneS, Senbot...) và thiếu link trực tiếp | Không chọn |
| **B. Hybrid 2 tầng (không Browser Rendering)** | `/shopping` + `site:` + `fetch()` HTML mở rộng + AI | Không thêm binding/API mới, nhưng các site điện máy lớn render JS/WAF vẫn trả 403 | Không chọn |
| **C. Hybrid 4 bước + Cloudflare Browser Rendering (Phương án 1 — Đã chốt)** | `/shopping` + Bộ nhớ URL đối thủ + Thác nước 3 lớp (`fetch` mở rộng → AI → Cloudflare Browser Rendering REST API) + AI đối chiếu biến thể + Cập nhật WC + Quét định kỳ + Thông báo trong app | Dùng ngay Cloudflare Browser Rendering REST API đã xác nhận hoạt động trên tài khoản Cloudflare hiện tại (không cần thêm npm `@cloudflare/puppeteer`, chỉ tính phí duration sau 10h miễn phí/tháng, không tốn phí concurrency). Tỷ lệ trúng cao nhất, chi phí kiểm soát chặt theo chế độ `SHOPPING_ONLY` vs `DEEP`. | **Đã chọn** |

---

## 4. Technical Architecture & Constraints

### 4.1. Global Constraints
- **Platform:** Cloudflare Workers (Hono 4, TS 5.7), D1 SQLite, Cloudflare Workflows, Cron `* * * * *`; React 19, Vite 8, TypeScript 7 (`verbatimModuleSyntax: true`, `erasableSyntaxOnly: true` — không dùng `enum`), Tailwind CSS v4, shadcn/ui, Lucide, Sonner, Recharts, `oxlint`.
- **Browser Rendering Integration:** Dùng **Cloudflare Browser Rendering REST API** (`POST https://api.cloudflare.com/client/v4/accounts/{accountId}/browser-rendering/markdown` và `/content`), không cài thêm `@cloudflare/puppeteer`. Thông tin xác thực (`accountId`, `apiToken`) lưu mã hóa AES-GCM trong `automation_integrations` với `integration_type = 'BROWSER_RENDERING'` (có fallback env `CF_ACCOUNT_ID` / `CF_BROWSER_RENDERING_TOKEN`).
- **Security:** Mọi URL tải ngoài phải đi qua `assertSafeExternalUrl` / `fetchSafeExternalResponse` (chặn SSRF private IP/localhost). Không bao giờ log hay trả API key/token thô.
- **Workflow Replay Safety:** Trong `PriceMonitorWorkflow`, mọi tác vụ I/O và ghi D1 phải nằm trong `step.do(...)` với tên bước xác định (`scan-tracked-${id}`), độc lập lỗi giữa từng sản phẩm.
- **UI & Copy:** 100% tiếng Việt tự nhiên; không dùng `window.confirm`/`window.alert` (dùng `ConfirmDialog`); mọi mutation có `loading` + Sonner toast; Recharts `<ResponsiveContainer>` luôn nằm trong container có chiều cao pixel cố định và `min-w-0`; không đặt `value=""` trong Radix `<SelectItem>`; tách custom hooks/constants sang file `.ts` riêng (`react/only-export-components`).
- **Repo Map Sync:** Chạy `npm run map` và xác minh `npm test && npm run lint && npm run typecheck && npm run build`.

### 4.2. Price Extraction Pipeline (4 Steps)
1. **Competitor URL Memory (`price_competitor_links`):**
   - Mỗi cặp `(tracked_product_id, competitor_domain)` lưu `product_url`, `source` (`'AUTO' | 'MANUAL'`), trạng thái và giá gần nhất.
   - Link `MANUAL` không bao giờ bị ghi đè bởi auto-discovery.
2. **Parallel Discovery & Market Broad Sweep:**
   - **Serper `/shopping`** (`gl: 'vn'`, `hl: 'vi'`, `num: 40`): luôn chạy để phủ toàn thị trường; map `source`/`link` về đối thủ đã cấu hình qua bộ chuẩn hóa alias tiếng Việt (`Điện máy XANH` ↔ `dienmayxanh.com`, `Mi Việt Nam` ↔ `mivietnam.vn`, `Hoàng Hà Mobile` ↔ `hoanghamobile.com`, `Xlap Việt Nam` ↔ `xlap.vn`, `Ecovacs Việt Nam` ↔ `ecovacs.com.vn` / `ecovacsvietnam.vn` / `ecovac.vn`, ...); gắn cờ `isMarketplace` (`Shopee`, `Lazada`, `Tiki`, `Sendo`) và loại chính shop của mình theo cả domain lẫn `brandName`.
   - **Targeted `site:` Discovery (chỉ chạy ở chế độ `DEEP` cho các đối thủ đã cấu hình chưa có trong Shopping và chưa có URL lưu sẵn):** chia batch **3 domain/query** (bỏ hoàn toàn giới hạn `.slice(0, 8)`), chấm điểm URL (`scoreCandidateProductUrl`) để ưu tiên trang sản phẩm và loại trừ `/tin-tuc/`, `/blog/`, `/danh-muc/`, `/phu-kien/`, giữ tối đa 2 URL ứng viên tốt nhất mỗi domain.
3. **3-Layer Extraction Waterfall (cho mỗi URL đối thủ cần kiểm tra):**
   - **Lớp 1 (Fast Fetch + Expanded Parser):** `fetchSafeExternalResponse` (`maxBytes: 3_000_000`, `timeoutMs: 8_000`) → `extractPriceFromProductHtml`:
     1. `JSON-LD` (`Product` / `Offer` / `AggregateOffer`)
     2. `<meta>` (`product:price:amount`, `og:price:amount`, `twitter:data1`)
     3. `Microdata` (`itemprop="price"` / `itemprop="lowPrice"`)
     4. Embedded JSON (`__NEXT_DATA__`, `__NUXT__`, WooCommerce `data-product_variations`)
     5. VN e-commerce DOM patterns (WooCommerce `.price ins/del`, `.woocommerce-Price-amount`, Haravan/Sapo price classes)
   - **Lớp 2 (AI HTML Text Extraction):** Nếu tải được HTML hợp lệ (> 500 ký tự text) nhưng Lớp 1 trả `null`, rút gọn phần nội dung chính (~5.000 ký tự đầu tiên quanh tiêu đề & vùng giá) gửi `requestAiChatJson` trích `{ salePrice, regularPrice, variantNote, inStock, matchedTarget }`.
   - **Lớp 3 (Cloudflare Browser Rendering Fallback):** Chỉ kích hoạt khi Lớp 1 bị lỗi HTTP (`403`/`429`/`5xx`/timeout) hoặc Lớp 1+2 không tìm thấy giá (nghi SPA render JS), **và** tích hợp `BROWSER_RENDERING` đã cấu hình (giới hạn tối đa 5 trang Browser Rendering mỗi phiên quét để kiểm soát thời gian/chi phí). Gọi `/browser-rendering/markdown` → đưa markdown rút gọn cho Lớp 2 AI extractor (nếu rỗng thử `/content` → Lớp 1). Nếu vẫn thất bại → gắn trạng thái `BLOCKED` (kèm `statusDetail`).
4. **AI Strict Variant Verification & Aggregation:**
   - Gửi danh sách ứng viên có giá cho AI phân loại: `exact_match` | `different_variant` | `wrong_model` | `accessory` | `used_or_deposit` | `foreign_store`.
   - Chỉ tính `lowestValidPrice`, `marketMedianPrice`, `highestValidPrice`, `suggestedSalePrice`, `suggestedRegularPrice` trên các mục `included === true` (`exact_match`, không phải shop của mình, tôn trọng tùy chọn `excludeMarketplaces`).
   - Trả về đầy đủ `competitorStatuses[]` cho **mọi domain** trong `site.brandProfile.competitorDomains`.

### 4.3. D1 Data Model (`cloudflare/migrations/0009_market_price_research.sql`)
- `price_tracked_products`: lưu sản phẩm đồng bộ từ WooCommerce (`UNIQUE(site_id, wc_product_id)`), giá hiện tại (`current_regular_price`, `current_sale_price`), kiểu sản phẩm (`wc_type`), cài đặt theo dõi (`monitor_enabled`, `alert_threshold_pct`, `alert_threshold_vnd`, `exclude_marketplaces`), và tóm tắt lần quét gần nhất (`last_scanned_at`, `last_market_min_price`, `last_market_median_price`, `last_own_diff_pct`, `last_scan_status`).
- `price_competitor_links`: lưu mapping URL (`UNIQUE(tracked_product_id, competitor_domain)`), `source` (`AUTO`/`MANUAL`), giá và trạng thái gần nhất.
- `price_scan_snapshots`: lưu lịch sử quét (`trigger_type`, `scan_mode`, giá của mình tại thời điểm quét, min/median/max thị trường, JSON `competitor_statuses`, `items`, `warnings`).
- `system_notifications`: hộp thư thông báo toàn hệ thống (`site_id`, `category`, `severity`, `title`, `message`, `metadata_json`, `action_url`, `is_read`, `dedupe_key UNIQUE`, `created_at`, `read_at`).
- `price_monitor_schedules`: lịch quét định kỳ theo từng site (`site_id UNIQUE`, `enabled`, `cron_expression`, `timezone`, `default_threshold_pct`, `default_threshold_vnd`, `exclude_marketplaces`, `max_products_per_run`, `next_run_at`, `last_run_at`, `last_run_status`, `last_run_summary_json`).

### 4.4. Alerting & Periodic Scan Rules
- **Ngưỡng cảnh báo:** Tính `ownEffectivePrice = currentSalePrice ?? currentRegularPrice`. Nếu `ownEffectivePrice > 0` và `lowestValidPrice > 0`:
  - `diffVnd = ownEffectivePrice - lowestValidPrice`
  - `diffPct = (diffVnd / lowestValidPrice) * 100`
  - Bắn cảnh báo khi `diffVnd > 0 && (diffPct >= thresholdPct || diffVnd >= thresholdVnd)` (mặc định `5%` hoặc `300.000đ`).
  - `severity = diffPct >= 15 ? 'CRITICAL' : 'WARNING'`.
  - `dedupe_key = "price-alert:${trackedProductId}:${YYYY-MM-DD}:${lowestValidPrice}"` → `INSERT ... ON CONFLICT(dedupe_key) DO NOTHING`.
- **Quét định kỳ:** Hook vào `runScheduler` (`cloudflare/src/jobs/scheduler.ts`) cùng cơ chế optimistic lock `WHERE next_run_at = ?` → kích hoạt `PriceMonitorWorkflow`. Trong workflow, mỗi sản phẩm chạy chế độ nhẹ (`SHOPPING_ONLY` + đọc trực tiếp các `price_competitor_links` đã lưu).

---

## 5. Decisions Left to the Implementer (Helium)
- Chi tiết bố cục CSS/Tailwind cụ thể của các thẻ KPI và bảng trong `/pricing` miễn tuân thủ đúng shadcn/ui primitives và bảng màu hiện tại (`#72a440`, Be Vietnam Pro, JetBrains Mono cho giá/URL).
- Thứ tự sắp xếp phụ trong bảng sản phẩm (mặc định ưu tiên sản phẩm lệch giá cao nhất lên đầu).
- Danh sách alias mặc định trong `competitor-aliases.ts` có thể mở rộng thêm các nhà bán lẻ điện máy phổ biến tại Việt Nam ngoài bộ tối thiểu trong kế hoạch.
