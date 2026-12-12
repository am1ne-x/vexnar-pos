import * as service from './reports.service'
import { REPORTS_CACHE_TTL_MS, readReportsCache, reportsCacheKey, writeReportsCache } from './reports.cache'
import type { ReportQuery } from './reports.validation'

/**
 * كاش قصير لنتائج التقارير.
 *
 * التقارير تحليلية وليست لحظية، وفتح نافذة التقارير يطلق 8 تقارير (~50 استعلاماً).
 * كاش 20 ثانية يجعل التنقل بين التبويبات/إعادة الفتح فورياً، ويخفّف الضغط عن
 * قاعدة البيانات أثناء انشغال الكاشير في المبيعات.
 *
 * الكاش يُصفَّر تلقائياً بعد أي بيع/شراء/مرتجع/مصروف/تسوية مخزون، ويمكن تجاوزه
 * عبر `refresh=1` (زر «تحديث التقارير»).
 */
const TTL_MS = REPORTS_CACHE_TTL_MS

async function cached<T>(name: string, q: ReportQuery, run: () => Promise<T>): Promise<T> {
  const key = reportsCacheKey(name, q as unknown as Record<string, unknown>)
  if (Number((q as { refresh?: unknown }).refresh) !== 1) {
    const hit = readReportsCache<T>(key)
    if (hit !== undefined) return hit
  }
  const data = await run()
  writeReportsCache(key, data)
  return data
}

/** تصفير الكاش — يُستدعى بعد عمليات تغيّر الأرقام */
export { clearReportsCache } from './reports.cache'

export const salesReport = (q: ReportQuery) => cached('sales', q, () => service.salesReport(q))
export const purchasesReport = (q: ReportQuery) => cached('purchases', q, () => service.purchasesReport(q))
export const inventoryReport = (q: ReportQuery) => cached('inventory', q, () => service.inventoryReport(q))
export const profitReport = (q: ReportQuery) => cached('profit', q, () => service.profitReport(q))
export const productProfitReport = (q: ReportQuery) => cached('product-profit', q, () => service.productProfitReport(q))
export const expensesReport = (q: ReportQuery) => cached('expenses', q, () => service.expensesReport(q))
export const debtsReport = (q: ReportQuery) => cached('debts', q, () => service.debtsReport(q))
export const returnsReport = (q: ReportQuery) => cached('returns', q, () => service.returnsReport(q))

// التصدير لا يُخزَّن مؤقتاً (يُنتج ملفات) — نعيد تصديره للتوافق مع نقاط الاستدعاء
export const exportReport = service.exportReport
export const exportReportHtml = service.exportReportHtml
export const exportReportFile = service.exportReportFile
