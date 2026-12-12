import type { Request, Response } from 'express'
import * as service from './auth.service'
import { AppError } from '../../middleware/errorHandler'

export async function login(req: Request, res: Response) {
  const data = await service.login(req.body)
  res.json({ success: true, data })
}
export async function me(req: Request, res: Response) {
  // إصلاح CWE-287: لا نقبل username من headers/query/body - فقط من req.user الموثق عبر JWT
  if (!req.user) {
    throw new AppError('غير مصرح - يجب تسجيل الدخول', 401, { code: 'UNAUTHORIZED' })
  }
  const data = await service.me(req.user.username)
  res.json({ success: true, data })
}
export async function changePassword(req: Request, res: Response) {
  // يجب أن يكون المستخدم مسجلاً؛ لا نسمح بتغيير كلمة مرور مستخدم آخر إلا admin
  if (!req.user) throw new AppError('غير مصرح', 401)
  const targetUsername = (req.body.username as string) || req.user.username
  // غير admin لا يمكنه تغيير كلمة مرور مستخدم آخر
  if (targetUsername !== req.user.username && req.user.role !== 'admin') {
    throw new AppError('لا يمكنك تغيير كلمة مرور مستخدم آخر', 403)
  }
  const data = await service.changePassword(targetUsername, req.body.oldPassword, req.body.newPassword)
  res.json({ success: true, data })
}
export async function listUsers(req: Request, res: Response) {
  const data = await service.listUsers()
  res.json({ success: true, data })
}
export async function createUser(req: Request, res: Response) {
  const data = await service.createUser(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء المستخدم' })
}
/** تحديث بيانات دخول الحساب الحالي (اسم المستخدم وكلمة المرور). */
export async function updateAccount(req: Request, res: Response) {
  if (!req.user) throw new AppError('غير مصرح', 401)
  const data = await service.updateAccount(req.user.username, req.body)
  res.json({ success: true, data, messageAr: 'تم تحديث بيانات الدخول' })
}
