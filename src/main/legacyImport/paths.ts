/**
 * مسارات وتخزين علامة «الاستيراد التلقائي عند أول تشغيل».
 *
 * كل شيء تحت %LOCALAPPDATA%\Vexnar\legacy-import (أو VEXNAR_LEGACY_IMPORT_ROOT):
 *   state.json    — علامة انتهاء المحاولة (تمنع التكرار في كل تشغيل)
 *   work\<run>\   — نسخ العمل المؤقتة (تُحذف بعد الاستيراد)
 *   reports\      — تقارير الكشف والاستيراد (تبقى)
 *   backups\      — نسخ أمان Vexnar قبل الاستيراد (تبقى)
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'

export const LEGACY_STATE_VERSION = 1
/** إصدار قواعد الاستيراد الخاصة بقاعدة المحل: 2 = عائلة Parfum Extrait + قسمة السعرين على 10 */
export const LEGACY_RULES_VERSION = 2

export type LegacyMarkerStatus =
  | 'imported'
  | 'none-found'
  | 'skipped-existing-data'
  | 'skipped-by-user'
  | 'failed'

export interface LegacyMarker {
  version: number
  status: LegacyMarkerStatus
  at: string
  source?: string
  products?: number
  skipped?: number
  reportPath?: string
  error?: string
  /** آخر إصدار من قواعد الاستيراد طُبّق على المنتجات المستوردة (2 = Parfum Extrait + قسمة السعرين على 10) */
  rulesVersion?: number
}

export function legacyImportRoot(): string {
  const override = String(process.env.VEXNAR_LEGACY_IMPORT_ROOT || '').trim()
  if (override) return override
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || process.env.TEMP || process.cwd()
  return join(base, 'Vexnar', 'legacy-import')
}

export function stateFilePath(): string {
  return join(legacyImportRoot(), 'state.json')
}

export function workRoot(): string {
  return join(legacyImportRoot(), 'work')
}

export function reportsDir(): string {
  return join(legacyImportRoot(), 'reports')
}

export function backupsDir(): string {
  return join(legacyImportRoot(), 'backups')
}

export function ensureDir(dir: string): string {
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    /* ignore */
  }
  return dir
}

export function newRunId(): string {
  const now = new Date()
  const p = (n: number, len = 2): string => String(n).padStart(len, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `${stamp}-${Math.random().toString(36).slice(2, 8)}`
}

export type LegacyGateDecision = 'skip' | 'mark-existing' | 'run'

/**
 * قرار بوابة أول تشغيل:
 *  - نسخة عميل/تجريبية أو معطّل صريح → skip
 *  - علامة سابقة ليست `failed` → skip (نجح، لا يوجد مصدر، تخطّى المستخدم)
 *  - علامة `failed` تُعاد المحاولة تلقائيًا ما دامت قاعدة Vexnar بلا منتجات
 *  - قاعدة Vexnar غير جاهزة → skip (تُعاد المحاولة في التشغيل التالي)
 *  - قاعدة Vexnar فيها منتجات → mark-existing
 */
export function decideLegacyImportGate(input: {
  clientMode: boolean
  trialBuild: boolean
  disabled?: boolean
  marker: LegacyMarker | null
  productCount: number | null
}): LegacyGateDecision {
  if (input.clientMode || input.trialBuild || input.disabled) return 'skip'
  if (input.marker && input.marker.status !== 'failed') return 'skip'
  if (input.productCount === null) return 'skip'
  if (input.productCount > 0) return 'mark-existing'
  return 'run'
}

function isSpreadsheetSource(source?: string): boolean {
  return /^ملف\s+Excel\/CSV/i.test(String(source || '').trim())
}

/**
 * هل يحتاج التثبيت الحالي إلى تعديل لمرة واحدة للمنتجات التي استوردتها النسخة
 * السابقة؟ نعم فقط إذا نجح الاستيراد التلقائي من قاعدة المحل (وليس من Excel/CSV)
 * ولم تُطبَّق قواعد الإصدار 2 بعد.
 */
export function needsLegacyImportUpgrade(marker: LegacyMarker | null): boolean {
  if (!marker || marker.status !== 'imported') return false
  if (Number(marker.rulesVersion) >= LEGACY_RULES_VERSION) return false
  if (isSpreadsheetSource(marker.source)) return false
  return true
}

export function readMarker(): LegacyMarker | null {
  try {
    const file = stateFilePath()
    if (!existsSync(file)) return null
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<LegacyMarker>
    if (!raw || raw.version !== LEGACY_STATE_VERSION || !raw.status) return null
    return raw as LegacyMarker
  } catch {
    return null
  }
}

export function writeMarker(marker: Omit<LegacyMarker, 'version' | 'at'> & { at?: string }): LegacyMarker {
  const full: LegacyMarker = {
    version: LEGACY_STATE_VERSION,
    at: marker.at || new Date().toISOString(),
    status: marker.status,
    source: marker.source,
    products: marker.products,
    skipped: marker.skipped,
    reportPath: marker.reportPath,
    error: marker.error,
    rulesVersion: marker.rulesVersion,
  }
  try {
    ensureDir(legacyImportRoot())
    const file = stateFilePath()
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(full, null, 2), 'utf8')
    renameSync(tmp, file)
  } catch {
    /* لا نمنع البرنامج من العمل إن تعذّر حفظ العلامة */
  }
  return full
}

export function removeDirSafe(dir: string): void {
  try {
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}
