/**
 * منسّق «الاستيراد التلقائي من برنامج المحل القديم» عند أول تشغيل لـVexnar.
 *
 * المسار:
 *   prepareLegacyImportGate() — قبل تحميل الواجهة: يتأكد أن التثبيت جديد وقاعدة
 *     Vexnar فارغة من المنتجات (وإلا يكتب علامة الانتهاء ويمضي).
 *   startLegacyImport() — بعد تحميل شاشة التقدّم: كشف القواعد، قراءة MySQL/SQLite،
 *     التحويل إلى منتجات Vexnar، نسخة أمان، إدخال في معاملة، تقرير، ثم علامة انتهاء.
 *   حالات استثنائية: قاعدة محمية/مشفّرة → نافذة كلمة سر + مسار Excel/CSV.
 *
 * لا تُعدَّل قاعدة المحل القديمة، والنسخ المؤقتة تُحذف بعد الاستيراد.
 */
import { randomBytes } from 'crypto'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { BrowserWindow, dialog } from 'electron'
import type {
  LegacyImportFileResult,
  LegacyImportPasswordResult,
  LegacyImportState,
  LegacyStockRefreshResult,
} from '../../common/legacyImport'
import {
  LEGACY_IMPORT_CATEGORY,
  buildNormalizedProducts,
  planStockRefill,
  rankProductTables,
  type ProductTableMapping,
  type ProductNormalizationResult,
} from '../../common/utils/legacyProductMap'
import { selectCandidates, runDetection, type DiscoveryResult, type LockedCandidate } from './detect'
import type { DumpOutcome } from './mysqlSource'
import { loadMysqlAdminConfig } from './mysqlAdmin'
import {
  LEGACY_RULES_VERSION,
  decideLegacyImportGate,
  ensureDir,
  needsLegacyImportUpgrade,
  newRunId,
  readMarker,
  removeDirSafe,
  reportsDir,
  backupsDir,
  workRoot,
  writeMarker,
  type LegacyMarker,
} from './paths'
import { findMysqlBin, legacyScriptsDir } from './shell'

let state: LegacyImportState = { phase: 'idle' }
let running = false
let pendingLocked: LockedCandidate[] = []
let runReport: Record<string, unknown> | null = null
let runId = ''
let lastClientBins: string[] = []

function broadcast(next: LegacyImportState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('legacy-import:changed', next)
    } catch {
      /* ignore */
    }
  }
}

function setState(patch: Partial<LegacyImportState>): void {
  state = { ...state, ...patch, updatedAt: new Date().toISOString() }
  broadcast(state)
}

export function getLegacyImportState(): LegacyImportState {
  return state
}

function firstRow<T>(res: unknown): T | undefined {
  if (!Array.isArray(res) || res.length === 0) return undefined
  const head: unknown = res[0]
  return (Array.isArray(head) ? head[0] : head) as T | undefined
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function writeJsonReport(name: string, data: unknown): string {
  const dir = ensureDir(reportsDir())
  const file = join(dir, name)
  try {
    writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
  } catch {
    /* ignore */
  }
  return file
}

function currentRunId(): string {
  if (!runId) runId = newRunId()
  return runId
}

async function loadDbConfig(): Promise<{ host: string; port: number; user: string; password: string; database: string } | null> {
  try {
    const mod = await import('../../server/db/knexfile')
    const cfg = mod.getEffectiveDbConfig()
    if (!cfg.host || !cfg.database) return null
    return cfg
  } catch {
    return null
  }
}

async function getVexnarIdentity(): Promise<{ dataDir: string; installDir: string; appDataDir: string; programDataDir: string }> {
  let dataDir = ''
  try {
    const { getDb } = await import('../../server/db/connection')
    const row = firstRow<{ d?: string }>(await getDb().raw('SELECT @@datadir AS d'))
    dataDir = String(row?.d || '')
  } catch {
    /* ignore */
  }
  const local = process.env.LOCALAPPDATA || ''
  const appdata = process.env.APPDATA || ''
  const programdata = process.env.ProgramData || 'C:\\ProgramData'
  return {
    dataDir,
    installDir: local ? join(local, 'Vexnar') : '',
    appDataDir: appdata ? join(appdata, 'Vexnar') : '',
    programDataDir: join(programdata, 'Vexnar'),
  }
}

function readImportWindow(marker: LegacyMarker): { fromMs?: number; toMs: number } | null {
  const markerMs = Date.parse(marker.at)
  if (!Number.isFinite(markerMs)) return null
  let fromMs: number | undefined
  let finishedMs: number | undefined
  if (marker.reportPath && existsSync(marker.reportPath)) {
    try {
      const report = JSON.parse(readFileSync(marker.reportPath, 'utf8')) as { startedAt?: unknown; finishedAt?: unknown }
      const start = Date.parse(String(report.startedAt || ''))
      if (Number.isFinite(start)) fromMs = start
      const finish = Date.parse(String(report.finishedAt || ''))
      if (Number.isFinite(finish)) finishedMs = finish
    } catch {
      /* تقرير مفقود أو تالف — نكتفي بوقت انتهاء الاستيراد */
    }
  }
  return { fromMs, toMs: Math.max(markerMs, finishedMs ?? markerMs) }
}

/**
 * تعديل لمرة واحدة للمنتجات التي استوردتها النسخة السابقة (1.0.2):
 * نقلها إلى عائلة Parfum Extrait وحذف الصفر من سعر الشراء وسعر البيع.
 */
async function applyLegacyUpgradeRules(marker: LegacyMarker): Promise<void> {
  const window = readImportWindow(marker)
  if (!window) throw new Error('تعذّر تحديد وقت الاستيراد السابق')

  let backupPath: string | null = null
  let backupError: string | undefined
  const cfg = await loadDbConfig()
  const adminCfg = cfg ? loadMysqlAdminConfig(cfg) : null
  const mysqlBin = findMysqlBin(lastClientBins)
  if (cfg && mysqlBin) {
    try {
      const backupCfg = adminCfg
        ? { host: adminCfg.host, port: adminCfg.port, user: adminCfg.user, password: adminCfg.password, database: cfg.database }
        : cfg
      const { backupVexnarDatabase } = await import('./dbImport')
      backupPath = await backupVexnarDatabase(backupCfg, backupsDir(), mysqlBin)
    } catch (err) {
      backupError = errorText(err)
      console.warn('[LegacyImport] تعذر أخذ نسخة أمان قبل تعديل الأسعار:', backupError)
    }
  } else {
    backupError = 'أدوات MySQL غير متوفرة لأخذ نسخة أمان'
  }

  const { getDb } = await import('../../server/db/connection')
  const { upgradeLegacyImportedProducts } = await import('./dbImport')
  const result = await upgradeLegacyImportedProducts(getDb() as never, window, LEGACY_IMPORT_CATEGORY)
  const reportPath = writeJsonReport(`upgrade-rules-${currentRunId()}.json`, {
    at: new Date().toISOString(),
    markerSource: marker.source,
    markerAt: marker.at,
    window,
    backupPath,
    backupError,
    result,
  })
  writeMarker({
    status: marker.status,
    at: marker.at,
    source: marker.source,
    products: marker.products,
    skipped: marker.skipped,
    reportPath: marker.reportPath,
    error: marker.error,
    rulesVersion: LEGACY_RULES_VERSION,
  })
  console.log(
    `[LegacyImport] طُبّقت قواعد الاستيراد على ${result.productsUpdated} منتجًا مستوردًا سابقًا (${LEGACY_IMPORT_CATEGORY}) — ${reportPath}`
  )
}

/**
 * يُستدعى قبل تحميل الواجهة (وشاشة الإقلاع ظاهرة). يعيد true إذا يجب تشغيل الاستيراد.
 * على التثبيت العادي بعد أول مرة: قراءة ملف العلامة فقط (سريع جدًا)، مع ترقية
 * لمرة واحدة للمنتجات المستوردة سابقًا في النسخة القديمة.
 */
export async function prepareLegacyImportGate(opts: { clientMode: boolean; trialBuild: boolean }): Promise<boolean> {
  try {
    state = { phase: 'idle' }
    const disabled = process.env.VEXNAR_LEGACY_IMPORT === '0'
    if (opts.clientMode || opts.trialBuild || disabled) return false
    const marker = readMarker()
    const needsUpgrade = needsLegacyImportUpgrade(marker)
    if (marker && marker.status !== 'failed' && !needsUpgrade) return false

    let productCount: number | null = null
    const { getDb } = await import('../../server/db/connection')
    for (let attempt = 0; attempt < 24; attempt++) {
      try {
        const row = (await getDb()('products').count({ c: '*' }).first()) as { c?: number | string } | undefined
        productCount = Number(row?.c ?? 0)
        break
      } catch {
        if (attempt < 23) await sleep(500)
      }
    }
    if (needsUpgrade && marker) {
      try {
        await applyLegacyUpgradeRules(marker)
      } catch (err) {
        console.warn('[LegacyImport] تعذّر تطبيق قواعد الاستيراد على المنتجات السابقة:', errorText(err))
      }
      return false
    }
    const decision = decideLegacyImportGate({
      clientMode: opts.clientMode,
      trialBuild: opts.trialBuild,
      disabled,
      marker,
      productCount,
    })
    if (decision === 'skip') {
      if (productCount === null) console.warn('[LegacyImport] قاعدة Vexnar غير جاهزة؛ يُتخطى فحص أول تشغيل هذه المرة')
      return false
    }
    if (decision === 'mark-existing') {
      writeMarker({ status: 'skipped-existing-data' })
      console.log('[LegacyImport] قاعدة Vexnar تحتوي منتجات مسبقًا — لا استيراد تلقائي')
      return false
    }
    runId = newRunId()
    runReport = null
    setState({
      phase: 'scanning',
      step: 'البحث عن قاعدة بيانات المحل على هذا الحاسوب...',
      error: undefined,
      reportPath: undefined,
      counts: undefined,
      sourceName: undefined,
    })
    return true
  } catch (err) {
    console.warn('[LegacyImport] prepare failed:', errorText(err))
    return false
  }
}

interface RunAttempt {
  source: string
  mapping?: string
  rows: number
  products: number
  skipped: number
  warnings?: ProductNormalizationResult['warnings']
  error?: string
  mappingInfo?: Partial<ProductTableMapping>
  updated?: number
  alreadyHadStock?: number
  unmatched?: number
  stockUnitsAdded?: number
}

interface ImportSuccessMeta {
  source: string
  report: {
    startedAt: string
    finishedAt?: string
    detectionSummary?: Record<string, unknown>
    attempts: RunAttempt[]
    result?: Record<string, unknown>
    warnings?: string[]
  }
  mapping?: Partial<ProductTableMapping>
}

interface ImportRowsResult {
  ok: boolean
  imported?: number
  skipped?: number
  reportPath?: string
  error?: string
}

async function importRows(
  rows: Array<Record<string, unknown>>,
  meta: ImportSuccessMeta,
  gateMode: boolean,
  applyLegacyDbRules = false
): Promise<ImportRowsResult> {
  const { getDb } = await import('../../server/db/connection')
  const { importProductsIntoVexnar, backupVexnarDatabase } = await import('./dbImport')
  const db = getDb()

  const hasStockKey = rows.some((row) => Object.prototype.hasOwnProperty.call(row, 'stock'))
  const stockSource =
    meta.mapping?.fields?.stock
      ? { kind: 'column', column: meta.mapping.fields.stock }
      : meta.mapping?.stockJoin
        ? {
            kind: 'table',
            table: meta.mapping.stockJoin.table,
            quantity: meta.mapping.stockJoin.quantity,
            link: meta.mapping.stockJoin.productId,
            linkField: meta.mapping.stockJoin.linkField ?? 'id',
          }
        : hasStockKey
          ? { kind: 'column', column: 'stock' }
          : null

  if (!stockSource && (meta.mapping || gateMode)) {
    const message =
      'لم يُعثر على كمية المخزون في البرنامج القديم (لا عمود كمية في المنتجات ولا جدول مخزون مرتبط). لم يُنقل أي منتج حتى لا تُستورد الكميات صفرًا؛ راجع البرنامج القديم أو استورد ملف Excel/CSV يحتوي عمودًا للكمية.'
    meta.report.attempts.push({
      source: meta.source,
      mapping: meta.mapping?.table,
      rows: rows.length,
      products: 0,
      skipped: 0,
      error: message,
      mappingInfo: meta.mapping,
    })
    return { ok: false, error: message }
  }

  let existingBarcodes: string[] = []
  let existingInternal: string[] = []
  try {
    const b = (await db('products').whereNotNull('barcode').select('barcode')) as Array<{ barcode: string }>
    const i = (await db('products').whereNotNull('internal_code').select('internal_code')) as Array<{ internal_code: string }>
    existingBarcodes = b.map((r) => String(r.barcode))
    existingInternal = i.map((r) => String(r.internal_code))
  } catch {
    /* قاعدة فارغة أو تعذرت القراءة — التكرار يُعالج داخل المعاملة أيضًا */
  }
  const normalized = buildNormalizedProducts(rows, {
    existingBarcodes,
    existingInternalCodes: existingInternal,
    stripTrailingZeroPrices: applyLegacyDbRules,
    forceCategoryName: applyLegacyDbRules ? LEGACY_IMPORT_CATEGORY : null,
  })
  const attempt: RunAttempt = {
    source: meta.source,
    mapping: meta.mapping?.table,
    rows: rows.length,
    products: normalized.products.length,
    skipped: normalized.skippedTotal,
    warnings: normalized.warnings,
    mappingInfo: meta.mapping,
  }
  meta.report.attempts.push(attempt)
  if (normalized.products.length === 0) {
    attempt.error = normalized.skipped[0]?.reason || 'لا صفوف صالحة'
    return { ok: false, error: attempt.error }
  }

  if (gateMode) setState({ phase: 'importing', step: 'إدخال المنتجات والمخزون في Vexnar...', sourceName: meta.source })

  const cfg = await loadDbConfig()
  const adminCfg = cfg ? loadMysqlAdminConfig(cfg) : null
  const mysqlBin = findMysqlBin(lastClientBins)
  let backupPath: string | null = null
  let backupError: string | undefined
  if (cfg && mysqlBin) {
    try {
      const backupCfg = adminCfg
        ? {
            host: adminCfg.host,
            port: adminCfg.port,
            user: adminCfg.user,
            password: adminCfg.password,
            database: cfg.database,
          }
        : cfg
      backupPath = await backupVexnarDatabase(backupCfg, backupsDir(), mysqlBin)
    } catch (err) {
      backupError = errorText(err)
      console.warn('[LegacyImport] تعذر أخذ نسخة أمان:', backupError)
    }
  } else {
    backupError = 'أدوات MySQL غير متوفرة لأخذ نسخة أمان'
  }

  const result = await importProductsIntoVexnar(db as never, normalized.products)

  const reportData = {
    ...meta.report,
    finishedAt: new Date().toISOString(),
    source: meta.source,
    stats: {
      productsRead: rows.length,
      imported: result.imported,
      skipped: normalized.skippedTotal,
      categoriesCreated: result.categoriesCreated,
      stockUnits: result.stockUnits,
      skippedBarcodes: result.skippedBarcodes,
      skippedInternalCodes: result.skippedInternalCodes,
    },
    verification: result.verification,
    stockSource,
    backupPath,
    backupError,
    legacyRules: applyLegacyDbRules
      ? { category: LEGACY_IMPORT_CATEGORY, stripTrailingZeroPrices: true }
      : undefined,
    warnings: normalized.warnings,
    skippedDetails: normalized.skipped,
  }
  const reportPath = writeJsonReport(`import-${currentRunId()}.json`, reportData)
  runReport = reportData
  if (gateMode) {
    writeMarker({
      status: 'imported',
      source: meta.source,
      products: result.imported,
      skipped: normalized.skippedTotal,
      reportPath,
      rulesVersion: applyLegacyDbRules ? LEGACY_RULES_VERSION : undefined,
    })
    setState({
      phase: 'done',
      step: undefined,
      error: undefined,
      sourceName: meta.source,
      reportPath,
      counts: {
        products: result.imported,
        skipped: normalized.skippedTotal,
        categories: result.categoriesCreated,
        stockUnits: result.stockUnits,
      },
    })
  }
  console.log(
    `[LegacyImport] تم استيراد ${result.imported} منتجًا من ${meta.source} (متجاهل ${normalized.skippedTotal}) — ${reportPath}`
  )
  return {
    ok: true,
    imported: result.imported,
    skipped: normalized.skippedTotal,
    reportPath,
  }
}

function baseReport(): ImportSuccessMeta['report'] {
  return { startedAt: new Date().toISOString(), attempts: [], warnings: [] }
}

type LegacyRowsConsumer = (
  rows: Array<Record<string, unknown>>,
  meta: ImportSuccessMeta
) => Promise<{ ok: boolean; error?: string }>

async function tryMysqlSources(
  discovery: DiscoveryResult,
  report: ImportSuccessMeta['report'],
  runRoot: string,
  consume: LegacyRowsConsumer,
  gateMode = true
): Promise<boolean> {
  const { primaryDumpFiles, restoreDumpFile, readSourceTables, fetchMappedProductRows, dropTempSchema } =
    await import('./mysqlSource')
  const cfg = await loadDbConfig()
  // القاعدة المؤقتة تحتاج صلاحية إنشاء قاعدة (root)؛ مستخدم التطبيق محصور في قاعدة Vexnar.
  const adminCfg = cfg ? loadMysqlAdminConfig(cfg) ?? cfg : null
  const mysqlBin = findMysqlBin(discovery.clientBins) || findMysqlBin([])
  if (!cfg || !adminCfg || !mysqlBin) {
    report.warnings?.push('أدوات MySQL غير متوفرة لقراءة قاعدة المحل')
    return false
  }
  for (let i = 0; i < discovery.mysql.length; i++) {
    const cand = discovery.mysql[i]
    if (gateMode) setState({ phase: 'scanning', step: `قراءة قاعدة بيانات MySQL (${cand.label})...`, sourceName: cand.label })
    const outRoot = join(runRoot, `mysql-${i}`)
    let outcome: DumpOutcome
    try {
      const { dumpMysqlCandidate } = await import('./mysqlSource')
      // لأدوات السحب نفضّل أدوات خادم المحل القديم نفسه (توافق أفضل مع إصداره)
      const legacyBin = cand.exe ? dirname(cand.exe) : ''
      const dumpBin =
        legacyBin && existsSync(join(legacyBin, 'mysqldump.exe')) && existsSync(join(legacyBin, 'mysql.exe'))
          ? legacyBin
          : mysqlBin
      outcome = await dumpMysqlCandidate(cand, { outRoot, mysqlBin: dumpBin })
    } catch (err) {
      outcome = { ok: false, error: errorText(err) }
    }
    if (!outcome.ok || !outcome.manifest || !outcome.dumpDir) {
      report.attempts.push({
        source: `MySQL: ${cand.label}`,
        rows: 0,
        products: 0,
        skipped: 0,
        error: outcome.error || 'فشل السحب',
      })
      removeDirSafe(outRoot)
      continue
    }
    try {
      const files = primaryDumpFiles(outcome.manifest)
      for (const f of files) {
        const gzPath = join(outcome.dumpDir, f.name)
        if (!existsSync(gzPath)) continue
        const schema = `vexnar_legacy_${randomBytes(4).toString('hex')}`
        try {
          if (gateMode) setState({ phase: 'importing', step: `تحليل جداول ${f.database}...`, sourceName: f.database })
          await restoreDumpFile(gzPath, schema, adminCfg, mysqlBin)
          const tables = await readSourceTables(adminCfg, schema)
          const ranked = rankProductTables(tables)
          if (!ranked.length) {
            report.attempts.push({
              source: `MySQL: ${cand.label} / ${f.database}`,
              rows: 0,
              products: 0,
              skipped: 0,
              error: 'لم أجد جدول منتجات واضحًا',
            })
            continue
          }
          for (const mapping of ranked.slice(0, 5)) {
            if (!mapping.fields.stock && !mapping.stockJoin) {
              report.attempts.push({
                source: `MySQL: ${cand.label} / ${f.database}`,
                mapping: mapping.table,
                rows: 0,
                products: 0,
                skipped: 0,
                error: 'لم أجد عمود كمية المخزون ولا جدول مخزون مرتبطًا بجدول المنتجات',
                mappingInfo: mapping,
              })
              continue
            }
            const rows = await fetchMappedProductRows(adminCfg, schema, mapping)
            const attemptResult = await consume(rows, {
              source: `MySQL — ${f.database} (${cand.label})`,
              report,
              mapping,
            })
            if (attemptResult.ok) return true
          }
        } catch (err) {
          report.attempts.push({
            source: `MySQL: ${cand.label} / ${f.database}`,
            rows: 0,
            products: 0,
            skipped: 0,
            error: errorText(err),
          })
        } finally {
          await dropTempSchema(adminCfg, schema)
        }
      }
    } finally {
      removeDirSafe(outRoot)
    }
  }
  return false
}

async function trySqliteSources(
  discovery: DiscoveryResult,
  report: ImportSuccessMeta['report'],
  lockedOut: LockedCandidate[],
  consume: LegacyRowsConsumer,
  gateMode = true
): Promise<boolean> {
  const { openSqliteSource, closeSqliteSource, fetchSqliteRows } = await import('./sqliteSource')
  for (const cand of discovery.sqlite) {
    if (gateMode) setState({ phase: 'scanning', step: `قراءة قاعدة ${cand.label}...`, sourceName: cand.label })
    const opened = await openSqliteSource(cand.path)
    if (!opened.ok || !opened.tables || !opened.db) {
      report.attempts.push({
        source: `SQLite: ${cand.label}`,
        rows: 0,
        products: 0,
        skipped: 0,
        error: opened.encrypted ? 'ملف مشفّر/غير SQLite عادي' : opened.error || 'تعذر الفتح',
      })
      if (opened.encrypted && cand.keywordScore > 0) {
        lockedOut.push({ label: cand.label, path: cand.path, kind: 'sqlite-encrypted', keywordScore: cand.keywordScore })
      }
      continue
    }
    try {
      const ranked = rankProductTables(opened.tables)
      if (!ranked.length) {
        report.attempts.push({
          source: `SQLite: ${cand.label}`,
          rows: 0,
          products: 0,
          skipped: 0,
          error: 'لم أجد جدول منتجات واضحًا',
        })
        continue
      }
      for (const mapping of ranked.slice(0, 3)) {
        try {
          const rows = fetchSqliteRows(opened.db, mapping)
          const attemptResult = await consume(rows, {
            source: `SQLite — ${cand.label}`,
            report,
            mapping,
          })
          if (attemptResult.ok) return true
        } catch (err) {
          report.attempts.push({
            source: `SQLite: ${cand.label}`,
            rows: 0,
            products: 0,
            skipped: 0,
            error: errorText(err),
          })
        }
      }
    } finally {
      closeSqliteSource(opened.db)
    }
  }
  return false
}

/** ينهي المحاولة بحالة فشل قابلة لإعادة المحاولة (لا تفتح الواجهة فارغة). */
function finishFailed(report: ImportSuccessMeta['report'], message: string): void {
  report.finishedAt = new Date().toISOString()
  const reportPath = writeJsonReport(`run-${currentRunId()}.json`, report)
  writeMarker({ status: 'failed', reportPath, error: message })
  setState({ phase: 'failed', step: undefined, reportPath, error: message })
}

/** يبدأ البحث والاستيراد بعد تحميل شاشة التقدّم. */
export async function startLegacyImport(): Promise<void> {
  if (running) return
  running = true
  const runRoot = join(workRoot(), currentRunId())
  ensureDir(runRoot)
  const report = baseReport()

  try {
    const rawDetection = await runDetection(20)
    const identity = await getVexnarIdentity()
    const discovery = selectCandidates(rawDetection, {
      excludeDataDirs: identity.dataDir ? [identity.dataDir] : [],
      excludePrefixes: [identity.installDir, identity.appDataDir, identity.programDataDir].filter(Boolean),
    })
    lastClientBins = discovery.clientBins
    report.detectionSummary = {
      mysqlTargets: discovery.mysql.map((m) => ({ label: m.label, dataDir: m.dataDir, port: m.port, running: m.running })),
      sqliteCandidates: discovery.sqlite.map((s) => ({ path: s.path, label: s.label, bytes: s.bytes })),
      locked: discovery.locked.map((l) => ({ path: l.path, kind: l.kind, label: l.label })),
      unsupportedServices: discovery.unsupportedServices,
      warnings: discovery.warnings,
    }
    writeJsonReport(`detect-${currentRunId()}.json`, rawDetection ?? { ok: false })

    if (!rawDetection) {
      report.warnings?.push('تعذر تشغيل كاشف قواعد البيانات')
      finishFailed(
        report,
        'تعذّر تشغيل أداة البحث عن قاعدة بيانات البرنامج القديم. أعد المحاولة أو استورد ملف Excel/CSV.'
      )
      return
    }

    const gateImporter: LegacyRowsConsumer = (rows, meta) => importRows(rows, meta, true, true)

    // 1) MySQL/MariaDB
    if (await tryMysqlSources(discovery, report, runRoot, gateImporter)) return
    // 2) SQLite
    const locked = [...discovery.locked]
    if (await trySqliteSources(discovery, report, locked, gateImporter)) return

    // 3) لم يُستورد شيء: هل توجد قاعدة محمية/مشفّرة أو محرك غير مدعوم؟
    if (locked.length > 0) {
      pendingLocked = locked
      setState({
        phase: 'needs-password',
        lockedKind: locked[0].kind,
        sourceName: locked[0].label,
        step:
          locked[0].kind === 'access'
            ? 'توجد قاعدة بيانات Access محمية. أدخل كلمة السر أو استورد ملف Excel/CSV.'
            : 'توجد قاعدة بيانات مشفّرة. أدخل كلمة السر أو استورد ملف Excel/CSV.',
      })
      return
    }
    if (discovery.unsupportedServices.length > 0) {
      const svc = discovery.unsupportedServices[0]
      pendingLocked = []
      setState({
        phase: 'needs-file',
        lockedKind: svc.kind === 'firebird' ? 'firebird' : 'sqlserver',
        sourceName: svc.name,
        step: 'وُجدت قاعدة بيانات برنامج قديم لا تُقرأ تلقائيًا. صدّر المنتجات إلى Excel/CSV ثم اختر الملف.',
      })
      return
    }
    if (discovery.mysql.length === 0 && discovery.sqlite.length === 0 && locked.length === 0) {
      report.warnings?.push('لم تُوجد قاعدة بيانات محل قديم على هذا الحاسوب')
      report.finishedAt = new Date().toISOString()
      const reportPath = writeJsonReport(`run-${currentRunId()}.json`, report)
      writeMarker({ status: 'none-found', reportPath })
      setState({ phase: 'done', step: undefined, reportPath })
      return
    }
    // توجد مصادر لكن لم تُستورد منتجات منها
    const stockMissing = report.attempts.some((a) => a.error?.includes('كمية المخزون'))
    finishFailed(
      report,
      stockMissing
        ? 'وُجدت منتجات في البرنامج القديم لكن لم نجد كميات المخزون (لا عمود كمية في المنتجات ولا جدول مخزون مرتبط). لم يُنقل شيء حتى لا تُستورد الكميات صفرًا؛ راجع البرنامج القديم أو استورد ملف Excel/CSV يحتوي عمود الكمية.'
        : 'لم نعثر على منتجات يمكن نقلها من قواعد البيانات المكتشفة. أعد المحاولة أو استورد ملف Excel/CSV من البرنامج القديم.'
    )
  } catch (err) {
    console.error('[LegacyImport] فشل الاستيراد:', err)
    report.warnings?.push(errorText(err))
    finishFailed(report, `تعذّر نقل بيانات البرنامج القديم: ${errorText(err)}`)
  } finally {
    removeDirSafe(runRoot)
    running = false
  }
}

/** إعادة المحاولة من شاشة الفشل دون إعادة تشغيل البرنامج. */
export function retryLegacyImport(): boolean {
  if (running) return false
  runId = newRunId()
  runReport = null
  setState({
    phase: 'scanning',
    step: 'البحث عن قاعدة بيانات المحل على هذا الحاسوب...',
    error: undefined,
    reportPath: undefined,
    counts: undefined,
    sourceName: undefined,
  })
  void startLegacyImport()
  return true
}

/** استكمال كميات المخزون الناقصة (المنتجات التي كميتها صفر) من قاعدة البرنامج القديم. */
let refreshResult: LegacyStockRefreshResult | null = null

async function refreshRows(
  rows: Array<Record<string, unknown>>,
  meta: ImportSuccessMeta
): Promise<{ ok: boolean; error?: string }> {
  const mapping = meta.mapping
  if (!mapping || (!mapping.fields?.stock && !mapping.stockJoin)) {
    const message = 'لم يُعثر على كمية المخزون في هذا الجدول'
    meta.report.attempts.push({
      source: meta.source,
      mapping: mapping?.table,
      rows: rows.length,
      products: 0,
      skipped: 0,
      error: message,
      mappingInfo: mapping,
    })
    return { ok: false, error: message }
  }
  const { getDb } = await import('../../server/db/connection')
  const db = getDb()
  // بلا استبعاد الموجود: الباركود الموجود في Vexnar هو مفتاح المطابقة
  const normalized = buildNormalizedProducts(rows)
  const existing = (await db('products')
    .whereNull('deleted_at')
    .select('id', 'name', 'barcode', 'internal_code', 'quantity')) as Array<{
    id: number
    name: string
    barcode: string | null
    internal_code: string | null
    quantity: number | string
  }>
  const plan = planStockRefill(existing, normalized.products)
  const attempt: RunAttempt = {
    source: meta.source,
    mapping: mapping.table,
    rows: rows.length,
    products: normalized.products.length,
    skipped: normalized.skippedTotal,
    warnings: normalized.warnings,
    mappingInfo: mapping,
    updated: 0,
    alreadyHadStock: plan.alreadyHadStock,
    unmatched: plan.unmatched,
    stockUnitsAdded: 0,
  }
  if (plan.updates.length === 0 && plan.alreadyHadStock === 0 && plan.zeroTarget === 0) {
    attempt.error = 'لا توجد منتجات مطابقة لمنتجات Vexnar الحالية'
    meta.report.attempts.push(attempt)
    return { ok: false, error: attempt.error }
  }

  let backupPath: string | null = null
  let backupError: string | undefined
  if (plan.updates.length > 0) {
    const cfg = await loadDbConfig()
    const adminCfg = cfg ? loadMysqlAdminConfig(cfg) : null
    const mysqlBin = findMysqlBin(lastClientBins)
    if (cfg && mysqlBin) {
      try {
        const backupCfg = adminCfg
          ? { host: adminCfg.host, port: adminCfg.port, user: adminCfg.user, password: adminCfg.password, database: cfg.database }
          : cfg
        const { backupVexnarDatabase } = await import('./dbImport')
        backupPath = await backupVexnarDatabase(backupCfg, backupsDir(), mysqlBin)
      } catch (err) {
        backupError = errorText(err)
        console.warn('[LegacyImport] تعذر أخذ نسخة أمان قبل استكمال المخزون:', backupError)
      }
    } else {
      backupError = 'أدوات MySQL غير متوفرة لأخذ نسخة أمان'
    }
  }

  const { refillStockInVexnar } = await import('./dbImport')
  const applied = await refillStockInVexnar(db as never, plan.updates)
  attempt.updated = applied.updated
  attempt.stockUnitsAdded = applied.stockUnitsAdded
  attempt.alreadyHadStock = plan.alreadyHadStock + applied.skippedChanged
  meta.report.attempts.push(attempt)
  refreshResult = {
    ok: true,
    updated: applied.updated,
    alreadyHadStock: plan.alreadyHadStock + applied.skippedChanged,
    unmatched: plan.unmatched,
    stockUnitsAdded: applied.stockUnitsAdded,
    source: meta.source,
    backupPath,
    backupError,
    verification: applied.verification,
  }
  return { ok: true }
}

/**
 * يستكمل كميات المخزون للمنتجات الموجودة التي كميتها صفر من قاعدة البرنامج القديم
 * (مثل جهاز استورد المنتجات سابقًا بكميات صفراء). لا يضيف منتجات جديدة ولا يمسّ
 * منتجًا له مخزون، ويأخذ نسخة أمان قبل التعديل.
 */
export async function refreshStockFromLegacyDatabase(): Promise<LegacyStockRefreshResult> {
  if (running) return { ok: false, error: 'عملية استيراد أخرى قيد التشغيل، انتظر انتهاءها' }
  if (state.phase === 'scanning' || state.phase === 'importing') {
    return { ok: false, error: 'الاستيراد التلقائي قيد التشغيل، انتظر انتهاءه' }
  }
  running = true
  refreshResult = null
  const refreshRunId = newRunId()
  const runRoot = join(workRoot(), refreshRunId)
  ensureDir(runRoot)
  const report = baseReport()
  try {
    const rawDetection = await runDetection(20)
    if (!rawDetection) {
      return { ok: false, error: 'تعذّر تشغيل أداة البحث عن قاعدة بيانات البرنامج القديم.' }
    }
    const identity = await getVexnarIdentity()
    const discovery = selectCandidates(rawDetection, {
      excludeDataDirs: identity.dataDir ? [identity.dataDir] : [],
      excludePrefixes: [identity.installDir, identity.appDataDir, identity.programDataDir].filter(Boolean),
    })
    lastClientBins = discovery.clientBins
    report.detectionSummary = {
      mysqlTargets: discovery.mysql.map((m) => ({ label: m.label, dataDir: m.dataDir, port: m.port, running: m.running })),
      sqliteCandidates: discovery.sqlite.map((s) => ({ path: s.path, label: s.label, bytes: s.bytes })),
      locked: discovery.locked.map((l) => ({ path: l.path, kind: l.kind, label: l.label })),
      unsupportedServices: discovery.unsupportedServices,
      warnings: discovery.warnings,
    }
    writeJsonReport(`detect-stock-refresh-${refreshRunId}.json`, rawDetection)

    const done =
      (await tryMysqlSources(discovery, report, runRoot, refreshRows, false)) ||
      (await trySqliteSources(discovery, report, [], refreshRows, false))
    report.finishedAt = new Date().toISOString()
    const result = refreshResult as LegacyStockRefreshResult | null
    if (done && result) {
      report.result = result as unknown as Record<string, unknown>
      const reportPath = writeJsonReport(`stock-refresh-${refreshRunId}.json`, report)
      result.reportPath = reportPath
      return result
    }
    const reportPath = writeJsonReport(`stock-refresh-${refreshRunId}.json`, report)
    const hadStockSource = report.attempts.some((a) => a.error?.includes('كمية المخزون'))
    return {
      ok: false,
      reportPath,
      error: hadStockSource
        ? 'لم يُعثر على كمية المخزون في قاعدة البرنامج القديم. تأكد من تشغيل البرنامج القديم على هذا الحاسوب أو استورد ملف Excel/CSV يحتوي عمود الكمية.'
        : 'لم نجد قاعدة برنامج قديم فيها منتجات وكميات مخزون مطابقة لمنتجات Vexnar الحالية.',
    }
  } catch (err) {
    report.finishedAt = new Date().toISOString()
    report.warnings?.push(errorText(err))
    const reportPath = writeJsonReport(`stock-refresh-${refreshRunId}.json`, report)
    return {
      ok: false,
      reportPath,
      error: `تعذّر استكمال المخزون من البرنامج القديم: ${errorText(err)}`,
    }
  } finally {
    removeDirSafe(runRoot)
    running = false
  }
}

/**
 * استيراد ملف Excel/CSV مختار. يُستخدم من نافذة الحالة الاستثنائية ومن الإعدادات.
 */
export async function importProductsFromSpreadsheet(filePath: string): Promise<LegacyImportFileResult> {
  const gatePhase =
    state.phase === 'needs-password' || state.phase === 'needs-file' || state.phase === 'failed' ? state.phase : null
  try {
    if (gatePhase) setState({ phase: 'importing', step: 'قراءة ملف المنتجات...' })
    const { parseSpreadsheetFile } = await import('./excelCsv')
    const parsed = await parseSpreadsheetFile(filePath)
    if (!parsed.ok) {
      if (gatePhase) setState({ phase: gatePhase, step: undefined })
      return { ok: false, error: parsed.error || 'تعذر قراءة الملف' }
    }

    const meta: ImportSuccessMeta = {
      source: `ملف Excel/CSV — ${filePath.split(/[\\/]/).pop()}`,
      report: baseReport(),
    }
    const result = await importRows(parsed.rows, meta, gatePhase !== null, false)
    if (!result.ok) {
      if (gatePhase) setState({ phase: gatePhase, step: undefined })
      return { ok: false, error: result.error || 'لا صفوف صالحة في الملف' }
    }
    return { ok: true, imported: result.imported, skipped: result.skipped, reportPath: result.reportPath }
  } catch (err) {
    if (gatePhase) setState({ phase: gatePhase, step: undefined })
    return { ok: false, error: errorText(err) }
  }
}

/** يفتح نافذة اختيار ملف ثم يستورده */
export async function pickAndImportSpreadsheet(): Promise<LegacyImportFileResult> {
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const picked = parent
    ? await dialog.showOpenDialog(parent, {
        title: 'استيراد المنتجات من Excel أو CSV',
        properties: ['openFile'],
        filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'csv', 'txt', 'tsv'] }],
      })
    : await dialog.showOpenDialog({
        title: 'استيراد المنتجات من Excel أو CSV',
        properties: ['openFile'],
        filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'csv', 'txt', 'tsv'] }],
      })
  if (picked.canceled || !picked.filePaths.length) {
    return { ok: false, canceled: true }
  }
  return importProductsFromSpreadsheet(picked.filePaths[0])
}

/**
 * نافذة كلمة السر الاستثنائية: نحاول بها فتح القاعدة المحمية.
 * فكّ تشفير SQLCipher/Access غير مدعوم في هذه النسخة — يبقى مسار Excel/CSV.
 */
export async function submitLockedPassword(password: string): Promise<LegacyImportPasswordResult> {
  if (state.phase !== 'needs-password') {
    return { ok: false, error: 'لا توجد قاعدة محمية بانتظار كلمة سر' }
  }
  void password
  pendingLocked = pendingLocked.filter(Boolean)
  return {
    ok: false,
    error:
      'تعذّر فتح القاعدة المشفّرة بهذه الكلمة (فكّ التشفير غير مدعوم تلقائيًا). صدّر المنتجات من البرنامج القديم إلى Excel/CSV ثم اختر «استيراد من ملف».',
  }
}

export function skipLegacyImport(): boolean {
  pendingLocked = []
  writeMarker({ status: 'skipped-by-user' })
  setState({ phase: 'done', step: undefined, error: undefined })
  return true
}

/** مسارات اختبارية للتحقق من التقرير */
export function currentRunReport(): Record<string, unknown> | null {
  return runReport
}

export function scriptsAvailable(): boolean {
  return !!legacyScriptsDir()
}

export function __debugState(): string {
  return JSON.stringify(state)
}
