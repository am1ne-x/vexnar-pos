import { BrowserWindow } from 'electron'
import { checkConnection } from '../../server/db/connection'

/**
 * مراقبة الشبكة - ping كل 5 ثوان وإرسال حالة للـ Renderer
 * @see docs/architecture.md:5.2
 */
let interval: NodeJS.Timeout | null = null
let lastStatus = true

export function startNetworkMonitor(mainWindow: BrowserWindow): void {
  if (interval) clearInterval(interval)

  async function ping() {
    try {
      const res = await checkConnection()
      const isConnected = res.isConnected
      if (isConnected !== lastStatus) {
        lastStatus = isConnected
        mainWindow.webContents.send('connection:changed', { isConnected, latencyMs: res.latencyMs, error: res.error })
      }
    } catch {
      if (lastStatus !== false) {
        lastStatus = false
        mainWindow.webContents.send('connection:changed', { isConnected: false })
      }
    }
  }

  // فحص أولي
  ping()
  interval = setInterval(ping, 5000)
}

export function stopNetworkMonitor(): void {
  if (interval) {
    clearInterval(interval)
    interval = null
  }
}
