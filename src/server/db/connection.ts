import knex, { Knex } from 'knex'
import { getKnexConfig, getConnectionInfo } from './knexfile'

/**
 * إدارة pool لـ MySQL مع معالجة أخطاء الاتصال وحالة الاتصال
 * @see docs/architecture.md:4.1 + 5.2
 */

// حالة الاتصال الحية (للـ LAN monitor)
let isConnected = false
let lastError: string | null = null
let reconnectAttempts = 0
const MAX_RECONNECT_ATTEMPTS = 10

// إنشاء instance واحدة (singleton)
let dbInstance: Knex | null = null

function createInstance(): Knex {
  const freshConfig = getKnexConfig()
  const instance = knex(freshConfig)

  // معالجة أخطاء pool
  const pool = (instance.client as unknown as { pool?: { on?: (event: string, handler: (...args: unknown[]) => void) => void } }).pool
  if (pool && typeof pool.on === 'function') {
    pool.on('createFail', (_event: unknown, _err: unknown) => {
      isConnected = false
      lastError = String(_err)
      // eslint-disable-next-line no-console
      console.error('[DB Pool] createFail', _err)
    })
    // مراقبة فشل الحصول على اتصال (pool full / timeout)
    pool.on('acquireFail', (_event: unknown, _err: unknown) => {
      isConnected = false
      lastError = String(_err)
      // eslint-disable-next-line no-console
      console.error('[DB Pool] acquireFail - pool may be full', _err)
    })
  }

  return instance
}

export function getDb(): Knex {
  if (!dbInstance) {
    dbInstance = createInstance()
  }
  return dbInstance
}

// تم حذف export const db الثابت لتجنب stale reference بعد recreatePool
// استخدم getDb() دائماً للحصول على الـ instance الحالية

// حماية checkConnection من التضارب عبر dedup promise
let pendingCheck: Promise<{ isConnected: boolean; latencyMs: number; error?: string }> | null = null

/**
 * فحص الاتصال الحي (ping) - يُستدعى كل 5 ثوان من network.service
 * @returns { isConnected, latencyMs, error }
 */
export async function checkConnection(): Promise<{ isConnected: boolean; latencyMs: number; error?: string }> {
  if (pendingCheck) return pendingCheck
  const promise = (async () => {
    const start = Date.now()
    try {
      const conn = getDb()
      await conn.raw('SELECT 1 AS ping')
      isConnected = true
      lastError = null
      reconnectAttempts = 0
      return { isConnected: true, latencyMs: Date.now() - start }
    } catch (err) {
      isConnected = false
      const msg = err instanceof Error ? err.message : String(err)
      lastError = msg
      reconnectAttempts += 1
      return { isConnected: false, latencyMs: Date.now() - start, error: msg }
    }
  })()
  pendingCheck = promise
  try {
    return await promise
  } finally {
    pendingCheck = null
  }
}

/**
 * محاولة إعادة الاتصال مع backoff
 */
export async function reconnectWithBackoff(): Promise<boolean> {
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    return false
  }
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 30000)
  await new Promise((r) => setTimeout(r, delay))
  const result = await checkConnection()
  return result.isConnected
}

export function getConnectionStatus(): { isConnected: boolean; lastError: string | null; attempts: number; info: ReturnType<typeof getConnectionInfo> } {
  return {
    isConnected,
    lastError,
    attempts: reconnectAttempts,
    info: getConnectionInfo(),
  }
}

/**
 * إعادة إنشاء الـ pool (عند تغيير إعدادات الشبكة من Settings)
 * @see src/renderer/pages/Settings.tsx: الشبكة
 */
export async function recreatePool(): Promise<void> {
  if (dbInstance) {
    try {
      await dbInstance.destroy()
    } catch {
      // تجاهل
    }
    dbInstance = null
  }
  // إعادة إنشاء مع إعدادات جديدة (تُقرأ fresh من getKnexConfig عبر ENV/settings.json)
  dbInstance = createInstance()
  await checkConnection()
}

/**
 * إغلاق الـ pool عند إغلاق التطبيق
 */
export async function destroyPool(): Promise<void> {
  if (dbInstance) {
    await dbInstance.destroy()
    dbInstance = null
  }
  isConnected = false
}

/**
 * تنفيذ transaction مع retry عند deadlock
 */
export async function withTransaction<T>(
  fn: (trx: Knex.Transaction) => Promise<T>,
  retries = 3
): Promise<T> {
  let lastErr: unknown
  for (let i = 0; i < retries; i++) {
    try {
      const conn = getDb()
      return await conn.transaction(async (trx) => fn(trx))
    } catch (err) {
      lastErr = err
      const msg = err instanceof Error ? err.message : String(err)
      // إعادة محاولة فقط عند deadlock أو lock timeout
      if (msg.includes('Deadlock') || msg.includes('Lock wait timeout') || msg.includes('ER_LOCK_DEADLOCK')) {
        await new Promise((r) => setTimeout(r, 100 * (i + 1)))
        continue
      }
      throw err
    }
  }
  throw lastErr
}

// فحص أولي عند التحميل (غير blocking) - مع dedup لتجنب التضارب عند استيراد متعدد
void checkConnection().catch(() => {})

export default getDb
