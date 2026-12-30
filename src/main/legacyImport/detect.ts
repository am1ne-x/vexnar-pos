/**
 * كشف قواعد البيانات الموجودة على الحاسوب وترتيب المرشحين للاستيراد.
 *
 * يعتمد على Detect-Legacy.ps1 (MySQL targets + خدمات محركات أخرى + ملفات
 * قواعد محلية) ثم يستبعد قاعدة Vexnar نفسها ويصنّف الباقي:
 *   - mysql: خوادم MySQL/MariaDB أخرى
 *   - sqlite: ملفات SQLite عادية (تُقرأ مباشرة)
 *   - locked: قواعد محمية/مشفّرة أو محركات تحتاج مسارًا خاصًا
 */
import { randomBytes } from 'crypto'
import { existsSync, readFileSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join, normalize } from 'path'
import type { LegacyImportState } from '../../common/legacyImport'
import { legacyScriptsDir, runPowerShellFile } from './shell'

export interface RawMysqlTarget {
  dataDir?: string | null
  port?: number | null
  exe?: string | null
  running?: boolean
  source?: string | null
  processId?: number | null
  serviceName?: string | null
  serviceState?: string | null
}

export interface RawLegacyFile {
  path: string
  ext: string
  bytes: number
  modified?: string
  kind: string
  headerAscii?: string
  program?: string | null
  encryptedGuess?: boolean
}

export interface RawOtherService {
  name: string
  displayName?: string
  state?: string
  kind?: string
  pathName?: string
}

export interface DetectionReport {
  ok?: boolean
  generatedAt?: string
  mysql?: {
    targets?: RawMysqlTarget[]
    services?: Array<Record<string, unknown>>
    clientBins?: string[]
  }
  otherServices?: RawOtherService[]
  installedPrograms?: Array<{ name: string; location: string }>
  files?: RawLegacyFile[]
  warnings?: string[]
}

export interface MysqlCandidate {
  label: string
  dataDir?: string
  port?: number
  exe?: string
  running: boolean
  source?: string
  serviceName?: string
}

export interface SqliteCandidate {
  label: string
  path: string
  bytes: number
  keywordScore: number
  program?: string | null
}

export interface LockedCandidate {
  label: string
  path: string
  kind: NonNullable<LegacyImportState['lockedKind']>
  keywordScore: number
}

export interface DiscoveryResult {
  mysql: MysqlCandidate[]
  sqlite: SqliteCandidate[]
  locked: LockedCandidate[]
  unsupportedServices: Array<{ kind: string; name: string }>
  clientBins: string[]
  warnings: string[]
  raw: DetectionReport | null
}

export interface DiscoveryOptions {
  /** مجلد بيانات قاعدة Vexnar الحالية (يُستبعد) */
  excludeDataDirs?: string[]
  /** منفذ قاعدة Vexnar الحالية (يُستبعد) */
  excludePorts?: number[]
  /** بادئات مسارات تُستبعد (تثبيت Vexnar وبياناته) */
  excludePrefixes?: string[]
}

const SHOP_KEYWORDS = [
  'magasin', 'boutique', 'shop', 'store', 'pos', 'vente', 'vende', 'caisse', 'gestion', 'commerce',
  'facture', 'produit', 'article', 'bazar', 'market', 'superette', 'epicerie', 'alimentation', 'cosmetique',
  'cosmetic', 'parfum', 'papeterie', 'quincaillerie', 'patisserie', 'confiserie', 'droguerie', 'retail',
  'grocery', 'supermarket', 'inventory', 'stock', 'till', 'sale',
  'محل', 'متجر', 'بيع', 'مخزن', 'مخزون', 'بقالة', 'عطارة', 'مستحضرات', 'عطور', 'تجارة', 'فاتورة', 'منتجات',
]

function normDir(p: string): string {
  return normalize(p).replace(/[\\/]+$/g, '').replace(/\//g, '\\').toLowerCase()
}

function startsWithDir(path: string, prefix: string): boolean {
  const p = normDir(path)
  const pre = normDir(prefix)
  return !!pre && (p === pre || p.startsWith(pre + '\\'))
}

export function shopKeywordScore(text: string): number {
  const lower = text.toLowerCase()
  let score = 0
  for (const kw of SHOP_KEYWORDS) {
    if (lower.includes(kw.toLowerCase())) score += 1
  }
  return score
}

export async function runDetection(maxFileScanSeconds = 20): Promise<DetectionReport | null> {
  const dir = legacyScriptsDir()
  if (!dir || !existsSync(join(dir, 'Detect-Legacy.ps1'))) return null
  const outFile = join(tmpdir(), `vx-detect-${process.pid}-${randomBytes(4).toString('hex')}.json`)
  try {
    const res = await runPowerShellFile(
      join(dir, 'Detect-Legacy.ps1'),
      ['-OutFile', outFile, '-MaxFileScanSeconds', String(maxFileScanSeconds)],
      { timeoutMs: Math.max(90000, (maxFileScanSeconds + 60) * 1000) }
    )
    if (!existsSync(outFile)) {
      console.warn('[LegacyImport] لم يكتب كاشف القواعد تقريرًا:', res.code, res.stderr.slice(-300))
      return null
    }
    const raw = readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as DetectionReport
    return parsed
  } catch (err) {
    console.warn('[LegacyImport] فشل كشف القواعد:', err instanceof Error ? err.message : String(err))
    return null
  } finally {
    try {
      if (existsSync(outFile)) unlinkSync(outFile)
    } catch {
      /* ignore */
    }
  }
}

export function selectCandidates(report: DetectionReport | null, options: DiscoveryOptions = {}): DiscoveryResult {
  const result: DiscoveryResult = {
    mysql: [],
    sqlite: [],
    locked: [],
    unsupportedServices: [],
    clientBins: [],
    warnings: [],
    raw: report,
  }
  if (!report) return result
  result.warnings = report.warnings ?? []
  result.clientBins = report.mysql?.clientBins ?? []

  const excludeDirs = (options.excludeDataDirs ?? []).map(normDir)
  const excludePorts = new Set((options.excludePorts ?? []).filter((n) => Number.isFinite(n)))
  const excludePrefixes = (options.excludePrefixes ?? []).map(normDir)
  const excludeFragments = ['\\vexnar\\', '\\cosmetic-store\\', '\\cosmetics-store\\', '\\rune-opencode', '\\claude-data\\', '\\ms-playwright', '\\usoprivate\\', '\\connecteddevicesplatform\\', '\\mysql workbench']

  const isExcludedPath = (p: string | null | undefined): boolean => {
    if (!p) return false
    const n = normDir(p)
    if (excludeFragments.some((frag) => (n + '\\').includes(frag))) return true
    return excludePrefixes.some((pre) => startsWithDir(p, pre))
  }

  // MySQL: استبعاد قاعدة Vexnar نفسها (مجلد البيانات/المنفذ/مسار التثبيت)
  const seenMysql = new Set<string>()
  const targets = report.mysql?.targets ?? []
  for (const t of targets) {
    if (!t.dataDir && !t.port) continue
    const dir = t.dataDir || ''
    if (dir && excludeDirs.some((ex) => normDir(dir) === ex)) continue
    if (dir && excludeDirs.some((ex) => startsWithDir(dir, ex))) continue
    if (dir && isExcludedPath(dir)) continue
    if (t.exe && isExcludedPath(t.exe)) continue
    if (t.port && excludePorts.has(Number(t.port))) continue
    const key = dir ? normDir(dir) : `port:${t.port}`
    if (seenMysql.has(key)) continue
    seenMysql.add(key)
    const port = t.port ? Number(t.port) : undefined
    const labelParts = ['MySQL']
    if (port) labelParts.push(`منفذ ${port}`)
    if (dir) labelParts.push(basename(normDir(dir)))
    result.mysql.push({
      label: labelParts.join(' — '),
      dataDir: dir || undefined,
      port,
      exe: t.exe || undefined,
      running: Boolean(t.running),
      source: t.source || undefined,
      serviceName: t.serviceName || undefined,
    })
  }
  result.mysql.sort((a, b) => Number(b.running) - Number(a.running))

  // ملفات SQLite المرشحة: الأولى بالملفات المرتبطة ببرامج/مجلدات تشبه المحل
  const files = report.files ?? []
  const sqlite: SqliteCandidate[] = []
  const locked: LockedCandidate[] = []
  const seenFiles = new Set<string>()
  for (const f of files) {
    if (!f || !f.path) continue
    const key = f.path.toLowerCase()
    if (seenFiles.has(key)) continue
    seenFiles.add(key)
    if (isExcludedPath(f.path)) continue
    const kw = shopKeywordScore(`${f.path} ${f.program ?? ''}`)
    if (f.kind === 'sqlite') {
      if (kw <= 0 && !f.program) continue
      sqlite.push({
        label: f.program ? `${f.program} — ${basename(f.path)}` : basename(f.path),
        path: f.path,
        bytes: f.bytes ?? 0,
        keywordScore: kw,
        program: f.program,
      })
    } else {
      const ext = String(f.ext || '').toLowerCase()
      const lockedKind: LockedCandidate['kind'] | null =
        ext === '.mdb' || ext === '.accdb' || f.kind === 'access'
          ? 'access'
          : ext === '.fdb' || ext === '.gdb' || f.kind === 'firebird'
            ? 'firebird'
            : ext === '.mdf' || f.kind === 'sqlserver'
              ? 'sqlserver'
              : f.encryptedGuess
                ? 'sqlite-encrypted'
                : null
      if (!lockedKind) continue
      if (kw <= 0) continue
      locked.push({ label: f.program ? `${f.program} — ${basename(f.path)}` : basename(f.path), path: f.path, kind: lockedKind, keywordScore: kw })
    }
  }
  sqlite.sort((a, b) => b.keywordScore - a.keywordScore || (b.bytes || 0) - (a.bytes || 0))
  result.sqlite = sqlite.slice(0, 15)
  result.locked = locked.sort((a, b) => b.keywordScore - a.keywordScore).slice(0, 5)

  // خدمات محركات غير مدعومة تلقائيًا (SQL Server / Firebird) — للعلم ومسار Excel/CSV عند الحاجة
  for (const s of report.otherServices ?? []) {
    const kind = String(s.kind || '')
    if (kind === 'sqlserver' || kind === 'firebird') {
      result.unsupportedServices.push({ kind, name: s.displayName || s.name })
    }
  }

  return result
}
