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
import { existsSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { BrowserWindow, dialog } from 'electron'
import type { LegacyImportFileResult, LegacyImportPasswordResult, LegacyImportState } from '../../common/legacyImport'
import {
  buildNormalizedProducts,
  rankProductTables,
  type ProductTableMapping,
  type ProductNormalizationResult,
} from '../../common/utils/legacyProductMap'
import { selectCandidates, runDetection, type DiscoveryResult, type LockedCandidate } from './detect'
import type { DumpOutcome } from './mysqlSource'
import { loadMysqlAdminConfig } from './mysqlAdmin'
import {
  decideLegacyImportGate,
  ensureDir,
  newRunId,
  readMarker,
  removeDirSafe,
  reportsDir,
  backupsDir,
  workRoot,
  writeMarker,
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

/**
 * يُستدعى قبل تحميل الواجهة (وشاشة الإقلاع ظاهرة). يعيد true إذا يجب تشغيل الاستيراد.
 * على التثبيت العادي بعد أول مرة: قراءة ملف العلامة فقط (سريع جدًا).
 */
export async function prepareLegacyImportGate(opts: { clientMode: boolean; trialBuild: boolean }): Promise<boolean> {
  try {
    state = { phase: 'idle' }
    const disabled = process.env.VEXNAR_LEGACY_IMPORT === '0'
    if (opts.clientMode || opts.trialBuild || disabled) return false
    const marker = readMarker()
    if (marker && marker.status !== 'failed') return false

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
  gateMode: boolean
): Promise<ImportRowsResult> {
  const { getDb } = await import('../../server/db/connection')
  const { importProductsIntoVexnar, backupVexnarDatabase } = await import('./dbImport')
  const db = getDb()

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
    backupPath,
    backupError,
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

async function tryMysqlSources(
  discovery: DiscoveryResult,
  report: ImportSuccessMeta['report'],
  runRoot: string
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
    setState({ phase: 'scanning', step: `قراءة قاعدة بيانات MySQL (${cand.label})...`, sourceName: cand.label })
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
          setState({ phase: 'importing', step: `تحليل جداول ${f.database}...`, sourceName: f.database })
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
          const mapping = ranked[0]
          const rows = await fetchMappedProductRows(adminCfg, schema, mapping)
          const attemptResult = await importRows(
            rows,
            {
              source: `MySQL — ${f.database} (${cand.label})`,
              report,
              mapping,
            },
            true
          )
          if (attemptResult.ok) return true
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
  lockedOut: LockedCandidate[]
): Promise<boolean> {
  const { openSqliteSource, closeSqliteSource, fetchSqliteRows } = await import('./sqliteSource')
  for (const cand of discovery.sqlite) {
    setState({ phase: 'scanning', step: `قراءة قاعدة ${cand.label}...`, sourceName: cand.label })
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
          const attemptResult = await importRows(
            rows,
            {
              source: `SQLite — ${cand.label}`,
              report,
              mapping,
            },
            true
          )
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

    // 1) MySQL/MariaDB
    if (await tryMysqlSources(discovery, report, runRoot)) return
    // 2) SQLite
    const locked = [...discovery.locked]
    if (await trySqliteSources(discovery, report, locked)) return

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
    finishFailed(
      report,
      'لم نعثر على منتجات يمكن نقلها من قواعد البيانات المكتشفة. أعد المحاولة أو استورد ملف Excel/CSV من البرنامج القديم.'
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
    const result = await importRows(parsed.rows, meta, gatePhase !== null)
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
