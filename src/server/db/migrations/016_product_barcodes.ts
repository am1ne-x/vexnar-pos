import type { Knex } from 'knex'

/**
 * Migration 016 — باركودات إضافية للمنتج.
 *
 * المنتج قد يحمل أكثر من باركود (باركود المصنع، باركود المورد، باركود داخلي...).
 * يبقى `products.barcode` هو «الباركود الأساسي» المستخدم في الفواتير والتقارير والملصقات،
 * وتُخزَّن الباركودات الإضافية هنا. القيد UNIQUE يضمن عدم تكرار أي باركود إضافي
 * بين كل المنتجات (بما فيها المؤرشفة، تماماً كسلوك العمود الأساسي).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('product_barcodes', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('product_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('products')
      .onDelete('CASCADE')
      .onUpdate('CASCADE')
    t.string('barcode', 50).notNullable().unique()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.index(['product_id'], 'idx_product_barcodes_product')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('product_barcodes')
}
