import { ipcMain } from 'electron'
import { getZoom, setZoom } from '../zoomState'
import { getUiWindows } from '../uiWindows'
import { normalizeZoom } from '../../common/utils/zoom'

/**
 * قنوات تكبير/تصغير الواجهة.
 * القيمة تُقصّ في العملية الرئيسية دائمًا، ثم تُطبّق على نوافذ الواجهة فقط.
 *
 * ملاحظة: Chromium يشارك تكبير الأصل الواحد بين كل نوافذ البرنامج، لذلك
 * نُبقي قيمة واحدة ونُبلغ بقية النوافذ لتحديث النسبة المعروضة فورًا.
 */
export function registerZoomIpc(): void {
  ipcMain.handle('ui:zoom:get', () => ({ factor: getZoom() }))

  ipcMain.handle('ui:zoom:set', (event, value: unknown) => {
    const factor = normalizeZoom(value)
    const saved = setZoom(factor)

    for (const win of getUiWindows()) {
      if (win.webContents.isDestroyed()) continue
      try {
        win.webContents.setZoomFactor(saved)
        if (win.webContents.id !== event.sender.id) {
          win.webContents.send('ui:zoom:changed', saved)
        }
      } catch {
        /* نافذة قيد الإغلاق */
      }
    }
    return saved
  })
}
