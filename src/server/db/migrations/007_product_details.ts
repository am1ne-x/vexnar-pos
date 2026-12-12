import type { Knex } from 'knex'

/**
 * Migration 007 - تفاصيل المنتج الإضافية (نافذة إضافة منتج الجديدة)
 * أعمدة اختيارية: العلامة التجارية، النوع/الموديل، الوصف، الملاحظات، مكان التخزين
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
  if (!(await has('brand'))) await knex.raw('ALTER TABLE `products` ADD COLUMN `brand` VARCHAR(100) NULL AFTER `name`')
  if (!(await has('model'))) await knex.raw('ALTER TABLE `products` ADD COLUMN `model` VARCHAR(100) NULL AFTER `brand`')
  if (!(await has('description'))) await knex.raw('ALTER TABLE `products` ADD COLUMN `description` TEXT NULL AFTER `model`')
  if (!(await has('notes'))) await knex.raw('ALTER TABLE `products` ADD COLUMN `notes` TEXT NULL AFTER `description`')
  if (!(await has('location'))) await knex.raw('ALTER TABLE `products` ADD COLUMN `location` VARCHAR(100) NULL AFTER `notes`')
}

export async function down(knex: Knex): Promise<void> {
  for (const col of ['location', 'notes', 'description', 'model', 'brand']) {
    await knex.raw(`ALTER TABLE \`products\` DROP COLUMN \`${col}\``).catch(() => {})
  }
}
