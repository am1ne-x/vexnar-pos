import type { Request, Response, NextFunction } from 'express'
import { getDb } from '../db/connection'

/**
 * فحص الاتصال قبل العمليات الحرجة (بيع/شراء)
 * يمنع العمليات عند انقطاع LAN
 * @see docs/architecture.md:5.2
 */

let lastCheck = 0
let cachedConnected = true
const CACHE_MS = 3000
// M12: dedupe promise لمنع thundering herd عند تزامن طلبات
let pendingCheck: Promise<boolean> | null = null

function dbError(msg: string) {
  const err = new Error('DB_DISCONNECTED') as Error & { status?: number; messageAr?: string; code?: string }
  err.status = 503
  err.messageAr = msg
  err.code = 'DB_DISCONNECTED'
  return err
}

async function pingDb(): Promise<boolean> {
  if (pendingCheck) return pendingCheck
  pendingCheck = (async () => {
    const db = getDb()
    await db.raw('SELECT 1 AS ping')
    return true
  })()
  try {
    const ok = await pendingCheck
    return ok
  } finally {
    pendingCheck = null
  }
}

export async function connectionCheck(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (req.path.includes('/health')) {
    next()
    return
  }
  const now = Date.now()
  if (now - lastCheck < CACHE_MS) {
    if (!cachedConnected) throw dbError('غير متصل بقاعدة البيانات - تحقق من الشبكة')
    next()
    return
  }
  try {
    await pingDb()
    cachedConnected = true
    lastCheck = now
    next()
  } catch {
    cachedConnected = false
    lastCheck = now
    throw dbError('غير متصل بقاعدة البيانات - تحقق من الشبكة أو إعدادات MySQL')
  }
}

/**
 * للـ IPC: تحقق قبل تنفيذ service من Main
 */
export async function ensureConnected(): Promise<void> {
  const db = getDb()
  await db.raw('SELECT 1 AS ping')
}
