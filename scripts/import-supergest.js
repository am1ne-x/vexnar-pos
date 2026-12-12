/**
 * نقل المنتجات والمخزون من SuperGest إلى Vexnar
 * ================================================================
 * المصدر: ملفات mysqldump في مجلد SuperGest (supergest_products.sql)
 * الهدف:  قاعدة cosmetic_store الحية
 *
 * الاستخدام:
 *   node scripts/import-supergest.js                    # معاينة فقط (Dry-run)
 *   node scripts/import-supergest.js --dry-run          # معاينة فقط
 *   node scripts/import-supergest.js --execute          # تنفيذ الفعلي
 *   node scripts/import-supergest.js --execute --source "M:\Data Base SuperGest"
 *
 * الخيارات:
 *   --execute        تنفيذ الاستيراد (بدونها: معاينة لا تكتب أي شيء)
 *   --dry-run        إجبار المعاينة
 *   --source <dir>   مجلد ملفات SuperGest
 *   --db <name>      اسم قاعدة الهدف (افتراضي: cosmetic_store)
 *   --help           إظهار المساعدة
 *
 * قواعد التحويل:
 *   - إضافة فقط، لا حذف ولا تعديل للمنتجات الحالية.
 *   - الكمية تُنقل كما هي دون ضرب (الكرتونة تُهمل وتُدوَّن في notes).
 *   - unit: unite/libre → pcs ، kg → kg (+ product_type weighted)
 *   - alert_threshold → min_quantity
 *   - expiration بصيغة DD/MM/YYYY → expiry_date
 *   - الرصيد الافتتاحي يُسجَّل في stock_batches + stock_movements (FIFO)
 *   - علامة [SG:<id>] في notes لمنع الاستيراد المكرر
 *   - الباركود المكرر يُتجاهَل ويُسجَّل في التقرير
 *
 * @see docs/database-design.md
 */

const fs = require('fs')
const path = require('path')
const mysql = require('mysql2/promise')

const ROOT = path.join(__dirname, '..')
const DEFAULT_SOURCE = String.raw`M:\Data Base SuperGest`
const MARKER_RE = /\[SG:(\d+)\]/

// ------------------------------------------------------------------
// أدوات مساعدة
// ------------------------------------------------------------------

function parseArgs(argv) {
  const args = { execute: false, source: DEFAULT_SOURCE, db: null, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--execute') args.execute = true
    else if (a === '--dry-run') args.execute = false
    else if (a === '--help' || a === '-h') args.help = true
    else if (a === '--source') args.source = argv[++i]
    else if (a === '--db') args.db = argv[++i]
    else if (a.startsWith('--source=')) args.source = a.slice('--source='.length)
    else if (a.startsWith('--db=')) args.db = a.slice('--db='.length)
    else throw new Error(`خيار غير معروف: ${a}`)
  }
  return args
}

/** قراءة ملف .env بسيط */
function readDotEnv(file) {
  try {
    const out = {}
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
      if (!m) continue
      let v = m[2]
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
      out[m[1]] = v
    }
    return out
  } catch {
    return {}
  }
}

/** كلمة مرور مشفرة خارج Electron لا يمكن فكّها — نستخدم البدائل */
function resolvePassword(settings, env) {
  const raw = settings.dbPassword || env.DB_PASSWORD || ''
  if (!raw) return ''
  if (/^(safe:|aes:|b64:)/.test(raw)) {
    console.warn('[import] تحذير: كلمة مرور قاعدة البيانات مشفّرة وتعذّر فكّتها — سيتم استخدام القيم من .env أو بدون كلمة مرور')
    const plain = env.DB_PASSWORD || ''
    return /^(safe:|aes:|b64:)/.test(plain) ? '' : plain
  }
  return raw
}

function resolveDbConfig(args) {
  const env = readDotEnv(path.join(ROOT, '.env'))
  let settings = {}
  try {
    settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.json'), 'utf8'))
  } catch {
    /* لا ملف إعدادات */
  }
  return {
    host: settings.dbHost || env.DB_HOST || '127.0.0.1',
    port: Number(settings.dbPort || env.DB_PORT || 3306),
    user: settings.dbUser || env.DB_USER || 'root',
    password: resolvePassword(settings, env),
    database: args.db || settings.dbName || env.DB_NAME || 'cosmetic_store',
  }
}

// ------------------------------------------------------------------
// محلل ملف mysqldump
// ------------------------------------------------------------------

/**
 * تحليل مفردات INSERT (N-tuple) من ملف mysqldump.
 * يتعامل مع: سلسلة بين علامتي اقتباس مع \\ و \' و NULL وأرقام.
 * @returns {string[][]} صفوف القيم كنص
 */
function parseSqlInsertTuples(sql) {
  const insertIdx = sql.indexOf('INSERT INTO')
  if (insertIdx < 0) throw new Error('لم يُعثر على INSERT INTO في الملف')
  const valuesIdx = sql.indexOf('VALUES', insertIdx)
  if (valuesIdx < 0) throw new Error('لم يُعثر على VALUES في الملف')

  const body = sql.slice(valuesIdx + 'VALUES'.length)
  const rows = []
  let row = null
  let cur = ''
  let inStr = false
  let esc = false

  for (let k = 0; k < body.length; k++) {
    const c = body[k]
    if (inStr) {
      if (esc) {
        // داخل نص: تسلسلات الهروب الشائعة في mysqldump
        if (c === 'n') cur += '\n'
        else if (c === 'r') cur += '\r'
        else if (c === 't') cur += '\t'
        else cur += c
        esc = false
      } else if (c === '\\') {
        esc = true
      } else if (c === "'") {
        inStr = false
      } else {
        cur += c
      }
      continue
    }

    if (c === "'") inStr = true
    else if (c === '(') {
      if (row) throw new Error(`قوس فتح داخل صف (عند الوضع ${k})`)
      row = []
      cur = ''
    } else if (c === ',' && row) {
      row.push(cur.trim())
      cur = ''
    } else if (c === ')' && row) {
      row.push(cur.trim())
      rows.push(row)
      row = null
      cur = ''
    } else if (row) {
      cur += c
    } else if (c === ';') {
      break
    }
  }
  if (row) throw new Error('صف غير مغلق في نهاية الملف')
  if (inStr) throw new Error('نص غير مغلق في نهاية الملف')
  return rows
}

/** تحويل قيمة SQL إلى نص أو null */
function sqlText(v) {
  if (v === undefined || v === 'NULL' || v === null) return null
  return String(v)
}

function sqlNumber(v) {
  if (v === undefined || v === 'NULL' || v === null || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const roundTo = (v, d) => {
  const f = 10 ** d
  return Math.round((Number(v) + Number.EPSILON) * f) / f
}

/** تاريخ بصيغة DD/MM/YYYY أو YYYY-MM-DD أو YYYY/MM/DD → ISO */
function parseExpiry(raw) {
  const s = sqlText(raw)
  if (!s) return null
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s)
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  m = /^(\d{4})[/-](\d{2})[/-](\d{2})$/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  return null
}

// ------------------------------------------------------------------
// تحويل صف المصدر إلى صف قطاع Vexnar
// ------------------------------------------------------------------

const SOURCE_COLUMNS = [
  'id', 'legacy_code', 'name', 'barcode', 'expiration',
  'purchase_price', 'sale_price', 'package_units', 'package_price',
  'stock', 'unit', 'alert_threshold',
]

function mapProduct(raw) {
  const rec = {}
  SOURCE_COLUMNS.forEach((col, i) => {
    rec[col] = sqlText(raw[i])
  })

  const sourceId = Number(rec.id)
  const unitRaw = (rec.unit || 'unite').toLowerCase()
  const isKg = unitRaw === 'kg'

  let salePrice = roundTo(sqlNumber(rec.sale_price), 2)
  const purchasePrice = roundTo(Math.max(0, sqlNumber(rec.purchase_price)), 4)
  const anomalies = []
  if (!(salePrice > 0)) {
    salePrice = purchasePrice > 0 ? purchasePrice : 1
    anomalies.push(`sale_price كان ${sqlNumber(rec.sale_price)} → أصبح ${salePrice}`)
  }
  if (purchasePrice === 0) anomalies.push('purchase_price = 0 (تكلفة FIFO صفر)')

  const packageUnits = Number(rec.package_units) || 1
  const packagePrice = Number(rec.package_price) || 0
  let notes = `[SG:${sourceId}] استيراد SuperGest`
  if (packageUnits > 1) notes += ` | كرتونة: ${packageUnits}${packagePrice > 0 ? ` × ${packagePrice}` : ''}`

  const quantity = roundTo(Math.max(0, sqlNumber(rec.stock)), 3)

  return {
    sourceId,
    name: (rec.name || '').trim(),
    barcode: rec.barcode && rec.barcode !== 'NULL' ? rec.barcode : null,
    unit: isKg ? 'kg' : 'pcs',
    product_type: isKg ? 'weighted' : 'simple',
    purchase_price: purchasePrice,
    sale_price: salePrice,
    quantity,
    min_quantity: roundTo(Math.max(0, sqlNumber(rec.alert_threshold)), 3),
    expiry_date: parseExpiry(rec.expiration),
    notes,
    anomalies,
  }
}

// ------------------------------------------------------------------
// القراءة والتحليل
// ------------------------------------------------------------------

function loadSourceProducts(sourceDir) {
  const file = path.join(sourceDir, 'supergest_products.sql')
  if (!fs.existsSync(file)) throw new Error(`ملف المصدر غير موجود: ${file}`)
  const sql = fs.readFileSync(file, 'utf8')
  const rawRows = parseSqlInsertTuples(sql)

  if (rawRows.length === 0) throw new Error('لا توجد صفوف في ملف المصدر')

  // التحقق من عدد الأعمدة
  const bad = rawRows.filter((r) => r.length !== SOURCE_COLUMNS.length)
  if (bad.length > 0) {
    throw new Error(`صفوف بعدد أعمدة غير متوقع (${bad.length}) — الأول بـ${bad[0].length} عمود بدلاً من ${SOURCE_COLUMNS.length}`)
  }

  const skippedPlaceholder = []
  const rows = []
  const seenBarcodes = new Set()
  const dupBarcodes = []

  for (const raw of rawRows) {
    const mapped = mapProduct(raw)
    if (!mapped.name || mapped.name === 'Produit') {
      skippedPlaceholder.push({ sourceId: mapped.sourceId, name: mapped.name })
      continue
    }
    if (mapped.barcode) {
      if (seenBarcodes.has(mapped.barcode)) {
        dupBarcodes.push({ sourceId: mapped.sourceId, barcode: mapped.barcode })
        mapped.barcode = null
      }
      seenBarcodes.add(mapped.barcode)
    }
    rows.push(mapped)
  }

  return { rows, skippedPlaceholder, dupBarcodes }
}

// ------------------------------------------------------------------
// التخطيط (Dry-run / Execute)
// ------------------------------------------------------------------

async function buildPlan(conn, dbName, rows) {
  const [existingRows] = await conn.query(
    'SELECT id, name, barcode, notes FROM `' + dbName + '`.products',
    []
  )

  const barcodeMap = new Map()
  const markerMap = new Map()
  for (const p of existingRows) {
    if (p.barcode) barcodeMap.set(String(p.barcode), p)
    const m = MARKER_RE.exec(String(p.notes || ''))
    if (m) markerMap.set(Number(m[1]), p)
  }

  const plan = []
  for (const r of rows) {
    let status = 'insert'
    let reason = null
    let existingId = null

    if (markerMap.has(r.sourceId)) {
      status = 'skip'
      reason = 'already_imported'
      existingId = markerMap.get(r.sourceId).id
    } else if (r.barcode && barcodeMap.has(r.barcode)) {
      status = 'skip'
      reason = 'barcode_conflict'
      existingId = barcodeMap.get(r.barcode).id
    }
    plan.push({ ...r, status, reason, existingId })
  }

  return plan
}

function summarize(plan) {
  const inserted = plan.filter((p) => p.status === 'insert')
  const skipped = plan.filter((p) => p.status === 'skip')
  const stock = inserted.reduce((s, p) => s + p.quantity, 0)
  const stockKg = inserted.filter((p) => p.unit === 'kg').reduce((s, p) => s + p.quantity, 0)
  const zeroStock = inserted.filter((p) => p.quantity === 0)
  const noBarcode = inserted.filter((p) => !p.barcode)
  const withExpiry = inserted.filter((p) => p.expiry_date)
  const anomalies = inserted.filter((p) => p.anomalies.length > 0)

  const byReason = {}
  for (const s of skipped) byReason[s.reason] = (byReason[s.reason] || 0) + 1

  return {
    totalMapped: plan.length,
    toInsert: inserted.length,
    skipped: skipped.length,
    skippedByReason: byReason,
    totalStockUnits: roundTo(stock, 3),
    totalStockKg: roundTo(stockKg, 3),
    zeroStockCount: zeroStock.length,
    noBarcodeCount: noBarcode.length,
    withExpiryCount: withExpiry.length,
    anomalyCount: anomalies.length,
    batchCount: inserted.filter((p) => p.quantity > 0).length,
    movementCount: inserted.filter((p) => p.quantity > 0).length,
  }
}

function printTable(title, rows, cols) {
  if (rows.length === 0) return
  console.log('\n' + title)
  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)))
  console.log(cols.map((c, i) => c.padEnd(widths[i])).join('  '))
  console.log(cols.map((c, i) => '-'.repeat(widths[i])).join('  '))
  for (const r of rows) {
    console.log(cols.map((c, i) => String(r[c] ?? '').padEnd(widths[i])).join('  '))
  }
}

function writeReport(dir, report) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `import-supergest-report_${report.timestamp.replace(/[:.]/g, '-')}.json`)
  fs.writeFileSync(file, JSON.stringify(report, null, 2), 'utf8')
  return file
}

// ------------------------------------------------------------------
// التنفيذ
// ------------------------------------------------------------------

async function executeImport(conn, dbName, plan) {
  const inserted = plan.filter((p) => p.status === 'insert')

  await conn.beginTransaction()
  try {
    for (const p of inserted) {
      const [res] = await conn.query(
        'INSERT INTO `' + dbName + '`.products ' +
        '(name, barcode, category_id, unit, product_type, purchase_price, sale_price, pack_size, piece_price, quantity, min_quantity, expiry_date, notes) ' +
        'VALUES (?, ?, NULL, ?, ?, ?, ?, 1, NULL, 0, ?, ?, ?)',
        [p.name, p.barcode, p.unit, p.product_type, p.purchase_price, p.sale_price, p.min_quantity, p.expiry_date, p.notes]
      )
      const productId = res.insertId

      if (p.quantity > 0) {
        await conn.query(
          'INSERT INTO `' + dbName + '`.stock_batches (product_id, purchase_id, quantity, remaining_quantity, purchase_price, expiry_date) VALUES (?, NULL, ?, ?, ?, ?)',
          [productId, p.quantity, p.quantity, p.purchase_price, p.expiry_date]
        )
        await conn.query(
          'INSERT INTO `' + dbName + '`.stock_movements (product_id, type, quantity, direction, reference_type, notes) VALUES (?, ?, ?, ?, ?, ?)',
          [productId, 'adjustment', p.quantity, 'in', 'supergest_import', 'رصيد افتتاحي — SuperGest']
        )
        await conn.query(
          'UPDATE `' + dbName + '`.products SET quantity = ? WHERE id = ?',
          [p.quantity, productId]
        )
      }

      p.insertedId = productId
    }
    await conn.commit()
  } catch (err) {
    await conn.rollback()
    throw err
  }
}

// ------------------------------------------------------------------
// التحقق النهائي
// ------------------------------------------------------------------

async function verify(conn, dbName) {
  const sql = `
    SELECT
      (SELECT COUNT(*) FROM \`${dbName}\`.products WHERE deleted_at IS NULL) AS activeProducts,
      (SELECT COUNT(*) FROM \`${dbName}\`.products WHERE notes LIKE '[SG:%') AS importedProducts,
      (SELECT COALESCE(SUM(quantity), 0) FROM \`${dbName}\`.products) AS totalQuantity,
      (SELECT COUNT(*) FROM \`${dbName}\`.stock_batches) AS batches,
      (SELECT COUNT(*) FROM \`${dbName}\`.stock_movements WHERE reference_type = 'supergest_import') AS importMovements,
      (SELECT COALESCE(SUM(remaining_quantity * purchase_price), 0) FROM \`${dbName}\`.stock_batches) AS fifoValue
  `
  const [stats] = await conn.query(sql)
  return stats[0]
}

// ------------------------------------------------------------------
// main
// ------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*\*|^ \* ?/gm, ''))
    process.exit(0)
  }

  console.log('='.repeat(64))
  console.log('نقل المنتجات والمخزون من SuperGest إلى Vexnar')
  console.log(`الوضع: ${args.execute ? 'تنفيذ فعلي' : 'معاينة (Dry-run)'}`)
  console.log('='.repeat(64))

  const { rows, skippedPlaceholder, dupBarcodes } = loadSourceProducts(args.source)
  const dbCfg = resolveDbConfig(args)

  console.log(`المصدر: ${args.source}`)
  console.log(`الهدف : ${dbCfg.database} @ ${dbCfg.host}:${dbCfg.port}`)
  console.log(`صفوف قراءتها: ${rows.length}`)
  if (skippedPlaceholder.length > 0) console.log(`صفوف مستبعدة (placeholder): ${skippedPlaceholder.length}`)
  if (dupBarcodes.length > 0) console.log(`باركودات مكررة داخل المصدر: ${dupBarcodes.length}`)

  const conn = await mysql.createConnection(dbCfg)
  let report = null
  try {
    const plan = await buildPlan(conn, dbCfg.database, rows)
    const summary = summarize(plan)

    console.log('-'.repeat(64))
    console.log(`سيُستورد : ${summary.toInsert} منتج`)
    console.log(`سيُتجاوز : ${summary.skipped} ${summary.skipped > 0 ? JSON.stringify(summary.skippedByReason) : ''}`)
    console.log(`كمية جديدة: ${summary.totalStockUnits} وحدة (منها ${summary.totalStockKg} كغ)`)
    console.log(`دفعات افتتاحية: ${summary.batchCount} | حركات مخزون: ${summary.movementCount}`)
    console.log(`بدون باركود: ${summary.noBarcodeCount} | رصيد صفر: ${summary.zeroStockCount} | مع صلاحية: ${summary.withExpiryCount} | استثناءات: ${summary.anomalyCount}`)

    printTable(
      'عينة من المنتجات التي ستُضاف (أول 10):',
      plan.filter((p) => p.status === 'insert').slice(0, 10),
      ['sourceId', 'name', 'barcode', 'unit', 'quantity', 'sale_price', 'expiry_date']
    )
    printTable(
      'الصفوف التي ستُتجاهَل:',
      plan.filter((p) => p.status === 'skip'),
      ['sourceId', 'name', 'barcode', 'reason']
    )
    printTable(
      'الاستثناءات (أسعار):',
      plan.filter((p) => p.status === 'insert' && p.anomalies.length > 0).slice(0, 20),
      ['sourceId', 'name', 'anomalies']
    )

    report = {
      timestamp: new Date().toISOString(),
      mode: args.execute ? 'execute' : 'dry-run',
      source: args.source,
      database: dbCfg.database,
      summary,
      skippedPlaceholder,
      dupBarcodes,
      inserted: plan.filter((p) => p.status === 'insert').map((p) => ({
        sourceId: p.sourceId,
        name: p.name,
        barcode: p.barcode,
        unit: p.unit,
        quantity: p.quantity,
        sale_price: p.sale_price,
        purchase_price: p.purchase_price,
        expiry_date: p.expiry_date,
        notes: p.notes,
        insertedId: p.insertedId || null,
        status: p.status,
        anomalies: p.anomalies,
      })),
      skipped: plan.filter((p) => p.status === 'skip').map((p) => ({
        sourceId: p.sourceId, name: p.name, barcode: p.barcode, reason: p.reason, existingId: p.existingId,
      })),
    }

    if (args.execute) {
      if (summary.toInsert === 0) {
        console.log('\nلا توجد منتجات جديدة للاستيراد.')
      } else {
        console.log('\nجارٍ التنفيذ...')
        await executeImport(conn, dbCfg.database, plan)
        console.log(`تم إدراج ${summary.toInsert} منتج مع دفعات وحركات المخزون.`)
        const v = await verify(conn, dbCfg.database)
        console.log('-'.repeat(64))
        console.log('التحقق النهائي:')
        console.log(`  منتجات نشطة      : ${v.activeProducts}`)
        console.log(`  منتجات مستوردة   : ${v.importedProducts}`)
        console.log(`  إجمالي الكمية    : ${v.totalQuantity}`)
        console.log(`  دفعات المخزون    : ${v.batches}`)
        console.log(`  حركات الاستيراد  : ${v.importMovements}`)
        console.log(`  قيمة FIFO        : ${v.fifoValue}`)
        report.verification = v
      }
    } else {
      console.log('\n[معاينة] لم تُكتب أي بيانات. شغّل --execute لتنفيذ الاستيراد.')
    }
  } finally {
    await conn.end()
  }

  const reportPath = writeReport(path.join(ROOT, 'logs'), report)
  console.log(`\nتقرير محفوظ: ${reportPath}`)
}

main().catch((err) => {
  console.error('\nفشل النقل:', err instanceof Error ? err.message : err)
  process.exit(1)
})
