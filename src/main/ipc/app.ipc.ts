import { ipcMain } from 'electron'

/**
 * معرّف فريد لكل تشغيل للبرنامج (عملية Electron).
 * يُولَّد مرة واحدة عند تحميل هذه الوحدة، ويستخدمه الـ Renderer لمعرفة
 * أن البرنامج أُعيد تشغيله، فيمسح الجلسة السابقة ويطلب تسجيل الدخول من جديد.
 */
const launchId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

let registered = false

/**
 * يُسجَّل مبكراً (قبل بقية قنوات IPC) حتى تستطيع الواجهة معرفة أنها تشغيل جديد
 * وترسم فوراً، ثم يُستدعى مرة أخرى ضمن registerAllIpc — لذلك نمنع التسجيل المزدوج.
 */
export function registerAppIpc(): void {
  if (registered) return
  registered = true
  ipcMain.handle('app:launch-id', () => launchId)
}
