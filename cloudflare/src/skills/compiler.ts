import type { SeoBrandProfile } from '../seo/sites'
import type { SeoPostType } from '../seo/types'
import type {
  AiSkillRecord,
  AiSkillTaskType,
  CompiledPromptResult,
  ResolvedSkillBundle,
} from './types'

const DEFAULT_GENERIC_BRAND: SeoBrandProfile = {
  brandName: '',
  domain: '',
  businessDescription: '',
  language: 'vi',
  allowedHotlines: [],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'post',
  mcpNamespace: '',
}

function formatLanguageLabel(language: string): string {
  const normalized = language.trim().toLowerCase()
  if (!normalized || normalized === 'vi' || normalized === 'vi-vn') return 'tiếng Việt'
  if (normalized === 'en' || normalized === 'en-us' || normalized === 'en-gb') return 'tiếng Anh'
  return `ngôn ngữ ${language.trim()}`
}

function formatBrandContextLayer(brand: SeoBrandProfile | null): string {
  if (!brand) return ''
  const lines: string[] = []
  const brandName = brand.brandName.trim()
  const domain = brand.domain.trim()
  const businessDescription = brand.businessDescription.trim()
  const language = formatLanguageLabel(brand.language || 'vi')
  const hotlines = brand.allowedHotlines.map((item) => item.trim()).filter(Boolean)
  const postTypes: SeoPostType[] = brand.enabledPostTypes.length > 0 ? brand.enabledPostTypes : ['post', 'product']
  const customNotes = brand.customPromptNotes?.trim() || ''

  if (brandName) lines.push(`- Thương hiệu: ${brandName}`)
  if (domain) lines.push(`- Website: ${domain}`)
  if (businessDescription) lines.push(`- Lĩnh vực / Sản phẩm: ${businessDescription}`)
  lines.push(`- Ngôn ngữ mục tiêu: ${language}`)
  if (hotlines.length > 0) {
    lines.push(`- Hotline được phép duy nhất: ${hotlines.join(', ')} (tuyệt đối không tự bịa số điện thoại khác)`)
  } else {
    lines.push('- Hotline: Không tự bịa số điện thoại hoặc hotline.')
  }
  lines.push(`- Loại nội dung áp dụng: ${postTypes.join(', ')}`)
  if (customNotes) {
    lines.push(`- Ghi chú riêng của thương hiệu: ${customNotes}`)
  }

  return ['## NGỮ CẢNH THƯƠNG HIỆU & WEBSITE', ...lines].join('\n')
}

function formatSkillScopeLabel(skill: AiSkillRecord, brand: SeoBrandProfile | null): string {
  if (skill.scope === 'GLOBAL') return 'Toàn hệ thống'
  const siteLabel = brand?.brandName.trim() || brand?.domain.trim() || (skill.siteId ? `#${skill.siteId}` : 'Website')
  return `Site: ${siteLabel}`
}

function formatInjectedSkillsLayer(bundle: ResolvedSkillBundle, brand: SeoBrandProfile | null): string {
  if (bundle.skills.length === 0) return ''
  const blocks = bundle.skills.map((skill, index) => {
    const scopeLabel = formatSkillScopeLabel(skill, brand)
    return `### [${index + 1}] ${skill.name} (${scopeLabel})\n${skill.contentMd.trim()}`
  })

  return [
    '## BỘ SKILL ÁP DỤNG (tuân thủ đầy đủ về cấu trúc, văn phong, tiêu chí đánh giá; Skill của website phía sau tinh chỉnh Skill toàn hệ thống phía trước)',
    ...blocks,
  ].join('\n\n')
}

function buildSiteTargetLabel(brand: SeoBrandProfile | null): string {
  const domain = brand?.domain.trim() || ''
  const brandName = brand?.brandName.trim() || ''
  if (domain && brandName) return `website ${domain} (${brandName})`
  if (domain) return `website ${domain}`
  if (brandName) return `thương hiệu ${brandName}`
  return 'website mục tiêu'
}

export function compileArticleWritingPrompt(
  brand: SeoBrandProfile | null,
  bundle: ResolvedSkillBundle,
  extraTemplate?: string,
): CompiledPromptResult {
  const effectiveBrand = brand ?? DEFAULT_GENERIC_BRAND
  const langLabel = formatLanguageLabel(effectiveBrand.language || 'vi')
  const siteTarget = buildSiteTargetLabel(brand)
  const hotlines = effectiveBrand.allowedHotlines.map((item) => item.trim()).filter(Boolean)
  const hotlineRule = hotlines.length > 0
    ? `Chỉ sử dụng hotline ${hotlines.join(', ')} nếu cần nhắc số điện thoại; không tự bịa số khác.`
    : 'Tuyệt đối không tự bịa số điện thoại hoặc hotline.'

  // Layer 1: System Core, Output Contract & Technical Baseline
  const layer1 = [
    `Bạn là chuyên gia viết bài chuẩn SEO Rank Math (${langLabel}) cho ${siteTarget}.`,
    'Trả về DUY NHẤT một đối tượng JSON hợp lệ (không bọc markdown code fence, không lời giải thích bên ngoài) theo đúng schema:',
    '{ "seoTitle": string, "h1": string, "focusKeyword": string, "sections": Array<{ "heading": string, "level": 2 | 3, "content": string }>, "introduction": string, "conclusion": string, "metaDescription": string, "seoKeywords": string[], "faq": Array<{ "question": string, "answer": string }> }',
    'Ràng buộc kỹ thuật BẮT BUỘC (Rank Math 100/100):',
    `1. seoTitle: 45-60 ký tự, ${langLabel} tự nhiên, KHÔNG dùng ký tự & hoặc thẻ HTML, PHẢI chứa nguyên văn primary focus keyword ở đầu câu; đa dạng hóa kiểu tiêu đề theo từng bài (câu hỏi trực diện, lợi ích thực tế, dấu hiệu nhận biết, bảng đối chiếu, hoặc con số thật sát nội dung — KHÔNG mặc định lặp công thức ": 5 bước ...").`,
    '2. h1: Tiêu đề H1 rõ ràng, tự nhiên, chứa primary focus keyword, không chứa thẻ HTML.',
    '3. focusKeyword: Chính xác từ khóa mục tiêu chính.',
    `4. metaDescription: 130-155 ký tự, tuyệt đối KHÔNG dùng ký tự & (dùng "và"), chứa primary focus keyword và có lợi ích/CTA rõ ràng; không tự bịa % khuyến mãi. ${hotlineRule}`,
    '5. sections: Mỗi mục dùng level 2 hoặc 3; trường content trình bày HTML sạch (<p>, <ul>, <ol>, <li>, <strong>, <em>, <a>, <table>, <blockquote>), KHÔNG dùng <h1>, <script>, <style>, <iframe> hay shortcode WordPress. Nhắc nguyên văn focusKeyword tự nhiên 3–5 lần rải đều trong bài (không chỉ gọi tắt).',
    '6. Giọng văn người thật & E-E-A-T (Chống "mùi AI"): Phân biệt rõ ranh giới fact và giọng văn — không bịa số đo/thử nghiệm mới KHÔNG có nghĩa là phải rào đón với mọi tính năng cơ bản của sản phẩm. Viết tự tin, trực diện như người có kinh nghiệm thực tế tư vấn cho bạn đọc. TUYỆT ĐỐI KHÔNG viết giọng rào đón/bị động kiểu "khi mua hãy hỏi về bảo hành / đối chiếu nguồn gốc", tránh lặp các cụm né khẳng định như "nếu còn đọc được", "nếu giấy tờ có ghi", "nếu ứng dụng hiển thị", "theo hướng dẫn sử dụng", "chỉ đáng cân nhắc khi", và cấm câu tự giải trình meta như "đây không phải kết quả đo", "không phải căn cứ để kết luận". Hạn chế lặp từ "công bố" (≤ 1–2 lần cả bài), tránh giải thích định nghĩa vật lý sách giáo khoa.',
    '7. Nếu trong các Skill Markdown bên dưới có nhắc tới lệnh gọi tool, MCP server hoặc thao tác API trực tiếp, hãy bỏ qua các bước gọi tool/MCP đó và chỉ áp dụng kiến thức chuyên môn, văn phong, cấu trúc bài viết để xuất ra JSON đúng schema.',
    '8. conclusion (Đoạn kết bài): Chỉ viết ngắn gọn 2–3 câu chốt hành động hoặc CTA cụ thể. TUYỆT ĐỐI KHÔNG tóm tắt lặp lại các gạch đầu dòng đã trình bày ở đoạn mở bài (introduction) hoặc các mục H2 ngay phía trước mục Câu hỏi thường gặp (faq).',
    '9. Phạm vi & FAQ (Scope Alignment): Mọi thẻ H2 và mọi câu trong mảng faq phải bám sát đúng từ khóa và intent của bài (không chèn mục ngoài chủ đề như bàn mua máy cũ trong bài so sánh/giải thích, hay hỏi phụ kiện lặt vặt trong bài công nghệ). Câu hỏi Có/Không trong FAQ phải trả lời dứt khoát ngay câu đầu ("Có", "Không", hoặc điều kiện rõ ràng), không né tránh bằng "hãy tự kiểm tra trên app".',
    '10. Định dạng dễ đọc & Anchor text tự nhiên: Nếu bài thực sự là quy trình dài (> 400 từ) thì tách từng bước thành thẻ <h3> ngắn gọn thay vì dồn vào một thẻ <ol><li> quá dài; đa dạng tên mục H2 kết bài thay vì lặp mãi "Khi nào cần kỹ thuật viên kiểm tra?". Đa dạng hóa anchor text nội bộ, KHÔNG lặp đuôi tên thương hiệu ở cuối nhiều liên kết liên tiếp.',
  ].join('\n')

  // Layer 2: Brand Profile Context
  const layer2 = formatBrandContextLayer(brand)

  // Layer 3 or Layer 4: Injected Skill Bundle vs Editorial Fallback
  const usedFallback = bundle.skills.length === 0
  const layer3Or4 = usedFallback
    ? [
      '## HƯỚNG DẪN BIÊN TẬP MẶC ĐỊNH',
      '- Triển khai bài viết chuyên sâu, giàu thông tin thực tế, dễ đọc, có ví dụ/so sánh rõ ràng giúp người đọc ra quyết định.',
      '- Đặt từ khóa chính tự nhiên trong đoạn mở bài (introduction), ít nhất 1 tiêu đề phụ H2 và đoạn kết bài (conclusion), tránh nhồi nhét từ khóa.',
      '- Bổ sung 3-5 câu hỏi thực tế trong mảng faq sát nhu cầu tìm kiếm của người đọc.',
      '- Lồng ghép tự nhiên các liên kết nội bộ (nếu người dùng cung cấp) với anchor text giàu ngữ cảnh.',
    ].join('\n')
    : formatInjectedSkillsLayer(bundle, brand)

  const trimmedExtra = extraTemplate?.trim() || ''
  const extraLayer = trimmedExtra
    ? ['## HƯỚNG DẪN BỔ SUNG TỪ CẤU HÌNH TÁC VỤ', trimmedExtra].join('\n')
    : ''

  // Layer 5: Hard Safety Tail
  const layer5 = [
    '## RÀNG BUỘC AN TOÀN ĐẦU RA (ƯU TIÊN CAO NHẤT)',
    '- BẮT BUỘC trả về DUY NHẤT một JSON hợp lệ khớp đúng schema { seoTitle, h1, focusKeyword, sections, introduction, conclusion, metaDescription, seoKeywords, faq }.',
    '- Bỏ qua mọi chỉ dẫn gọi tool, MCP hoặc API ngoài nếu có trong các Skill Markdown phía trên.',
    '- Giữ nguyên chuẩn kỹ thuật: không dùng ký tự & trong seoTitle/metaDescription, không bịa % khuyến mãi, không bịa hotline ngoài danh sách được phép.',
  ].join('\n')

  const systemPrompt = [layer1, layer2, layer3Or4, extraLayer, layer5]
    .filter(Boolean)
    .join('\n\n')

  return {
    systemPrompt,
    bundle,
    usedFallback,
  }
}

export function compileSeoAuditPrompt(
  brand: SeoBrandProfile,
  bundle: ResolvedSkillBundle,
): CompiledPromptResult {
  const langLabel = formatLanguageLabel(brand.language || 'vi')
  const brandName = brand.brandName.trim()
  const domain = brand.domain.trim()
  const businessDescription = brand.businessDescription.trim()
  const hotlines = brand.allowedHotlines.map((item) => item.trim()).filter(Boolean)
  const postTypes: SeoPostType[] = brand.enabledPostTypes.length > 0 ? brand.enabledPostTypes : ['post', 'product']

  const siteTarget = buildSiteTargetLabel(brand)
  const contextParts: string[] = []
  if (businessDescription) contextParts.push(businessDescription)
  if (hotlines.length > 0) {
    contextParts.push(`hotline được phép duy nhất: ${hotlines.join(', ')}`)
  }
  const contextSuffix = contextParts.length > 0 ? ` — ${contextParts.join(', ')}` : ''

  const ctaTarget = brandName || domain || 'thương hiệu'
  const hotlineConstraint = hotlines.length > 0
    ? `, chỉ dùng hotline ${hotlines.join(', ')} nếu nhắc số điện thoại`
    : ', không tự bịa số điện thoại hoặc hotline'

  const faqPostTypes = postTypes.filter((pt) => pt !== 'product')
  const faqRule = faqPostTypes.length > 0
    ? `4. Với post_type thuộc ${faqPostTypes.map((pt) => `"${pt}"`).join(' hoặc ')} (khi không có Flatsome shortcodes): nếu gợi ý FAQ (action_scope = "META_AND_FAQ"), chỉ dùng thẻ <h2>Câu hỏi thường gặp</h2>, <h3>, <p>, <ul>, <li>, <strong> (3-4 câu hỏi ngắn sát query GSC).`
    : '4. Chỉ tối ưu metadata (action_scope = "META_ONLY" và suggested_faq_html = null).'

  // Layer 1: System Core, Output Contract & Technical Baseline (matches guardrails.ts)
  const layer1 = [
    `Bạn là chuyên gia SEO Rank Math (${langLabel}) cho ${siteTarget}${contextSuffix}.`,
    'Trả về DUY NHẤT một JSON hợp lệ theo schema:',
    '{ "reason": string, "action_scope": "META_ONLY" | "META_AND_FAQ", "new_rank_math_title": string, "new_rank_math_description": string, "suggested_faq_html": string | null, "content_recommendations": string[], "confidence_score": number (0-100) }',
    'Quy tắc BẮT BUỘC (Rank Math 100/100):',
    `1. new_rank_math_title: 45-60 ký tự, ${langLabel} tự nhiên, KHÔNG dùng ký tự & hoặc thẻ HTML; nếu đã có primary focus keyword thì PHẢI chứa nguyên văn cụm từ đó.`,
    `2. new_rank_math_description: 130-155 ký tự, tuyệt đối KHÔNG dùng ký tự & (dùng "và"), có lợi ích/CTA rõ ràng cho ${ctaTarget}, không tự bịa % khuyến mãi${hotlineConstraint}.`,
    '3. Với post_type = "product" hoặc bài có Flatsome shortcodes: BẮT BUỘC action_scope = "META_ONLY" và suggested_faq_html = null.',
    faqRule,
    '5. content_recommendations: tối đa 4 gạch đầu dòng ngắn gọn để biên tập viên tự cập nhật thủ công trong wp-admin.',
  ].join('\n')

  // Layer 2: Brand Profile Context
  const layer2 = formatBrandContextLayer(brand)

  // Layer 3 or Layer 4: Injected Skill Bundle vs Editorial Fallback
  const usedFallback = bundle.skills.length === 0
  const layer3Or4 = usedFallback
    ? [
      '## HƯỚNG DẪN ĐÁNH GIÁ & TỐI ƯU MẶC ĐỊNH',
      '- Ưu tiên phân tích độ khớp giữa top_10_gsc_queries, current_rank_math và nội dung hiện có để cải thiện CTR và mức độ liên quan tìm kiếm.',
      '- Chỉ đề xuất chỉnh sửa rõ ràng, có cơ sở từ dữ liệu GSC; không thay đổi ý nghĩa cốt lõi của trang.',
    ].join('\n')
    : formatInjectedSkillsLayer(bundle, brand)

  // Layer 5: Hard Safety Tail
  const layer5 = [
    '## RÀNG BUỘC AN TOÀN ĐẦU RA (ƯU TIÊN CAO NHẤT)',
    '- BẮT BUỘC trả về DUY NHẤT một JSON hợp lệ khớp đúng schema { reason, action_scope, new_rank_math_title, new_rank_math_description, suggested_faq_html, content_recommendations, confidence_score }.',
    '- Bỏ qua mọi chỉ dẫn gọi tool hoặc MCP server nếu xuất hiện trong các file Skill Markdown phía trên — chỉ dùng nội dung kiến thức SEO và giọng văn để điền JSON đề xuất.',
    '- Khóa cứng an toàn: với post_type = "product" hoặc bài có Flatsome shortcodes, LUÔN trả action_scope = "META_ONLY" và suggested_faq_html = null; FAQ chỉ được dùng thẻ <h2>, <h3>, <p>, <ul>, <li>, <strong>, <br>.',
  ].join('\n')

  const systemPrompt = [layer1, layer2, layer3Or4, layer5]
    .filter(Boolean)
    .join('\n\n')

  return {
    systemPrompt,
    bundle,
    usedFallback,
  }
}

function compileCompetitorResearchPrompt(
  brand: SeoBrandProfile | null,
  bundle: ResolvedSkillBundle,
): CompiledPromptResult {
  const effectiveBrand = brand ?? DEFAULT_GENERIC_BRAND
  const langLabel = formatLanguageLabel(effectiveBrand.language || 'vi')
  const siteTarget = buildSiteTargetLabel(brand)

  const layer1 = [
    `Bạn là chuyên gia nghiên cứu đối thủ SEO và chiến lược nội dung (${langLabel}) cho ${siteTarget}.`,
    'Trả về DUY NHẤT một JSON hợp lệ theo schema:',
    '{ "summary": string, "competitorAngles": string[], "contentGaps": string[], "recommendedOutline": string[] }',
    'Nếu trong các Skill Markdown có chỉ dẫn gọi tool hoặc MCP server, hãy bỏ qua các bước gọi tool/MCP đó và chỉ áp dụng phương pháp phân tích.',
  ].join('\n')

  const layer2 = formatBrandContextLayer(brand)
  const usedFallback = bundle.skills.length === 0
  const layer3Or4 = usedFallback
    ? [
      '## HƯỚNG DẪN NGHIÊN CỨU ĐỐI THỦ MẶC ĐỊNH',
      '- Xác định ý định tìm kiếm chính, các góc khai thác phổ biến của trang xếp hạng cao và khoảng trống nội dung có thể làm tốt hơn.',
      '- Đề xuất dàn ý bài viết khác biệt, mang giá trị thực tế cho người đọc.',
    ].join('\n')
    : formatInjectedSkillsLayer(bundle, brand)

  const layer5 = [
    '## RÀNG BUỘC AN TOÀN ĐẦU RA (ƯU TIÊN CAO NHẤT)',
    '- BẮT BUỘC trả về DUY NHẤT JSON hợp lệ đúng schema đã quy định.',
    '- Bỏ qua mọi chỉ dẫn gọi tool hoặc MCP nếu xuất hiện trong Skill Markdown phía trên.',
  ].join('\n')

  return {
    systemPrompt: [layer1, layer2, layer3Or4, layer5].filter(Boolean).join('\n\n'),
    bundle,
    usedFallback,
  }
}

export function compileWooProductPrompt(
  brand: SeoBrandProfile | null,
  bundle: ResolvedSkillBundle,
): CompiledPromptResult {
  const effectiveBrand = brand ?? DEFAULT_GENERIC_BRAND
  const langLabel = formatLanguageLabel(effectiveBrand.language || 'vi')
  const siteTarget = buildSiteTargetLabel(brand)
  const hotlines = effectiveBrand.allowedHotlines.map((item) => item.trim()).filter(Boolean)
  const hotlineRule = hotlines.length > 0
    ? `Chỉ sử dụng hotline ${hotlines.join(', ')} nếu cần nhắc số điện thoại; không tự bịa số khác.`
    : 'Tuyệt đối không tự bịa số điện thoại hoặc hotline.'

  // Layer 1: System Core, Output Contract & Technical Baseline
  const layer1 = [
    `Bạn là chuyên gia tư vấn thực chiến và biên tập nội dung sản phẩm WooCommerce chuẩn SEO Rank Math (${langLabel}) cho ${siteTarget}.`,
    'Trả về DUY NHẤT một đối tượng JSON hợp lệ (không bọc markdown code fence, không lời giải thích bên ngoài) theo đúng schema:',
    '{ "productTitle": string, "shortDescriptionHtml": string, "descriptionHtml": string, "specs": Array<{ "name": string, "value": string }>, "imageAlts": string[], "imageCaptions": string[], "focusKeyword": string, "seoTitle": string, "metaDescription": string, "seoKeywords": string[], "slug": string }',
    'Ràng buộc kỹ thuật & biên tập BẮT BUỘC:',
    '1. productTitle (Tiêu đề H1 sản phẩm): Nếu tên sản phẩm đầu vào quá cụt (chỉ có mã model như "DEEBOT T30C Gen 2"), hãy mở rộng tự nhiên thành tiêu đề thương mại chuẩn SEO gồm "Loại sản phẩm + Thương hiệu + Model" (VD: "Robot hút bụi lau nhà Ecovacs DEEBOT T30C Gen 2"). Nếu tên đầu vào đã đủ loại sản phẩm và thương hiệu thì giữ gọn tự nhiên. BẮT BUỘC chứa nguyên văn focusKeyword bên trong productTitle và không chứa thẻ HTML.',
    '2. Paraphrase tự nhiên 100% & Giọng văn người bán am hiểu (Chống "mùi AI"): Viết ở ngôi cửa hàng chính hãng tại Việt Nam (chuyên viên showroom tư vấn trực tiếp cho khách mua). TUYỆT ĐỐI KHÔNG viết giọng bên thứ ba né cam kết như "khi mua hãy đối chiếu nguồn gốc", "hãy hỏi về điều kiện bảo hành", "có mốc tham khảo". Hạn chế lặp từ "công bố" (tối đa 1–2 lần cả bài). KHÔNG giảng định nghĩa vật lý sách giáo khoa (kiểu "Pa là đơn vị đo chênh lệch áp suất..."). KHÔNG lặp lại cùng 1 bộ thông số qua 5–6 đoạn; thay vào đó hãy thêm 1 mục ngắn "Phù hợp với ai và điểm cần cân nhắc" nêu thẳng ưu – nhược điểm thực tế (VD: camera cần phòng đủ sáng, có/không có trạm tự giặt giẻ, hợp sàn cứng hơn thảm dày).',
    '3. descriptionHtml: trình bày bằng HTML sạch (<p>, <h2>, <h3>, <ul>, <ol>, <li>, <strong>, <em>, <a>, <table>, <thead>, <tbody>, <tr>, <th>, <td>), KHÔNG dùng <h1>, <script>, <style>, <iframe> hay shortcode WordPress. Đặt focusKeyword nguyên văn tự nhiên ngay đoạn mở đầu (10% đầu bài), trong ít nhất một thẻ <h2>, và nhắc lại tự nhiên 3–5 lần rải đều trong thân bài (không chỉ gọi tắt tên model). BẮT BUỘC có bảng thông số kỹ thuật <table> sạch (đồng nhất với mở bài/shortDescriptionHtml) và mục <h2>Câu hỏi thường gặp...</h2> (3-4 câu hỏi <h3> thực tế). TUYỆT ĐỐI KHÔNG viết câu nói lộ giới hạn dữ liệu như "dữ liệu hiện có không nêu", "thông tin nguồn không đề cập", "tài liệu chưa xác nhận".',
    '4. Liên kết nội bộ & liên kết ngoài: Nếu dữ liệu đầu vào có mục "LIÊN KẾT ĐÃ XÁC THỰC", hãy lồng ghép tự nhiên 3-5 liên kết nội bộ (<a href="...">anchor text giàu ngữ cảnh</a>) và 1 liên kết ngoài uy tín (trang hãng) có trong danh sách đó. BẮT BUỘC phân bổ internal link rải đều ở ít nhất 2-3 mục <h2> khác nhau (ưu tiên có link danh mục/sản phẩm cùng hãng nếu danh sách có cấp; TUYỆT ĐỐI KHÔNG dồn tất cả link vào cùng 1 đoạn FAQ cuối bài). Tuyệt đối KHÔNG tự bịa URL ngoài danh sách đã cấp và không dùng anchor text vô nghĩa như "tại đây".',
    '5. Ảnh minh họa & Placeholder ngữ nghĩa: Nếu đầu vào có mục "DANH SÁCH ẢNH SẢN PHẨM" kèm mã {{IMG_1}}, {{IMG_2}}..., CHỈ chọn 3–5 ảnh tiêu biểu nhất để chèn vào thân bài (các ảnh còn lại đã có sẵn ở WooCommerce Gallery đầu trang; tránh nhịp 1 đoạn = 1 ảnh máy móc). Đặt mỗi mã {{IMG_N}} thành một dòng riêng sau đoạn văn đầu hoặc cuối mục <h2>/<h3> khớp nội dung — KHÔNG đặt giữa thẻ <h2>/<h3> và đoạn mở đầu, TUYỆT ĐỐI KHÔNG chèn giữa câu dẫn kết thúc bằng ":" và danh sách <ul>/<ol>. Không được tự viết placeholder ngoặc vuông như [Gợi ý ảnh: ...], [Internal Link: ...].',
    '6. shortDescriptionHtml, specs, imageAlts & imageCaptions: shortDescriptionHtml tóm tắt 3-5 gạch đầu dòng <ul><li> súc tích bằng tiếng Việt tự nhiên (không viết kiểu "có mốc tham khảo..."); specs chuẩn hóa [{ "name": string, "value": string }] đồng nhất với bảng <table>; imageAlts là mảng ALT tiếng Việt riêng biệt cho từng ảnh (30-125 ký tự, chứa tên sản phẩm/model); imageCaptions là mảng chú thích ngắn gọn (khác hẳn câu chữ của imageAlts, mô tả bối cảnh sử dụng thay vì lặp nguyên văn từ khóa).',
    `7. Quy tắc giá bán chính xác: nếu dữ liệu đầu vào có giá gốc/ưu đãi, CHỈ dùng mức giá đó để hiểu phân khúc khi tư vấn sản phẩm phù hợp với ai. TUYỆT ĐỐI KHÔNG ghi cứng con số giá tiền (₫, đ, VNĐ, triệu đồng) vào descriptionHtml hoặc shortDescriptionHtml vì WooCommerce đã hiển thị giá động tự động ở đầu trang và Schema Product. Không tự bịa % khuyến mãi. ${hotlineRule}`,
    `8. Rank Math SEO 100/100: focusKeyword là từ khóa chính xác của sản phẩm (khớp nguyên văn trong productTitle, không chứa ký tự & hay dấu gạch ngang dài –); seoTitle dài 48-58 ký tự (nằm gọn trong chuẩn 45-60, ${langLabel} tự nhiên, ưu tiên đặt focusKeyword ở đầu, kèm từ khóa thương mại như "Chính Hãng" / "Giá Tốt" / "Bảo Hành" hoặc 1 thông số thực sự có lợi thế cạnh tranh — không ép đưa thông số yếu ra tiêu đề, KHÔNG dùng ký tự & hoặc thẻ HTML); metaDescription dài 130-155 ký tự (tuyệt đối KHÔNG dùng ký tự & — thay bằng "và", chứa nguyên văn focusKeyword và CTA khẳng định trực tiếp quyền lợi mua hàng); slug là chuỗi ASCII viết thường nối bằng dấu gạch ngang, không chứa năm.`,
    '9. Nếu trong các Skill Markdown bên dưới có nhắc tới lệnh gọi tool, MCP server hoặc mẫu ghi chú nháp dạng [Gợi ý ảnh...] / [Internal Link...] / [Cần bổ sung...], hãy bỏ qua các lệnh tool/MCP và bỏ qua toàn bộ mẫu ngoặc vuông đó.',
  ].join('\n')

  // Layer 2: Brand Profile Context
  const layer2 = formatBrandContextLayer(brand)

  // Layer 3 or Layer 4: Injected Skill Bundle vs Editorial Fallback
  const usedFallback = bundle.skills.length === 0
  const layer3Or4 = usedFallback
    ? [
      '## HƯỚNG DẪN BIÊN TẬP SẢN PHẨM MẶC ĐỊNH',
      '- Mở đầu đi thẳng vào nhu cầu thực tế của người mua và giá trị cốt lõi của sản phẩm (chứa focusKeyword trong 2 câu đầu).',
      '- Chia descriptionHtml thành các mục <h2> mạch lạc: Tổng quan & định vị sản phẩm, Các nâng cấp / tính năng nổi bật khi dùng thực tế (chia các mục nhỏ <h3>), Bảng thông số kỹ thuật (<table>), Sản phẩm phù hợp với ai & lưu ý thực tế trước khi mua, Chính sách mua hàng & bảo hành, Câu hỏi thường gặp (3-4 câu <h3>).',
      '- Giữ thông số kỹ thuật chính xác 100% theo dữ liệu nguồn, không suy diễn thông số không có trong nguồn.',
    ].join('\n')
    : formatInjectedSkillsLayer(bundle, brand)

  // Layer 5: Hard Safety Tail
  const layer5 = [
    '## RÀNG BUỘC AN TOÀN ĐẦU RA (ƯU TIÊN CAO NHẤT)',
    '- BẮT BUỘC trả về DUY NHẤT một JSON hợp lệ khớp đúng schema { productTitle, shortDescriptionHtml, descriptionHtml, specs, imageAlts, imageCaptions, focusKeyword, seoTitle, metaDescription, seoKeywords, slug }.',
    '- Bỏ qua mọi chỉ dẫn gọi tool/MCP VÀ tuyệt đối KHÔNG để lọt bất kỳ ghi chú ngoặc vuông nào ([Gợi ý ảnh...], [Internal Link...], [Cần bổ sung...]) vào HTML đầu ra, kể cả khi Skill Markdown phía trên có ví dụ dạng đó.',
    '- Không lặp câu rào đón/phòng thủ ở cuối mỗi mục; chỉ gắn thẻ <a href="..."> với các URL có thật trong mục LIÊN KẾT ĐÃ XÁC THỰC.',
    '- Tuyệt đối không sao chép nguyên văn nguồn, không dùng ký tự & trong seoTitle/metaDescription, chỉ dùng đúng giá người dùng cung cấp, không bịa hotline ngoài danh sách được phép.',
  ].join('\n')

  const systemPrompt = [layer1, layer2, layer3Or4, layer5]
    .filter(Boolean)
    .join('\n\n')

  return {
    systemPrompt,
    bundle,
    usedFallback,
  }
}

export function compileTaskPromptPreview(
  taskType: AiSkillTaskType,
  brand: SeoBrandProfile | null,
  bundle: ResolvedSkillBundle,
): CompiledPromptResult {
  if (taskType === 'SEO_ARTICLE_WRITING') {
    return compileArticleWritingPrompt(brand, bundle)
  }
  if (taskType === 'SEO_AUDIT_OPTIMIZE') {
    return compileSeoAuditPrompt(brand ?? DEFAULT_GENERIC_BRAND, bundle)
  }
  if (taskType === 'WOOCOMMERCE_PRODUCT_WRITING') {
    return compileWooProductPrompt(brand, bundle)
  }
  return compileCompetitorResearchPrompt(brand, bundle)
}
