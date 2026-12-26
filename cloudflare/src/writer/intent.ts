export type ArticleIntent =
  | 'USED_BUYING'
  | 'COMPARISON'
  | 'LISTICLE'
  | 'TROUBLESHOOTING'
  | 'HOW_TO'
  | 'BUYING_GUIDE'
  | 'REVIEW'
  | 'EXPLAINER'

export interface ArticleIntentMeta {
  intent: ArticleIntent
  label: string
  allowHardcodedPrice: boolean
  includeSiblingAlternatives: boolean
  requireNumberInTitle: boolean
  isComparisonTitleOk: boolean
  groundingGuidance: string
}

function normalizeText(raw: string): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function classifyArticleIntent(keyword: string, brief = ''): ArticleIntent {
  const kw = normalizeText(keyword)
  const combined = normalizeText(`${keyword} ${brief}`)

  // Priority order matters: more specific intents first
  if (/\b(?:cu|da qua su dung|hang luot|may luot|second hand|2nd|thanh ly|cu gia re)\b/.test(combined)) {
    // Only treat as USED_BUYING if keyword itself mentions used OR brief explicitly centers on buying used
    if (
      /\b(?:cu|da qua su dung|may luot|second hand|2nd|thanh ly)\b/.test(kw) ||
      /\b(?:mua|dinh gia|kiem tra)\s+.*?\b(?:cu|da qua su dung)\b/.test(combined)
    ) {
      return 'USED_BUYING'
    }
  }

  if (/\b(?:so sanh|\bvs\b|khac gi|khac nhau|khac\b.*\bthe nao|nen chon\b.*\bhay\b|\bhay\b.*\bnen chon)\b/.test(combined)) {
    return 'COMPARISON'
  }

  if (/\b(?:top\s*\d+|danh sach|\d+\s*(?:loai|mau|may|cach|buoc|ly do|dieu|sai lam|meo))\b/.test(kw)) {
    return 'LISTICLE'
  }

  if (/\b(?:loi\b|khong\s+(?:chay|sac|hut|lau|ket noi|len nguon)|bi\s+loi|khac phuc|sua loi|nguyen nhan|cach sua|mat ket noi)\b/.test(combined)) {
    return 'TROUBLESHOOTING'
  }

  if (/\b(?:huong dan|cach\s+|quy trinh|cac buoc|thiet lap|cai dat|ve sinh|bao duong|su dung)\b/.test(combined)) {
    return 'HOW_TO'
  }

  if (/\b(?:kinh nghiem mua|tu van mua|co nen mua|chon mua|tieu chi chon|checklist mua|nen mua)\b/.test(combined)) {
    return 'BUYING_GUIDE'
  }

  if (/\b(?:danh gia|review|tren tay|trai nghiem|co tot khong)\b/.test(combined)) {
    return 'REVIEW'
  }

  return 'EXPLAINER'
}

export type StructuralBlueprintKey =
  | 'ANSWER_FIRST'
  | 'DIAGNOSTIC_TABLE'
  | 'SCENARIO_BASED'
  | 'MYTH_VS_FACT'
  | 'STEP_BY_STEP'

export interface StructuralBlueprint {
  key: StructuralBlueprintKey
  label: string
  instruction: string
}

export const STRUCTURAL_BLUEPRINTS: readonly StructuralBlueprint[] = [
  {
    key: 'ANSWER_FIRST',
    label: 'Trả lời trực diện trước, phân tích sau',
    instruction:
      'Mở bằng câu trả lời ngắn gọn ngay H2 #1, tiếp theo là các điều kiện/yếu tố ảnh hưởng thực tế và một bảng tóm tắt nhanh. KHÔNG chia bài theo khung "5 bước".',
  },
  {
    key: 'DIAGNOSTIC_TABLE',
    label: 'Bảng đối chiếu triệu chứng / tiêu chí → cách xử lý',
    instruction:
      'Ưu tiên trình bày bằng bảng đối chiếu tình huống/nguyên nhân/cách xử lý rõ ràng, kèm phân tích ngắn từng điểm đáng lưu ý. Không dùng công thức tiêu đề ": 5 bước".',
  },
  {
    key: 'SCENARIO_BASED',
    label: 'Phân tích theo kịch bản sử dụng thực tế',
    instruction:
      'Tổ chức các mục H2/H3 theo 2–3 kịch bản đời sống cụ thể (VD: phòng nhỏ / nhà đông người / lịch chạy đêm...) thay vì liệt kê "Bước 1..5".',
  },
  {
    key: 'MYTH_VS_FACT',
    label: 'Đính chính hiểu lầm phổ biến trước khi chốt lời khuyên',
    instruction:
      'Mở bằng 3–4 hiểu lầm thường gặp (kiểu "Nhiều người nghĩ... nhưng thực tế..."), sau đó chốt khuyến nghị thực tế ngắn gọn. Không dùng công thức tiêu đề ": 5 bước".',
  },
  {
    key: 'STEP_BY_STEP',
    label: 'Quy trình thực hiện từng bước gọn nhẹ',
    instruction:
      'Dùng cấu trúc từng bước (3–4 hoặc 5–6 bước tùy độ phức tạp thật của vấn đề, tách <h3> nếu dài). Ưu tiên tiêu đề ngắn gọn nêu kết quả đạt được.',
  },
] as const

export function selectStructuralBlueprint(
  draftId: number,
  intent: ArticleIntent,
): StructuralBlueprint {
  if (intent === 'COMPARISON' || intent === 'REVIEW') {
    const pool = [STRUCTURAL_BLUEPRINTS[0], STRUCTURAL_BLUEPRINTS[2], STRUCTURAL_BLUEPRINTS[3]]
    return pool[Math.abs(draftId) % pool.length]
  }
  return STRUCTURAL_BLUEPRINTS[Math.abs(draftId) % STRUCTURAL_BLUEPRINTS.length]
}

export function getArticleIntentMeta(intent: ArticleIntent): ArticleIntentMeta {
  switch (intent) {
    case 'USED_BUYING':
      return {
        intent,
        label: 'Tư vấn mua máy cũ',
        allowHardcodedPrice: true,
        includeSiblingAlternatives: true,
        requireNumberInTitle: false,
        isComparisonTitleOk: false,
        groundingGuidance:
          'Bài thuộc nhóm TƯ VẤN MUA MÁY CŨ: dùng thông số và giá máy mới để đối chiếu hợp lý với chi phí thay linh kiện/rủi ro của máy đã qua sử dụng; ghi chú rõ giá máy mới mang tính tham khảo tại thời điểm viết.',
      }
    case 'COMPARISON':
      return {
        intent,
        label: 'So sánh sản phẩm / công nghệ',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: true,
        requireNumberInTitle: false,
        isComparisonTitleOk: true,
        groundingGuidance:
          'Bài thuộc nhóm SO SÁNH: chỉ dùng thông số kỹ thuật và phân khúc để đối chiếu trực tiếp hai phương án đúng theo chủ đề. KHÔNG ghi cứng con số giá tiền VNĐ (để bài luôn bền vững khi shop đổi giá) và KHÔNG tự ý mở thêm mục tư vấn mua máy cũ nếu từ khóa/brief không yêu cầu.',
      }
    case 'LISTICLE':
      return {
        intent,
        label: 'Danh sách / Top lựa chọn',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: true,
        requireNumberInTitle: true,
        isComparisonTitleOk: false,
        groundingGuidance:
          'Bài thuộc nhóm DANH SÁCH: dùng thông số thật để phân biệt rõ từng lựa chọn theo nhu cầu. KHÔNG ghi cứng con số giá tiền VNĐ.',
      }
    case 'TROUBLESHOOTING':
      return {
        intent,
        label: 'Chẩn đoán & khắc phục lỗi',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: false,
        requireNumberInTitle: false,
        isComparisonTitleOk: false,
        groundingGuidance:
          'Bài thuộc nhóm KHẮC PHỤC LỖI: chỉ dùng thông số liên quan đến vận hành/cảm biến/bảo trì; KHÔNG bàn sang giá bán hay mua máy cũ.',
      }
    case 'HOW_TO':
      return {
        intent,
        label: 'Hướng dẫn sử dụng / thực hiện',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: false,
        requireNumberInTitle: false,
        isComparisonTitleOk: false,
        groundingGuidance:
          'Bài thuộc nhóm HƯỚNG DẪN: chỉ dùng thông số kỹ thuật cần thiết để minh họa thao tác đúng; KHÔNG ghi cứng giá bán hay bàn sang mua máy cũ.',
      }
    case 'BUYING_GUIDE':
      return {
        intent,
        label: 'Kinh nghiệm chọn mua',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: true,
        requireNumberInTitle: false,
        isComparisonTitleOk: true,
        groundingGuidance:
          'Bài thuộc nhóm CHỌN MUA: dùng thông số và phân khúc ngân sách (tầm trung/cao cấp) để tư vấn tiêu chí chọn đúng nhu cầu. KHÔNG ghi cứng con số giá tiền VNĐ lẻ và KHÔNG mở mục máy cũ trừ khi từ khóa yêu cầu.',
      }
    case 'REVIEW':
      return {
        intent,
        label: 'Đánh giá sản phẩm',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: true,
        requireNumberInTitle: false,
        isComparisonTitleOk: false,
        groundingGuidance:
          'Bài thuộc nhóm ĐÁNH GIÁ: dùng thông số thật để phân tích ưu – nhược điểm thực tế và ai nên chọn. KHÔNG ghi cứng giá bán VNĐ lẻ và KHÔNG mở mục máy cũ nếu từ khóa không yêu cầu.',
      }
    case 'EXPLAINER':
    default:
      return {
        intent: 'EXPLAINER',
        label: 'Giải thích kiến thức / tính năng',
        allowHardcodedPrice: false,
        includeSiblingAlternatives: true,
        requireNumberInTitle: false,
        isComparisonTitleOk: false,
        groundingGuidance:
          'Bài thuộc nhóm GIẢI THÍCH: tập trung trả lời trực diện câu hỏi cốt lõi của từ khóa bằng thông số kỹ thuật liên quan. KHÔNG ghi cứng con số giá tiền VNĐ và KHÔNG tự ý lan sang chủ đề giá bán hay mua máy cũ.',
      }
  }
}

export function formatBudgetSegment(rawPrice: string): string {
  const numeric = Number(String(rawPrice ?? '').replace(/[^\d]/g, ''))
  if (!Number.isFinite(numeric) || numeric <= 0) return ''
  if (numeric < 4_000_000) return 'phân khúc phổ thông (dưới 4 triệu)'
  if (numeric < 8_000_000) return 'phân khúc tầm trung (4–8 triệu)'
  if (numeric < 15_000_000) return 'phân khúc cận cao cấp (8–15 triệu)'
  return 'phân khúc cao cấp (trên 15 triệu)'
}
