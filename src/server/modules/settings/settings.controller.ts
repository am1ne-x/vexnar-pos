import type { Request, Response } from 'express'
import * as service from './settings.service'
import { verifySettingsPassword } from './settings.lock'

/** فتح قسم الإعدادات — يتحقق من كلمة المرور الخاصة أو كلمة مرور المدير */
export async function unlock(req: Request, res: Response) {
  const password = String((req.body as { password?: unknown })?.password ?? '')
  await verifySettingsPassword(password, req.ip || 'http')
  res.json({ success: true, data: { unlocked: true } })
}

export async function getSettings(req: Request, res: Response) {
  const data = await service.getSettings()
  res.json({ success: true, data })
}
export async function getPublicSettings(_req: Request, res: Response) {
  const data = await service.getPublicSettings()
  res.json({ success: true, data })
}
export async function updateSettings(req: Request, res: Response) {
  const data = await service.updateSettings(req.body)
  res.json({ success: true, data, messageAr: 'تم حفظ الإعدادات' })
}
export async function testConnection(req: Request, res: Response) {
  const data = await service.testConnection(req.body)
  res.json({ success: true, data })
}
export async function health(req: Request, res: Response) {
  const data = await service.getHealth()
  res.json({ success: true, data })
}
export async function exportSettings(_req: Request, res: Response) {
  const data = await service.exportSettings()
  res.json({ success: true, data })
}

export async function importSettings(req: Request, res: Response) {
  const data = await service.importSettings(req.body?.settings ?? req.body)
  res.json({ success: true, data, messageAr: 'تم استيراد الإعدادات' })
}

export async function resetSettings(_req: Request, res: Response) {
  const data = await service.resetSettingsToDefaults()
  res.json({ success: true, data, messageAr: 'تمت إعادة ضبط الإعدادات' })
}

export async function cleanupLogs(_req: Request, res: Response) {
  const data = await service.cleanupOldLogs()
  res.json({ success: true, data, messageAr: 'تم حذف السجلات القديمة' })
}
