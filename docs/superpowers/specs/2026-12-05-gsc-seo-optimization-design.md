# Thiết kế Hệ thống Tự động Phân tích, Tối ưu & Đo lường SEO (GSC + AI + WordPress/Rank Math) trên `ihome-automation`

**Ngày:** 2026-12-05  
**Phạm vi:** Mở rộng trực tiếp trong monorepo `ihome-automation` (`cloudflare/` + `frontend/`) phục vụ `ihomestore.vn`.  
**Trạng thái:** Hoàn chỉnh sau rà soát kỹ thuật — chờ phê duyệt để lập kế hoạch triển khai.

---

## 1. Mục tiêu & Lý do xây dựng (Intent & Why)

Người vận hành `ihomestore.vn` muốn thấy rõ **hiệu quả thực tế của hoạt động SEO qua bảng biểu và con số** (traffic, CTR, thứ hạng, biến động trước/sau — và mở rộng sang tỉ lệ chuyển đổi ở pha sau), đồng thời có một hệ thống đáng tin cậy giúp:
1. Tự động phân tích tình trạng trang web từ dữ liệu Google Search Console (GSC).
2. Đưa ra quyết định tối ưu hợp lý, hỗ trợ **tự động hoàn toàn** với thay đổi an toàn (Rank Math SEO Meta) và **bán tự động có duyệt** với thay đổi mở rộng (FAQ + checklist gợi ý nội dung), kèm khả năng **1-Click Rollback**.
3. Liên thông dữ liệu hiệu quả của cả **bài mới đăng tự động** (`SeoArticleWorkflow`) lẫn **bài/sản phẩm cũ được tối ưu** trong cùng một bảng điều khiển.

### Goals (Mục tiêu phải đạt)
- **G1 — Dashboard hiệu quả SEO rõ ràng:** Biểu đồ xu hướng site-wide (Clicks, Impressions, CTR, Vị trí trung bình 28 ngày vs. 28 ngày trước), bảng lọc URL theo nhóm vấn đề (`LOW_CTR`, `QUICK_WIN`, `DECAY`), bảng theo dõi bài mới từ `SeoArticleWorkflow`, và báo cáo **Impact Tracking sau 28 ngày**.
- **G2 — Tối ưu tự động/bán tự động an toàn theo `post_type`:** Áp dụng cho cả bài viết blog (`post`) và sản phẩm WooCommerce (`product`) với luật an toàn tách riêng; tự động bỏ qua `page` và mọi nội dung dùng Flatsome UX Builder.
- **G3 — Bền bỉ & không làm sập shared hosting:** Thực thi bằng một Cloudflare Workflow cấp đợt chạy (`SeoOptimizationRunWorkflow`) lặp tuần tự từng URL với `step.do` độc lập, nghỉ giãn nhịp (`step.sleep`), khóa chống chạy chồng chéo trên D1, tách biệt retry AI và retry WordPress, tự xóa LiteSpeed Cache và kiểm tra lại Rank Math sau khi sửa.
- **G4 — Kiểm soát minh bạch & khôi phục tức thì:** Một công tắc **Dry-Run** duy nhất gắn thẳng vào job chính, **Live Step Tracker**, **Diff Viewer (Trước/Sau)**, nút **Approve & Apply**, **Retry từng URL**, **1-Click Rollback**, và gửi tóm tắt đợt chạy qua **Zalo OA**.
- **G5 — Giữ vững chuẩn 100/100 Rank Math SEO của `ihomestore.vn`:** Mã hóa các guardrail thực chiến (không dùng `&` trong meta description, giữ từ khóa chính nguyên văn trong tiêu đề, không tự viết lại thân bài làm mất ảnh/`alt`/internal link, cooldown 28 ngày).

### Non-Goals (Chưa làm trong phạm vi 3 giai đoạn này)
- **Đo lường chuyển đổi (GA4 / Đơn hàng WooCommerce):** Để sang **Giai đoạn 4** theo quyết định đã chốt; thiết kế DB mở sẵn để gắn thêm theo khóa `(metric_date, url)` mà không phải sửa bảng cũ.
- **Quản lý đa website WordPress (multi-tenant):** Chỉ tập trung một site `ihomestore.vn` ở hiện tại (nhưng tách sẵn interface `WordPressSeoAdapter` để dễ mở rộng).
- **Thông báo Telegram / Slack:** Không tích hợp; sử dụng **Zalo OA** đã có sẵn trong `ihome-automation`.
- **Cloudflare R2:** Không thêm R2 bucket; toàn bộ snapshot `before_json`/`after_json` lưu trong D1 hiện tại.
- **Tự động sửa thân bài (`post_content` ngoài khối FAQ) hoặc thân mô tả `product` / `page`:** Bị khóa cứng ở tầng code; gợi ý làm mới nội dung sâu cho `post` chỉ hiển thị dạng checklist để biên tập viên chủ động chỉnh trong wp-admin.

### Anti-Goals (Thất bại nghiệp vụ dù code chạy không lỗi)
- Gửi request song song làm LiteSpeed WAF trên `ihomestore.vn` trả `503 Service Unavailable`.
- Làm vỡ layout Flatsome UX Builder (`[section`, `[ux_`, `[row`, `[col`), xóa nhầm ảnh/`alt`/internal link, hoặc làm sai giá/thông số sản phẩm WooCommerce.
- Làm rớt điểm Rank Math Site-Wide SEO Analysis dưới 100/100 (ví dụ: sinh meta description có `&` bị encode thành `&amp;` vượt 160 ký tự, hoặc làm mất từ khóa trọng tâm khỏi `post_title`).
- Để công tắc Dry-Run trên Dashboard lệch pha với lịch Cron khiến hệ thống tự ghi lên WordPress ngoài ý muốn.
- Để AI sửa đi sửa lại cùng một URL trước khi đủ 28 ngày cho Google đánh giá lại.

---

## 2. Ràng buộc thực tế từ hệ thống hiện có

1. **Hạ tầng `ihome-automation` đang có sẵn:**
   - Cloudflare Worker (`cloudflare/src/index.ts`) chạy Hono API (`/api/*`), phục vụ React/Vite SPA qua `ASSETS`, D1 database `ihome-automation`, Cron `* * * * *`, Queue `ihome-zalo`, Workflow `SeoArticleWorkflow`.
   - Đã có sẵn auth JWT/cookie, quản lý user, bảng `automation_integrations` (mã hóa AES-GCM), `automation_jobs`, `automation_executions`, `automation_execution_logs`.
2. **WordPress `ihomestore.vn`:**
   - Đang chạy WordPress 7.1.5 + WooCommerce + Flatsome + LiteSpeed + Rank Math + MCP Adapter (`/wp-json/mcp/mcp-adapter-default-server`) với 10 custom abilities `ihome/*` (`ihome/search-posts`, `ihome/get-post-content`, `ihome/update-post-seo`, `ihome/update-post-content`, `ihome/purge-cache`,...) và `rank-math/analyze-post-content`.
   - Shared hosting LiteSpeed bị throttle khi nhận nhiều request đồng thời hoặc >35–40 request liên tiếp không nghỉ → bắt buộc thực thi **tuần tự tuyệt đối (concurrency = 1)** đối với WordPress, giãn nhịp giữa các URL và exponential backoff khi gặp `503`/`429`.
3. **Google OAuth hiện có (`cloudflare/src/api.ts`):**
   - Hiện mới xin scope `https://www.googleapis.com/auth/spreadsheets`. Cần mở rộng thêm `https://www.googleapis.com/auth/webmasters.readonly` và yêu cầu admin bấm **Kết nối lại Google** một lần trong trang `/configuration`, sau đó chọn GSC Property (ví dụ `sc-domain:ihomestore.vn`).
4. **Zalo OA hiện có (`cloudflare/src/queue.ts`):**
   - Đã có kết nối Zalo OA, danh sách GMF groups (`/api/automation/integrations/zalo/groups`), và gửi tin nhắn văn bản qua `https://openapi.zalo.me/v3.0/oa/group/message`.

---

## 3. Các phương án kiến trúc đã cân nhắc (Approaches)

| Phương án | Tóm tắt kỹ thuật | Đánh đổi | Quyết định |
| :--- | :--- | :--- | :--- |
| **Phương án 1: Mở rộng trong `ihome-automation` + Tái sử dụng MCP Adapter trên `ihomestore.vn`** | Thêm Workflow `SeoOptimizationRunWorkflow`, migration D1 mới, mở rộng Google OAuth + React Dashboard `/seo`. Gọi WordPress qua `WordPressSeoAdapter` dùng MCP JSON-RPC sẵn có (`ihome/*` + `rank-math/*`). | Gắn với MCP Adapter của `ihomestore.vn` (giảm thiểu bằng interface `WordPressSeoAdapter` để cắm fallback REST sau này nếu cần). | **ĐƯỢC CHỌN** — Tận dụng tối đa hạ tầng sẵn có, không phải sửa PHP production trên WP, có sẵn `purge-cache` & `analyze-post-content`, hỗ trợ cả `post` và `product`. |
| **Phương án 2: Mở rộng trong `ihome-automation` + Thuần WP REST (`register_post_meta`) + R2** | Cài thêm PHP snippet mở `rank_math_*` qua REST cho `post` & `product`, lưu HTML snapshot sang Cloudflare R2. | Dễ nhân bản cho site WP khác và tách payload lớn khỏi D1, nhưng mất `purge-cache` & Rank Math verification sẵn có, tốn thêm hạ tầng R2 và deploy PHP mới. | Loại |
| **Phương án 3: Tách Worker + D1 + Dashboard độc lập** | Xây một ứng dụng Cloudflare riêng hoàn toàn cho GSC SEO Optimizer. | Nhân đôi auth/credentials/bảo trì và tách rời dữ liệu bài mới (`SeoArticleWorkflow`) khỏi bài tối ưu cũ. | Loại |

---

## 4. Thiết kế chi tiết

### 4.1 Kiến trúc tổng quan & Cơ chế thực thi tuần tự tuyệt đối

> **Quyết định kỹ thuật (đề xuất đã chốt để tránh bug `503`):** Thay vì dùng Cloudflare Queue consumer gọi `Workflow.create()` rồi `ack()` ngay (vì `Workflow.create()` trả về trong ~50ms sẽ làm 15–20 Workflow chạy song song cùng lúc vào `ihomestore.vn`), hệ thống sử dụng **1 Workflow cấp đợt chạy (`SeoOptimizationRunWorkflow`)** — cùng mô hình với `SeoArticleWorkflow` đang có trong `cloudflare/src/execution.ts`. Mỗi URL vẫn có các `step.do` riêng để retry độc lập (không gọi lại AI nếu WP lỗi), kèm `step.sleep` giãn nhịp 3 giây giữa các URL và khóa chống chạy chồng chéo trên D1. **Không cần tạo thêm Cloudflare Queue mới** cho SEO.

```text
[Cron Trigger (* * * * *)] hoặc [Nút "Đồng bộ & Chạy" / Retry 1 URL trên /seo]
                                       │
                                       ▼
        [dispatchExecution()] ──► Khởi tạo [SeoOptimizationRunWorkflow]
        (Trả 202 ngay, không chặn HTTP/Cron; từ chối 409 nếu đang có run RUNNING)
                                       │
        ┌──────────────────────────────┴──────────────────────────────┐
        ▼                                                             ▼
[Step 0: Acquire D1 Lock]                                [Chế độ Retry 1 URL]
Kiểm tra không có run khác RUNNING                       Bỏ qua Step 1-3, chỉ chạy
        │                                                lại đúng 1 taskId FAILED
        ▼                                                             │
[Step 1: GSC Sync & Rule Engine]                                      │
- Gọi GSC API (28d vs prev 28d, lùi 3 ngày, dataState=final)          │
- Lưu gsc_daily_site_metrics + gsc_url_snapshots                      │
- Lọc LOW_CTR / QUICK_WIN / DECAY + bỏ Cooldown 28 ngày               │
- Tạo seo_url_tasks (tối đa maxUrlsPerRun, trần cứng 20)              │
        │                                                             │
        ▼                                                             │
[Step 2: Resolve Draft Tracked Articles]                              │
Cập nhật permalink thật cho tối đa 10 bài nháp từ SeoArticleWorkflow  │
        │                                                             │
        ▼                                                             │
[Step 3: Evaluate 28-Day Impacts]                                     │
Chấm điểm IMPROVED / NO_CHANGE / DECLINED cho các sửa đổi đủ 28 ngày  │
        │                                                             │
        └──────────────────────────────┬──────────────────────────────┘
                                       ▼
          [Vòng lặp TUẦN TỰ từng taskId (nếu mode = SYNC_AND_OPTIMIZE)]
          ├── step.do('fetch-wp-<id>')      → Đọc WP qua MCP Adapter + Top 10 GSC Queries + Snapshot
          ├── step.do('ai-analyze-<id>')    → Gọi LLM trả JSON Schema + đếm token
          ├── step.do('apply-or-queue-<id>')→ Guardrails → Dry-Run / Approve / Auto-Apply + Purge Cache
          └── step.sleep('pace-<id>', '3s') → Giãn nhịp bảo vệ LiteSpeed hosting
          (Lỗi 1 URL sau hết retry: đánh dấu FAILED và chạy tiếp URL kế tiếp)
                                       │
                                       ▼
                     [Final Step: Finalize & Notify Zalo OA]
                     Đóng run + gửi 1 bản tóm tắt qua Zalo OA (nếu cấu hình group)
                                       │
                                       ▼
                        [Cloudflare D1 (ihome-automation)]
                                       ▲
                                       │ (/api/automation/seo/*)
                 [React Dashboard /seo trên Cloudflare Static Assets]
```

---

### 4.2 Tầng tích hợp WordPress (`WordPressSeoAdapter`)

Định nghĩa interface TypeScript (`cloudflare/src/seo/wp-adapter.ts`) để tách biệt Workflow khỏi giao thức WordPress:
- `resolveAndFetchByUrl(url: string)` → `{ wpPostId, postType, slug, link, status, title, content, excerpt, rankMath: { focusKeyword, seoTitle, description }, hasFlatsomeShortcodes, hasExistingFaq } | null`
- `resolvePostStatusById(wpPostId: number)` → `{ status, link, title } | null` (dùng cập nhật bài nháp từ `SeoArticleWorkflow`)
- `updateSeoMeta(postId: number, payload: { focusKeyword?, seoTitle?, description? })`
- `updatePostContent(postId: number, payload: { content })`
- `analyzePostSeo(postId: number)` → tóm tắt kết quả `rank-math/analyze-post-content`
- `purgePostCache(postId: number)`

**Cài đặt mặc định (`McpWordPressSeoAdapter`):**
- Gọi JSON-RPC 2.0 tới `${origin}/wp-json/mcp/mcp-adapter-default-server` bằng Basic Auth từ `WORDPRESS` integration đang có.
- **Ánh xạ URL GSC → `wpPostId` & `postType`:**
  1. Chuẩn hóa URL từ GSC (bỏ query string, hash, trailing slash). Nếu là trang chủ `/` hoặc đường dẫn danh mục/tag/search/cart/checkout/my-account → đánh dấu `SKIPPED` (`UNSUPPORTED_URL_TYPE`), không gọi WordPress/AI.
  2. Tách `slug` ở đoạn cuối pathname, tra cứu tuần tự `post` trước rồi `product` qua WP REST nhẹ (`/wp-json/wp/v2/posts?slug={slug}&status=publish&_fields=id,link,type`, sau đó `/wp-json/wp/v2/product?slug={slug}&status=publish&_fields=id,link,type` — fallback sang `ihome/search-posts` nếu `product` không mở public REST) và xác minh đường dẫn chuẩn hóa khớp chính xác với `link`.
  3. Sau khi xác nhận `postType` thuộc `['post', 'product']`, gọi `ihome/get-post-content` lấy nội dung và toàn bộ Rank Math meta hiện tại.
  4. Phát hiện Flatsome UX Builder (`/\[(section|ux_|row|col)\b/i.test(content)`) và phát hiện khối FAQ sẵn có (`/<h2[^>]*>[^<]*câu hỏi thường gặp[^<]*<\/h2>/i.test(content)`).
- **Chống 503 shared hosting:** Mọi request tới WordPress trong Workflow chạy **tuần tự**, timeout 25s, retry trong `step.do` với exponential backoff (`15s → 45s → 90s`) khi gặp HTTP `503`/`429` hoặc lỗi content-type `text/plain` từ WAF.

---

### 4.3 Quản lý Job SEO chính, Công tắc Dry-Run & Rule Engine

**Mô hình Job chính (theo quyết định 2A):**
- Màn hình `/seo` gắn trực tiếp với **1 job SEO chính** (`job_type = 'SEO_GSC_OPTIMIZATION'`). Nếu chưa tồn tại, API `GET /api/automation/seo/config` tự khởi tạo 1 job mặc định an toàn:
  - Lịch chạy: hàng tuần 02:00 Thứ Hai (`Asia/Ho_Chi_Minh`), `status = 'ACTIVE'`.
  - `dryRun: true`, `autoApplyMeta: false`, `maxUrlsPerRun: 15`, `cooldownDays: 28`, `minConfidenceScore: 80`.
- Công tắc **`[Dry-Run: BẬT/TẮT]`** trên `/seo` gọi `PATCH /api/automation/seo/config` và **lưu trực tiếp vào `job_config.dryRun`** của job chính — đảm bảo cả bấm tay `[Đồng bộ & Chạy]` lẫn lịch Cron hàng tuần luôn tuân theo **một công tắc an toàn duy nhất**.
- Nút `[Đồng bộ & Chạy]` trên `/seo` gọi `POST /api/automation/seo/runs` (hỗ trợ chọn nhanh `SYNC_AND_OPTIMIZE` hoặc chỉ `SYNC_ONLY` để cập nhật biểu đồ GSC mà không gọi AI). Nếu đã có run đang `RUNNING`, API trả `409 Conflict`.

**Cấu hình `job_config`:**
```json
{
  "siteUrl": "sc-domain:ihomestore.vn",
  "mode": "SYNC_AND_OPTIMIZE",
  "dryRun": true,
  "autoApplyMeta": false,
  "maxUrlsPerRun": 15,
  "cooldownDays": 28,
  "minConfidenceScore": 80,
  "notifyZaloGroupIds": ["<group_id>"],
  "rules": {
    "lowCtr": { "maxPosition": 5, "minImpressions": 200, "maxCtr": 0.02 },
    "quickWin": { "minPosition": 5.01, "maxPosition": 20, "minImpressions": 150 },
    "decay": { "minPrevClicks": 20, "maxClickDropRatio": -0.30 }
  }
}
```

**Luồng GSC Ingestion & Rule Engine (`cloudflare/src/seo/gsc.ts`):**
1. Tính 2 cửa sổ thời gian dùng `dataState: "final"`, kết thúc tại `today - 3 days`:
   - `current`: 28 ngày gần nhất.
   - `previous`: 28 ngày liền trước đó.
2. Kéo dữ liệu từ `POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query`:
   - **Site-level theo ngày (`dimensions: ["date"]`):** upsert vào `gsc_daily_site_metrics` để vẽ biểu đồ đường.
   - **Page-level (`dimensions: ["page"]`, `rowLimit: 1000`):** cho cả 2 kỳ, so sánh toán học và lưu vào `gsc_url_snapshots`.
3. Phân loại ứng viên theo thứ tự ưu tiên:
   - `LOW_CTR`: `position <= 5` AND `impressions >= 200` AND `ctr < 0.02` → `META_ONLY`.
   - `DECAY`: `prev_clicks >= 20` AND `(clicks - prev_clicks) / prev_clicks <= -0.30` → `META_AND_FAQ` (`post`) hoặc `META_ONLY` (`product`).
   - `QUICK_WIN`: `5 < position <= 20` AND `impressions >= 150` → `META_AND_FAQ` (`post`) hoặc `META_ONLY` (`product`).
4. **Kiểm tra Cooldown 28 ngày:** Loại các URL có bản ghi trong `seo_optimization_history` với `applied_at >= now - cooldownDays` và `is_rolled_back = 0`, hoặc đang có task `PENDING_APPROVAL` / `RUNNING` chưa xử lý.
5. Xếp hạng ứng viên theo điểm cơ hội (`impressions * (1 - ctr)` cho `LOW_CTR`, lượng clicks mất cho `DECAY`) và lấy tối đa `min(maxUrlsPerRun, 20)`.

---

### 4.4 Quy tắc AI, Guardrails & Chính sách ghi WordPress (theo quyết định 1A)

**Đầu ra AI có cấu trúc (JSON Schema ở bước `ai-analyze`):**
```json
{
  "reason": "Giải thích ngắn gọn lý do chưa tối ưu theo dữ liệu GSC",
  "action_scope": "META_ONLY | META_AND_FAQ",
  "new_rank_math_title": "Tiêu đề SEO mới (45-60 ký tự)",
  "new_rank_math_description": "Mô tả SEO mới (130-155 ký tự, không chứa dấu &)",
  "suggested_faq_html": "<h2>Câu hỏi thường gặp</h2><h3>...</h3><p>...</p>",
  "content_recommendations": [
    "Gợi ý bổ sung H2 so sánh thực tế...",
    "Cập nhật thông số pin/lực hút phiên bản mới..."
  ],
  "confidence_score": 88
}
```
- Prompt nhúng trực tiếp chuẩn từ skill `ihomestore-rankmath-seo` (tiếng Việt tự nhiên, không dùng `&`, giữ từ khóa chính, thương hiệu `iHome Store`).
- **Phạm vi ghi lên WordPress (theo quyết định 1A):**
  - Với **`product`:** Khóa cứng `META_ONLY` — chỉ cho phép cập nhật `rank_math_title` và `rank_math_description`; tự động bỏ qua `suggested_faq_html` và mọi chỉnh sửa thân bài.
  - Với **`post`:** Chỉ ghi tối đa **Rank Math Title/Description + khối FAQ** (bị khóa `META_ONLY` nếu phát hiện Flatsome shortcode). Mảng `content_recommendations` **không bao giờ tự ghi vào `post_content`** — chỉ hiển thị dạng **checklist tham khảo** trong khung Diff Viewer để biên tập viên tự cập nhật thủ công trong wp-admin, tránh tuyệt đối nguy cơ làm mất ảnh, `alt` text hoặc internal link đã đạt 100/100.
  - **Quy tắc ghép khối FAQ (`META_AND_FAQ`):**
    - Nếu bài **chưa có** `<h2>Câu hỏi thường gặp</h2>`: khi duyệt, chèn khối FAQ vào cuối bài bọc trong marker `<!-- ihome-seo-faq:start -->...<!-- ihome-seo-faq:end -->`.
    - Nếu bài **đã có** mục FAQ: mặc định không tự chèn trùng; trong modal Diff Viewer hiện rõ cảnh báo *“Bài đã có mục FAQ”* kèm tùy chọn cho người dùng tích chọn *“Giữ nguyên FAQ cũ (chỉ cập nhật Meta)”* hoặc *“Thay thế mục FAQ hiện có”* (thay từ `<h2>` FAQ tới `<h2>` kế tiếp hoặc cuối bài, có lưu đầy đủ `before_json` để Rollback nguyên vẹn).

**Bộ kiểm tra Guardrail bằng code (thuần xác định, chạy cả trong Workflow lẫn trước khi Approve):**
1. **SEO Title:** `35 <= length <= 60`, không chứa HTML tags/entities hoặc ký tự `&`.
2. **Meta Description:** `120 <= length <= 155`, **cấm tuyệt đối ký tự `&`** (vì WordPress encode thành `&amp;` +4 ký tự).
3. **Bảo toàn từ khóa trọng tâm:** Không tự ý sửa `post_title` hay `rank_math_focus_keyword`; nếu bài đã có primary focus keyword (trước dấu phẩy đầu tiên), `new_rank_math_title` phải chứa nguyên văn (không phân biệt hoa thường) từ khóa đó.
4. **An toàn thương hiệu:** Không chứa hotline khác ngoài `0905.663.883`, không bịa khuyến mãi phần trăm cụ thể.
5. **An toàn FAQ HTML (nếu có):** Chỉ cho phép thẻ `<h2>`, `<h3>`, `<p>`, `<ul>`, `<li>`, `<strong>`; cấm `<script>`, `<style>`, `<iframe>`, `<h1>`, hoặc shortcode `[...]`.
6. **Điểm tự tin:** `confidence_score >= minConfidenceScore` (mặc định `80`).

**Định tuyến trạng thái sau Guardrail:**
- `dryRun === true` → `DRY_RUN_READY` (không gọi ghi WordPress).
- Vi phạm bất kỳ guardrail nào hoặc `confidence_score < minConfidenceScore` → `NEEDS_REVIEW` (liệt kê lỗi guardrail cụ thể để người dùng chỉnh nhanh rồi duyệt nếu muốn).
- Đạt guardrail + có đề xuất FAQ (`META_AND_FAQ`) → `PENDING_APPROVAL` (chờ người dùng bấm **Approve & Apply**).
- Đạt guardrail + `META_ONLY` + `autoApplyMeta === true` → **Auto-Apply** ngay lên WordPress (`updateSeoMeta` → `purgePostCache` → `analyzePostSeo` non-blocking → lưu `seo_optimization_history` với `applied_by = 'AUTO'`).
- Đạt guardrail + `META_ONLY` + `autoApplyMeta === false` → `PENDING_APPROVAL`.

---

### 4.5 Thao tác kiểm soát: Approve, 1-Click Rollback, Retry, Impact 28 ngày & Bài mới AI

- **Approve & Apply (`POST /api/automation/seo/tasks/:id/approve`):** Duyệt task `DRY_RUN_READY` / `PENDING_APPROVAL` / `NEEDS_REVIEW`; nhận payload tùy chọn `{ seoTitle?, seoDescription?, applyFaq?: boolean, replaceExistingFaq?: boolean, faqHtml? }`, chạy lại toàn bộ Guardrail, ghi lên WordPress, xóa LiteSpeed Cache, lưu `seo_optimization_history` (`applied_by = user.id`).
- **1-Click Rollback (`POST /api/automation/seo/history/:id/rollback`):** Đọc `before_json`, khôi phục nguyên bản `rank_math_title`, `rank_math_description` (và `post_content` nếu lần áp dụng đó có thêm/sửa FAQ), xóa LiteSpeed Cache, cập nhật `is_rolled_back = 1`, `rolled_back_at`, `rolled_back_by`.
- **Retry từng URL (`POST /api/automation/seo/tasks/:id/retry`):** Reset task `FAILED` về `QUEUED` và tạo instance `SeoOptimizationRunWorkflow` mới với `{ runId, retryTaskId: taskId }` và ID duy nhất `seo-retry-${taskId}-${Date.now()}` (từ chối `409` nếu đang có run khác chạy để bảo vệ shared hosting).
- **Đo lường hiệu quả sau 28 ngày (Impact Tracking — Step 3):**
  - Tìm các bản ghi `seo_optimization_history` thỏa `is_rolled_back = 0`, `impact_evaluated_at IS NULL`, `applied_at <= now - 28 days`.
  - Lấy số liệu GSC 28 ngày sau `applied_at` của từng URL, tính delta so với baseline lưu lúc sửa và gắn nhãn:
    - `IMPROVED`: clicks tăng `>= 10%` HOẶC CTR tăng `>= 0.5` điểm % (`+0.005`) HOẶC vị trí cải thiện `>= 1.0` bậc.
    - `DECLINED`: clicks giảm `>= 15%` (hiện cảnh báo nổi bật kèm nút **Rollback** ngay trên Dashboard).
    - `NO_CHANGE`: các trường hợp còn lại.
- **Liên thông bài mới (`SeoArticleWorkflow` — giải quyết bài nháp `DRAFT`):**
  - Khi `SeoArticleWorkflow` tạo/cập nhật bài trên WordPress (`cloudflare/src/execution.ts`), upsert vào `seo_tracked_articles` với `wp_post_id`, `url`, `title`, `focus_keyword`, `wp_status` (`'draft'` hoặc `'publish'`).
  - Ở **Step 2** của mỗi đợt đồng bộ GSC, hệ thống tự kiểm tra tuần tự tối đa 10 bài có `wp_status != 'publish'` bằng `resolvePostStatusById(wp_post_id)`. Ngay khi biên tập viên xuất bản bài nháp trên wp-admin, hệ thống tự cập nhật `url` thành permalink thật và `wp_status = 'publish'` để khớp với dữ liệu GSC trên tab **Bài mới AI**.
- **Thông báo Zalo OA (Final Step):** Sau khi hoàn tất đợt chạy (`mode = 'SYNC_AND_OPTIMIZE'`), gửi **1 tin nhắn tóm tắt** tới các `notifyZaloGroupIds` đã chọn (qua tích hợp Zalo OA hiện có): tên đợt chạy, chế độ Dry-Run/Live, số URL phân tích / tự áp dụng / chờ duyệt / lỗi, tổng token AI, và đường dẫn tới `/seo`.

---

### 4.6 Thiết kế cơ sở dữ liệu D1 (`cloudflare/migrations/0002_seo_optimization.sql`)

```sql
-- 1. Chuỗi thời gian GSC toàn site (vẽ biểu đồ xu hướng)
CREATE TABLE IF NOT EXISTS gsc_daily_site_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_url TEXT NOT NULL,
  metric_date TEXT NOT NULL,           -- YYYY-MM-DD
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (site_url, metric_date)
);

-- 2. Tổng hợp hiệu suất từng URL theo đợt đồng bộ (28d vs prev 28d)
CREATE TABLE IF NOT EXISTS gsc_url_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER,
  site_url TEXT NOT NULL,
  url TEXT NOT NULL,
  period_end_date TEXT NOT NULL,       -- YYYY-MM-DD (today - 3d)
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  prev_clicks INTEGER NOT NULL DEFAULT 0,
  prev_impressions INTEGER NOT NULL DEFAULT 0,
  prev_ctr REAL NOT NULL DEFAULT 0,
  prev_position REAL NOT NULL DEFAULT 0,
  issue_type TEXT,                     -- LOW_CTR | QUICK_WIN | DECAY | NULL
  opportunity_score REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (site_url, url, period_end_date)
);
CREATE INDEX IF NOT EXISTS gsc_url_snapshots_issue_idx
  ON gsc_url_snapshots(site_url, period_end_date, issue_type);

-- 3. Tổng quan đợt chạy tối ưu (liên kết 1-1 với automation_executions)
CREATE TABLE IF NOT EXISTS seo_optimization_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER NOT NULL UNIQUE,
  workflow_instance_id TEXT,
  site_url TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'SYNC_AND_OPTIMIZE', -- SYNC_ONLY | SYNC_AND_OPTIMIZE
  dry_run INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'RUNNING',         -- RUNNING | COMPLETED | PARTIAL_FAILED | FAILED
  total_urls INTEGER NOT NULL DEFAULT 0,
  processed_urls INTEGER NOT NULL DEFAULT 0,
  applied_urls INTEGER NOT NULL DEFAULT 0,
  pending_approval_urls INTEGER NOT NULL DEFAULT 0,
  skipped_urls INTEGER NOT NULL DEFAULT 0,
  failed_urls INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  notified_at TEXT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE CASCADE
);

-- 4. Trạng thái từng URL trong đợt chạy
CREATE TABLE IF NOT EXISTS seo_url_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  wp_post_id INTEGER,
  post_type TEXT,                      -- post | product
  issue_type TEXT NOT NULL,            -- LOW_CTR | QUICK_WIN | DECAY
  action_scope TEXT,                   -- META_ONLY | META_AND_FAQ
  has_existing_faq INTEGER NOT NULL DEFAULT 0,
  current_step TEXT NOT NULL DEFAULT 'QUEUED',
  status TEXT NOT NULL DEFAULT 'QUEUED',
  -- QUEUED | RUNNING | DRY_RUN_READY | PENDING_APPROVAL | NEEDS_REVIEW | APPLIED | SKIPPED | FAILED
  confidence_score INTEGER,
  guardrail_issues TEXT NOT NULL DEFAULT '[]',
  top_queries_json TEXT NOT NULL DEFAULT '[]',
  before_json TEXT,
  proposal_json TEXT,
  token_usage_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (run_id) REFERENCES seo_optimization_runs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS seo_url_tasks_run_status_idx
  ON seo_url_tasks(run_id, status);
CREATE INDEX IF NOT EXISTS seo_url_tasks_url_idx
  ON seo_url_tasks(url, created_at);

-- 5. Lịch sử thay đổi đã áp dụng lên WordPress, Backup Rollback & Impact 28 ngày
CREATE TABLE IF NOT EXISTS seo_optimization_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  wp_post_id INTEGER NOT NULL,
  post_type TEXT NOT NULL,
  url TEXT NOT NULL,
  action_scope TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  ai_reasoning TEXT,
  applied_by TEXT NOT NULL,            -- 'AUTO' hoặc user_id
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  is_rolled_back INTEGER NOT NULL DEFAULT 0,
  rolled_back_at TEXT,
  rolled_back_by INTEGER,
  baseline_clicks INTEGER NOT NULL DEFAULT 0,
  baseline_impressions INTEGER NOT NULL DEFAULT 0,
  baseline_ctr REAL NOT NULL DEFAULT 0,
  baseline_position REAL NOT NULL DEFAULT 0,
  post_28d_clicks INTEGER,
  post_28d_impressions INTEGER,
  post_28d_ctr REAL,
  post_28d_position REAL,
  impact_status TEXT,                  -- IMPROVED | NO_CHANGE | DECLINED | NULL
  impact_evaluated_at TEXT,
  FOREIGN KEY (task_id) REFERENCES seo_url_tasks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS seo_optimization_history_cooldown_idx
  ON seo_optimization_history(url, is_rolled_back, applied_at);
CREATE INDEX IF NOT EXISTS seo_optimization_history_impact_idx
  ON seo_optimization_history(is_rolled_back, impact_evaluated_at, applied_at);

-- 6. Log chi tiết từng bước của từng URL task
CREATE TABLE IF NOT EXISTS seo_task_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  level TEXT NOT NULL DEFAULT 'INFO',  -- INFO | WARN | ERROR
  step_name TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (task_id) REFERENCES seo_url_tasks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS seo_task_logs_task_idx
  ON seo_task_logs(task_id, created_at);

-- 7. Liên kết bài mới tạo từ SeoArticleWorkflow (tự cập nhật URL thật khi publish)
CREATE TABLE IF NOT EXISTS seo_tracked_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id INTEGER,
  wp_post_id INTEGER NOT NULL UNIQUE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  focus_keyword TEXT,
  wp_status TEXT NOT NULL DEFAULT 'draft', -- draft | publish | trash
  last_synced_at TEXT,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES automation_executions(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS seo_tracked_articles_status_idx
  ON seo_tracked_articles(wp_status, last_synced_at);
```

*Mở rộng Giai đoạn 4 (GA4/WooCommerce):* Chỉ cần bổ sung bảng `analytics_url_conversions(metric_date, url, sessions, conversions, revenue, source)` và join theo `url` trên API Dashboard mà không phải chỉnh sửa các bảng trên.

---

### 4.7 API Endpoints & Giao diện Dashboard (Static Assets)

**API bổ sung trên Hono (`cloudflare/src/api.ts` + `cloudflare/src/seo/routes.ts`):**
- `GET /api/automation/integrations/google/gsc-sites` — liệt kê GSC properties từ tài khoản Google đã kết nối.
- `POST /api/automation/integrations/google/gsc-property` — lưu `siteUrl` mặc định vào `GOOGLE` integration config.
- `GET /api/automation/seo/config` & `PATCH /api/automation/seo/config` — đọc (tự khởi tạo nếu chưa có) và cập nhật cấu hình job `SEO_GSC_OPTIMIZATION` chính (gồm công tắc `dryRun`, `autoApplyMeta`, ngưỡng Rule Engine, lịch chạy, `notifyZaloGroupIds`).
- `POST /api/automation/seo/runs` — kích hoạt chạy ngay (`{ mode: 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE' }`), trả `409` nếu đang có run `RUNNING`, trả `202` kèm `{ runId, executionId }`.
- `GET /api/automation/seo/overview?days=28` — KPI tổng (Clicks, Impressions, CTR, Position + % thay đổi vs kỳ trước), chuỗi ngày vẽ biểu đồ, số URL chờ duyệt, tỷ lệ `IMPROVED` sau 28 ngày.
- `GET /api/automation/seo/runs` & `GET /api/automation/seo/runs/:id` — danh sách đợt chạy và chi tiết các `seo_url_tasks` bên trong (Dashboard polling mỗi 5 giây khi có run `RUNNING`).
- `GET /api/automation/seo/tasks/:id/logs` — log chi tiết từng bước của 1 URL task.
- `POST /api/automation/seo/tasks/:id/approve` — duyệt & áp dụng đề xuất (cho phép chỉnh `seoTitle`, `seoDescription`, chọn áp dụng/thay FAQ).
- `POST /api/automation/seo/tasks/:id/reject` — từ chối đề xuất (`SKIPPED`).
- `POST /api/automation/seo/tasks/:id/retry` — chạy lại 1 URL `FAILED`.
- `GET /api/automation/seo/history` — lịch sử thay đổi đã áp dụng + kết quả Impact 28 ngày.
- `POST /api/automation/seo/history/:id/rollback` — 1-Click Rollback lên WordPress.
- `GET /api/automation/seo/tracked-articles` — hiệu quả GSC của các bài tạo từ `SeoArticleWorkflow`.

**Phác thảo màn hình `/seo` trong `frontend/`:**
```text
┌─────────────────────────────────────────────────────────────────────────┐
│ SEO Performance & Auto-Optimization   [Dry-Run: BẬT]  [Đồng bộ & Chạy]  │
├───────────────┬───────────────┬───────────────┬─────────────────────────┤
│ Clicks (28d)  │ Impressions   │ CTR TB        │ Vị trí TB  │ Tối ưu tốt │
│ 12,450 (+18%) │ 410K (+12%)   │ 3.04% (+0.2%) │ 8.4 (-0.9) │ 14/18 URL  │
├───────────────┴───────────────┴───────────────┴─────────────────────────┤
│ [Biểu đồ đường: Clicks & Impressions 28 ngày gần nhất vs. 28 ngày trước]│
├─────────────────────────────────────────────────────────────────────────┤
│ Tabs: [Đợt chạy & Chờ duyệt (6)] [Lịch sử & Impact 28d] [Bài mới AI]   │
├─────────────────────────────────────────────────────────────────────────┤
│ Tiến độ Run #12: ██████████░░ 12/15 URL · 35K tokens · Zalo: Đã gửi    │
│                                                                         │
│ URL                     │ Loại    │ Vấn đề   │ Bước        │ Thao tác  │
│ /ecovacs-deebot-t30...  │ product │ LOW_CTR  │ ✅ Applied  │ [Diff][↩] │
│ /top-robot-hut-bui...   │ post    │ QUICKWIN │ ⏸ Chờ duyệt │ [Xem/Duyệt│
│ /sua-robot-hut-bui...   │ post    │ DECAY    │ 🔄 AI...    │ [Log]     │
└─────────────────────────────────────────────────────────────────────────┘
```
*(Nhấn `[Xem/Duyệt]` hoặc `[Diff]` mở Drawer/Modal 2 cột **Trước vs. Sau** cho SEO Title, Meta Description, tùy chọn FAQ, kèm checklist `content_recommendations`, Top 10 từ khóa GSC, lý do AI và kết quả kiểm tra Guardrail.)*

---

## 5. Lộ trình triển khai theo giai đoạn

| Giai đoạn | Mục tiêu | Sản phẩm bàn giao |
| :--- | :--- | :--- |
| **Giai đoạn 1: Nền tảng GSC, Dry-Run & Dashboard hiệu quả** | Xác thực luồng dữ liệu thật và chất lượng đề xuất AI trên `ihomestore.vn` mà chưa đụng vào dữ liệu live | Migration `0002_seo_optimization.sql`, mở rộng Google OAuth (`webmasters.readonly`) + chọn GSC property, `SeoOptimizationRunWorkflow` (chạy tuần tự Dry-Run + D1 lock), `McpWordPressSeoAdapter` (đọc bài/sản phẩm), API `/api/automation/seo/*`, Dashboard `/seo` (KPI, biểu đồ 28 ngày, công tắc Dry-Run gắn job chính, Live Step Tracker, Diff Viewer, Logs). |
| **Giai đoạn 2: Auto-Apply Metadata, 1-Click Rollback & Zalo OA** | Tự động hóa an toàn cho SEO Title/Meta | Mở ghi WordPress (`updateSeoMeta` + `purgePostCache` + `analyzePostSeo`), bật Auto-Apply cho nhóm `META_ONLY` đạt guardrail (`post` & `product`), hoàn thiện **1-Click Rollback**, **Retry từng URL**, và gửi tóm tắt đợt chạy qua **Zalo OA**. |
| **Giai đoạn 3: Approve FAQ/Checklist, Impact 28 ngày & Bài mới AI** | Khép kín vòng phản hồi và đo ROI thực tế | Nút **Approve & Apply** (hỗ trợ sửa nhanh Meta + chèn/thay FAQ an toàn kèm checklist `content_recommendations`), tính toán **Impact Tracking sau 28 ngày** (`IMPROVED`/`NO_CHANGE`/`DECLINED`), liên thông bài viết từ `SeoArticleWorkflow` (tự resolve bài nháp `draft` → `publish`) lên tab **Bài mới AI**. |

---

## 6. Những phần để lại cho người triển khai (Left to the Builder)

Các điểm kỹ thuật sau có thể quyết định linh hoạt khi lập kế hoạch và viết code (đều đã có mặc định hợp lý):
- **Thư viện biểu đồ Frontend:** Chọn giải pháp nhẹ tương thích React + Vite hiện có (SVG chart nội bộ hoặc `recharts`), giữ đúng tông màu `#72a440` của `ihome-automation`.
- **Mở rộng `JSON_COLUMNS` trong `cloudflare/src/db.ts`:** Thêm các cột JSON mới (`guardrail_issues`, `top_queries_json`, `before_json`, `proposal_json`, `after_json`, `token_usage_json`) để `serializeRow` tự parse đồng nhất.
- **Định dạng chi tiết tin nhắn Zalo OA:** Giữ gọn dưới giới hạn độ dài tin nhắn văn bản của Zalo OA, ưu tiên hiển thị số liệu tổng quan và link tới `/seo`.
- **Tóm tắt HTML gửi cho LLM:** Cắt gọn hợp lý bài viết quá dài (ví dụ >12.000 ký tự) khi gửi ở bước `ai-analyze` nhưng luôn giữ đủ đoạn mở bài, toàn bộ `<h2>`/`<h3>` và kết bài để tối ưu token.
