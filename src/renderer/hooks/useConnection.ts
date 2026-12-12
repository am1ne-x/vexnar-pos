import { useEffect } from 'react'
import { useConnectionStore } from '../stores/connectionStore'
import { api } from '../api/client'
import { useSettingsStore, readSetting } from '../stores/settingsStore'
import { useAuthStore } from '../stores/authStore'
import { t } from '../../common/i18n'

let lastAlertCount = 0

export function useConnection() {
  const { isConnected, setConnection, setAlertCount } = useConnectionStore()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  useEffect(() => {
    // نافذة مستقلة (مبيعات/تقارير): لا حاجة لعدّاد التنبيهات — النافذة الرئيسية تعرضه
    const isStandaloneWindow = (() => {
      try {
        return new URLSearchParams(window.location.search).has('standalone')
      } catch {
        return false
      }
    })()

    // استمع لتغيرات الاتصال من Main
    let cleanup: (() => void) | undefined
    try {
      const w = window as unknown as { api?: { system?: { onConnectionChange?: (cb: (d: { isConnected: boolean; latencyMs?: number }) => void) => () => void } } }
      if (w.api?.system?.onConnectionChange) {
        cleanup = w.api.system.onConnectionChange((data) => {
          setConnection(data.isConnected, data.latencyMs)
        })
      }
    } catch { /* ignore */ }

    // طلب إذن إشعارات سطح المكتب مرة واحدة (يُتجاهل إن لم يكن مدعوماً)
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Notification.requestPermission()
      }
    } catch { /* ignore */ }

    // فحص دوري للتنبيهات (كل 3 دقائق بدل دقيقة — الخادم يخزّنها مؤقتاً أيضاً)
    const fetchAlerts = async () => {
      try {
        const alerts = (await api.inventory.alerts()) as { lowStock?: unknown[]; expiry?: unknown[] } | unknown[]
        // قد تكون { lowStock, expiry } أو arrays
        let count = 0
        if (Array.isArray(alerts)) count = alerts.length
        else if (alerts && typeof alerts === 'object') {
          const a = alerts as Record<string, unknown>
          const low = Array.isArray(a.lowStock) ? (a.lowStock as unknown[]).length : 0
          const exp = Array.isArray(a.expiry) ? (a.expiry as unknown[]).length : Array.isArray(a.expiring) ? (a.expiring as unknown[]).length : 0
          count = low + exp
        }
        setAlertCount(count)
        const settings = useSettingsStore.getState().settings
        const desktopEnabled = readSetting<boolean>(settings, 'alerts_desktop', true)
        if (desktopEnabled && count > lastAlertCount && count > 0) {
          try {
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification(t('تنبيهات جديدة'), {
                body: t('لديك {count} تنبيه في المخزون أو الصلاحية.', { count }),
              })
            }
          } catch {
            /* الإشعارات غير مدعومة */
          }
        }
        lastAlertCount = count
      } catch { /* ignore */ }
    }
    // لا نطلب التنبيهات قبل تسجيل الدخول — كانت تستنزف اتصالات قاعدة البيانات
    // أثناء شاشة الدخول وتُبطئ فتح البرنامج.
    const shouldPollAlerts = !isStandaloneWindow && isAuthenticated
    if (shouldPollAlerts) void fetchAlerts()
    const alertTimer = shouldPollAlerts ? setInterval(fetchAlerts, 180000) : null

    // ping health كل 3 دقائق كـ fallback (Main يرسل تغيّرات الاتصال فوراً)
    const ping = async () => {
      try {
        await api.system.health()
        setConnection(true)
      } catch {
        setConnection(false)
      }
    }
    const p = setInterval(ping, 180000)

    return () => {
      if (cleanup) cleanup()
      if (alertTimer) clearInterval(alertTimer)
      clearInterval(p)
    }
  }, [setConnection, setAlertCount, isAuthenticated])

  return { isConnected }
}
