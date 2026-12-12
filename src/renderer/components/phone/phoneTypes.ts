/**
 * أنواع حالة خادم الهاتف المشتركة بين بطاقة الإعدادات والبطاقة الرئيسية
 * وشاشة «شغّل Vexnar على هاتفك».
 */

export interface PhoneInfo {
  url: string
  port: number
  protocol: 'https' | 'http'
  setupUrl: string
  httpPort: number
  ips: string[]
  hasCert: boolean
}

export interface PhoneStatus {
  enabled: boolean
  info: PhoneInfo | null
  firewall: boolean
  hasCert: boolean
  ips: Array<{ name: string; address: string; preferred: boolean }>
  link: string
  appUrl: string
  qr: string | null
  certReady: boolean
}

/** رسالة خطأ نظيفة من IPC (يزيل بادئة Electron التقنية). */
export const phoneErrorText = (err: unknown): string =>
  err instanceof Error
    ? err.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    : String(err)
