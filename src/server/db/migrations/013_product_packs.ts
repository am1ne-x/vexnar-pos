import type { Knex } from 'knex'

/**
 * Migration 013 — بيع المنتجات بالعلبة والحبة (التجزئة)
 * - products.pack_size: عدد الحبات داخل العلبة (1 = ليس منتج علبة)
 * - products.piece_price: سعر بيع الحبة الواحدة
 *
 * ملاحظة مهمة: لمنتجات «العلبة» تُخزَّن الكمية في products.quantity / stock_batches
 * دائماً بالوحدة الصغرى (الحبة) كعدد صحيح، بينما purchase_price / sale_price
 * يبقيان سعر العلبة كاملة.
 */

function firstRow(res: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(res) || res.length === 0) return undefined
  const head: unknown = res[0]
  return (Array.isArray(head) ? head[0] : head) as Record<string, unknown> | undefined
}

async function hasColumn(knex: Knex, table: string, column: string): Promise<boolean> {
  const row = firstRow(await knex.raw(
    'SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, column]
  ))
  return Number(row?.c || 0) > 0
}

async function addColumn(knex: Knex, table: string, column: string, definition: string): Promise<void> {
  if (await hasColumn(knex, table, column)) return
  await knex.raw(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`)
}

export async function up(knex: Knex): Promise<void> {
  await knex.raw('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci')

  // 0) توسيع وحدة القياس لتشمل «علبة» (العمود ENUM من migration 001)
  await knex.raw("ALTER TABLE `products` MODIFY COLUMN `unit` ENUM('pcs','pack','kg','g','L','mL') NOT NULL DEFAULT 'pcs'")

  await addColumn(knex, 'products', 'pack_size', 'INT UNSIGNED NOT NULL DEFAULT 1 AFTER `unit`')
  await addColumn(knex, 'products', 'piece_price', 'DECIMAL(12,4) NULL AFTER `sale_price`')

  // ضمان سلامة القيم القديمة
  await knex.raw('UPDATE `products` SET `pack_size` = 1 WHERE `pack_size` IS NULL OR `pack_size` < 1')
}

export async function down(knex: Knex): Promise<void> {
  for (const col of ['piece_price', 'pack_size']) {
    if (await hasColumn(knex, 'products', col)) {
      await knex.raw(`ALTER TABLE \`products\` DROP COLUMN \`${col}\``)
    }
  }
}
