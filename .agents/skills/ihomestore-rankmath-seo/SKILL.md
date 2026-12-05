---
name: ihomestore-rankmath-seo
description: >-
  Use when writing, optimizing, auditing, or publishing Vietnamese blog posts,
  product articles, or Rank Math SEO metadata for ihomestore.vn (or using the
  ihomestore-wp WordPress MCP server) so every article passes Rank Math on-page
  checks and preserves a 100/100 Site-Wide SEO Analysis score.
---

# iHome Store Rank Math SEO Article Standard

Battle-tested writing, metadata, and publishing standard for `ihomestore.vn` (WordPress + Flatsome + WooCommerce + Rank Math SEO). Follow every hard rule below when drafting new articles or optimizing existing ones.

For the `ihomestore-wp` MCP ability cheatsheet, verified internal URLs, and a gold-standard article blueprint, read [references/mcp-and-urls.md](./references/mcp-and-urls.md).

## Hard SEO Contract (Pre-Publish Checklist)

Every article MUST satisfy all 7 requirements before review or publishing:

| Element | Requirement | Strict Limit / Rule |
| :--- | :--- | :--- |
| **Primary Focus Keyword** | First phrase before `,` in `rank_math_focus_keyword` | Appears **verbatim** (case-insensitive substring) in `post_title`; unique site-wide |
| **Secondary Keywords** | After first `,` in `rank_math_focus_keyword` | 1–3 semantic/long-tail variants (2–4 keywords total, comma-separated) |
| **Post Title (`H1`)** | Natural Vietnamese title, only `H1` on page | Contains primary focus keyword verbatim; keep year (e.g. `2026`) here, not in slug |
| **SEO Title** | `rank_math_title` | **45–60 characters**; contains primary focus keyword near the start |
| **Meta Description** | `rank_math_description` | **130–155 characters** (strictly `≤ 160`); contains primary keyword; **NO `&`** |
| **URL Slug** | `post_name` | Short lowercase ASCII, no diacritics, contains keyword, **no year**, no `-2` suffix |
| **Internal Links** | Verified `ihomestore.vn` links in body | **3–5 real links** to live product, category, or service pages (`#anchor`/`tel:` do not count) |
| **Images & ALT** | Featured + inline images | Every `<img>` has descriptive Vietnamese `alt` (`≤ 125` chars), distinct per image, never `alt=""` |

### 1. Focus Keyword Verbatim & Unicode Rules
- Rank Math's site-wide `post_titles` SQL check tests whether the **primary** focus keyword (before the first comma) is an exact case-insensitive substring of **`post_title`** (not just `rank_math_title`).
- **Always copy the primary focus keyword verbatim from `post_title`**.
- **Unicode & punctuation hygiene:** Always use NFC-normalized Vietnamese. Never include en-dashes (`–`), spaced hyphens (` - `), ampersands (`&`), or non-breaking spaces (`\u00a0`) inside the primary focus keyword.
- **Anti-cannibalization:** Every published post or product must have a unique primary focus keyword tied to its specific model, brand, or intent. Never truncate the first 3–4 generic words of a title (e.g., `"có nên mua robot"`), and always replace `rank_math_focus_keyword` when cloning an existing post/product.

### 2. Meta Description `&` Encoding Rule
- **NEVER use `&`** in `rank_math_description` or `rank_math_title`. WordPress HTML-encodes `&` as `&amp;` (+4 characters), which silently pushes a 158-char description to 162 chars and fails `description_length`. Always write `"và"` instead.
- Include the primary focus keyword naturally plus an iHome Store trust signal or CTA (e.g., bảo hành chính hãng, giao lắp tận nơi, tư vấn miễn phí).

### 3. Evergreen URL Slugs & Duplicate Prevention
- Omit years from slugs (use `/top-robot-hut-bui-lau-nha/`, not `/top-robot-hut-bui-lau-nha-2026/`) so articles can be refreshed annually without changing URLs or creating redirects.
- Never publish duplicate topics or WordPress auto-suffixed slugs (`-2`, `-3`). When consolidating existing duplicates, keep the cleanest evergreen URL, trash the duplicate via `ihome/trash-post`, and immediately create a `301` redirect via `ihome/create-redirection`.

### 4. Content Structure & On-Page Depth
- **Single `H1`:** `post_title` is the only `H1`; never insert `<h1>` inside post HTML.
- **First 10% rule:** Place the primary focus keyword naturally in the opening paragraph (lead summary that directly answers the reader's intent — also optimal for Google AI Overviews).
- **Heading hierarchy:** Use clean `<h2>` and `<h3>` headings; include the primary or a closely related secondary keyword in at least one `<h2>`.
- **Target length:** **1,200–2,500 words** for buying guides, reviews, comparisons, and top lists; **800–1,500 words** for how-to or troubleshooting posts.
- **Scannability:** Short paragraphs (2–4 sentences), bullet lists, at least one comparison/spec `<table>` when comparing models or features, and a concise `<h2>Câu hỏi thường gặp</h2>` (3–5 Q&As) near the end.
- **No doorway spam:** Never create cloned local-SEO articles stuffing 4–6 ward names into one title/keyword. Consolidate by city/branch with genuine showroom address and service proof.

### 5. Links & Images
- **Verify every internal URL first** using `ihome/search-posts` or the verified core URL list in [references/mcp-and-urls.md](./references/mcp-and-urls.md). Never invent or guess product/category slugs.
- Use descriptive Vietnamese anchor text (e.g., `dịch vụ sửa robot hút bụi tại iHome Store`, not `tại đây`).
- Same-page TOC `#anchor` links, `tel:`, and `zalo.me` links do not satisfy Rank Math's internal-link check.
- Add 1–2 authoritative external links (manufacturer spec sheets/manuals) where appropriate.
- Rename raw screenshot filenames (`Anh-chup-Man-hinh-*.png`) to descriptive lowercase ASCII filenames before upload. Never hardcode `alt=""` inside raw HTML or UX blocks.

## Publishing & Verification Workflow (`ihomestore-wp` MCP)

> **CRITICAL — Shared Hosting WAF / Rate Limit:** `ihomestore.vn` runs on LiteSpeed shared hosting. Call `ihomestore-wp` MCP tools **strictly sequentially (1 call at a time)**. Parallel calls or >35 rapid consecutive calls trigger `503 Service Unavailable` or `unsupported content type "text/plain"`. For bulk operations, pause 15–20 seconds every ~20 calls and back off 90 seconds on any `503`.

> **CRITICAL — Protected Content Guardrails:**
> - Always create new posts as **`draft`** via `ihome/create-draft-post` for user review before publishing.
> - NEVER run `ihome/update-post-content` on `page_on_front`, WooCommerce system pages, or any post/page containing Flatsome UX Builder shortcodes (`[section`, `[ux_`, `[row`, `[col`).

Follow these 5 steps in order:

1. **Deduplicate & Gather Verified Links**
   - Call `ihome/search-posts` for the target topic/brand to verify no existing post already targets the same primary keyword or title.
   - Run targeted `ihome/search-posts` queries (`post_type: "product"` or `"post"`) to collect 3–5 real `ihomestore.vn` URLs for internal linking.
2. **Create Draft (or Update Existing Post) + Set SEO Meta**
   - New post: call `ihome/create-draft-post` with `title`, `content`, `slug`, `excerpt`, `categories`, `focus_keyword`, `seo_title`, `seo_description`. (The ability automatically creates a `draft` and rejects exact duplicate titles with `409`.)
   - Existing post: call `ihome/update-post-content` (only if free of Flatsome shortcodes) and `ihome/update-post-seo`.
3. **Verify & Fix Image ALT Text**
   - Ensure every inline `<img>` has descriptive `alt="..."`.
   - For uploaded Media Library items missing ALT text, call `ihome/update-media-alt` (use `ihome/list-missing-alt-media` during audits).
4. **Run Rank Math On-Page Analysis**
   - Call `rank-math/analyze-post-content` for the `post_id`.
   - Confirm passing status on: focus keyword in title, SEO title length, meta description length, keyword in first 10%, keyword in subheadings, content length, internal links, and image ALT. Fix any failed test before finishing.
5. **Purge Cache & Report**
   - Call `ihome/purge-cache` with `scope: "post"` and `post_id` (or `scope: "all"` after site-wide/homepage updates).
   - Report the `post_id`, draft edit/preview URL, chosen focus keywords, character counts (SEO title & meta description), verified internal links used, and `rank-math/analyze-post-content` result.

## Common Mistakes & Red Flags

| Mistake | Why Rank Math Flags It | Exact Fix |
| :--- | :--- | :--- |
| Primary FK only in `rank_math_title`, not `post_title` | Fails site-wide `post_titles` SQL check | Copy primary FK verbatim from `post_title` |
| Using `&` in meta description | Encodes to `&amp;` (+4 chars), breaching 160-char limit | Replace `&` with `"và"` and keep total ≤ 155 chars |
| En-dash (`–`), `\u00a0`, or NFD diacritics in FK | Substring match against `post_title` fails silently | Use plain NFC Vietnamese phrase copied directly from `post_title` |
| Cloned product/post keeps old focus keyword | Keyword cannibalization + wrong-model title mismatch | Always set a unique model-specific primary FK |
| Only `#toc` anchors or `tel:`/`zalo.me` links | Counted as `0` internal links | Add 3–5 verified `https://ihomestore.vn/...` links |
| Putting `-2026` in URL slug | Forces URL change + 301 redirect next year | Keep year in `post_title` / `H1` only; keep slug evergreen |
| Hardcoding `alt=""` in HTML/UX blocks | Rank Math auto-ALT may not override empty `alt=""` | Write meaningful Vietnamese `alt` text on every `<img>` |
| Parallel `ihomestore-wp` MCP tool calls | Hosting WAF returns `503` or `text/plain` error | Strictly 1 MCP call at a time; pace bulk batches |
