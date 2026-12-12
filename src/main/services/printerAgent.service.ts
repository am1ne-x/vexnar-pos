import { app } from 'electron'
import { execFile, spawn, type ChildProcessByStdio } from 'child_process'
import { existsSync, readFileSync, statSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Readable } from 'stream'
import { promisify } from 'util'
import { describeAgentExit, describeProvisionStep, formatAgentExit } from '../../common/utils/printerProvision'

/**
 * تشغيل أداة تجهيز الطابعات (tools/printer-agent/PrinterAgent.exe).
 *
 * لماذا أداة خارجية؟
 * - إنشاء طابور ويندوز يحتاج صلاحية مدير، وعملية Electron تعمل asInvoker.
 * - الأداة ترفع نفسها عند الحاجة (UAC مرة واحدة) وتعيد النتيجة عبر ملف JSON.
 * - لا وحدة npm أصلية ولا إعادة بناء لـElectron.
 *
 * إن غابت الأداة (بناء قديم) يرجع المستدعي إلى مسار PowerShell الحالي.
 */

const execFileAsync = promisify(execFile)

export interface AgentPrinter {
  name: string
  driverName?: string
  portName?: string
  isDefault?: boolean
  offline?: boolean
  paperNames?: string[]
}

export interface AgentDevice {
  deviceId: string
  name?: string
  manufacturer?: string
  vid?: string
  pid?: string
  serial?: string
  service?: string
  status?: string
  hasQueue: boolean
  queueName?: string
  portName?: string
}

export interface AgentSnapshot {
  ok: boolean
  version?: string
  printers: AgentPrinter[]
  devices: AgentDevice[]
}

export interface ProvisionResult {
  ok: boolean
  error?: string
  message?: string
  queueName?: string
  portName?: string
  deviceId?: string
  created?: boolean
  /** سبب تقني مختصر يظهر في نافذة الخطأ (رمز الخروج/آخر سطر) */
  detail?: string
  exitCode?: number | string
  logPath?: string
  /** "running" أثناء العمل — تُقرأ بعد انهيار أصلي، و"done" عند اكتمال النتيجة */
  state?: 'running' | 'done'
  /** آخر خطوة بدأت داخل الأداة (spooler/driver/create/verify) */
  step?: string
}

let cachedExe: string | null | undefined

/** مسار الأداة: resources في النسخة المجمّعة، أو resources في جذر المشروع أثناء التطوير */
export function printerAgentPath(): string | null {
  if (process.platform !== 'win32') return null
  if (cachedExe !== undefined) return cachedExe

  const candidates: string[] = []
  try {
    candidates.push(join(process.resourcesPath, 'printer-agent.exe'))
  } catch {
    /* ignore */
  }
  try {
    candidates.push(join(app.getAppPath(), 'resources', 'printer-agent.exe'))
  } catch {
    /* ignore */
  }
  candidates.push(join(process.cwd(), 'resources', 'printer-agent.exe'))
  candidates.push(join(process.cwd(), 'tools', 'printer-agent', 'PrinterAgent.exe'))

  cachedExe = candidates.find((p) => {
    try {
      return existsSync(p)
    } catch {
      return false
    }
  }) ?? null
  return cachedExe
}

export function isPrinterAgentAvailable(): boolean {
  return printerAgentPath() !== null
}

function parseJson<T>(raw: string): T | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  try {
    return JSON.parse(text) as T
  } catch {
    // بعض الإخراجات تحمل سطورًا قبل JSON — نجرّب آخر سطر يبدأ بـ{
    const line = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'))
    if (!line) return null
    try {
      return JSON.parse(line) as T
    } catch {
      return null
    }
  }
}

let listCache: { at: number; data: AgentSnapshot } | null = null
const LIST_TTL_MS = 20_000

/** كشف الطوابير والأجهزة عبر الأداة. يعيد null إن لم تتوفر الأداة أو فشلت. */
export async function listPrintersViaAgent(force = false): Promise<AgentSnapshot | null> {
  if (!force && listCache && Date.now() - listCache.at < LIST_TTL_MS) return listCache.data
  const exe = printerAgentPath()
  if (!exe) return null

  try {
    const { stdout } = await execFileAsync(exe, ['list'], {
      windowsHide: true,
      timeout: 12_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    })
    const data = parseJson<AgentSnapshot>(stdout)
    if (!data || !data.ok) return null
    const normalized: AgentSnapshot = {
      ok: true,
      version: data.version,
      printers: Array.isArray(data.printers) ? data.printers : [],
      devices: Array.isArray(data.devices) ? data.devices : [],
    }
    listCache = { at: Date.now(), data: normalized }
    return normalized
  } catch {
    return null
  }
}

export function invalidatePrinterAgentCache(): void {
  listCache = null
}

export interface AgentDiagnostic {
  ok: boolean
  version?: string
  elevated?: boolean
  os?: string
  machine?: string
  spooler?: boolean
  genericDriver?: string
  dataDir?: string
  logPath?: string
  lastResultPath?: string
  drivers?: string[]
  portMap?: Record<string, string>
  printers?: unknown[]
  devices?: unknown[]
  ports?: unknown[]
}

/** تشغيل أمر تشخيصي من الأداة وإرجاع نصه الخام (للتصدير والدعم) */
export async function runPrinterAgent(args: string[], timeoutMs = 30_000): Promise<string | null> {
  const exe = printerAgentPath()
  if (!exe) return null
  try {
    const { stdout } = await execFileAsync(exe, args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    })
    return String(stdout ?? '')
  } catch {
    return null
  }
}

/**
 * تشخيص الطابعات: ما تراه الأداة فعلًا + آخر 120 سطرًا من سجلها + آخر نتيجة تجهيز.
 * يُستخدم من زر «تشخيص الطابعات» حتى لا نطلب من الزبون أوامر PowerShell.
 */
export async function diagnosePrinters(): Promise<{
  agent: AgentDiagnostic | null
  log: string
  lastResult: ProvisionResult | null
  logPath: string
}> {
  let agent: AgentDiagnostic | null = null
  if (isPrinterAgentAvailable()) {
    const raw = await runPrinterAgent(['diag'])
    agent = raw ? parseJson<AgentDiagnostic>(raw) : null
  }

  let log = ''
  try {
    const raw = readFileSync(printerAgentLogPath(), 'utf8')
    log = raw.split(/\r?\n/).slice(-120).join('\n')
  } catch {
    /* لا سجل بعد */
  }

  return {
    agent,
    log,
    lastResult: parseJSONFile<ProvisionResult>(canonicalProvisionResultPath()),
    logPath: printerAgentLogPath(),
  }
}

/**
 * يجهّز طابورًا لجهاز USB غير مجهّز.
 *
 * النتيجة تُقرأ من ثلاثة مصادر بالترتيب، لأن العملية المرفوعة قد تعمل بحساب
 * آخر فلا تستطيع الكتابة في مجلد مؤقت يخص المستخدم:
 *  1) ملف مؤقت نمرّره للأداة.
 *  2) JSON على stdout (تكتبه الأداة دائمًا).
 *  3) نسخة كانونية في %ProgramData%\Vexnar\last-provision.json.
 * وكان الاعتماد على (1) وحده يجعل الفشل يظهر كـ«لم تصل نتيجة» بلا سبب.
 */
export async function provisionPrinterDevice(deviceId: string): Promise<ProvisionResult> {
  const exe = printerAgentPath()
  if (!exe) {
    return { ok: false, error: 'agent_missing', message: 'أداة تجهيز الطابعات غير متوفرة في هذا البناء' }
  }
  const outFile = join(tmpdir(), `vexnar-provision-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`)
  const canonical = canonicalProvisionResultPath()
  const startedAt = Date.now() - 2000
  const before = fileStamp(canonical)
  let stdout = ''
  let stderr = ''
  let exitCode: number | string | undefined

  try {
    const r = await execFileAsync(exe, ['provision', deviceId, '--out', outFile], {
      windowsHide: true,
      timeout: 180_000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
    })
    stdout = String(r.stdout ?? '')
  } catch (e: unknown) {
    const err = e as { stdout?: string; stderr?: string; code?: number | string; killed?: boolean; signal?: string }
    stdout = String(err?.stdout ?? '')
    stderr = String(err?.stderr ?? '')
    exitCode = err?.code
    if (err?.killed) stderr = `${stderr}\nأُوقفت الأداة بعد مهلة الانتظار`.trim()
  }

  const result =
    parseJSONFile<ProvisionResult>(outFile) ??
    parseJson<ProvisionResult>(stdout) ??
    (fileStamp(canonical) !== before || (fileStamp(canonical)?.mtimeMs ?? 0) >= startedAt
      ? parseJSONFile<ProvisionResult>(canonical)
      : null)

  try {
    if (existsSync(outFile)) unlinkSync(outFile)
  } catch {
    /* ignore */
  }

  invalidatePrinterAgentCache()

  const tail = lastLogLine()

  if (result) {
    // العملية انهارت أثناء خطوة: الأداة كتبت حالة "running" قبل الخطوة الخطرة،
    // فهذه أقرب نقطة نعرفها عن موضع الانهيار.
    if (result.state === 'running' || result.error === 'running') {
      const step = result.step
      const stepText = describeProvisionStep(step)
      const detail = [
        `الخطوة: ${stepText}${step ? ` (${step})` : ''}`,
        exitSummary(exitCode),
        stderr.trim(),
        tail ? `آخر سطر في السجل: ${tail}` : '',
      ]
        .filter(Boolean)
        .join('\n')
      return {
        ok: false,
        error: 'agent_crashed',
        message: `انهارت أداة إنشاء الطابور عند خطوة «${stepText}» — لم يُنشأ الطابور`,
        detail,
        ...(exitCode !== undefined ? { exitCode } : {}),
        ...(step ? { step } : {}),
        logPath: printerAgentLogPath(),
      }
    }
    return result
  }

  const detail = [exitSummary(exitCode), stderr.trim(), tail ? `آخر سطر في السجل: ${tail}` : '']
    .filter(Boolean)
    .join('\n')
  return {
    ok: false,
    error: 'agent_failed',
    message: 'أداة التجهيز لم تُرجع نتيجة — لم يُنشأ الطابور',
    ...(detail ? { detail } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
    logPath: printerAgentLogPath(),
  }
}

/** سطر عربي يشرح رمز خروج الأداة (ست عشري + معناه) */
function exitSummary(code?: number | string): string {
  if (code === undefined) return ''
  const label = formatAgentExit(code)
  const meaning = describeAgentExit(code)
  return `رمز الخروج: ${label}${meaning ? ` — ${meaning}` : ''}`
}

/** مجلد بيانات الأداة الموحّد (وتستخدمه العملية المرفوعة أيضًا) */
export function printerAgentDataDir(): string {
  const base = String(process.env.ProgramData ?? '').trim() || 'C:\\ProgramData'
  return join(base, 'Vexnar')
}

export function canonicalProvisionResultPath(): string {
  return join(printerAgentDataDir(), 'last-provision.json')
}

export function printerAgentLogPath(): string {
  return join(printerAgentDataDir(), 'printer-agent.log')
}

function fileStamp(file: string): { mtimeMs: number; size: number } | null {
  try {
    if (!existsSync(file)) return null
    const st = statSync(file)
    return { mtimeMs: st.mtimeMs, size: st.size }
  } catch {
    return null
  }
}

function parseJSONFile<T>(file: string): T | null {
  try {
    if (!existsSync(file)) return null
    const raw = readFileSync(file, 'utf8')
    return raw.trim() ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function lastLogLine(): string {
  try {
    const raw = readFileSync(printerAgentLogPath(), 'utf8')
    const lines = raw.split(/\r?\n/).filter((l) => l.trim())
    return lines.length ? lines[lines.length - 1].trim().slice(-220) : ''
  } catch {
    return ''
  }
}

/**
 * تشغيل التجهيز الصامت عبر المهمة المجدولة عالية الصلاحيات.
 * تُنشأ المهمة أثناء أول تجهيز مرفوع، وبعدها لا تظهر نافذة UAC إطلاقًا.
 * تعيد false إن لم تكن المهمة موجودة (لم يوافق المستخدم بعد).
 */
export async function runSilentProvision(): Promise<boolean> {
  if (process.platform !== 'win32') return false
  try {
    await execFileAsync('schtasks.exe', ['/Run', '/TN', 'VexnarPrinterSetup'], {
      windowsHide: true,
      timeout: 15_000,
      encoding: 'utf8',
    })
  } catch {
    return false
  }
  // المهمة قصيرة: كشف ثم إنشاء. نمنحها وقتًا ثم نبطل الكاش.
  await new Promise((resolve) => setTimeout(resolve, 3500))
  invalidatePrinterAgentCache()
  return true
}

/**
 * مراقبة وصل/فصل الأجهزة عبر WM_DEVICECHANGE (الأداة تتولى التهدئة).
 * يعيد دالة إيقاف. يُعاد التشغيل تلقائيًا إن انتهت العملية فجأة.
 */
export function startPrinterDeviceWatcher(onChange: () => void): () => void {
  const exe = printerAgentPath()
  if (!exe) return () => undefined

  let stopped = false
  let child: ChildProcessByStdio<null, Readable, Readable> | null = null
  let restartTimer: NodeJS.Timeout | null = null

  const launch = (): void => {
    if (stopped) return
    let proc: ChildProcessByStdio<null, Readable, Readable>
    try {
      proc = spawn(exe, ['watch'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch {
      return
    }
    child = proc

    let buffer = ''
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      buffer += chunk
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const parsed = parseJson<{ event?: string }>(line)
        if (!parsed?.event) continue
        if (parsed.event === 'devices-changed') {
          invalidatePrinterAgentCache()
          try {
            onChange()
          } catch {
            /* ignore */
          }
        }
      }
    })
    proc.stderr.on('data', () => undefined)
    proc.on('exit', () => {
      if (child === proc) child = null
      if (stopped) return
      restartTimer = setTimeout(launch, 5000)
      if (typeof restartTimer.unref === 'function') restartTimer.unref()
    })
  }

  launch()

  return () => {
    stopped = true
    if (restartTimer) clearTimeout(restartTimer)
    restartTimer = null
    if (child) {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      child = null
    }
  }
}
