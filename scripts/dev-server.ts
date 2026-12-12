/**
 * تشغيل خادم Express مستقلاً (لوضع الويب / LAN) بدون Electron
 * الاستخدام: npm run dev:server
 * يحمّل متغيرات .env يدوياً (بدون اعتماد dotenv) ثم يشغّل startServer()
 */
import { readFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

function loadEnvFile(): void {
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    const envPath = join(here, '..', '.env')
    if (!existsSync(envPath)) return
    const content = readFileSync(envPath, 'utf8')
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq <= 0) continue
      const key = line.slice(0, eq).trim()
      let val = line.slice(eq + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      if (!(key in process.env)) process.env[key] = val
    }
  } catch {
    // تجاهل - ستُستخدم القيم الافتراضية
  }
}

loadEnvFile()

const { startServer } = await import('../src/server/index')

try {
  const { ensureSchemaGuards } = await import('../src/server/db/schemaGuard')
  await ensureSchemaGuards()
} catch {
  // تجاهل — سيظهر في سجلات الخادم عند الحاجة
}

startServer().catch((err) => {
  console.error('[dev:server] فشل التشغيل:', err)
  process.exit(1)
})

process.on('SIGINT', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))
