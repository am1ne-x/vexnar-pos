import type { Knex } from 'knex'

/**
 * Migration 012 — إزالة طريقة البيع «معبأ (علبة/كرتونة)» نهائيًا
 * - تحويل أي منتج مسجّل سابقًا كـ packaged إلى بيع عادي (simple)
 * - تحويل كميات/أسعار الفواتير المعلقة القديمة إلى الوحدة الأساسية قبل إسقاط الجدول
 * - إسقاط جدول product_units
 * - تضييق products.product_type إلى simple | weighted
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

export async function up(knex: Knex): Promise<void> {
  await knex.raw('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci')

  // 1) التأكد من عدم بقاء أي منتج بنوع «معبأ»
  await knex.raw("UPDATE `products` SET `product_type` = 'simple' WHERE `product_type` = 'packaged'")

  // 2) الفواتير المعلقة القديمة: تحويل الكمية والسعر إلى الوحدة الأساسية
  //    (الكمية الأساسية = الكمية × المعامل، وسعر الوحدة الأساسية = السعر ÷ المعامل)
  if (await hasColumn(knex, 'held_sale_items', 'unit_factor')) {
    await knex.raw(
      'UPDATE `held_sale_items` SET `quantity` = ROUND(`quantity` * `unit_factor`, 3), `unit_price` = ROUND(`unit_price` / `unit_factor`, 4), `unit_factor` = 1 WHERE `unit_factor` > 1'
    )
  }

  // 3) إسقاط جدول وحدات البيع
  await knex.schema.dropTableIfExists('product_units')

  // 4) تضييق نوع المنتج
  await knex.raw("ALTER TABLE `products` MODIFY COLUMN `product_type` ENUM('simple','weighted') NOT NULL DEFAULT 'simple'")
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("ALTER TABLE `products` MODIFY COLUMN `product_type` ENUM('simple','packaged','weighted') NOT NULL DEFAULT 'simple'")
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
