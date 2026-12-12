import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { canKeepAlive } from './lifecycle'
import { storedMainLocale } from '../language'
import { findResource } from '../resources'
import { fitWindowSize } from './windowFit'
import { applySavedZoom } from '../zoomState'
import { registerUiWindow } from '../uiWindows'

/**
 * نافذة المبيعات المستقلة — تُفتح خارج النافذة الرئيسية وتعرض قسم المبيعات فقط
 * نافذة واحدة فقط (Singleton): إن كانت مفتوحة يُعاد التركيز عليها فوراً بلا إعادة تحميل.
 *
 * الأداء:
 * - `preloadPosWindow()` ينشئ النافذة مخفية (قبل أن يضغط المستخدم)، فتكون
 *   جاهزة ومحمّلة بالكامل قبل أن يضغط المستخدم، فيكون الفتح فورياً.
 * - لا يوجد `webContents.reload()` عند إعادة التركيز: كان يعيد بناء الواجهة
 *   من الصفر ويضيف نصف ثانية إلى ثانية لكل ضغطة.
 * - الإغلاق يخفي النافذة بدل تدميرها، فتكون إعادة الفتح فورية أيضاً.
 */

let posWindow: BrowserWindow | null = null

export function isPosWindowOpen(): boolean {
  return posWindow !== null && !posWindow.isDestroyed()
}

export function focusPosWindow(): void {
  if (!isPosWindowOpen()) return
  const win = posWindow!
  if (win.isMinimized()) win.restore()
  // إن كانت النافذة المسبقة التجهيز ما زالت تُحمّل، لا نُظهرها فارغة:
  // ننتظر أول رسم ثم نُظهرها فوراً.
  if (win.webContents.isLoading()) {
    win.once('ready-to-show', () => {
      if (posWindow && !posWindow.isDestroyed()) {
        if (!posWindow.isVisible()) posWindow.show()
        posWindow.focus()
      }
    })
    return
  }
  if (!win.isVisible()) win.show()
  win.focus()
}

function createPosWindow(): BrowserWindow {
  const createdAt = Date.now()
  const win = new BrowserWindow({
    ...fitWindowSize({ width: 1360, height: 850, minWidth: 1100, minHeight: 650 }),
    title: storedMainLocale() === 'fr' ? 'Point de vente - Ventes' : 'نقطة البيع - المبيعات',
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

  // التحميل لا يحجب استجابة الـ IPC، وتظهر النافذة فور جاهزيتها
  const isDev = !app.isPackaged
  const devUrl = process.env.ELECTRON_RENDERER_URL || process.env.ELECTRON_START_URL
  if (isDev && devUrl) {
    const sep = devUrl.includes('?') ? '&' : '?'
    void win.loadURL(`${devUrl}${sep}standalone=pos`).catch(() => {})
  } else {
    const prodPath = join(__dirname, '../renderer/index.html')
    void win.loadFile(prodPath, { query: { standalone: 'pos' } })
      .catch(() => win.loadFile(join(app.getAppPath(), 'out/renderer/index.html'), { query: { standalone: 'pos' } }).catch(() => {}))
  }

  // قياس جاهزية النافذة المسبقة (مفيد للتشخيص في logs/app.log)
  win.webContents.once('did-finish-load', () => {
    console.log(`[POS] النافذة المسبقة جاهزة في ${Date.now() - createdAt}ms`)
  })

  win.on('close', (e) => {
    if (canKeepAlive()) {
      e.preventDefault()
      win.hide()
    }
  })

  win.on('closed', () => {
    posWindow = null
  })

  return win
}

/** تهيئة النافذة مسبقاً (مخفية) — تُستدعى مرة واحدة بعد إقلاع النافذة الرئيسية */
export function preloadPosWindow(): void {
  if (isPosWindowOpen()) return
  posWindow = createPosWindow()
}

/** فتح نافذة المبيعات — فوري إن كانت جاهزة، وإلا تُنشأ وتُعرض */
export function openPosWindow(): boolean {
  if (isPosWindowOpen()) {
    focusPosWindow()
    return true
  }
  posWindow = createPosWindow()
  posWindow.once('ready-to-show', () => posWindow?.show())
  return true
}

export function closePosWindow(): void {
  if (isPosWindowOpen()) posWindow!.close()
}

/** إغلاق حقيقي بلا دورة الحياة (عند إغلاق النافذة الرئيسية أو إيقاف التطبيق) */
export function destroyPosWindow(): void {
  if (isPosWindowOpen()) posWindow!.destroy()
}
