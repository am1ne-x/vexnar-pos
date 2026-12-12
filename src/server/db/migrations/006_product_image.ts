import type { Knex } from 'knex'

/**
 * Migration 006 - صورة المنتج base64
 * توسيع products.image_path من VARCHAR(500) إلى MEDIUMTEXT
 * للسماح بتخزين صور المنتجات (data URL بعد ضغطها في الواجهة)
 * القيم القديمة (روابط/مسارات قصيرة) تبقى صالحة
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci')
  const [cols] = (await knex.raw(
    "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'image_path'"
  )) as unknown as Array<{ COLUMN_TYPE: string }>[]
  const currentType = Array.isArray(cols) ? (cols as unknown as Array<{ COLUMN_TYPE: string }>)[0]?.COLUMN_TYPE : (cols as unknown as { COLUMN_TYPE: string })?.COLUMN_TYPE
  if (currentType && !/mediumtext/i.test(currentType)) {
    await knex.raw('ALTER TABLE `products` MODIFY COLUMN `image_path` MEDIUMTEXT NULL')
  }
}

export async function down(knex: Knex): Promise<void> {
  // الرجوع: فقط إن كانت كل القيم أقصر من 500 حرف
  const row = (await knex('products').whereNotNull('image_path').orderByRaw('CHAR_LENGTH(image_path) DESC').first()) as { image_path?: string } | undefined
  const maxLen = row?.image_path ? row.image_path.length : 0
  if (maxLen <= 500) {
    await knex.raw('ALTER TABLE `products` MODIFY COLUMN `image_path` VARCHAR(500) NULL')
  }
}
