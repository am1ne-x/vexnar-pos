import { describe, it, expect, beforeAll } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  LEGACY_IMPORT_CATEGORY,
  aggregateStockIntoRows,
  buildNormalizedProducts,
  detectProductTable,
  mapHeaderRow,
  parseLegacyDate,
  parseLegacyNumber,
  planStockRefill,
  rankProductTables,
  divideLegacyPriceBy10,
  rowsFromHeaderMap,
  scaleLegacyStoredPrice,
  toLatinDigits,
  unitConversion,
  type NormalizedProduct,
  type ProductTableMapping,
  type SourceTable,
} from '../../src/common/utils/legacyProductMap'
import {
  LEGACY_RULES_SETTING_KEY,
  importProductsIntoVexnar,
  refillStockInVexnar,
  upgradeLegacyImportedProducts,
} from '../../src/main/legacyImport/dbImport'
import { selectCandidates, shopKeywordScore, type DetectionReport } from '../../src/main/legacyImport/detect'
import { parseCsvText, parseSpreadsheetFile } from '../../src/main/legacyImport/excelCsv'
import { openSqliteSource, fetchSqliteRows, closeSqliteSource } from '../../src/main/legacyImport/sqliteSource'

const tables: SourceTable[] = [
  {
    name: 'categories',
    columns: [
      { name: 'id', dataType: 'int' },
      { name: 'name', dataType: 'varchar' },
    ],
  },
  {
    name: 'stocks',
    columns: [
      { name: 'id', dataType: 'int' },
      { name: 'product_id', dataType: 'int' },
      { name: 'quantity', dataType: 'int' },
      { name: 'min_quantity', dataType: 'int' },
    ],
  },
  {
    name: 'products',
    columns: [
      { name: 'id', dataType: 'int' },
      { name: 'name', dataType: 'varchar' },
      { name: 'barcode', dataType: 'varchar' },
      { name: 'price', dataType: 'decimal' },
      { name: 'cost_price', dataType: 'decimal' },
      { name: 'category_id', dataType: 'int' },
      { name: 'description', dataType: 'varchar' },
    ],
  },
  {
    name: 'sales',
    columns: [
      { name: 'id', dataType: 'int' },
      { name: 'client_name', dataType: 'varchar' },
      { name: 'total', dataType: 'decimal' },
      { name: 'created_at', dataType: 'datetime' },
    ],
  },
]

describe('تمييز جدول المنتجات', () => {
  it('يتعرف على جدول produits مع مخزون منفصل وفئة مرتبطة', () => {
    const ranked = rankProductTables(tables)
    expect(ranked.length).toBeGreaterThan(0)
    const best = ranked[0]
    expect(best.table).toBe('products')
    expect(best.fields.name).toBe('name')
    expect(best.fields.salePrice).toBe('price')
    expect(best.fields.purchasePrice).toBe('cost_price')
    expect(best.fields.barcode).toBe('barcode')
    expect(best.fields.categoryId).toBe('category_id')
    expect(best.stockJoin?.table).toBe('stocks')
    expect(best.categoryJoin?.table).toBe('categories')
  })

  it('لا يختار جدول المبيعات ولا جدولًا بلا سعر بيع', () => {
    expect(detectProductTable(tables[3], tables)).toBeNull()
  })

  it('لا يستخدم min_quantity أو stock_min ككمية مخزون ويقرأ الكمية من جدول stocks', () => {
    const withMin: SourceTable[] = [
      {
        name: 'products',
        columns: [
          { name: 'id', dataType: 'int' },
          { name: 'name', dataType: 'varchar' },
          { name: 'price', dataType: 'decimal' },
          { name: 'min_quantity', dataType: 'int' },
        ],
      },
      {
        name: 'stocks',
        columns: [
          { name: 'id', dataType: 'int' },
          { name: 'product_id', dataType: 'int' },
          { name: 'quantity', dataType: 'decimal' },
          { name: 'min_quantity', dataType: 'int' },
        ],
      },
    ]
    const best = rankProductTables(withMin)[0]
    expect(best.table).toBe('products')
    expect(best.fields.stock).toBeUndefined()
    expect(best.stockJoin?.table).toBe('stocks')
    expect(best.fields.minQuantity).toBe('min_quantity')

    const onlyMin: SourceTable[] = [
      {
        name: 'produits',
        columns: [
          { name: 'designation', dataType: 'varchar' },
          { name: 'prix_vente', dataType: 'decimal' },
          { name: 'stock_min', dataType: 'int' },
        ],
      },
    ]
    const mapped = detectProductTable(onlyMin[0], onlyMin)
    expect(mapped?.fields.stock).toBeUndefined()
    expect(mapped?.fields.minQuantity).toBe('stock_min')
  })

  it('يتعرف على جدول مخزون منفصل بمفتاح منتج غير id ويربطه بالمعرّف الصحيح', () => {
    const shop: SourceTable[] = [
      {
        name: 'produits',
        columns: [
          { name: 'id_produit', dataType: 'int', primaryKey: true },
          { name: 'designation', dataType: 'varchar(100)' },
          { name: 'prix_vente', dataType: 'decimal(10,2)' },
          { name: 'code_barre', dataType: 'varchar(30)' },
        ],
      },
      {
        name: 'stock_produits',
        columns: [
          { name: 'id_stock', dataType: 'int', primaryKey: true },
          { name: 'id_produit', dataType: 'int' },
          { name: 'quantite', dataType: 'decimal(12,3)' },
        ],
      },
      {
        name: 'mouvements_stock',
        columns: [
          { name: 'id', dataType: 'int', primaryKey: true },
          { name: 'id_produit', dataType: 'int' },
          { name: 'quantite', dataType: 'int' },
        ],
      },
    ]
    const mapping = detectProductTable(shop[0], shop)
    expect(mapping).not.toBeNull()
    expect(mapping?.idColumn).toBe('id_produit')
    expect(mapping?.fields.salePrice).toBe('prix_vente')
    expect(mapping?.stockJoin?.table).toBe('stock_produits')
    expect(mapping?.stockJoin?.productId).toBe('id_produit')
    expect(mapping?.stockJoin?.quantity).toBe('quantite')
    expect(mapping?.stockJoin?.linkField).toBe('id')
  })

  it('يربط جدول المخزون بالباركود عندما لا يوجد معرّف منتج', () => {
    const shop: SourceTable[] = [
      {
        name: 'produits',
        columns: [
          { name: 'designation', dataType: 'varchar' },
          { name: 'prix_vente', dataType: 'decimal' },
          { name: 'code_barre', dataType: 'varchar' },
        ],
      },
      {
        name: 'stock',
        columns: [
          { name: 'id', dataType: 'int', primaryKey: true },
          { name: 'code_barre', dataType: 'varchar' },
          { name: 'quantite', dataType: 'int' },
        ],
      },
    ]
    const mapping = detectProductTable(shop[0], shop)
    expect(mapping?.stockJoin?.table).toBe('stock')
    expect(mapping?.stockJoin?.productId).toBe('code_barre')
    expect(mapping?.stockJoin?.linkField).toBe('barcode')
  })

  it('يقبل عمود كمية نصيًا ويقرأ النوع مع الطول (DECIMAL(10,2))', () => {
    const shop: SourceTable[] = [
      {
        name: 'produits',
        columns: [
          { name: 'id', dataType: 'integer', primaryKey: true },
          { name: 'nom', dataType: 'varchar(150)' },
          { name: 'prix', dataType: 'decimal(10,2)' },
          { name: 'stock', dataType: 'varchar(20)' },
        ],
      },
    ]
    const mapping = detectProductTable(shop[0], shop)
    expect(mapping).not.toBeNull()
    expect(mapping?.fields.salePrice).toBe('prix')
    expect(mapping?.fields.stock).toBe('stock')
  })

  it('يجمع كميات جدول المخزون المنفصل ويعتمدها إذا كان عمود المنتج صفرًا', () => {
    const mapping = {
      table: 'produits',
      idColumn: 'id',
      fields: { name: 'nom', salePrice: 'prix', stock: 'stock', barcode: 'code_barre' },
      stockJoin: { table: 'stock', productId: 'code_barre', quantity: 'quantite', linkField: 'barcode' as const },
      score: 80,
      matchedFields: [],
    } satisfies ProductTableMapping
    const rows = [
      { name: 'A', barcode: '111', stock: '0' },
      { name: 'B', barcode: '222', stock: '0' },
    ]
    aggregateStockIntoRows(
      rows,
      [
        { __link: '111', __qty: '5' },
        { __link: '111', __qty: '3' },
        { __link: '222', __qty: '2' },
      ],
      mapping
    )
    expect(rows[0].stock).toBe('8')
    expect(rows[1].stock).toBe('2')
  })

  it('لا يستبدل عمود كمية المنتج إذا كان يحمل قيمة موجبة', () => {
    const mapping = {
      table: 'produits',
      idColumn: 'id',
      fields: { name: 'nom', salePrice: 'prix', stock: 'stock' },
      stockJoin: { table: 'stock', productId: 'produit_id', quantity: 'quantite' },
      score: 80,
      matchedFields: [],
    } satisfies ProductTableMapping
    const rows = [{ name: 'A', __link: 1, stock: '10' }]
    aggregateStockIntoRows(rows, [{ __link: '1', __qty: '4' }], mapping)
    expect(rows[0].stock).toBe('10')
  })

  it('يتعرف على أسماء عربية للأعمدة', () => {
    const arabic: SourceTable[] = [
      {
        name: 'المنتجات',
        columns: [
          { name: 'الاسم', dataType: 'varchar' },
          { name: 'الباركود', dataType: 'varchar' },
          { name: 'سعر البيع', dataType: 'decimal' },
          { name: 'سعر الشراء', dataType: 'decimal' },
          { name: 'الكمية', dataType: 'int' },
          { name: 'الوحدة', dataType: 'varchar' },
        ],
      },
    ]
    const mapping = detectProductTable(arabic[0], arabic)
    expect(mapping).not.toBeNull()
    expect(mapping?.fields.name).toBe('الاسم')
    expect(mapping?.fields.salePrice).toBe('سعر البيع')
    expect(mapping?.fields.purchasePrice).toBe('سعر الشراء')
    expect(mapping?.fields.stock).toBe('الكمية')
    expect(mapping?.fields.unit).toBe('الوحدة')
  })
})

describe('تحويل الصفوف إلى منتجات Vexnar', () => {
  it('يطبع الأرقام العربية والفواصل العشرية', () => {
    expect(toLatinDigits('١٢٣٤٥')).toBe('12345')
    expect(parseLegacyNumber('١٢٠,٥٠')).toBeCloseTo(120.5)
    expect(parseLegacyNumber('1 250,75 دج')).toBeCloseTo(1250.75)
    expect(parseLegacyNumber('12.5')).toBeCloseTo(12.5)
    expect(parseLegacyNumber('')).toBeNull()
    expect(parseLegacyDate('2024-12-31')).toBe('2024-12-31')
    expect(parseLegacyDate('31/12/2026')).toBe('2026-12-31')
    expect(parseLegacyDate('31/02/2026')).toBeNull()
  })

  it('ينظف القيم ويكتشف المكرر والسالـب والوحدات', () => {
    const result = buildNormalizedProducts([
      {
        name: '  زيت   زيتون ',
        barcode: '613000000001',
        purchase_price: '100,5',
        sale_price: '150,25',
        stock: '10,5',
        min_quantity: '2',
        unit: 'kg',
        category: ' مواد غذائية ',
        expiry: '2027-01-31',
      },
      { name: 'منتج بلا سعر', sale_price: '0', stock: 5 },
      { name: '   ', sale_price: 100 },
      { name: 'مكرر الباركود', barcode: '613000000001', sale_price: 50, stock: -3 },
      { name: 'كود داخلي', barcode: 'ART-001', sale_price: 80 },
      { name: 'لتر', barcode: '613000000002', sale_price: 100, purchase_price: 60, stock: 2, unit: 'L' },
      { name: 'غرام', barcode: '613000000003', sale_price: 5, stock: 500, unit: 'g' },
    ])
    expect(result.products.length).toBe(6)
    expect(result.skippedTotal).toBe(1)
    expect(result.skipped[0].reason).toContain('الاسم')
    expect(result.warnings.fixedSalePrice).toBe(1)

    const first = result.products[0]
    expect(first.name).toBe('زيت زيتون')
    expect(first.barcode).toBe('613000000001')
    expect(first.salePrice).toBeCloseTo(150.25)
    expect(first.purchasePrice).toBeCloseTo(100.5)
    expect(first.quantity).toBeCloseTo(10.5)
    expect(first.unit).toBe('kg')
    expect(first.productType).toBe('weighted')
    expect(first.categoryName).toBe('مواد غذائية')
    expect(first.expiryDate).toBe('2027-01-31')
    expect(first.minQuantity).toBe(2)

    const fixedPrice = result.products[1]
    expect(fixedPrice.name).toBe('منتج بلا سعر')
    expect(fixedPrice.salePrice).toBe(1)

    const dup = result.products[2]
    expect(dup.name).toBe('مكرر الباركود')
    expect(dup.barcode).toBeNull()
    expect(dup.quantity).toBe(0)
    expect(result.warnings.duplicateBarcode).toBe(1)
    expect(result.warnings.negativeStock).toBe(1)

    const internal = result.products[3]
    expect(internal.barcode).toBeNull()
    expect(internal.internalCode).toBe('ART-001')

    const liter = result.products[4]
    expect(liter.unit).toBe('mL')
    expect(liter.productType).toBe('weighted')
    expect(liter.quantity).toBeCloseTo(2000)
    expect(liter.salePrice).toBeCloseTo(0.1)
    expect(liter.purchasePrice).toBeCloseTo(0.06)

    const gram = result.products[5]
    expect(gram.unit).toBe('kg')
    expect(gram.quantity).toBeCloseTo(0.5)
    expect(gram.salePrice).toBeCloseTo(5000)
  })

  it('يستبعد الباركود الموجود مسبقًا في Vexnar', () => {
    const result = buildNormalizedProducts(
      [{ name: 'منتج', barcode: '123456', sale_price: 10 }],
      { existingBarcodes: ['123456'] }
    )
    expect(result.products[0].barcode).toBeNull()
    expect(result.warnings.duplicateBarcode).toBe(1)
  })

  it('يحوّل الوحدات الشائعة', () => {
    expect(unitConversion('kg').unit).toBe('kg')
    expect(unitConversion('كغ').unit).toBe('kg')
    expect(unitConversion('L').qtyFactor).toBe(1000)
    expect(unitConversion('علبة').wasPack).toBe(true)
    expect(unitConversion('xyz').known).toBe(false)
  })

  it('يقسم سعر الشراء والبيع على 10 ويضع المنتجات في عائلة Parfum Extrait (قواعد قاعدة المحل)', () => {
    expect(divideLegacyPriceBy10(150)).toBe(15)
    expect(divideLegacyPriceBy10(200)).toBe(20)
    expect(divideLegacyPriceBy10(155)).toBe(15.5)
    expect(divideLegacyPriceBy10(22)).toBe(2.2)
    expect(divideLegacyPriceBy10(5276)).toBe(527.6)
    expect(divideLegacyPriceBy10(12.5)).toBe(1.25)
    expect(divideLegacyPriceBy10(0)).toBe(0)
    expect(scaleLegacyStoredPrice(0.15, 4)).toBeCloseTo(0.015)
    expect(scaleLegacyStoredPrice(0, 4)).toBe(0)

    const result = buildNormalizedProducts(
      [
        { name: 'عطر 1', purchase_price: 150, sale_price: 300, stock: 4, category: 'عائلة قديمة' },
        { name: 'عطر 2', purchase_price: 120, sale_price: 250, stock: 1, category: 'أخرى' },
        { name: 'عطر 3', purchase_price: 100, sale_price: 180, stock: 1 },
        { name: 'بلا صفر', purchase_price: 155, sale_price: 155, stock: 1, category: 'السجائر' },
        { name: 'سعر غريب', purchase_price: 22, sale_price: 5276, stock: 10, category: 'المكسرات' },
        { name: 'عشري', purchase_price: 12.5, sale_price: 12.5, stock: 2 },
        { name: 'صغير', purchase_price: 0.5, sale_price: 0.05, stock: 1 },
        { name: 'سائل', purchase_price: 600, sale_price: 1500, stock: 2, unit: 'L' },
      ],
      { dividePricesBy10: true, forceCategoryName: LEGACY_IMPORT_CATEGORY }
    )
    expect(result.products.length).toBe(8)
    const [first, second, third, noZero, odd, decimal, tiny, liquid] = result.products
    expect(first.purchasePrice).toBe(15)
    expect(first.salePrice).toBe(30)
    expect(first.categoryName).toBe('Parfum Extrait')
    expect(second.purchasePrice).toBe(12)
    expect(second.salePrice).toBe(25)
    expect(second.categoryName).toBe('Parfum Extrait')
    expect(third.purchasePrice).toBe(10)
    expect(third.salePrice).toBe(18)
    expect(third.categoryName).toBe('Parfum Extrait')
    expect(noZero.purchasePrice).toBe(15.5)
    expect(noZero.salePrice).toBe(15.5)
    expect(noZero.categoryName).toBe('Parfum Extrait')
    expect(odd.purchasePrice).toBe(2.2)
    expect(odd.salePrice).toBe(527.6)
    expect(odd.quantity).toBe(10)
    expect(odd.categoryName).toBe('Parfum Extrait')
    expect(decimal.purchasePrice).toBe(1.25)
    expect(decimal.salePrice).toBe(1.25)
    expect(decimal.categoryName).toBe('Parfum Extrait')
    expect(tiny.purchasePrice).toBe(0.05)
    expect(tiny.salePrice).toBe(0.01)
    expect(tiny.categoryName).toBe('Parfum Extrait')
    expect(liquid.unit).toBe('mL')
    expect(liquid.purchasePrice).toBeCloseTo(0.06)
    expect(liquid.salePrice).toBeCloseTo(0.15)
    expect(liquid.categoryName).toBe('Parfum Extrait')

    // بدون الخيارات تبقى القواعد القديمة (Excel/CSV والاستيراد العادي)
    const plain = buildNormalizedProducts([
      { name: 'عطر', purchase_price: 150, sale_price: 300, stock: 1, category: 'عائلة قديمة' },
    ])
    expect(plain.products[0].purchasePrice).toBe(150)
    expect(plain.products[0].salePrice).toBe(300)
    expect(plain.products[0].categoryName).toBe('عائلة قديمة')
  })
})

describe('رأس ملف Excel/CSV', () => {
  it('يتعرف على الرؤوس العربية والإنجليزية', () => {
    const map = mapHeaderRow(['الاسم', 'الباركود', 'سعر الشراء', 'سعر البيع', 'الكمية', 'الوحدة', 'الفئة'])
    expect(map).not.toBeNull()
    expect(map?.name).toBe(0)
    expect(map?.barcode).toBe(1)
    expect(map?.purchasePrice).toBe(2)
    expect(map?.salePrice).toBe(3)
    expect(map?.stock).toBe(4)
    expect(map?.unit).toBe(5)
    expect(map?.category).toBe(6)

    const rows = rowsFromHeaderMap(
      map!,
      (r, c) => ([[], ['شامبو', '611', '100', '150', '5', 'قطعة', 'تجميل']] as unknown[][])[r]?.[c],
      2,
      1
    )
    expect(rows.length).toBe(1)
    expect(rows[0].name).toBe('شامبو')
    expect(rows[0].sale_price).toBe('150')
  })

  it('يحلل CSV بعلامات تنصيص وفاصلة منقوطة', () => {
    const rows = parseCsvText('الاسم;سعر البيع\n"زيت; زيتون";150,5\nحليب;120')
    expect(rows.length).toBe(3)
    expect(rows[1][0]).toBe('زيت; زيتون')
    expect(rows[1][1]).toBe('150,5')
  })
})

describe('كشف المرشحين واستبعاد قاعدة Vexnar', () => {
  const report: DetectionReport = {
    mysql: {
      targets: [
        { dataDir: 'C:/Users/x/AppData/Local/Vexnar/data', port: 3307, exe: 'C:/Users/x/AppData/Local/Vexnar/mysql/bin/mysqld.exe', running: true, source: 'process' },
        { dataDir: 'D:/OldShop/data', port: 3306, exe: 'D:/OldShop/mysql/bin/mysqld.exe', running: true, source: 'service' },
      ],
      clientBins: ['D:/OldShop/mysql/bin'],
    },
    files: [
      { path: 'D:/Boutique/data/shop.db', ext: '.db', bytes: 1000, kind: 'sqlite', program: 'Boutique' },
      { path: 'C:/Users/x/AppData/Local/Vexnar/data/vexnar.db', ext: '.db', bytes: 1000, kind: 'sqlite', program: '' },
      { path: 'D:/Boutique/data/secret.db', ext: '.db', bytes: 1000, kind: 'unknown', encryptedGuess: true, program: 'Boutique' },
    ],
    otherServices: [{ name: 'MSSQL$SHOP', displayName: 'SQL Server (SHOP)', kind: 'sqlserver' }],
  }

  it('يستبعد خادم Vexnar وملفاته ويرتب الباقي', () => {
    const res = selectCandidates(report, { excludePrefixes: ['C:/Users/x/AppData/Local/Vexnar'] })
    expect(res.mysql.length).toBe(1)
    expect(res.mysql[0].dataDir).toContain('OldShop')
    expect(res.sqlite.length).toBe(1)
    expect(res.sqlite[0].path).toContain('Boutique')
    expect(res.locked.length).toBe(1)
    expect(res.locked[0].kind).toBe('sqlite-encrypted')
    expect(res.unsupportedServices.length).toBe(1)
    expect(shopKeywordScore('C:/Program Files/Boutique')).toBeGreaterThan(0)
  })
})

// ── اختبار الإدخال في Vexnar بقاعدة وهمية ──────────────────────

function makeFakeDb() {
  const state = {
    categories: [] as Array<Record<string, unknown>>,
    products: [] as Array<Record<string, unknown>>,
    stock_batches: [] as Array<Record<string, unknown>>,
    stock_movements: [] as Array<Record<string, unknown>>,
    settings: [] as Array<Record<string, unknown>>,
  }
  let nextId = { categories: 1, products: 1, stock_batches: 1, stock_movements: 1, settings: 1 }

  const tableApi = (table: keyof typeof state) => {
    const predicates: Array<(row: Record<string, unknown>) => boolean> = []
    const api: Record<string, unknown> = {}
    api.select = (..._cols: string[]) => {
      const rows = state[table].filter((r) => predicates.every((fn) => fn(r)))
      return Promise.resolve(rows.map((r) => ({ ...r })))
    }
    api.first = async () => {
      const rows = state[table].filter((r) => predicates.every((fn) => fn(r)))
      return rows[0] ? { ...rows[0] } : undefined
    }
    api.whereNotNull = (col: string) => {
      predicates.push((r) => r[col] !== null && r[col] !== undefined)
      return api
    }
    api.whereNull = (col: string) => {
      predicates.push((r) => r[col] === null || r[col] === undefined)
      return api
    }
    api.whereRaw = (sql: string, params: unknown[] = []) => {
      const m = /UNIX_TIMESTAMP\(created_at\)\s*(<=|>=)\s*\?/.exec(sql)
      if (m) {
        const op = m[1]
        const bound = Number(params[0])
        predicates.push((r) => {
          const ts = Number(r.created_at)
          return op === '<=' ? ts <= bound : ts >= bound
        })
      }
      return api
    }
    api.where = (criteria: Record<string, unknown>) => {
      predicates.push((r) => Object.entries(criteria).every(([k, v]) => r[k] === v))
      return api
    }
    api.whereIn = (col: string, values: unknown[]) => {
      const set = new Set(values.map((v) => String(v)))
      predicates.push((r) => set.has(String(r[col])))
      return api
    }
    api.update = async (patch: Record<string, unknown>) => {
      let count = 0
      for (const row of state[table]) {
        if (!predicates.every((fn) => fn(row))) continue
        Object.assign(row, patch)
        count++
      }
      return count
    }
    api.insert = async (data: Record<string, unknown> | Array<Record<string, unknown>>) => {
      const list = Array.isArray(data) ? data : [data]
      const ids: number[] = []
      for (const row of list) {
        const id = nextId[table]++
        ids.push(id)
        state[table].push({ ...row, id })
      }
      return ids
    }
    return api
  }

  const trx = Object.assign((table: string) => tableApi(table as keyof typeof state), {
    raw: async (sql: string, params?: unknown[]) => {
      const ids = Array.isArray(params?.[0]) ? (params![0] as number[]) : []
      if (sql.includes('FROM products WHERE id IN')) {
        const rows = state.products.filter((r) => ids.includes(Number(r.id)))
        const c = rows.length
        const q = rows.reduce((s, r) => s + Number(r.quantity || 0), 0)
        return [[{ c, q }], []]
      }
      if (sql.includes('FROM stock_batches WHERE product_id IN')) {
        const rows = state.stock_batches.filter((r) => ids.includes(Number(r.product_id)))
        const q = rows.reduce((s, r) => s + Number(r.remaining_quantity || 0), 0)
        return [[{ q }], []]
      }
      return [[], []]
    },
  })
  const db = {
    transaction: async (fn: (t: typeof trx) => Promise<unknown>) => fn(trx),
  }
  return { db, state }
}

describe('الإدخال في قاعدة Vexnar', () => {
  it('ينشئ الفئات والمنتجات والدفعات والحركات ويتحقق من الكميات', async () => {
    const { db, state } = makeFakeDb()
    const normalized = buildNormalizedProducts([
      { name: 'زيت زيتون', barcode: '613000001', purchase_price: 100, sale_price: 150, stock: 10, unit: 'kg', category: 'مواد غذائية' },
      { name: 'شامبو', barcode: '613000002', sale_price: 80, stock: 0, category: 'تجميل' },
      { name: 'بدون مخزون', sale_price: 20 },
    ])
    const res = await importProductsIntoVexnar(db as never, normalized.products)
    expect(res.imported).toBe(3)
    expect(res.categoriesCreated).toBe(2)
    expect(res.stockUnits).toBe(10)
    expect(res.verification.ok).toBe(true)
    expect(state.products.length).toBe(3)
    expect(state.stock_batches.length).toBe(1)
    expect(state.stock_batches[0].remaining_quantity).toBe(10)
    expect(state.stock_movements.length).toBe(1)
    expect(state.stock_movements[0].type).toBe('adjustment')
    expect(state.stock_movements[0].direction).toBe('in')
    const first = state.products[0]
    expect(first.name).toBe('زيت زيتون')
    expect(first.unit).toBe('kg')
    expect(first.product_type).toBe('weighted')
    expect(first.category_id).toBe(1)
    expect(first.quantity).toBe(10)
  })

  it('يفرغ الباركود المكرر الموجود مسبقًا بدل فشل الإدخال', async () => {
    const { db, state } = makeFakeDb()
    state.products.push({ id: 50, name: 'قديم', barcode: '613000001', internal_code: null, quantity: 0 })
    state.categories.push({ id: 7, name: 'تجميل' })
    const normalized = buildNormalizedProducts([
      { name: 'جديد', barcode: '613000001', sale_price: 50, stock: 2, category: 'تجميل' },
    ])
    const res = await importProductsIntoVexnar(db as never, normalized.products)
    expect(res.imported).toBe(1)
    expect(res.skippedBarcodes).toBe(1)
    expect(state.products[1].barcode).toBeNull()
    expect(state.products[1].category_id).toBe(7)
    expect(res.categoriesCreated).toBe(0)
  })
})

describe('تعديل المنتجات المستوردة سابقًا عند الترقية', () => {
  const fromMs = Date.parse('2026-12-31T00:00:00.000Z')
  const toMs = Date.parse('2026-12-31T00:10:00.000Z')
  const importedAt = Date.parse('2026-12-31T00:05:00.000Z') / 1000
  const earlier = Date.parse('2026-12-30T22:00:00.000Z') / 1000
  const later = Date.parse('2026-12-31T01:00:00.000Z') / 1000

  function seed() {
    const { db, state } = makeFakeDb()
    state.categories.push({ id: 1, name: 'عائلة قديمة' })
    state.products.push(
      { id: 1, name: 'عطر أ', category_id: 1, purchase_price: 150, sale_price: 300, quantity: 5, created_at: importedAt, deleted_at: null },
      { id: 2, name: 'عطر ب', category_id: null, purchase_price: 100, sale_price: 180, quantity: 2, created_at: importedAt, deleted_at: null },
      { id: 3, name: 'منتج يدوي', category_id: 1, purchase_price: 200, sale_price: 400, quantity: 1, created_at: later, deleted_at: null },
      { id: 4, name: 'قديم قبل الاستيراد', category_id: 1, purchase_price: 150, sale_price: 300, quantity: 1, created_at: earlier, deleted_at: null },
      { id: 5, name: 'محذوف', category_id: 1, purchase_price: 150, sale_price: 300, quantity: 1, created_at: importedAt, deleted_at: '2026-12-31' }
    )
    state.stock_batches.push(
      { id: 1, product_id: 1, purchase_id: null, quantity: 5, remaining_quantity: 5, purchase_price: 150, created_at: importedAt },
      { id: 2, product_id: 3, purchase_id: null, quantity: 1, remaining_quantity: 1, purchase_price: 200, created_at: later },
      { id: 3, product_id: 2, purchase_id: 9, quantity: 2, remaining_quantity: 2, purchase_price: 100, created_at: importedAt }
    )
    return { db, state }
  }

  it('ينقل المنتجات المستوردة إلى Parfum Extrait ويقسم سعر الشراء والبيع على 10 دون المساس بغيرها', async () => {
    const { db, state } = seed()
    const res = await upgradeLegacyImportedProducts(db as never, { fromMs, toMs }, LEGACY_IMPORT_CATEGORY)
    expect(res.alreadyApplied).toBe(false)
    expect(res.productsUpdated).toBe(2)
    expect(res.batchesUpdated).toBe(1)
    expect(res.categoryCreated).toBe(true)
    expect(res.verification.ok).toBe(true)

    const cat = state.categories.find((c) => c.name === LEGACY_IMPORT_CATEGORY)
    expect(cat).toBeTruthy()
    const p1 = state.products.find((p) => p.id === 1)!
    expect(p1.category_id).toBe(cat!.id)
    expect(p1.purchase_price).toBe(15)
    expect(p1.sale_price).toBe(30)
    expect(p1.quantity).toBe(5)
    const p2 = state.products.find((p) => p.id === 2)!
    expect(p2.category_id).toBe(cat!.id)
    expect(p2.purchase_price).toBe(10)
    expect(p2.sale_price).toBe(18)

    // المنتج اليدوي (بعد الاستيراد) والذي قبل الاستيراد والمحذوف لا تُمسّ
    const p3 = state.products.find((p) => p.id === 3)!
    expect(p3.category_id).toBe(1)
    expect(p3.purchase_price).toBe(200)
    expect(p3.sale_price).toBe(400)
    const p4 = state.products.find((p) => p.id === 4)!
    expect(p4.category_id).toBe(1)
    expect(p4.purchase_price).toBe(150)
    expect(p4.sale_price).toBe(300)
    const p5 = state.products.find((p) => p.id === 5)!
    expect(p5.purchase_price).toBe(150)
    expect(p5.sale_price).toBe(300)

    // دفعة الاستيراد الافتتاحية فقط تُعدَّل
    expect(state.stock_batches.find((b) => b.id === 1)!.purchase_price).toBe(15)
    expect(state.stock_batches.find((b) => b.id === 2)!.purchase_price).toBe(200)
    expect(state.stock_batches.find((b) => b.id === 3)!.purchase_price).toBe(100)
    expect(state.settings.find((s) => s.key === LEGACY_RULES_SETTING_KEY)!.value).toBe('2')
  })

  it('لا يعيد تقسيم الأسعار إذا كانت القواعد مطبقة في قاعدة البيانات', async () => {
    const { db, state } = seed()
    await upgradeLegacyImportedProducts(db as never, { fromMs, toMs }, LEGACY_IMPORT_CATEGORY)
    const second = await upgradeLegacyImportedProducts(db as never, { fromMs, toMs }, LEGACY_IMPORT_CATEGORY)
    expect(second.alreadyApplied).toBe(true)
    expect(second.productsUpdated).toBe(0)
    const p1 = state.products.find((p) => p.id === 1)!
    expect(p1.purchase_price).toBe(15)
    expect(p1.sale_price).toBe(30)
  })

  it('يعيد استخدام عائلة Parfum Extrait الموجودة مسبقًا', async () => {
    const { db, state } = makeFakeDb()
    state.categories.push({ id: 1, name: 'عائلة قديمة' }, { id: 8, name: 'parfum extrait' })
    state.products.push({
      id: 1, name: 'عطر', category_id: 1, purchase_price: 150, sale_price: 300, quantity: 1,
      created_at: importedAt, deleted_at: null,
    })
    const res = await upgradeLegacyImportedProducts(db as never, { fromMs, toMs }, LEGACY_IMPORT_CATEGORY)
    expect(res.categoryCreated).toBe(false)
    expect(res.categoryId).toBe(8)
    expect(state.products[0].category_id).toBe(8)
  })
})

describe('استكمال كميات المخزون الناقصة', () => {
  const source = buildNormalizedProducts([
    { name: 'A', barcode: '111', sale_price: 10, stock: 8 },
    { name: 'B', barcode: '222', sale_price: 10, stock: 9 },
    { name: 'Same', sale_price: 10, stock: 7 },
    { name: 'سكر', sale_price: 10, stock: 4 },
    { name: 'غير موجود', sale_price: 10, stock: 3 },
  ]).products

  it('يخطط الاستكمال للمنتجات الصفرية فقط ويتجاهل المطابقة الملتبسة', () => {
    const plan = planStockRefill(
      [
        { id: 1, name: 'A', barcode: '111', internal_code: null, quantity: 0 },
        { id: 2, name: 'B', barcode: '222', internal_code: null, quantity: 5 },
        { id: 3, name: 'Same', barcode: null, internal_code: null, quantity: 0 },
        { id: 4, name: 'Same', barcode: null, internal_code: null, quantity: 0 },
        { id: 5, name: 'سكر', barcode: null, internal_code: null, quantity: 0 },
      ],
      source as NormalizedProduct[]
    )
    expect(plan.updates.map((u) => ({ id: u.productId, q: u.quantity, by: u.matchedBy }))).toEqual([
      { id: 1, q: 8, by: 'barcode' },
      { id: 5, q: 4, by: 'name' },
    ])
    expect(plan.alreadyHadStock).toBe(1)
    expect(plan.unmatched).toBe(2)
    expect(plan.stockUnitsAdded).toBe(12)
  })

  it('يضيف الدفعات والحركات ويحدّث المنتج الصفري ويتحقق من الكمية', async () => {
    const { db, state } = makeFakeDb()
    state.products.push(
      { id: 1, name: 'A', quantity: 0, purchase_price: 10 },
      { id: 2, name: 'B', quantity: 5, purchase_price: 20 }
    )
    const res = await refillStockInVexnar(db as never, [
      { productId: 1, name: 'A', quantity: 8, matchedBy: 'barcode' },
      { productId: 2, name: 'B', quantity: 9, matchedBy: 'name' },
    ])
    expect(res.updated).toBe(1)
    expect(res.skippedChanged).toBe(1)
    expect(res.stockUnitsAdded).toBe(8)
    expect(res.verification.ok).toBe(true)
    expect(state.products[0].quantity).toBe(8)
    expect(state.products[1].quantity).toBe(5)
    expect(state.stock_batches.length).toBe(1)
    expect(state.stock_batches[0].remaining_quantity).toBe(8)
    expect(state.stock_movements.length).toBe(1)
    expect(state.stock_movements[0].reference_type).toBe('legacy_stock_refill')
  })
})

describe('قراءة Excel و SQLite', () => {
  it('يقرأ ملف xlsx ويستخرج المنتجات', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vx-xlsx-'))
    try {
      const mod = (await import('exceljs')) as unknown as { default?: { Workbook: new () => any }; Workbook?: new () => any }
      const ExcelJS = (mod.default?.Workbook ? mod.default : mod) as { Workbook: new () => any }
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet('منتجات')
      ws.addRow(['قائمة المنتجات'])
      ws.addRow(['الاسم', 'الباركود', 'سعر الشراء', 'سعر البيع', 'الكمية', 'الوحدة'])
      ws.addRow(['زيت زيتون', '6130001', 100, 150, 5, 'kg'])
      ws.addRow(['شامبو', '6130002', 50, 80, 3, 'قطعة'])
      const file = join(dir, 'products.xlsx')
      await wb.xlsx.writeFile(file)
      const parsed = await parseSpreadsheetFile(file)
      expect(parsed.ok).toBe(true)
      expect(parsed.rows.length).toBe(2)
      expect(parsed.rows[0].name).toBe('زيت زيتون')
      const norm = buildNormalizedProducts(parsed.rows)
      expect(norm.products.length).toBe(2)
      expect(norm.products[0].salePrice).toBe(150)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('يفتح قاعدة SQLite ويقرأ صفوف المنتجات', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vx-sqlite-'))
    try {
      const initSqlJs = (await import('sql.js')).default
      const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') })
      const db = new SQL.Database()
      db.run('CREATE TABLE produits (id INTEGER PRIMARY KEY, designation TEXT, code_barre TEXT, prix_vente REAL, prix_achat REAL, stock INTEGER, categorie TEXT)')
      db.run("INSERT INTO produits (designation, code_barre, prix_vente, prix_achat, stock, categorie) VALUES ('عسل', '613123', 2500, 1800, 4, 'غذائي')")
      const bytes = db.export()
      db.close()
      const file = join(dir, 'shop.sqlite')
      writeFileSync(file, Buffer.from(bytes))
      const opened = await openSqliteSource(file)
      expect(opened.ok).toBe(true)
      const ranked = rankProductTables(opened.tables || [])
      expect(ranked[0].table).toBe('produits')
      const rows = fetchSqliteRows(opened.db!, ranked[0])
      expect(rows.length).toBe(1)
      const norm = buildNormalizedProducts(rows)
      expect(norm.products[0].name).toBe('عسل')
      expect(norm.products[0].barcode).toBe('613123')
      expect(norm.products[0].quantity).toBe(4)
      closeSqliteSource(opened.db)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('يفتح قاعدة SQLite ذات جدول مخزون منفصل ومفتاح id_produit ويجمع الكميات', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vx-sqlite-stock-'))
    try {
      const initSqlJs = (await import('sql.js')).default
      const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') })
      const db = new SQL.Database()
      db.run(
        'CREATE TABLE produits (id_produit INTEGER PRIMARY KEY, designation TEXT, code_barre TEXT, prix_vente DECIMAL(10,2))'
      )
      db.run('CREATE TABLE stock (id INTEGER PRIMARY KEY, id_produit INTEGER, quantite INTEGER)')
      db.run("INSERT INTO produits (id_produit, designation, code_barre, prix_vente) VALUES (1, 'زيت', '6131', 500)")
      db.run("INSERT INTO produits (id_produit, designation, code_barre, prix_vente) VALUES (2, 'سكر', '6132', 120)")
      db.run('INSERT INTO stock (id_produit, quantite) VALUES (1, 5)')
      db.run('INSERT INTO stock (id_produit, quantite) VALUES (1, 3)')
      db.run('INSERT INTO stock (id_produit, quantite) VALUES (2, 4)')
      const bytes = db.export()
      db.close()
      const file = join(dir, 'shop.sqlite')
      writeFileSync(file, Buffer.from(bytes))
      const opened = await openSqliteSource(file)
      expect(opened.ok).toBe(true)
      const ranked = rankProductTables(opened.tables || [])
      expect(ranked[0]?.table).toBe('produits')
      expect(ranked[0]?.idColumn).toBe('id_produit')
      expect(ranked[0]?.stockJoin?.table).toBe('stock')
      const rows = fetchSqliteRows(opened.db!, ranked[0])
      const norm = buildNormalizedProducts(rows)
      expect(norm.products.length).toBe(2)
      expect(norm.products[0].name).toBe('زيت')
      expect(norm.products[0].quantity).toBe(8)
      expect(norm.products[1].name).toBe('سكر')
      expect(norm.products[1].quantity).toBe(4)
      closeSqliteSource(opened.db)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('يتعرف على رأس كمية عربي مختصر في Excel/CSV', () => {
    const map = mapHeaderRow(['اسم المنتج', 'سعر البيع', 'كمية المخزون'])
    expect(map).not.toBeNull()
    expect(map?.name).toBe(0)
    expect(map?.salePrice).toBe(1)
    expect(map?.stock).toBe(2)
  })
})

beforeAll(() => {
  // لا شيء
})
