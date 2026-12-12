import { lookup } from 'dns/promises'
import { AppError } from '../../middleware/errorHandler'

/**
 * تنزيل صورة من الإنترنت وإرجاعها base64 (للبطاقة السحرية)
 * حماية SSRF: http/https فقط + حظر عناوين الشبكات الخاصة بعد حل DNS + حد حجم ونوع ومهلة
 */

const MAX_BYTES = 6 * 1024 * 1024
const TIMEOUT_MS = 15000

function isPrivateIPv4(parts: number[]): boolean {
  const [a, b] = parts
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 0) return true
  if (a >= 224) return true
  return false
}

function isBlockedIP(ip: string): boolean {
  const v = ip.toLowerCase()
  // IPv6 محلية/خاصة
  if (v === '::1' || v === '::' || v.startsWith('fe80:') || v.startsWith('fc') || v.startsWith('fd') || v.includes('::ffff:')) {
    // ::ffff:a.b.c.d — افحص الجزء IPv4
    const m = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)/)
    if (m) return isBlockedIP(m[1])
    return true
  }
  const parts = v.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  return isPrivateIPv4(parts)
}

export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim().replace(/\.$/, '')
  if (!h || h === 'localhost') return true
  // IP حرفي؟
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return isBlockedIP(h)
  if (h.includes(':')) return isBlockedIP(h)
  return false
}

/** حل DNS والتحقق أن كل العناوين عامة (يمنع DNS rebinding الأساسي) */
async function assertPublicHost(hostname: string): Promise<void> {
  if (isBlockedHost(hostname)) {
    throw new AppError('رابط الصورة غير مسموح (مضيف داخلي)', 400, { code: 'URL_BLOCKED' })
  }
  let addresses: Array<{ address: string }>
  try {
    addresses = (await lookup(hostname, { all: true, verbatim: true })) as Array<{ address: string }>
  } catch {
    throw new AppError('تعذر حل عنوان الصورة', 400, { code: 'DNS_FAILED' })
  }
  if (!addresses.length || addresses.some((a) => isBlockedIP(a.address))) {
    throw new AppError('رابط الصورة غير مسموح (مضيف داخلي)', 400, { code: 'URL_BLOCKED' })
  }
}

export interface FetchedImage {
  dataUrl: string
  mime: string
  size: number
}

export async function fetchImageAsDataUrl(url: string): Promise<FetchedImage> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new AppError('رابط الصورة غير صالح', 400, { code: 'INVALID_URL' })
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError('رابط الصورة غير مسموح (http/https فقط)', 400, { code: 'URL_BLOCKED' })
  }
  if (parsed.username || parsed.password) {
    throw new AppError('رابط الصورة غير مسموح', 400, { code: 'URL_BLOCKED' })
  }

  await assertPublicHost(parsed.hostname)

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(parsed.toString(), {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'CosmeticStore/1.0 (product-image-fetch)', Accept: 'image/*' },
    })
  } catch (err) {
    clearTimeout(timer)
    if ((err as Error)?.name === 'AbortError') throw new AppError('انتهت مهلة تنزيل الصورة', 400, { code: 'FETCH_TIMEOUT' })
    throw new AppError('تعذر تنزيل الصورة — تحقق من الإنترنت', 400, { code: 'FETCH_FAILED' })
  } finally {
    clearTimeout(timer)
  }

  if (!res.ok) throw new AppError(`تعذر تنزيل الصورة (خطأ ${res.status})`, 400, { code: 'FETCH_FAILED' })
  const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (!mime.startsWith('image/')) throw new AppError('الرابط لا يشير إلى صورة', 400, { code: 'NOT_AN_IMAGE' })

  const lenHeader = res.headers.get('content-length')
  if (lenHeader && Number(lenHeader) > MAX_BYTES) {
    throw new AppError('حجم الصورة كبير جداً (الحد 6MB)', 400, { code: 'IMAGE_TOO_LARGE' })
  }

  // قراءة بحد أقصى مع إلغاء عند التجاوز (حماية من Content-Length كاذب)
  const reader = res.body?.getReader()
  if (!reader) throw new AppError('تعذر قراءة الصورة', 400, { code: 'FETCH_FAILED' })
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      total += value.byteLength
      if (total > MAX_BYTES) {
        try { await reader.cancel() } catch { /* ignore */ }
        throw new AppError('حجم الصورة كبير جداً (الحد 6MB)', 400, { code: 'IMAGE_TOO_LARGE' })
      }
      chunks.push(value)
    }
  }
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)))
  return {
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    mime,
    size: buf.byteLength,
  }
}
