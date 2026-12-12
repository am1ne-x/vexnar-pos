import type { Knex } from 'knex'

/**
 * Migration 004 - Sales
 * الجداول: sales, sale_items, customer_payments (sale_payments), returns, return_items, held_sales, held_sale_items
 * @see docs/database-design.md:2.10-2.16 + 2.12
 * - فواتير متسلسلة INV-YYYY-00001
 * - خصومات نسبة/مبلغ على منتج أو فاتورة
 * - تعليق مبيعات متعدد
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci")

  // 1) sales - فواتير البيع
  await knex.schema.createTable('sales', (t) => {
    t.increments('id').unsigned().primary()
    t.string('invoice_number', 30).notNullable().unique()
    t.integer('customer_id').unsigned().notNullable().defaultTo(1).references('id').inTable('customers').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('total_amount', 12, 2).notNullable() // قبل الخصم
    t.enum('discount_type', ['percent', 'amount']).nullable()
    t.decimal('discount_value', 12, 2).nullable()
    t.decimal('discount_amount', 12, 2).notNullable().defaultTo(0.0)
    t.decimal('final_amount', 12, 2).notNullable() // بعد الخصم
    t.decimal('paid_amount', 12, 2).notNullable()
    t.decimal('remaining_amount', 12, 2).notNullable()
    t.decimal('profit', 12, 2).nullable() // ربح FIFO
    t.text('notes').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['customer_id'], 'idx_sales_customer')
    t.index(['created_at'], 'idx_sales_created')
    t.index(['invoice_number'], 'idx_sales_invoice')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `sales` ADD CONSTRAINT chk_sales_total CHECK (`total_amount` >= 0)")
  await knex.raw("ALTER TABLE `sales` ADD CONSTRAINT chk_sales_discount_amount CHECK (`discount_amount` >= 0)")
  await knex.raw("ALTER TABLE `sales` ADD CONSTRAINT chk_sales_final CHECK (`final_amount` >= 0)")
  await knex.raw("ALTER TABLE `sales` ADD CONSTRAINT chk_sales_paid CHECK (`paid_amount` >= 0)")
  await knex.raw("ALTER TABLE `sales` ADD CONSTRAINT chk_sales_remaining CHECK (`remaining_amount` >= 0)")
  await knex.raw("ALTER TABLE `sales` ADD CONSTRAINT chk_sales_paid_le_final CHECK (`paid_amount` <= `final_amount`)")

  // 2) sale_items - بنود البيع
  await knex.schema.createTable('sale_items', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('sale_id').unsigned().notNullable().references('id').inTable('sales').onDelete('CASCADE').onUpdate('CASCADE')
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('quantity', 12, 3).notNullable()
    t.decimal('unit_price', 12, 2).notNullable()
    t.decimal('purchase_price', 12, 2).nullable() // متوسط FIFO
    t.enum('discount_type', ['percent', 'amount']).nullable()
    t.decimal('discount_value', 12, 2).nullable()
    t.decimal('discount_amount', 12, 2).notNullable().defaultTo(0.0)
    t.decimal('total', 12, 2).notNullable()
    t.decimal('profit', 12, 2).nullable()
    t.index(['sale_id'], 'idx_sitems_sale')
    t.index(['product_id'], 'idx_sitems_product')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `sale_items` ADD CONSTRAINT chk_sitems_qty CHECK (`quantity` > 0)")
  await knex.raw("ALTER TABLE `sale_items` ADD CONSTRAINT chk_sitems_unit_price CHECK (`unit_price` > 0)")
  await knex.raw("ALTER TABLE `sale_items` ADD CONSTRAINT chk_sitems_total CHECK (`total` >= 0)")
  await knex.raw("ALTER TABLE `sale_items` ADD CONSTRAINT chk_sitems_discount CHECK (`discount_amount` >= 0)")

  // 3) customer_payments = sale_payments (دفعات الزبائن)
  await knex.schema.createTable('customer_payments', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('customer_id').unsigned().notNullable().references('id').inTable('customers').onDelete('RESTRICT').onUpdate('CASCADE')
    t.integer('sale_id').unsigned().nullable().references('id').inTable('sales').onDelete('SET NULL').onUpdate('CASCADE')
    t.decimal('amount', 12, 2).notNullable()
    t.date('payment_date').notNullable()
    t.string('notes', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.index(['customer_id'], 'idx_cpay_customer')
    t.index(['sale_id'], 'idx_cpay_sale')
    t.index(['payment_date'], 'idx_cpay_date')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `customer_payments` ADD CONSTRAINT chk_cpay_amount CHECK (`amount` > 0)")

  // alias table sale_payments لتوافق التسمية في المطلوب (4_sales: sale_payments)
  // ننشئ view أو table مرادف - ننشئ view بسيط يشير لنفس البيانات
  // MySQL لا يدعم synonym، لذا ننشئ جدول sale_payments مطابق (للتوافق) وسيتم استخدامه كبديل
  // بدل التكرار، ننشئ sale_payments كـ view على customer_payments
  try {
    await knex.raw("CREATE VIEW `sale_payments` AS SELECT * FROM `customer_payments`")
  } catch {
    // view may already exist
  }

  // 4) returns - المرتجعات (بيع و شراء)
  await knex.schema.createTable('returns', (t) => {
    t.increments('id').unsigned().primary()
    t.enum('type', ['sale', 'purchase']).notNullable()
    t.integer('reference_id').unsigned().notNullable() // sale_id أو purchase_id
    t.decimal('total_amount', 12, 2).notNullable()
    t.string('reason', 255).nullable()
    t.text('notes').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['type', 'reference_id'], 'idx_returns_type_ref')
    t.index(['created_at'], 'idx_returns_created')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `returns` ADD CONSTRAINT chk_returns_total CHECK (`total_amount` >= 0)")

  // 5) return_items
  await knex.schema.createTable('return_items', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('return_id').unsigned().notNullable().references('id').inTable('returns').onDelete('CASCADE').onUpdate('CASCADE')
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('quantity', 12, 3).notNullable()
    t.decimal('unit_price', 12, 2).notNullable()
    t.decimal('total', 12, 2).notNullable()
    t.string('reason', 255).nullable()
    t.index(['return_id'], 'idx_ritems_return')
    t.index(['product_id'], 'idx_ritems_product')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `return_items` ADD CONSTRAINT chk_ritems_qty CHECK (`quantity` > 0)")
  await knex.raw("ALTER TABLE `return_items` ADD CONSTRAINT chk_ritems_price CHECK (`unit_price` >= 0)")

  // 6) held_sales - المبيعات المعلقة
  await knex.schema.createTable('held_sales', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('customer_id').unsigned().nullable().references('id').inTable('customers').onDelete('SET NULL').onUpdate('CASCADE')
    t.decimal('total_amount', 12, 2).notNullable().defaultTo(0.0)
    t.enum('discount_type', ['percent', 'amount']).nullable()
    t.decimal('discount_value', 12, 2).nullable()
    t.string('notes', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['created_at'], 'idx_held_created')
    t.index(['customer_id'], 'idx_held_customer')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `held_sales` ADD CONSTRAINT chk_held_total CHECK (`total_amount` >= 0)")

  // 7) held_sale_items
  await knex.schema.createTable('held_sale_items', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('held_sale_id').unsigned().notNullable().references('id').inTable('held_sales').onDelete('CASCADE').onUpdate('CASCADE')
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('quantity', 12, 3).notNullable()
    t.decimal('unit_price', 12, 2).notNullable()
    t.enum('discount_type', ['percent', 'amount']).nullable()
    t.decimal('discount_value', 12, 2).nullable()
    t.index(['held_sale_id'], 'idx_hitems_held')
    t.index(['product_id'], 'idx_hitems_product')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `held_sale_items` ADD CONSTRAINT chk_hitems_qty CHECK (`quantity` > 0)")
  await knex.raw("ALTER TABLE `held_sale_items` ADD CONSTRAINT chk_hitems_price CHECK (`unit_price` > 0)")
}

export async function down(knex: Knex): Promise<void> {
  try {
    await knex.raw("DROP VIEW IF EXISTS `sale_payments`")
  } catch {}
  await knex.schema.dropTableIfExists('held_sale_items')
  await knex.schema.dropTableIfExists('held_sales')
  await knex.schema.dropTableIfExists('return_items')
  await knex.schema.dropTableIfExists('returns')
  await knex.schema.dropTableIfExists('customer_payments')
  await knex.schema.dropTableIfExists('sale_items')
  await knex.schema.dropTableIfExists('sales')
}
