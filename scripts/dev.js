const { spawn } = require('child_process')
const { existsSync, readFileSync } = require('fs')
const { join } = require('path')
const http = require('http')
const https = require('https')
const os = require('os')

function loadEnv() {
  const envPath = join(__dirname, '..', '.env')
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
}

function getLanIp() {
  const ifaces = os.networkInterfaces()
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address
    }
  }
  return '127.0.0.1'
}

loadEnv()
process.env.HOST = '0.0.0.0'
process.env.BIND_LAN = 'true'

const serverPort = Number(process.env.PORT || process.env.SERVER_PORT || 3001)
const webPort = Number(process.env.RENDERER_PORT || 5173)
const httpsPort = Number(process.env.LAN_HTTPS_PORT || 5443)
const lanIp = getLanIp()

const certDir = join(__dirname, '..', '.certs')
const certKey = join(certDir, 'server.key')
const certFile = join(certDir, 'server.crt')
const hasCerts = existsSync(certKey) && existsSync(certFile)

/**
 * وكيل HTTPS للهاتف: يقدّم نسخة Vite نفسها على منفذ آمن حتى تعمل الكاميرا المباشرة
 * (المتصفحات تمنع الكاميرا على HTTP). سطح المكتب يبقى على http://localhost.
 */
function startLanHttpsProxy() {
  return new Promise((resolve) => {
    const forwardHeaders = (req) => ({ ...req.headers, 'x-forwarded-proto': 'https' })

    const server = https.createServer(
      { key: readFileSync(certKey), cert: readFileSync(certFile) },
      (req, res) => {
        const proxyReq = http.request(
          { host: '127.0.0.1', port: webPort, method: req.method, path: req.url || '/', headers: forwardHeaders(req) },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
            proxyRes.pipe(res)
          }
        )
        proxyReq.on('error', () => {
          if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('HTTPS proxy: renderer is not ready yet')
        })
        req.pipe(proxyReq)
      }
    )

    server.on('upgrade', (req, socket, head) => {
      const proxyReq = http.request({
        host: '127.0.0.1',
        port: webPort,
        method: req.method,
        path: req.url || '/',
        headers: forwardHeaders(req),
      })
      proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
        const lines = ['HTTP/1.1 101 Switching Protocols']
        for (const [key, value] of Object.entries(proxyRes.headers)) {
          if (Array.isArray(value)) value.forEach((v) => lines.push(`${key}: ${v}`))
          else if (value !== undefined) lines.push(`${key}: ${value}`)
        }
        socket.write(lines.join('\r\n') + '\r\n\r\n')
        if (proxyHead && proxyHead.length) socket.write(proxyHead)
        if (head && head.length) proxySocket.write(head)
        proxySocket.pipe(socket)
        socket.pipe(proxySocket)
      })
      proxyReq.on('error', () => socket.destroy())
      proxyReq.end()
    })

    server.once('error', (err) => {
      console.error(`[dev] تعذّر تشغيل وكيل HTTPS على المنفذ ${httpsPort}:`, err.message)
      resolve(null)
    })
    server.listen(httpsPort, '0.0.0.0', () => resolve(server))
  })
}

async function main() {
  const cli = join(__dirname, '..', 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
  if (!existsSync(cli)) {
    console.error('[dev] electron-vite غير مثبت - شغّل npm install أولاً')
    process.exit(1)
  }

  delete process.env.LAN_HTTPS_PROXY
  let phoneProxy = null
  if (hasCerts) {
    try {
      phoneProxy = await startLanHttpsProxy()
    } catch (err) {
      console.error('[dev] تعذّر قراءة شهادة HTTPS:', err instanceof Error ? err.message : err)
    }
  }
  if (phoneProxy) {
    process.env.LAN_HTTPS_PORT = String(httpsPort)
    process.env.LAN_HTTPS_PROXY = '1'
  }

  console.log('')
  console.log('\x1b[42m\x1b[30m[dev] تشغيل على الشبكة المحلية (LAN)\x1b[0m')
  if (phoneProxy) {
    console.log(`\x1b[36m  الواجهة على الهاتف: https://${lanIp}:${httpsPort}  (كاميرا مباشرة)\x1b[0m`)
  } else {
    console.log(`\x1b[36m  الواجهة على الهاتف: http://${lanIp}:${webPort}\x1b[0m`)
    console.log('\x1b[33m  لتفعيل الكاميرا المباشرة شغّل مرة واحدة: npm run web:https:setup\x1b[0m')
  }
  console.log(`\x1b[36m  الـ API:          http://${lanIp}:${serverPort}/api/health\x1b[0m`)
  console.log(`\x1b[90m  محلياً:           http://localhost:${webPort}\x1b[0m`)
  console.log('\x1b[90m  إن لم يعمل من جهاز آخر، افتح المنافذ في جدار الحماية (Administrator):\x1b[0m')
  console.log(`\x1b[90m  netsh advfirewall firewall add rule name="Cosmetic Dev" dir=in action=allow protocol=TCP localport=${webPort},${serverPort},${httpsPort}\x1b[0m`)
  console.log('')

  const child = spawn(process.execPath, [cli, 'dev', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: process.env,
  })

  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal)
    else process.exit(code ?? 0)
  })

  child.on('error', (err) => {
    console.error('[dev] فشل تشغيل electron-vite:', err)
    process.exit(1)
  })

  const stop = () => {
    if (phoneProxy) {
      try {
        phoneProxy.close()
      } catch {
        // تجاهل
      }
      phoneProxy = null
    }
    if (!child.killed) child.kill('SIGTERM')
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

void main()
