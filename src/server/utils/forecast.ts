/**
 * Forecast utils - تنبؤ نفاد المخزون وإعادة الطلب (Offline, deterministic)
 * @see docs/ai-features.md:2
 * لا يعتمد على Cloud/LLM - حسابات رياضية خالصة (moving average + velocity)
 * المراجع: src/server/modules/reports/reports.service.ts:1 (بيانات المبيعات), src/server/utils/fifo.ts:1 (تكلفة)
 *
 * مبادئ (بند 33 - صحة البيانات أولاً):
 * - read-only: لا يكتب DB, اقتراحات فقط
 * - deterministic: نفس المدخلات => نفس المخرجات (قابل للاختبار)
 * - cost=0, latency O(n) حيث n عدد المنتجات, بدون API خارجي
 * - متحفظ: لا يطلب توريد إن لم تكن هناك بيانات كافية
 */

/** متوسط متحرك بسيط */
export function movingAverage(values: number[], window = values.length): number {
  if (!values.length) return 0
  const w = Math.min(window, values.length)
  const slice = values.slice(-w)
  return slice.reduce((a, b) => a + b, 0) / w
}

/** متوسط متحرك أسي (EMA) — يعطي وزن أكبر للأيام الأخيرة */
export function exponentialMovingAverage(values: number[], alpha = 0.5): number {
  if (!values.length) return 0
  let ema = values[0]
  for (let i = 1; i < values.length; i++) {
    ema = alpha * values[i] + (1 - alpha) * ema
  }
  return ema
}

/** سرعة البيع اليومية = إجمالي مباع / عدد الأيام */
export function salesVelocity(totalSold: number, days: number): number {
  if (days <= 0) return 0
  return totalSold / days
}

/** أيام حتى نفاد المخزون */
export function daysUntilStockout(currentQty: number, velocity: number): number | null {
  if (velocity <= 0) return null // لا يمكن التنبؤ - مبيعات صفر
  if (currentQty <= 0) return 0
  return currentQty / velocity
}

/** تاريخ النفاد المتوقع */
export function predictedStockoutDate(currentQty: number, velocity: number, fromDate = new Date()): string | null {
  const days = daysUntilStockout(currentQty, velocity)
  if (days === null) return null
  const d = new Date(fromDate)
  d.setDate(d.getDate() + Math.floor(days))
  return d.toISOString().split('T')[0]
}

/** مستوى الثقة بناء على حجم العينة */
export function confidenceLevel(sampleDays: number, totalSold: number, velocity: number): 'high' | 'medium' | 'low' | 'none' {
  if (velocity <= 0 || totalSold === 0) return 'none'
  if (sampleDays >= 30 && totalSold >= 20) return 'high'
  if (sampleDays >= 14 && totalSold >= 10) return 'medium'
  return 'low'
}

/** درجة الركود = أيام منذ آخر بيع */
export function stagnationScore(daysSinceLastSale: number | null, quantity: number): 'stagnant' | 'slow' | 'active' | 'unknown' {
  if (quantity <= 0) return 'unknown'
  if (daysSinceLastSale === null) return 'stagnant' // لم يُبع أبداً ولديه مخزون
  if (daysSinceLastSale > 60) return 'stagnant'
  if (daysSinceLastSale > 30) return 'slow'
  return 'active'
}

/** تصنيف ABC حسب الإيراد */
export function abcCategory(revenueSharePercent: number): 'A' | 'B' | 'C' {
  if (revenueSharePercent >= 70) return 'A' // top 70% revenue (عادة 20% منتجات)
  if (revenueSharePercent >= 20) return 'B'
  return 'C'
}

export interface ReorderParams {
  currentQty: number
  velocity: number // وحدة/يوم
  leadTimeDays: number // مهلة التوريد (افتراضي 7)
  safetyFactor: number // 0.5 = 50% safety
}
export interface ReorderSuggestion {
  reorderPoint: number
  safetyStock: number
  suggestedQty: number
  shouldReorder: boolean
  urgency: 'critical' | 'warning' | 'ok' | 'overstock'
  estimatedDaysLeft: number | null
}

/**
 * اقتراح إعادة الطلب
 * reorderPoint = velocity * leadTime + safetyStock
 * safetyStock = velocity * leadTime * safetyFactor
 * shouldReorder = currentQty <= reorderPoint
 * suggestedQty = ceil(reorderPoint * 1.5 - currentQty) أو velocity*leadTime*2 كحد أدنى
 */
export function reorderSuggestion(params: ReorderParams): ReorderSuggestion {
  const { currentQty, velocity, leadTimeDays, safetyFactor } = params
  if (velocity <= 0) {
    // بدون سرعة بيع: نعتمد حد أدنى فقط
    return {
      reorderPoint: 0,
      safetyStock: 0,
      suggestedQty: 0,
      shouldReorder: currentQty <= 0,
      urgency: currentQty <= 0 ? 'critical' : 'ok',
      estimatedDaysLeft: null,
    }
  }
  const safetyStock = Math.ceil(velocity * leadTimeDays * safetyFactor)
  const reorderPoint = Math.ceil(velocity * leadTimeDays + safetyStock)
  const shouldReorder = currentQty <= reorderPoint
  // كمية مقترحة: نستهدف تغطية leadTime*2 + safety
  const targetCover = Math.ceil(velocity * leadTimeDays * 2 + safetyStock)
  const suggestedQty = shouldReorder ? Math.max(1, targetCover - currentQty) : 0
  const daysLeft = daysUntilStockout(currentQty, velocity)

  let urgency: ReorderSuggestion['urgency'] = 'ok'
  if (shouldReorder) {
    if (daysLeft !== null && daysLeft <= 3) urgency = 'critical'
    else if (daysLeft !== null && daysLeft <= 7) urgency = 'warning'
    else urgency = 'warning'
  } else if (daysLeft !== null && daysLeft > leadTimeDays * 3) {
    urgency = 'overstock'
  }

  return { reorderPoint, safetyStock, suggestedQty, shouldReorder, urgency, estimatedDaysLeft: daysLeft }
}

/** تطبيع velocity بالاعتماد على عدة نوافذ */
export function blendedVelocity(velocity7d: number, velocity30d: number): number {
  // 70% وزن لـ 7 أيام الأخيرة + 30% لـ 30 يوم
  if (velocity7d === 0 && velocity30d === 0) return 0
  if (velocity30d === 0) return velocity7d
  if (velocity7d === 0) return velocity30d * 0.5 // تخفيض إن لم يبع أخيراً
  return velocity7d * 0.7 + velocity30d * 0.3
}

/** واجهة تنبؤ كاملة لمنتج واحد */
export interface ProductForecast {
  productId: number
  productName: string
  quantity: number
  minQuantity: number
  velocity: number // /يوم
  velocity7d: number
  velocity30d: number
  blendedVelocity: number
  daysUntilStockout: number | null
  predictedDate: string | null
  confidence: 'high' | 'medium' | 'low' | 'none'
  reorder: ReorderSuggestion
  stagnation: 'stagnant' | 'slow' | 'active' | 'unknown'
  daysSinceLastSale: number | null
  totalSold30d: number
  totalRevenue30d: number
}
