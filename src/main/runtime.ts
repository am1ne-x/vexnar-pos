import { app, BrowserWindow, Menu, Tray, dialog, nativeImage } from 'electron'
import * as path from 'path'

/**
 * إعدادات الجهاز التي تحتاجها العملية الرئيسية بشكل متزامن
 * (سلوك الإغلاق، شريط النظام، التشغيل مع Windows).
 * تُحدَّث من قاعدة البيانات عند الإقلاع وبعد كل حفظ للإعدادات.
 */

let runtime: Record<string, unknown> = {}
let tray: Tray | null = null
let quitting = false
let iconPath: string | undefined

export function initRuntime(trayIconPath?: string): void {
  iconPath = trayIconPath
}

export function setRuntimeSettings(next: Record<string, unknown>): void {
  runtime = { ...runtime, ...next }
  applyLoginItem()
}

export async function loadRuntimeSettings(): Promise<void> {
  try {
    const { getSettingsMap } = await import('../server/modules/settings/settings.service')
    setRuntimeSettings(await getSettingsMap())
  } catch {
    /* قاعدة البيانات غير متاحة بعد — نستخدم القيم الافتراضية */
  }
}

/** إعادة تحميل قيم الجهاز من قاعدة البيانات (بعد استيراد/إعادة ضبط الإعدادات). */
export async function invalidateRuntime(): Promise<void> {
  await loadRuntimeSettings()
}

export function getDeviceSetting<T = unknown>(key: string, fallback: T): T {
  const value = runtime[key]
  return value === undefined ? fallback : (value as T)
}

export function shouldMinimizeToTray(): boolean {
  return runtime.app_minimize_to_tray === true
}

export function shouldConfirmClose(): boolean {
  return runtime.app_confirm_close !== false
}

export function isQuitting(): boolean {
  return quitting
}

export function markQuitting(): void {
  quitting = true
  destroyTray()
}

function applyLoginItem(): void {
  try {
    if (!app.isPackaged) return
    if (process.platform !== 'win32' && process.platform !== 'darwin') return
    const openAtLogin = runtime.app_launch_on_startup === true
    // في وضع USB المحمول يُسجَّل المشغّل (الذي يشغّل MySQL أولاً) لا التطبيق نفسه،
    // وإلا بدأ التطبيق عند إقلاع ويندوز بلا قاعدة بيانات.
    const launcher = process.env.VEXNAR_LAUNCHER
    app.setLoginItemSettings({
      openAtLogin,
      path: launcher && launcher.length > 0 ? launcher : process.execPath,
    })
  } catch {
    /* بعض بيئات التطوير تمنع تعديل إعدادات الإقلاع — نتجاهل */
  }
}

/** إظهار أيقونة شريط النظام (مرة واحدة) */
export function showTray(win: BrowserWindow): Tray {
  if (tray && !tray.isDestroyed()) return tray
  try {
    const candidate = iconPath || path.join(process.resourcesPath, 'resources', 'icon.png')
    const image = nativeImage.createFromPath(candidate)
    tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image)
  } catch {
    tray = new Tray(nativeImage.createEmpty())
  }
  const title = 'Vexnar'
  tray.setToolTip(title)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'فتح البرنامج',
        click: () => {
          if (!win.isDestroyed()) {
            win.show()
            win.focus()
          }
        },
      },
      { type: 'separator' },
      {
        label: 'خروج',
        click: () => {
          quitting = true
          app.quit()
        },
      },
    ])
  )
  tray.on('double-click', () => {
    if (!win.isDestroyed()) {
      win.show()
      win.focus()
    }
  })
  return tray
}

export function hideToTray(win: BrowserWindow): void {
  showTray(win)
  win.hide()
}

export function destroyTray(): void {
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
}

/** تأكيد الإغلاق — متزامن ليعمل داخل حدث close */
export function confirmQuit(win: BrowserWindow): boolean {
  const choice = dialog.showMessageBoxSync(win, {
    type: 'question',
    buttons: ['إلغاء', 'خروج'],
    defaultId: 0,
    cancelId: 0,
    title: 'إغلاق البرنامج',
    message: 'هل تريد إغلاق البرنامج؟',
    detail: 'لن تتمكن من البيع حتى تفتحه مرة أخرى.',
    noLink: true,
  })
  return choice === 1
}
