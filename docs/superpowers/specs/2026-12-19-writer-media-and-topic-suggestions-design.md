# Thiết kế: Tự động chọn ảnh WordPress Media & Đề xuất chủ đề SEO không trùng lặp

- **Ngày:** 2026-12-19
- **Trạng thái:** Chờ duyệt
- **Phạm vi:** Backend (`cloudflare/`) + Migration D1 (`0006_writer_media.sql`) + Frontend (`/writer`)

## 1. Mục tiêu & Lý do

Mở rộng luồng viết bài SEO hiện có (`SeoDraftWorkflow`, `publishArticleToWordPress`, `/writer`) với 2 năng lực:

1. **Tự động thêm ảnh từ WordPress Media vào bài viết:** khi sinh bài viết SEO, AI đọc kho ảnh WordPress Media của website đích, tự chọn 1 ảnh đại diện (`featured_media`) và tối đa 3 ảnh minh họa chèn vào đúng mục H2 trong bài viết. Người dùng xem trước và có thể bỏ/đổi ảnh trước khi đăng.
2. **Đề xuất 5–10 chủ đề bài viết mới dựa trên từ khóa (không trùng bài cũ):** người dùng nhập từ khóa gốc, hệ thống đối chiếu với các bài đã có trên WordPress và bản nháp trong D1, rồi AI gợi ý 5–10 chủ đề/bài viết mới kèm `brief` riêng để tích chọn và đẩy thẳng vào luồng tạo bài.

## 2. Phi mục tiêu (Non-goals)

- Không xây dựng kho lưu trữ ảnh riêng (R2) hoặc tính năng tải ảnh mới lên trong luồng này.
- Không gọi vision model để phân tích từng pixel ảnh; việc chọn ảnh dựa trên metadata sẵn có từ WordPress Media (`title`, `alt_text`, `caption`, tên file/slug).
- Không thay đổi luồng viết mô tả sản phẩm WooCommerce (`/products`) hay luồng tối ưu bài cũ (`/seo`).

## 3. Các hướng tiếp cận đã cân nhắc

| Hướng | Mô tả | Đánh đổi | Quyết định |
| --- | --- | --- | --- |
| **Cách 1 (Đã chọn)** | Tách bước chọn ảnh riêng trong `SeoDraftWorkflow` sau khi đã hoàn tất nội dung & auto-repair SEO; thêm API đồng bộ `POST /api/automation/writer/suggest-topics` để gợi ý 5–10 bài mới. | Tốn thêm 1 lần gọi AI ngắn cho mỗi bài, nhưng prompt gọn, không làm hỏng JSON/HTML khi bài dài, không rơi mất ảnh khi auto-repair SEO chạy lại, và dễ đổi/bỏ ảnh trên UI. | **Chọn** |
| Cách 2 | Gộp danh sách ảnh WordPress Media trực tiếp vào prompt viết bài của `SeoDraftWorkflow`. | Tiết kiệm 1 lần gọi AI nhưng prompt bị phình to, AI dễ quên thẻ ảnh hoặc làm lỗi cấu trúc JSON/HTML khi bài dài, và bước auto-repair dễ làm mất ảnh. | Loại |

## 4. Kiến trúc chi tiết

### 4.1. Thay đổi cơ sở dữ liệu (`cloudflare/migrations/0006_writer_media.sql`)

Thêm các cột mới vào bảng `seo_article_drafts`:
- `featured_media_id INTEGER NULL` — ID ảnh trên WordPress Media sẽ gửi vào trường `featured_media` khi đẩy bài.
- `featured_media_url TEXT NULL` — URL ảnh đại diện để hiển thị xem trước trong `/writer`.
- `media_json TEXT NOT NULL DEFAULT '[]'` — danh sách ảnh minh họa AI đã chèn trong bài (`{ mediaId, url, alt, caption, heading }[]`).

*(Không thêm bảng mới. Sau khi thêm migration phải chạy `npm run map`.)*

### 4.2. Helper WordPress Media & Bài viết cũ (`cloudflare/src/seo/wp-media.ts`)

1. `fetchWordPressMediaCandidates(credentials, keyword, options?)`
   - Gọi `GET {origin}/wp-json/wp/v2/media?media_type=image&per_page=...`.
   - Ưu tiên 2 lượt truy vấn nhẹ:
     - Lượt 1: `search=<keyword>` (tối đa 25 ảnh liên quan nhất).
     - Lượt 2: ảnh mới nhất không filter search (bổ sung cho đủ tối đa 40 ảnh ứng viên duy nhất).
   - Trả về danh sách gọn: `{ id, url, title, altText, caption, filename, width, height }`.
   - Chỉ nhận URL `http:`/`https:`, loại bỏ trùng lặp `id`. Nếu website chưa kết nối WP hoặc lỗi mạng → trả về mảng rỗng `[]` (không làm hỏng luồng viết bài).
2. `fetchExistingWordPressPosts(credentials, options?)`
   - Gọi `GET {origin}/wp-json/wp/v2/posts?status=publish,draft,pending&per_page=100&_fields=id,slug,title,link` (phân trang tối đa 3 trang / 300 bài gần nhất) để làm nguồn chống trùng lặp.

### 4.3. Bước chọn ảnh trong `SeoDraftWorkflow` (`cloudflare/src/writer/workflow.ts`)

Sau khi bài viết đã hoàn tất bước `auditGeneratedBlogSeo` (và auto-repair nếu có):
1. Nếu `wpCredentials` tồn tại, gọi `fetchWordPressMediaCandidates(wpCredentials, draft.keyword)`.
2. Nếu có ít nhất 1 ảnh ứng viên, gọi `requestAiChatJson` (model `gpt-6-luna`, `temperature: 0.2`) với:
   - Thông tin bài: `h1`, `focusKeyword`, danh sách `heading` H2, tóm tắt ngắn `introduction`.
   - Danh sách ảnh ứng viên (metadata đã rút gọn).
   - Yêu cầu trả JSON:
     - `featuredMediaId`: số ID hợp lệ trong danh sách ứng viên (hoặc `null` nếu không có ảnh nào hợp).
     - `inlineImages`: mảng 0–3 phần tử `{ mediaId, heading, alt, caption }` (mỗi `mediaId` không trùng nhau, ưu tiên khớp H2, viết `alt` và `caption` tự nhiên bằng ngôn ngữ bài viết, không nhồi nhét từ khóa).
3. **Validate chặt ở backend:** bỏ qua mọi `mediaId` không nằm trong danh sách ứng viên vừa fetch (chống hallucinate ID/URL).
4. **Chèn HTML:** chèn `<figure class="wp-block-image size-large"><img src="..." alt="..." loading="lazy" /><figcaption>...</figcaption></figure>` ngay sau heading H2 tương ứng (hoặc đầu section H2 đầu tiên/giữa bài nếu heading AI trả về chỉ khớp gần đúng).
5. Cộng dồn `tokenUsage` của bước chọn ảnh vào `token_usage_json`, lưu `featured_media_id`, `featured_media_url`, `media_json` và `rendered_html` đã có ảnh.
6. Nếu bước fetch media hoặc AI chọn ảnh lỗi → log cảnh báo và vẫn chuyển bản nháp sang `READY` (không có ảnh) để không chặn người dùng.

### 4.4. Publish lên WordPress (`cloudflare/src/seo/wp-publisher.ts` & `cloudflare/src/writer/service.ts`)

- `PublishArticleToWordPressParams` thêm trường tùy chọn `featuredMediaId?: number | null`.
- Trong `publishArticleToWordPress`, nếu `featuredMediaId > 0`, gán `postBody.featured_media = featuredMediaId`.
- `publishDraft` truyền `featuredMediaId: lockedDraft.featuredMediaId` vào `publishArticleToWordPress`.
- `updateDraft` cho phép cập nhật `featuredMediaId` / `featuredMediaUrl` (để người dùng có thể đổi hoặc gỡ ảnh đại diện trước khi đăng).

### 4.5. API mới cho Writer (`cloudflare/src/writer/routes.ts` & `service.ts`)

- `GET /api/automation/writer/media?siteId=...&q=...`
  - Proxy an toàn danh sách ảnh từ WordPress Media (cho Media Picker khi người dùng muốn đổi ảnh đại diện trong `WriterPreviewPane`).
- `POST /api/automation/writer/suggest-topics`
  - Body: `{ siteId, keyword, count?, language? }` (`count` mặc định 8, giới hạn 5–10).
  - Thu thập danh sách bài cũ cần tránh trùng từ:
    1. WordPress posts qua `fetchExistingWordPressPosts` (nếu site đã kết nối WP).
    2. `seo_article_drafts` của cùng `siteId` (lấy `keyword`, `slug`, `article_json.h1`, `article_json.seoTitle`, tối đa 200 bản ghi gần nhất).
    3. `seo_tracked_articles` của cùng `siteId` (tối đa 200 bài gần nhất).
  - Tái dùng `fetchBlogSerperGrounding(env, keyword)` nếu có cấu hình Serper để bổ sung ý định tìm kiếm & câu hỏi PAA.
  - Gọi `requestAiChatJson` yêu cầu trả về mảng `count` chủ đề mới:
    `{ keyword, title, brief, intent, reasonNotDuplicate }[]`.
  - **Lọc trùng ở backend:** chuẩn hóa tiếng Việt không dấu (slug-normalize) tiêu đề và từ khóa; loại bỏ đề xuất trùng hệt hoặc gần trùng với danh sách bài cũ và trùng lẫn nhau trong batch.
  - Trả về: `{ topics, checkedExistingCount, warnings }`.
- Mở rộng `POST /api/automation/writer/drafts`:
  - Cho phép nhận tùy chọn `items: Array<{ keyword: string; brief?: string }>` song song với `keywords: string[]` hiện có, để khi người dùng tích chọn nhiều chủ đề gợi ý, mỗi bản nháp được tạo mang đúng `brief` riêng của chủ đề đó.

### 4.6. Giao diện `/writer` (`frontend/src/features/writer/`)

1. **`WriterCreateCard.tsx`**
   - Thêm nút **"Gợi ý chủ đề mới"** cạnh ô từ khóa (hoạt động khi đã chọn website và nhập từ khóa gốc).
   - Mở `WriterTopicSuggestionsDialog.tsx`: hiển thị trạng thái quét bài cũ, số bài cũ đã đối chiếu, danh sách 5–10 đề xuất (tiêu đề, từ khóa mục tiêu, intent badge, brief ngắn, lý do không trùng). Cho phép tích chọn nhiều đề xuất (tối đa 10) và bấm **"Tạo X bản nháp đã chọn"** (gửi `items` với `keyword` + `brief` riêng từng bài).
2. **`WriterPreviewPane.tsx`**
   - Hiển thị khung **Ảnh đại diện (Featured Image)** ở đầu phần xem trước (preview thumbnail + nút **Đổi ảnh** mở modal chọn từ `/api/automation/writer/media` và nút **Gỡ ảnh**).
   - Các ảnh minh họa inline hiển thị trực tiếp trong phần xem trước HTML của bài viết (đã có `<figure><img>`).

## 5. Ràng buộc & Điểm để builder xử lý

- Toàn bộ copy UI, toast và thông báo lỗi bằng tiếng Việt (`lang="vi"`).
- Tuân thủ `npm run map` sau khi thêm route và migration, và chạy đủ `npm test && npm run lint && npm run typecheck && npm run build`.
- Chi tiết ngưỡng lọc trùng gần đúng (token overlap / Jaccard trên slug chuẩn hóa), kích thước ảnh preview, và xử lý retry/timeout cho `fetchWordPressMediaCandidates` do builder tinh chỉnh hợp lý miễn không vượt quá timeout của Cloudflare Worker.
