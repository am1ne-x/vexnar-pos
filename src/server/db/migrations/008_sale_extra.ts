import type { Knex } from 'knex'

/**
 * Migration 008 - مبلغ إضافي على الفاتورة (مثال: توصيل/خدمات باسم مخصص)
 * - sales.extra_label / sales.extra_amount: يُضاف فوق الإجمالي بعد الخصم
 * - held_sales: نفس العمودين لحفظ المبلغ عند التعليق واسترجاعه
 */
export async function up(knex: Knex): Promise<void> {
  const has = async (table: string, col: string): Promise<boolean> => {
    const rows = (await knex.raw(
      'SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [table, col]
    )) as unknown as Array<{ c: number }>
    const list = Array.isArray(rows) ? rows : []
    return Number(list[0]?.c || 0) > 0
  }

  if (!(await has('sales', 'extra_label')))
    await knex.raw('ALTER TABLE `sales` ADD COLUMN `extra_label` VARCHAR(255) NULL AFTER `discount_amount`')
  if (!(await has('sales', 'extra_amount')))
    await knex.raw('ALTER TABLE `sales` ADD COLUMN `extra_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `extra_label`')
  await knex.raw('ALTER TABLE `sales` ADD CONSTRAINT chk_sales_extra CHECK (`extra_amount` >= 0)').catch(() => {})

  if (!(await has('held_sales', 'extra_label')))
    await knex.raw('ALTER TABLE `held_sales` ADD COLUMN `extra_label` VARCHAR(255) NULL AFTER `discount_value`')
  if (!(await has('held_sales', 'extra_amount')))
    await knex.raw('ALTER TABLE `held_sales` ADD COLUMN `extra_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `extra_label`')
  await knex.raw('ALTER TABLE `held_sales` ADD CONSTRAINT chk_held_extra CHECK (`extra_amount` >= 0)').catch(() => {})
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE `held_sales` DROP COLUMN `extra_amount`').catch(() => {})
  await knex.raw('ALTER TABLE `held_sales` DROP COLUMN `extra_label`').catch(() => {})
  await knex.raw('ALTER TABLE `sales` DROP COLUMN `extra_amount`').catch(() => {})
  await knex.raw('ALTER TABLE `sales` DROP COLUMN `extra_label`').catch(() => {})
}
