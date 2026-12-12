/**
 * Global test setup
 * Mock كائن Knex لعدم وجود MySQL في بيئة الاختبار
 */
import { vi } from 'vitest'

// Mock the database connection module to prevent actual MySQL connections
vi.mock('../../src/server/db/connection', () => {
  return {
    getDb: vi.fn(),
    db: {},
    checkConnection: vi.fn().mockResolvedValue({ isConnected: true, latencyMs: 5 }),
    getConnectionStatus: vi.fn().mockReturnValue({
      isConnected: true,
      lastError: null,
      attempts: 0,
      info: { host: '127.0.0.1', port: 3306, database: 'cosmetic_store_test', user: 'root' },
    }),
    recreatePool: vi.fn().mockResolvedValue(undefined),
    destroyPool: vi.fn().mockResolvedValue(undefined),
    withTransaction: vi.fn().mockImplementation(async (fn) => {
      const mockTrx = createMockQueryBuilder()
      return fn(mockTrx)
    }),
  }
})

// Mock the knexfile to prevent reading settings.json
vi.mock('../../src/server/db/knexfile', () => ({
  default: {
    client: 'mysql2',
    connection: {
      host: '127.0.0.1',
      port: 3306,
      user: 'root',
      password: '',
      database: 'cosmetic_store_test',
    },
  },
  getConnectionInfo: vi.fn().mockReturnValue({
    host: '127.0.0.1',
    port: 3306,
    database: 'cosmetic_store_test',
    user: 'root',
  }),
  getDbEnvManaged: vi.fn().mockReturnValue({
    host: false,
    port: false,
    name: false,
    user: false,
    password: false,
  }),
  getEffectiveDbConfig: vi.fn().mockReturnValue({
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: '',
    database: 'cosmetic_store_test',
  }),
}))

/**
 * Helper to create a mock Knex query builder that supports chaining
 */
export function createMockQueryBuilder() {
  /** builder مستقل لكل جدول — حتى لا يتشارك insert/update بين الجداول */
  function makeBuilder() {
    const mockBuilder: Record<string, unknown> = {}

    // Chain methods return the builder itself
    const chainMethods = [
      'where', 'whereNull', 'whereNotNull', 'whereRaw', 'whereNot', 'whereIn',
      'orWhere', 'orWhereNull', 'orderBy', 'limit', 'offset', 'select',
      'leftJoin', 'join', 'modify', 'groupBy', 'groupByRaw', 'forUpdate',
      'clone', 'increment', 'decrement', 'delete',
    ]

    for (const method of chainMethods) {
      mockBuilder[method] = vi.fn().mockReturnValue(mockBuilder)
    }

    // Terminal methods
    mockBuilder.first = vi.fn().mockResolvedValue(null)
    mockBuilder.then = vi.fn().mockResolvedValue([])
    mockBuilder.count = vi.fn().mockReturnValue(mockBuilder)
    mockBuilder.sum = vi.fn().mockReturnValue(mockBuilder)
    mockBuilder.max = vi.fn().mockReturnValue(mockBuilder)
    mockBuilder.min = vi.fn().mockReturnValue(mockBuilder)
    mockBuilder.raw = vi.fn().mockResolvedValue([])
    mockBuilder.insert = vi.fn().mockResolvedValue([1])
    mockBuilder.update = vi.fn().mockResolvedValue(1)
    mockBuilder.transacting = vi.fn().mockReturnValue(mockBuilder)

    return mockBuilder
  }

  const builders = new Map<string, Record<string, unknown>>()
  const tableBuilder = (table: string): Record<string, unknown> => {
    let builder = builders.get(table)
    if (!builder) {
      builder = makeBuilder()
      builders.set(table, builder)
    }
    return builder
  }

  // Transaction mock
  const mockTrx = vi.fn(tableBuilder) as unknown as Record<string, unknown>
  // دعم الاستدعاء المباشر لطرق builder على trx نفسه (بدون تحديد جدول)
  Object.assign(mockTrx, makeBuilder())
  mockTrx.transaction = vi.fn().mockImplementation(async (fn: (trx: Record<string, unknown>) => Promise<unknown>) => {
    return fn(mockTrx)
  })
  mockTrx.fn = {
    now: vi.fn().mockReturnValue(new Date().toISOString()),
  }

  return mockTrx as never
}

// Make helper available globally for tests
declare global {
  function createMockQueryBuilder(): ((table: string) => Record<string, unknown>) & Record<string, unknown>
}

globalThis.createMockQueryBuilder = createMockQueryBuilder
