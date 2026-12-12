import type { Knex } from 'knex'

/**
 * Migration 001 - Core
 * الجداول: categories, suppliers, customers, products
 * @see docs/database-design.md:2.1-2.4
 * - Soft Delete للمنتجات عبر deleted_at
 * - Indexes على barcode/name/category
 * - وحدة pcs/kg/g/L/mL
 * - صلاحية اختيارية
 * - تشفير/حماية بيانات حساسة عبر users.password_hash (bcrypt)
 */
export async function up(knex: Knex): Promise<void> {
  // تأكد من InnoDB و utf8mb4 (افتراضي MySQL 8.0)
  await knex.raw("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci")

  // 1) categories - الأقسام
  await knex.schema.createTable('categories', (t) => {
    t.increments('id').unsigned().primary()
    t.string('name', 100).notNullable().unique()
    t.string('description', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 2) suppliers - الموردون
  await knex.schema.createTable('suppliers', (t) => {
    t.increments('id').unsigned().primary()
    t.string('name', 150).notNullable()
    t.string('phone', 20).nullable()
    t.string('address', 255).nullable()
    t.decimal('debt', 12, 2).notNullable().defaultTo(0.0)
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['name'], 'idx_suppliers_name')
  })
  // CONVERT skipped for performance (already utf8mb4)
  // Constraint: debt >= 0
  await knex.raw(
    "ALTER TABLE `suppliers` ADD CONSTRAINT chk_suppliers_debt CHECK (`debt` >= 0)"
  )

  // 3) customers - الزبائن
  await knex.schema.createTable('customers', (t) => {
    t.increments('id').unsigned().primary()
    t.string('name', 150).notNullable()
    t.string('phone', 20).nullable()
    t.string('address', 255).nullable()
    t.decimal('debt', 12, 2).notNullable().defaultTo(0.0)
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['name'], 'idx_customers_name')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw(
    "ALTER TABLE `customers` ADD CONSTRAINT chk_customers_debt CHECK (`debt` >= 0)"
  )

  // 4) products - المنتجات (الأهم)
  await knex.schema.createTable('products', (t) => {
    t.increments('id').unsigned().primary()
    t.string('name', 200).notNullable()
    t.string('image_path', 500).nullable()
    t.string('barcode', 50).nullable().unique()
    t.string('internal_code', 50).nullable().unique()
    t.integer('category_id').unsigned().nullable().references('id').inTable('categories').onDelete('SET NULL').onUpdate('CASCADE')
    t.enum('unit', ['pcs', 'kg', 'mL']).notNullable().defaultTo('pcs')
    t.decimal('purchase_price', 12, 2).notNullable().defaultTo(0.0)
    t.decimal('sale_price', 12, 2).notNullable()
    t.decimal('quantity', 12, 3).notNullable().defaultTo(0.0)
    t.decimal('min_quantity', 12, 3).notNullable().defaultTo(0.0)
    t.date('expiry_date').nullable()
    t.integer('supplier_id').unsigned().nullable().references('id').inTable('suppliers').onDelete('SET NULL').onUpdate('CASCADE')
    t.timestamp('deleted_at').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    // indexes
    t.index(['barcode'], 'idx_products_barcode')
    t.index(['category_id'], 'idx_products_category')
    t.index(['name'], 'idx_products_name')
    t.index(['deleted_at'], 'idx_products_deleted')
    t.index(['expiry_date'], 'idx_products_expiry')
    t.index(['supplier_id'], 'idx_products_supplier')
  })
  // CONVERT skipped for performance (already utf8mb4)
  // Constraints لمنع كميات سالبة وأسعار غير صحيحة
  await knex.raw("ALTER TABLE `products` ADD CONSTRAINT chk_products_purchase_price CHECK (`purchase_price` >= 0)")
  await knex.raw("ALTER TABLE `products` ADD CONSTRAINT chk_products_sale_price CHECK (`sale_price` > 0)")
  await knex.raw("ALTER TABLE `products` ADD CONSTRAINT chk_products_quantity CHECK (`quantity` >= 0)")
  await knex.raw("ALTER TABLE `products` ADD CONSTRAINT chk_products_min_quantity CHECK (`min_quantity` >= 0)")
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('products')
  await knex.schema.dropTableIfExists('customers')
  await knex.schema.dropTableIfExists('suppliers')
  await knex.schema.dropTableIfExists('categories')
}
