import type { Knex } from 'knex'
import * as path from 'path'
import * as fs from 'fs'

/**
 * إعدادات Knex لدعم MySQL مع LAN (host/port configurable عبر .env و settings.json)
 * @see docs/architecture.md:4.1
 * @see src/server/db/connection.ts:1
 */

// محاولة قراءة settings.json (Electron userData) إن وجد - fallback لـ .env
function decryptDbPassword(enc: string): string {
  if (!enc) return enc
  if (enc.startsWith('safe:')) {
    try {
      // حماية: قد يُستدعى خارج سياق Electron (مثل knex CLI أو اختبارات) -> نتجنب crash
      // نتحقق من وجود Electron قبل require
      let electron: { safeStorage?: { isEncryptionAvailable: () => boolean; decryptString: (b: Buffer) => string } } | null = null
      try {
        // require ديناميكي محمي - قد لا يكون electron متوفراً خارج Main process
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        electron = require('electron') as { safeStorage?: { isEncryptionAvailable: () => boolean; decryptString: (b: Buffer) => string } }
      } catch {
        electron = null
      }
      const safeStorage = electron?.safeStorage
      if (safeStorage?.isEncryptionAvailable && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(enc.slice(5), 'base64'))
      }
    } catch {}
  }
  if (enc.startsWith('aes:')) {
    try {
      const crypto = require('crypto') as typeof import('crypto')
      const envKey = process.env.SETTINGS_ENCRYPTION_KEY
      if (envKey && envKey.length >= 32) {
        const key = crypto.createHash('sha256').update(envKey).digest()
        const buf = Buffer.from(enc.slice(4), 'base64')
        const iv = buf.subarray(0, 12)
        const tag = buf.subarray(12, 28)
        const data = buf.subarray(28)
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAuthTag(tag)
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
      }
    } catch {}
  }
  if (enc.startsWith('b64:')) {
    try { return Buffer.from(enc.slice(4), 'base64').toString('utf8') } catch {}
  }
  return enc
}

function getSettingsJson(): Record<string, unknown> {
  try {
    // في بيئة Electron: app.getPath('userData')/settings.json
    // في بيئة Node العادية نحاول عدة مسارات
    const possiblePaths = [
      // في النسخة المثبّتة: إعدادات المستخدم في AppData (مجلد البرنامج غير قابل للكتابة)
      path.join(process.env.APPDATA || '', 'Vexnar', 'settings.json'),
      // بديل مشترك بين مستخدمي الجهاز (يكتبه المثبّت)
      path.join(process.env.ProgramData || 'C:\\ProgramData', 'Vexnar', 'settings.json'),
      path.join(process.cwd(), 'settings.json'),
      path.join(__dirname, '../../../settings.json'),
      // مسارات الإصدارات القديمة (ترحيل)
      path.join(process.env.APPDATA || '', 'كوسميتيك', 'settings.json'),
      path.join(process.env.APPDATA || '', 'cosmetic-store', 'settings.json'),
    ]
    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf-8')
        const json = JSON.parse(raw) as Record<string, unknown>
        if (typeof json.dbPassword === 'string') {
          const pw = json.dbPassword as string
          if (pw.startsWith('safe:') || pw.startsWith('aes:') || pw.startsWith('b64:')) {
            json.dbPassword = decryptDbPassword(pw)
          }
        }
        return json
      }
    }
  } catch {
    // تجاهل
  }
  return {}
}

/**
 * إزاحة المنطقة الزمنية المحلية بصيغة MySQL (`+01:00`).
 *
 * IMPORTANT: كانت الاتصالات تُثبَّت على `+00:00` بينما التطبيق يمرّر كائنات
 * `Date` محلية (منتصف ليل اليوم المحلي). كان mysql2 يحوّلها إلى UTC قبل
 * الإرسال، فيقرأها MySQL كأنها UTC وينتج عنها تاريخ منقوص بساعة كاملة —
 * ما يجعل تاريخ فاتورة الشراء يظهر بيوم سابق (مثال: 05/11 يُحفظ 04/11 23:00).
 * نستخدم الآن المنطقة المحلية في الطرفين (mysql2 + جلسة MySQL) لتبقى
 * التواريخ المتسلسلة (سجلات، تقارير، فواتير) مطابقة لتاريخ المستخدم.
 */
export function localTimezoneOffset(now: Date = new Date()): string {
  const off = -now.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${sign}${hh}:${mm}`
}

function getConnection(): Knex.StaticConnectionConfig {
  // يُقرأ fresh في كل استدعاء لضمان قراءة الإعدادات الجديدة بعد recreatePool
  // لا نستخدم cache ثابت لأن Settings قد تغير host/port
  const settingsJson = getSettingsJson() as {
    dbHost?: string
    dbPort?: number
    dbName?: string
    dbUser?: string
    dbPassword?: string
  }
  // الأولوية: ENV > settings.json > افتراضي
  const host = process.env.DB_HOST || (settingsJson.dbHost as string) || '127.0.0.1'
  const port = Number(process.env.DB_PORT || settingsJson.dbPort || 3306)
  const user = process.env.DB_USER || (settingsJson.dbUser as string) || 'root'
  const password =
    process.env.DB_PASSWORD !== undefined
      ? process.env.DB_PASSWORD
      : (settingsJson.dbPassword as string) || ''
  const database = process.env.DB_NAME || (settingsJson.dbName as string) || 'cosmetic_store'

  return {
    host,
    port,
    user,
    password,
    database,
    charset: 'utf8mb4',
    // 'local': تُرسَل كائنات Date بصيغة الوقت المحلي كما أدخلها المستخدم،
    // وجلسة MySQL أدناه تُضبط على نفس الإزاحة (كان '+00:00' يسبّب انزياح يوم كامل).
    timezone: 'local',
    supportBigNumbers: true,
    bigNumberStrings: false,
    dateStrings: true, // إرجاع التواريخ كـ string لتجنب مشاكل timezone
    connectTimeout: 10000,
  }
}

export function getKnexConfig(): Knex.Config {
  return {
    client: 'mysql2',
    connection: getConnection() as Knex.ConnectionConfig,
    pool: {
      // 3 كانت خانقة: نوافذ المبيعات + التقارير + التنبيهات تتنافس على نفس الاتصالات
      min: 2,
      max: 12,
      acquireTimeoutMillis: 10000,
      createTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      reapIntervalMillis: 1000,
      propagateCreateError: true,
      // afterCreate للتحقق من الترميز - فصل الاستعلامين لأن multipleStatements:false افتراضياً
      afterCreate: (conn: unknown, done: (err: unknown, conn: unknown) => void) => {
        const c = conn as { query: (sql: string, cb: (err: unknown) => void) => void }
        c.query('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci', (err) => {
          if (err) {
            done(err, conn)
            return
          }
          // نفس إزاحة mysql2 أعلاه حتى لا يُعاد تفسير الوقت المحلي كـ UTC
          c.query(`SET time_zone = '${localTimezoneOffset()}'`, (err2) => {
            done(err2, conn)
          })
        })
      },
    },
    migrations: {
      directory: path.join(__dirname, 'migrations'),
      extension: 'ts',
      tableName: 'knex_migrations',
      disableTransactions: true,
    },
    seeds: {
      directory: path.join(__dirname, 'seeds'),
      extension: 'ts',
    },
    // للـ LAN: تأكد من أن MySQL يقبل اتصالات خارجية (bind-address 0.0.0.0)
    // راجع docs/architecture.md:5.1
  }
}

const config: Knex.Config = getKnexConfig()

export default config

// تصدير مساعد للحصول على معلومات الاتصال (لـ health check وعرض حالة الشبكة)
export function getConnectionInfo(): { host: string; port: number; database: string; user: string } {
  const conn = getConnection() as { host: string; port: number; database: string; user: string }
  return { host: conn.host, port: conn.port, database: conn.database, user: conn.user }
}

/** الحقول التي يتحكم بها .env وتتقدم على settings.json. */
export function getDbEnvManaged(): {
  host: boolean
  port: boolean
  name: boolean
  user: boolean
  password: boolean
} {
  return {
    host: process.env.DB_HOST !== undefined,
    port: process.env.DB_PORT !== undefined,
    name: process.env.DB_NAME !== undefined,
    user: process.env.DB_USER !== undefined,
    password: process.env.DB_PASSWORD !== undefined,
  }
}

/**
 * إعداد الاتصال الفعلي بعد تطبيق الأولوية (ENV > settings.json > افتراضي).
 * للاستخدام داخل الخادم فقط — يشمل كلمة المرور المفكوكة.
 */
export function getEffectiveDbConfig(): {
  host: string
  port: number
  user: string
  password: string
  database: string
} {
  const conn = getConnection() as unknown as {
    host?: string
    port?: number
    user?: string
    password?: string
    database?: string
  }
  return {
    host: String(conn.host ?? ''),
    port: Number(conn.port) || 3306,
    user: String(conn.user ?? ''),
    password: String(conn.password ?? ''),
    database: String(conn.database ?? ''),
  }
}

