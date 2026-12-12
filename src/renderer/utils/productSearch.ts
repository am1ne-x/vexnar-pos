/**
 * مطابقة منتج بنص البحث — مستخدمة في صفحة المخزون وبطاقة الجرد.
 * تبحث في: الاسم + الباركود الأساسي + الباركودات الإضافية،
 * بدون حساسية لحالة الأحرف، وتتعامل مع القيم غير المعرّفة بأمان.
 */

export interface SearchableProduct {
  name?: unknown
  barcode?: unknown
  extra_barcodes?: unknown
}

/** تطبيع نص للمقارنة: تحويل لأحرف صغيرة وإزالة الفراغات الطرفية */
function normalize(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

/** الباركودات الإضافية قد تصل كمصفوفة أو كنص JSON — نحوّلها لمصفوفة نظيفة */
function extraCodes(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '')).filter(Boolean)
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed.map((v) => String(v ?? '')).filter(Boolean) : []
    } catch {
      return []
    }
  }
  return []
}

/**
 * هل يطابق المنتج نص البحث؟
 * البحث الفارغ يطابق كل المنتجات.
 */
export function productMatchesQuery(row: SearchableProduct, query: string): boolean {
  const q = normalize(query)
  if (!q) return true
  if (normalize(row.name).includes(q)) return true
  if (normalize(row.barcode).includes(q)) return true
  return extraCodes(row.extra_barcodes).some((code) => normalize(code).includes(q))
}
