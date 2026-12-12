import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { validateIpc } from '../../src/main/ipc/validateIpc'

describe('validateIpc — رسائل التحقق', () => {
  it('تتضمن اسم الحقل بالعربية وسبب الرفض بدل رسالة عامة', () => {
    const schema = z.object({ sale_price: z.number().positive() })
    try {
      validateIpc(schema, { sale_price: -1 })
      expect.unreachable('كان يجب أن يرفض القيمة السالبة')
    } catch (e) {
      const msg = (e as Error).message
      expect(msg).toContain('سعر البيع')
      expect(msg).toContain('greater than 0')
      expect(msg).not.toBe('بيانات غير صحيحة')
    }
  })

  it('تسمّي حقل الصورة عند تجاوز الحد', () => {
    const schema = z.object({ image_path: z.string().max(10) })
    try {
      validateIpc(schema, { image_path: 'x'.repeat(11) })
      expect.unreachable('كان يجب أن يرفض الصورة الطويلة')
    } catch (e) {
      expect((e as Error).message).toContain('الصورة')
    }
  })

  it('تمرر البيانات الصالحة كما هي', () => {
    const schema = z.object({ name: z.string().min(1) })
    expect(validateIpc(schema, { name: 'منتج' })).toEqual({ name: 'منتج' })
  })

  it('تبقي رسالة عامة مفهومة لو لم تصل تفاصيل', () => {
    const schema = z.object({}).refine(() => false)
    try {
      validateIpc(schema, {})
      expect.unreachable('كان يجب أن يرفض')
    } catch (e) {
      expect((e as Error).message.length).toBeGreaterThan(0)
    }
  })
})
