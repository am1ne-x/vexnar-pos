import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { canKeepAlive } from './lifecycle'
import { storedMainLocale } from '../language'
import { findResource } from '../resources'
import { fitWindowSize } from './windowFit'
import { applySavedZoom } from '../zoomState'
import { registerUiWindow } from '../uiWindows'

/**
 * نافذة الإعدادات المستقلة — تُفتح خارج النافذة الرئيسية وتعرض قسم الإعدادات فقط.
 * نافذة واحدة فقط (Singleton): إن كانت مفتوحة يُعاد التركيز عليها فوراً.
 *
 * الإغلاق يخفي النافذة بدل تدميرها، فتكون إعادة الفتح فورية.
 */

let settingsWindow: BrowserWindow | null = null

export function isSettingsWindowOpen(): boolean {
  return settingsWindow !== null && !settingsWindow.isDestroyed()
}

export function focusSettingsWindow(): void {
  if (isSettingsWindowOpen()) {
    if (settingsWindow!.isMinimized()) settingsWindow!.restore()
    if (!settingsWindow!.isVisible()) settingsWindow!.show()
    settingsWindow!.focus()
  }
}

function createSettingsWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...fitWindowSize({ width: 1140, height: 730, minWidth: 980, minHeight: 600 }),
    center: true,
    title: storedMainLocale() === 'fr' ? 'Paramètres - Vexnar' : 'الإعدادات - Vexnar',
    autoHideMenuBar: true,
    icon: findResource('icon.png'),
    backgroundColor: '#f3f5f7',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    show: false,
  })

  registerUiWindow(win)
  win.webContents.on('did-finish-load', () => applySavedZoom(win))

  const isDev = !app.isPackaged
  const devUrl = process.env.ELECTRON_RENDERER_URL || process.env.ELECTRON_START_URL
  if (isDev && devUrl) {
    const sep = devUrl.includes('?') ? '&' : '?'
    void win.loadURL(`${devUrl}${sep}standalone=settings`).catch(() => {})
  } else {
    const prodPath = join(__dirname, '../renderer/index.html')
    void win.loadFile(prodPath, { query: { standalone: 'settings' } })
      .catch(() => win.loadFile(join(app.getAppPath(), 'out/renderer/index.html'), { query: { standalone: 'settings' } }).catch(() => {}))
  }

  win.on('close', (e) => {
    if (canKeepAlive()) {
      e.preventDefault()
      win.hide()
    }
  })

  // عند إخفاء نافذة الإعدادات (إغلاقها مع إبقائها جاهزة) نُعيد قفلها فوراً،
  // حتى تُطلب كلمة المرور في كل مرة يدخل المستخدم القسم من جديد.
  win.on('hide', () => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('settings:lock')
    }
  })

  win.on('closed', () => {
    settingsWindow = null
  })

  return win
}

/** فتح نافذة الإعدادات — فوري إن كانت جاهزة، وإلا تُنشأ وتُعرض */
export function openSettingsWindow(): boolean {
  if (isSettingsWindowOpen()) {
    focusSettingsWindow()
    return true
  }
  settingsWindow = createSettingsWindow()
  settingsWindow.once('ready-to-show', () => settingsWindow?.show())
  return true
}

export function closeSettingsWindow(): void {
  if (isSettingsWindowOpen()) settingsWindow!.close()
}

/** إغلاق حقيقي بلا دورة الحياة (عند إغلاق النافذة الرئيسية أو إيقاف التطبيق) */
export function destroySettingsWindow(): void {
  if (isSettingsWindowOpen()) settingsWindow!.destroy()
}
