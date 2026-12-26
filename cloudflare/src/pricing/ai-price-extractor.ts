import { requestAiChatJson } from '../lib/ai-client'
import type { CloudflareEnv } from '../lib/types'
import { parseVndPrice } from '../products/pricing-parser'
import type { CompetitorPriceItem, VariantClassification } from './types'

export interface AiExtractedPagePrice {
  salePrice: number | null
  regularPrice: number | null
  inStock: boolean
  matchedTarget: boolean
  variantNote?: string
}

const VALID_CLASSIFICATIONS = new Set<VariantClassification>([
  'exact_match',
  'different_variant',
  'wrong_model',
  'accessory',
  'used_or_deposit',
  'foreign_store',
])

export async function extractPriceWithAiFromText(
  env: CloudflareEnv,
  params: {
    productName: string
    domain: string
    text: string
  },
): Promise<AiExtractedPagePrice | null> {
  if (!env.AI_API_KEY || !params.text.trim()) return null

  const { data } = await requestAiChatJson<{
    salePrice?: unknown
    regularPrice?: unknown
    inStock?: unknown
    matchedTarget?: unknown
    variantNote?: unknown
  }>(env, {
    systemPrompt:
      'Bạn là chuyên gia trích xuất giá sản phẩm thương mại điện tử Việt Nam. ' +
      'Đọc nội dung trang web và trích xuất đúng giá bán thực tế (salePrice) và giá niêm yết gốc nếu có (regularPrice) bằng số nguyên VNĐ. ' +
      'Nếu không có giá rõ ràng, trả salePrice: null. ' +
      'Bỏ qua giá trả góp/tháng, giá đặt cọc, giá phụ kiện rời. ' +
      'Đánh giá matchedTarget = true nếu trang này đúng là sản phẩm cần tìm (không phải phụ kiện hay model khác hẳn). ' +
      'Chỉ trả về JSON: {"salePrice":number|null,"regularPrice":number|null,"inStock":boolean,"matchedTarget":boolean,"variantNote":string}.',
    userContent: JSON.stringify({
      targetProduct: params.productName,
      domain: params.domain,
      pageText: params.text.slice(0, 5_500),
    }),
    defaultModel: 'gpt-4o-mini',
    temperature: 0,
    timeoutMs: 12_000,
    errorPrefix: 'AI HTML price extractor',
  })

  const rawSale = parseVndPrice(data?.salePrice)
  const rawRegular = parseVndPrice(data?.regularPrice)
  const salePrice =
    rawSale !== null && rawSale >= 100_000 && rawSale <= 500_000_000 ? rawSale : null
  const regularPrice =
    rawRegular !== null && rawRegular >= 100_000 && rawRegular <= 500_000_000 ? rawRegular : null

  return {
    salePrice,
    regularPrice,
    inStock: data?.inStock !== false,
    matchedTarget: data?.matchedTarget !== false,
    ...(typeof data?.variantNote === 'string' && data.variantNote.trim()
      ? { variantNote: data.variantNote.trim() }
      : {}),
  }
}

export async function verifyMarketPriceCandidatesWithAi(
  env: CloudflareEnv,
  params: {
    targetProduct: string
    referencePrice: number | null
    candidates: CompetitorPriceItem[]
  },
): Promise<Array<{ id: string; classification: VariantClassification; reason?: string }> | null> {
  if (!env.AI_API_KEY || params.candidates.length === 0) return null

  const { data } = await requestAiChatJson<{
    classifications?: Array<{ id?: string; classification?: string; reason?: string }>
    excluded?: Array<{ id?: string; reason?: string }>
  }>(env, {
    systemPrompt:
      'Bạn là chuyên gia đối chiếu giá sản phẩm thương mại điện tử Việt Nam. ' +
      'Phân loại từng ứng viên so với targetProduct thành MỘT trong các nhãn:\n' +
      '- "exact_match": đúng sản phẩm và phiên bản tiêu chuẩn tương đương (chấp nhận khác màu sắc đen/trắng).\n' +
      '- "different_variant": cùng model nhưng khác phiên bản quan trọng (VD: có/không có bộ cấp xả nước tự động "Auto Refill And Drain", bản nội địa vs quốc tế, combo đặc biệt).\n' +
      '- "wrong_model": sai model (VD: T90s vs T90, RR6 vs R6S, T30C đời cũ vs T30C Gen 2, T30C Prime/Max).\n' +
      '- "accessory": phụ kiện rời / linh kiện thay thế.\n' +
      '- "used_or_deposit": hàng cũ / trưng bày / đặt cọc / trả góp.\n' +
      '- "foreign_store": cửa hàng nước ngoài không bán tại Việt Nam.\n' +
      'Chỉ trả về JSON: {"classifications":[{"id":"shop-1","classification":"exact_match","reason":"lý do ngắn tiếng Việt nếu không phải exact_match"}]}.',
    userContent: JSON.stringify({
      targetProduct: params.targetProduct,
      referencePrice: params.referencePrice,
      candidates: params.candidates.map((item) => ({
        id: item.id,
        title: item.title,
        source: item.source,
        price: item.price,
      })),
    }),
    defaultModel: 'gpt-4o-mini',
    temperature: 0,
    timeoutMs: 15_000,
    errorPrefix: 'AI price verifier',
  })

  if (Array.isArray(data?.classifications)) {
    const results: Array<{ id: string; classification: VariantClassification; reason?: string }> = []
    for (const entry of data.classifications) {
      if (!entry?.id || typeof entry.classification !== 'string') continue
      const cls = entry.classification.trim() as VariantClassification
      if (!VALID_CLASSIFICATIONS.has(cls)) continue
      results.push({
        id: entry.id,
        classification: cls,
        ...(typeof entry.reason === 'string' && entry.reason.trim()
          ? { reason: entry.reason.trim() }
          : {}),
      })
    }
    return results
  }

  // Backward-compatibility if provider returns legacy { excluded: [...] }
  if (Array.isArray(data?.excluded)) {
    return data.excluded
      .filter((entry) => Boolean(entry?.id))
      .map((entry) => ({
        id: String(entry.id),
        classification: 'wrong_model' as const,
        ...(typeof entry.reason === 'string' && entry.reason.trim()
          ? { reason: entry.reason.trim() }
          : {}),
      }))
  }

  return null
}
