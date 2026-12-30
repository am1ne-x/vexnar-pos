import app from './app'
import { IS_TRIAL_BUILD } from '../common/buildFlags'
import { getConnectionInfo } from './db/knexfile'
import { checkConnection } from './db/connection'

/**
 * Server entry - تشغيل Express على 0.0.0.0 للـ LAN
 * @see docs/architecture.md:2.1
 * Port قابل للإعداد عبر ENV: PORT / SERVER_PORT
 */

// تُقرأ المتغيّرات عند التشغيل (لا عند تحميل الوحدة) حتى تصل قيم .env دائماً
function resolvePort(): number {
  return Number(process.env.PORT || process.env.SERVER_PORT || 3001)
}
// أمان: الافتراضي 127.0.0.1 (local only). للـ LAN صرح BIND_LAN=true أو HOST=0.0.0.0
// راجع docs/architecture.md:2.1 + docs/security: firewall
function resolveHost(): string {
  if (IS_TRIAL_BUILD) return '127.0.0.1'
  if (process.env.HOST) return process.env.HOST
  if (process.env.BIND_LAN === 'true' || process.env.LAN_ENABLED === 'true') return '0.0.0.0'
  return '127.0.0.1'
}

let server: ReturnType<typeof app.listen> | null = null

export async function startServer(port = resolvePort(), host = resolveHost()) {
  const info = getConnectionInfo()

  // الأداء: نبدأ الاستماع فوراً ولا ننتظر فحص MySQL (كان يضيف حتى 10 ثوانٍ
  // عند بطء/انقطاع قاعدة البيانات). الفحص يجري في الخلفية ويُسجَّل عند وصوله.
  const listening = new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    server = app.listen(port, host, () => {
      console.log(`[Server] Express يعمل على http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`)
      if (host === '0.0.0.0') {
        console.warn('[Server] تحذير أمني: الخادم مربوط على 0.0.0.0 (كل الواجهات) - تأكد من تفعيل جدار الحماية و REQUIRE_AUTH=true')
        console.log(`[Server] LAN: http://${getLanIp()}:${port} (تقريبي)`)
      }
      resolve(server!)
    })
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`[Server] المنفذ ${port} مشغول - جرب PORT آخر`)
      }
      reject(err)
    })
  })

  void checkConnection()
    .then((conn) => {
      if (!conn.isConnected) {
        console.warn(`[Server] تحذير: لا يمكن الاتصال بـ MySQL ${info.host}:${info.port}/${info.database} - ${conn.error}`)
        console.warn('[Server] الخادم سيعمل لكن العمليات ستفشل حتى يُصلح الاتصال - راجع /api/settings/test-connection')
      } else {
        console.log(`[Server] MySQL متصل: ${info.host}:${info.port}/${info.database} (${conn.latencyMs}ms)`)
      }
    })
    .catch((err) => {
      console.warn('[Server] فشل فحص الاتصال بقاعدة البيانات:', err instanceof Error ? err.message : String(err))
    })

  return listening
}

export async function stopServer(): Promise<void> {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((err) => (err ? reject(err) : resolve()))
    })
    server = null
  }
}

function getLanIp(): string {
  // محاولة الحصول على IP المحلي
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require('os') as typeof import('os')
    const ifaces = os.networkInterfaces()
    for (const name of Object.keys(ifaces)) {
      for (const iface of ifaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) return iface.address
      }
    }
  } catch {}
  return 'IP'
}

// تشغيل مباشر إن استُدعي كـ entry (node src/server/index.js)
if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Server] فشل التشغيل:', err)
    process.exit(1)
  })

  // graceful shutdown
  process.on('SIGINT', async () => {
    console.log('[Server] إيقاف...')
    await stopServer()
    process.exit(0)
  })
  process.on('SIGTERM', async () => {
    await stopServer()
    process.exit(0)
  })
}

export default app
