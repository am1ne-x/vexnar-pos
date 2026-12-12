/**
 * دور نسخة Vexnar على هذا الجهاز.
 *
 *  - server: قاعدة البيانات المحلية (النسخة التقليدية).
 *  - client: برنامج سطح مكتب كامل يتصل بقاعدة الجهاز الرئيسي في المحل.
 *
 * المصدر الأول متغيّر البيئة الذي يضبطه المشغّل (`VEXNAR_ROLE`)، ثم
 * `deviceRole` في `%APPDATA%\Vexnar\settings.json` (يكتبه المشغّل أيضًا)
 * حتى يعمل الدور عند تشغيل التطبيق مباشرة بلا مشغّل.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

export type DeviceRole = 'server' | 'client'

function readSettingsRole(): DeviceRole {
  try {
    const file = join(process.env.APPDATA || '', 'Vexnar', 'settings.json')
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { deviceRole?: unknown }
    return raw.deviceRole === 'client' ? 'client' : 'server'
  } catch {
    return 'server'
  }
}

export function getDeviceRole(): DeviceRole {
  if (process.env.VEXNAR_ROLE === 'client') return 'client'
  if (process.env.VEXNAR_ROLE === 'server') return 'server'
  return readSettingsRole()
}

export function isClient(): boolean {
  return getDeviceRole() === 'client'
}
