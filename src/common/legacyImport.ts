/**
 * أنواع حالة «الاستيراد التلقائي من برنامج المحل القديم» — مشتركة بين
 * العملية الرئيسية والـpreload والواجهة.
 */

export type LegacyImportPhase =
  /** لا شيء مطلوب (عميل، نسخة تجريبية، سبق الاستيراد، أو الويب) */
  | 'idle'
  /** البحث عن قاعدة بيانات على الحاسوب */
  | 'scanning'
  /** قراءة المنتجات والمخزون وإدخالها في قاعدة Vexnar */
  | 'importing'
  /** وُجدت قاعدة محمية/مشفّرة: نافذة كلمة السر الاستثنائية */
  | 'needs-password'
  /** تعذّر القراءة التلقائية: مسار Excel/CSV أو تخطٍّ */
  | 'needs-file'
  /** فشل الاستيراد التلقائي: شاشة إعادة المحاولة أو استيراد ملف أو تخطي */
  | 'failed'
  /** انتهى هذا التشغيل (نجاح أو لا شيء) — تفتح الواجهة */
  | 'done'

export interface LegacyImportCounts {
  products: number
  skipped: number
  categories: number
  stockUnits: number
}

export interface LegacyImportState {
  phase: LegacyImportPhase
  /** رسالة التقدّم الحالية بالعربية (تظهر في شاشة الإقلاع) */
  step?: string
  /** اسم المصدر الظاهر للمستخدم (برنامج/قاعدة) */
  sourceName?: string
  /** نوع القاعدة المحمية إن وُجدت */
  lockedKind?: 'sqlite-encrypted' | 'access' | 'firebird' | 'sqlserver' | 'unsupported'
  counts?: LegacyImportCounts
  error?: string
  reportPath?: string
  updatedAt?: string
}

export interface LegacyImportFileResult {
  ok: boolean
  canceled?: boolean
  imported?: number
  skipped?: number
  error?: string
  reportPath?: string
}

export interface LegacyImportPasswordResult {
  ok: boolean
  error?: string
}

export interface LegacyStockRefreshResult {
  ok: boolean
  updated?: number
  alreadyHadStock?: number
  unmatched?: number
  stockUnitsAdded?: number
  source?: string
  reportPath?: string
  error?: string
  backupPath?: string | null
  backupError?: string
  verification?: unknown
}
