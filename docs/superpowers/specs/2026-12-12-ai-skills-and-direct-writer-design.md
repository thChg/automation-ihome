# Thiết kế: Hệ thống Quản lý AI Skill & Giao diện Viết bài SEO Trực tiếp

- **Ngày:** 2026-12-12
- **Trạng thái:** Bản nháp chờ kiểm tra & phê duyệt
- **Phạm vi:** Dự án đầy đủ (Full-stack: D1 migration, Cloudflare Worker API & Workflow, React UI)

---

## 1. Mục tiêu & Lý do (Intent & Why)

Hiện tại trong `ihome-automation`, các hướng dẫn cho AI viết bài SEO (`cloudflare/src/execution.ts`) và đánh giá/đề xuất tối ưu SEO theo GSC (`cloudflare/src/seo/ai.ts`) chủ yếu được viết cứng trong mã nguồn, cộng thêm một ô ghi chú ngắn `customPromptNotes` trong cấu hình website. Đồng thời, để tạo một bài viết SEO mới, người vận hành bắt buộc phải thiết lập Google Sheets và tạo Automation Job theo lịch.

Người vận hành (chủ hệ thống) cần:
1. **Chủ động nạp và tinh chỉnh tri thức AI dưới dạng file Markdown (`.md`)** ngay trên giao diện web (Skill Library), chia thành **từng bộ Skill riêng theo từng tác vụ AI**, hỗ trợ cả luật dùng chung cho mọi website lẫn luật riêng của từng website.
2. **Giao diện nhập từ khóa viết bài trực tiếp** (không bắt buộc Google Sheets khi lượng từ khóa ít), xem trước đầy đủ nội dung & kiểm tra tiêu chuẩn Rank Math ngay trong app, ưng ý mới đẩy lên WordPress — giúp vừa viết bài nhanh vừa thử nghiệm, tinh chỉnh chất lượng Skill mà không tạo bài nháp rác trên WordPress.
3. **Tái sử dụng chung một cơ chế nạp Skill** cho cả các luồng AI tự động sẵn có (`SeoArticleWorkflow` từ Google Sheets và `SeoOptimizationRunWorkflow` tối ưu bài cũ theo GSC), đồng thời thiết kế mở theo loại tác vụ để Đợt 2 có thể cắm thêm luồng *Nghiên cứu đối thủ* mà không phải sửa lại kiến trúc Skill.

---

## 2. Mục tiêu, Phi mục tiêu & Điều cần tránh (Goals, Non-Goals, Anti-Goals)

### Goals (Mục tiêu phải đạt)
- **G1 — Thư viện Skill Markdown trên giao diện (`/skills`):**
  - Upload 1 hoặc nhiều file `.md` cùng lúc, tự động trích xuất `name` và `description` nếu file có YAML frontmatter (`--- ... ---`, tương thích với chuẩn `SKILL.md` như `.agents/skills/ihomestore-rankmath-seo/SKILL.md`).
  - Xem và chỉnh sửa trực tiếp nội dung Markdown ngay trên web, bật/tắt trạng thái hoạt động, xóa Skill.
  - Phân phạm vi rõ ràng: `GLOBAL` (dùng chung mọi website) hoặc `SITE` (riêng một website trong `seo_sites`).
  - Gắn Skill vào một hoặc nhiều loại tác vụ (`SEO_ARTICLE_WRITING`, `SEO_AUDIT_OPTIMIZE`, và ngăn chờ `COMPETITOR_RESEARCH`), sắp xếp thứ tự ưu tiên theo từng tác vụ.
  - Xem trước Prompt ghép thực tế (Compiled Prompt Preview) cùng ước tính số token theo từng cặp `(Tác vụ, Website)`.
- **G2 — Tùy biến Skill linh hoạt theo 2 tầng:**
  - Mặc định mọi tác vụ tự động áp dụng **Bộ Skill mặc định** của `(Tác vụ, Website)` = `[Skill GLOBAL đang bật]` + `[Skill riêng của Website đang bật]`.
  - Ở từng lần viết bài trực tiếp, từng Job Google Sheets, và cài đặt tối ưu GSC của từng site, người dùng có thể chuyển sang chế độ **Tùy chọn Skill riêng** (bật/tắt chọn lọc các Skill cụ thể).
- **G3 — Giao diện Viết bài SEO trực tiếp (`/writer`) với Xem trước trong App:**
  - Chọn Website đích, nhập 1 từ khóa (hoặc danh sách nhiều từ khóa, mỗi dòng 1 từ khóa), tùy chọn ghi chú góc nhìn/độ dài/link nội bộ và tùy chỉnh Bộ Skill.
  - Chạy sinh bài nền bằng Cloudflare Workflow để tránh lỗi HTTP timeout (~100s) khi AI viết bài dài 1.500–2.500 từ và không mất dữ liệu khi tải lại trang.
  - Xem trước bài viết ngay trong app kèm kiểm tra nhanh Rank Math (độ dài SEO Title 45–60, Meta Description 130–155, không có `&`, Focus Keyword xuất hiện nguyên văn trong Title, định dạng slug), cho phép sửa nhẹ trực tiếp hoặc viết lại, rồi bấm **Đẩy lên WordPress** (Draft hoặc Publish) + đồng bộ Rank Math meta + lưu vào `seo_tracked_articles`.
- **G4 — Nối hoàn chỉnh vào các luồng AI hiện có & Tương thích ngược:**
  - `SeoOptimizationRunWorkflow` (`cloudflare/src/seo/ai.ts`) và `SeoArticleWorkflow` (`cloudflare/src/execution.ts`) đều dùng chung bộ phân giải & biên dịch Skill.
  - Nếu một tác vụ chưa bật Skill nào, hệ thống tự động dùng prompt mặc định hiện tại để không làm gián đoạn các job đang chạy.

### Non-Goals (Không làm trong đợt này)
- **Không xây luồng tự động Nghiên cứu đối thủ** (gọi SERP API, cào trang đối thủ, tổng hợp dàn ý đối thủ) — chỉ mở sẵn loại tác vụ `COMPETITOR_RESEARCH` trong Thư viện Skill để nạp/quản lý trước cho Đợt 2.
- **Không lưu file trên Cloudflare R2 hay đọc trực tiếp file từ Git repo lúc runtime** — toàn bộ nội dung `.md` lưu trong D1 để không phát sinh binding mới và chỉnh sửa tức thì trên web.
- **Không xây trình soạn thảo WYSIWYG phức tạp** (như TipTap/Quill/TinyMCE) hoặc quản lý upload ảnh lên WordPress Media Library trong `/writer` — giữ mức xem trước HTML sạch + chỉnh sửa các trường SEO/HTML cơ bản, còn chèn ảnh & hoàn thiện mỹ thuật làm bên WordPress Draft nếu cần.
- **Không thay đổi cơ chế xác thực hay đa tenant hiện có** — vẫn dùng session cookie `ihome_session` (`requireUser`) và bảng `seo_sites`.

### Anti-Goals (Những thất bại cần tránh dù code chạy không lỗi)
- **Skill làm gãy cấu trúc JSON trả về từ AI provider:** Người dùng nạp file `.md` tự do (kể cả file viết cho coding agent có nhắc tới công cụ MCP) không được phép làm vỡ schema JSON mà backend cần để parse và đẩy lên WordPress.
- **Đẩy bài nháp rác lên WordPress khi đang test Skill:** Không bao giờ tự động tạo bài trên WordPress từ `/writer` nếu người dùng chưa chủ động bấm nút Đẩy lên WordPress.
- **Vượt ngữ cảnh / tốn token âm thầm:** Nếu người dùng nạp quá nhiều file `.md` dài vào cùng 1 tác vụ, UI phải hiển thị rõ tổng dung lượng ký tự/token ước tính và cảnh báo sớm thay vì để AI provider lỗi ngầm lúc chạy.
- **Đánh mất Guardrails an toàn của luồng tối ưu GSC:** Dù nạp Skill nào cho `SEO_AUDIT_OPTIMIZE`, luật cứng bảo vệ sản phẩm WooCommerce (`product`) và trang có Flatsome shortcodes (`META_ONLY`) trong `guardrails.ts` tuyệt đối không bị vô hiệu hóa.

---

## 3. Ràng buộc hệ thống (Constraints)

- **Cloudflare Workers & D1:** Không thêm R2/KV mới; lưu trữ qua D1 migration additive `cloudflare/migrations/0004_ai_skills_and_drafts.sql`.
- **Cloudflare Workflows Replay Safety:** Mọi bước gọi AI hoặc ghi DB có side-effect trong Workflow mới (`SeoDraftWorkflow`) phải nằm trong `step.do(...)` với tên step xác định (deterministic).
- **AI Provider API (`cloudflare/src/ai-client.ts`):** Tiếp tục dùng `requestAiChatJson` (OpenAI-compatible `/chat/completions` với `response_format: { type: 'json_object' }`, dùng `AI_API_KEY` + cấu hình `AI` integration).
- **WordPress Publishing & Rank Math:** Tái sử dụng logic đăng bài REST API + đồng bộ Rank Math qua `McpWordPressSeoAdapter` + ghi nhận `seo_tracked_articles` (`UNIQUE(site_id, wp_post_id)`).
- **Frontend Stack:** React 19, TypeScript 7 (`verbatimModuleSyntax: true`, `erasableSyntaxOnly: true` — không dùng `enum`), Tailwind v4, shadcn/ui primitives sẵn có trong `frontend/src/components/ui/`, Oxlint (`react/only-export-components`), toàn bộ giao diện & thông báo bằng **tiếng Việt**.
- **Repo Map Sync:** Sau khi thêm routes/tables/bindings/pages phải chạy `npm run map` và pass `npm test && npm run lint && npm run typecheck && npm run build`.

---

## 4. Các phương án đã cân nhắc & Phương án được chọn (Approaches)

| Phương án | Mô tả tóm tắt | Đánh đổi |
| :--- | :--- | :--- |
| **Phương án 1 (Đã chọn)** | **Tách 2 trang riêng (`/skills` và `/writer`) + Sinh bài nền bằng Cloudflare Workflow.** Lưu Skill và Bản nháp trong D1; biên dịch Skill chung cho cả `/writer`, Google Sheets job, và GSC optimization. | Giao diện thoáng, rõ việc; không bị lỗi HTTP timeout ~100s khi AI viết bài dài 2.000+ chữ; F5 không mất bài; hỗ trợ nhập nhiều từ khóa một lúc; dễ mở rộng Đợt 2. Đổi lại thêm 1 Workflow binding và polling trạng thái bản nháp. |
| **Phương án 2** | Gom toàn bộ vào 2 tab mới trong trang `/seo` hiện có + Gọi AI đồng bộ trong 1 HTTP request. | Code ít nhất, triển khai nhanh hơn. Nhưng rủi ro cao bị HTTP 524 timeout khi AI chậm/bài dài, chỉ viết được 1 từ khóa mỗi lần, và trang `/seo` bị chật chội. |
| **Phương án 3** | Tách 2 trang riêng (`/skills` và `/writer`) nhưng gọi AI đồng bộ 1 từ khóa/lần (không dùng Workflow). | Giao diện thoáng như Phương án 1, backend đơn giản hơn. Nhưng vẫn chịu giới hạn timeout HTTP với bài dài và không xếp hàng nhiều từ khóa được. |

**Quyết định:** Người dùng chọn **Phương án 1**.

---

## 5. Thiết kế chi tiết (Detailed Design)

### 5.1. Mô hình dữ liệu D1 (`cloudflare/migrations/0004_ai_skills_and_drafts.sql`)

```sql
PRAGMA foreign_keys = ON;

-- 1. Thư viện AI Skill (file Markdown)
CREATE TABLE IF NOT EXISTS ai_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content_md TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'GLOBAL',         -- 'GLOBAL' | 'SITE'
  site_id INTEGER REFERENCES seo_sites(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1,
  source_filename TEXT,
  content_chars INTEGER NOT NULL DEFAULT 0,
  estimated_tokens INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (scope IN ('GLOBAL', 'SITE')),
  CHECK ((scope = 'GLOBAL' AND site_id IS NULL) OR (scope = 'SITE' AND site_id IS NOT NULL))
);

-- Slug duy nhất theo từng phạm vi (GLOBAL riêng, từng SITE riêng để nhiều site có thể dùng chung tên như "brand-voice")
CREATE UNIQUE INDEX IF NOT EXISTS ai_skills_global_slug_idx
  ON ai_skills(slug)
  WHERE scope = 'GLOBAL';

CREATE UNIQUE INDEX IF NOT EXISTS ai_skills_site_slug_idx
  ON ai_skills(site_id, slug)
  WHERE scope = 'SITE';

CREATE INDEX IF NOT EXISTS ai_skills_scope_site_idx
  ON ai_skills(scope, site_id, is_active);

-- 2. Gắn Skill vào từng loại Tác vụ (1 Skill có thể dùng cho nhiều Tác vụ với thứ tự riêng)
CREATE TABLE IF NOT EXISTS ai_skill_task_bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id INTEGER NOT NULL REFERENCES ai_skills(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,                      -- 'SEO_ARTICLE_WRITING' | 'SEO_AUDIT_OPTIMIZE' | 'COMPETITOR_RESEARCH'
  is_enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (skill_id, task_type),
  CHECK (task_type IN ('SEO_ARTICLE_WRITING', 'SEO_AUDIT_OPTIMIZE', 'COMPETITOR_RESEARCH'))
);

CREATE INDEX IF NOT EXISTS ai_skill_task_bindings_lookup_idx
  ON ai_skill_task_bindings(task_type, is_enabled, sort_order);

-- 3. Bản nháp bài viết SEO tạo trực tiếp từ giao diện nhập từ khóa
CREATE TABLE IF NOT EXISTS seo_article_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES seo_sites(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'vi',
  writing_style TEXT NOT NULL DEFAULT 'professional',
  article_length TEXT NOT NULL DEFAULT '1500-2500 words',
  internal_links_json TEXT NOT NULL DEFAULT '[]',
  skill_override_mode TEXT NOT NULL DEFAULT 'DEFAULT',  -- 'DEFAULT' | 'CUSTOM'
  requested_skill_ids_json TEXT NOT NULL DEFAULT '[]',
  applied_skills_json TEXT NOT NULL DEFAULT '[]',       -- Snapshot [{ id, name, slug, scope }]
  article_json TEXT,                                    -- GeneratedArticle + editable fields
  slug TEXT NOT NULL DEFAULT '',
  rendered_html TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'QUEUED',                -- 'QUEUED' | 'GENERATING' | 'READY' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED'
  error_message TEXT,
  token_usage_json TEXT,
  wp_post_id INTEGER,
  wp_url TEXT,
  wp_status TEXT,                                       -- 'draft' | 'publish' | NULL
  workflow_instance_id TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TEXT,
  CHECK (skill_override_mode IN ('DEFAULT', 'CUSTOM')),
  CHECK (status IN ('QUEUED', 'GENERATING', 'READY', 'PUBLISHING', 'PUBLISHED', 'FAILED'))
);

CREATE INDEX IF NOT EXISTS seo_article_drafts_site_status_idx
  ON seo_article_drafts(site_id, status, created_at DESC);
```

*(Lựa chọn của kiến trúc sư — bạn có thể điều chỉnh khi duyệt:)*
- Dùng bảng trung gian `ai_skill_task_bindings` để 1 file Skill như *Hồ sơ giọng văn iHome Store* chỉ cần upload 1 lần rồi gắn cho cả *Viết bài SEO* lẫn *Đánh giá & sửa bài* với thứ tự độc lập.
- `slug` duy nhất theo phạm vi (`GLOBAL` riêng và từng `site_id` riêng) để hai website khác nhau đều có thể có Skill tên `brand-voice`. Khi upload/import trùng `slug` trong cùng phạm vi, `POST /api/automation/skills/import` nhận tham số `conflictStrategy: 'OVERWRITE' | 'RENAME' | 'SKIP'` (mặc định `'RENAME'` tự thêm hậu tố `-2`, hộp thoại Import trên UI cho phép chọn *Cập nhật đè nội dung mới* khi re-upload file đã sửa).
- Giới hạn kích thước mỗi file `.md` upload tối đa **100 KB**. Về giới hạn tổng bộ Skill khi biên dịch: hiển thị **cảnh báo mềm** khi vượt **6.000 token ước tính** (`Math.ceil(chars / 3.5)` cho tiếng Việt), và áp dụng **giới hạn cứng 80.000 ký tự ở thời điểm chạy/biên dịch** — tức vẫn cho phép lưu/chỉnh sửa Skill bình thường (kèm banner đỏ cảnh báo ở `/skills` và `/skills/preview`), nhưng từ chối chạy với lỗi tiếng Việt rõ ràng khi tạo bản nháp (`/writer`) hoặc thực thi Workflow nếu bộ Skill áp dụng vượt 80.000 ký tự (không tự cắt cụt âm thầm làm rơi luật của site).

---

### 5.2. Cơ chế Parse, Phân giải & Biên dịch Skill (`cloudflare/src/skills/`)

Tách thành module chuyên biệt `cloudflare/src/skills/`:

1. **`parser.ts` (Parse file Markdown upload):**
   - Hỗ trợ file `.md` thuần lẫn file có YAML frontmatter (`---\nname: ...\ndescription: ...\n---`), bao gồm YAML block scalar (`>-` / `|`) như file `SKILL.md` chuẩn.
   - Nếu không có frontmatter `name`: lấy tiêu đề `# H1` đầu tiên trong file, hoặc chuẩn hóa từ `sourceFilename` (bỏ đuôi `.md`).
   - Lưu nội dung Markdown sạch (đã tách bỏ khối frontmatter `---...---` khỏi `content_md`) để người dùng chỉnh sửa thuận tiện và tránh làm nhiễu prompt AI.
   - Chuẩn hóa UTF-8 NFC (quan trọng với tiếng Việt).

2. **`resolver.ts` (Phân giải Bộ Skill theo `(taskType, siteId, override)`):**
   - **Chế độ `DEFAULT`:** Lấy tất cả bản ghi `ai_skills` có `is_active = 1`, có binding `ai_skill_task_bindings.task_type = ?` và `is_enabled = 1`, thỏa mãn `scope = 'GLOBAL'` hoặc (`scope = 'SITE'` AND `site_id = ?`).
   - **Thứ tự ghép mặc định *(lựa chọn của kiến trúc sư)*:** Sắp xếp **theo phạm vi trước — khối `GLOBAL` luôn chạy trước khối `SITE`** (`scope = 'GLOBAL' ? 0 : 1`), trong nội bộ từng khối sắp xếp theo `binding.sort_order ASC`, rồi `skill.id ASC`. Nhờ vậy:
     - Skill của từng website luôn nằm sau để tinh chỉnh/ưu tiên cao hơn Skill toàn hệ thống.
     - Trên Tab "Bộ Skill theo tác vụ", giao diện tách rõ 2 nhóm riêng biệt: **Nhóm 1: Skill Toàn hệ thống** (có ghi chú rõ việc sắp xếp/tắt ở đây ảnh hưởng mọi site) và **Nhóm 2: Skill riêng của Website đang chọn**. Nếu một site muốn bỏ bớt 1 Skill toàn hệ thống cho một job/run cụ thể, người dùng dùng chế độ `CUSTOM` ở Job/Run/GSC Settings đó.
   - **Chế độ `CUSTOM` (`skillIds: number[]`):**
     - Chỉ lấy các Skill nằm trong `skillIds`, đang `is_active = 1`, và hợp lệ với `siteId` (`GLOBAL` hoặc cùng `site_id`). Giữ nguyên thứ tự `skillIds` truyền vào (hoặc thứ tự chuẩn `GLOBAL` → `SITE`).
     - Nếu `mode = 'CUSTOM'` và `skillIds = []`: hiểu là chạy **không kèm Skill nào** (dùng luật mặc định hệ thống).
   - Trả về danh sách `ResolvedSkill[]` + thống kê `totalChars`, `estimatedTokens`, `exceedsHardLimit` (`totalChars > 80_000`), `warnings[]`.

3. **`compiler.ts` (Biên dịch Prompt an toàn cho từng tác vụ):**
   - Quy tắc ghép tầng (từ bất biến đến tùy biến) *(lựa chọn của kiến trúc sư để không làm hỏng `guardrails.ts` khi chỉ nạp Skill nhẹ như giọng văn)*:
     1. **System Core, Output Contract & Technical Baseline (Luôn giữ):**
        - Vai trò, yêu cầu trả về DUY NHẤT JSON hợp lệ theo đúng schema của tác vụ (`GeneratedArticle` cho `SEO_ARTICLE_WRITING`, `SeoAiProposal` cho `SEO_AUDIT_OPTIMIZE`), kèm lưu ý bỏ qua mọi chỉ dẫn gọi tool/MCP nội bộ nếu có xuất hiện trong file `.md`.
        - **Nền kỹ thuật khớp Guardrails:** Luôn giữ các ràng buộc kỹ thuật bắt buộc mà code kiểm tra (`guardrails.ts` và thanh check Rank Math): không dùng `&` trong title/meta description, độ dài SEO Title (45–60) & Meta Description (130–155), primary focus keyword xuất hiện nguyên văn, không bịa `%` khuyến mãi/hotline ngoài danh sách cho phép, và (với `SEO_AUDIT_OPTIMIZE`) khóa cứng `META_ONLY` cho `product` / Flatsome shortcodes cùng tập thẻ HTML hợp lệ cho FAQ.
     2. **Brand Profile Context (từ `seo_sites.brand_profile_json`):** Tên thương hiệu, domain, ngành hàng, hotline được phép, `enabledPostTypes`, `customPromptNotes`.
     3. **Injected Skill Bundle:** Nếu có ≥ 1 Skill được phân giải, chèn khối:
        ```markdown
        ## BỘ SKILL ÁP DỤNG (tuân thủ đầy đủ về cấu trúc, văn phong, tiêu chí đánh giá; Skill của website phía sau tinh chỉnh Skill toàn hệ thống phía trước)
        ### [1] <Tên Skill> (<Toàn hệ thống | Site: ...>)
        <content_md>
        ```
     4. **Fallback biên tập:** Nếu 0 Skill được áp dụng, tự động bổ sung hướng dẫn biên tập mặc định hiện có của hệ thống để đảm bảo tương thích ngược 100%.
     5. **Hard Safety Tail:** Nhắc lại schema JSON bắt buộc và (với `SEO_AUDIT_OPTIMIZE`) nhắc lại khóa cứng `META_ONLY` cho `product` / Flatsome shortcodes.

---

### 5.3. Luồng Viết bài SEO trực tiếp & Cloudflare Workflow (`cloudflare/src/writer/`)

- **Workflow mới (`SeoDraftWorkflow` — binding `SEO_DRAFT_WORKFLOW` trong `wrangler.jsonc`):**
  - Payload: `{ draftIds: number[] }` (hỗ trợ 1 từ khóa hoặc dán nhiều dòng — tối đa 10 từ khóa/lần tạo để tránh chạy quá lâu).
  - Trong `run()`, duyệt tuần tự từng `draftId`:
    1. `step.do('mark-generating-<id>', ...)`: Cập nhật `status = 'GENERATING'`, xóa `error_message` cũ.
    2. `step.do('generate-article-<id>', AI_RETRY_OPTIONS, ...)`: Tải draft + site (`seo_sites`) + phân giải & biên dịch Bộ Skill cho `('SEO_ARTICLE_WRITING', siteId, override)` → gọi `requestAiChatJson<GeneratedArticle>` (`timeoutMs: 120_000`) → sinh `slug` tự động evergreen (lowercase ASCII, bỏ dấu tiếng Việt, bỏ năm nếu không cố tình nhập) và dựng `rendered_html` → lưu `article_json`, `slug`, `rendered_html`, `applied_skills_json`, `token_usage_json`, đặt `status = 'READY'`.
    3. Nếu thất bại sau retry: `step.do('mark-failed-<id>', ...)` cập nhật `status = 'FAILED'` + `error_message` (không làm dừng các draft tiếp theo trong cùng batch).
- **Chia sẻ logic đẩy WordPress (`cloudflare/src/seo/wp-publisher.ts`):**
  - Tách `createWordPressPost` và `syncRankMathSeoMeta` từ `cloudflare/src/execution.ts` thành module dùng chung `wp-publisher.ts`.
  - **Ánh xạ tiêu đề WP & Rank Math *(theo chuẩn Rank Math trong repo)*:**
    - `post_title` trên WordPress ánh xạ từ `h1` (lùi về `seoTitle` nếu `h1` trống) — khớp với kiểm tra `post_titles` SQL của Rank Math và giúp ô sửa `H1 / Tiêu đề bài` trên `/writer` có tác dụng thực tế.
    - `rank_math_title` ánh xạ từ `seoTitle` (45–60 ký tự). Áp dụng nhất quán cho cả `/writer` và `SeoArticleWorkflow`.
  - **Xử lý trùng bài trên WordPress *(lựa chọn an toàn của kiến trúc sư)*:**
    - Khi đẩy bản nháp từ `/writer` **lần đầu (`wp_post_id IS NULL`)**, kiểm tra slug và tiêu đề trên WordPress: nếu đã tồn tại bài trùng, **trả lỗi `409 Conflict`** kèm thông báo tiếng Việt (yêu cầu người dùng đổi Slug hoặc Tiêu đề) — tuyệt đối không tự ghi đè bài đang sống trên WordPress.
    - Chỉ khi bản nháp **đã có `wp_post_id`** (người dùng sửa lại rồi bấm cập nhật bài đã đẩy từ chính bản nháp này) thì mới gửi `POST /wp-json/wp/v2/posts/{wp_post_id}` để cập nhật.
    - Riêng luồng `SeoArticleWorkflow` (Google Sheets) vẫn giữ hành vi idempotent khi retry trong cùng một execution để tránh nhân bản bài khi bước retry chạy lại.
  - Khi người dùng bấm **"Đẩy lên WordPress"** ở `/writer` (`POST /api/automation/writer/drafts/:id/publish`):
    - Kiểm tra site đã kết nối WordPress (`wpStatus === 'CONNECTED'`).
    - Dùng `h1` (cho `post_title`), `seoTitle` (cho `rank_math_title`), `slug`, `metaDescription`, `focusKeyword`, `seoKeywords`, và `rendered_html` (đã bao gồm mọi chỉnh sửa tay của người dùng trên giao diện).
    - Tạo/cập nhật bài trên WP theo `publicationMode` (`'DRAFT'` mặc định, hoặc `'PUBLISH'`), đồng bộ Rank Math SEO meta qua `McpWordPressSeoAdapter`, ghi nhận vào `seo_tracked_articles` (`executionId: null`), và cập nhật bản nháp sang `status = 'PUBLISHED'`, lưu `wp_post_id`, `wp_url`, `wp_status`, `published_at`.
- **Viết lại (`POST /api/automation/writer/drafts/:id/regenerate`):**
  - Cho phép đổi brief hoặc đổi Bộ Skill trên chính bản nháp đó (khi chưa `PUBLISHED`, hoặc tạo bản nháp mới nếu muốn giữ bản cũ) và kích hoạt lại `SEO_DRAFT_WORKFLOW` cho `draftId`.

---

### 5.4. Tích hợp vào 2 luồng AI hiện có

1. **Luồng Google Sheets (`SeoArticleWorkflow` trong `cloudflare/src/execution.ts`):**
   - Mở rộng `SeoConfig` thêm `skillOverride?: { mode: 'DEFAULT' | 'CUSTOM'; skillIds?: number[] }`.
   - Khi sinh bài cho từng dòng từ khóa, gọi `compileTaskPrompt(env, 'SEO_ARTICLE_WRITING', site, config.skillOverride)` làm `systemPrompt` (ghép thêm `config.promptTemplate` vào cuối nếu job cũ có cấu hình), còn `userContent` truyền từ khóa, thông số bài và internal links.
   - Ghi thêm `appliedSkills` vào `output_summary` của execution để dễ đối chiếu.
   - Trong `JobDraftForm.tsx`, bổ sung khối chọn Skill (*Mặc định theo tác vụ & website* hoặc *Tùy chọn Skill riêng*).

2. **Luồng Đánh giá & Tối ưu SEO theo GSC (`SeoOptimizationRunWorkflow` & `cloudflare/src/seo/ai.ts`):**
   - Mở rộng `SeoJobConfig` (trong `cloudflare/src/seo/types.ts` và `parseSeoJobConfig`) thêm `skillOverride?: { mode: 'DEFAULT' | 'CUSTOM'; skillIds?: number[] }`.
   - Đầu mỗi run, `SeoOptimizationRunWorkflow` phân giải & biên dịch Bộ Skill `SEO_AUDIT_OPTIMIZE` một lần cho site của run đó, truyền vào `analyzeUrlWithAi`, và lưu snapshot danh sách Skill đã dùng vào `seo_optimization_runs.output_summary` (để màn hình giám sát run hiển thị được run này chạy bằng bộ Skill nào).
   - `guardrails.ts` giữ nguyên mọi kiểm tra an toàn sau khi AI trả đề xuất.
   - Trong `SeoQuickSettingsSheet.tsx`, bổ sung mục hiển thị Bộ Skill hiện đang áp dụng và cho phép chuyển sang tùy chọn Skill riêng cho luồng tối ưu của site đó.

---

### 5.5. Thiết kế API Backend

Toàn bộ API mới nằm dưới `/api/automation/*` (được bảo vệ bởi `requireUser`, nhất quán với `/api/automation/seo/*` và `/api/automation/integrations/*` — *lựa chọn của kiến trúc sư; nếu muốn khóa thao tác sửa/xóa Skill chỉ cho vai trò `admin` thì báo để đổi*).

#### Nhóm Skill (`/api/automation/skills` — `cloudflare/src/skills/routes.ts`)
| Method | Path | Mục đích |
| :--- | :--- | :--- |
| `GET` | `/api/automation/skills` | Danh sách Skill (hỗ trợ filter `scope`, `siteId`, `taskType`, `activeOnly`) kèm bindings |
| `GET` | `/api/automation/skills/:id` | Chi tiết 1 Skill (bao gồm `contentMd` và danh sách `taskBindings`) |
| `POST` | `/api/automation/skills` | Tạo 1 Skill mới (từ form Markdown hoặc 1 file `.md` đã đọc trên client) |
| `POST` | `/api/automation/skills/import` | Nhập hàng loạt nhiều file `.md` (`{ files: [{ filename, content }], scope, siteId, taskTypes, conflictStrategy?: 'OVERWRITE' | 'RENAME' | 'SKIP' }`) — tự parse frontmatter |
| `PATCH` | `/api/automation/skills/:id` | Cập nhật tên, mô tả, nội dung Markdown, phạm vi, trạng thái bật/tắt, và `taskTypes` |
| `DELETE` | `/api/automation/skills/:id` | Xóa Skill (cascade xóa bindings; không làm ảnh hưởng các bản nháp cũ vì bản nháp lưu snapshot) |
| `PUT` | `/api/automation/skills/task-order` | Cập nhật thứ tự (`sortOrder`) và trạng thái bật/tắt binding trong một `taskType` (riêng cho nhóm `GLOBAL` hoặc nhóm `SITE` của `siteId` cụ thể) |
| `POST` | `/api/automation/skills/preview` | Xem trước Prompt biên dịch cho `{ taskType, siteId, skillOverride }` (trả `compiledPrompt`, `resolvedSkills`, `totalChars`, `estimatedTokens`, `warnings`) |

#### Nhóm Viết bài trực tiếp (`/api/automation/writer` — `cloudflare/src/writer/routes.ts`)
| Method | Path | Mục đích |
| :--- | :--- | :--- |
| `GET` | `/api/automation/writer/drafts` | Danh sách bản nháp (filter `siteId`, `status`, giới hạn phân trang) |
| `GET` | `/api/automation/writer/drafts/:id` | Chi tiết bản nháp đầy đủ (`articleJson`, `renderedHtml`, `appliedSkills`, `tokenUsage`, trạng thái WP) |
| `POST` | `/api/automation/writer/drafts` | Tạo 1 hoặc nhiều bản nháp từ danh sách từ khóa (`keywords: string[]`, tối đa 10) và kích hoạt `SEO_DRAFT_WORKFLOW` |
| `PATCH` | `/api/automation/writer/drafts/:id` | Lưu chỉnh sửa nhẹ trên giao diện (SEO Title, H1, Focus Keyword, Secondary Keywords, Slug, Meta Description, `renderedHtml`) |
| `POST` | `/api/automation/writer/drafts/:id/regenerate` | Viết lại bản nháp với brief/Skill mới qua `SEO_DRAFT_WORKFLOW` |
| `POST` | `/api/automation/writer/drafts/:id/publish` | Đẩy bản nháp lên WordPress (`publicationMode: 'DRAFT' | 'PUBLISH'`) + đồng bộ Rank Math + lưu `seo_tracked_articles` |
| `DELETE` | `/api/automation/writer/drafts/:id` | Xóa bản nháp trong app (không xóa bài đã đăng trên WordPress) |

---

### 5.6. Thiết kế Giao diện Frontend (`frontend/src/features/`)

#### Điều hướng Sidebar (`frontend/src/components/AppLayout.tsx`)
Bổ sung 2 mục rõ việc cho người vận hành:
- `Tổng quan` (`/`)
- `Viết bài SEO` (`/writer`) — *mới*
- `SEO & GSC` (`/seo`)
- `Thư viện Skill` (`/skills`) — *mới*
- `Tích hợp` (`/configuration`)
- `Người dùng` (`/users`, adminOnly)

#### Màn hình 1: Thư viện Skill (`/skills` — `frontend/src/features/skills/`)
- **Tab "Danh sách Skill":**
  - Thanh hành động: bộ lọc Phạm vi (*Tất cả / Toàn hệ thống / từng Website*), bộ lọc Tác vụ, nút **Upload file `.md`** (chọn 1 hoặc nhiều file, hỗ trợ kéo-thả), nút **Tạo Skill mới**.
  - Bảng/danh sách thẻ hiển thị: Tên + mô tả, Badge phạm vi (`Toàn hệ thống` hoặc tên site), Badge các tác vụ đang gắn, ước tính token, công tắc bật/tắt nhanh, nút Sửa / Xóa (`ConfirmDialog`).
  - **Drawer Tạo / Sửa Skill (`Sheet`):** Có khu vực kéo-thả file `.md` để điền tự động Tên/Mô tả/Nội dung, ô chọn Phạm vi (`GLOBAL` hoặc chọn Website), checkbox các Tác vụ áp dụng (*Viết bài SEO*, *Đánh giá & sửa bài*, *Nghiên cứu đối thủ*), và khung soạn thảo Markdown rộng rãi (font `JetBrains Mono`) kèm bộ đếm ký tự & token.
  - **Dialog Import nhiều file `.md`:** Khi chọn nhiều file một lúc, hiển thị danh sách xem trước tên/mô tả tự trích xuất, cho chọn chung Phạm vi + Tác vụ mặc định + chế độ xử lý khi trùng tên (*Tạo bản riêng* mặc định hoặc *Cập nhật đè nội dung mới*) rồi bấm **Nạp tất cả**.
- **Tab "Bộ Skill theo tác vụ":**
  - Bộ chọn Website (để mô phỏng chính xác Bộ Skill thực tế khi chạy cho website đó) + 3 sub-tab Tác vụ (*Viết bài SEO*, *Đánh giá & sửa bài*, *Nghiên cứu đối thủ — Sắp ra mắt*).
  - Tách rõ 2 khối theo đúng thứ tự nạp vào AI: **Khối 1 — Skill Toàn hệ thống** (kèm chú thích thay đổi thứ tự/bật tắt ở đây áp dụng cho mọi website) và **Khối 2 — Skill riêng của Website đang chọn** (luôn nạp sau để tinh chỉnh khối 1). Mỗi khối có nút **Lên / Xuống** để sắp xếp ưu tiên và công tắc bật/tắt cho tác vụ đó; phía trên có thanh báo tổng token ước tính (đổi màu vàng cảnh báo nếu > 6.000 token, cảnh báo đỏ nếu vượt mốc cứng 80.000 ký tự) và nút **Xem trước Prompt ghép** (mở Sheet xem chính xác `systemPrompt` sẽ gửi cho AI provider).

#### Màn hình 2: Viết bài SEO trực tiếp (`/writer` — `frontend/src/features/writer/`)
- **Bố cục 2 phần (Desktop chia cột: trái ~380px nhập & danh sách bản nháp, phải xem trước chi tiết; Mobile xếp dọc):**
  - **Khối Tạo bài mới:**
    - Chọn **Website đích** (mặc định chọn site mặc định, hiển thị trạng thái kết nối WP).
    - Ô nhập **Từ khóa** (mặc định 1 ô nhập nhanh; có nút chuyển sang chế độ **Nhập nhiều dòng** — tối đa 10 từ khóa/lần).
    - Khối mở rộng **Ghi chú & Tùy chọn** (góc nhìn bài viết, độ dài `800-1500` / `1500-2500`, văn phong, link nội bộ gợi ý).
    - **Bộ Skill áp dụng:** Hiển thị gọn các badge Skill mặc định của `(Viết bài SEO, Website)` kèm nút **Tùy chỉnh Skill** để tick chọn/bỏ chọn riêng cho lần viết này.
    - Nút chính **Tạo bài bằng AI**.
  - **Danh sách Bản nháp gần đây:**
    - Lọc nhanh theo Website / Trạng thái; tự động polling mỗi 3 giây khi còn bản nháp ở trạng thái `QUEUED` hoặc `GENERATING`.
    - Mỗi dòng hiện từ khóa, badge trạng thái (`Đang viết...`, `Chờ duyệt`, `Đã đẩy WP`, `Lỗi`), thời gian tạo.
  - **Khung Xem trước & Duyệt bài (bên phải):**
    - **Thanh kiểm tra chuẩn Rank Math (realtime theo dữ liệu hiện tại):**
      - Focus Keyword xuất hiện nguyên văn trong Tiêu đề (`Pass / Cảnh báo`)
      - Độ dài SEO Title (`45–60 ký tự`)
      - Độ dài Meta Description (`130–155 ký tự`) & kiểm tra không có ký tự `&`
      - Slug chuẩn evergreen (chữ thường không dấu, không chứa năm)
      - Hiển thị tên các Skill đã dùng & số token tiêu thụ.
    - **Các trường chỉnh nhanh:** SEO Title, H1 / Tiêu đề bài, Focus Keyword chính, Từ khóa phụ, URL Slug, Meta Description.
    - **2 tab nội dung:**
      - *Xem trước:* Render HTML bài viết sạch (được sanitize an toàn trước khi render, không cho `<script>`/`on*`), hiển thị rõ H2/H3, bảng, danh sách, link nội bộ và khối FAQ.
      - *Chỉnh sửa HTML:* Ô Textarea chỉnh trực tiếp HTML khi cần sửa câu chữ nhanh.
    - **Thanh hành động cuối trang:** Nút **Lưu thay đổi**, nút **Viết lại** (mở dialog cho phép chỉnh nhanh brief hoặc Bộ Skill rồi chạy lại), và nút **Đẩy lên WordPress** (chọn *Bản nháp — Khuyên dùng* hoặc *Xuất bản ngay* có `ConfirmDialog`). Khi đã đẩy thành công, hiển thị badge đã đẩy kèm link mở bài trên WordPress.

#### Tích hợp nhẹ vào màn hình cũ
- **`JobDraftForm.tsx`:** Thêm khối chọn Skill (*Dùng bộ mặc định* / *Tùy chọn Skill riêng*) cho job `SEO_ARTICLE_GENERATION`.
- **`SeoQuickSettingsSheet.tsx`:** Hiển thị Bộ Skill đang dùng cho luồng tối ưu GSC của site hiện tại + công tắc chuyển sang *Tùy chọn Skill riêng*.

---

## 6. Phần để lại cho người triển khai (Left to the Builder)

- Tổ chức chi tiết các component con, custom hooks (`useSkillsPage.ts`, `useWriterPage.ts`), và client API modules (`skills.api.ts`, `writer.api.ts`).
- Chọn giải pháp sanitize HTML nhẹ, tương thích Vite/React 19 để render phần xem trước bài viết an toàn trên frontend (hoặc sanitizer thuần tập thẻ cho phép `h2, h3, p, ul, ol, li, strong, em, a, table, thead, tbody, tr, th, td, blockquote, br`).
- Thiết kế bộ test unit & integration đầy đủ trên backend (Vitest + in-memory D1 cho parser, resolver, compiler, API routes, workflow) và pure-logic tests trên frontend (Rank Math pre-flight validator, frontmatter/form helpers).
- Tối ưu UX chi tiết (trạng thái trống EmptyState, skeleton loading, responsive drawer trên mobile).
- Cập nhật `docs/REPO_MAP.md` bằng `npm run map` và xác minh toàn bộ bằng `npm test && npm run lint && npm run typecheck && npm run build`.
