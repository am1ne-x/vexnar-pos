import type { Knex } from 'knex'

/**
 * Migration 017 — بيانات إضافية تظهر على ملصق الباركود.
 *
 * - batch_number: رقم دفعة المنتج (اختياري) ليُطبع على الملصق.
 * - old_price: سعر قديم اختياري لطبعه مشطوباً مع شارة نسبة التخفيض.
 *
 * العمودان اختياريان ولا يؤثران على أي بيانات قائمة.
 */
export async function up(knex: Knex): Promise<void> {
  const has = async (col: string): Promise<boolean> => {
    const rows = (await knex.raw(
      "SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = ?",
      [col]
    )) as unknown as Array<{ c: number }>
    const list = Array.isArray(rows) ? rows : (rows as unknown as { rows?: Array<{ c: number }> })?.rows || []
    return Number(list[0]?.c || 0) > 0
  }
  if (!(await has('batch_number'))) {
    await knex.raw('ALTER TABLE `products` ADD COLUMN `batch_number` VARCHAR(50) NULL AFTER `expiry_date`')
  }
  if (!(await has('old_price'))) {
    await knex.raw('ALTER TABLE `products` ADD COLUMN `old_price` DECIMAL(12,2) NULL AFTER `sale_price`')
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const col of ['old_price', 'batch_number']) {
    await knex.raw(`ALTER TABLE \`products\` DROP COLUMN \`${col}\``).catch(() => {})
  }
}
