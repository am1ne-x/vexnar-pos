import type { Knex } from 'knex'

/**
 * Migration 003 - Purchases
 * الجداول: purchases, purchase_items, supplier_payments, invoice_counter
 * @see docs/database-design.md:2.7-2.9 + 2.22
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci")

  // 1) purchases - فواتير الشراء
  await knex.schema.createTable('purchases', (t) => {
    t.increments('id').unsigned().primary()
    t.string('invoice_number', 30).notNullable().unique()
    t.integer('supplier_id').unsigned().notNullable().references('id').inTable('suppliers').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('total_amount', 12, 2).notNullable()
    t.decimal('paid_amount', 12, 2).notNullable().defaultTo(0.0)
    t.decimal('remaining_amount', 12, 2).notNullable()
    t.text('notes').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['supplier_id'], 'idx_purchases_supplier')
    t.index(['created_at'], 'idx_purchases_created')
    t.index(['invoice_number'], 'idx_purchases_invoice')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `purchases` ADD CONSTRAINT chk_purchases_total CHECK (`total_amount` >= 0)")
  await knex.raw("ALTER TABLE `purchases` ADD CONSTRAINT chk_purchases_paid CHECK (`paid_amount` >= 0)")
  await knex.raw("ALTER TABLE `purchases` ADD CONSTRAINT chk_purchases_remaining CHECK (`remaining_amount` >= 0)")
  await knex.raw("ALTER TABLE `purchases` ADD CONSTRAINT chk_purchases_paid_le_total CHECK (`paid_amount` <= `total_amount`)")

  // 2) purchase_items - بنود الشراء
  await knex.schema.createTable('purchase_items', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('purchase_id').unsigned().notNullable().references('id').inTable('purchases').onDelete('CASCADE').onUpdate('CASCADE')
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('quantity', 12, 3).notNullable()
    t.decimal('purchase_price', 12, 2).notNullable()
    t.date('expiry_date').nullable()
    t.decimal('total', 12, 2).notNullable()
    t.index(['purchase_id'], 'idx_pitems_purchase')
    t.index(['product_id'], 'idx_pitems_product')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `purchase_items` ADD CONSTRAINT chk_pitems_quantity CHECK (`quantity` > 0)")
  await knex.raw("ALTER TABLE `purchase_items` ADD CONSTRAINT chk_pitems_price CHECK (`purchase_price` >= 0)")
  await knex.raw("ALTER TABLE `purchase_items` ADD CONSTRAINT chk_pitems_total CHECK (`total` >= 0)")

  // 3) supplier_payments - دفعات الموردين
  await knex.schema.createTable('supplier_payments', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('supplier_id').unsigned().notNullable().references('id').inTable('suppliers').onDelete('RESTRICT').onUpdate('CASCADE')
    t.integer('purchase_id').unsigned().nullable().references('id').inTable('purchases').onDelete('SET NULL').onUpdate('CASCADE')
    t.decimal('amount', 12, 2).notNullable()
    t.date('payment_date').notNullable()
    t.string('notes', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.index(['supplier_id'], 'idx_spay_supplier')
    t.index(['purchase_id'], 'idx_spay_purchase')
    t.index(['payment_date'], 'idx_spay_date')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `supplier_payments` ADD CONSTRAINT chk_spay_amount CHECK (`amount` > 0)")

  // 4) invoice_counter - عداد الفواتير المتسلسلة
  await knex.schema.createTable('invoice_counter', (t) => {
    t.increments('id').unsigned().primary()
    t.enum('type', ['sale', 'purchase']).notNullable().unique()
    t.integer('next_val').unsigned().notNullable().defaultTo(1)
    t.integer('year').notNullable()
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['type'], 'idx_counter_type')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `invoice_counter` ADD CONSTRAINT chk_counter_next CHECK (`next_val` > 0)")

  // ربط stock_batches.purchase_id بـ purchases.id (كان nullable بدون FK في 002)
  try {
    await knex.raw(
      "ALTER TABLE `stock_batches` ADD CONSTRAINT fk_batches_purchase FOREIGN KEY (`purchase_id`) REFERENCES `purchases`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"
    )
  } catch {
    // إن كان القيد موجود مسبقاً نتجاهل
  }

  // Seed عداد الفواتير الابتدائي
  const year = new Date().getFullYear()
  await knex('invoice_counter').insert([
    { type: 'sale', next_val: 1, year },
    { type: 'purchase', next_val: 1, year },
  ])
}

export async function down(knex: Knex): Promise<void> {
  // إزالة FK أولاً
  try {
    await knex.raw("ALTER TABLE `stock_batches` DROP FOREIGN KEY `fk_batches_purchase`")
  } catch {
    // تجاهل
  }
  await knex.schema.dropTableIfExists('invoice_counter')
  await knex.schema.dropTableIfExists('supplier_payments')
  await knex.schema.dropTableIfExists('purchase_items')
  await knex.schema.dropTableIfExists('purchases')
}
