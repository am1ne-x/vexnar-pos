import { readFileSync } from 'fs'
import { join } from 'path'
import type { Locale } from '../common/i18n'

/**
 * اللغة المحفوظة في ملف الإعدادات — تُقرأ في العملية الرئيسية قبل جهوزية قاعدة البيانات
 * (شاشة الإقلاع، عناوين النوافذ، وأول رسائل النظام).
 */
export function storedMainLocale(): Locale {
  try {
    const raw = JSON.parse(readFileSync(join(process.cwd(), 'settings.json'), 'utf-8')) as { language?: unknown }
    return raw.language === 'fr' ? 'fr' : 'ar'
  } catch {
    return 'ar'
  }
}
