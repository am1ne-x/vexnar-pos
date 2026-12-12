/**
 * Reset Business Data for Vexnar
 * ---------------------------------------------------------------
 * يحذف كل البيانات التشغيلية ويُرجع البرنامج إلى حالة البداية:
 *   المنتجات، المخزون (الدفعات/الحركات/التسويات/الجرد)، المبيعات،
 *   المشتريات، الأرباح، المرتجعات، دفعات الزبائن والموردين،
 *   الموردين، الزبائن، المصاريف، الأقسام، التنبيهات، وسجل التدقيق.
 *
 * يُبقي على:
 *   - حساب المدير (users) وكلمة المرور
 *   - إعدادات المتجر والطباعة (settings)
 *   - فئات المصاريف الافتراضية (expense_categories)
 *   - سجل النسخ الاحتياطي (backups_log)
 *   - هيكل قاعدة البيانات و knex_migrations و app_guards
 *
 * بعد الحذف:
 *   - يُعاد إنشاء الزبون الافتراضي «زبون عام» (id=1) المطلوب لكل فاتورة بيع
 *   - يُصفَّر عدّاد أرقام الفواتير (بيع/شراء) ليبدأ من 00001
 *
 * الاستخدام:
 *   node scripts/reset-business-data.js          # يسأل للتأكيد
 *   node scripts/reset-business-data.js --yes    # تنفيذ مباشر
 *
 * ⚠️ العملية نهائية. خُذ نسخة احتياطية أولاً: npm run backup:once
 */

const path = require('path')
const readline = require('readline')

try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') })
} catch {
  /* dotenv اختياري */
}

const mysql = require('mysql2/promise')

const args = process.argv.slice(2)
const skipConfirm = args.includes('--yes') || args.includes('--force')
const showHelp = args.includes('--help') || args.includes('-h')

if (showHelp) {
  console.log(`
Reset Business Data for Vexnar

Usage:
  node scripts/reset-business-data.js [--yes]

Options:
  --yes, --force   تنفيذ الحذف بدون سؤال تأكيد
  --help, -h       عرض هذه المساعدة
`)
  process.exit(0)
}

function readSettingsFile() {
  try {
    const fs = require('fs')
    const p = path.join(__dirname, '..', 'settings.json')
    if (!fs.existsSync(p)) return {}
    return JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {
    return {}
  }
}

/** نفس أولوية الاتصال في src/server/db/knexfile.ts: ENV > settings.json > افتراضي */
function getConnection() {
  const s = readSettingsFile()
  return {
    host: process.env.DB_HOST || s.dbHost || '127.0.0.1',
    port: Number(process.env.DB_PORT || s.dbPort || 3306),
    user: process.env.DB_USER || s.dbUser || 'root',
    password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : s.dbPassword || '',
    database: process.env.DB_NAME || s.dbName || 'cosmetic_store',
  }
}

/**
 * الجداول التشغيلية بالترتيب الآمن (الأبناء قبل الآباء).
 * TRUNCATE مع تعطيل فحص المفاتيح الأجنبية يُصفّر AUTO_INCREMENT أيضاً.
 */
const TABLES = [
  // المبيعات والمرتجعات والدفعات
  'held_sale_items',
  'held_sales',
  'return_items',
  'returns',
  'customer_payments',
  'sale_items',
  'sales',
  // المشتريات ودفعات الموردين
  'supplier_payments',
  'purchase_items',
  'purchases',
  // المخزون
  'stock_adjustments',
  'stock_movements',
  'stock_batches',
  'product_barcodes',
  'inventory_count_items',
  'inventory_counts',
  // المنتجات والجهات
  'products',
  'suppliers',
  'customers',
  'categories',
  // المصاريف والتنبيهات والسجل
  'expenses',
  'notifications',
  'audit_logs',
  'devices',
]

async function countRows(conn, table) {
  const [rows] = await conn.query(`SELECT COUNT(*) AS c FROM \`${table}\``)
  return Number(rows[0].c || 0)
}

async function confirm(message) {
  if (skipConfirm) return true
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(`${message} (y/n): `, (answer) => {
      rl.close()
      resolve(answer.trim().toLowerCase() === 'y')
    })
  })
}

async function main() {
  const conn = getConnection()

  console.log('[ResetData] Vexnar - تصفير البيانات التشغيلية')
  console.log('[ResetData] ========================================')
  console.log(`[ResetData] Host: ${conn.host}:${conn.port}`)
  console.log(`[ResetData] Database: ${conn.database}`)
  console.log(`[ResetData] User: ${conn.user}`)
  console.log('')

  const db = await mysql.createConnection({ ...conn, multipleStatements: false, dateStrings: true })

  try {
    console.log('[ResetData] الوضع الحالي:')
    const before = {}
    for (const table of TABLES) {
      try {
        before[table] = await countRows(db, table)
        console.log(`  ${String(before[table]).padStart(8)}  ${table}`)
      } catch (err) {
        console.log(`  ${'—'.padStart(8)}  ${table} (غير موجود — سيُتجاهل)`)
      }
    }
    console.log('')

    const ok = await confirm(
      '⚠️ سيتم حذف كل المنتجات والمخزون والفواتير والأرباح نهائياً. هل أنت متأكد؟'
    )
    if (!ok) {
      console.log('[ResetData] أُلغيت العملية.')
      process.exit(0)
    }

    console.log('[ResetData] جارٍ الحذف…')

    // تعطيل فحص المفاتيح الأجنبية يسمح بـ TRUNCATE بغض النظر عن ترتيب الاعتماديات
    await db.query('SET FOREIGN_KEY_CHECKS = 0')
    try {
      for (const table of TABLES) {
        try {
          await db.query(`TRUNCATE TABLE \`${table}\``)
          console.log(`  حُذف: ${table}`)
        } catch (err) {
          if (err && err.code === 'ER_NO_SUCH_TABLE') {
            console.log(`  تُجوهل (غير موجود): ${table}`)
          } else {
            throw err
          }
        }
      }
    } finally {
      await db.query('SET FOREIGN_KEY_CHECKS = 1')
    }

    // الزبون الافتراضي المطلوب في كل فاتورة بيع
    await db.query(
      'INSERT INTO `customers` (`id`, `name`, `phone`, `address`, `debt`) VALUES (1, ?, NULL, NULL, 0)',
      ['زبون عام']
    )
    console.log('  أُعيد إنشاء الزبون الافتراضي: زبون عام (id=1)')

    // تصفير عدّاد الفواتير ليبدأ الترقيم من 00001
    const year = new Date().getFullYear()
    for (const type of ['sale', 'purchase']) {
      const [rows] = await db.query('SELECT id FROM `invoice_counter` WHERE `type` = ? LIMIT 1', [type])
      if (rows.length > 0) {
        await db.query('UPDATE `invoice_counter` SET `next_val` = 1, `year` = ? WHERE `type` = ?', [year, type])
      } else {
        await db.query('INSERT INTO `invoice_counter` (`type`, `next_val`, `year`) VALUES (?, 1, ?)', [type, year])
      }
    }
    console.log(`  صُفِّر عدّاد الفواتير (sale/purchase) للسنة ${year}`)

    // التحقق النهائي
    console.log('')
    console.log('[ResetData] الوضع بعد التصفير:')
    for (const table of TABLES) {
      try {
        const c = await countRows(db, table)
        console.log(`  ${String(c).padStart(8)}  ${table}`)
      } catch {
        /* غير موجود */
      }
    }
    const [users] = await db.query('SELECT COUNT(*) AS c FROM `users`')
    const [settings] = await db.query('SELECT COUNT(*) AS c FROM `settings`')
    const [customers] = await db.query('SELECT COUNT(*) AS c FROM `customers`')
    console.log('')
    console.log(`[ResetData] المستخدمون المحفوظون: ${users[0].c}`)
    console.log(`[ResetData] الإعدادات المحفوظة: ${settings[0].c}`)
    console.log(`[ResetData] الزبائن بعد التصفير: ${customers[0].c} (الزبون العام فقط)`)
    console.log('[ResetData] ✅ اكتمل التصفير — البرنامج جاهز للبدء من الصفر.')
  } finally {
    await db.end().catch(() => {})
  }
}

main().catch((err) => {
  console.error('[ResetData] ❌ فشل التصفير:', err instanceof Error ? err.message : err)
  process.exit(1)
})
