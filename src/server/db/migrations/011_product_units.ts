import type { Knex } from 'knex'

/**
 * Migration 011 - وحدات البيع المتعددة + دقة التكلفة
 * - products.product_type: simple | packaged | weighted
 * - product_units: علبة/كرتونة/... لكل منتج مع معامل التحويل إلى الوحدة الأساسية
 * - حقول entered_* لحفظ ما أدخله المستخدم (كرتونة/غرام) مع الكمية الأساسية
 * - return_items.sale_item_id لتمييز بند البيع (علبة مقابل كرتونة)
 * - توسيع أسعار التكلفة إلى 4 منازل لتجنب أخطاء تقريب الكرتونة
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

async function hasTable(knex: Knex, table: string): Promise<boolean> {
  const row = firstRow(await knex.raw(
    'SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table]
  ))
  return Number(row?.c || 0) > 0
}

async function addColumn(knex: Knex, table: string, column: string, definition: string): Promise<void> {
  if (await hasColumn(knex, table, column)) return
  await knex.raw(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`)
}

export async function up(knex: Knex): Promise<void> {
  await knex.raw("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci")

  // 1) نوع المنتج
  await addColumn(knex, 'products', 'product_type', "ENUM('simple','packaged','weighted') NOT NULL DEFAULT 'simple' AFTER `unit`")
  await knex.raw("UPDATE `products` SET `product_type` = 'weighted' WHERE `unit` IN ('kg','g','L','mL') AND `product_type` = 'simple'")

  // 2) جدول وحدات المنتج
  if (!(await hasTable(knex, 'product_units'))) {
    await knex.schema.createTable('product_units', (t) => {
      t.increments('id').unsigned().primary()
      t.integer('product_id').unsigned().notNullable()
        .references('id').inTable('products').onDelete('CASCADE').onUpdate('CASCADE')
      t.string('name', 50).notNullable()
      t.decimal('factor', 12, 4).notNullable().defaultTo(1)
      t.string('barcode', 50).nullable().unique()
      t.decimal('sale_price', 12, 2).notNullable().defaultTo(0)
      t.decimal('purchase_price', 12, 4).nullable()
      t.boolean('is_default_purchase').notNullable().defaultTo(false)
      t.boolean('is_default_sale').notNullable().defaultTo(false)
      t.integer('sort_order').notNullable().defaultTo(0)
      t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
      t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
      t.timestamp('deleted_at').nullable()
      t.index(['product_id'], 'idx_punits_product')
      t.index(['deleted_at'], 'idx_punits_deleted')
    })
  }

  // 3) sale_items
  await addColumn(knex, 'sale_items', 'entered_quantity', 'DECIMAL(12,3) NULL AFTER `quantity`')
  await addColumn(knex, 'sale_items', 'unit_id', 'INT UNSIGNED NULL AFTER `entered_quantity`')
  await addColumn(knex, 'sale_items', 'unit_name', 'VARCHAR(50) NULL AFTER `unit_id`')
  await addColumn(knex, 'sale_items', 'unit_factor', 'DECIMAL(12,4) NOT NULL DEFAULT 1 AFTER `unit_name`')
  await addColumn(knex, 'sale_items', 'entered_unit_price', 'DECIMAL(12,4) NULL AFTER `unit_factor`')

  // 4) purchase_items
  await addColumn(knex, 'purchase_items', 'entered_quantity', 'DECIMAL(12,3) NULL AFTER `quantity`')
  await addColumn(knex, 'purchase_items', 'unit_id', 'INT UNSIGNED NULL AFTER `entered_quantity`')
  await addColumn(knex, 'purchase_items', 'unit_name', 'VARCHAR(50) NULL AFTER `unit_id`')
  await addColumn(knex, 'purchase_items', 'unit_factor', 'DECIMAL(12,4) NOT NULL DEFAULT 1 AFTER `unit_name`')
  await addColumn(knex, 'purchase_items', 'entered_unit_price', 'DECIMAL(12,4) NULL AFTER `unit_factor`')

  // 5) held_sale_items
  await addColumn(knex, 'held_sale_items', 'unit_id', 'INT UNSIGNED NULL AFTER `product_id`')
  await addColumn(knex, 'held_sale_items', 'unit_name', 'VARCHAR(50) NULL AFTER `unit_id`')
  await addColumn(knex, 'held_sale_items', 'unit_factor', 'DECIMAL(12,4) NOT NULL DEFAULT 1 AFTER `unit_name`')

  // 6) return_items
  await addColumn(knex, 'return_items', 'sale_item_id', 'INT UNSIGNED NULL AFTER `product_id`')
  await addColumn(knex, 'return_items', 'entered_quantity', 'DECIMAL(12,3) NULL AFTER `quantity`')
  await addColumn(knex, 'return_items', 'unit_id', 'INT UNSIGNED NULL AFTER `entered_quantity`')
  await addColumn(knex, 'return_items', 'unit_name', 'VARCHAR(50) NULL AFTER `unit_id`')
  await addColumn(knex, 'return_items', 'unit_factor', 'DECIMAL(12,4) NOT NULL DEFAULT 1 AFTER `unit_name`')
  await addColumn(knex, 'return_items', 'entered_unit_price', 'DECIMAL(12,4) NULL AFTER `unit_factor`')

  // 7) دقة التكلفة 4 منازل
  await knex.raw('ALTER TABLE `products` MODIFY COLUMN `purchase_price` DECIMAL(12,4) NOT NULL DEFAULT 0.0000')
  await knex.raw('ALTER TABLE `stock_batches` MODIFY COLUMN `purchase_price` DECIMAL(12,4) NOT NULL')
  await knex.raw('ALTER TABLE `purchase_items` MODIFY COLUMN `purchase_price` DECIMAL(12,4) NOT NULL')
  await knex.raw('ALTER TABLE `sale_items` MODIFY COLUMN `unit_price` DECIMAL(12,4) NOT NULL, MODIFY COLUMN `purchase_price` DECIMAL(12,4) NULL')
  await knex.raw('ALTER TABLE `held_sale_items` MODIFY COLUMN `unit_price` DECIMAL(12,4) NOT NULL')
  await knex.raw('ALTER TABLE `return_items` MODIFY COLUMN `unit_price` DECIMAL(12,4) NOT NULL')
}

export async function down(knex: Knex): Promise<void> {
  const dropCol = async (table: string, column: string) => {
    if (await hasColumn(knex, table, column)) {
      await knex.raw(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``)
    }
  }

  await dropCol('return_items', 'entered_unit_price')
  await dropCol('return_items', 'unit_factor')
  await dropCol('return_items', 'unit_name')
  await dropCol('return_items', 'unit_id')
  await dropCol('return_items', 'entered_quantity')
  await dropCol('return_items', 'sale_item_id')

  await dropCol('held_sale_items', 'unit_factor')
  await dropCol('held_sale_items', 'unit_name')
  await dropCol('held_sale_items', 'unit_id')

  await dropCol('purchase_items', 'entered_unit_price')
  await dropCol('purchase_items', 'unit_factor')
  await dropCol('purchase_items', 'unit_name')
  await dropCol('purchase_items', 'unit_id')
  await dropCol('purchase_items', 'entered_quantity')

  await dropCol('sale_items', 'entered_unit_price')
  await dropCol('sale_items', 'unit_factor')
  await dropCol('sale_items', 'unit_name')
  await dropCol('sale_items', 'unit_id')
  await dropCol('sale_items', 'entered_quantity')

  if (await hasTable(knex, 'product_units')) {
    await knex.schema.dropTableIfExists('product_units')
  }

  await dropCol('products', 'product_type')
}
