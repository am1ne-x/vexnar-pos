/**
 * النسخة التجريبية من Vexnar (يوم واحد، تجربة واحدة لكل حاسوب).
 *
 *  - التسجيل يتم مرة واحدة عبر خادم Vexnar (`/api/trial/claim`) ويرجع تصريحًا
 *    موقّعًا بمفتاح RSA خاص لا يوجد إلا في Cloudflare. التطبيق يتحقق بالمفتاح العام.
 *  - التصريح يحمل بداية التجربة ونهايتها (24 ساعة) وبصمة الحاسوب المجزّأة.
 *  - يُحفظ التصريح محليًا مع آخر وقت تشغيل في 4 مواضع، ويمكن تشغيل البرنامج
 *    بدون إنترنت داخل المدة؛ أول اتصال بالخادم يحسم أي تلاعب محلي.
 *  - نسخة التجربة تُبنى بعلامة بناء ثابتة (`IS_TRIAL_BUILD`)؛ لا يوجد ملف
 *    يستطيع الزبون تعديله لتحويلها إلى نسخة كاملة.
 */
import { execFileSync } from 'child_process'
import { createHmac, createPublicKey, createVerify, type KeyObject } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { IS_TRIAL_BUILD } from '../common/buildFlags'
import { hashSignal, normalizeSignal, readHardwareSignals } from './deviceBinding'
import {
  formatTrialRemaining,
  trialDurationLabel,
  trialProblemMessage,
  TRIAL_DURATION_MS,
  TRIAL_WARNING_MS,
} from '../common/utils/trial'
import type { TrialProblem } from '../common/utils/trial'

export { formatTrialRemaining, trialDurationLabel, trialProblemMessage, TRIAL_DURATION_MS, TRIAL_WARNING_MS }

export const TRIAL_RECORD_NAME = 'trial.dat'
export const TRIAL_RECORD_VERSION = 2
export const TRIAL_VIDEO_RELATIVE_PATH = ['video', 'Vexnar-Training.mp4']
export const TRIAL_README_FILE_NAME = 'Vexnar-Readme.txt'
export const TRIAL_SERVER_URL = 'https://vexnar.pages.dev'
export const TRIAL_API_BASE = `${TRIAL_SERVER_URL}/api/trial`
export const TRIAL_TOKEN_TYPE = 'vexnar-trial'
export const TRIAL_TOKEN_VERSION = 1
export const TRIAL_CLOCK_TOLERANCE_MS = 2 * 60 * 1000
export const TRIAL_ONLINE_TIMEOUT_MS = 6000
export const TRIAL_CHECK_INTERVAL_MS = 15 * 60 * 1000

/** المفتاح العام فقط (RSA-2048). المفتاح الخاص محفوظ في Cloudflare كسرّ. */
export const TRIAL_PUBLIC_MODULUS_B64 =
  'zF4etF60KkN2wSs-Zc2AJn4xvgAQIRqwxI_uuqfjpnG0XY38jKwcaT_e1vNzGTTk8NxuJSR_Cj3avVPgtWusHWJXrvek9rt3eiFM8Mdx5TinCpiiipxmd1KdydSQge_K8ixujtQ7YbUywjMYcLJDXc_INAj9pqYk1sa7zFn6zUmXCFOAS9OFCez_FOAMdcCp2KJH7TxZb2QX6Fn-C9tNCJqEZzA-flc-VQRyENPew2IdqJSIuMecIvFGB-VdNNyTbEYm0VZ9t247T9c7UwRtWOeEDvb9Rdgonu0Qe4u6q6dCdipHSzi1ouf9aRYTzVRWlid-Nn6eebaUjEHL4TkL4Q'
export const TRIAL_PUBLIC_EXPONENT_B64 = 'AQAB'

/** مفتاح توقيع الحالة المحلية (يمنع التعديل العابر؛ التصريح نفسه موقّع من الخادم). */
export const TRIAL_LOCAL_STATE_KEY =
  'b81e4c7a9d2f6035a1c8e0b4d6f9271358ac0e2d4b6f8917c3e5a7d9b1f02468'

const REGISTRY_KEY = 'HKCU\\Software\\Vexnar\\Trial'
const REGISTRY_VALUE = 'state'
const HASH_RE = /^[a-f0-9]{64}$/

export type TrialEdition = 'trial' | 'full'

export interface TrialTokenClaims {
  v: number
  typ: string
  did: string
  hw: string
  guid: string
  iat: number
  exp: number
}

export interface TrialRecord {
  v: number
  token: string
  /** ISO UTC — آخر وقت تشغيل موثوق (لا يُسمح له بالرجوع). */
  lastSeen: string
  sig: string
}

export interface TrialStatus {
  edition: TrialEdition
  active: boolean
  problem: TrialProblem | null
  remainingMs: number
  startedAt: string
  expiresAt: string
  lastSeen: string
  record: TrialRecord | null
  videoPath: string
  readmePath: string
}

export interface RawTrialCopy {
  location: string
  present: boolean
  valid: boolean
  record: TrialRecord | null
}

export interface TrialIdentity {
  deviceKey: string
  hwHash: string
  guidHash: string
}

export type TrialTokenResult =
  | { ok: true; claims: TrialTokenClaims }
  | { ok: false; problem: 'tampered' | 'binding_mismatch' | 'device_unavailable' }

let cachedPublicKey: KeyObject | null = null

function publicKey(): KeyObject {
  if (!cachedPublicKey) {
    cachedPublicKey = createPublicKey({
      key: { kty: 'RSA', n: TRIAL_PUBLIC_MODULUS_B64, e: TRIAL_PUBLIC_EXPONENT_B64 },
      format: 'jwk',
    })
  }
  return cachedPublicKey
}

/** هوية الجهاز: بصمة العتاد أساسًا، وهوية ويندوز بديلًا عند غيابها. */
export function trialIdentity(signals: { hw: string; guid: string }): TrialIdentity | null {
  const hwHash = normalizeSignal(signals.hw) ? hashSignal('hw', signals.hw) : ''
  const guidHash = normalizeSignal(signals.guid) ? hashSignal('guid', signals.guid) : ''
  const deviceKey = hwHash || guidHash
  if (!deviceKey) return null
  return { deviceKey, hwHash, guidHash }
}

function decodeTokenPart<T>(part: string): T | null {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}

/** يتحقق من توقيع التصريح الصادر من الخادم ومن ارتباطه بهذا الحاسوب. */
export function verifyTrialToken(
  token: string,
  signals: { hw: string; guid: string },
): TrialTokenResult {
  return verifyTrialTokenWithKey(token, signals, publicKey())
}

/** نسخة قابلة للاختبار بمفتاح تحقق بديل. */
export function verifyTrialTokenWithKey(
  token: string,
  signals: { hw: string; guid: string },
  verificationKey: KeyObject,
): TrialTokenResult {
  const identity = trialIdentity(signals)
  if (!identity) return { ok: false, problem: 'device_unavailable' }
  const parts = String(token || '').split('.')
  if (parts.length !== 3) return { ok: false, problem: 'tampered' }

  const header = decodeTokenPart<{ alg?: string; typ?: string }>(parts[0])
  const claims = decodeTokenPart<TrialTokenClaims>(parts[1])
  if (!header || header.alg !== 'RS256' || header.typ !== 'VXTR' || !claims) {
    return { ok: false, problem: 'tampered' }
  }
  if (
    claims.v !== TRIAL_TOKEN_VERSION ||
    claims.typ !== TRIAL_TOKEN_TYPE ||
    typeof claims.did !== 'string' ||
    typeof claims.hw !== 'string' ||
    typeof claims.guid !== 'string' ||
    !Number.isInteger(claims.iat) ||
    !Number.isInteger(claims.exp)
  ) {
    return { ok: false, problem: 'tampered' }
  }
  if (!HASH_RE.test(claims.did) || claims.exp - claims.iat !== TRIAL_DURATION_MS / 1000) {
    return { ok: false, problem: 'tampered' }
  }

  try {
    const verifier = createVerify('RSA-SHA256')
    verifier.update(`${parts[0]}.${parts[1]}`, 'ascii')
    verifier.end()
    if (!verifier.verify(verificationKey, Buffer.from(parts[2], 'base64url'))) {
      return { ok: false, problem: 'tampered' }
    }
  } catch {
    return { ok: false, problem: 'tampered' }
  }

  // التصريح مرتبط بالعتاد الأساسي؛ تغيّر هوية ويندوز وحدها لا يعطّل التجربة.
  const boundToThisPc = identity.hwHash
    ? claims.did === identity.hwHash && claims.hw === identity.hwHash
    : claims.did === identity.guidHash && claims.guid === identity.guidHash && !claims.hw
  if (!boundToThisPc) return { ok: false, problem: 'binding_mismatch' }

  return { ok: true, claims }
}

function localStatePayload(record: Pick<TrialRecord, 'v' | 'token' | 'lastSeen'>): string {
  return `${record.v}|${record.token}|${record.lastSeen}`
}

function signLocalState(record: Pick<TrialRecord, 'v' | 'token' | 'lastSeen'>): string {
  return createHmac('sha256', TRIAL_LOCAL_STATE_KEY).update(localStatePayload(record), 'utf8').digest('hex')
}

export function verifyLocalRecord(record: TrialRecord | null | undefined): boolean {
  if (!record || typeof record !== 'object') return false
  if (record.v !== TRIAL_RECORD_VERSION) return false
  if (typeof record.token !== 'string' || typeof record.lastSeen !== 'string' || typeof record.sig !== 'string') {
    return false
  }
  if (!record.token || !Number.isFinite(Date.parse(record.lastSeen))) return false
  if (record.sig.length !== 64) return false
  return signLocalState(record) === record.sig
}

export function createLocalRecord(token: string, lastSeenMs: number): TrialRecord {
  const base: Omit<TrialRecord, 'sig'> = {
    v: TRIAL_RECORD_VERSION,
    token,
    lastSeen: new Date(lastSeenMs).toISOString(),
  }
  return { ...base, sig: signLocalState(base) }
}

export function parseTrialRecord(text: string): TrialRecord | null {
  try {
    const parsed = JSON.parse(text) as TrialRecord
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

function emptyStatus(edition: TrialEdition): TrialStatus {
  return {
    edition,
    active: false,
    problem: null,
    remainingMs: 0,
    startedAt: '',
    expiresAt: '',
    lastSeen: '',
    record: null,
    videoPath: '',
    readmePath: '',
  }
}

/** يطبّق قواعد التجربة على النسخ المحلية (دالة صرفة قابلة للاختبار). */
export function computeTrialStatus(
  copies: RawTrialCopy[],
  signals: { hw: string; guid: string },
  nowMs: number,
  toleranceMs: number = TRIAL_CLOCK_TOLERANCE_MS,
  verificationKey: KeyObject = publicKey(),
): TrialStatus {
  const base = emptyStatus('trial')
  const identity = trialIdentity(signals)
  if (!identity) return { ...base, problem: 'device_unavailable' }

  if (copies.some((copy) => copy.present && !copy.valid)) {
    return { ...base, problem: 'tampered' }
  }
  const valid = copies
    .map((copy) => copy.record)
    .filter((record): record is TrialRecord => !!record && copyValid(record))
  if (valid.length === 0) return { ...base, problem: 'tampered' }

  const verified: Array<{ record: TrialRecord; claims: TrialTokenClaims; lastSeenMs: number }> = []
  for (const record of valid) {
    const token = verifyTrialTokenWithKey(record.token, signals, verificationKey)
    if (!token.ok) return { ...base, problem: token.problem }
    verified.push({ record, claims: token.claims, lastSeenMs: Date.parse(record.lastSeen) })
  }

  // الحالة الأكثر تشددًا: أقرب انتهاء بين التصاريح السليمة، وأكبر lastSeen بين النسخ.
  const chosen = verified.reduce((earliest, item) => (item.claims.exp < earliest.claims.exp ? item : earliest))
  const maxLastSeen = verified.reduce((latest, item) => Math.max(latest, item.lastSeenMs), 0)

  const expMs = chosen.claims.exp * 1000
  const startedAt = new Date(chosen.claims.iat * 1000).toISOString()
  const expiresAt = new Date(expMs).toISOString()
  const lastSeen = new Date(maxLastSeen).toISOString()

  if (nowMs < maxLastSeen - toleranceMs) {
    return {
      ...base,
      problem: 'clock_rollback',
      startedAt,
      expiresAt,
      lastSeen,
      record: chosen.record,
    }
  }

  const active = nowMs < expMs
  return {
    ...base,
    active,
    problem: active ? null : 'expired',
    remainingMs: Math.max(0, expMs - nowMs),
    startedAt,
    expiresAt,
    lastSeen,
    record: chosen.record,
  }
}

function copyValid(record: TrialRecord): boolean {
  return verifyLocalRecord(record)
}

/** جذر التثبيت من مسار التنفيذ: `<root>\app\Vexnar.exe` ← `<root>`. */
export function resolveTrialInstallRoot(execPath: string = process.execPath): string {
  return dirname(dirname(execPath))
}

export function trialVideoPath(root: string): string {
  return join(root, ...TRIAL_VIDEO_RELATIVE_PATH)
}

export function trialReadmePath(root: string): string {
  return join(root, TRIAL_README_FILE_NAME)
}

interface StoragePaths {
  files: string[]
}

/** مواضع حفظ الحالة خارج مجلد التثبيت + نسخة داخل جذر التثبيت. */
export function trialStoragePaths(root: string): StoragePaths {
  const files = [
    join(process.env.APPDATA || '', 'Vexnar', TRIAL_RECORD_NAME),
    join(root, TRIAL_RECORD_NAME),
    join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Vexnar', TRIAL_RECORD_NAME),
  ]
  return { files }
}

function atomicWrite(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}`
  writeFileSync(temp, content, 'utf8')
  renameSync(temp, file)
}

function readRegistryValue(): string | null {
  try {
    const output = execFileSync('reg.exe', ['query', REGISTRY_KEY, '/v', REGISTRY_VALUE], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    })
    const pattern = new RegExp(`^\\s*${REGISTRY_VALUE}\\s+REG_\\w+\\s+(.*)$`, 'im')
    const match = pattern.exec(output)
    return match && match[1] ? match[1].trim() : null
  } catch {
    return null
  }
}

function writeRegistryValue(json: string): boolean {
  try {
    const encoded = Buffer.from(json, 'utf8').toString('base64')
    execFileSync('reg.exe', ['add', REGISTRY_KEY, '/f'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5000,
    })
    execFileSync(
      'reg.exe',
      ['add', REGISTRY_KEY, '/v', REGISTRY_VALUE, '/t', 'REG_SZ', '/d', encoded, '/f'],
      { stdio: 'ignore', windowsHide: true, timeout: 5000 },
    )
    return true
  } catch {
    return false
  }
}

/** يقرأ كل نسخ الحالة الموجودة ويتحقق من كل واحدة. */
export function loadTrialCopies(root: string): RawTrialCopy[] {
  const copies: RawTrialCopy[] = []
  const { files } = trialStoragePaths(root)

  const regRaw = readRegistryValue()
  let regText = ''
  if (regRaw) {
    try {
      regText = Buffer.from(regRaw, 'base64').toString('utf8')
    } catch {
      regText = ''
    }
  }
  const regRecord = regText ? parseTrialRecord(regText) : null
  copies.push({
    location: REGISTRY_KEY,
    present: regRaw !== null && regRaw.length > 0,
    valid: regText.length > 0 && verifyLocalRecord(regRecord),
    record: regRecord,
  })

  for (const file of files) {
    let raw: string | null = null
    try {
      if (existsSync(file)) raw = readFileSync(file, 'utf8')
    } catch {
      raw = null
    }
    const present = raw !== null && raw.trim().length > 0
    const record = present ? parseTrialRecord(raw as string) : null
    copies.push({
      location: file,
      present,
      valid: present ? verifyLocalRecord(record) : false,
      record,
    })
  }

  return copies
}

/** يكتب الحالة في كل المواضع المتاحة (مهما تعذّر موضع واحد يُكمَل بالباقي). */
export function saveTrialRecord(root: string, token: string, lastSeenMs: number): { saved: number; total: number } {
  const record = createLocalRecord(token, lastSeenMs)
  const json = JSON.stringify(record)
  const { files } = trialStoragePaths(root)
  let saved = 0
  for (const file of files) {
    try {
      atomicWrite(file, json)
      saved += 1
    } catch {
      /* موضع غير قابل للكتابة — نُكمّل بالباقي */
    }
  }
  if (writeRegistryValue(json)) saved += 1
  return { saved, total: files.length + 1 }
}

/** يحدّث lastSeen في المواضع السليمة، ولا يسمح له بالرجوع إلى الوراء أبدًا. */
export function touchTrialLastSeen(root: string, nowMs: number = Date.now()): void {
  const copies = loadTrialCopies(root)
  const status = computeTrialStatus(copies, readHardwareSignals(), nowMs)
  if (!status.record || status.problem !== null) return
  const previous = Date.parse(status.lastSeen)
  const next = Math.max(Number.isFinite(previous) ? previous : 0, nowMs)
  const tokenResult = verifyTrialToken(status.record.token, readHardwareSignals())
  if (!tokenResult.ok) return
  saveTrialRecord(root, status.record.token, next)
}

export interface TrialServerResponse {
  ok: boolean
  active: boolean
  reason: 'expired' | 'revoked' | null
  token: string
  startedAt: number
  expiresAt: number
  serverNow: number
}

/** نداء HTTP قصير إلى خادم التجربة؛ يعيد null عند أي فشل/انقطاع. */
export async function requestTrialServer(
  path: '/claim' | '/check',
  body: Record<string, unknown>,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<TrialServerResponse | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? TRIAL_ONLINE_TIMEOUT_MS)
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(`${TRIAL_API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) return null
    const data = (await response.json()) as Partial<TrialServerResponse>
    if (
      !data ||
      data.ok !== true ||
      typeof data.token !== 'string' ||
      typeof data.active !== 'boolean' ||
      !Number.isFinite(data.serverNow) ||
      !Number.isFinite(data.startedAt) ||
      !Number.isFinite(data.expiresAt)
    ) {
      return null
    }
    return {
      ok: true,
      active: data.active,
      reason: data.reason === 'expired' || data.reason === 'revoked' ? data.reason : null,
      token: data.token,
      startedAt: Number(data.startedAt),
      expiresAt: Number(data.expiresAt),
      serverNow: Number(data.serverNow),
    }
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * فحص صامت من التطبيق أثناء التشغيل عند توفر الإنترنت.
 * لا يبدأ تجربة ولا يمددها؛ عند النجاح يخزّن التصريح الموقّع ووقت الخادم.
 */
export async function syncTrialWithServer(
  root: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<TrialStatus | null> {
  if (!IS_TRIAL_BUILD) return null
  const signals = readHardwareSignals()
  const identity = trialIdentity(signals)
  if (!identity) return null
  const copies = loadTrialCopies(root)
  const validRecord = copies.find((copy) => copy.present && copy.valid && copy.record)?.record
  if (!validRecord) return null

  const response = await requestTrialServer(
    '/check',
    { deviceKey: identity.deviceKey, token: validRecord.token },
    options,
  )
  if (!response) return null
  const verified = verifyTrialToken(response.token, signals)
  if (!verified.ok) return null

  saveTrialRecord(root, response.token, response.serverNow)
  return inspectTrial(root)
}

/** يحسب حالة التجربة الحالية من الملفات (بدون إنشاء سجل). */
export function inspectTrial(root: string = resolveTrialInstallRoot(), nowMs: number = Date.now()): TrialStatus {
  if (!IS_TRIAL_BUILD) {
    return {
      ...emptyStatus('full'),
      videoPath: trialVideoPath(root),
      readmePath: trialReadmePath(root),
    }
  }
  const status = computeTrialStatus(loadTrialCopies(root), readHardwareSignals(), nowMs)
  return { ...status, edition: 'trial', videoPath: trialVideoPath(root), readmePath: trialReadmePath(root) }
}

let cachedBlock: { at: number; blocked: boolean; reason: TrialProblem | null } | null = null

/** فحص سريع للوسيط (يُستخدم مع كل طلب HTTP) مع كاش قصير. */
export function trialHttpBlocked(root: string = resolveTrialInstallRoot()): {
  blocked: boolean
  reason: TrialProblem | null
} {
  const now = Date.now()
  if (!IS_TRIAL_BUILD) return { blocked: false, reason: null }
  if (cachedBlock && now - cachedBlock.at < 5000) return cachedBlock
  const status = inspectTrial(root, now)
  cachedBlock = { at: now, blocked: !status.active, reason: status.problem }
  return cachedBlock
}
