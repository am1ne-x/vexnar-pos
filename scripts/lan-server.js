/**
 * خادم واجهة الهاتف (LAN) — يخدم ملفات الواجهة المبنية عبر HTTPS
 * (الكاميرا تحتاج HTTPS) ويحوّل /api و /health إلى خادم Express المحلي.
 *
 * التشغيل: node scripts/lan-server.js
 * متغيرات اختيارية:
 *   PORT            منفذ API المحلي (افتراضي 3001)
 *   LAN_HTTPS_PORT  منفذ واجهة الهاتف (افتراضي 5443) — يتطلب .certs
 *   LAN_HTTP_PORT   منفذ بديل بدون شهادة (افتراضي 5173)
 */
'use strict'

const http = require('http')
const https = require('https')
const net = require('net')
const fs = require('fs')
const path = require('path')
const os = require('os')

const ROOT = path.join(__dirname, '..')
const API_PORT = Number(process.env.PORT || process.env.SERVER_PORT || 3001)
const HTTPS_PORT = Number(process.env.LAN_HTTPS_PORT || 5443)
const HTTP_PORT = Number(process.env.LAN_HTTP_PORT || 5173)

const CERT_KEY = path.join(ROOT, '.certs', 'server.key')
const CERT_CRT = path.join(ROOT, '.certs', 'server.crt')
const HAS_CERTS = fs.existsSync(CERT_KEY) && fs.existsSync(CERT_CRT)

const WEB_DIR = [path.join(ROOT, 'out', 'renderer'), path.join(ROOT, 'dist')].find((dir) =>
  fs.existsSync(path.join(dir, 'index.html'))
)

if (!WEB_DIR) {
  console.error('[lan] ملفات الواجهة غير موجودة — شغّل npm run build أولاً')
  process.exit(1)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
}

function proxyToApi(req, res) {
  const headers = { ...req.headers, host: `127.0.0.1:${API_PORT}`, 'x-forwarded-proto': 'https' }
  const upstream = http.request(
    { host: '127.0.0.1', port: API_PORT, method: req.method, path: req.url, headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    }
  )
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({ success: false, messageAr: 'الخادم غير جاهز بعد' }))
  })
  req.pipe(upstream)
}

function sendFile(res, filePath, statusCode) {
  const ext = path.extname(filePath).toLowerCase()
  const isAsset = filePath.includes(`${path.sep}assets${path.sep}`)
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-store',
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('غير موجود')
      return
    }
    res.writeHead(statusCode, headers)
    res.end(data)
  })
}

function serveStatic(req, res) {
  let pathname
  try {
    pathname = decodeURIComponent((req.url || '/').split('?')[0])
  } catch {
    res.writeHead(400).end('طلب غير صالح')
    return
  }

  if (pathname === '/' || pathname === '') {
    sendFile(res, path.join(WEB_DIR, 'index.html'), 200)
    return
  }

  const resolved = path.resolve(WEB_DIR, '.' + pathname)
  if (!resolved.startsWith(WEB_DIR)) {
    res.writeHead(403).end('ممنوع')
    return
  }

  fs.stat(resolved, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(res, resolved, 200)
      return
    }
    // SPA fallback
    if (!path.extname(pathname)) {
      sendFile(res, path.join(WEB_DIR, 'index.html'), 200)
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('غير موجود')
  })
}

function handle(req, res) {
  const url = (req.url || '/').split('?')[0]
  if (url.startsWith('/api/') || url === '/api' || url === '/health') {
    proxyToApi(req, res)
    return
  }
  serveStatic(req, res)
}

function listenOn(server, port, scheme, onReady) {
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`[lan] المنفذ ${port} مشغول — توقف خادم الواجهة`)
      process.exit(0)
    }
    console.error('[lan] خطأ في الخادم:', err && err.message)
  })
  server.listen(port, '0.0.0.0', onReady)
}

function firstLanIp() {
  const ifaces = os.networkInterfaces()
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address
    }
  }
  return '127.0.0.1'
}

if (HAS_CERTS) {
  const server = https.createServer(
    { key: fs.readFileSync(CERT_KEY), cert: fs.readFileSync(CERT_CRT) },
    handle
  )
  listenOn(server, HTTPS_PORT, 'https', () => {
    console.log(`[lan] واجهة الهاتف: https://${firstLanIp()}:${HTTPS_PORT}  (الملفات: ${WEB_DIR})`)
  })
} else {
  const server = http.createServer(handle)
  listenOn(server, HTTP_PORT, 'http', () => {
    console.log(`[lan] واجهة الهاتف: http://${firstLanIp()}:${HTTP_PORT}  (بدون HTTPS — الكاميرا المباشرة تحتاج شهادة)`)
  })
}

process.on('SIGINT', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))

/**
 * حراسة: عند إغلاق البرنامج يتوقف خادم API — فيتوقف هذا الخادم تلقائياً
 * حتى لا يبقى المنفذ 5443 محجوزاً لتشغيل قادم.
 */
let apiMisses = 0
function watchApi() {
  const socket = net.connect(API_PORT, '127.0.0.1')
  socket.setTimeout(1200)
  socket.once('connect', () => {
    apiMisses = 0
    socket.destroy()
  })
  socket.once('timeout', () => {
    apiMisses++
    socket.destroy()
  })
  socket.once('error', () => {
    apiMisses++
    socket.destroy()
  })
  socket.once('close', () => {
    if (apiMisses >= 3) {
      console.log('[lan] توقف خادم API — إغلاق خادم الواجهة')
      process.exit(0)
    }
  })
}
setTimeout(() => setInterval(watchApi, 3000), 15000)
