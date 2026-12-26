# Reference: `ihomestore-wp` MCP Abilities, Verified URLs & Article Blueprint

## 1. `ihomestore-wp` MCP Ability Cheatsheet

Invoke all abilities through `call_mcp_tool` on server `ihomestore-wp` using `mcp-adapter-execute-ability` (strictly **1 call at a time**).

| Ability | Purpose | Notes / Guardrails |
| :--- | :--- | :--- |
| `ihome/search-posts` | Search existing posts/products/pages by keyword & `post_type` | Use before writing to prevent duplicates and fetch real URLs for internal links |
| `ihome/get-post-content` | Read full HTML content, status, slug, and metadata of a post | Always inspect before updating an existing post; check for Flatsome shortcodes |
| `ihome/create-draft-post` | Create a new **draft** post with Rank Math SEO fields | Blocks exact duplicate titles (`409`); never auto-publishes |
| `ihome/publish-post` | Publish (`publish`), schedule (`future` with `date`), or revert (`draft`) a `post`/`page` | Enforces publish caps, blocks protected WooCommerce/homepage pages from `draft`, auto-purges post cache |
| `ihome/update-post-content` | Update `post_content` / `post_title` / `post_excerpt` | Blocked on protected pages; NEVER use on Flatsome UX Builder (`[section`, `[ux_`, `[row`) |
| `ihome/update-post-seo` | Update `rank_math_focus_keyword`, `rank_math_title`, `rank_math_description`, `rank_math_robots` | Safe on posts, products, and pages (including static homepage) |
| `ihome/trash-post` | Move a duplicate or obsolete post to Trash | Follow immediately with `ihome/create-redirection` if the URL was published/indexed |
| `ihome/create-redirection` | Create a Rank Math `301` redirect | Use when consolidating duplicate posts/slugs |
| `ihome/list-missing-alt-media` | List Media Library images missing `_wp_attachment_image_alt` | Filter attached vs unattached during image SEO audits |
| `ihome/update-media-alt` | Set `_wp_attachment_image_alt` on an attachment ID | Keep ALT text descriptive Vietnamese, `≤ 125` chars |
| `ihome/purge-cache` | Purge LiteSpeed Cache (`scope: "post"` with `post_id`, or `"all"`) | Run after publishing/updating so live HTML reflects new meta & content |
| `rank-math/analyze-post-content` | Run Rank Math on-page SEO checks for a `post_id` | Mandatory verification step before handing off a draft |

## 2. Verified Evergreen `ihomestore.vn` Core URLs

Always verify specific product and blog post URLs via `ihome/search-posts`. These core category and service URLs are verified live on `ihomestore.vn`:

- **Robot hút bụi / Danh mục & Dịch vụ:**
  - `https://ihomestore.vn/sua-robot-hut-bui/` — Dịch vụ sửa chữa & bảo dưỡng robot hút bụi
  - `https://ihomestore.vn/may-hut-bui-lau-san-cam-tay/` — Danh mục máy hút bụi lau sàn cầm tay
  - `https://ihomestore.vn/he-thong-cua-hang/` — Hệ thống cửa hàng iHome Store
  - `https://ihomestore.vn/chinh-sach-bao-hanh/` — Chính sách bảo hành tại iHome Store
- **Product & Related Blog Links:**
  - Query `ihome/search-posts` with `post_type: "product"` for the exact brand/model (e.g., `Ecovacs`, `Roborock`, `Dreame`, `Tineco`, `máy tăm nước`).
  - Query `ihome/search-posts` with `post_type: "post"` for 1–2 complementary buying guides or troubleshooting posts.

## 3. Gold-Standard Article Blueprint

Example payload passing 100% of Rank Math on-page and site-wide rules:

### Metadata Bundle
- **`post_title` (H1):** `Kinh nghiệm chọn mua robot hút bụi lau nhà cho chung cư 2026`
- **`slug` (Evergreen — no year):** `kinh-nghiem-chon-mua-robot-hut-bui-lau-nha-cho-chung-cu`
- **`rank_math_focus_keyword`:** `robot hút bụi lau nhà cho chung cư, chọn mua robot hút bụi chung cư, robot hút bụi tự giặt giẻ`
  - Primary FK (`robot hút bụi lau nhà cho chung cư`) appears **verbatim** in `post_title`, has no `&`/`–`/`\u00a0`, and is specific to the condo buyer intent.
- **`rank_math_title` (56 chars):** `Chọn Mua Robot Hút Bụi Lau Nhà Cho Chung Cư 2026 | iHome`
- **`rank_math_description` (142 chars, no `&`):** `Hướng dẫn chọn mua robot hút bụi lau nhà cho chung cư 2026: lực hút, trạm tự giặt giẻ và lưu ý diện tích. Bảo hành chính hãng tại iHome Store.`

### Content Skeleton (HTML)
```html
<!-- Lead summary (first 10%): primary focus keyword + direct answer -->
<p>Chọn <strong>robot hút bụi lau nhà cho chung cư</strong> phù hợp giúp tiết kiệm hàng giờ dọn dẹp mỗi tuần mà vẫn giữ sàn gạch, sàn gỗ luôn sạch bóng. Với đặc thù mặt bằng một tầng và nhiều đồ nội thất, bạn nên ưu tiên lực hút ổn định, cảm biến tránh vật cản thông minh và trạm sạc tự động giặt sấy giẻ.</p>

<!-- H2 #1: contains primary/secondary keyword -->
<h2>1. Tiêu chí chọn mua robot hút bụi lau nhà cho chung cư</h2>
<h3>Diện tích căn hộ và dung lượng pin</h3>
<p>...</p>
<h3>Cảm biến tránh vật cản và độ ồn</h3>
<p>...</p>

<!-- Comparison table for scannability -->
<h2>2. So sánh các phân khúc robot hút bụi cho căn hộ</h2>
<table>
  <thead>
    <tr><th>Phân khúc</th><th>Diện tích phù hợp</th><th>Tính năng nổi bật</th></tr>
  </thead>
  <tbody>
    <tr><td>Phổ thông</td><td>Dưới 70m²</td><td>Hút lau cơ bản, điều hướng Laser LDS</td></tr>
    <tr><td>Tầm trung</td><td>70–100m²</td><td>Trạm tự đổ rác, tự giặt và sấy giẻ</td></tr>
    <tr><td>Cao cấp</td><td>Trên 100m²</td><td>Camera AI tránh dây điện, nâng giẻ tự động trên thảm</td></tr>
  </tbody>
</table>

<!-- Verified internal links (3-5 total across products, categories, services) -->
<h2>3. Gợi ý các mẫu robot hút bụi đáng mua tại iHome Store</h2>
<p>... (Link to 2-3 verified product pages fetched via ihome/search-posts) ...</p>
<p>Nếu nhà bạn có nhiều khu vực cầu thang nhỏ hoặc sofa cần làm sạch nhanh, bạn có thể kết hợp thêm <a href="https://ihomestore.vn/may-hut-bui-lau-san-cam-tay/">máy hút bụi lau sàn cầm tay</a>.</p>
<p>Trong quá trình sử dụng lâu dài, khách hàng luôn được hỗ trợ kiểm tra định kỳ qua <a href="https://ihomestore.vn/sua-robot-hut-bui/">dịch vụ sửa robot hút bụi chuyên nghiệp</a> cùng <a href="https://ihomestore.vn/chinh-sach-bao-hanh/">chính sách bảo hành chính hãng tại iHome Store</a> hoặc ghé trải nghiệm trực tiếp tại <a href="https://ihomestore.vn/he-thong-cua-hang/">hệ thống cửa hàng iHome Store</a>.</p>

<!-- Inline image example (descriptive Vietnamese ALT, <= 125 chars) -->
<figure>
  <img src="https://ihomestore.vn/wp-content/uploads/..." alt="Robot hút bụi lau nhà cho chung cư hoạt động trên sàn gỗ phòng khách - Hình 1" />
  <figcaption>Robot hút bụi điều hướng thông minh dễ dàng làm sạch quanh khu vực bàn ghế chung cư.</figcaption>
</figure>

<!-- FAQ section -->
<h2>4. Câu hỏi thường gặp khi mua robot hút bụi cho chung cư</h2>
<h3>Nhà chung cư có thảm phòng khách có dùng được robot lau nhà không?</h3>
<p>...</p>
<h3>Bao lâu nên bảo dưỡng và thay phụ kiện robot một lần?</h3>
<p>...</p>
```
