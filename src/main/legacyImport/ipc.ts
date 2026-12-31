/**
 * قنوات IPC الخاصة بالاستيراد التلقائي من البرنامج القديم.
 * تُسجَّل مبكرًا (قبل تحميل الواجهة) حتى تستطيع شاشة البوابة قراءة الحالة.
 */
import { ipcMain } from 'electron'
import {
  getLegacyImportState,
  pickAndImportSpreadsheet,
  refreshStockFromLegacyDatabase,
  retryLegacyImport,
  skipLegacyImport,
  submitLockedPassword,
} from './service'

let registered = false

export function registerLegacyImportIpc(): void {
  if (registered) return
  registered = true
  ipcMain.handle('legacy-import:status', () => getLegacyImportState())
  ipcMain.handle('legacy-import:password', (_event, password: unknown) => submitLockedPassword(String(password ?? '')))
  ipcMain.handle('legacy-import:file', () => pickAndImportSpreadsheet())
  ipcMain.handle('legacy-import:retry', () => retryLegacyImport())
  ipcMain.handle('legacy-import:skip', () => skipLegacyImport())
  ipcMain.handle('legacy-import:refresh-stock', () => refreshStockFromLegacyDatabase())
}
