import { app } from 'electron'
import { X509Certificate } from 'crypto'
import dgram from 'dgram'
import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * شهادات HTTPS المحلية لكل جهاز.
 *
 * الفلاشة تُسلَّم لأجهزة مختلفة، فلا تصلح شهادة مبنية على جهاز التطوير.
 * نولّد هنا CA محلية مرة واحدة تُحفظ مع بيانات الجهاز (userData)، ثم شهادة
 * خادم لكل عناوين الشبكة الحالية. إذا تغيّر عنوان الجهاز تُعاد شهادة الخادم
 * فقط، فتبقى الـCA نفسها ولا يعيد الهاتف تثبيت الشهادة.
 */

export interface LanAddress {
  name: string
  address: string
  preferred: boolean
}

export interface CertBundle {
  key: string
  cert: string
  caPath: string
  ips: string[]
}

interface GeneratedPair {
  key: string
  cert: string
}

const EXCLUDED_IFACE = /vEthernet|Loopback|Docker|VirtualBox|VMware|Hyper-V|Bluetooth|WSL|Tailscale|ZeroTier|Teredo|isatap/i
const PREFERRED_IFACE = /^(Wi-?Fi|Wireless|WLAN|Ethernet|LAN)/i

/** عناوين IPv4 المحلية مفلترة من بطاقات الشبكة الوهمية. */
export function lanAddresses(): LanAddress[] {
  try {
    const interfaces = os.networkInterfaces()
    const out: LanAddress[] = []
    for (const name of Object.keys(interfaces)) {
      if (EXCLUDED_IFACE.test(name)) continue
      for (const iface of interfaces[name] || []) {
        if (iface.family !== 'IPv4' || iface.internal) continue
        if (/^(127\.|169\.254\.|0\.)/.test(iface.address)) continue
        out.push({ name, address: iface.address, preferred: PREFERRED_IFACE.test(name) })
      }
    }
    return out.sort((a, b) => Number(b.preferred) - Number(a.preferred))
  } catch {
    return []
  }
}

/** عنوان الشبكة المفضّل (Wi-Fi/إيثرنت قبل البقية)، أو 127.0.0.1. */
export function preferredLanIp(): string {
  return lanAddresses()[0]?.address || '127.0.0.1'
}

/**
 * العنوان الذي تستخدمه الشبكة فعليًا للخروج: يختار بطاقة المسار الافتراضي
 * بدل بطاقات وهمية (VirtualBox وغيرها) قد تحمل اسم Ethernet.
 * لا يرسل أي بيانات — فقط يسأل نظام التشغيل عن عنوان المصدر.
 */
export async function resolvePreferredLanIp(): Promise<string> {
  const addresses = lanAddresses().map((item) => item.address)
  const fallback = addresses[0] || '127.0.0.1'

  const picked = await new Promise<string | null>((resolve) => {
    const socket = dgram.createSocket('udp4')
    let settled = false
    let timer: NodeJS.Timeout | null = null
    const finish = (value: string | null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        socket.close()
      } catch {
        // مغلق
      }
      resolve(value)
    }

    timer = setTimeout(() => finish(null), 1500)
    socket.once('error', () => finish(null))
    try {
      socket.connect(53, '8.8.8.8', () => {
        try {
          finish(socket.address().address)
        } catch {
          finish(null)
        }
      })
    } catch {
      finish(null)
    }
  })

  return picked && addresses.includes(picked) ? picked : fallback
}

function certDir(): string {
  // مجلد إعدادات Vexnar نفسه (يحذفه مثبّت الإزالة) بدل مجلد Chromium الداخلي
  return path.join(app.getPath('appData'), 'Vexnar', 'certs')
}

function readIfExists(file: string): string | null {
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  } catch {
    return null
  }
}

function safeWrite(file: string, content: string): void {
  fs.writeFileSync(file, content, { encoding: 'utf8' })
}

/** هل تنتهي صلاحية الشهادة قريبًا (أقل من 30 يومًا)؟ */
function needsRenewal(certPem: string): boolean {
  try {
    const cert = new X509Certificate(certPem)
    const end = new Date(cert.validTo).getTime()
    if (!Number.isFinite(end)) return true
    return end - Date.now() < 30 * 24 * 60 * 60 * 1000
  } catch {
    return true
  }
}

/**
 * يضمن وجود CA وشهادة خادم صالحة لعناوين الجهاز الحالية.
 * يعيد null عند الفشل حتى يعمل البرنامج على HTTP بدل أن يتعطل.
 */
export async function ensureCertificates(): Promise<CertBundle | null> {
  try {
    const dir = certDir()
    fs.mkdirSync(dir, { recursive: true })

    const caKeyPath = path.join(dir, 'rootCA.key')
    const caCertPath = path.join(dir, 'rootCA.crt')
    const serverKeyPath = path.join(dir, 'server.key')
    const serverCertPath = path.join(dir, 'server.crt')
    const metaPath = path.join(dir, 'server-ips.json')

    const ips = lanAddresses().map((item) => item.address)
    const hostname = os.hostname() || 'vexnar'

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mkcert = require('mkcert') as {
      createCA: (opts: Record<string, unknown>) => Promise<GeneratedPair>
      createCert: (opts: Record<string, unknown>) => Promise<GeneratedPair>
    }

    let caKey = readIfExists(caKeyPath)
    let caCert = readIfExists(caCertPath)
    if (!caKey || !caCert) {
      const ca = await mkcert.createCA({
        organization: 'Vexnar Local CA',
        countryCode: 'DZ',
        state: 'Alger',
        locality: 'Alger',
        validity: 3650,
      })
      caKey = ca.key
      caCert = ca.cert
      safeWrite(caKeyPath, caKey)
      safeWrite(caCertPath, caCert)
      // CA جديدة ⇒ لا بد من شهادة خادم جديدة
      try {
        fs.rmSync(serverKeyPath, { force: true })
        fs.rmSync(serverCertPath, { force: true })
      } catch {
        /* تجاهل */
      }
    }

    const previous = (() => {
      try {
        const raw = readIfExists(metaPath)
        return raw ? (JSON.parse(raw) as { ips?: string[]; hostname?: string }) : null
      } catch {
        return null
      }
    })()

    const ipsChanged =
      !previous ||
      previous.hostname !== hostname ||
      (previous.ips || []).slice().sort().join('|') !== ips.slice().sort().join('|')

    let serverKey = readIfExists(serverKeyPath)
    let serverCert = readIfExists(serverCertPath)

    if (!serverKey || !serverCert || ipsChanged || needsRenewal(serverCert)) {
      const domains = ['localhost', '127.0.0.1', '::1', hostname, ...ips]
      let pair: GeneratedPair
      try {
        pair = await mkcert.createCert({
          ca: { key: caKey, cert: caCert },
          domains,
          validity: 825,
          organization: 'Vexnar Local',
        })
      } catch {
        // بعض أسماء الأجهزة غير اللاتينية تُفشل التوليد — نعيد المحاولة بالعناوين فقط
        pair = await mkcert.createCert({
          ca: { key: caKey, cert: caCert },
          domains: ['localhost', '127.0.0.1', '::1', ...ips],
          validity: 825,
          organization: 'Vexnar Local',
        })
      }
      serverKey = pair.key
      serverCert = pair.cert
      safeWrite(serverKeyPath, serverKey)
      safeWrite(serverCertPath, serverCert)
      safeWrite(metaPath, JSON.stringify({ ips, hostname, updatedAt: new Date().toISOString() }, null, 2))
    }

    return { key: serverKey, cert: serverCert, caPath: caCertPath, ips }
  } catch (err) {
    console.warn('[certs] تعذر تجهيز شهادة الهاتف:', err instanceof Error ? err.message : String(err))
    return null
  }
}

/** مسار شهادة الـCA إن وُجدت — تُقدَّم للهاتف عبر صفحة الإعداد. */
export function getCaPath(): string | null {
  const file = path.join(certDir(), 'rootCA.crt')
  try {
    return fs.existsSync(file) ? file : null
  } catch {
    return null
  }
}
