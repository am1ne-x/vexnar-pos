/**
 * تحميل متغيّرات .env قبل أي وحدة تقرأ process.env.
 * يجب أن يكون أول import في src/main/index.ts حتى تُقرأ القيم
 * (PORT, HOST, DB_*) قبل تهيئة الخادم وقاعدة البيانات.
 */
import { readFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'

function loadEnvFile(): void {
  try {
    const candidates = [join(dirname(process.execPath), '.env'), join(process.cwd(), '.env')]
    const envPath = candidates.find((candidate) => existsSync(candidate))
    if (!envPath) return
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
    // تجاهل — ستُستخدم القيم الافتراضية/settings.json
  }
}

loadEnvFile()
