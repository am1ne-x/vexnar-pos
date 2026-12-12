/**
 * تقديم شهادة الجذر المحلية عبر HTTP حتى يستطيع الهاتف تنزيلها وتثبيتها.
 * لا يقدّم مفتاح CA الخاص إطلاقاً.
 * التشغيل: npm run web:ca:serve  (المنفذ الافتراضي 8099)
 */
const fs = require('fs')
const http = require('http')
const path = require('path')
const os = require('os')

const root = path.resolve(__dirname, '..')
const caPath = path.join(root, '.certs', 'rootCA.crt')
const port = Number(process.env.CA_PORT || 8099)

function lanAddresses() {
  const out = new Set()
  const interfaces = os.networkInterfaces()
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.add(net.address)
    }
  }
  return [...out]
}

if (!fs.existsSync(caPath)) {
  console.error('[ca] لم يتم العثور على .certs/rootCA.crt')
  console.error('[ca] شغّل أولاً: npm run web:https:setup')
  process.exit(1)
}

const page = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>تثبيت شهادة Vexnar المحلية</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 22px; font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; background: #f8fafc; color: #0f172a; line-height: 1.8; }
  main { max-width: 620px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 22px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  p { margin: 8px 0; color: #334155; font-size: 14px; }
  a.download { display: block; text-align: center; margin: 18px 0; padding: 14px; border-radius: 12px; background: #4169e1; color: #fff; text-decoration: none; font-weight: 800; }
  h2 { font-size: 15px; margin: 18px 0 4px; color: #1e293b; }
  ol { margin: 4px 18px 0 0; padding: 0 0 0 0; font-size: 13.5px; color: #334155; }
  code { background: #f1f5f9; padding: 2px 6px; border-radius: 6px; font-size: 12.5px; direction: ltr; display: inline-block; }
  .note { margin-top: 18px; padding: 10px 12px; border-radius: 10px; background: #fff7ed; color: #9a3412; font-size: 12.5px; }
</style>
</head>
<body>
<main>
  <h1>شهادة HTTPS المحلية</h1>
  <p>ثبّت هذه الشهادة على الهاتف مرة واحدة، ليعمل فتح الكاميرا بدون تحذيرات أمان.</p>
  <a class="download" href="/rootCA.crt" download="rootCA.crt">تحميل rootCA.crt</a>

  <h2>Android</h2>
  <ol>
    <li>نزّل الملف من الزر أعلاه.</li>
    <li>الإعدادات ← الأمان ← التشفير وبيانات الاعتماد ← تثبيت شهادة ← شهادة CA.</li>
    <li>اختر <code>rootCA.crt</code> (قد تحتاج اختيار «تثبيت على أي حال»).</li>
  </ol>

  <h2>iPhone / iPad</h2>
  <ol>
    <li>افتح الصفحة في Safari ونزّل الملف.</li>
    <li>الإعدادات ← عام ← VPN وإدارة الأجهزة ← ثبّت الملف الشخصي.</li>
    <li>الإعدادات ← عام ← حول ← إعدادات الثقة بالشهادات ← فعّل الثقة الكاملة للشهادة.</li>
  </ol>

  <h2>Windows (هذا الجهاز)</h2>
  <p>من مجلد المشروع شغّل:</p>
  <code>certutil -addstore -user Root ".certs\\rootCA.crt"</code>

  <div class="note">هذه الشهادة مخصصة للتطوير المحلي فقط. لا تنشر ملف <code>rootCA.key</code> أو مجلد <code>.certs</code>.</div>
</main>
</body>
</html>`

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0]
  if (url === '/rootCA.crt' || url === '/ca.crt' || url === '/rootCA.pem') {
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="rootCA.crt"',
      'Cache-Control': 'no-store',
    })
    fs.createReadStream(caPath).pipe(res)
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(page)
})

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`[ca] المنفذ ${port} مستخدم بالفعل. أوقف العملية الأخرى أو استخدم CA_PORT=8100.`)
  } else {
    console.error('[ca] فشل تشغيل الخادم:', err && err.message ? err.message : err)
  }
  process.exit(1)
})

server.listen(port, '0.0.0.0', () => {
  const ips = lanAddresses()
  console.log(`[ca] صفحة تثبيت الشهادة تعمل على المنفذ ${port}`)
  console.log(`[ca] من هذا الجهاز: http://localhost:${port}`)
  for (const ip of ips) console.log(`[ca] من الهاتف:    http://${ip}:${port}`)
  console.log('[ca] أوقف هذا الأمر بعد انتهاء التثبيت (Ctrl+C).')
})
