/**
 * مخزن كاش التقارير — منفصل عن reports.cached حتى تستطيع خدمات
 * المبيعات/المشتريات/المرتجعات/المصاريف/المخزون إبطال الكاش بعد أي عملية
 * تغيّر الأرقام، دون استيراد دورة (circular) مع reports.service.
 */
export const REPORTS_CACHE_TTL_MS = 20_000
const MAX_ENTRIES = 80

const cache = new Map<string, { at: number; data: unknown }>()

export function reportsCacheKey(name: string, q: Record<string, unknown>): string {
  return [
    name,
    q.from || '',
    q.to || '',
    q.customer_id ?? '',
    q.supplier_id ?? '',
    q.category_id ?? '',
    q.product_id ?? '',
    q.groupBy || '',
  ].join('|')
}

export function readReportsCache<T>(key: string): T | undefined {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < REPORTS_CACHE_TTL_MS) return hit.data as T
  return undefined
}

export function writeReportsCache(key: string, data: unknown): void {
  if (cache.size >= MAX_ENTRIES) cache.clear()
  cache.set(key, { at: Date.now(), data })
}

/** تصفير الكاش — يُستدعى بعد أي عملية تغيّر أرقام التقارير */
export function clearReportsCache(): void {
  cache.clear()
}
