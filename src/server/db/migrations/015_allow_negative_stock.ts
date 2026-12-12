import type { Knex } from 'knex'

/**
 * Migration 015 — السماح اختيارياً بمخزون سالب.
 *
 * القيد chk_products_quantity يمنع أي كمية سالبة على مستوى قاعدة البيانات،
 * ما يجعل إعداد «السماح بالبيع مع مخزون غير كافٍ» غير قابل للتنفيذ.
 * نُسقط القيد فقط؛ البرنامج يبقى يمنع السالب افتراضياً في الكود.
 */
export async function up(knex: Knex): Promise<void> {
  try {
    await knex.raw('ALTER TABLE `products` DROP CHECK `chk_products_quantity`')
  } catch {
    try {
      await knex.raw('ALTER TABLE `products` DROP CONSTRAINT `chk_products_quantity`')
    } catch {
      /* القيد غير موجود (MariaDB/إصدار مختلف) — لا شيء نفعله */
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  try {
    // قد تفشل إن وُجدت كميات سالبة — نتجاهل عندها حفاظاً على البيانات
    await knex.raw('ALTER TABLE `products` ADD CONSTRAINT `chk_products_quantity` CHECK (`quantity` >= 0)')
  } catch {
    /* تجاهل */
  }
}
