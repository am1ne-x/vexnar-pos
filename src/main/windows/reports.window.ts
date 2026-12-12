import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { canKeepAlive } from './lifecycle'
import { storedMainLocale } from '../language'
import { findResource } from '../resources'
import { fitWindowSize } from './windowFit'
import { applySavedZoom } from '../zoomState'
import { registerUiWindow } from '../uiWindows'

/**
 * نافذة التقارير المستقلة — تُفتح خارج النافذة الرئيسية وتعرض قسم التقارير فقط
 * نافذة واحدة فقط (Singleton): إن كانت مفتوحة يُعاد التركيز عليها فوراً بلا إعادة تحميل.
 *
 * الأداء:
 * - `preloadReportsWindow()` ينشئ النافذة مخفية عند بدء التطبيق، فتكون محمّلة
 *   بالكامل (مع بيانات التقارير) قبل أن يضغط المستخدم، فيكون الفتح فورياً.
 * - لا يوجد `webContents.reload()` عند إعادة التركيز: كان يعيد بناء الواجهة من
 *   الصفر ويضيف نصف ثانية إلى ثانية لكل ضغطة على تبويب التقارير.
 * - الإغلاق يخفي النافذة بدل تدميرها، فتكون إعادة الفتح فورية أيضاً.
 */

let reportsWindow: BrowserWindow | null = null

export function isReportsWindowOpen(): boolean {
  return reportsWindow !== null && !reportsWindow.isDestroyed()
}

export function focusReportsWindow(): void {
  if (isReportsWindowOpen()) {
    if (reportsWindow!.isMinimized()) reportsWindow!.restore()
    if (!reportsWindow!.isVisible()) reportsWindow!.show()
    reportsWindow!.focus()
  }
}

function createReportsWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...fitWindowSize({ width: 1280, height: 850, minWidth: 1024, minHeight: 650 }),
    title: storedMainLocale() === 'fr' ? 'Rapports' : 'التقارير',
    autoHideMenuBar: true,
    icon: findResource('icon.png'),
    backgroundColor: '#ffffff',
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

  // electron-vite يضبط ELECTRON_RENDERER_URL؛ البديل ELECTRON_START_URL للتوافق
  const isDev = !app.isPackaged
  const devUrl = process.env.ELECTRON_RENDERER_URL || process.env.ELECTRON_START_URL
  if (isDev && devUrl) {
    const sep = devUrl.includes('?') ? '&' : '?'
    void win.loadURL(`${devUrl}${sep}standalone=reports`).catch(() => {})
  } else {
    const prodPath = join(__dirname, '../renderer/index.html')
    void win.loadFile(prodPath, { query: { standalone: 'reports' } })
      .catch(() => win.loadFile(join(app.getAppPath(), 'out/renderer/index.html'), { query: { standalone: 'reports' } }).catch(() => {}))
  }

  win.on('close', (e) => {
    if (canKeepAlive()) {
      e.preventDefault()
      win.hide()
    }
  })

  // عند إخفاء نافذة التقارير (إغلاقها مع إبقائها جاهزة) نُعيد قفلها فوراً،
  // حتى تُطلب كلمة المرور في كل مرة يدخل المستخدم القسم من جديد.
  win.on('hide', () => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('reports:lock')
    }
  })

  win.on('closed', () => {
    reportsWindow = null
  })

  return win
}

/** تهيئة النافذة مسبقاً (مخفية) — تُستدعى مرة واحدة بعد إقلاع النافذة الرئيسية */
export function preloadReportsWindow(): void {
  if (isReportsWindowOpen()) return
  reportsWindow = createReportsWindow()
}

/** فتح نافذة التقارير — فوري إن كانت جاهزة، وإلا تُنشأ وتُعرض */
export function openReportsWindow(): boolean {
  if (isReportsWindowOpen()) {
    focusReportsWindow()
    return true
  }
  reportsWindow = createReportsWindow()
  reportsWindow.once('ready-to-show', () => reportsWindow?.show())
  return true
}

export function closeReportsWindow(): void {
  if (isReportsWindowOpen()) reportsWindow!.close()
}

/** إغلاق حقيقي بلا دورة الحياة (عند إغلاق النافذة الرئيسية أو إيقاف التطبيق) */
export function destroyReportsWindow(): void {
  if (isReportsWindowOpen()) reportsWindow!.destroy()
}
