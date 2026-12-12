/**
 * DB Mock Helpers for Integration Tests
 * أدوات المحاكاة لقاعدة البيانات في اختبارات التكامل
 */
import { vi } from 'vitest'

export interface MockRow {
  [key: string]: unknown
}

/**
 * تحويل قيمة إلى شكل قابل للمقارنة:
 * - Date → ميلي ثانية
 * - نص تاريخي (ISO / YYYY-MM-DD) → ميلي ثانية
 * - رقم أو نص رقمي → رقم
 * - غير ذلك → نص
 * كان التحويل الرقمي المباشر `Number(dateString)` يُنتج NaN فتسقط كل الصفوف
 * عند الترشيح بنطاق زمني (مثل تقارير المبيعات).
 */
function toComparable(value: unknown): number | string {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const text = value.trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
      const ms = Date.parse(text)
      if (!Number.isNaN(ms)) return ms
    }
    if (text !== '' && Number.isFinite(Number(text))) return Number(text)
    return text
  }
  return String(value ?? '')
}

/** مقارنة واعية للنوع — تُرجع سالباً/صفراً/موجباً مثل مقارنات SQL. */
function cmpValues(a: unknown, b: unknown): number {
  const x = toComparable(a)
  const y = toComparable(b)
  return typeof x === 'number' && typeof y === 'number'
    ? x - y
    : String(x).localeCompare(String(y), undefined, { numeric: true })
}

/**
 * Create a mock Knex-like database that supports chaining
 *.Mock DB that simulates MySQL behavior with in-memory data
 */
export function createMockDb(tables: Record<string, MockRow[]> = {}) {
  const data = { ...tables }
  let autoIncrement: Record<string, number> = {}

  function parseRawSelect(sql: string): { alias: string; agg: string | null; col: string | null } {
    const asMatch = sql.match(/\s+as\s+(\w+)/i)
    const alias = asMatch ? asMatch[1] : sql.trim()
    const aggMatch = sql.match(/(COUNT|SUM|MIN|MAX|AVG)\s*\(([^)]*)\)/i)
    const agg = aggMatch ? aggMatch[1].toUpperCase() : null
    const col = aggMatch ? aggMatch[2].trim() : null
    return { alias, agg, col }
  }

  function computeRawSelect(sql: string, rows: MockRow[]): unknown {
    const { agg, col } = parseRawSelect(sql)
    if (!agg) {
      // e.g. DATE(created_at) as date - take first row's value
      const dateMatch = sql.match(/DATE\((\w+)\)/i)
      const key = dateMatch ? dateMatch[1] : col || ''
      return rows[0] ? rows[0][key] : null
    }
    if (agg === 'COUNT') return rows.length
    if (agg === 'SUM') {
      if (col && col.includes('*')) {
        const [a, b] = col.split('*').map((s) => s.trim())
        return rows.reduce((sum, row) => sum + Number(row[a] || 0) * Number(row[b] || 0), 0)
      }
      return rows.reduce((sum, row) => sum + Number(row[col || ''] || 0), 0)
    }
    if (agg === 'MIN') {
      const vals = rows.map((r) => r[col || '']).filter((v) => v !== null && v !== undefined)
      return vals.length ? vals.reduce((a, b) => (String(a) < String(b) ? a : b)) : null
    }
    if (agg === 'MAX') {
      const vals = rows.map((r) => r[col || '']).filter((v) => v !== null && v !== undefined)
      return vals.length ? vals.reduce((a, b) => (String(a) > String(b) ? a : b)) : null
    }
    return null
  }

  function getAutoIncrement(table: string): number {
    if (!autoIncrement[table]) autoIncrement[table] = (data[table]?.length || 0) + 1
    return autoIncrement[table]++
  }

  function createQueryBuilder(tableName: string | null = null) {
    let currentTable = tableName
    let filters: Array<{ type: string; key: string; value?: unknown; op?: string }> = []
    let orderByList: Array<{ col: string; dir: 'asc' | 'desc' }> = []
    let limitVal: number | null = null
    let offsetVal: number | null = null
    let selectCols: Array<string | { __raw: string }> | null = null
    let joins: Array<{ table: string; on: [string, string] }> = []
    let rawFn: ((...args: unknown[]) => unknown) | null = null

    function applyFilters(rows: MockRow[]): MockRow[] {
      return rows.filter((row) => {
        for (const f of filters) {
          // Strip table prefix from column name (e.g., 'products.id' -> 'id')
          const key = String(f.key).includes('.') ? String(f.key).split('.').pop()! : String(f.key)
          if (f.type === 'where' && f.op === 'eq' && row[key] !== f.value) return false
          if (f.type === 'where' && f.op === 'ne' && row[key] === f.value) return false
          if (f.type === 'where' && f.op === 'gt' && !(cmpValues(row[key], f.value) > 0)) return false
          if (f.type === 'where' && f.op === 'lt' && !(cmpValues(row[key], f.value) < 0)) return false
          // عوامل المقارنة الخام من حيث(col, '>', value) — مقارنة واعية للنوع
          if (f.type === 'where' && f.op === '>' && !(cmpValues(row[key], f.value) > 0)) return false
          if (f.type === 'where' && f.op === '>=' && !(cmpValues(row[key], f.value) >= 0)) return false
          if (f.type === 'where' && f.op === '<' && !(cmpValues(row[key], f.value) < 0)) return false
          if (f.type === 'where' && f.op === '<=' && !(cmpValues(row[key], f.value) <= 0)) return false
          if (f.type === 'where' && f.op === 'like') {
            const pattern = String(f.value).replace(/%/g, '')
            if (!String(row[key] || '').includes(pattern)) return false
          }
          if (f.type === 'whereNull' && row[key] !== null && row[key] !== undefined) return false
          if (f.type === 'whereNotNull' && (row[key] === null || row[key] === undefined)) return false
          if (f.type === 'whereIn' && !((f.value as unknown[]) || []).includes(row[key])) return false
          if (f.type === 'whereLike') {
            const pattern = String(f.value).replace(/%/g, '')
            if (!String(row[key] || '').includes(pattern)) return false
          }
          if (f.type === 'whereRaw') {
            // Simple implementation for common patterns
            const sql = String(f.value || f.key)
            if (sql.includes('IS NULL') && row[key] !== null) return false
            if (sql.includes('IS NOT NULL') && row[key] === null) return false
          }
          if (f.type === 'whereRawExpiry') {
            // (expiry_date IS NULL OR expiry_date > CURDATE())
            // Filter out rows whose expiry_date is in the past
            const expiry = row['expiry_date']
            if (expiry !== null && expiry !== undefined) {
              const today = new Date()
              today.setHours(0, 0, 0, 0)
              const expiryDate = new Date(String(expiry))
              if (expiryDate < today) return false
            }
          }
        }
        return true
      })
    }

    // Pick selected columns from a row, handling raw expressions
    function pickColumns(row: MockRow): MockRow {
      const picked: MockRow = {}
      for (const c of selectCols || []) {
        if (c && typeof c === 'object' && (c as { __raw?: string }).__raw) {
          const sql = (c as { __raw: string }).__raw
          const { alias } = parseRawSelect(sql)
          picked[alias] = computeRawSelect(sql, [row])
        } else if (typeof c === 'string') {
          if (c.includes(' as ')) {
            const [expr, alias] = c.split(' as ')
            const exprKey = expr.trim().includes('.') ? expr.trim().split('.').pop()! : expr.trim()
            picked[alias.trim()] = row[exprKey]
          } else if (c === '*' || c === `${currentTable}.*`) {
            Object.assign(picked, row)
          } else {
            const key = c.includes('.') ? c.split('.').pop()! : c
            picked[key] = row[key]
          }
        }
      }
      return picked
    }

    // Compute aggregates for raw select columns over a set of rows
    function computeAggregates(rows: MockRow[]): MockRow {
      const result: MockRow = {}
      for (const c of selectCols || []) {
        if (c && typeof c === 'object' && (c as { __raw?: string }).__raw) {
          const sql = (c as { __raw: string }).__raw
          const { alias } = parseRawSelect(sql)
          result[alias] = computeRawSelect(sql, rows)
        }
      }
      return result
    }

    const builder: Record<string, unknown> = {}

    builder.where = vi.fn().mockImplementation((colOrObj: string | MockRow | ((qb: unknown) => void), val?: unknown, op?: string) => {
      if (typeof colOrObj === 'function') {
        // Grouped where: execute with a sub-builder and merge its filters
        const subBuilder = createQueryBuilder(currentTable)
        colOrObj.call(subBuilder, subBuilder)
        const subFilters = (subBuilder as unknown as { _getFilters: () => Array<{ type: string; key: string; value: unknown; op?: string }> })._getFilters()
        filters.push(...subFilters)
        return builder
      }
      if (typeof colOrObj === 'object') {
        for (const [k, v] of Object.entries(colOrObj)) {
          filters.push({ type: 'where', key: k, value: v, op: op || 'eq' })
        }
      } else if (typeof val === 'string' && ['=', '>', '<', '>=', '<=', '!=', '<>', 'like'].includes(val.toLowerCase())) {
        // Knex signature: where(col, operator, value)
        // Here val is the operator and op is the value
        filters.push({ type: 'where', key: colOrObj, value: op, op: val.toLowerCase() })
      } else {
        filters.push({ type: 'where', key: colOrObj, value: val, op: 'eq' })
      }
      return builder
    })

    builder.whereNull = vi.fn().mockImplementation((col: string) => {
      filters.push({ type: 'whereNull', key: col })
      return builder
    })

    builder.whereNotNull = vi.fn().mockImplementation((col: string) => {
      filters.push({ type: 'whereNotNull', key: col })
      return builder
    })

    builder.whereNot = vi.fn().mockImplementation((colOrObj: string | MockRow, val?: unknown) => {
      if (typeof colOrObj === 'object') {
        for (const [k, v] of Object.entries(colOrObj)) {
          filters.push({ type: 'where', key: k, value: v, op: 'ne' })
        }
      } else {
        filters.push({ type: 'where', key: colOrObj, value: val, op: 'ne' })
      }
      return builder
    })

    builder.whereIn = vi.fn().mockImplementation((col: string, values: unknown[]) => {
      filters.push({ type: 'whereIn', key: col, value: values })
      return builder
    })

    builder.whereRaw = vi.fn().mockImplementation((sql: string, _params?: unknown[]) => {
      // Handle common patterns
      if (sql.includes('CURDATE()')) {
        // For expiry checks: (expiry_date IS NULL OR expiry_date > CURDATE())
        // Filter out rows whose expiry_date is in the past
        filters.push({ type: 'whereRawExpiry', key: 'expiry_date', value: sql })
        return builder
      }
      if (sql.includes('IS NULL')) {
        const match = sql.match(/(\w+)\s+IS\s+NULL/)
        if (match) filters.push({ type: 'whereNull', key: match[1] })
      }
      return builder
    })

    builder.orWhere = vi.fn().mockImplementation(() => builder)
    builder.orWhereNull = vi.fn().mockImplementation(() => builder)
    builder.orWhereIn = vi.fn().mockImplementation((col: string, values: unknown[]) => {
      filters.push({ type: 'whereIn', key: col, value: values })
      return builder
    })

    builder.leftJoin = vi.fn().mockImplementation((table: string, col1: string, col2: string) => {
      joins.push({ table, on: [col1, col2] })
      return builder
    })

    builder.join = vi.fn().mockImplementation((table: string, col1: string, col2: string) => {
      joins.push({ table, on: [col1, col2] })
      return builder
    })

    builder.orderBy = vi.fn().mockImplementation((col: string, dir: string) => {
      // نُبقي كل الأعمدة: FIFO يرتّب بـ created_at ثم id
      orderByList.push({ col, dir: (dir || 'asc') as 'asc' | 'desc' })
      return builder
    })

    builder.groupBy = vi.fn().mockReturnValue(builder)
    builder.groupByRaw = vi.fn().mockReturnValue(builder)

    builder.limit = vi.fn().mockImplementation((n: number) => {
      limitVal = n
      return builder
    })

    builder.offset = vi.fn().mockImplementation((n: number) => {
      offsetVal = n
      return builder
    })

    builder.select = vi.fn().mockImplementation((...cols: unknown[]) => {
      selectCols = cols.length ? (cols as Array<string | { __raw: string }>) : null
      return builder
    })

    builder.clone = vi.fn().mockImplementation(() => {
      const cloned = createQueryBuilder(currentTable)
      return cloned
    })

    builder.modify = vi.fn().mockImplementation((fn: (qb: unknown) => void) => {
      fn(builder)
      return builder
    })

    builder.forUpdate = vi.fn().mockReturnValue(builder)

    // Terminal methods
    builder.first = vi.fn().mockImplementation(async () => {
      if (!currentTable) return null
      const tableData = data[currentTable] || []
      const filtered = applyFilters(tableData)
      // If there are raw aggregate selects, compute them over all filtered rows
      if (selectCols && selectCols.some((c) => c && typeof c === 'object' && (c as { __raw?: string }).__raw)) {
        return computeAggregates(filtered)
      }
      const row = filtered[0] || null
      if (row && selectCols) {
        return pickColumns(row)
      }
      return row
    })

    builder.then = function (resolve: (value: unknown) => void, reject: (reason?: unknown) => void) {
      try {
        if (!currentTable) {
          resolve([])
          return
        }
        let tableData = [...(data[currentTable] || [])]
        let filtered = applyFilters(tableData)
        if (orderByList.length) {
          filtered.sort((a, b) => {
            for (const { col, dir } of orderByList) {
              const cmp = cmpValues(a[col], b[col])
              if (cmp !== 0) return dir === 'asc' ? cmp : -cmp
            }
            return 0
          })
        }
        if (offsetVal) filtered = filtered.slice(offsetVal)
        if (limitVal) filtered = filtered.slice(0, limitVal)
        if (selectCols) {
          const picked = filtered.map((row) => pickColumns(row))
          resolve(picked)
        } else {
          resolve(filtered)
        }
      } catch (err) {
        reject(err)
      }
    }

    builder.count = vi.fn().mockImplementation((col?: string) => {
      // Return a builder that will resolve to count
      builder._isCount = true
      builder._countCol = col || '*'
      return builder
    })

    builder.sum = vi.fn().mockImplementation((colObj: Record<string, string>) => {
      builder._isSum = true
      builder._sumCol = colObj
      return builder
    })

    builder.min = vi.fn().mockImplementation((colObj: Record<string, string>) => {
      builder._isMin = true
      builder._minCol = colObj
      return builder
    })

    builder.max = vi.fn().mockImplementation((colObj: Record<string, string>) => {
      builder._isMax = true
      builder._maxCol = colObj
      return builder
    })

    // Override first to handle count/sum/min/max
    const originalFirst = builder.first as () => Promise<unknown>
    builder.first = vi.fn().mockImplementation(async () => {
      if (!currentTable) return null
      const tableData = data[currentTable] || []
      const filtered = applyFilters(tableData)
      const result: MockRow = {}
      if (builder._isCount) {
        const col = builder._countCol
        const count = filtered.length
        result.cnt = count
        result.c = count
        result.count = count
      }
      if (builder._isSum) {
        for (const [alias, col] of Object.entries(builder._sumCol || {})) {
          result[alias] = filtered.reduce((sum, row) => sum + Number(row[col] || 0), 0)
        }
      }
      if (builder._isMin) {
        for (const [alias, col] of Object.entries(builder._minCol || {})) {
          const vals = filtered.map((row) => row[col]).filter((v) => v !== null && v !== undefined)
          result[alias] = vals.length ? vals.reduce((a, b) => (String(a) < String(b) ? a : b)) : null
        }
      }
      if (builder._isMax) {
        for (const [alias, col] of Object.entries(builder._maxCol || {})) {
          const vals = filtered.map((row) => row[col]).filter((v) => v !== null && v !== undefined)
          result[alias] = vals.length ? vals.reduce((a, b) => (String(a) > String(b) ? a : b)) : null
        }
      }
      if (builder._isCount || builder._isSum || builder._isMin || builder._isMax) {
        return result
      }
      return originalFirst()
    })

    // Insert
    builder.insert = vi.fn().mockImplementation(async (rowData: MockRow | MockRow[]) => {
      if (!currentTable) return [1]
      if (!data[currentTable]) data[currentTable] = []
      const rows = Array.isArray(rowData) ? rowData : [rowData]
      const ids: number[] = []
      for (const row of rows) {
        const id = Number(row.id) || getAutoIncrement(currentTable)
        data[currentTable].push({ ...row, id })
        ids.push(id)
      }
      return ids
    })

    // Update
    builder.update = vi.fn().mockImplementation(async (updateData: MockRow) => {
      if (!currentTable) return 0
      if (!data[currentTable]) return 0
      const tableData = data[currentTable]
      let count = 0
      for (let i = 0; i < tableData.length; i++) {
        let match = true
        for (const f of filters) {
          const key = String(f.key).includes('.') ? String(f.key).split('.').pop()! : String(f.key)
          if (f.type === 'where' && f.op === 'eq' && tableData[i][key] !== f.value) { match = false; break }
          if (f.type === 'whereNull' && tableData[i][key] !== null) { match = false; break }
          if (f.type === 'whereNotNull' && tableData[i][key] === null) { match = false; break }
          if (f.type === 'where' && f.op === 'ne' && tableData[i][key] === f.value) { match = false; break }
        }
        if (match) {
          tableData[i] = { ...tableData[i], ...updateData }
          count++
        }
      }
      return count
    })

    // Delete
    builder.delete = vi.fn().mockImplementation(async () => {
      if (!currentTable) return 0
      if (!data[currentTable]) return 0
      const before = data[currentTable].length
      data[currentTable] = data[currentTable].filter((row) => {
        for (const f of filters) {
          const key = String(f.key).includes('.') ? String(f.key).split('.').pop()! : String(f.key)
          if (f.type === 'where' && f.op === 'eq' && row[key] === f.value) return false
          if (f.type === 'whereNull' && row[key] === null) return false
          if (f.type === 'whereIn' && (f.value as unknown[]).includes(row[key])) return false
        }
        return true
      })
      return before - data[currentTable].length
    })

    // Increment / Decrement
    builder.increment = vi.fn().mockImplementation(async (col: string, amount: number) => {
      if (!currentTable || !data[currentTable]) return 0
      let count = 0
      for (const row of data[currentTable]) {
        let match = true
        for (const f of filters) {
          const key = String(f.key).includes('.') ? String(f.key).split('.').pop()! : String(f.key)
          if (f.type === 'where' && f.op === 'eq' && row[key] !== f.value) { match = false; break }
        }
        if (match) {
          row[col] = Number(row[col] || 0) + amount
          count++
        }
      }
      return count
    })

    builder.decrement = vi.fn().mockImplementation(async (col: string, amount: number) => {
      if (!currentTable || !data[currentTable]) return 0
      let count = 0
      for (const row of data[currentTable]) {
        let match = true
        for (const f of filters) {
          const key = String(f.key).includes('.') ? String(f.key).split('.').pop()! : String(f.key)
          if (f.type === 'where' && f.op === 'eq' && row[key] !== f.value) { match = false; break }
        }
        if (match) {
          row[col] = Number(row[col] || 0) - amount
          count++
        }
      }
      return count
    })

    // Raw query
    builder.raw = vi.fn().mockImplementation(async (..._args: unknown[]) => {
      return []
    })

    // Transaction support
    builder.transaction = vi.fn().mockImplementation(async (fn: (trx: unknown) => Promise<unknown>) => {
      return fn(builder)
    })

    // fn.now()
    builder.fn = { now: vi.fn().mockReturnValue(new Date().toISOString()) }

    // Expose filters for grouped where support
    builder._getFilters = () => filters

    return builder
  }

  // Main db object - table selector
  const db = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === 'transaction') {
        return async (fn: (trx: unknown) => Promise<unknown>) => {
          const trx = createTransaction()
          return fn(trx)
        }
      }
      if (prop === 'fn') {
        return { now: vi.fn().mockReturnValue(new Date().toISOString()) }
      }
      if (prop === 'raw') {
        return vi.fn().mockImplementation((sql: string) => ({ __raw: sql }))
      }
      return createQueryBuilder(String(prop))
    },
    apply(_target, thisArg, args) {
      return createQueryBuilder(args[0] as string)
    },
  }) as unknown as Record<string, unknown>

  // Create a transaction object that is callable (trx('table')) and has fn/raw
  function createTransaction() {
    const trxFn = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === 'fn') {
          return { now: vi.fn().mockReturnValue(new Date().toISOString()) }
        }
        if (prop === 'raw') {
          return vi.fn().mockResolvedValue([])
        }
        if (prop === 'transaction') {
          return async (fn: (trx: unknown) => Promise<unknown>) => fn(trxFn)
        }
        return createQueryBuilder(String(prop))
      },
      apply(_t, _thisArg, args) {
        return createQueryBuilder(args[0] as string)
      },
    })
    return trxFn
  }

  return {
    db,
    data,
    // Helper to get table data
    getTable: (table: string) => data[table] || [],
    // Helper to add rows directly
    seedTable: (table: string, rows: MockRow[]) => {
      data[table] = rows
    },
    // Helper to clear table
    clearTable: (table: string) => {
      data[table] = []
    },
    // Reset auto-increment
    resetAutoIncrement: () => {
      autoIncrement = {}
    },
  }
}
