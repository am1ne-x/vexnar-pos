import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import type { CreateCategoryDTO, UpdateCategoryDTO } from './categories.validation'

/**
 * Categories service - CRUD بسيط
 * @see docs/database-design.md:2.1
 */

export async function listCategories() {
  const db = getDb()
  const rows = await db('categories').select('*').orderBy('name', 'asc')
  return rows
}

export async function getCategoryById(id: number) {
  const db = getDb()
  const row = await db('categories').where({ id }).first()
  if (!row) throw new AppError('القسم غير موجود', 404, { code: 'CATEGORY_NOT_FOUND' })
  return row
}

export async function createCategory(data: CreateCategoryDTO) {
  const db = getDb()
  // تحقق تكرار الاسم
  const exists = await db('categories').where({ name: data.name }).first()
  if (exists) throw new AppError('اسم القسم موجود مسبقاً', 409, { code: 'DUPLICATE_CATEGORY' })

  const [id] = await db('categories').insert({
    name: data.name,
    description: data.description || null,
  })
  return getCategoryById(id)
}

export async function updateCategory(id: number, data: UpdateCategoryDTO) {
  const db = getDb()
  await getCategoryById(id)

  if (data.name) {
    const dup = await db('categories').where({ name: data.name }).whereNot({ id }).first()
    if (dup) throw new AppError('اسم القسم مكرر', 409)
  }

  const payload: Record<string, unknown> = {}
  if (data.name !== undefined) payload.name = data.name
  if (data.description !== undefined) payload.description = data.description || null

  if (Object.keys(payload).length === 0) return getCategoryById(id)

  await db('categories').where({ id }).update(payload)
  return getCategoryById(id)
}

export async function deleteCategory(id: number) {
  const db = getDb()
  await getCategoryById(id)
  // منع حذف قسم مرتبط بمنتجات
  const count = await db('products').where({ category_id: id }).whereNull('deleted_at').count('* as cnt').first() as { cnt: number } | undefined
  if (Number(count?.cnt || 0) > 0) {
    throw new AppError('لا يمكن حذف القسم - يوجد منتجات مرتبطة به', 400, { code: 'CATEGORY_IN_USE' })
  }
  await db('categories').where({ id }).delete()
}
