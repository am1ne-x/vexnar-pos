import { BrowserWindow, ipcMain } from 'electron'
import { openPosWindow } from '../windows/pos.window'
import { closeReportsWindow, openReportsWindow } from '../windows/reports.window'
import { closeSettingsWindow, openSettingsWindow } from '../windows/settings.window'

/**
 * قنوات النوافذ — فتح نوافذ الأقسام المستقلة (المبيعات / التقارير / الإعدادات)
 * الاستجابة فورية: تُنشأ النافذة وتُعرض عند جاهزيتها دون انتظار تحميل الواجهة.
 */
export function registerWindowIpc(): void {
  ipcMain.handle('window:open-pos', () => openPosWindow())
  ipcMain.handle('window:open-reports', () => openReportsWindow())
  ipcMain.handle('window:open-settings', () => openSettingsWindow())
  ipcMain.handle('window:close-reports', () => {
    closeReportsWindow()
    return true
  })
  ipcMain.handle('window:close-settings', () => {
    closeSettingsWindow()
    return true
  })
  ipcMain.handle('window:toggle-fullscreen', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return false

    const isFullscreen = !window.isFullScreen()
    window.setFullScreen(isFullscreen)
    return isFullscreen
  })
}
