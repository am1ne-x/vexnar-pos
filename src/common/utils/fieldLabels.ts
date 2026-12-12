/**
 * أسماء عربية مختصرة لحقول النماذج — تُستخدم في رسائل فشل التحقق
 * حتى يظهر للمستخدم اسم الحقل بدل اسمه التقني (sale_price …).
 */
const FIELD_LABELS: Record<string, string> = {
  name: 'الاسم',
  brand: 'الماركة',
  model: 'الموديل',
  description: 'الوصف',
  notes: 'ملاحظات',
  location: 'الموقع',
  storage_location: 'موقع التخزين',
  image_path: 'الصورة',
  barcode: 'الباركود',
  extra_barcodes: 'الباركودات الإضافية',
  internal_code: 'الكود الداخلي',
  category_id: 'الفئة',
  unit: 'الوحدة',
  product_type: 'نوع المنتج',
  purchase_price: 'سعر الشراء',
  sale_price: 'سعر البيع',
  pack_size: 'عدد الحبات في العلبة',
  piece_price: 'سعر بيع الحبة',
  quantity: 'الكمية',
  min_quantity: 'حد التنبيه',
  expiry_date: 'تاريخ الانتهاء',
  batch_number: 'رقم الدفعة',
  old_price: 'السعر القديم',
  supplier_id: 'المورد',
}

/** اسم عربي لحقل من مساره، أو المسار التقني إن لم يكن معروفاً */
export function fieldLabel(path: Array<string | number> | undefined): string {
  const key = Array.isArray(path) ? path.filter((p) => p !== '' && p != null).join('.') : ''
  if (!key) return 'البيانات'
  const root = key.split('.')[0]
  return FIELD_LABELS[root] || key
}

/** يجمع تفاصيل فشل Zod في سطر عربي واضح: «الحقل: السبب» */
export function describeValidationIssues(
  issues: Array<{ path?: Array<string | number>; message?: string }> | undefined
): string {
  if (!Array.isArray(issues) || issues.length === 0) return ''
  const seen = new Set<string>()
  const parts: string[] = []
  for (const issue of issues) {
    const msg = String(issue.message || '').trim()
    if (!msg) continue
    const line = `${fieldLabel(issue.path)}: ${msg}`
    if (seen.has(line)) continue
    seen.add(line)
    parts.push(line)
  }
  return parts.join('؛ ')
}
