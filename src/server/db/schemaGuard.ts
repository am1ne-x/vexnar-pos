import { getDb } from './connection'

/**
 * يستخرج أول صف من نتيجة db.raw.
 * knex مع mysql2 هنا يُرجع الوسيط [rows, fields] لا الصفوف مباشرة،
 * فقراءة res[0]?.col تعطي undefined بصمت (كان يجعل الحارس يتخطّى أو يضيف أعمدة مكررة).
 */
function firstRow<T>(res: unknown): T | undefined {
  if (!Array.isArray(res) || res.length === 0) return undefined
  const head: unknown = res[0]
  return (Array.isArray(head) ? head[0] : head) as T | undefined
}

/**
 * حارس مخطط مصغر — فحوصات idempotent تُطبق عند بدء التطبيق
 * (يعمل حتى عندما يتعذر على knex تحميل ملفات الـ migrations الـ TS)
 *
 * الأداء: كانت المقارنة بين COLUMN_TYPE والتعريف الكامل تفشل دائماً،
 * فيُعاد تنفيذ ~19 عملية ALTER TABLE في كل تشغيل (≈5 ثوانٍ + أقفال جداول).
 * الآن:
 *  - نقارن نوع العمود فقط (بدون NOT NULL / DEFAULT).
 *  - نخزّم بصمة إصدار في app_guards، فلا تتكرر الحراس بعد نجاحها.
 *  - عند إضافة حارس جديد: ارفع GUARD_VERSION ليُعاد التشغيل مرة واحدة.
 */
const GUARD_VERSION = '2026-12-08-v7'
const GUARD_MARKER = `schema_guard_${GUARD_VERSION}`

export async function ensureSchemaGuards(): Promise<void> {
  const db = getDb()
  let failures = 0
  try {
    await db.raw(
      'CREATE TABLE IF NOT EXISTS `app_guards` (`name` VARCHAR(64) NOT NULL PRIMARY KEY, `applied_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)'
    )
    const marker = firstRow<{ c: number }>(await db.raw(
      'SELECT COUNT(*) AS c FROM `app_guards` WHERE `name` = ?',
      [GUARD_MARKER]
    ))
    if (Number(marker?.c || 0) > 0) {
      console.log('[SchemaGuard] تم تجاوز الحراس (نسخة مطبقة مسبقاً)')
      return
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تعذر قراءة بصمة الحراس:', err instanceof Error ? err.message : String(err))
  }
  try {
    // 006: صورة المنتج base64 — image_path يجب أن يكون MEDIUMTEXT
    const info = (await db('products').columnInfo('image_path')) as { type?: string } | Record<string, { type?: string }>
    const type = ((info as { type?: string }).type || Object.values(info)[0]?.type || '').toLowerCase()
    if (type && type !== 'mediumtext') {
      await db.raw('ALTER TABLE `products` MODIFY COLUMN `image_path` MEDIUMTEXT NULL')
      console.log('[SchemaGuard] products.image_path → MEDIUMTEXT ✓')
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي:', err instanceof Error ? err.message : String(err))
  }
  try {
    // 007: تفاصيل المنتج الإضافية — أعمدة اختيارية إن غابت
    const want: Array<[string, string]> = [
      ['brand', 'VARCHAR(100) NULL'],
      ['model', 'VARCHAR(100) NULL'],
      ['description', 'TEXT NULL'],
      ['notes', 'TEXT NULL'],
      ['location', 'VARCHAR(100) NULL'],
      ['storage_location', 'VARCHAR(100) NULL'],
      // 013: بيع بالعلبة/الحبة — المخزون يبقى محفوظاً بالحبة
      ['pack_size', 'INT UNSIGNED NOT NULL DEFAULT 1'],
      ['piece_price', 'DECIMAL(12,4) NULL'],
      // 017: بيانات ملصق الباركود — رقم الدفعة والسعر القديم
      ['batch_number', 'VARCHAR(50) NULL'],
      ['old_price', 'DECIMAL(12,2) NULL'],
      // 018: قالب ملصق خاص بكل منتج (NULL = القالب العام)
      ['label_template', 'MEDIUMTEXT NULL'],
    ]
    for (const [col, def] of want) {
      const row = firstRow<{ c: number }>(await db.raw(
        "SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = ?",
        [col]
      ))
      if (Number(row?.c || 0) === 0) {
        await db.raw(`ALTER TABLE \`products\` ADD COLUMN \`${col}\` ${def}`)
        console.log(`[SchemaGuard] products.${col} ✓`)
      }
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي:', err instanceof Error ? err.message : String(err))
  }
  try {
    // 016: باركودات إضافية للمنتج — جدول مستقل يحفظ كل باركود خارج الباركود الأساسي.
    // ضروري هنا (وليس في الترحيلات فقط) لأن النسخة المغلّفة قد لا تحتوي مجلد migrations.
    await db.raw(
      'CREATE TABLE IF NOT EXISTS `product_barcodes` (' +
        '`id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, ' +
        '`product_id` INT UNSIGNED NOT NULL, ' +
        '`barcode` VARCHAR(50) NOT NULL, ' +
        '`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, ' +
        'UNIQUE KEY `uq_product_barcodes_barcode` (`barcode`), ' +
        'KEY `idx_product_barcodes_product` (`product_id`), ' +
        'CONSTRAINT `fk_product_barcodes_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE ON UPDATE CASCADE' +
        ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
    )
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي product_barcodes:', err instanceof Error ? err.message : String(err))
  }
  try {
    // 008: مبلغ إضافي على الفاتورة — عمودان في sales و held_sales إن غابا
    const wantTables: Array<[string, Array<[string, string]>]> = [
      ['sales', [['extra_label', 'VARCHAR(255) NULL'], ['extra_amount', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00']]],
      ['held_sales', [['extra_label', 'VARCHAR(255) NULL'], ['extra_amount', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00']]],
    ]
    for (const [table, cols] of wantTables) {
      for (const [col, def] of cols) {
        const row = firstRow<{ c: number }>(await db.raw(
          'SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
          [table, col]
        ))
        if (Number(row?.c || 0) === 0) {
          await db.raw(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${def}`)
          console.log(`[SchemaGuard] ${table}.${col} ✓`)
        }
      }
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي:', err instanceof Error ? err.message : String(err))
  }
  try {
    // 009: مرتجع سريع بلا فاتورة — reference_id يصبح nullable
    const row = firstRow<{ nullable: string }>(await db.raw(
      "SELECT IS_NULLABLE AS nullable FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'returns' AND COLUMN_NAME = 'reference_id'"
    ))
    const nullable = String(row?.nullable || '').toUpperCase()
    if (nullable && nullable !== 'YES') {
      await db.raw('ALTER TABLE `returns` MODIFY COLUMN `reference_id` INT UNSIGNED NULL')
      console.log('[SchemaGuard] returns.reference_id → NULL ✓')
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي:', err instanceof Error ? err.message : String(err))
  }
  try {
    // 011: توحيد نوع المنتج ودقة التكلفة (بعد إزالة وحدات البيع المتعددة)
    const hasColumn = async (table: string, col: string): Promise<boolean> => {
      const row = firstRow<{ c: number }>(await db.raw(
        'SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, col]
      ))
      return Number(row?.c || 0) > 0
    }
    const addColumn = async (table: string, col: string, def: string): Promise<void> => {
      if (await hasColumn(table, col)) return
      await db.raw(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${def}`)
      console.log(`[SchemaGuard] ${table}.${col} ✓`)
    }
    const ensureColumnType = async (table: string, col: string, wanted: string): Promise<void> => {
      const row = firstRow<{ ct: string }>(await db.raw(
        'SELECT COLUMN_TYPE AS ct FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, col]
      ))
      const current = String(row?.ct || '').toLowerCase().replace(/\s+/g, ' ').trim()
      // COLUMN_TYPE لا يحتوي على NOT NULL / DEFAULT، فنقارن نوع العمود فقط
      const wantedType = wanted.toLowerCase().replace(/\s+/g, ' ').trim().split(' ')[0]
      if (current && current === wantedType) return
      await db.raw(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${col}\` ${wanted}`)
      console.log(`[SchemaGuard] ${table}.${col} → ${wanted} ✓`)
    }

    await addColumn('products', 'product_type', "ENUM('simple','weighted') NOT NULL DEFAULT 'simple' AFTER `unit`")
    // 018: قالب ملصق المنتج قد يكبر — MEDIUMTEXT لا TEXT
    await ensureColumnType('products', 'label_template', 'MEDIUMTEXT NULL')
    // 015: تضييق نوع عمود الوحدة — بدون «غرام» وبدون «لتر»
    await ensureColumnType('products', 'unit', "ENUM('pcs','pack','kg','mL') NOT NULL DEFAULT 'pcs'")
    // تأمين دقة الكميات: 3 أرقام بعد الفاصلة (DECIMAL) في كل جداول الكميات — يمنع أخطاء التقريب العشري
    await ensureColumnType('products', 'quantity', 'DECIMAL(12,3) NOT NULL DEFAULT 0.000')
    await ensureColumnType('products', 'min_quantity', 'DECIMAL(12,3) NOT NULL DEFAULT 0.000')
    await ensureColumnType('sale_items', 'quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('purchase_items', 'quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('stock_batches', 'quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('stock_batches', 'remaining_quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('stock_movements', 'quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('stock_adjustments', 'quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('held_sale_items', 'quantity', 'DECIMAL(12,3) NOT NULL')
    await ensureColumnType('return_items', 'quantity', 'DECIMAL(12,3) NOT NULL')
    // إزالة نهائية لطريقة البيع «معبأ (علبة/كرتونة)»: تحويل المنتجات القديمة ثم تضييق النوع
    const packagedRow = firstRow<{ ct: string }>(await db.raw(
      "SELECT COLUMN_TYPE AS ct FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'product_type'"
    ))
    if (String(packagedRow?.ct || '').includes('packaged')) {
      await db.raw("UPDATE `products` SET `product_type` = 'simple' WHERE `product_type` = 'packaged'")
    }
    await ensureColumnType('products', 'product_type', "ENUM('simple','weighted') NOT NULL DEFAULT 'simple'")
    await db.raw("UPDATE `products` SET `product_type` = 'weighted' WHERE `unit` IN ('kg','mL') AND `product_type` = 'simple'")
    // الفواتير المعلقة القديمة: تحويل الكمية/السعر إلى الوحدة الأساسية مرة واحدة فقط
    if (await hasColumn('held_sale_items', 'unit_factor')) {
      await db.raw(
        'UPDATE `held_sale_items` SET `quantity` = ROUND(`quantity` * `unit_factor`, 3), `unit_price` = ROUND(`unit_price` / `unit_factor`, 4), `unit_factor` = 1 WHERE `unit_factor` > 1'
      )
    }
    await db.schema.dropTableIfExists('product_units')

    await addColumn('return_items', 'sale_item_id', 'INT UNSIGNED NULL AFTER `product_id`')

    await ensureColumnType('products', 'purchase_price', 'DECIMAL(12,4) NOT NULL DEFAULT 0.0000')
    await ensureColumnType('stock_batches', 'purchase_price', 'DECIMAL(12,4) NOT NULL')
    await ensureColumnType('purchase_items', 'purchase_price', 'DECIMAL(12,4) NOT NULL')
    await ensureColumnType('sale_items', 'unit_price', 'DECIMAL(12,4) NOT NULL')
    await ensureColumnType('sale_items', 'purchase_price', 'DECIMAL(12,4) NULL')
    await ensureColumnType('held_sale_items', 'unit_price', 'DECIMAL(12,4) NOT NULL')
    await ensureColumnType('return_items', 'unit_price', 'DECIMAL(12,4) NOT NULL')
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي 011:', err instanceof Error ? err.message : String(err))
  }
  try {
    // قالب الفاتورة مع شعار base64 قد يتجاوز 64KB — settings.value يجب أن يكون LONGTEXT
    const row = firstRow<{ ct: string }>(await db.raw(
      "SELECT DATA_TYPE AS ct FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'settings' AND COLUMN_NAME = 'value'"
    ))
    if (String(row?.ct || '').toLowerCase() === 'text') {
      await db.raw('ALTER TABLE `settings` MODIFY COLUMN `value` LONGTEXT NULL')
      console.log('[SchemaGuard] settings.value → LONGTEXT ✓')
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي settings:', err instanceof Error ? err.message : String(err))
  }

  try {
    // 018: السماح الاختياري بالمخزون السالب + زرع القيم الافتراضية لكل إعدادات السجل الجديدة.
    // القيد chk_products_quantity يمنع أي كمية سالبة على مستوى DB رغم أن البرنامج
    // يمنعها افتراضياً في الكود؛ نُسقطه فقط ليصبح إعداد «السماح بالبيع مع مخزون غير كافٍ» فعّالاً.
    try {
      await db.raw('ALTER TABLE `products` DROP CHECK `chk_products_quantity`')
      console.log('[SchemaGuard] 018: أُسقط قيد chk_products_quantity ✓')
    } catch {
      try {
        await db.raw('ALTER TABLE `products` DROP CONSTRAINT `chk_products_quantity`')
        console.log('[SchemaGuard] 018: أُسقط قيد chk_products_quantity ✓')
      } catch {
        /* القيد غير موجود — لا شيء */
      }
    }
    const { SETTINGS } = await import('../../common/settings/registry')
    for (const def of SETTINGS) {
      const exists = await db('settings').where({ key: def.key }).first()
      if (!exists) {
        await db('settings').insert({
          key: def.key,
          value: String(def.default),
          description: def.labelAr.slice(0, 255),
        })
      }
    }
  } catch (err) {
    failures++
    console.warn('[SchemaGuard] تخطي 018:', err instanceof Error ? err.message : String(err))
  }

  // بصمة النجاح: لا تُعاد الحراس في التشغيل القادم (ارفع GUARD_VERSION عند التعديل)
  if (failures === 0) {
    try {
      await db('app_guards').insert({ name: GUARD_MARKER })
      console.log('[SchemaGuard] اكتملت الحراس — لن تُعاد في التشغيل القادم')
    } catch (err) {
      console.warn('[SchemaGuard] تعذر حفظ بصمة الحراس:', err instanceof Error ? err.message : String(err))
    }
  } else {
    console.warn(`[SchemaGuard] ${failures} فحص/فحوصات لم تكتمل — ستُعاد في التشغيل القادم`)
  }
}
