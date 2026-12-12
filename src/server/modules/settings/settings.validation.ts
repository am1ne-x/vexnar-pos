import { z } from 'zod'
import { SETTINGS } from '../../../common/settings/registry'

/**
 * القيم تُتحقق وتُطبَّع نهائياً في settings.service عبر سجل الإعدادات المركزي،
 * لذا نقبل هنا أي نوع ونترك القاعدة الواحدة للسجل (بدل تكرار الحدود).
 */
const registryShape: Record<string, z.ZodTypeAny> = {}
for (const def of SETTINGS) {
  registryShape[def.key] = z.unknown().optional()
}

export const updateSettingsSchema = z.object({
  ...registryShape,
  invoice_fields: z.array(z.object({ label: z.string().max(40), value: z.string().max(200) })).max(20).optional(),
  // قالب الفاتورة الكامل — يُطبَّع ويُتحقق منه في settings.service عبر normalizeInvoiceTemplate
  invoice_template: z.unknown().optional(),
  // قالب الملصق الكامل — يُطبَّع في settings.service عبر normalizeLabelTemplate
  label_template: z.unknown().optional(),
  /** لغة البرنامج — العربية أو الفرنسية */
  language: z.enum(['ar', 'fr']).optional(),
  app_language: z.enum(['ar', 'fr']).optional(),
  lang: z.enum(['ar', 'fr']).optional(),
  // أسماء بديلة camelCase (ترسلها الواجهات أحياناً) — تُطبّع في الـ service
  storeName: z.string().max(200).optional(),
  storeAddress: z.string().max(500).optional(),
  storePhone: z.string().max(20).optional(),
  printerName: z.string().max(100).optional(),
  printerWidth: z.enum(['58mm', '80mm']).optional(),
  dbHost: z.string().max(100).optional(),
  dbPort: z.coerce.number().int().min(1).max(65535).optional(),
  dbName: z.string().max(100).optional(),
  dbUser: z.string().max(100).optional(),
  dbPassword: z.string().max(200).optional(),
  /** حذف كلمة مرور قاعدة البيانات صراحةً (الاتصال بدون كلمة مرور) */
  dbPasswordClear: z.boolean().optional(),
  /** كلمة مرور قسم التقارير — null/فارغ يعني إزالتها والرجوع لكلمة مرور المدير */
  reports_password: z.string().max(200).nullable().optional(),
  reportsPassword: z.string().max(200).nullable().optional(),
  /** كلمة مرور قسم الإعدادات — null/فارغ يعني إزالتها والرجوع لكلمة مرور المدير */
  settings_password: z.string().max(200).nullable().optional(),
  settingsPassword: z.string().max(200).nullable().optional(),
})

export const testConnectionSchema = z.object({
  host: z.string().min(1).optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  user: z.string().min(1).optional(),
  // لا نضع default هنا: القيمة الفارغة يجب أن تبقى undefined حتى يستخدم
  // الخادم الكلمة المحفوظة/البيئية عند عدم إرسال كلمة مرور جديدة.
  password: z.string().optional(),
  database: z.string().min(1).optional(),
  // أسماء بديلة ترسلها صفحة الإعدادات (camelCase) — تُطبّع في الـ service
  dbHost: z.string().min(1).optional(),
  dbPort: z.coerce.number().int().min(1).max(65535).optional(),
  dbUser: z.string().min(1).optional(),
  dbPassword: z.string().optional(),
  dbName: z.string().min(1).optional(),
})

export type UpdateSettingsDTO = z.infer<typeof updateSettingsSchema>

/** فتح قسم الإعدادات بكلمة المرور */
export const unlockSettingsSchema = z.object({
  password: z.string().min(1, 'كلمة المرور مطلوبة').max(200),
})
