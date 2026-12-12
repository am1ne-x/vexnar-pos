import type { Knex } from 'knex'
import { SETTINGS } from '../../../common/settings/registry'

/**
 * Migration 014 — زرع القيم الافتراضية لكل إعدادات السجل المركزي.
 *
 * لا نلمس أي قيمة محفوظة مسبقاً؛ نضيف فقط المفاتيح الناقصة.
 * جدول settings هو key/value لذا لا حاجة لتغيير هيكلي.
 */
export async function up(knex: Knex): Promise<void> {
  for (const def of SETTINGS) {
    const exists = await knex('settings').where({ key: def.key }).first()
    if (exists) continue
    await knex('settings').insert({
      key: def.key,
      value: String(def.default),
      description: def.labelAr.slice(0, 255),
    })
  }
}

export async function down(): Promise<void> {
  // لا نحذف أي مفتاح عند التراجع — حذف الإعدادات يفقد تخصيصات المستخدم.
}
