import { BrowserWindow, ipcMain } from 'electron'
import * as settingsService from '../../server/modules/settings/settings.service'
import { verifySettingsPassword } from '../../server/modules/settings/settings.lock'
import { normalizeLocale, setI18nLocale } from '../../common/i18n'
import { verifyToken } from '../../server/middleware/auth'
import type { AuthUser } from '../../server/middleware/auth'
import { invalidateRuntime, setRuntimeSettings } from '../runtime'
import { mirrorPrinterSettings } from '../services/printerBinding.service'
import { z } from 'zod'
import { validateIpc } from './validateIpc'

/**
 * كل قنوات الإعدادات والنسخ الاحتياطي محصورة بالمدير.
 * الواجهة ترسل توكن الجلسة (JWT) مع كل طلب، ونعيد التحقق منه هنا
 * حتى لا يكون الحارس في الواجهة وحدها قابلاً للتجاوز.
 */
function assertAuth(authToken?: string): AuthUser {
  if (!authToken) {
    const err = new Error('غير مصرح - يجب تسجيل الدخول') as Error & { status?: number; code?: string; messageAr?: string }
    err.status = 401
    err.code = 'UNAUTHORIZED'
    err.messageAr = 'غير مصرح - يجب تسجيل الدخول'
    throw err
  }
  const user = verifyToken(authToken)
  if (!user) {
    const err = new Error('انتهت الجلسة - سجّل الدخول مجدداً') as Error & { status?: number; code?: string; messageAr?: string }
    err.status = 401
    err.code = 'INVALID_TOKEN'
    err.messageAr = 'انتهت الجلسة - سجّل الدخول مجدداً'
    throw err
  }
  return user
}

function assertAdmin(authToken?: string): AuthUser {
  const user = assertAuth(authToken)
  if (user.role !== 'admin') {
    const err = new Error('هذه العملية تتطلب صلاحيات مدير') as Error & { status?: number; code?: string; messageAr?: string }
    err.status = 403
    err.code = 'FORBIDDEN'
    err.messageAr = 'هذه العملية تتطلب صلاحيات مدير'
    throw err
  }
  return user
}

export function registerSettingsIpc(): void {
  ipcMain.handle('settings:public', async () => settingsService.getPublicSettings())

  /** فتح قسم الإعدادات — كلمة مرور خاصة أو كلمة مرور المدير */
  ipcMain.handle('settings:unlock', async (_e, password) => {
    const parsed = validateIpc(z.string().min(1, 'كلمة المرور مطلوبة').max(200), password)
    await verifySettingsPassword(parsed, 'desktop')
    return { unlocked: true }
  })

  ipcMain.handle('settings:get', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    const settings = await settingsService.getSettings()
    const merged = ((settings as { merged?: Record<string, unknown> })?.merged || {}) as Record<string, unknown>
    setI18nLocale(normalizeLocale(merged.language ?? merged.app_language ?? merged.lang))
    return settings
  })
  ipcMain.handle('settings:update', async (_e, data, authToken?: string) => {
    assertAdmin(authToken)
    const result = await settingsService.updateSettings(data)
    const merged = (result as { merged?: Record<string, unknown> })?.merged
    if (merged) setRuntimeSettings(merged)
    const raw = (data || {}) as Record<string, unknown>
    // إعدادات الطابعة تخصّ هذا الجهاز: نعكسها على الملف المحلي فورًا
    if (merged) mirrorPrinterSettings(raw, merged)
    const requested = raw.language ?? raw.app_language ?? raw.lang
    if (requested !== undefined) {
      const locale = normalizeLocale(requested)
      setI18nLocale(locale)
      // بث اللغة لكل النوافذ المفتوحة (الرئيسية + المبيعات + التقارير + الإعدادات)
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('language:changed', locale)
      }
    }
    // بث تغيير الإعدادات لكل النوافذ حتى تُحدَّث الواجهات فوراً
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('settings:changed')
    }
    // إعداد «فتح البرنامج على الهاتف» يؤثر على الخادم — يُطبَّق فوراً دون إعادة تشغيل
    syncPhoneServer()
    return result
  })
  ipcMain.handle('settings:testConnection', async (_e, params, authToken?: string) => {
    assertAdmin(authToken)
    return settingsService.testConnection(params)
  })

  const broadcastSettingsChanged = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('settings:changed')
    }
  }

  /** يطبّق إعداد خادم الهاتف ويبلّغ النوافذ بعد أي تغيير في الإعدادات. */
  const syncPhoneServer = () => {
    void import('../services/lan.service')
      .then((lan) => lan.syncLanServer())
      .then(() => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send('phone:changed')
        }
      })
      .catch(() => {
        /* تعذر التشغيل — بطاقة الهاتف تعرض الخطأ عند التحديث */
      })
  }

  ipcMain.handle('settings:export', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    return settingsService.exportSettings()
  })
  ipcMain.handle('settings:import', async (_e, payload, authToken?: string) => {
    assertAdmin(authToken)
    const result = await settingsService.importSettings(payload)
    await invalidateRuntime().catch(() => {})
    broadcastSettingsChanged()
    syncPhoneServer()
    return result
  })
  ipcMain.handle('settings:reset', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    const result = await settingsService.resetSettingsToDefaults()
    await invalidateRuntime().catch(() => {})
    broadcastSettingsChanged()
    syncPhoneServer()
    return result
  })
  ipcMain.handle('settings:cleanupLogs', async (_e, authToken?: string) => {
    assertAdmin(authToken)
    return settingsService.cleanupOldLogs()
  })
  ipcMain.handle('system:health', async () => settingsService.getHealth())
}
