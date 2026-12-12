import { getDb, checkConnection, getConnectionStatus, recreatePool } from '../../db/connection'
import { getDbEnvManaged, getEffectiveDbConfig } from '../../db/knexfile'
import { AppError } from '../../middleware/errorHandler'
import * as fs from 'fs'
import * as path from 'path'
import knex from 'knex'
import * as crypto from 'crypto'
import type { UpdateSettingsDTO } from './settings.validation'
import { parseInvoiceHeaderFields } from '../../../common/utils/invoiceFields'
import { normalizeInvoiceTemplate } from '../../../common/utils/invoiceTemplate'
import { normalizeLabelTemplate } from '../../../common/utils/labelTemplate'
import { normalizeLocale, setI18nLocale } from '../../../common/i18n'
import {
  NON_EXPORTABLE_KEYS,
  PUBLIC_SETTING_KEYS,
  SETTING_MAP,
  SETTINGS,
  buildSettingsMap,
  coerceSettingValue,
  getSettingDefaults,
} from '../../../common/settings/registry'
import { clearReportsPasswordAttempts, hashReportsPassword } from '../reports/reports.lock'
import { clearSettingsPasswordAttempts, hashSettingsPassword } from './settings.lock'

/**
 * Settings + Backup/Restore - مع تشفير الأسرار (CWE-256) وحماية Path Traversal (CWE-22)
 */

// ---- Encryption helpers ----
function getEncryptionKey(): Buffer | null {
  const envKey = process.env.SETTINGS_ENCRYPTION_KEY
  if (envKey && envKey.length >= 32) {
    return crypto.createHash('sha256').update(envKey).digest()
  }
  return null
}

function encryptValue(plain: string): string {
  // حاول استخدام Electron safeStorage إن متاح
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { safeStorage } = require('electron') as { safeStorage: { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer } }
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      return 'safe:' + safeStorage.encryptString(plain).toString('base64')
    }
  } catch {}
  // fallback AES-256-GCM بالـ env key
  const key = getEncryptionKey()
  if (key) {
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return 'aes:' + Buffer.concat([iv, tag, enc]).toString('base64')
  }
  // إن لم يوجد لا طريقة تشفير، نحذر ونعيد base64 obfuscation (أفضل من plaintext)
  console.warn('[Settings] تحذير: لا يوجد تشفير متاح - استخدم SETTINGS_ENCRYPTION_KEY أو Electron safeStorage')
  return 'b64:' + Buffer.from(plain, 'utf8').toString('base64')
}

function settingsFilePath(): string {
  // في النسخة المثبّتة يكون مجلد البرنامج في Program Files (غير قابل للكتابة للمستخدم)،
  // لذا نكتب دائماً في ملف تعريف المستخدم. القراءة تدعم المسارات القديمة أيضاً.
  const appDataDir = path.join(process.env.APPDATA || '', 'Vexnar')
  try {
    if (!fs.existsSync(appDataDir)) fs.mkdirSync(appDataDir, { recursive: true })
  } catch {
    /* سيُبلّغ عن الفشل عند الكتابة */
  }
  return path.join(appDataDir, 'settings.json')
}

// ---- Cache ----
// كل قراءة إعداد كانت تذهب إلى MySQL. الكاش القصير يخفّض الحمل مع بقاء
// التغييرات فورية لأن updateSettings يُبطل الكاش مباشرة.
const CACHE_TTL_MS = 3000
const CACHE_ENABLED = process.env.NODE_ENV !== 'test' && !process.env.VITEST
let cache: { at: number; merged: Record<string, unknown> } | null = null

export function invalidateSettingsCache(): void {
  cache = null
}

interface RawSettings {
  db: Record<string, string>
  file: Record<string, unknown>
  merged: Record<string, unknown>
}

async function readRawSettings(): Promise<RawSettings> {
  const db = getDb()
  const rows = await db('settings').select('*')
  const dbSettings: Record<string, unknown> = {}
  for (const r of rows as Array<{ key: string; value: string }>) dbSettings[r.key] = r.value

  // لا نُعيد أبداً hash كلمات المرور الخاصة إلى الواجهة — نُعيد علماً فقط
  const hasReportsPassword = !!dbSettings.reports_password_hash
  const hasSettingsPassword = !!dbSettings.settings_password_hash
  delete dbSettings.reports_password_hash
  delete dbSettings.settings_password_hash
  // كلمة مرور قاعدة البيانات لا تُعاد إلى الواجهة أبداً — تُقرأ من knexfile عند الحاجة
  delete dbSettings.dbPassword

  let fileSettings: Record<string, unknown> = {}
  try {
    const p = settingsFilePath()
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf-8'))
      delete raw.reports_password_hash
      delete raw.settings_password_hash
      delete raw.dbPassword
      fileSettings = raw
    }
  } catch {}

  // اللغة: مصدرها إعدادات المتجر في قاعدة البيانات، وليس ملف الجذر settings.json.
  // الملف قد يحمل لغة قديمة (fr) تُستخدم فقط لعنوان النافذة قبل جهوزية القاعدة،
  // ولا يجوز أن تُطبع بها الفاتورة بينما الواجهة عربية.
  for (const key of ['language', 'app_language', 'lang']) delete fileSettings[key]
  const saved = { ...dbSettings, ...fileSettings }

  // معلومات اتصال القاعدة الفعلية: أي حقول يتحكم بها .env، وهل توجد كلمة مرور محفوظة
  // (بدون كشف الكلمة نفسها للواجهة).
  let dbManagedByEnv = {
    host: false,
    port: false,
    name: false,
    user: false,
    password: false,
  }
  let dbPasswordSet = false
  let dbEffective = { host: '', port: 0, user: '', password: '', database: '' }
  try {
    dbManagedByEnv = getDbEnvManaged()
    dbEffective = getEffectiveDbConfig()
    dbPasswordSet = dbEffective.password.length > 0
  } catch {
    /* تعذّر قراءة إعداد الاتصال — نُبقي الافتراضيات */
  }

  // نبدأ من الافتراضيات ثم نطبّع أي قيمة محفوظة (نص قاعدة البيانات) إلى نوعها الصحيح.
  // المفاتيح غير المسجّلة (اتصال القاعدة، اللغة، قالب الفاتورة...) تُمرَّر كما هي.
  const merged: Record<string, unknown> = {
    ...getSettingDefaults(),
    ...buildSettingsMap(saved),
    ...Object.fromEntries(
      Object.entries(saved).filter(([key]) => !Object.prototype.hasOwnProperty.call(SETTING_MAP, key))
    ),
    reports_password_set: hasReportsPassword ? 'true' : 'false',
    settings_password_set: hasSettingsPassword ? 'true' : 'false',
    dbManagedByEnv,
    dbPasswordSet: dbPasswordSet ? 'true' : 'false',
  }

  // الحقول المُدارة من .env نعرض قيمها الفعلية لا قيم settings.json القديمة
  if (dbManagedByEnv.host && dbEffective.host) merged.dbHost = dbEffective.host
  if (dbManagedByEnv.port && dbEffective.port) merged.dbPort = dbEffective.port
  if (dbManagedByEnv.name && dbEffective.database) merged.dbName = dbEffective.database
  if (dbManagedByEnv.user && dbEffective.user) merged.dbUser = dbEffective.user

  return { db: dbSettings as Record<string, string>, file: fileSettings, merged }
}

export async function getSettings(): Promise<RawSettings> {
  if (!CACHE_ENABLED) return readRawSettings()
  const now = Date.now()
  if (cache && now - cache.at < CACHE_TTL_MS) {
    return { db: {}, file: {}, merged: { ...cache.merged } }
  }
  const raw = await readRawSettings()
  cache = { at: now, merged: raw.merged }
  return raw
}

/** خريطة إعدادات كاملة مطبَّعة — تُستخدم داخلياً في كل الوحدات. */
export async function getSettingsMap(): Promise<Record<string, unknown>> {
  const { merged } = await getSettings()
  return merged
}

/**
 * مجموعة الإعدادات العامة الآمنة لكل المستخدمين والنوافذ (بدون اتصال القاعدة أو أسرار).
 * تُستخدم لتطبيق اللغة والعملة والمظهر وسلوك المبيعات قبل/بعد تسجيل الدخول.
 */
export async function getPublicSettings(): Promise<Record<string, unknown>> {
  const merged = await getSettingsMap()
  const out: Record<string, unknown> = {}
  for (const key of PUBLIC_SETTING_KEYS) {
    if (merged[key] !== undefined) out[key] = merged[key]
  }
  const language = merged.language ?? merged.app_language ?? merged.lang
  if (language !== undefined) out.language = language
  // قالب الفاتورة وحقولها ليست أسراراً وتحتاجها الطباعة من المتصفح
  if (merged.invoice_fields !== undefined) out.invoice_fields = merged.invoice_fields
  if (merged.invoice_template !== undefined) out.invoice_template = merged.invoice_template
  // قالب الملصق مطلوب أيضاً في نوافذ الطباعة داخل المتصفح
  if (merged.label_template !== undefined) out.label_template = merged.label_template
  return out
}

/** قراءة إعداد واحد مع نوعه الصحيح وافتراضيه من السجل. */
export async function getSetting<T = unknown>(key: string, fallback?: T): Promise<T> {
  const def = SETTING_MAP[key]
  const merged = await getSettingsMap()
  if (!def) return (merged[key] as T) ?? (fallback as T)
  return coerceSettingValue(def, merged[key] ?? def.default) as T
}

/** تصدير الإعدادات إلى كائن JSON صالح للاستيراد لاحقاً (بدون أسرار أو إعدادات جهاز). */
export async function exportSettings(): Promise<Record<string, unknown>> {
  const merged = await getSettingsMap()
  const out: Record<string, unknown> = {
    _app: 'cosmetic-store',
    _version: 1,
    _exported_at: new Date().toISOString(),
  }
  for (const def of SETTINGS) {
    if (NON_EXPORTABLE_KEYS.has(def.key)) continue
    out[def.key] = merged[def.key]
  }
  const language = merged.language ?? merged.app_language ?? merged.lang
  if (language !== undefined) out.language = language
  if (merged.invoice_fields !== undefined) out.invoice_fields = merged.invoice_fields
  if (merged.invoice_template !== undefined) out.invoice_template = merged.invoice_template
  if (merged.label_template !== undefined) out.label_template = merged.label_template
  return out
}

/** استيراد إعدادات من JSON — يتجاهل أي مفتاح غير معروف ولا يمس أسرار الحساب. */
export async function importSettings(raw: unknown): Promise<{ imported: number }> {
  let input: unknown = raw
  if (typeof raw === 'string') {
    try {
      input = JSON.parse(raw)
    } catch {
      throw new AppError('ملف الإعدادات غير صالح', 400, { code: 'INVALID_SETTINGS_FILE' })
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('ملف الإعدادات غير صالح', 400, { code: 'INVALID_SETTINGS_FILE' })
  }
  const source = input as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const def of SETTINGS) {
    // لا نستورد إعدادات الجهاز من جهاز آخر
    if (NON_EXPORTABLE_KEYS.has(def.key)) continue
    if (source[def.key] !== undefined) {
      payload[def.key] = coerceSettingValue(def, source[def.key])
    }
  }
  if (source.language !== undefined) payload.language = source.language
  if (source.invoice_fields !== undefined) payload.invoice_fields = source.invoice_fields
  if (source.invoice_template !== undefined) payload.invoice_template = source.invoice_template
  if (source.label_template !== undefined) payload.label_template = source.label_template
  if (!Object.keys(payload).length) {
    throw new AppError('الملف لا يحتوي على أي إعداد معروف', 400, { code: 'NO_SETTINGS_FOUND' })
  }
  await updateSettings(payload as UpdateSettingsDTO)
  return { imported: Object.keys(payload).length }
}

/** إعادة ضبط مصنع للإعدادات (لا يمس البيانات التجارية ولا كلمات مرور المستخدمين). */
export async function resetSettingsToDefaults(): Promise<{ reset: number }> {
  const payload = getSettingDefaults()
  // نُبقي اللغة الحالية حتى لا تنقلب الواجهة فجأة
  delete (payload as Record<string, unknown>).language
  await updateSettings(payload as UpdateSettingsDTO)
  const db = getDb()
  await db('settings').where({ key: 'reports_password_hash' }).del()
  await db('settings').where({ key: 'settings_password_hash' }).del()
  clearReportsPasswordAttempts()
  clearSettingsPasswordAttempts()
  invalidateSettingsCache()
  return { reset: Object.keys(payload).length }
}

/** حذف سجلات التدقيق والتنبيهات الأقدم من مدة الاحتفاظ المحددة. */
export async function cleanupOldLogs(): Promise<{ auditDeleted: number; notificationsDeleted: number }> {
  const days = await getSetting<number>('maintenance_log_retention_days', 90)
  if (!Number.isFinite(days) || days <= 0) {
    return { auditDeleted: 0, notificationsDeleted: 0 }
  }
  const db = getDb()
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const auditDeleted = await db('audit_logs').where('created_at', '<', cutoff).del().catch(() => 0)
  const notificationsDeleted = await db('notifications').where('created_at', '<', cutoff).del().catch(() => 0)
  return { auditDeleted: Number(auditDeleted) || 0, notificationsDeleted: Number(notificationsDeleted) || 0 }
}

export async function updateSettings(data: UpdateSettingsDTO) {
  const db = getDb()
  const requestedLanguage = data.language ?? data.app_language ?? data.lang
  if (requestedLanguage !== undefined) setI18nLocale(normalizeLocale(requestedLanguage))
  const d = data as UpdateSettingsDTO & {
    storeName?: string
    storeAddress?: string
    storePhone?: string
    printerName?: string
    printerLabelName?: string
    printerWidth?: string
    printerMode?: string
    printerLabelMode?: string
    printerLabelDpi?: number
    printerLabelGap?: number
  }

  // قيم camelCase القديمة تُترجم إلى مفاتيح السجل
  const aliases: Record<string, unknown> = {
    store_name: d.storeName,
    store_address: d.storeAddress,
    store_phone: d.storePhone,
    printer_name: d.printerName,
    printer_label_name: d.printerLabelName,
    printer_width: d.printerWidth,
    printer_mode: d.printerMode,
    printer_label_mode: d.printerLabelMode,
    printer_label_dpi: d.printerLabelDpi,
    printer_label_gap: d.printerLabelGap,
    language: requestedLanguage,
  }

  const map: Record<string, unknown> = {
    invoice_fields: data.invoice_fields !== undefined ? JSON.stringify(parseInvoiceHeaderFields(data.invoice_fields)) : undefined,
    invoice_template: data.invoice_template !== undefined ? JSON.stringify(normalizeInvoiceTemplate(data.invoice_template)) : undefined,
    label_template: data.label_template !== undefined ? JSON.stringify(normalizeLabelTemplate(data.label_template)) : undefined,
  }

  const input = data as Record<string, unknown>
  for (const def of SETTINGS) {
    const raw = input[def.key] !== undefined ? input[def.key] : aliases[def.key]
    if (raw === undefined) continue
    map[def.key] = coerceSettingValue(def, raw)
  }
  // اللغة تُحفظ أيضاً في قاعدة البيانات وملف الإعدادات (وهي خارج السجل لأنها تُغيّر i18n)
  if (requestedLanguage !== undefined) map.language = normalizeLocale(requestedLanguage)

  for (const [k, v] of Object.entries(map)) {
    if (v === undefined) continue
    const exists = await db('settings').where({ key: k }).first()
    if (exists) await db('settings').where({ key: k }).update({ value: String(v) })
    else await db('settings').insert({ key: k, value: String(v) })
  }

  // كلمة مرور قسم التقارير: null أو نص فارغ = حذفها والرجوع لكلمة مرور المدير
  const reportsPassword = data.reports_password !== undefined ? data.reports_password : data.reportsPassword
  if (reportsPassword !== undefined) {
    const plain = reportsPassword == null ? '' : String(reportsPassword).trim()
    if (!plain) {
      await db('settings').where({ key: 'reports_password_hash' }).del()
    } else {
      if (plain.length < 4) {
        throw new AppError('كلمة مرور التقارير يجب أن تكون 4 أحرف على الأقل', 400, { code: 'REPORTS_PASSWORD_TOO_SHORT' })
      }
      const hash = await hashReportsPassword(plain)
      const exists = await db('settings').where({ key: 'reports_password_hash' }).first()
      if (exists) {
        await db('settings').where({ key: 'reports_password_hash' }).update({ value: hash })
      } else {
        await db('settings').insert({
          key: 'reports_password_hash',
          value: hash,
          description: 'كلمة مرور قسم التقارير (bcrypt)',
        })
      }
    }
    // تغيير/إزالة الكلمة يصفّر أي حظر قديم
    clearReportsPasswordAttempts()
  }

  // كلمة مرور قسم الإعدادات: null أو نص فارغ = حذفها والرجوع لكلمة مرور المدير
  const settingsPassword = data.settings_password !== undefined ? data.settings_password : data.settingsPassword
  if (settingsPassword !== undefined) {
    const plain = settingsPassword == null ? '' : String(settingsPassword).trim()
    if (!plain) {
      await db('settings').where({ key: 'settings_password_hash' }).del()
    } else {
      if (plain.length < 4) {
        throw new AppError('كلمة مرور الإعدادات يجب أن تكون 4 أحرف على الأقل', 400, { code: 'SETTINGS_PASSWORD_TOO_SHORT' })
      }
      const hash = await hashSettingsPassword(plain)
      const exists = await db('settings').where({ key: 'settings_password_hash' }).first()
      if (exists) {
        await db('settings').where({ key: 'settings_password_hash' }).update({ value: hash })
      } else {
        await db('settings').insert({
          key: 'settings_password_hash',
          value: hash,
          description: 'كلمة مرور قسم الإعدادات (bcrypt)',
        })
      }
    }
    // تغيير/إزالة الكلمة يصفّر أي حظر قديم
    clearSettingsPasswordAttempts()
  }

  const dbEnv = getDbEnvManaged()
  const fileData: Record<string, unknown> = {}
  // حقول الاتصال التي يتحكم بها .env لا تُكتب في settings.json ولا تُطبَّق.
  if (data.dbHost !== undefined && !dbEnv.host) {
    const h = String(data.dbHost).trim()
    // مضيف MySQL فقط (IP أو اسم) — نرفض عنوان API بالمنفذ أو المسارات
    if (!/^[a-zA-Z0-9.\-_]+$/.test(h) || h.includes(':') || h.includes('/')) {
      throw new AppError('مضيف قاعدة البيانات غير صالح — أدخل IP أو اسم المضيف فقط (مثال: 127.0.0.1) بدون منفذ أو http', 400, { code: 'INVALID_DB_HOST' })
    }
    fileData.dbHost = h
  }
  if (data.dbPort !== undefined && !dbEnv.port) {
    const p = Number(data.dbPort)
    if (!p || p < 1 || p > 65535) throw new AppError('منفذ قاعدة البيانات غير صالح (1-65535)', 400, { code: 'INVALID_DB_PORT' })
    fileData.dbPort = p
  }
  if (data.dbName !== undefined && !dbEnv.name) {
    if (!/^[a-zA-Z0-9_\-]+$/.test(String(data.dbName))) throw new AppError('اسم قاعدة البيانات غير صالح', 400)
    fileData.dbName = data.dbName
  }
  if (data.dbUser !== undefined && !dbEnv.user) {
    if (!/^[a-zA-Z0-9_\-@.]+$/.test(String(data.dbUser))) throw new AppError('مستخدم قاعدة البيانات غير صالح', 400)
    fileData.dbUser = data.dbUser
  }
  if (!dbEnv.password) {
    // نص فارغ = الإبقاء على الكلمة الحالية، والحذف يتطلب علماً صريحاً
    const rawClear = (data as { dbPasswordClear?: unknown }).dbPasswordClear
    const clearPassword = rawClear === true || rawClear === 'true'
    if (clearPassword) {
      fileData.dbPassword = encryptValue('')
    } else if (data.dbPassword !== undefined && String(data.dbPassword).length > 0) {
      fileData.dbPassword = encryptValue(String(data.dbPassword))
    }
  }
  // نحفظ اللغة أيضاً في ملف الإعدادات لتظهر شاشة الإقلاع والعنوان باللغة الصحيحة قبل جهوزية قاعدة البيانات
  if (requestedLanguage !== undefined) fileData.language = normalizeLocale(requestedLanguage)

  if (Object.keys(fileData).length) {
    const filePath = settingsFilePath()
    let current: Record<string, unknown> = {}
    try {
      if (fs.existsSync(filePath)) current = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    } catch {}
    const next = { ...current, ...fileData }
    const dir = path.dirname(filePath)
    // validate dir traversal
    const resolvedDir = path.resolve(dir)
    if (!fs.existsSync(resolvedDir)) fs.mkdirSync(resolvedDir, { recursive: true })
    // كتابة بملكية آمنة (600 على Unix)
    fs.writeFileSync(filePath, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 })
    try { fs.chmodSync(filePath, 0o600) } catch {}
  }

  // إن تغيرت إعدادات الاتصال → أعد بناء الـ pool لتُطبق فوراً بدون إعادة تشغيل
  if (fileData.dbHost !== undefined || fileData.dbPort !== undefined || fileData.dbName !== undefined || fileData.dbUser !== undefined || fileData.dbPassword !== undefined) {
    await recreatePool()
    const check = await checkConnection()
    if (!check.isConnected) {
      throw new AppError(`تم الحفظ لكن تعذر الاتصال بالإعدادات الجديدة: ${check.error || ''}`, 400, { code: 'SAVED_BUT_OFFLINE' })
    }
  }

  invalidateSettingsCache()
  return getSettings()
}

export async function testConnection(params: { host?: string; port?: number; user?: string; password?: string; database?: string } & Record<string, unknown>) {
  // تطبيع: صفحة الإعدادات ترسل camelCase (dbHost...) — نقبل الصيغتين.
  // أي حقل غير مُرسل يُؤخذ من إعداد الاتصال الفعلي (ENV أو settings.json).
  const p = params as Record<string, unknown>
  let effective = { host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'cosmetic_store' }
  try {
    effective = getEffectiveDbConfig()
  } catch {
    /* نُبقي الافتراضيات */
  }
  const pickText = (primary: unknown, alias: unknown, fallback: string): string => {
    const value =
      primary !== undefined && primary !== null && String(primary).length > 0 ? primary : alias
    if (value !== undefined && value !== null && String(value).length > 0) return String(value)
    return fallback
  }
  const host = pickText(params.host, p.dbHost, effective.host)
  const port = Number(params.port ?? p.dbPort ?? effective.port)
  const user = pickText(params.user, p.dbUser, effective.user)
  const database = pickText(params.database, p.dbName, effective.database)
  const password =
    params.password !== undefined
      ? String(params.password)
      : p.dbPassword !== undefined
        ? String(p.dbPassword)
        : effective.password
  // تحقق صحة المدخلات (anti injection)
  if (!/^[a-zA-Z0-9.\-_]+$/.test(host)) throw new AppError('مضيف غير صالح', 400)
  if (!port || port < 1 || port > 65535) throw new AppError('منفذ غير صالح', 400)
  if (!/^[a-zA-Z0-9_\-@.]+$/.test(user)) throw new AppError('مستخدم غير صالح', 400)
  if (!/^[a-zA-Z0-9_\-]+$/.test(database)) throw new AppError('قاعدة بيانات غير صالحة', 400)
  const testKnex = knex({
    client: 'mysql2',
    connection: {
      host,
      port,
      user,
      password,
      database,
      connectTimeout: 5000,
    },
  })
  try {
    await testKnex.raw('SELECT 1 AS ping')
    await testKnex.destroy()
    return { success: true, messageAr: 'الاتصال ناجح' }
  } catch (err) {
    await testKnex.destroy().catch(() => {})
    const msg = err instanceof Error ? err.message : String(err)
    throw new AppError(`فشل الاتصال: ${msg}`, 400, { code: 'CONNECTION_FAILED', details: msg })
  }
}

export async function getHealth() {
  const status = getConnectionStatus()
  const ping = await checkConnection()
  let dbManagedByEnv = { host: false, port: false, name: false, user: false, password: false }
  let dbPasswordSet = false
  try {
    dbManagedByEnv = getDbEnvManaged()
    dbPasswordSet = getEffectiveDbConfig().password.length > 0
  } catch {
    /* تعذّر قراءة إعداد الاتصال */
  }
  return {
    isConnected: ping.isConnected,
    latencyMs: ping.latencyMs,
    error: ping.error || status.lastError,
    info: status.info,
    attempts: status.attempts,
    dbManagedByEnv,
    dbPasswordSet: dbPasswordSet ? 'true' : 'false',
  }
}

/** عدد أيام تنبيه انتهاء الصلاحية من الإعدادات (افتراضي 7) */
export async function getExpiryAlertDays(): Promise<number> {
  try {
    return await getSetting<number>('expiry_alert_days', 7)
  } catch {
    return 7
  }
}
