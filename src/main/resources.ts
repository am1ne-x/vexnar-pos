import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'

/**
 * مسار أول ملف موجود من قائمة مرشّحات الموارد (وضع التطوير ثم الحزمة).
 * مشترك بين النافذة الرئيسية ونوافذ الأقسام المستقلة حتى تتطابق الأيقونات.
 */
export function findResource(...parts: string[]): string | undefined {
  const candidates = [
    join(app.getAppPath(), 'resources', ...parts),
    join(process.resourcesPath || '', 'resources', ...parts),
  ]
  return candidates.find((p) => p && existsSync(p))
}
