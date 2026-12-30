/**
 * إعداد حساب MySQL الإداري المحلي (root) المستخدم فقط لعمليات القاعدة المؤقتة
 * أثناء الاستيراد من برنامج المحل القديم:
 *   - إنشاء قاعدة `vexnar_legacy_*` واستيراد النسخة فيها وقراءتها ثم حذفها.
 *
 * مستخدم التطبيق `vexnar_app` صلاحيته محصورة في قاعدة Vexnar نفسها ولا يستطيع
 * إنشاء قاعدة مؤقتة (Access denied). الحساب الإداري يُقرأ من `root.cnf` الذي
 * يكتبه المشغّل في جذر التثبيت، ولا يُسجَّل ولا يُكتب في أي تقرير.
 */
import { existsSync, readFileSync } from 'fs'
import { basename, dirname, join } from 'path'

export interface MysqlAdminIdentity {
  host: string
  port: number
  user: string
  password: string
  database: string
}

export interface ParsedClientCnf {
  user?: string
  password?: string
  host?: string
  port?: number
}

/** يحلل ملف خيارات MySQL بصيغة INI ويقرأ قسم [client] فقط. */
export function parseMysqlClientCnf(text: string): ParsedClientCnf {
  const out: ParsedClientCnf = {}
  let inClient = false
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      inClient = line.slice(1, -1).trim().toLowerCase() === 'client'
      continue
    }
    if (!inClient) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim().toLowerCase()
    const value = line.slice(eq + 1).trim()
    if (key === 'user') out.user = value
    else if (key === 'password') out.password = value
    else if (key === 'host') out.host = value
    else if (key === 'port') {
      const port = Number(value)
      if (Number.isFinite(port) && port > 0) out.port = port
    }
  }
  return out
}

/** جذور تثبيت Vexnar المحتملة التي قد يوجد فيها root.cnf. */
export function installRootCandidates(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath
): string[] {
  const out: string[] = []
  const add = (dir: string | undefined | null): void => {
    if (!dir) return
    const norm = String(dir).trim()
    if (norm && !out.some((existing) => existing.toLowerCase() === norm.toLowerCase())) out.push(norm)
  }
  add(env.VEXNAR_INSTALL_DIR)
  add(env.VEXNAR_LAUNCHER ? dirname(env.VEXNAR_LAUNCHER) : '')
  if (execPath) {
    const exeDir = dirname(execPath)
    // الحزمة المثبتة: <install>\app\Vexnar.exe → جذر التثبيت هو المجلد الأعلى
    if (basename(exeDir).toLowerCase() === 'app') add(dirname(exeDir))
  }
  add(env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Vexnar') : '')
  return out
}

function readRootPasswordFromState(installRoot: string): string | null {
  try {
    const file = join(installRoot, 'install-state.json')
    if (!existsSync(file)) return null
    const json = JSON.parse(readFileSync(file, 'utf8')) as { rootPassword?: unknown }
    return typeof json.rootPassword === 'string' && json.rootPassword.length > 0 ? json.rootPassword : null
  } catch {
    return null
  }
}

/**
 * يبني هوية MySQL الإدارية من `root.cnf` في أول جذر تثبيت يحتويه (ثم من
 * install-state.json كبديل). يعيد null إن لم توجد بيانات إدارية، فيتابع
 * المستورد بهوية التطبيق العادية (بيئات التطوير والاختبار).
 * المنفذ والمضيف يؤخذان من اتصال Vexnar الفعلي لأن root.cnf قد يكون قديمًا.
 */
export function loadMysqlAdminConfig(
  effective: { host?: string; port?: number } | null,
  roots: string[] = installRootCandidates()
): MysqlAdminIdentity | null {
  for (const root of roots) {
    const cnf = join(root, 'root.cnf')
    if (!existsSync(cnf)) continue
    try {
      const parsed = parseMysqlClientCnf(readFileSync(cnf, 'utf8'))
      if (!parsed.user && parsed.password === undefined) continue
      return {
        host: effective?.host || parsed.host || '127.0.0.1',
        port: Number(effective?.port) || parsed.port || 3307,
        user: parsed.user || 'root',
        password: parsed.password ?? '',
        database: '',
      }
    } catch {
      /* جرّب المسار التالي */
    }
  }
  for (const root of roots) {
    const password = readRootPasswordFromState(root)
    if (password === null) continue
    return {
      host: effective?.host || '127.0.0.1',
      port: Number(effective?.port) || 3307,
      user: 'root',
      password,
      database: '',
    }
  }
  return null
}
