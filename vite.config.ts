import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import fs from 'fs'
import http from 'http'

// إعداد Vite لوضع الويب (المتصفح) فقط — الديسكتوب يستخدم electron.vite.config.ts
// التشغيل: npm run dev:web (بعد تشغيل npm run dev:server في طرفية أخرى)
// يحوّل /api نحو خادم Express لتفادي CORS
const API_TARGET = process.env.VITE_API_TARGET || 'http://127.0.0.1:3001'

// HTTPS محلي اختياري — مطلوب فقط لتشغيل كاميرا الهاتف المباشرة.
// ينشئه: npm run web:https:setup   |   تعطيله قسراً: VITE_HTTPS=0
const CERT_DIR = resolve(__dirname, '.certs')
const HTTPS_KEY = resolve(CERT_DIR, 'server.key')
const HTTPS_CERT = resolve(CERT_DIR, 'server.crt')
const HAS_LOCAL_CERTS = fs.existsSync(HTTPS_KEY) && fs.existsSync(HTTPS_CERT)
const FORCE_HTTPS = process.env.VITE_HTTPS === '1'
const DISABLE_HTTPS = process.env.VITE_HTTPS === '0'

if (FORCE_HTTPS && !HAS_LOCAL_CERTS) {
  throw new Error('[vexnar] VITE_HTTPS=1 لكن شهادة .certs غير موجودة. شغّل: npm run web:https:setup')
}

const USE_HTTPS = !DISABLE_HTTPS && (FORCE_HTTPS || HAS_LOCAL_CERTS)
const httpsOptions = USE_HTTPS
  ? { key: fs.readFileSync(HTTPS_KEY), cert: fs.readFileSync(HTTPS_CERT) }
  : undefined

if (USE_HTTPS) {
  console.log('\x1b[32m[vexnar] HTTPS محلي مفعّل — كاميرا الهاتف المباشرة تعمل ✓\x1b[0m')
} else {
  console.log('\x1b[33m[vexnar] HTTP فقط — الكاميرا المباشرة تحتاج HTTPS. شغّل: npm run web:https:setup\x1b[0m')
}

/** عند بدء dev:web — تحقق أن الـ API يعمل، وحذّر بصوت عالٍ إن كان مطفأً */
function apiAvailabilityPlugin() {
  return {
    name: 'vexnar-api-check',
    configureServer() {
      const url = `${API_TARGET}/api/health`
      const req = http.get(url, (res) => {
        if (res.statusCode === 200) {
          console.log(`\x1b[32m[vexnar] API متصل: ${API_TARGET} ✓\x1b[0m`)
        } else {
          console.log(`\x1b[33m[vexnar] تحذير: الـ API رد (${res.statusCode}) على ${url}\x1b[0m`)
        }
        res.resume()
      })
      req.on('error', () => {
        console.log('\n\x1b[41m\x1b[37m[cosmetic] الخادم (API) غير مشغّل! سيفشل تسجيل الدخول.\x1b[0m')
        console.log(`\x1b[33m[cosmetic] شغّله في طرفية أخرى:  npm run dev:server  (ثم حدّث الصفحة)\x1b[0m`)
        console.log('\x1b[33m[cosmetic] أو كل شيء بأمر واحد: npm run dev:weball\x1b[0m\n')
      })
      req.setTimeout(4000, () => req.destroy())
    },
  }
}

export default defineConfig({
  plugins: [react(), apiAvailabilityPlugin()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer'),
      '@common': resolve(__dirname, 'src/common'),
    },
  },
  server: {
    port: 5173,
    host: true,
    ...(httpsOptions ? { https: httpsOptions } : {}),
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
      },
      '/health': {
        target: API_TARGET,
        changeOrigin: true,
      },
    },
  },
})
