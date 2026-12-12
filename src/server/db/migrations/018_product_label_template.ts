import type { Knex } from 'knex'

/**
 * Migration 018 — قالب ملصق خاص بكل منتج.
 *
 * - label_template: قالب الملصق (JSON) المخصص لهذا المنتج، أو NULL للوراثة
 *   من القالب العام المحفوظ في الإعدادات (label_template).
 * - منتج جديد بلا قيمة = يستخدم القالب العام تلقائياً، فلا يتغير سلوك الأصناف القائمة.
 *
 * العمود اختياري ولا يؤثر على أي بيانات قائمة، ولا يُضمَّن في قائمة المنتجات
 * (LIST) لأنه قد يبلغ عدة كيلوبايتات لكل صف؛ يُقرأ عند الحاجة فقط.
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
  if (!(await has('label_template'))) {
    await knex.raw('ALTER TABLE `products` ADD COLUMN `label_template` MEDIUMTEXT NULL AFTER `old_price`')
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE `products` DROP COLUMN `label_template`').catch(() => {})
}
