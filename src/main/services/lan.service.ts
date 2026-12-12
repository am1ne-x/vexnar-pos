import { app } from 'electron'
import http from 'http'
import https from 'https'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import {
  ensureCertificates,
  getCaPath,
  lanAddresses,
  resolvePreferredLanIp,
  type CertBundle,
} from './certs.service'
import { firewallRuleExists } from './firewall.service'
import { getDeviceSetting } from '../runtime'

/**
 * خادم الهاتف (LAN) — نسخة الويب من نفس البرنامج داخل متصفح الهاتف.
 *
 * البنية:
 * - Express يبقى على 127.0.0.1 فقط، والوسيط هنا هو الوحيد المكشوف للشبكة.
 * - HTTPS على 5443 لخدمة الواجهة والـAPI (شرط عمل كاميرا الهاتف).
 * - HTTP على 5173 لصفحة الإعداد وتنزيل شهادة الـCA ثم التوجيه إلى HTTPS.
 * - الطلبات القادمة عبر الوسيط تُعلَّم بترويسة x-vexnar-lan فيُلزمها الخادم بالدخول.
 *
 * متغيرات البيئة الاختيارية:
 *   LAN_HTTPS_PORT  منفذ الواجهة (افتراضي 5443)
 *   LAN_HTTP_PORT   منفذ صفحة الإعداد (افتراضي 5173)
 *   DISABLE_LAN=true / LAN_ENABLED=false لتعطيل الخادم كليًا
 */

export interface LanInfo {
  url: string
  port: number
  protocol: 'https' | 'http'
  setupUrl: string
  httpPort: number
  ips: string[]
  hasCert: boolean
}

export interface LanStatus {
  enabled: boolean
  info: LanInfo | null
  firewall: boolean
  hasCert: boolean
  ips: Array<{ name: string; address: string; preferred: boolean }>
}

const MIME: Record<string, string> = {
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

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map'])

const HTTP_PORT = () => Number(process.env.LAN_HTTP_PORT || 5173)
const HTTPS_PORT = () => Number(process.env.LAN_HTTPS_PORT || 5443)

let httpServer: http.Server | null = null
let httpsServer: https.Server | null = null
let lanInfo: LanInfo | null = null
let lanWebDir = ''
let lanApiPort = 3001
let lanProtocol: 'https' | 'http' = 'http'
let lanPrimaryIp = '127.0.0.1'
let lanCerts: CertBundle | null = null
let starting = false
let watchTimer: NodeJS.Timeout | null = null

/** مجلد الواجهة المبنية — يخرج من asar عند الحزم. */
function resolveWebDir(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'renderer'),
    path.join(app.getAppPath(), 'out', 'renderer'),
    path.join(process.resourcesPath || '', 'app.asar', 'out', 'renderer'),
    path.join(process.resourcesPath || '', 'renderer'),
    path.join(process.cwd(), 'out', 'renderer'),
    path.join(process.cwd(), 'dist'),
  ]
  for (const dir of candidates) {
    try {
      if (dir && fs.existsSync(path.join(dir, 'index.html'))) return dir
    } catch {
      // تجاهل
    }
  }
  return undefined
}

function resolveApiPort(): number {
  return Number(process.env.PORT || process.env.SERVER_PORT || 3001)
}

/** حفظ رابط الهاتف في logs/phone-url.txt للتوافق مع المشغّل. */
function writePhoneUrl(url: string): void {
  const dirs = [
    path.join(process.cwd(), 'logs'),
    path.join(app.getAppPath(), 'logs'),
    path.join(app.getPath('userData'), 'logs'),
  ]
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'phone-url.txt'), `${url}\n`, 'utf8')
      return
    } catch {
      // مجلد غير قابل للكتابة (مثلاً داخل asar) — نجرّب التالي
    }
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) {
    res.end()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

function sendBuffer(
  res: http.ServerResponse,
  status: number,
  body: Buffer,
  contentType: string,
  filename?: string
): void {
  if (res.headersSent) {
    res.end()
    return
  }
  const headers: http.OutgoingHttpHeaders = {
    'content-type': contentType,
    'content-length': body.length,
    'cache-control': 'no-store',
  }
  if (filename) headers['content-disposition'] = `attachment; filename="${filename}"`
  res.writeHead(status, headers)
  res.end(body)
}

/** تحويل طلبات API إلى خادم Express المحلي. */
function proxyToApi(req: http.IncomingMessage, res: http.ServerResponse): void {
  const headers: http.OutgoingHttpHeaders = {
    ...req.headers,
    host: `127.0.0.1:${lanApiPort}`,
    'x-forwarded-proto': lanProtocol,
    // علامة أن الطلب جاء من الشبكة: يُلزمه Express بتسجيل الدخول (انظر server/app.ts)
    'x-vexnar-lan': '1',
    // لا نمرّر X-Forwarded-For: Express غير معدّ لـ trust proxy،
    // وexpress-rate-limit يعتبره إعداداً خاطئاً. كل طلبات الهاتف تصل عبر 127.0.0.1 أصلاً.
  }

  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: lanApiPort,
      method: req.method,
      path: req.url || '/',
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    }
  )

  upstream.on('error', () => {
    sendJson(res, 502, { success: false, messageAr: 'الخادم غير جاهز بعد', code: 'API_NOT_READY' })
  })
  req.pipe(upstream)
}

function sendFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
  statusCode: number
): void {
  const ext = path.extname(filePath).toLowerCase()
  const isAsset = filePath.includes(`${path.sep}assets${path.sep}`)
  const headers: http.OutgoingHttpHeaders = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-store',
  }

  const acceptsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
  const shouldGzip = acceptsGzip && COMPRESSIBLE.has(ext)

  if (shouldGzip) {
    headers['content-encoding'] = 'gzip'
    headers['vary'] = 'Accept-Encoding'
    res.writeHead(statusCode, headers)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = fs.createReadStream(filePath)
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(404)
      res.end()
    })
    stream.pipe(zlib.createGzip({ level: 6 })).pipe(res)
    return
  }

  if (req.method === 'HEAD') {
    res.writeHead(statusCode, headers)
    res.end()
    return
  }

  const stream = fs.createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('غير موجود')
  })
  stream.once('open', () => {
    try {
      headers['content-length'] = fs.statSync(filePath).size
    } catch {
      // تجاهل
    }
    res.writeHead(statusCode, headers)
    stream.pipe(res)
  })
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    res.end()
    return
  }

  let pathname: string
  try {
    pathname = decodeURIComponent((req.url || '/').split('?')[0])
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('طلب غير صالح')
    return
  }

  if (pathname === '/' || pathname === '') {
    sendFile(req, res, path.join(lanWebDir, 'index.html'), 200)
    return
  }

  const resolved = path.resolve(lanWebDir, '.' + pathname)
  const insideWebDir = resolved === lanWebDir || resolved.startsWith(lanWebDir + path.sep)
  if (!insideWebDir) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('ممنوع')
    return
  }

  fs.stat(resolved, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(req, res, resolved, 200)
      return
    }
    // SPA fallback — أي مسار بلا امتداد يُعاد إلى index.html
    if (!path.extname(pathname)) {
      sendFile(req, res, path.join(lanWebDir, 'index.html'), 200)
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('غير موجود')
  })
}

/** خادم الواجهة الكامل (HTTPS، أو HTTP عند تعذّر الشهادة). */
function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = (req.url || '/').split('?')[0]
  if (url === '/api' || url.startsWith('/api/') || url === '/health') {
    proxyToApi(req, res)
    return
  }
  serveStatic(req, res)
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** صفحة إعداد الهاتف: تثبيت الشهادة ثم فتح البرنامج. */
function setupPageHtml(info: LanInfo): string {
  const httpsUrl = info.url
  const safeHttps = escapeHtml(httpsUrl)
  const safeIp = escapeHtml(lanPrimaryIp)
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>إعداد الهاتف — Vexnar</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f1f5f9;color:#0f172a;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;line-height:1.85}
  .wrap{max-width:560px;margin:0 auto;padding:22px 18px 40px}
  .brand{display:flex;align-items:center;gap:10px;margin-bottom:18px}
  .logo{width:44px;height:44px;border-radius:12px;background:#0f172a;color:#5eead4;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:20px}
  h1{font-size:22px;margin:0}
  .sub{color:#64748b;font-size:13px}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:18px;margin-bottom:14px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
  .step{display:flex;gap:12px;margin-bottom:14px}
  .num{flex:0 0 30px;height:30px;border-radius:50%;background:#0f766e;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px}
  .step b{display:block;margin-bottom:2px}
  .step p{margin:0;color:#475569;font-size:14px}
  .btn{display:block;text-align:center;text-decoration:none;background:#0f766e;color:#fff;font-weight:700;padding:14px 16px;border-radius:12px;margin:10px 0}
  .btn.alt{background:#e2e8f0;color:#0f172a}
  .url{direction:ltr;text-align:left;background:#0f172a;color:#5eead4;border-radius:10px;padding:10px 12px;font-family:ui-monospace,Consolas,monospace;font-size:13px;word-break:break-all}
  .note{font-size:13px;color:#64748b}
  .warn{background:#fffbeb;border-color:#fde68a;color:#92400e;font-size:13px}
  details{margin-top:6px}
  summary{cursor:pointer;font-weight:600;color:#0f766e}
  ol,ul{padding-inline-start:20px;margin:8px 0}
  li{font-size:14px;color:#334155;margin-bottom:4px}
</style>
</head>
<body>
<div class="wrap">
  <div class="brand">
    <div class="logo">V</div>
    <div><h1>Vexnar على الهاتف</h1><div class="sub">الجهاز: ${safeIp}</div></div>
  </div>

  <div class="card">
    <div class="step"><div class="num">1</div><div><b>حمّل شهادة الهاتف</b><p>تُثبَّت مرة واحدة على كل هاتف، وتفعّل الكاميرا وقراءة الباركود بأمان.</p></div></div>
    <a class="btn alt" href="/ca.crt" download="vexnar-phone.crt">تحميل شهادة الهاتف</a>
  </div>

  <div class="card">
    <div class="step"><div class="num">2</div><div><b>ثبّت الشهادة</b><p>اتبع خطوات هاتفك أدناه.</p></div></div>
    <details open>
      <summary>أندرويد</summary>
      <ol>
        <li>افتح الملف الذي حمّلته للتو.</li>
        <li>الإعدادات ← الأمان ← التشفير وبيانات الاعتماد ← تثبيت شهادة ← شهادة CA.</li>
        <li>اختر الملف، ثم «تثبيت على أي حال».</li>
      </ol>
    </details>
    <details>
      <summary>آيفون / آيباد</summary>
      <ol>
        <li>افتح الملف في Safari ثم اسمح بتنزيل الملف الشخصي.</li>
        <li>الإعدادات ← «تم تنزيل الملف الشخصي» ← تثبيت.</li>
        <li>الإعدادات ← عام ← حول ← إعدادات الثقة بالشهادة ← فعّل «Vexnar Local CA».</li>
      </ol>
    </details>
  </div>

  <div class="card">
    <div class="step"><div class="num">3</div><div><b>افتح البرنامج</b><p>سجّل الدخول باسم المستخدم وكلمة المرور نفسها المستخدمة على الحاسوب.</p></div></div>
    <a class="btn" href="${safeHttps}">فتح Vexnar</a>
    <div class="url">${safeHttps}</div>
  </div>

  <div class="card warn">
    لا يعمل الهاتف إلا إذا كان على نفس شبكة Wi-Fi الخاصة بالحاسوب وكان البرنامج مفتوحًا عليه.
  </div>

  <p class="note">هذه الصفحة تُقدَّم من حاسوبك داخل شبكتك المحلية، ولا ترسل أي بيانات إلى الإنترنت.</p>
</div>
</body>
</html>`
}

/** خادم HTTP: صفحة الإعداد والشهادة فقط، ثم توجيه إلى HTTPS. */
function handleSetup(req: http.IncomingMessage, res: http.ServerResponse): void {
  const pathname = (req.url || '/').split('?')[0]

  if (pathname === '/health') {
    sendJson(res, 200, { success: true, messageAr: 'الخادم يعمل', mode: 'setup' })
    return
  }

  if (pathname === '/ca.crt' || pathname === '/cert' || pathname === '/vexnar-phone.crt') {
    const caPath = getCaPath()
    if (!caPath) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('الشهادة غير متاحة')
      return
    }
    try {
      sendBuffer(
        res,
        200,
        fs.readFileSync(caPath),
        'application/x-x509-ca-cert',
        'vexnar-phone.crt'
      )
    } catch {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('تعذر قراءة الشهادة')
    }
    return
  }

  if (pathname === '/' || pathname === '/setup' || pathname === '/index.html') {
    if (!lanInfo) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('الخادم قيد التشغيل، أعد المحاولة بعد لحظات')
      return
    }
    sendBuffer(res, 200, Buffer.from(setupPageHtml(lanInfo), 'utf8'), 'text/html; charset=utf-8')
    return
  }

  if (lanInfo?.protocol === 'https') {
    const target = `https://${lanPrimaryIp}:${lanInfo.port}${req.url || '/'}`
    res.writeHead(302, { location: target, 'cache-control': 'no-store' })
    res.end()
    return
  }

  // لا شهادة متاحة: نخدم البرنامج على HTTP (بلا كاميرا)
  handle(req, res)
}

/** بدء الاستماع على أول منفذ حر بدءًا من المطلوب. */
function listen(server: http.Server | https.Server, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: number | null) => {
      if (settled) return
      settled = true
      server.removeListener('error', onError)
      resolve(result)
    }
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.warn(`[LAN] المنفذ ${port} مشغول — نجرّب التالي`)
      } else {
        console.warn('[LAN] تعذر تشغيل خادم الهاتف:', err.message)
      }
      finish(null)
    }

    server.once('error', onError)
    server.listen(port, '0.0.0.0', () => finish(port))
  })
}

async function listenOn(server: http.Server | https.Server, basePort: number): Promise<number | null> {
  for (let offset = 0; offset < 10; offset += 1) {
    const port = await listen(server, basePort + offset)
    if (port) return port
  }
  return null
}

function buildInfo(httpPort: number, httpsPort: number | null, certs: CertBundle | null): LanInfo {
  const protocol: 'https' | 'http' = httpsPort ? 'https' : 'http'
  const appPort = httpsPort || httpPort
  return {
    url: `${protocol}://${lanPrimaryIp}:${appPort}`,
    port: appPort,
    protocol,
    setupUrl: httpsPort ? `http://${lanPrimaryIp}:${httpPort}` : '',
    httpPort,
    ips: lanAddresses().map((item) => item.address),
    hasCert: !!certs,
  }
}

/**
 * تشغيل خادم الهاتف. يُستدعى مرة واحدة عند إقلاع البرنامج.
 * لا يرمي استثناءً حتى لا يمنع فتح الواجهة على الحاسوب.
 */
export async function startLanServer(): Promise<LanInfo | null> {
  if (lanInfo) return lanInfo
  if (starting) return lanInfo
  starting = true
  try {
    if (process.env.DISABLE_LAN === 'true' || process.env.LAN_ENABLED === 'false') {
      console.log('[LAN] خادم الهاتف معطّل عبر متغيرات البيئة')
      return null
    }

    // في وضع electron-vite dev، Vite يتولى واجهة الهاتف عبر scripts/dev.js
    const devUrl = process.env.ELECTRON_RENDERER_URL || process.env.ELECTRON_START_URL
    if (!app.isPackaged && (devUrl || process.env.LAN_HTTPS_PROXY === '1')) {
      console.log('[LAN] وضع التطوير: واجهة الهاتف يديرها Vite')
      return null
    }

    const webDir = resolveWebDir()
    if (!webDir) {
      console.warn('[LAN] لم يتم العثور على ملفات الواجهة المبنية — شغّل npm run build')
      return null
    }

    lanWebDir = webDir
    lanApiPort = resolveApiPort()
    lanPrimaryIp = await resolvePreferredLanIp()
    lanCerts = await ensureCertificates()
    lanProtocol = lanCerts ? 'https' : 'http'

    const httpSrv = http.createServer(dispatchHttp)
    httpSrv.keepAliveTimeout = 65_000
    httpSrv.headersTimeout = 70_000
    const httpPort = await listenOn(httpSrv, HTTP_PORT())
    if (!httpPort) {
      console.warn('[LAN] تعذر حجز منفذ صفحة الإعداد')
      return null
    }
    httpServer = httpSrv

    let httpsPort: number | null = null
    if (lanCerts) {
      const secure = https.createServer({ key: lanCerts.key, cert: lanCerts.cert }, handle)
      secure.keepAliveTimeout = 65_000
      secure.headersTimeout = 70_000
      httpsPort = await listenOn(secure, HTTPS_PORT())
      if (httpsPort) {
        httpsServer = secure
      } else {
        console.warn('[LAN] تعذر تشغيل HTTPS — يعمل الهاتف عبر HTTP بلا كاميرا')
      }
    }

    lanInfo = buildInfo(httpPort, httpsPort, lanCerts)
    lanProtocol = lanInfo.protocol
    writePhoneUrl(lanInfo.url)
    console.log(`[LAN] واجهة الهاتف جاهزة: ${lanInfo.url} (إعداد: ${lanInfo.setupUrl || 'لا يوجد'})`)
    if (!lanCerts) {
      console.warn('[LAN] بدون شهادة HTTPS — الكاميرا المباشرة في المتصفح لن تعمل')
    }
    return lanInfo
  } catch (err) {
    console.warn('[LAN] تعذر تشغيل خادم الهاتف:', err instanceof Error ? err.message : String(err))
    return null
  } finally {
    starting = false
  }
}

/** HTTP يعمل دائمًا: صفحة إعداد قبل الشهادة، أو الواجهة كاملة إن تعذّرت الشهادة. */
function dispatchHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
  if (httpsServer) handleSetup(req, res)
  else handle(req, res)
}

export function getLanInfo(): LanInfo | null {
  return lanInfo
}

export function isLanEnabled(): boolean {
  if (process.env.DISABLE_LAN === 'true' || process.env.LAN_ENABLED === 'false') return false
  return getDeviceSetting<boolean>('app_lan_enabled', true) !== false
}

/** حالة كاملة للبطاقة: التشغيل، الرابط، جدار الحماية، عناوين الشبكة. */
export async function getPhoneStatus(): Promise<LanStatus> {
  return {
    enabled: isLanEnabled(),
    info: lanInfo,
    firewall: await firewallRuleExists(),
    hasCert: !!lanCerts,
    ips: lanAddresses().map((item) => ({
      name: item.name,
      address: item.address,
      preferred: item.address === lanPrimaryIp,
    })),
  }
}

/** إيقاف الخادمين دون المساس بمراقبة الشبكة. */
async function closeServers(): Promise<void> {
  const httpSrv = httpServer
  const httpsSrv = httpsServer
  httpServer = null
  httpsServer = null
  lanInfo = null
  await Promise.all(
    [httpSrv, httpsSrv].map(
      (srv) =>
        new Promise<void>((resolve) => {
          if (!srv) return resolve()
          try {
            srv.close(() => resolve())
            // لا ننتظر اتصالات معلّقة إلى الأبد
            setTimeout(resolve, 1500)
          } catch {
            resolve()
          }
        })
    )
  )
}

export async function stopLanServer(): Promise<void> {
  stopNetworkWatch()
  await closeServers()
}

/** إعادة التشغيل بعد تغيّر الشبكة أو تغيير الإعداد. */
export async function restartLanServer(): Promise<LanInfo | null> {
  await closeServers()
  return startLanServer()
}

/** يطبّق إعداد التشغيل الحالي (يُستدعى بعد حفظ الإعدادات). */
export async function syncLanServer(): Promise<LanInfo | null> {
  if (!isLanEnabled()) {
    await closeServers()
    return null
  }
  if (lanInfo) return lanInfo
  return startLanServer()
}

/**
 * مراقبة تغيّر عنوان الشبكة: عند تغيّر IP تُعاد الشهادة ويُحدَّث الرابط
 * تلقائيًا، فلا يحتاج صاحب المحل إلى إعادة تشغيل البرنامج.
 */
export function startNetworkWatch(onChange: (info: LanInfo | null) => void): void {
  stopNetworkWatch()
  watchTimer = setInterval(() => {
    void (async () => {
      if (!lanInfo) return
      const current = lanAddresses().map((item) => item.address).slice().sort().join('|')
      const previous = lanInfo.ips.slice().sort().join('|')
      if (current === previous) return
      console.log('[LAN] تغيّر عنوان الشبكة — إعادة تشغيل خادم الهاتف')
      const info = await restartLanServer()
      try {
        onChange(info)
      } catch {
        // واجهة مغلقة
      }
    })()
  }, 15_000)
  watchTimer.unref?.()
}

export function stopNetworkWatch(): void {
  if (watchTimer) {
    clearInterval(watchTimer)
    watchTimer = null
  }
}
