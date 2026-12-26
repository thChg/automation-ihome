import { describe, expect, it } from 'vitest'
import {
  classifyArticleIntent,
  formatBudgetSegment,
  getArticleIntentMeta,
  selectStructuralBlueprint,
} from '../src/writer/intent'

describe('classifyArticleIntent', () => {
  it('classifies camera 360 vs LiDAR comparison as COMPARISON (not USED_BUYING)', () => {
    const intent = classifyArticleIntent(
      'camera 360 Rapido R6S',
      'Camera 360 trên Rapido R6S khác LiDAR thế nào khi dọn nhà thiếu sáng?',
    )
    expect(intent).toBe('COMPARISON')
    const meta = getArticleIntentMeta(intent)
    expect(meta.allowHardcodedPrice).toBe(false)
    expect(meta.includeSiblingAlternatives).toBe(true)
    expect(meta.requireNumberInTitle).toBe(false)
  })

  it('classifies used buying keywords as USED_BUYING', () => {
    expect(classifyArticleIntent('mua Rapido R6S cũ')).toBe('USED_BUYING')
    expect(classifyArticleIntent('kinh nghiệm chọn robot hút bụi đã qua sử dụng')).toBe('USED_BUYING')
  })

  it('classifies listicle, troubleshooting, how-to, buying guide, review, and explainer', () => {
    expect(classifyArticleIntent('top 5 robot hút bụi lau nhà đáng mua')).toBe('LISTICLE')
    expect(classifyArticleIntent('robot hút bụi không sạc được')).toBe('TROUBLESHOOTING')
    expect(classifyArticleIntent('cách vệ sinh lọc HEPA robot hút bụi')).toBe('HOW_TO')
    expect(classifyArticleIntent('kinh nghiệm mua máy lọc không khí')).toBe('BUYING_GUIDE')
    expect(classifyArticleIntent('đánh giá Ecovacs Deebot T30C')).toBe('REVIEW')
    expect(classifyArticleIntent('công nghệ điều hướng vSLAM')).toBe('EXPLAINER')
  })
})

describe('formatBudgetSegment', () => {
  it('maps raw VND prices to evergreen budget tiers', () => {
    expect(formatBudgetSegment('2900000')).toContain('phổ thông')
    expect(formatBudgetSegment('5490000')).toContain('tầm trung')
    expect(formatBudgetSegment('9676000')).toContain('cận cao cấp')
    expect(formatBudgetSegment('22000000')).toContain('cao cấp')
    expect(formatBudgetSegment('')).toBe('')
  })
})

describe('selectStructuralBlueprint', () => {
  it('rotates across distinct structural blueprints for consecutive draft IDs', () => {
    const keys = [1, 2, 3, 4, 5].map((id) => selectStructuralBlueprint(id, 'HOW_TO').key)
    expect(new Set(keys).size).toBe(5)
  })
})
