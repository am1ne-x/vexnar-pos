/**
 * مراقبة التجربة أثناء تشغيل البرنامج: تحدّث lastSeen (بلا رجوع للوراء)،
 * تتحقق دوريًا من الخادم عند توفر الإنترنت، وتبثّ الحالة للنوافذ.
 */
import { BrowserWindow } from 'electron'
import { IS_TRIAL_BUILD } from '../common/buildFlags'
import {
  inspectTrial,
  resolveTrialInstallRoot,
  syncTrialWithServer,
  touchTrialLastSeen,
  TRIAL_CHECK_INTERVAL_MS,
  type TrialStatus,
} from './trial'

let timer: NodeJS.Timeout | null = null
let onlineTimer: NodeJS.Timeout | null = null

// ساعة جلسة رتيبة: إرجاع تاريخ ويندوز أثناء التشغيل لا يعيد العدّاد إلى الوراء.
const sessionWallStart = Date.now()
const sessionMonoStart = performance.now()

function sessionNow(): number {
  const monoElapsed = Math.max(0, performance.now() - sessionMonoStart)
  return Math.max(Date.now(), sessionWallStart + monoElapsed)
}

function broadcast(status: TrialStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('trial:status', status)
    } catch {
      /* نافذة تُغلق */
    }
  }
}

export function isTrialRuntime(): boolean {
  return IS_TRIAL_BUILD
}

/** يفحص التجربة كل 30 ثانية ويبثّ الحالة لكل النوافذ. */
export function startTrialWatcher(): void {
  if (timer || !isTrialRuntime()) return
  const root = resolveTrialInstallRoot()

  const check = () => {
    try {
      const now = sessionNow()
      touchTrialLastSeen(root, now)
      broadcast(inspectTrial(root, now))
    } catch {
      /* لا نُسقط البرنامج بسبب فشل قراءة سجل التجربة */
    }
  }

  const sync = () => {
    void syncTrialWithServer(root)
      .then((status) => {
        if (status) broadcast(status)
      })
      .catch(() => {
        /* بلا إنترنت: نكمل بالتصريح المحلي حتى انتهاء المدة */
      })
  }

  check()
  sync()
  timer = setInterval(check, 30_000)
  onlineTimer = setInterval(sync, TRIAL_CHECK_INTERVAL_MS)
}

export function stopTrialWatcher(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  if (onlineTimer) {
    clearInterval(onlineTimer)
    onlineTimer = null
  }
}
