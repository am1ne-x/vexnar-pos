import type { Knex } from 'knex'

/**
 * Migration 002 - Inventory
 * الجداول: stock_batches (FIFO), stock_movements (سجل حركة كامل), stock_adjustments, inventory_counts, inventory_count_items
 * @see docs/database-design.md:2.5-2.6 + 2.18
 * - FIFO: purchase_price, quantity, remaining_quantity, expiry_date
 * - inventory_movements = stock_movements
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci")

  // purchases stub needed for FK in stock_batches (purchase_id) - create if not exists
  // سننشئ purchases الآن مؤقتاً إن لم تكن موجودة، أو نجعل FK nullable بدون check لاحق
  // لكن الترتيب الصحيح: stock_batches يعتمد على purchases (nullable) و products
  // سننشئ stock_batches مع FK على products فقط، و purchase_id بدون FK الآن، نضيفه في 003
  // للبساطة: ننشئ بدون FK purchase_id وسنضيفه لاحقاً

  // 1) stock_batches - دفعات المخزون FIFO ⭐
  await knex.schema.createTable('stock_batches', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.integer('purchase_id').unsigned().nullable() // FK يضاف في 003_purchases
    t.decimal('quantity', 12, 3).notNullable()
    t.decimal('remaining_quantity', 12, 3).notNullable()
    t.decimal('purchase_price', 12, 2).notNullable()
    t.date('expiry_date').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['product_id', 'remaining_quantity'], 'idx_batches_product_remaining')
    t.index(['expiry_date'], 'idx_batches_expiry')
    t.index(['created_at'], 'idx_batches_created')
    t.index(['purchase_id'], 'idx_batches_purchase')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `stock_batches` ADD CONSTRAINT chk_batches_quantity CHECK (`quantity` > 0)")
  await knex.raw("ALTER TABLE `stock_batches` ADD CONSTRAINT chk_batches_remaining CHECK (`remaining_quantity` >= 0)")
  await knex.raw("ALTER TABLE `stock_batches` ADD CONSTRAINT chk_batches_remaining_le_quantity CHECK (`remaining_quantity` <= `quantity`)")
  await knex.raw("ALTER TABLE `stock_batches` ADD CONSTRAINT chk_batches_purchase_price CHECK (`purchase_price` >= 0)")

  // 2) stock_movements - سجل حركة المخزون (inventory_movements)
  await knex.schema.createTable('stock_movements', (t) => {
    t.bigIncrements('id').unsigned().primary()
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.enum('type', ['purchase', 'sale', 'return_sale', 'return_purchase', 'damage', 'breakage', 'expiry', 'adjustment', 'inventory']).notNullable()
    t.decimal('quantity', 12, 3).notNullable()
    t.enum('direction', ['in', 'out']).notNullable()
    t.integer('reference_id').unsigned().nullable()
    t.string('reference_type', 50).nullable()
    t.string('notes', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.index(['product_id'], 'idx_movements_product')
    t.index(['type'], 'idx_movements_type')
    t.index(['created_at'], 'idx_movements_created')
    t.index(['reference_id', 'reference_type'], 'idx_movements_ref')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `stock_movements` ADD CONSTRAINT chk_movements_quantity CHECK (`quantity` > 0)")

  // 3) stock_adjustments - تسويات المخزون (تلف/كسر/انتهاء/جرد)
  await knex.schema.createTable('stock_adjustments', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.enum('type', ['damage', 'breakage', 'expiry', 'adjustment', 'inventory', 'correction']).notNullable()
    t.decimal('quantity', 12, 3).notNullable()
    t.enum('direction', ['in', 'out']).notNullable()
    t.string('reason', 255).nullable()
    t.integer('reference_id').unsigned().nullable()
    t.string('reference_type', 50).nullable()
    t.string('notes', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['product_id'], 'idx_adjustments_product')
    t.index(['type'], 'idx_adjustments_type')
    t.index(['created_at'], 'idx_adjustments_created')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `stock_adjustments` ADD CONSTRAINT chk_adjustments_quantity CHECK (`quantity` > 0)")

  // 4) inventory_counts - الجرد
  await knex.schema.createTable('inventory_counts', (t) => {
    t.increments('id').unsigned().primary()
    t.date('count_date').notNullable()
    t.enum('status', ['draft', 'completed']).notNullable().defaultTo('draft')
    t.text('notes').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['count_date'], 'idx_inventory_date')
    t.index(['status'], 'idx_inventory_status')
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 5) inventory_count_items
  await knex.schema.createTable('inventory_count_items', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('inventory_count_id').unsigned().notNullable().references('id').inTable('inventory_counts').onDelete('CASCADE').onUpdate('CASCADE')
    t.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT').onUpdate('CASCADE')
    t.decimal('system_quantity', 12, 3).notNullable()
    t.decimal('counted_quantity', 12, 3).notNullable()
    t.decimal('difference', 12, 3).notNullable()
    t.string('notes', 255).nullable()
    t.index(['inventory_count_id'], 'idx_icount_items_count')
    t.index(['product_id'], 'idx_icount_items_product')
  })
  // CONVERT skipped for performance (already utf8mb4)
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('inventory_count_items')
  await knex.schema.dropTableIfExists('inventory_counts')
  await knex.schema.dropTableIfExists('stock_adjustments')
  await knex.schema.dropTableIfExists('stock_movements')
  await knex.schema.dropTableIfExists('stock_batches')
}
