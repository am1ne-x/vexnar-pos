import type { BrowserWindow } from 'electron'

/**
 * سجل نوافذ الواجهة الأربع فقط (الرئيسية والمبيعات والتقارير والإعدادات).
 * يُستخدم لتطبيق التكبير عليها دون نوافذ الطباعة/الملصقات المخفية التي
 * تضبط تكبيرها بنفسها لأجل دقة الطباعة.
 */

const windows = new Set<BrowserWindow>()

export function registerUiWindow(win: BrowserWindow): void {
  windows.add(win)
  win.once('closed', () => windows.delete(win))
}

export function getUiWindows(): BrowserWindow[] {
  return [...windows].filter((win) => !win.isDestroyed())
}
