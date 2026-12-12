import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { parseEndOfDay, parseStartOfDay } from '../../utils/dateRange'
import type { CreateExpenseDTO, UpdateExpenseDTO } from './expenses.validation'
import { clearReportsCache } from '../reports/reports.cache'

export async function listExpenses(query: Record<string, unknown>) {
  const db = getDb()
  const pagination = parsePagination(query)
  let base = db('expenses').leftJoin('expense_categories', 'expenses.category_id', 'expense_categories.id')
  if (query.category_id) base = base.where('expenses.category_id', query.category_id)
  const from = parseStartOfDay(query.from as string)
  const to = parseEndOfDay(query.to as string)
  if (from) base = base.where('expenses.expense_date', '>=', from)
  if (to) base = base.where('expenses.expense_date', '<=', to)

  const countRow = await base.clone().count('expenses.id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)
  const rows = await base
    .clone()
    .select('expenses.*', 'expense_categories.name as category_name')
    .orderBy('expenses.expense_date', 'desc')
    .limit(pagination.limit)
    .offset(pagination.offset)
  return buildPaginationResult(rows, total, pagination)
}

export async function getExpenseById(id: number) {
  const db = getDb()
  const row = await db('expenses').where({ id }).first()
  if (!row) throw new AppError('المصروف غير موجود', 404)
  return row
}

export async function createExpense(data: CreateExpenseDTO) {
  const db = getDb()
  if (data.category_id) {
    const cat = await db('expense_categories').where({ id: data.category_id }).first()
    if (!cat) throw new AppError('فئة المصروف غير موجودة', 400)
  }
  const [id] = await db('expenses').insert({
    category_id: data.category_id || null,
    amount: data.amount,
    description: data.description,
    expense_date: parseStartOfDay(data.expense_date) ?? new Date(),
    notes: data.notes || null,
  })
  clearReportsCache()
  return getExpenseById(id)
}

export async function updateExpense(id: number, data: UpdateExpenseDTO) {
  const db = getDb()
  await getExpenseById(id)
  const payload: Record<string, unknown> = {}
  if (data.category_id !== undefined) payload.category_id = data.category_id || null
  if (data.amount !== undefined) payload.amount = data.amount
  if (data.description !== undefined) payload.description = data.description
  if (data.expense_date !== undefined) payload.expense_date = parseStartOfDay(data.expense_date) ?? new Date()
  if (data.notes !== undefined) payload.notes = data.notes || null
  if (Object.keys(payload).length) await db('expenses').where({ id }).update(payload)
  clearReportsCache()
  return getExpenseById(id)
}

export async function deleteExpense(id: number) {
  const db = getDb()
  await getExpenseById(id)
  await db('expenses').where({ id }).delete()
  clearReportsCache()
}

export async function getSummary(from?: string, to?: string) {
  const db = getDb()
  let q = db('expenses')
  const start = parseStartOfDay(from)
  const end = parseEndOfDay(to)
  if (start) q = q.where('expense_date', '>=', start)
  if (end) q = q.where('expense_date', '<=', end)
  const row = await q.sum({ total: 'amount' }).count('id as count').first() as { total: number | null; count: number } | undefined
  return { total: Number(row?.total || 0), count: Number(row?.count || 0) }
}

// categories
export async function listCategories() {
  const db = getDb()
  return db('expense_categories').select('*').orderBy('name', 'asc')
}
export async function createCategory(name: string, description?: string | null) {
  const db = getDb()
  const exists = await db('expense_categories').where({ name }).first()
  if (exists) throw new AppError('اسم الفئة موجود مسبقاً', 409)
  const [id] = await db('expense_categories').insert({ name, description: description || null })
  return db('expense_categories').where({ id }).first()
}
export async function deleteCategory(id: number) {
  const db = getDb()
  const cat = await db('expense_categories').where({ id }).first()
  if (!cat) throw new AppError('الفئة غير موجودة', 404)
  const cnt = await db('expenses').where({ category_id: id }).count('* as c').first() as { c: number } | undefined
  if (Number(cnt?.c || 0) > 0) throw new AppError('لا يمكن حذف الفئة - مرتبطة بمصاريف', 400)
  await db('expense_categories').where({ id }).delete()
}
