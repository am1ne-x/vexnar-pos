/**
 * أدوات تشغيل مساعدة لمستورد البيانات القديمة:
 *  - إيجاد سكربتات PowerShell المرفقة مع التطبيق
 *  - تشغيل العمليات بلا نوافذ ظاهرة
 *  - إيجاد أدوات MySQL (mysql.exe / mysqldump.exe)
 */
import { spawn, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { dirname, join } from 'path'
import { tmpdir } from 'os'

export interface ProcessResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: string
}

export interface RunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  stdinFile?: string
  maxOutputBytes?: number
}

function killTree(child: ChildProcess): void {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      child.kill('SIGKILL')
    }
  } catch {
    /* ignore */
  }
}

export function runProcess(exe: string, args: string[], options: RunOptions = {}): Promise<ProcessResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    const maxOut = options.maxOutputBytes ?? 4 * 1024 * 1024

    let child: ChildProcess
    try {
      child = spawn(exe, args, {
        cwd: options.cwd,
        env: options.env ?? process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, error: err instanceof Error ? err.message : String(err) })
      return
    }

    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          killTree(child)
        }, options.timeoutMs)
      : null

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < maxOut) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < maxOut) stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve({ code: null, stdout, stderr, timedOut, error: err.message })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

export function runPowerShellFile(scriptPath: string, args: string[], options: RunOptions = {}): Promise<ProcessResult> {
  const ps = process.env.SystemRoot
    ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe'
  const full = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args]
  return runProcess(ps, full, options)
}

/** مجلد سكربتات legacy-import المرفقة (في التطوير والحزمة) */
export function legacyScriptsDir(): string | null {
  const candidates: string[] = []
  const envDir = String(process.env.VEXNAR_LEGACY_IMPORT_RESOURCES || '').trim()
  if (envDir) candidates.push(envDir)
  if (process.resourcesPath) candidates.push(join(process.resourcesPath, 'resources', 'legacy-import'))
  candidates.push(join(__dirname, '../../resources/legacy-import'))
  candidates.push(join(process.cwd(), 'resources', 'legacy-import'))
  candidates.push(join(__dirname, '../../../resources/legacy-import'))
  for (const dir of candidates) {
    if (dir && existsSync(join(dir, 'Invoke-Dump.ps1'))) return dir
  }
  return null
}

export function tempRoot(): string {
  return tmpdir()
}

/** إيجاد مجلد فيه mysql.exe و mysqldump.exe */
export function findMysqlBin(detectedBins: string[] = []): string | null {
  const candidates: string[] = []
  const envBin = String(process.env.VEXNAR_MYSQL_BIN || '').trim()
  if (envBin) candidates.push(envBin)

  // تثبيت Vexnar على USB: %LOCALAPPDATA%\Vexnar\mysql\bin بجانب مجلد التطبيق
  try {
    candidates.push(join(dirname(process.execPath), '..', 'mysql', 'bin'))
    if (process.resourcesPath) {
      candidates.push(join(process.resourcesPath, '..', '..', 'mysql', 'bin'))
      candidates.push(join(process.resourcesPath, '..', 'mysql', 'bin'))
    }
  } catch {
    /* ignore */
  }
  for (const b of detectedBins) if (b) candidates.push(b)
  candidates.push('C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin')
  candidates.push('C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin')
  candidates.push('C:\\Program Files\\MySQL\\MySQL Server 9.0\\bin')
  candidates.push('C:\\Program Files\\MariaDB 10.11\\bin')
  candidates.push('C:\\Program Files\\MariaDB 11.4\\bin')

  for (const dir of candidates) {
    try {
      if (existsSync(join(dir, 'mysql.exe')) && existsSync(join(dir, 'mysqldump.exe'))) return dir
    } catch {
      /* ignore */
    }
  }
  return null
}
