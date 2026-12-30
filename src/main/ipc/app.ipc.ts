import { app, ipcMain, shell } from 'electron'
import {
  inspectTrial,
  resolveTrialInstallRoot,
  trialVideoPath,
} from '../trial'
import { markQuitting } from '../runtime'
import { TRIAL_ORDER_URL } from '../../common/utils/trial'

/**
 * معرّف فريد لكل تشغيل للبرنامج (عملية Electron).
 * يُولَّد مرة واحدة عند تحميل هذه الوحدة، ويستخدمه الـ Renderer لمعرفة
 * أن البرنامج أُعيد تشغيله، فيمسح الجلسة السابقة ويطلب تسجيل الدخول من جديد.
 */
const launchId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

let registered = false

function trialStatus() {
  try {
    return inspectTrial(resolveTrialInstallRoot())
  } catch {
    return null
  }
}

/**
 * يُسجَّل مبكراً (قبل بقية قنوات IPC) حتى تستطيع الواجهة معرفة أنها تشغيل جديد
 * وترسم فوراً، ثم يُستدعى مرة أخرى ضمن registerAllIpc — لذلك نمنع التسجيل المزدوج.
 */
export function registerAppIpc(): void {
  if (registered) return
  registered = true
  ipcMain.handle('app:launch-id', () => launchId)

  // قنوات النسخة التجريبية (يوم واحد): تظهر فقط في نسخة التجربة، وتبقى بلا ضرر
  // في النسخة الكاملة (تعيد حالة «full»).
  ipcMain.handle('app:trial-status', () => trialStatus())
  ipcMain.handle('app:trial-open-order', () => {
    void shell.openExternal(TRIAL_ORDER_URL)
  })
  ipcMain.handle('app:trial-open-video', () => {
    const video = trialVideoPath(resolveTrialInstallRoot())
    void shell
      .openPath(video)
      .then((error) => {
        // إن لم يوجد الفيديو (تثبيت قديم) نفتح صفحة الطلب كبديل آمن
        if (error) void shell.openExternal(TRIAL_ORDER_URL)
      })
      .catch(() => {})
  })
  ipcMain.handle('app:trial-quit', () => {
    markQuitting()
    app.exit(0)
  })
}
