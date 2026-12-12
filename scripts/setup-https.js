/**
 * إنشاء شهادة HTTPS محلية لتشغيل كاميرا الهاتف في نسخة الويب.
 * - ينشئ CA محلياً (مرة واحدة) وشهادة خادم تغطي localhost وعناوين LAN.
 * - لا يعمل داخل Electron ولا يعدّل أي ملفات خاصة بسطح المكتب.
 */
const fs = require('fs')
const path = require('path')
const os = require('os')
const { createCA, createCert } = require('mkcert')

const root = path.resolve(__dirname, '..')
const certDir = path.join(root, '.certs')
const caKeyPath = path.join(certDir, 'rootCA.key')
const caCertPath = path.join(certDir, 'rootCA.crt')
const serverKeyPath = path.join(certDir, 'server.key')
const serverCertPath = path.join(certDir, 'server.crt')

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

async function main() {
  fs.mkdirSync(certDir, { recursive: true })

  let ca
  if (fs.existsSync(caKeyPath) && fs.existsSync(caCertPath)) {
    ca = {
      key: fs.readFileSync(caKeyPath, 'utf8'),
      cert: fs.readFileSync(caCertPath, 'utf8'),
    }
    console.log('[https] استخدام CA الموجود في .certs/rootCA.crt')
  } else {
    ca = await createCA({
      organization: 'Cosmetic Local Dev CA',
      countryCode: 'DZ',
      state: 'Alger',
      locality: 'Alger',
      validity: 3650,
    })
    fs.writeFileSync(caKeyPath, ca.key)
    fs.writeFileSync(caCertPath, ca.cert)
    console.log('[https] تم إنشاء CA محلي جديد: .certs/rootCA.crt')
  }

  const ips = lanAddresses()
  const domains = ['localhost', '127.0.0.1', '::1', ...ips]
  const cert = await createCert({
    ca,
    domains,
    validity: 825,
    organization: 'Cosmetic Local Dev',
  })

  fs.writeFileSync(serverKeyPath, cert.key)
  fs.writeFileSync(serverCertPath, cert.cert)

  console.log('[https] تم إنشاء شهادة الخادم: .certs/server.crt')
  console.log(`[https] العناوين المغطاة: ${domains.join(', ')}`)
  console.log('')
  console.log('الخطوات:')
  console.log('  1) ثبّت شهادة الجذر على هذا الجهاز (مرة واحدة):')
  console.log('     certutil -addstore -user Root ".certs\\rootCA.crt"')
  console.log('  2) شغّل الواجهة: npm run dev:weball')
  console.log('  3) على الهاتف افتح: https://<LAN_IP>:5173')
  console.log('     إن ظهر تحذير شهادة، ثبّت الجذر أولاً: npm run web:ca:serve')
  console.log('')
  console.log('ملاحظة: لا تشارك .certs/rootCA.key ولا ترفعه إلى Git.')
}

main().catch((err) => {
  console.error('[https] فشل إنشاء الشهادة:', err && err.message ? err.message : err)
  process.exit(1)
})
