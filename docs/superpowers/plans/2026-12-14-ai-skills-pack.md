# AI Skills Pack (Gia Dụng – Công Nghệ) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tạo bộ 4 file Skill Markdown chuyên sâu ngành thiết bị gia dụng thông minh & điện máy – công nghệ tại `docs/skills/` (ánh xạ 1:1 với 4 nghiệp vụ AI trong `/skills`) kèm bộ kiểm thử hợp đồng xác thực cú pháp YAML frontmatter, ngân sách token và độ tương thích với `compiler.ts`.

**Architecture:** Mỗi file `.md` đóng vai trò Layer 3 (`Injected Skills`) độc lập cho đúng 1 `AiSkillTaskType`, kế thừa nguyên vẹn JSON schema ở Layer 1 và Brand Profile ở Layer 2 mà không sửa đổi bất kỳ mã nguồn runtime hay database nào. Một file kiểm thử Vitest (`cloudflare/test/skills-pack.test.ts`) đọc trực tiếp 4 file từ `docs/skills/` qua `parseMarkdownSkill` và `compileTaskPromptPreview` để khóa cứng chuẩn frontmatter, giới hạn token (`1.500–2.600` token/file) và các ràng buộc an toàn biên tập.

**Tech Stack:** Markdown (UTF-8 NFC + YAML frontmatter), TypeScript 5.7, Vitest (`cloudflare/src/skills/{parser,compiler,types}.ts`).

**Spec:** `docs/superpowers/specs/2026-12-14-ai-skills-pack-design.md`

## Global Constraints

- Chỉ tạo 4 file `.md` tại `docs/skills/` và 1 file test `cloudflare/test/skills-pack.test.ts`; **không sửa đổi mã nguồn Backend/Frontend** và **không chạy seed/migration lên D1**.
- Chuyên sâu 100% cho ngành **thiết bị gia dụng thông minh & điện máy – công nghệ**, không khóa cứng tên một cửa hàng hay số điện thoại cụ thể trong thân file.
- Mỗi file bắt buộc có YAML frontmatter `name` và `description` chuẩn `parseMarkdownSkill`, chuẩn hóa Unicode `NFC`.
- Dung lượng thân bài (`contentMd` sau khi tách frontmatter) của mỗi file nằm trong khoảng **`5.250 – 9.100` ký tự (`1.500 – 2.600` token theo `estimateSkillTokens`)**, đảm bảo `exceedsSoftWarning === false` (`< 6.000` token).
- Tuyệt đối không chứa lệnh gọi MCP/CLI/tool (như `call_mcp_tool`, `ihome/`, `rank-math/`), không lặp lại định nghĩa JSON schema kỹ thuật của Layer 1, không xúi giục AI tự bịa thông số kỹ thuật, giá VND, `%` giảm giá hay URL nội bộ.

## Review Focus

1. **YAML frontmatter chứa dấu hai chấm `:` hoặc ký tự đặc biệt làm `parseYamlFrontmatter` cắt sai `name`/`description`** — sử dụng block scalar `description: >-` thụt dòng 2 dấu cách và kiểm chứng bằng `parseMarkdownSkill` trả về đúng nguyên văn `name` và `description` không rỗng.
2. **Trùng lặp 2 khối FAQ khi xuất bài Blog (`/writer`)** — `01-seo-article-writing.md` phải cấm rõ việc tạo tiêu đề `Câu hỏi thường gặp` trong mảng `sections` vì `renderGeneratedArticleHtml` đã tự dựng `<h2>Câu hỏi thường gặp</h2>` từ mảng `faq`.
3. **Bịa thông số hoặc giá bán VND khi `/writer` chỉ nhận từ khóa sản phẩm mới chưa có dữ liệu trong `Editorial brief`** — `01-seo-article-writing.md` phải có nhánh xử lý rõ: thiếu dữ liệu xác thực thì lập bảng tiêu chí tính năng & không gian phù hợp, cấm đoán mò con số hay giá VND.
4. **Sinh chồng 2 khối FAQ khi tối ưu bài viết cũ đã có sẵn FAQ (`has_existing_faq === true`) trong `/seo`** — `03-seo-audit-optimize.md` phải khóa quy tắc giữ `action_scope = "META_ONLY"` khi `has_existing_faq === true` và chuyển gợi ý câu hỏi mới sang `content_recommendations`.
5. **Phình token vượt ngưỡng cảnh báo mềm `6.000` token hoặc quá sơ sài `< 1.400` token** — test kiểm tra trực tiếp `parsed.estimatedTokens >= 1500 && parsed.estimatedTokens <= 2600` trên từng file thực tế.

---

### Task 1: Bộ 2 Skill Viết Nội Dung & Khử Giọng Văn AI (`01-seo-article-writing.md` & `02-woocommerce-product-writing.md`)

**Files:**
- Create: `docs/skills/01-seo-article-writing.md`
- Create: `docs/skills/02-woocommerce-product-writing.md`
- Test: `cloudflare/test/skills-pack.test.ts`

**Interfaces:**
- Consumes:
  - `parseMarkdownSkill(raw: string, filename?: string): ParsedMarkdownSkill` from `cloudflare/src/skills/parser.ts`
  - `compileTaskPromptPreview(taskType: AiSkillTaskType, brand: SeoBrandProfile | null, bundle: ResolvedSkillBundle): CompiledPromptResult` from `cloudflare/src/skills/compiler.ts`
- Produces:
  - `docs/skills/01-seo-article-writing.md` (`name: "Biên Tập Bài Viết SEO & Review Gia Dụng Công Nghệ"`)
  - `docs/skills/02-woocommerce-product-writing.md` (`name: "Mô Tả Sản Phẩm Gia Dụng Công Nghệ WooCommerce (Baymard CRO)"`)

- [ ] **Step 1: Viết kiểm thử thất bại (RED) cho File 01 và File 02 trong `cloudflare/test/skills-pack.test.ts`**

Kiểm tra đọc file thực từ `../docs/skills/01-seo-article-writing.md` và `../docs/skills/02-woocommerce-product-writing.md` bằng `node:fs/promises`:
- `parseMarkdownSkill` trả về đúng `name`, `description.length >= 60`, `contentMd === contentMd.normalize('NFC')`.
- `estimatedTokens` nằm trong `[1500, 2600]`.
- Không khớp regex cấm `/call_mcp_tool|ihome\/|rank-math\/|mcp-adapter/i`.
- File `01` bao phủ đủ: 3 sườn bài (`Sườn A`, `Sườn B`, `Sườn C`), quy tắc chống trùng `faq` trong `sections`, quy tắc chống bịa thông số/giá khi `brief` không cung cấp, và bảng Trước/Sau khử giọng văn AI tiếng Việt (`Không chỉ`, `—`).
- File `02` bao phủ đủ: nguyên tắc paraphrase bảo toàn đơn vị kỹ thuật (`Pa`, `mAh`, `W`, `dB`), công thức `shortDescriptionHtml` 4–5 gạch đầu dòng, 5 khối `H2` chuẩn Baymard Feature → Benefit + bảng thông số 2 cột + quy tắc giá thực tế không lộ giá đối thủ, và bộ khử văn quảng cáo AI.
- `compileTaskPromptPreview` cho `'SEO_ARTICLE_WRITING'` và `'WOOCOMMERCE_PRODUCT_WRITING'` trả về `usedFallback === false` và `bundle.exceedsSoftWarning === false`.

- [ ] **Step 2: Chạy test để xác nhận RED**

Run: `npx --prefix cloudflare vitest run test/skills-pack.test.ts`
Expected: FAIL (`ENOENT: no such file or directory` cho `docs/skills/01-seo-article-writing.md`).

- [ ] **Step 3: Soạn thảo `docs/skills/01-seo-article-writing.md` và `docs/skills/02-woocommerce-product-writing.md`**

Bám sát toàn bộ nội dung Mục 4 & Mục 5 (File 1, File 2) của Spec `docs/superpowers/specs/2026-12-14-ai-skills-pack-design.md`, tổng hợp chuẩn Google Search Central Product Reviews, Baymard Institute Product Highlights, NN/g Layer-Cake scanning, Điện Máy Xanh/CellphoneS và các cặp ví dụ Trước/Sau tiếng Việt thực tế ngành gia dụng – công nghệ (robot hút bụi, máy lau sàn, máy lọc không khí, thiết bị nhà thông minh).

- [ ] **Step 4: Chạy test để xác nhận GREEN**

Run: `npx --prefix cloudflare vitest run test/skills-pack.test.ts`
Expected: PASS (cả 2 skill parse chuẩn, token nằm gọn trong `[1500, 2600]`).

---

### Task 2: Bộ 2 Skill Chẩn Đoán GSC & Nghiên Cứu Đối Thủ (`03-seo-audit-optimize.md` & `04-competitor-research.md`)

**Files:**
- Create: `docs/skills/03-seo-audit-optimize.md`
- Create: `docs/skills/04-competitor-research.md`
- Modify: `cloudflare/test/skills-pack.test.ts`

**Interfaces:**
- Consumes: `parseMarkdownSkill`, `compileTaskPromptPreview` (cùng helper đã dựng ở Task 1 trong `cloudflare/test/skills-pack.test.ts`).
- Produces:
  - `docs/skills/03-seo-audit-optimize.md` (`name: "Chẩn Đoán GSC & Tối Ưu CTR Ngành Gia Dụng Công Nghệ"`)
  - `docs/skills/04-competitor-research.md` (`name: "Giải Phẫu SERP & Chiến Lược Information Gain Gia Dụng Công Nghệ"`)

- [ ] **Step 1: Bổ sung kiểm thử thất bại (RED) cho File 03 và File 04 vào `cloudflare/test/skills-pack.test.ts`**

Kiểm tra đọc file thực `../docs/skills/03-seo-audit-optimize.md` và `../docs/skills/04-competitor-research.md`:
- `parseMarkdownSkill` trả về đúng `name`, `description.length >= 60`, chuẩn NFC, `estimatedTokens` nằm trong `[1500, 2600]`, không chứa từ khóa gọi MCP/tool.
- File `03` bao phủ đủ: phễu chẩn đoán cả 3 mã `LOW_CTR`, `QUICK_WIN`, `DECAY`; đối chiếu `top_10_gsc_queries`; công thức Title/Snippet chuẩn Google Search Central + Backlinko; điều kiện khóa `META_ONLY` khi `has_existing_faq` là `true` hoặc `post_type` là `"product"`; quy tắc viết `content_recommendations` cụ thể và khung chấm `confidence_score`.
- File `04` bao phủ đủ: giải phẫu Search Intent (`summary`), chế độ đầu vào kép (có dữ liệu SERP vs chỉ có từ khóa, cấm bịa URL đối thủ), 5 khoảng trống *Information Gain* đặc thù gia dụng công nghệ Việt Nam (không gian nhà/khí hậu nồm ẩm, chi phí thay phụ kiện TCO, đối chiếu đời tiền nhiệm, giới hạn trung thực, trải nghiệm App/hậu mãi), và quy ước định dạng `H2:` / `H3:` trong `recommendedOutline`.
- `compileTaskPromptPreview` cho `'SEO_AUDIT_OPTIMIZE'` và `'COMPETITOR_RESEARCH'` trả về `usedFallback === false` và `bundle.exceedsSoftWarning === false`.

- [ ] **Step 2: Chạy test để xác nhận RED**

Run: `npx --prefix cloudflare vitest run test/skills-pack.test.ts`
Expected: FAIL (`ENOENT: no such file or directory` cho `docs/skills/03-seo-audit-optimize.md`).

- [ ] **Step 3: Soạn thảo `docs/skills/03-seo-audit-optimize.md` và `docs/skills/04-competitor-research.md`**

Bám sát toàn bộ nội dung Mục 4 & Mục 5 (File 3, File 4) của Spec `docs/superpowers/specs/2026-12-14-ai-skills-pack-design.md`, tổng hợp chuẩn Google Search Central Title Links & Snippets, Ahrefs/Backlinko Striking-Distance CTR và Semrush/Google Information Gain cho ngành thiết bị gia dụng thông minh.

- [ ] **Step 4: Chạy toàn bộ bộ kiểm thử dự án để xác nhận GREEN 100%**

Run: `npm test && npm run typecheck`
Expected: PASS (toàn bộ backend tests gồm `skills-pack.test.ts`, frontend tests, map tests và `map:check` đều xanh).
