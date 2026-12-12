import type { Knex } from 'knex'

/**
 * Migration 005 - Extras
 * الجداول: expense_categories, expenses, notifications, users, devices, settings, backups_log, audit_logs
 * @see docs/database-design.md:2.17, 2.19-2.21
 * - تشفير/حماية: users.password_hash (bcrypt), settings/device sensitive data, audit trail
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci")

  // 1) expense_categories - فئات المصاريف
  await knex.schema.createTable('expense_categories', (t) => {
    t.increments('id').unsigned().primary()
    t.string('name', 100).notNullable().unique()
    t.string('description', 255).nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 2) expenses - المصاريف
  await knex.schema.createTable('expenses', (t) => {
    t.increments('id').unsigned().primary()
    t.integer('category_id').unsigned().nullable().references('id').inTable('expense_categories').onDelete('SET NULL').onUpdate('CASCADE')
    t.decimal('amount', 12, 2).notNullable()
    t.string('description', 255).notNullable()
    t.date('expense_date').notNullable()
    t.text('notes').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['expense_date'], 'idx_expenses_date')
    t.index(['category_id'], 'idx_expenses_category')
    t.index(['created_at'], 'idx_expenses_created')
  })
  // CONVERT skipped for performance (already utf8mb4)
  await knex.raw("ALTER TABLE `expenses` ADD CONSTRAINT chk_expenses_amount CHECK (`amount` > 0)")

  // 3) notifications - التنبيهات (صلاحية/حد أدنى/ديون)
  await knex.schema.createTable('notifications', (t) => {
    t.increments('id').unsigned().primary()
    t.enum('type', ['expiry', 'low_stock', 'debt', 'system', 'backup']).notNullable()
    t.string('title', 200).notNullable()
    t.text('message').nullable()
    t.integer('reference_id').unsigned().nullable()
    t.string('reference_type', 50).nullable() // product, supplier, customer...
    t.boolean('is_read').notNullable().defaultTo(false)
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['type'], 'idx_notifications_type')
    t.index(['is_read'], 'idx_notifications_read')
    t.index(['created_at'], 'idx_notifications_created')
    t.index(['reference_id', 'reference_type'], 'idx_notifications_ref')
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 4) users - المستخدمون (مستخدم واحد قابل للتوسع)
  await knex.schema.createTable('users', (t) => {
    t.increments('id').unsigned().primary()
    t.string('username', 50).notNullable().unique()
    t.string('password_hash', 255).notNullable() // bcrypt
    t.string('display_name', 100).nullable()
    t.enum('role', ['admin', 'cashier', 'manager']).notNullable().defaultTo('admin')
    t.boolean('is_active').notNullable().defaultTo(true)
    t.timestamp('last_login').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['username'], 'idx_users_username')
    t.index(['role'], 'idx_users_role')
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 5) devices - الأجهزة (LAN clients + طابعات)
  await knex.schema.createTable('devices', (t) => {
    t.increments('id').unsigned().primary()
    t.string('name', 100).notNullable()
    t.string('ip_address', 45).nullable()
    t.string('mac_address', 17).nullable()
    t.enum('type', ['server', 'client', 'printer', 'scanner']).notNullable().defaultTo('client')
    t.enum('status', ['online', 'offline', 'unknown']).notNullable().defaultTo('unknown')
    t.string('os_info', 100).nullable()
    t.timestamp('last_seen').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    t.index(['type'], 'idx_devices_type')
    t.index(['status'], 'idx_devices_status')
    t.index(['ip_address'], 'idx_devices_ip')
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 6) settings - الإعدادات key/value
  await knex.schema.createTable('settings', (t) => {
    t.string('key', 100).primary()
    t.text('value').nullable() // JSON أو string, قد يكون مشفر لكلمات مرور DB
    t.string('description', 255).nullable()
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now())
    // created_at غير ضروري لـ KV لكن نضيفه للتوافق
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 7) backups_log - سجل النسخ الاحتياطي
  await knex.schema.createTable('backups_log', (t) => {
    t.increments('id').unsigned().primary()
    t.string('file_path', 500).notNullable()
    t.bigInteger('file_size').unsigned().nullable()
    t.enum('type', ['manual', 'auto']).notNullable()
    t.enum('status', ['success', 'failed', 'pending']).notNullable().defaultTo('success')
    t.text('error_message').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.index(['created_at'], 'idx_backups_created')
    t.index(['type'], 'idx_backups_type')
    t.index(['status'], 'idx_backups_status')
  })
  // CONVERT skipped for performance (already utf8mb4)

  // 8) audit_logs - سجل التدقيق (حركة حساسة)
  await knex.schema.createTable('audit_logs', (t) => {
    t.bigIncrements('id').unsigned().primary()
    t.integer('user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL').onUpdate('CASCADE')
    t.string('action', 50).notNullable() // create, update, delete, login, sale, purchase...
    t.string('entity_type', 50).nullable() // products, sales, purchases...
    t.integer('entity_id').unsigned().nullable()
    t.json('old_value').nullable()
    t.json('new_value').nullable()
    t.string('ip_address', 45).nullable()
    t.string('user_agent', 255).nullable()
    t.text('notes').nullable()
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now())
    t.index(['user_id'], 'idx_audit_user')
    t.index(['action'], 'idx_audit_action')
    t.index(['entity_type', 'entity_id'], 'idx_audit_entity')
    t.index(['created_at'], 'idx_audit_created')
  })
  // CONVERT skipped for performance (already utf8mb4)

  // Seed إعدادات افتراضية
  await knex('settings').insert([
    { key: 'store_name', value: '', description: 'اسم المتجر' },
    { key: 'store_address', value: 'الجزائر', description: 'عنوان المتجر' },
    { key: 'store_phone', value: '', description: 'هاتف المتجر' },
    { key: 'currency', value: 'DZD', description: 'العملة' },
    { key: 'printer_width', value: '80mm', description: 'عرض الطابعة 58/80mm' },
    { key: 'printer_name', value: '', description: 'اسم الطابعة' },
    { key: 'backup_auto', value: 'true', description: 'نسخ تلقائي' },
    { key: 'backup_time', value: '02:00', description: 'وقت النسخ التلقائي' },
    { key: 'expiry_alert_days', value: '7', description: 'أيام تنبيه الصلاحية' },
  ])

  // فئات مصاريف افتراضية
  await knex('expense_categories').insert([
    { name: 'إيجار' },
    { name: 'كهرباء وماء' },
    { name: 'نقل وشحن' },
    { name: 'رواتب' },
    { name: 'صيانة' },
    { name: 'مصاريف عامة' },
  ])
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('audit_logs')
  await knex.schema.dropTableIfExists('backups_log')
  await knex.schema.dropTableIfExists('settings')
  await knex.schema.dropTableIfExists('devices')
  await knex.schema.dropTableIfExists('users')
  await knex.schema.dropTableIfExists('notifications')
  await knex.schema.dropTableIfExists('expenses')
  await knex.schema.dropTableIfExists('expense_categories')
}
