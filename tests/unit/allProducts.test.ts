import { describe, it, expect, vi, beforeEach } from 'vitest'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('../../src/renderer/api/client', () => ({
  api: { products: { list } },
}))

vi.mock('antd', () => ({
  message: { success: vi.fn(), error: vi.fn() },
}))

import { fetchAllProductRows } from '../../src/renderer/hooks/useProducts'

const makeRows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: from + i, name: `منتج ${from + i}` }))

describe('fetchAllProductRows', () => {
  beforeEach(() => list.mockReset())

  it('يجلب كل الصفحات حتى النهاية بلا سقف', async () => {
    list
      .mockResolvedValueOnce({ data: makeRows(1, 100), pagination: { total: 150 } })
      .mockResolvedValueOnce({ data: makeRows(101, 50), pagination: { total: 150 } })

    const result = await fetchAllProductRows()

    expect(result.rows).toHaveLength(150)
    expect(result.total).toBe(150)
    expect(list).toHaveBeenNthCalledWith(1, { page: 1, limit: 100 })
    expect(list).toHaveBeenNthCalledWith(2, { page: 2, limit: 100 })
  })

  it('يتوقف عند صفحة أقل من الحد ولا يكرر الصفوف', async () => {
    list.mockResolvedValueOnce({
      data: [{ id: 1, name: 'أ' }, { id: 1, name: 'أ مكرر' }, { id: 2, name: 'ب' }],
      pagination: { total: 3 },
    })

    const result = await fetchAllProductRows()

    expect(result.rows.map((r) => Number(r.id))).toEqual([1, 2])
    expect(result.total).toBe(3)
    expect(list).toHaveBeenCalledTimes(1)
  })
})
