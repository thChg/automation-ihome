# Thiết kế Bộ 4 AI Skills Chuyên Ngành Gia Dụng – Công Nghệ (`docs/skills/`)

- **Ngày:** 2026-12-14
- **Trạng thái:** Sẵn sàng chờ duyệt (Ready for Approval)
- **Phạm vi bàn giao:** 4 file Skill Markdown độc lập tại `docs/skills/`, chuyên sâu cho ngành **thiết bị gia dụng thông minh & điện máy – công nghệ**, ánh xạ 1:1 với 4 nghiệp vụ AI trong `/skills` (`SEO_ARTICLE_WRITING`, `WOOCOMMERCE_PRODUCT_WRITING`, `SEO_AUDIT_OPTIMIZE`, `COMPETITOR_RESEARCH`). Không can thiệp database D1 hay mã nguồn runtime.

---

## 1. Mục đích & Lý do (Intent & Why)

Hệ thống `ihome-automation` biên dịch prompt theo 5 tầng (`cloudflare/src/skills/compiler.ts`):
- **Layer 1 (Core & Output Contract):** Khóa cứng JSON schema đầu ra, giới hạn ký tự Rank Math (`seoTitle` 45–60 ký tự, `metaDescription` 130–155 ký tự, cấm ký tự `&`), thẻ HTML hợp lệ, quy tắc giữ đúng giá bán.
- **Layer 2 (Brand Context):** Tự động bơm tên thương hiệu, domain, mô tả ngành hàng, ngôn ngữ, hotline được phép và ghi chú riêng của từng website (`seo_sites`).
- **Layer 3 (Injected Skills — từ `/skills`):** Quyết định **chất lượng biên tập thực tế** — sườn bài viết sản phẩm mới, tâm lý mua sắm đồ gia dụng/công nghệ tại Việt Nam, chiều sâu phân tích kỹ thuật, phễu chẩn đoán Google Search Console và giọng văn tiếng Việt tự nhiên không mùi AI.

Bộ 4 file `.md` này được thiết kế chuyên biệt cho các website bán lẻ **gia dụng thông minh & công nghệ** (robot hút bụi lau nhà, máy hút bụi/lau sàn cầm tay, máy lọc không khí, thiết bị nhà bếp/chăm sóc cá nhân thông minh, đồ điện máy...), giúp:
1. Tách bạch rõ **trang sản phẩm chốt đơn (`/products`)** và **bài blog đánh giá/ra mắt sản phẩm mới kéo traffic (`/writer`)**, tránh trùng lặp từ khóa (cannibalization) và tránh kiểu viết PR sáo rỗng.
2. Đưa tiêu chí thực chiến của ngành gia dụng – công nghệ vào quy tắc bắt buộc: thông số đo lường (`Pa`, `mAh`, `W`, `dB`, `ml`, `mm`), đặc thù không gian nhà Việt Nam (nhà ống nhiều tầng, căn hộ chung cư 60–100m², sàn gỗ/gạch bóng, khí hậu nồm ẩm, tóc rụng/thú cưng), chi phí thay phụ kiện hao mòn định kỳ và đối chiếu thế hệ tiền nhiệm.
3. Khử triệt để giọng văn dịch máy / văn mẫu LLM tiếng Việt dựa trên bản Việt hóa cô đọng từ nghiên cứu `humanizer` v4.0.0.

---

## 2. Nguồn tham chiếu uy tín sử dụng cho thiết kế

Mọi quy tắc trong 4 file Skill đều dựa trên 6 nguồn nghiên cứu & chuẩn biên tập uy tín:

1. **Google Search Central**
   - *Write High-Quality Reviews* & *Creating Helpful, Reliable, People-First Content (E-E-A-T)*: yêu cầu số liệu định lượng, phân tích điểm nâng cấp so với đời tiền nhiệm, ưu/nhược điểm khách quan và chỉ rõ *ai nên mua / ai chưa cần nâng cấp*.
   - *Control Your Title Links and Snippets in Search Results*: đặt từ khóa chính gần đầu Title, tránh boilerplate lặp lại, viết Meta Description khớp nội dung thực để hạn chế Google tự viết lại snippet.
2. **Baymard Institute (E-commerce Product Page UX Research)**
   - Cấu trúc **Product Highlights** (*Tính năng kỹ thuật → Lợi ích đời thực trong 2–3 câu*) thay cho các đoạn văn xuôi dài.
   - Bảng thông số kỹ thuật **2 cột (`Thông số | Giá trị`) dễ quét mắt** ngay trên dòng chảy trang đơn; cô đọng quyết định cốt lõi ở vùng **Mô tả ngắn (Above-the-Fold)** cạnh nút Mua.
3. **Nielsen Norman Group (NN/g — Web Readability & Scanning Patterns)**
   - Người đọc quét theo mô hình *Layer-Cake* và *F-Pattern*: tiêu đề `H2`/`H3` mang thông tin cụ thể ở nửa đầu (front-loaded), đoạn văn ngắn 2–4 câu, xen kẽ bảng so sánh và gạch đầu dòng có chủ đích.
4. **Ahrefs, Semrush & Backlinko (Empirical SERP, CTR & Content Gap Frameworks)**
   - Tối ưu **Striking-Distance Keywords** từ GSC (hạng 1–10 bẩy CTR qua Title/Meta; hạng 8–20 bù đắp Sub-intent & FAQ; nhóm suy giảm `DECAY` làm mới dữ liệu & góc tiếp cận).
   - Khung **SERP Intent Alignment + Subtopic Content Gap + Information Gain**: bài viết mới phải mang lại giá trị thông tin mới (chi phí vận hành dài hạn, giới hạn lắp đặt thực tế, bảng đối chiếu quyết định) mà Top SERP hiện tại bỏ sót.
5. **Chuẩn biên tập bán lẻ điện máy – công nghệ hàng đầu Việt Nam (Điện Máy Xanh, CellphoneS)**
   - Bám sát hành vi tìm kiếm tiếng Việt cho thiết bị mới: Sapo trực diện → Thiết kế & kích thước lắp đặt → Công nghệ đột phá theo cụm `H3` → Bảng thông số chuẩn → Giá bán & quyền lợi bảo hành/hậu mãi → Giải đáp thắc mắc trước khi mua.
6. **WikiProject AI Cleanup ("Signs of AI writing") & El Attar et al. (`arXiv:2606.04177` — Việt hóa từ `humanizer` v4.0.0)**
   - Nhận diện và cắt bỏ các thói quen mặc định của LLM khi viết tiếng Việt (tương phản giả *"Không chỉ... mà còn..."*, câu chốt kịch tính 1 dòng, mở bài rào đón, bộ ba tính từ sáo rỗng, dấu gạch ngang dài `—`, nhãn in đậm đầu mọi gạch đầu dòng).

---

## 3. Mục tiêu, Phi mục tiêu & Điều cấm kỵ (Goals, Non-Goals, Anti-Goals)

### Mục tiêu (Goals)
- Bàn giao đúng **4 file `.md` hoàn chỉnh** tại thư mục `docs/skills/`, chuẩn mã hóa UTF-8 NFC, sẵn sàng để người dùng tự tải lên giao diện `/skills`:
  1. `docs/skills/01-seo-article-writing.md` → gắn cho **Viết bài SEO (`SEO_ARTICLE_WRITING`)**
  2. `docs/skills/02-woocommerce-product-writing.md` → gắn cho **Viết sản phẩm WooCommerce (`WOOCOMMERCE_PRODUCT_WRITING`)**
  3. `docs/skills/03-seo-audit-optimize.md` → gắn cho **Đánh giá & Tối ưu SEO (`SEO_AUDIT_OPTIMIZE`)**
  4. `docs/skills/04-competitor-research.md` → gắn cho **Nghiên cứu đối thủ (`COMPETITOR_RESEARCH`)**
- Mỗi file có YAML frontmatter (`name`, `description`) chuẩn `parseMarkdownSkill` (`cloudflare/src/skills/parser.ts`).
- Dung lượng mỗi file cô đọng trong khoảng **5.500 – 8.400 ký tự (~1.600 – 2.400 token)**, dưới xa ngưỡng cảnh báo mềm `6.000` token của hệ thống.
- Chuyên sâu 100% cho ngành **gia dụng thông minh & điện máy – công nghệ**, nhưng không khóa cứng tên một shop cụ thể trong thân file (tận dụng tên thương hiệu & hotline do Layer 2 tự bơm).

### Phi mục tiêu (Non-Goals)
- **Không tự động seed hay chạy migration lên D1** (local lẫn production) — người dùng chỉ cần nhận 4 file `.md` để chủ động nạp qua giao diện `/skills`.
- **Không sửa đổi bất kỳ mã nguồn Backend hay Frontend nào** của ứng dụng.

### Điều cấm kỵ (Anti-Goals)
- Lặp lại cú pháp JSON schema kỹ thuật hoặc chứa chỉ dẫn gọi MCP/CLI/tool bên trong file Skill.
- Cho phép AI tự bịa thông số đo đạc (`Pa`, `mAh`, `W`...), tự bịa giá bán VND, tự bịa `%` giảm giá / quà tặng hoặc tự bịa URL liên kết nội bộ không có trong dữ liệu đầu vào.
- Trong `01-seo-article-writing.md`: tạo thêm mục `<h2>Câu hỏi thường gặp</h2>` bên trong `sections` (gây trùng lặp với khối FAQ do `renderGeneratedArticleHtml` tự dựng từ mảng `faq`).
- Dịch máy các ví dụ tiếng Anh từ `humanizer`; mọi ví dụ Trước/Sau phải là câu tiếng Việt thực tế của ngành gia dụng – công nghệ.

---

## 4. Các quyết định đã chốt & Quyết định kỹ thuật của người thiết kế

### Quyết định của người dùng (User Decisions)
1. **Kiến trúc 4 file (Phương án A):** Ánh xạ 1:1 — mỗi nghiệp vụ AI dùng đúng 1 file Skill độc lập, tích hợp sẵn phần khử giọng văn AI phù hợp với từng nghiệp vụ.
2. **Chuyên ngành:** Chuyên sâu 100% cho **thiết bị gia dụng thông minh & điện máy – công nghệ**.
3. **Hình thức bàn giao:** Chỉ bàn giao **4 file `.md`** (lưu tại `docs/skills/`), không nạp sẵn vào DB. *(Lưu ý sử dụng: trên trang `/skills`, nên upload từng file ứng với từng tác vụ, hoặc nếu kéo thả cả 4 file cùng lúc thì bỏ tích chọn tác vụ khi nhập rồi vào tab **Bộ Skill theo Tác vụ** bật đúng 1 file cho mỗi tab).*

### Quyết định kỹ thuật của người thiết kế (Builder's Calls)
1. **[Builder's Call #1 — Chống bịa số liệu trong `01-seo-article-writing.md` khi `/writer` không truyền thông số/giá]:**
   - Khác với `/products` (luôn có dữ liệu cào từ URL hãng và bảng quét giá), luồng `/writer` đôi khi chỉ nhận `Keyword` mà không có `Editorial brief` chứa thông số hay giá bán.
   - Quy tắc đặt ra trong File 1: Nếu `Editorial brief` có cung cấp thông số kỹ thuật / giá bán thì lập bảng `<table>` thông số định lượng và nêu chính xác mức giá đó; nếu không có dữ liệu thông số hay giá xác thực (đặc biệt với model mới ra mắt), **tuyệt đối không đoán mò con số hay giá tiền VND** — thay bằng bảng `<table>` *Tổng hợp tính năng trọng tâm & Không gian sử dụng phù hợp* và điều hướng người đọc xem giá cập nhật tại link sản phẩm (nếu có trong `internalLinks`).
2. **[Builder's Call #2 — Tương thích đầu vào kép cho `04-competitor-research.md`]:**
   - Để File 4 hoạt động chuẩn cả khi đầu vào có dữ liệu SERP/dàn ý đối thủ thực tế lẫn khi chỉ truyền từ khóa hạt giống: nếu đầu vào có dữ liệu đối thủ cụ thể thì bóc tách bám sát dữ liệu đó; nếu chỉ có từ khóa thì phân tích cấu trúc SERP tiêu chuẩn của ngành gia dụng công nghệ mà không bịa tên bài hay URL giả của đối thủ. Mọi dòng trong `recommendedOutline` được chuẩn hóa theo mẫu `"H2: ..."` và `"H3: ..."` để dễ đọc và dễ tái sử dụng làm brief cho `/writer`.
3. **[Builder's Call #3 — Kiểm chứng bằng test đọc trực tiếp 4 file `.md`]:**
   - Bổ sung 1 file unit test nhẹ hoặc chạy kiểm chứng trực tiếp bằng Vitest với `parseMarkdownSkill` + `compileTaskPromptPreview` để xác nhận cả 4 file `.md` parse đúng 100%, không vượt ngưỡng token và không làm hỏng test hiện có (không sửa bất kỳ code production nào).

---

## 5. Thiết kế chi tiết 4 File Skill (`docs/skills/`)

### File 1: `docs/skills/01-seo-article-writing.md`
- **Nghiệp vụ gắn kết:** `SEO_ARTICLE_WRITING` (*Viết bài SEO*).
- **Frontmatter:**
  - `name`: `Biên Tập Bài Viết SEO & Review Gia Dụng Công Nghệ`
  - `description`: `Chuẩn viết bài đánh giá sản phẩm mới, so sánh chọn mua và hướng dẫn sử dụng thiết bị gia dụng thông minh theo Google Product Reviews, NN/g và Điện Máy Xanh/CellphoneS kèm bộ khử giọng văn AI tiếng Việt.`
- **Nội dung cốt lõi:**
  1. **Nhận diện Search Intent & Chọn đúng 1 trong 3 Sườn bài chuẩn:**
     - **Sườn A — Đánh giá / Ra mắt sản phẩm gia dụng công nghệ mới** (*"Đánh giá [Model]", "[Model] có tốt không, nâng cấp gì"*):
       - `introduction` (Sapo 3–4 câu): chứa nguyên văn từ khóa chính ngay 1–2 câu đầu, chốt thẳng định vị sản phẩm dành cho kiểu nhà nào và nâng cấp đáng tiền nhất (tối ưu Google AI Overviews).
       - `H2` 1: Tổng quan ra mắt & những nâng cấp đáng chú ý so với thế hệ tiền nhiệm (chuẩn Google Product Reviews).
       - `H2` 2: Đánh giá thiết kế, trạm sạc / kích thước lắp đặt trong không gian nhà Việt (chiều cao chui gầm sofa/giường, diện tích đặt trạm, độ hoàn thiện, dung tích hộc chứa).
       - `H2` 3: Trải nghiệm hiệu năng & công nghệ cốt lõi qua tình huống thực tế (chia 2–4 `H3`: khả năng xử lý bụi mịn/tóc rối/vết bẩn khô, cảm biến AI tránh vật cản dây điện/đồ chơi trẻ nhỏ, độ ồn khi chạy ban đêm, mức độ tự động hóa rảnh tay và điều khiển qua App tiếng Việt).
       - `H2` 4: Bảng tóm tắt thông số / tính năng trọng tâm & mức giá tham khảo (`<table>` sạch + quy tắc chống bịa số liệu/giá ở *Builder's Call #1* + kết nối tự nhiên sang link trang sản phẩm nếu có trong `internalLinks`).
       - `H2` 5: Ưu điểm, hạn chế thực tế & Ai nên mua? (3–4 ưu điểm + 1–2 lưu ý trung thực như không gian đặt máy, chi phí thay phụ kiện tiêu hao, nhà nhiều tầng không thang máy...; chia rõ nhóm *Nên mua ngay* và nhóm *Cân nhắc mẫu khác*).
     - **Sườn B — So sánh / Top-list Tư vấn chọn mua** (*"Top robot...", "Nên mua X hay Y", "Kinh nghiệm chọn..."*):
       - Sapo chốt tiêu chí quyết định nhanh → Bảng đối chiếu trực diện `<table>` ngay đầu thân bài → Phân tích từng mẫu/nhóm theo diện tích nhà (chung cư <70m², 70–120m², nhà tầng), bề mặt sàn và ngân sách → Chốt lựa chọn theo từng chân dung gia đình.
     - **Sườn C — Hướng dẫn sử dụng, Bảo dưỡng & Xử lý lỗi thực tế**:
       - Sapo chỉ thẳng nguyên nhân phổ biến nhất & mức độ tự xử lý tại nhà → Quy trình từng bước `<ol>` (Thao tác → Dấu hiệu thành công) + lịch vệ sinh định kỳ (màng lọc HEPA, chổi chính, cảm biến, khay giặt) → Dấu hiệu cần gửi kỹ thuật bảo hành chuyên sâu (gắn link dịch vụ sửa chữa/bảo hành nếu được cung cấp).
  2. **Quy tắc khớp nối Schema (`sections`, `conclusion`, `faq`, `internalLinks`):**
     - `sections` chỉ chứa các mục `level: 2` hoặc `3`; tuyệt đối không tạo mục `Câu hỏi thường gặp` trong `sections` (đặt toàn bộ 3–5 câu hỏi thực tế về linh kiện thay thế, bảo hành, điện/nước tiêu thụ vào mảng `faq`).
     - `conclusion`: 1 đoạn ngắn 3–4 câu chốt lời khuyên hành động rõ ràng, không mở đầu bằng *"Tóm lại,"* / *"Nhìn chung,"*.
     - Chỉ chèn URL có thật từ danh sách `internalLinks` người dùng cung cấp bằng anchor text tiếng Việt tự nhiên (không dùng *"tại đây"*, không tự chế URL).
  3. **Bộ Khử Giọng Văn AI Tiếng Việt cho Bài Review/Tư vấn (Việt hóa từ `humanizer` v4.0.0):**
     - Bảng đối chiếu Trước/Sau tiếng Việt loại bỏ 8 tật lớn nhất của AI: mở bài rào đón *"Trong kỷ nguyên công nghệ..."*, cấu trúc *"Không chỉ X mà còn Y"*, câu chốt 1 dòng kịch tính, dấu gạch ngang dài `—`, bộ ba tính từ đồng nghĩa, từ vựng dịch máy (*"bức tranh toàn cảnh", "đóng vai trò then chốt", "nâng tầm không gian sống", "minh chứng rõ nét"*), lạm dụng in đậm `**Nhãn:**` ở mọi dòng, và giả vờ đã tự tay đo kiểm thí nghiệm khi không có dữ liệu.

---

### File 2: `docs/skills/02-woocommerce-product-writing.md`
- **Nghiệp vụ gắn kết:** `WOOCOMMERCE_PRODUCT_WRITING` (*Viết sản phẩm WooCommerce*).
- **Frontmatter:**
  - `name`: `Mô Tả Sản Phẩm Gia Dụng Công Nghệ WooCommerce (Baymard CRO)`
  - `description`: `Khung viết lại trang sản phẩm mới chuẩn Baymard Product Highlights và Điện Máy Xanh/CellphoneS: mô tả ngắn chốt đơn, chuyển hóa thông số thành lợi ích gia đình Việt, bảng thông số 2 cột và khử văn PR sáo rỗng.`
- **Nội dung cốt lõi:**
  1. **Nguyên tắc Paraphrase 100% & Bảo toàn Sự thật Kỹ thuật:**
     - Viết lại hoàn toàn câu chữ từ nguồn hãng/đại lý để không trùng lặp nội dung SEO; giữ chính xác tuyệt đối mọi con số, đơn vị kỹ thuật (`Pa`, `AW`, `mAh`, `W`, `ml`, `dB`, `mm`, `kg`, `°C`), tên công nghệ riêng và phụ kiện trong hộp. Không tự suy diễn tính năng không có trong nguồn.
  2. **Công thức `shortDescriptionHtml` (Vùng quyết định nhanh cạnh nút Mua — chuẩn Baymard Above-the-Fold):**
     - 1 câu mở định vị cốt lõi (≤ 25 từ) + danh sách `<ul>` gồm **4–5 gạch đầu dòng đắt giá nhất**.
     - Công thức mỗi dòng: `<strong>[Thông số / Công nghệ ăn tiền nhất]</strong>: [Giải quyết việc gì cụ thể trong nhà]` (VD: `<strong>Giặt giẻ nước nóng 70°C và sấy khô khí nóng</strong>: đánh tan vết dầu mỡ nhà bếp, ngăn mùi ẩm mốc mùa nồm`).
  3. **Sườn `descriptionHtml` (5 khối `<h2>` chuẩn CRO & khớp thuật toán tự chèn ảnh giữa các `H2`):**
     - **Đoạn mở đầu** (trước `H2` đầu tiên, 3–4 câu): chứa nguyên văn `focusKeyword`, nêu thẳng vấn đề dọn dẹp/sinh hoạt mà thiết bị giải quyết và diện tích/loại hình nhà phù hợp nhất.
     - **`H2` 1 — Điểm nổi bật đáng tiền trên [Tên sản phẩm]**: tổng hợp gọn 3 nâng cấp sáng giá nhất khiến model này vượt lên trong tầm giá.
     - **`H2` 2 — Thiết kế, kích thước & khả năng bố trí trong không gian sống**: độ mỏng thân máy (chui gầm tủ/giường), kích thước trạm sạc/thân máy để khách ước lượng vị trí đặt, chất liệu chống bám bẩn và thiết kế tháo lắp vệ sinh.
     - **`H2` 3 — Công nghệ vận hành & hiệu quả thực tế hàng ngày** *(chia 3–4 mục `H3` theo chuẩn Baymard Feature → Real-World Benefit)*: mỗi `H3` kết nối trực tiếp thông số kỹ thuật với hiệu quả đời thực (hút sạch khe sàn gỗ, chống rối tóc dài, tự động nhận diện thảm, vận hành êm khi nhà có em bé, điều khiển lịch trình qua App).
     - **`H2` 4 — Bảng thông số kỹ thuật chi tiết (`<table>` 2 cột chuẩn hóa)**: `<thead><tr><th>Thông số</th><th>Giá trị</th></tr></thead><tbody>...</tbody>`, chuẩn hóa tên thông số tiếng Việt gọn rõ, khớp 1:1 với mảng `specs` JSON để đồng bộ sang tab *Thông tin bổ sung* trên WooCommerce.
     - **`H2` 5 — Giá bán & quyền lợi mua chính hãng**: chỉ sử dụng chính xác `regularPrice` / `salePrice` được truyền vào (nếu chưa có giá thì không nêu con số giá; tuyệt đối không nhắc tên/giá shop đối thủ từ dữ liệu tham chiếu thị trường, không bịa `%` giảm giá hay quà tặng); nhấn mạnh sự an tâm về hàng chính hãng, hỗ trợ kỹ thuật, linh kiện thay thế và bảo hành theo ngữ cảnh thương hiệu.
  4. **Chuẩn Rank Math Trang Sản Phẩm & Khử Giọng Quảng Cáo AI:**
     - `focusKeyword`: tên loại thiết bị + tên model chính xác (VD: `robot hút bụi lau nhà Dreame X40 Ultra`), `slug` ASCII gọn không chứa năm hay từ khóa rác.
     - Cấm văn PR thổi phồng vô nghĩa (*"siêu phẩm hoàn hảo mọi góc nhìn", "đỉnh cao công nghệ nhân loại", "tuyệt tác nghệ thuật", "không chỉ là chiếc máy mà còn là người bạn đồng hành"*); thay mọi lời khen cảm tính bằng thông số + lợi ích sử dụng cụ thể.

---

### File 3: `docs/skills/03-seo-audit-optimize.md`
- **Nghiệp vụ gắn kết:** `SEO_AUDIT_OPTIMIZE` (*Đánh giá & Tối ưu SEO*).
- **Frontmatter:**
  - `name`: `Chẩn Đoán GSC & Tối Ưu CTR Ngành Gia Dụng Công Nghệ`
  - `description`: `Phễu phân tích dữ liệu Google Search Console 28 ngày (LOW_CTR, QUICK_WIN, DECAY) theo chuẩn Google Search Central và Ahrefs/Backlinko để tối ưu Title, Meta Description và FAQ.`
- **Nội dung cốt lõi:**
  1. **Phễu chẩn đoán theo `issue_type` & đối chiếu `top_10_gsc_queries` với `current_rank_math`:**
     - **`LOW_CTR` (Vị trí cao trang 1 nhưng tỷ lệ click thấp)**: người dùng thấy kết quả nhưng lướt qua vì tiêu đề/mô tả mờ nhạt hoặc thiếu yếu tố quyết định của người mua đồ công nghệ. Viết lại `new_rank_math_title` & `new_rank_math_description` sắc nét hơn bằng thông tin thực chất (thông số nổi bật, phân khúc giá/diện tích, năm cập nhật đối với bài tư vấn/so sánh, hoặc cam kết chính hãng/bảo hành đối với trang sản phẩm).
     - **`QUICK_WIN` (Striking Distance — vị trí 8–20)**: trang đang tiệm cận Top đầu nhưng từ ngữ Title/Meta hoặc nội dung phụ chưa khớp sát cách gõ thực tế trong `top_10_gsc_queries` (ví dụ khách gõ kèm *"cho chung cư"*, *"có tự giặt giẻ không"*, *"so với bản cũ"*). Lồng ghép tự nhiên cụm truy vấn có impression cao vào Title/Meta (vẫn bảo toàn nguyên văn `primary_focus_keyword` hiện có) và cân nhắc `META_AND_FAQ` nếu đủ điều kiện.
     - **`DECAY` (Sụt giảm click so với 28 ngày trước — `clicks < prevClicks`)**: phát hiện dấu hiệu nội dung cũ kỹ (năm cũ trên tiêu đề bài top-list, thiếu cập nhật model mới ra mắt, thông tin giá/tính năng lỗi thời so với xu hướng truy vấn mới trong `top_10_gsc_queries`); làm mới góc tiếp cận Title/Meta và chỉ rõ mục cần cập nhật trong `content_recommendations`.
  2. **Công thức Title Link & Snippet chuẩn Google Search Central + Backlinko:**
     - Đưa `primary_focus_keyword` lên nửa đầu `new_rank_math_title` để chống bị cắt chữ trên màn hình điện thoại và tăng tốc độ nhận diện mắt quét.
     - Viết `new_rank_math_description` theo cấu trúc 2 nhịp: `[Trả lời/tóm tắt đúng giá trị cốt lõi khớp truy vấn GSC] + [Điểm tựa tin cậy thương hiệu & lời mời xem chi tiết tự nhiên]`. Tuyệt đối không nhồi chuỗi từ khóa cách nhau bằng dấu phẩy, không hứa hẹn tính năng/khuyến mãi không có trong `content_excerpt_html`.
  3. **Quy tắc chọn `action_scope`, viết `suggested_faq_html`, `content_recommendations` & chấm `confidence_score`:**
     - Chỉ bật `META_AND_FAQ` khi đồng thời: `post_type !== "product"`, `has_flatsome_shortcodes === false`, `has_existing_faq === false`, và `top_10_gsc_queries` cho thấy các thắc mắc thực tế chưa được giải đáp gọn. Câu trả lời FAQ dài 2–3 câu trực diện, giàu thông tin kỹ thuật/sử dụng thực tế, không viết giọng văn mẫu AI.
     - Nếu `has_existing_faq === true`: giữ `META_ONLY` để không sinh trùng 2 khối FAQ trên bài, chuyển đề xuất bổ sung/cập nhật câu hỏi vào `content_recommendations`.
     - `content_recommendations` (tối đa 4 ý): phải gắn trực tiếp với một truy vấn cụ thể trong `top_10_gsc_queries` và một vị trí cụ thể trong `content_excerpt_html` (VD: *"Thêm bảng đối chiếu lực hút Pa và chiều cao thân máy ngay dưới H2 mở đầu để bắt trọn truy vấn '...'"*).
     - Khung chấm `confidence_score` minh bạch theo độ dày impression và mức độ rõ ràng của khoảng cách CTR/Intent (`80–95`, `60–79`, `< 60`).

---

### File 4: `docs/skills/04-competitor-research.md`
- **Nghiệp vụ gắn kết:** `COMPETITOR_RESEARCH` (*Nghiên cứu đối thủ*).
- **Frontmatter:**
  - `name`: `Giải Phẫu SERP & Chiến Lược Information Gain Gia Dụng Công Nghệ`
  - `description`: `Khung phân tích đối thủ SEO ngành thiết bị thông minh theo Ahrefs/Semrush và Google Information Gain để tìm khoảng trống nội dung thực tế và dựng dàn ý vượt Top.`
- **Nội dung cốt lõi:**
  1. **Giải phẫu Search Intent & Kỳ vọng SERP (`summary` — tuân thủ *Builder's Call #2*):**
     - Bóc tách rõ: nhóm ý định tìm kiếm (*Tìm hiểu kiến thức / Cân nhắc so sánh model / Sẵn sàng mua hoặc tìm dịch vụ sửa chữa*), định dạng nội dung Google ưu tiên cho từ khóa này, và rào cản tâm lý lớn nhất của người mua thiết bị gia dụng công nghệ Việt Nam ở bước này.
  2. **Nhận diện Luận điểm Tiêu chuẩn của Đối thủ (`competitorAngles`):**
     - Tổng hợp những nội dung nền tảng ("table stakes") mà người đọc mặc định kỳ vọng thấy trên trang 1 (bài viết mới cần bao phủ súc tích để không bị hụt thông tin cơ bản).
  3. **Khai thác 5 Khoảng Trống Nội Dung Đặc Thù Ngành Gia Dụng Công Nghệ (`contentGaps` — Khung Information Gain):**
     1. *Độ tương thích với không gian nhà ở & khí hậu Việt Nam* (sàn gỗ mùa nồm ẩm, thảm lông, gờ cửa cao ≥ 2cm, gầm kệ thấp, nhà nhiều tầng, điện áp/nguồn cấp thoát nước).
     2. *Chi phí sở hữu & bảo trì dài hạn (Total Cost of Ownership)* (chu kỳ thay chổi, giẻ lau, túi rác, màng lọc HEPA, dung dịch lau sàn chính hãng, độ dễ kiếm linh kiện sửa chữa sau 1–2 năm).
     3. *Đối chiếu thẳng với model tiền nhiệm hoặc đối thủ trực tiếp cùng tầm giá* (chỉ rõ nâng cấp nào đáng tiền thật, nâng cấp nào chỉ mang tính marketing).
     4. *Điểm giới hạn trung thực* (những trường hợp không gian hoặc nhu cầu mà sản phẩm/giải pháp này chưa xử lý tốt).
     5. *Trải nghiệm vận hành phần mềm & hậu mãi* (độ ổn định App tiếng Việt, kết nối Wi-Fi, quy trình bảo hành/bảo dưỡng thực tế).
  4. **Kiến trúc Dàn ý Chiến thắng (`recommendedOutline`):**
     - Xuất danh sách tiêu đề chuẩn hóa theo mẫu `"H2: ..."` và `"H3: ..."`, sắp xếp theo hành trình ra quyết định của người đọc: giải đáp trực diện ngay đầu bài → bảng so sánh/tóm tắt dễ quét mắt → phân tích chuyên sâu kèm 2–3 khối *Information Gain* tạo khác biệt → ưu/nhược điểm & lời khuyên chọn mua thật → cụm câu hỏi thực tế.
     - Mọi tiêu đề đề xuất phải cụ thể, đặt từ khóa/thông tin trọng tâm lên đầu câu (front-loaded theo chuẩn NN/g), sạch bóng tiêu đề rỗng kiểu AI.

---

## 6. Tiêu chí nghiệm thu (Acceptance Criteria)

1. Đủ 4 file `.md` nằm tại `docs/skills/01-seo-article-writing.md`, `02-woocommerce-product-writing.md`, `03-seo-audit-optimize.md`, `04-competitor-research.md`.
2. Mỗi file khi chạy qua `parseMarkdownSkill` đều trích xuất chuẩn `name`, `description`, `contentMd` tiếng Việt NFC, `estimatedTokens` nằm gọn trong khoảng `1.500 – 2.600` token (`exceedsSoftWarning: false`).
3. Không sửa đổi code runtime hay database; toàn bộ bộ test hiện có (`npm test`) tiếp tục xanh 100%.
