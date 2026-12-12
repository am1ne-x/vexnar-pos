import type { Knex } from 'knex'

/**
 * Migration 009 - مرتجع سريع بلا فاتورة
 * - returns.reference_id يصبح nullable: لتسجيل مرتجع قائم على اسم المنتج فقط
 * - الباقي كما هو: return_items + stock_batches + stock_movements تسجّل الحركة كاملة
 *
 * ملاحظة: reference_id عمود عادي (بلا مفتاح أجنبي) منذ 004_sales، فالتعديل آمن.
 */
/** knex مع mysql2 قد يُرجع الوسيط [rows, fields] — نستخرج الصف الأول بأمان */
function firstRow(res: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(res) || res.length === 0) return undefined
  const head: unknown = res[0]
  return (Array.isArray(head) ? head[0] : head) as Record<string, unknown> | undefined
}

export async function up(knex: Knex): Promise<void> {
  const row = firstRow(await knex.raw(
    'SELECT IS_NULLABLE AS nullable FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    ['returns', 'reference_id']
  ))
  if (String(row?.nullable || '').toUpperCase() === 'YES') return

  await knex.raw('ALTER TABLE `returns` MODIFY COLUMN `reference_id` INT UNSIGNED NULL')
}

export async function down(knex: Knex): Promise<void> {
  // لا يمكن إعادة القيد NOT NULL وجود أسطر بلا مرجع — نحذفها أولاً (down يعني التراجع)
  await knex('returns').whereNull('reference_id').del()
  await knex.raw('ALTER TABLE `returns` MODIFY COLUMN `reference_id` INT UNSIGNED NOT NULL')
}
