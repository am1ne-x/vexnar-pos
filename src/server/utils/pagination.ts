/**
 * أدوات Pagination موحدة
 */

export interface PaginationParams {
  page: number
  limit: number
  offset: number
}

export interface PaginationResult<T> {
  data: T[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
    hasNext: boolean
    hasPrev: boolean
  }
}

export function parsePagination(query: Record<string, unknown>): PaginationParams {
  let page = Number(query.page ?? 1)
  let limit = Number(query.limit ?? 20)
  if (!Number.isFinite(page) || page < 1) page = 1
  if (!Number.isFinite(limit) || limit < 1) limit = 20
  if (limit > 100) limit = 100
  const offset = (page - 1) * limit
  return { page, limit, offset }
}

export function buildPaginationResult<T>(
  data: T[],
  total: number,
  params: PaginationParams
): PaginationResult<T> {
  const totalPages = Math.ceil(total / params.limit) || 1
  return {
    data,
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages,
      hasNext: params.page < totalPages,
      hasPrev: params.page > 1,
    },
  }
}
