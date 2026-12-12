import type { Knex } from 'knex'

/**
 * توليد رقم فاتورة متسلسل بلا فجوات
 * @see docs/architecture.md:6.1 - nextInvoiceNumber
 * صيغة: INV-YYYY-00001 / PUR-YYYY-00001
 * يستخدم قفل FOR UPDATE داخل transaction لمنع التكرار مع التزامن
 */

export type InvoiceType = 'sale' | 'purchase'

function prefixFor(type: InvoiceType): string {
  return type === 'sale' ? 'INV' : 'PUR'
}

/**
 * توليد الرقم التالي - يجب استدعاؤها داخل transaction
 * @param trx - Knex transaction
 * @param type - نوع الفاتورة
 * @returns رقم فاتورة مثل INV-2026-00001
 */
export async function nextInvoiceNumber(
  trx: Knex.Transaction,
  type: InvoiceType
): Promise<string> {
  const year = new Date().getFullYear()

  // محاولة استخدام جدول invoice_counter مع قفل
  // SELECT ... FOR UPDATE
  const row = await trx('invoice_counter')
    .where({ type })
    .forUpdate()
    .first()

  if (row) {
    // إن تغيرت السنة نصفر العداد
    let nextVal: number = row.next_val
    let curYear: number = row.year
    if (curYear !== year) {
      nextVal = 1
      curYear = year
    }
    const invoiceNumber = `${prefixFor(type)}-${curYear}-${String(nextVal).padStart(5, '0')}`

    await trx('invoice_counter')
      .where({ type })
      .update({ next_val: nextVal + 1, year: curYear, updated_at: trx.fn.now() })

    return invoiceNumber
  }

  // fallback: إن لم يوجد جدول العداد (حالة قديمة) → احسب MAX
  // إصلاح SQL Injection (CWE-89): استخدام ?? لمعرفات الجداول/الأعمدة و ? للقيم فقط مع whitelist
  const allowed: Record<InvoiceType, { table: string; col: string }> = {
    sale: { table: 'sales', col: 'invoice_number' },
    purchase: { table: 'purchases', col: 'invoice_number' },
  }
  const { table, col } = allowed[type]
  const prefix = `${prefixFor(type)}-${year}-`
  const prefixLen = prefix.length
  // استخدام ?? لتعقيم المعرفات و ? للقيم - Knex يهربها
  const result = await trx.raw(
    'SELECT MAX(CAST(SUBSTRING(??, ?) AS UNSIGNED)) as maxNum FROM ?? WHERE ?? LIKE ? FOR UPDATE',
    [col, prefixLen + 1, table, col, `${prefix}%`]
  )
  const rows = (result as unknown as { 0: Array<{ maxNum: number | null }> })[0]
  const maxNum = rows?.[0]?.maxNum ?? 0
  const next = (maxNum || 0) + 1
  return `${prefix}${String(next).padStart(5, '0')}`
}

/**
 * بديل بدون transaction (للاختبار فقط) - لا يُستخدم في الإنتاج مع تزامن
 */
export async function nextInvoiceNumberSimple(
  db: Knex,
  type: InvoiceType
): Promise<string> {
  return db.transaction(async (trx) => nextInvoiceNumber(trx, type))
}
