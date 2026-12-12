import { BrowserWindow, ipcMain } from 'electron'
import type { AuthUser } from '../../server/middleware/auth'
import { verifyToken } from '../../server/middleware/auth'
import * as settingsService from '../../server/modules/settings/settings.service'
import { setRuntimeSettings } from '../runtime'
import { allowPhoneThroughFirewall } from '../services/firewall.service'
import {
  getPhoneStatus,
  isLanEnabled,
  restartLanServer,
  syncLanServer,
  type LanStatus,
} from '../services/lan.service'

/**
 * قنوات بطاقة «الهاتف» في الإعدادات.
 * كل القنوات تتطلب جلسة مدير، مثل قنوات الإعدادات تمامًا.
 */

interface PhoneStatusPayload extends LanStatus {
  /** رابط صفحة الإعداد (HTTP قبل تثبيت الشهادة) أو رابط البرنامج */
  link: string
  /** رابط الواجهة عبر HTTPS */
  appUrl: string
  /** صورة QR كـ data URL */
  qr: string | null
  /** الشهادة جاهزة؟ */
  certReady: boolean
}

function assertAdmin(authToken?: string): AuthUser {
  if (!authToken) {
    const err = new Error('غير مصرح - يجب تسجيل الدخول') as Error & {
      status?: number
      code?: string
      messageAr?: string
    }
    err.status = 401
    err.code = 'UNAUTHORIZED'
    err.messageAr = 'غير مصرح - يجب تسجيل الدخول'
    throw err
  }
  const user = verifyToken(authToken)
  if (!user) {
    const err = new Error('انتهت الجلسة - سجّل الدخول مجدداً') as Error & {
      status?: number
      code?: string
      messageAr?: string
    }
    err.status = 401
    err.code = 'INVALID_TOKEN'
    err.messageAr = 'انتهت الجلسة - سجّل الدخول مجدداً'
    throw err
  }
  if (user.role !== 'admin') {
    const err = new Error('هذه العملية تتطلب صلاحيات مدير') as Error & {
      status?: number
      code?: string
      messageAr?: string
    }
    err.status = 403
    err.code = 'FORBIDDEN'
    err.messageAr = 'هذه العملية تتطلب صلاحيات مدير'
    throw err
  }
  return user
}

async function makeQr(text: string): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const QRCode = require('qrcode') as {
      toDataURL: (value: string, options?: Record<string, unknown>) => Promise<string>
    }
    return await QRCode.toDataURL(text, {
      margin: 1,
      width: 480,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
  } catch (err) {
    console.warn('[phone] تعذر توليد رمز QR:', err instanceof Error ? err.message : String(err))
    return null
  }
}

async function buildPayload(): Promise<PhoneStatusPayload> {
  const status = await getPhoneStatus()
  const info = status.info
  // QR يفتح صفحة الإعداد أولًا: تعمل بلا شهادة وتشرح التثبيت ثم تنتقل للبرنامج.
  const link = info ? info.setupUrl || info.url : ''
  return {
    ...status,
    link,
    appUrl: info?.url || '',
    qr: link ? await makeQr(link) : null,
    certReady: status.hasCert,
  }
}

function broadcast(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('phone:changed')
    } catch {
      // نافذة أُغلقت
    }
  }
}

export function registerPhoneIpc(): void {
  ipcMain.handle('phone:status', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    return buildPayload()
  })

  ipcMain.handle('phone:refresh', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    await restartLanServer()
    const payload = await buildPayload()
    broadcast()
    return payload
  })

  ipcMain.handle('phone:set-enabled', async (_e, enabled: boolean, authToken?: string) => {
    assertAdmin(authToken)
    await settingsService.updateSettings({ app_lan_enabled: enabled !== false } as unknown as Parameters<
      typeof settingsService.updateSettings
    >[0])
    setRuntimeSettings({ app_lan_enabled: enabled !== false })
    await syncLanServer()
    const payload = await buildPayload()
    broadcast()
    return payload
  })

  ipcMain.handle('phone:allow-firewall', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    const info = await getPhoneStatus()
    // نفتح نطاق المنافذ المحتمل (مع بدائل احتلال المنفذ) حتى لا تتكرر الموافقة
    const ports: number[] = []
    for (let p = 5443; p <= 5452; p += 1) ports.push(p)
    for (let p = 5173; p <= 5182; p += 1) ports.push(p)
    if (info.info?.port) ports.push(info.info.port)
    if (info.info?.httpPort) ports.push(info.info.httpPort)
    await allowPhoneThroughFirewall(ports)
    return buildPayload()
  })

  ipcMain.handle('phone:is-enabled', async () => isLanEnabled())

  /** هل شوهدت شاشة «شغّل Vexnar على هاتفك» على هذا الجهاز؟ */
  ipcMain.handle('phone:intro-seen', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    const seen = await settingsService.getSetting<boolean>('app_phone_intro_done', false)
    return !!seen
  })

  /** تسجيل مشاهدة الشاشة حتى لا تعود تلقائيًا. */
  ipcMain.handle('phone:intro-done', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    await settingsService.updateSettings({ app_phone_intro_done: true } as unknown as Parameters<
      typeof settingsService.updateSettings
    >[0])
    setRuntimeSettings({ app_phone_intro_done: true })
    return true
  })
}
