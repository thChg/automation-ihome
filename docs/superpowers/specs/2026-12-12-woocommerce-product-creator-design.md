# Thiết kế: Thêm Sản phẩm WooCommerce Tự động (AI Paraphrase + Quét Giá Google Shopping)

- **Ngày:** 2026-12-12
- **Trạng thái:** Đã chốt qua `/grill-me` và xác nhận triển khai Subagent-driven
- **Phạm vi:** Full-stack (D1 migration `0005`, Cloudflare Workflow `WC_PRODUCT_WORKFLOW`, WooCommerce REST API v3 + WP Media upload, Serper.dev Google Shopping API, trang `/products`, tích hợp `/skills` & `/configuration`)

## 1. Mục tiêu
Xây dựng quy trình tạo sản phẩm đơn giản (`simple`) lên WooCommerce trực tiếp từ giao diện `/products`:
1. Lấy dữ liệu sản phẩm (bài viết gốc, bảng thông số, ảnh ứng viên) bằng cách **quét URL trang hãng** hoặc **dán/upload thủ công dự phòng**.
2. **Quét giá đối thủ trên Google Shopping Việt Nam** (Serper.dev API), tự loại domain của chính website đích và lọc bỏ phụ kiện/hàng cũ/giá rác, hiển thị bảng đối thủ cho người dùng rà soát/bỏ tick, tự điền **giá thấp nhất hợp lệ** vào **Giá ưu đãi (`sale_price`)** và **giá niêm yết/cao nhất** vào **Giá gốc (`regular_price`)** (luôn sửa tay được).
3. Dùng loại tác vụ Skill riêng **`WOOCOMMERCE_PRODUCT_WRITING` ("Viết sản phẩm WooCommerce")** trong `/skills` chạy qua **Cloudflare Workflow** (`WC_PRODUCT_WORKFLOW`) để:
   - Paraphrase nội dung gốc thành **Mô tả chi tiết (`description`)** chuẩn SEO kèm bảng `<table>` thông số kỹ thuật.
   - Tóm lược **Mô tả ngắn (`short_description`)** súc tích từ mô tả chi tiết.
   - Sinh metadata **Rank Math SEO** (`focusKeyword`, `seoTitle`, `metaDescription`, `slug`).
4. Xem trước & chỉnh sửa ngay trong app (kèm Rank Math Pre-Flight) rồi bấm **Đẩy lên WooCommerce** (mặc định **`draft`**, chọn **`publish`** có `ConfirmDialog`, trả **`409`** nếu trùng slug/SKU lần đầu):
   - Tự upload các ảnh đã chọn (từ URL hãng hoặc file upload) lên **WordPress Media Library** của website đích với tên file lowercase ASCII và thẻ `alt` tiếng Việt chuẩn SEO.
   - Tự chèn xen kẽ ảnh đã upload vào giữa các mục `<h2>` của Mô tả chi tiết (nếu bật, mặc định bật).
   - Tạo/cập nhật sản phẩm qua `/wp-json/wc/v3/products` kèm `attributes` (tab *Thông tin bổ sung*) và `images`.
   - Đồng bộ **Rank Math SEO meta** qua `McpWordPressSeoAdapter`.

## 2. Dữ liệu & Tích hợp
- **Migration `0005_woocommerce_products.sql`:**
  - `seo_sites`: thêm `encrypted_wc_credentials TEXT`, `wc_status TEXT NOT NULL DEFAULT 'DISCONNECTED'`.
  - `ai_skill_task_bindings`: rebuild giữ nguyên dữ liệu cũ, mở rộng `CHECK (task_type IN ('SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE', 'COMPETITOR_RESEARCH', 'WOOCOMMERCE_PRODUCT_WRITING'))`.
  - `wc_product_drafts`: lưu bản nháp sản phẩm, dữ liệu nguồn, kết quả giá đối thủ, ảnh đã chọn/upload, cấu hình Skill, nội dung AI sinh, trạng thái `QUEUED | GENERATING | READY | PUBLISHING | PUBLISHED | FAILED`, `wc_product_id`, `wc_url`, `wc_status`.
- **Serper.dev Integration (`SERPER`):** lưu mã hóa AES-GCM trong `automation_integrations` (`POST /api/automation/integrations/serper`) hoặc fallback env `SERPER_API_KEY`.
- **WooCommerce Integration per site:** lưu mã hóa AES-GCM `{ consumerKey, consumerSecret }` trong `seo_sites.encrypted_wc_credentials` (`POST /api/automation/seo/sites/:siteId/woocommerce`, `GET /api/automation/seo/sites/:siteId/woocommerce/categories`).

## 3. An toàn & Ràng buộc
- **Chống SSRF:** Mọi URL ngoài khi scrape hoặc tải ảnh phải là `http:`/`https:`, chặn localhost/private IPv4/IPv6/link-local, giới hạn kích thước HTML ≤ 2 MB và ảnh ≤ 8 MB.
- **Chống bấm đúp Publish:** Khóa atomic `UPDATE wc_product_drafts SET status = 'PUBLISHING' WHERE id = ? AND status = ?` (rollback về `previousStatus` trong `catch` với `WHERE status = 'PUBLISHING'`).
- **Tách biệt Blog:** Không sửa luồng bài viết Blog ở `/writer`.
- **Chuẩn Repo:** TypeScript 7 (`verbatimModuleSyntax`, `erasableSyntaxOnly`), Oxlint 0 warnings, tiếng Việt tự nhiên, `npm run map` đồng bộ `docs/REPO_MAP.md`.
