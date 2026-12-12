/**
 * ربط النسخة بالحاسوب (منع نقل البرنامج إلى جهاز آخر).
 *
 * الفكرة:
 *  - عند التثبيت يكتب المشغّل ملف `device.binding` في جذر التثبيت
 *    (بجانب مجلدَي `app` و`mysql`) وفيه بصمة عتاد الحاسوب.
 *  - في كل تشغيل يقرأ التطبيق الملف ويعيد حساب البصمة من الجهاز الحالي.
 *  - إن نسخ الزبون مجلد البرنامج إلى حاسوب آخر، اختلفت البصمة فيُرفض التشغيل.
 *
 * مصادر البصمة من سجل ويندوز فقط (بلا WMI وبلا استعلامات بطيئة):
 *  - ComputerHardwareId: مشتق من عتاد الجهاز ويبقى بعد إعادة تثبيت ويندوز.
 *  - MachineGuid: هوية تثبيت ويندوز، خطة بديلة إن غاب الأول (ويندوز قبل 1607).
 *
 * الحد المعروف: من يفكّ الحزمة ويعدّل الفحص يستطيع تجاوزه. الهدف إيقاف النسخ
 * العابر لا حماية مطلقة بلا خادم أو عتاد.
 */
import { execFileSync } from 'child_process'
import { createHash, createHmac } from 'crypto'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

export const BINDING_FILE_NAME = 'device.binding'
export const BINDING_VERSION = 1

/** مفتاح التوقيع المضمّن — هدفه منع التعديل العابر على ملف الربط. */
const SIGNING_KEY = '7f3c9a1e5b2d8460c1f7a9e3d5b8042618cf3ae7d9b1524c6e8a0f3b7d1c5e92'

const HW_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\SystemInformation'
const HW_VALUE = 'ComputerHardwareId'
const GUID_KEY = 'HKLM\\SOFTWARE\\Microsoft\\Cryptography'
const GUID_VALUE = 'MachineGuid'

export interface HardwareSignals {
  /** قيمة ComputerHardwareId مطبّعة، أو نص فارغ. */
  hw: string
  /** قيمة MachineGuid مطبّعة، أو نص فارغ. */
  guid: string
}

export interface BindingRecord {
  v: number
  hw: string
  guid: string
  serial: string
  boundAt: string
  sig: string
}

export type BindingProblem = 'missing' | 'unreadable' | 'tampered' | 'mismatch' | 'unsupported'

export interface BindingCheckResult {
  ok: boolean
  /** لم يُفعَّل الفحص (وضع التطوير أو بناء غير مثبّت). */
  skipped?: boolean
  problem?: BindingProblem
  record?: BindingRecord
  bindingPath?: string
}

/** تطبيع قيمة من السجل: إزالة الأقواس والمسافات وتوحيد الحالة. */
export function normalizeSignal(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^\{+|\}+$/g, '').trim().toUpperCase()
}

/** بصمة إشارة واحدة (hex). تُستخدم للمقارنة دون تخزين القيمة الخام. */
export function hashSignal(kind: 'hw' | 'guid', value: string): string {
  return createHash('sha256')
    .update(`vexnar:${kind}:${normalizeSignal(value)}`, 'utf8')
    .digest('hex')
}

/** نص التوقيع الذي يُوقَّع بـHMAC. */
export function signaturePayload(record: Omit<BindingRecord, 'sig'>): string {
  return [record.v, record.hw, record.guid, record.serial, record.boundAt].join('|')
}

export function signRecord(record: Omit<BindingRecord, 'sig'>): string {
  return createHmac('sha256', SIGNING_KEY).update(signaturePayload(record), 'utf8').digest('hex')
}

/** ينشئ سجل ربط صالحًا من إشارات الجهاز الحالي. */
export function createBindingRecord(
  signals: HardwareSignals,
  serial: string,
  boundAt: string = new Date().toISOString(),
): BindingRecord {
  const hw = normalizeSignal(signals.hw)
  const guid = normalizeSignal(signals.guid)
  const base: Omit<BindingRecord, 'sig'> = {
    v: BINDING_VERSION,
    hw: hw ? hashSignal('hw', hw) : '',
    guid: guid ? hashSignal('guid', guid) : '',
    serial: (serial ?? '').trim(),
    boundAt,
  }
  return { ...base, sig: signRecord(base) }
}

/** يقرأ قيمة من سجل ويندوز عبر `reg.exe` (سريع ولا يحتاج صلاحيات إضافية). */
export function readRegistryValue(key: string, valueName: string): string | null {
  try {
    const output = execFileSync('reg.exe', ['query', key, '/v', valueName], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    })
    return parseRegQueryOutput(output, valueName)
  } catch {
    return null
  }
}

/** يستخرج القيمة من مخرجات `reg query` (تعمل مع المسافات داخل القيمة). */
export function parseRegQueryOutput(output: string, valueName: string): string | null {
  const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^\\s*${escaped}\\s+REG_\\w+\\s+(.*)$`, 'i')
  for (const line of output.split(/\r?\n/)) {
    const match = pattern.exec(line)
    if (match) {
      const value = match[1].trim()
      return value.length > 0 ? value : null
    }
  }
  return null
}

/** يقرأ إشارات العتاد الحالية من سجل ويندوز. */
export function readHardwareSignals(): HardwareSignals {
  return {
    hw: normalizeSignal(readRegistryValue(HW_KEY, HW_VALUE)),
    guid: normalizeSignal(readRegistryValue(GUID_KEY, GUID_VALUE)),
  }
}

/** هل السجل صالح البنية والتوقيع؟ */
export function verifyRecordSignature(record: BindingRecord): boolean {
  if (!record || record.v !== BINDING_VERSION) return false
  if (typeof record.hw !== 'string' || typeof record.guid !== 'string') return false
  if (typeof record.serial !== 'string' || typeof record.boundAt !== 'string') return false
  if (!record.sig || record.sig.length !== 64) return false
  const base: Omit<BindingRecord, 'sig'> = {
    v: record.v,
    hw: record.hw,
    guid: record.guid,
    serial: record.serial,
    boundAt: record.boundAt,
  }
  return signRecord(base) === record.sig
}

/**
 * هل الجهاز الحالي هو الجهاز الذي رُبطت به النسخة؟
 * يكفي تطابق إشارة واحدة قوية (العتاد أو هوية ويندوز).
 */
export function bindingMatches(record: BindingRecord, current: HardwareSignals): boolean {
  const hw = normalizeSignal(current.hw)
  const guid = normalizeSignal(current.guid)
  if (record.hw && hw && record.hw === hashSignal('hw', hw)) return true
  if (record.guid && guid && record.guid === hashSignal('guid', guid)) return true
  return false
}

/** يتحقق من سجل كائن (قادم من JSON) مقابل الجهاز الحالي. */
export function verifyBindingRecord(record: unknown, current: HardwareSignals): BindingCheckResult {
  if (!record || typeof record !== 'object') return { ok: false, problem: 'unreadable' }
  const candidate = record as BindingRecord
  if (!verifyRecordSignature(candidate)) return { ok: false, problem: 'tampered' }
  if (!bindingMatches(candidate, current)) return { ok: false, problem: 'mismatch', record: candidate }
  return { ok: true, record: candidate }
}

export function serializeRecord(record: BindingRecord): string {
  return JSON.stringify(record)
}

export function parseRecord(text: string): BindingRecord | null {
  try {
    const parsed = JSON.parse(text) as BindingRecord
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

/** جذر التثبيت من مسار التنفيذ: `<root>\app\Vexnar.exe` ← `<root>`. */
export function resolveInstallRoot(execPath: string): string {
  return dirname(dirname(execPath))
}

/** هل هذا تثبيت حقيقي (لا بناء تطوير داخل dist)؟ */
export function looksLikeInstall(root: string): boolean {
  return (
    existsSync(join(root, 'mysql', 'bin', 'mysqld.exe')) ||
    existsSync(join(root, BINDING_FILE_NAME)) ||
    existsSync(join(root, 'role.txt')) ||
    existsSync(join(root, 'client.json')) ||
    existsSync(join(root, 'version.txt'))
  )
}

export interface CheckInstalledOptions {
  execPath: string
  packaged: boolean
  /** مسار ملف الربط (افتراضيًا جذر التثبيت). */
  bindingPath?: string
  /** حقن الإشارات في الاختبارات. */
  signals?: HardwareSignals
}

/**
 * فحص الربط للتطبيق المثبّت.
 * يتخطى الفحص في التطوير أو في بناء غير مثبّت (dist/win-unpacked).
 */
export function checkInstalledBinding(options: CheckInstalledOptions): BindingCheckResult {
  if (!options.packaged) return { ok: true, skipped: true }

  const root = resolveInstallRoot(options.execPath)
  const bindingPath = options.bindingPath ?? join(root, BINDING_FILE_NAME)
  if (!options.bindingPath && !looksLikeInstall(root)) return { ok: true, skipped: true }

  if (!existsSync(bindingPath)) return { ok: false, problem: 'missing', bindingPath }

  let text: string
  try {
    text = readFileSync(bindingPath, 'utf8')
  } catch {
    return { ok: false, problem: 'unreadable', bindingPath }
  }

  const record = parseRecord(text)
  if (!record) return { ok: false, problem: 'unreadable', bindingPath }

  const signals = options.signals ?? readHardwareSignals()
  const result = verifyBindingRecord(record, signals)
  return { ...result, bindingPath }
}

/** يكتب سجل الربط (يستخدمه المشغّل عند التثبيت، وأدوات الاختبار). */
export function writeBindingFile(bindingPath: string, record: BindingRecord): void {
  writeFileSync(bindingPath, serializeRecord(record), 'utf8')
}

/** رسالة عربية واضحة تُعرض للزبون عند رفض التشغيل. */
export function bindingProblemMessage(problem: BindingProblem | undefined): string {
  switch (problem) {
    case 'missing':
      return 'لم يُعثر على ملف ربط هذه النسخة.\nأعد تثبيت Vexnar من فلاشة Vexnar على هذا الحاسوب.'
    case 'unreadable':
      return 'ملف ربط النسخة غير صالح.\nأعد تثبيت Vexnar من فلاشة Vexnar على هذا الحاسوب.'
    case 'tampered':
      return 'ملف ربط النسخة تعرّض للتعديل.\nأعد تثبيت Vexnar من فلاشة Vexnar على هذا الحاسوب.'
    case 'unsupported':
      return 'هذا الحاسوب لا يوفّر بيانات كافية للربط.\nتواصل مع دعم Vexnar.'
    case 'mismatch':
    default:
      return 'هذه النسخة مربوطة بحاسوب آخر.\nVexnar يعمل فقط على الحاسوب الذي ثُبّت عليه.\nللانتقال إلى حاسوب جديد تواصل مع دعم Vexnar.'
  }
}
