import { ipcMain } from 'electron'
import { fetchImageAsDataUrl } from '../../server/modules/images/images.service'

export function registerImagesIpc(): void {
  ipcMain.handle('images:fetch', async (_e, url: string) => fetchImageAsDataUrl(String(url)))
}
