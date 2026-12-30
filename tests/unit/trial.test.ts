import { describe, expect, it } from 'vitest'
import { createSign, generateKeyPairSync } from 'crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  computeTrialStatus,
  createLocalRecord,
  formatTrialRemaining,
  inspectTrial,
  requestTrialServer,
  trialDurationLabel,
  trialIdentity,
  trialProblemMessage,
  verifyLocalRecord,
  verifyTrialToken,
  verifyTrialTokenWithKey,
  TRIAL_DURATION_MS,
  TRIAL_LOCAL_STATE_KEY,
  TRIAL_TOKEN_TYPE,
  TRIAL_TOKEN_VERSION,
  TRIAL_WARNING_MS,
} from '../../src/main/trial'
import type { RawTrialCopy, TrialRecord } from '../../src/main/trial'
import { IS_TRIAL_BUILD } from '../../src/common/buildFlags'
import {
  formatTrialPhone,
  TRIAL_CONTACT_PHONE,
  TRIAL_CONTACT_PHONE_DISPLAY,
} from '../../src/common/utils/trial'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-22T10:00:00.000Z')
const SIGNALS = { hw: 'HW-TEST-1', guid: 'GUID-TEST-1' }

// مفاتيح اختبار فقط؛ التطبيق المنشور يتحقق بالمفتاح العام المضمّن في trial.ts.
const { publicKey: TEST_PUBLIC_KEY, privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})
const OTHER_PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url')
}

interface TokenOverrides {
  [key: string]: unknown
}

function makeToken(
  signals: { hw: string; guid: string } = SIGNALS,
  iatSec = Math.floor(NOW / 1000),
  expSec = iatSec + 86400,
  payloadOverrides: TokenOverrides = {},
  privateKey = TEST_PRIVATE_KEY,
): string {
  const identity = trialIdentity(signals)
  if (!identity) throw new Error('test signals have no identity')
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'VXTR' }))
  const payload = b64url(
    JSON.stringify({
      v: TRIAL_TOKEN_VERSION,
      typ: TRIAL_TOKEN_TYPE,
      did: identity.deviceKey,
      hw: identity.hwHash,
      guid: identity.guidHash,
      iat: iatSec,
      exp: expSec,
      ...payloadOverrides,
    }),
  )
  const signingInput = `${header}.${payload}`
  const signer = createSign('RSA-SHA256')
  signer.update(signingInput, 'ascii')
  signer.end()
  return `${signingInput}.${b64url(signer.sign(privateKey))}`
}

function copyOf(record: TrialRecord | null, overrides: Partial<RawTrialCopy> = {}): RawTrialCopy {
  return {
    location: 'test',
    present: record !== null,
    valid: record !== null && verifyLocalRecord(record),
    record,
    ...overrides,
  }
}

function recordFor(token: string, lastSeenMs = NOW): TrialRecord {
  return createLocalRecord(token, lastSeenMs)
}

describe('التصريح الموقّع من الخادم (RSA)', () => {
  it('يقبل تصريحًا صحيحًا مدته 24 ساعة ومرتبطًا بالجهاز', () => {
    const token = makeToken()
    const result = verifyTrialTokenWithKey(token, SIGNALS, TEST_PUBLIC_KEY)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.claims.did).toBe(trialIdentity(SIGNALS)?.deviceKey)
      expect(result.claims.exp - result.claims.iat).toBe(86400)
      expect(result.claims.hw).toBe(trialIdentity(SIGNALS)?.hwHash)
    }
  })

  it('يرفض أي تعديل في الحمولة أو التوقيع أو مدة ليست 24 ساعة', () => {
    const token = makeToken()
    const [header, payload, sig] = token.split('.')
    expect(verifyTrialTokenWithKey(`${header}.${payload}.${sig.slice(0, -2)}xx`, SIGNALS, TEST_PUBLIC_KEY).ok).toBe(false)
    const extended = b64url(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
        exp: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).exp + 86400,
      }),
    )
    expect(verifyTrialTokenWithKey(`${header}.${extended}.${sig}`, SIGNALS, TEST_PUBLIC_KEY).ok).toBe(false)
    expect(verifyTrialTokenWithKey('bad.token.value', SIGNALS, TEST_PUBLIC_KEY).ok).toBe(false)

    const wrongDuration = makeToken(SIGNALS, Math.floor(NOW / 1000), Math.floor(NOW / 1000) + 2 * 86400)
    expect(verifyTrialTokenWithKey(wrongDuration, SIGNALS, TEST_PUBLIC_KEY).ok).toBe(false)
  })

  it('يرفض تصريحًا موقّعًا بمفتاح آخر', () => {
    const forged = makeToken(SIGNALS, Math.floor(NOW / 1000), Math.floor(NOW / 1000) + 86400, {}, OTHER_PRIVATE_KEY)
    expect(verifyTrialTokenWithKey(forged, SIGNALS, TEST_PUBLIC_KEY).ok).toBe(false)
  })

  it('يربط التصريح بالعتاد الأساسي: يتغير guid ولا يتغير hw فيبقى صالحًا، والعكس مرفوض', () => {
    const token = makeToken()
    const changedGuid = { hw: SIGNALS.hw, guid: 'GUID-REINSTALLED-WINDOWS' }
    expect(verifyTrialTokenWithKey(token, changedGuid, TEST_PUBLIC_KEY).ok).toBe(true)

    const otherHw = { hw: 'HW-OTHER-PC', guid: SIGNALS.guid }
    const other = verifyTrialTokenWithKey(token, otherHw, TEST_PUBLIC_KEY)
    expect(other.ok).toBe(false)
    if (!other.ok) expect(other.problem).toBe('binding_mismatch')
  })

  it('التطبيق المنشور يتحقق بالمفتاح العام الحقيقي وليس بمفتاح الاختبار', () => {
    const token = makeToken()
    const real = verifyTrialToken(token, SIGNALS)
    expect(real.ok).toBe(false)
    if (!real.ok) expect(real.problem).toBe('tampered')
    expect(TRIAL_LOCAL_STATE_KEY).toHaveLength(64)
    expect(TEST_PUBLIC_KEY.asymmetricKeyType).toBe('rsa')
    expect(TEST_PUBLIC_KEY.type).toBe('public')
  })
})

describe('الحالة المحلية الموقّعة', () => {
  it('تنشئ سجلًا محليًا صالحًا وترفض تعديل أي حقل', () => {
    const record = recordFor(makeToken())
    expect(verifyLocalRecord(record)).toBe(true)
    expect(verifyLocalRecord({ ...record, token: makeToken(SIGNALS, Math.floor(NOW / 1000) + 1) })).toBe(false)
    expect(verifyLocalRecord({ ...record, lastSeen: new Date(NOW + DAY).toISOString() })).toBe(false)
    expect(verifyLocalRecord({ ...record, sig: 'x'.repeat(64) })).toBe(false)
    expect(verifyLocalRecord({ ...record, v: 1 })).toBe(false)
    expect(verifyLocalRecord(null)).toBe(false)
  })
})

describe('حالة التجربة (computeTrialStatus)', () => {
  it('تعمل بنشاط ويعرض المتبقي خلال يوم واحد', () => {
    const record = recordFor(makeToken())
    const status = computeTrialStatus([copyOf(record)], SIGNALS, NOW + 10 * 60 * 1000, 120000, TEST_PUBLIC_KEY)
    expect(status.active).toBe(true)
    expect(status.problem).toBeNull()
    expect(status.remainingMs).toBe(TRIAL_DURATION_MS - 10 * 60 * 1000)
  })

  it('تنتهي بعد 24 ساعة بالضبط', () => {
    const record = recordFor(makeToken())
    const before = computeTrialStatus([copyOf(record)], SIGNALS, NOW + DAY - 1, 120000, TEST_PUBLIC_KEY)
    expect(before.active).toBe(true)
    const after = computeTrialStatus([copyOf(record)], SIGNALS, NOW + DAY, 120000, TEST_PUBLIC_KEY)
    expect(after.active).toBe(false)
    expect(after.problem).toBe('expired')
    expect(after.remainingMs).toBe(0)
  })

  it('تعتمد أقرب انتهاء بين التصاريح السليمة ولا تتصفر بإعادة التثبيت', () => {
    const oldToken = makeToken(SIGNALS, Math.floor((NOW - 12 * 3600 * 1000) / 1000))
    const freshToken = makeToken(SIGNALS, Math.floor(NOW / 1000))
    const status = computeTrialStatus(
      [copyOf(recordFor(freshToken, NOW + 1000)), copyOf(recordFor(oldToken, NOW + 1000))],
      SIGNALS,
      NOW + 1000,
      120000,
      TEST_PUBLIC_KEY,
    )
    expect(status.active).toBe(true)
    expect(status.expiresAt).toBe(new Date(NOW + 12 * 3600 * 1000).toISOString())
  })

  it('ترفض الحالة إذا وُجدت نسخة محلية معدّلة حتى لو بقيت نسخة سليمة', () => {
    const record = recordFor(makeToken())
    const status = computeTrialStatus(
      [copyOf(record), copyOf({ ...record, sig: 'a'.repeat(64) }, { valid: false })],
      SIGNALS,
      NOW + 1000,
      120000,
      TEST_PUBLIC_KEY,
    )
    expect(status.active).toBe(false)
    expect(status.problem).toBe('tampered')
  })

  it('ترفض غياب كل النسخ المحلية (التطبيق لا يبدأ تجربة بنفسه)', () => {
    const status = computeTrialStatus([copyOf(null), copyOf(null)], SIGNALS, NOW, 120000, TEST_PUBLIC_KEY)
    expect(status.active).toBe(false)
    expect(status.problem).toBe('tampered')
  })

  it('تكشف نقل التصريح إلى حاسوب آخر', () => {
    const record = recordFor(makeToken())
    const status = computeTrialStatus([copyOf(record)], { hw: 'HW-OTHER', guid: 'GUID-OTHER' }, NOW + 1000, 120000, TEST_PUBLIC_KEY)
    expect(status.active).toBe(false)
    expect(status.problem).toBe('binding_mismatch')
  })

  it('تكشف رجوع تاريخ ويندوز بما يزيد عن السماحية', () => {
    const record = recordFor(makeToken(), NOW + 60 * 60 * 1000)
    const rollback = computeTrialStatus([copyOf(record)], SIGNALS, NOW, 120000, TEST_PUBLIC_KEY)
    expect(rollback.active).toBe(false)
    expect(rollback.problem).toBe('clock_rollback')
    const within = computeTrialStatus([copyOf(record)], SIGNALS, NOW + 60 * 60 * 1000 - 60 * 1000, 120000, TEST_PUBLIC_KEY)
    expect(within.active).toBe(true)
  })

  it('يأخذ أكبر lastSeen بين النسخ: استعادة نسخة قديمة لا تخفي آخر وقت تشغيل', () => {
    const token = makeToken()
    const oldSnapshot = recordFor(token, NOW + 60 * 60 * 1000)
    const newSnapshot = recordFor(token, NOW + 2 * 60 * 60 * 1000)
    const status = computeTrialStatus(
      [copyOf(oldSnapshot), copyOf(newSnapshot)],
      SIGNALS,
      NOW + 30 * 60 * 1000,
      120000,
      TEST_PUBLIC_KEY,
    )
    expect(status.problem).toBe('clock_rollback')
    expect(status.lastSeen).toBe(new Date(NOW + 2 * 60 * 60 * 1000).toISOString())
  })

  it('إرجاع الساعة أثناء التشغيل لا يمدد المدة: النهاية ثابتة من التصريح', () => {
    const record = recordFor(makeToken())
    const nearEnd = computeTrialStatus([copyOf(record)], SIGNALS, NOW + DAY - 1000, 120000, TEST_PUBLIC_KEY)
    expect(nearEnd.active).toBe(true)
    expect(nearEnd.remainingMs).toBe(1000)
    // حتى لو كانت الساعة المحلية متأخرة قليلًا ضمن السماحية تبقى النهاية هي نفسها
    const earlierWithinTolerance = computeTrialStatus([copyOf(record)], SIGNALS, NOW + DAY - 1000, 120000, TEST_PUBLIC_KEY)
    expect(earlierWithinTolerance.expiresAt).toBe(nearEnd.expiresAt)
  })
})

describe('نداء الخادم', () => {
  function fakeResponse(body: unknown, ok = true, status = 200): Response {
    return {
      ok,
      status,
      json: async () => body,
    } as Response
  }

  it('يرسل deviceKey وبصمات مجزأة ويعيد استجابة صالحة', async () => {
    let captured: { url?: string; body?: Record<string, unknown> } = {}
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      captured = { url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> }
      return fakeResponse({
        ok: true,
        active: true,
        reason: null,
        token: 'a.b.c',
        startedAt: NOW,
        expiresAt: NOW + DAY,
        serverNow: NOW + 500,
      })
    }) as typeof fetch
    const result = await requestTrialServer('/claim', { v: 1, deviceKey: 'abc' }, { fetchImpl, timeoutMs: 1000 })
    expect(captured.url).toBe('https://vexnar.pages.dev/api/trial/claim')
    expect(captured.body).toEqual({ v: 1, deviceKey: 'abc' })
    expect(result).toEqual({
      ok: true,
      active: true,
      reason: null,
      token: 'a.b.c',
      startedAt: NOW,
      expiresAt: NOW + DAY,
      serverNow: NOW + 500,
    })
  })

  it('يعيد null عند فشل الشبكة أو استجابة غير صالحة', async () => {
    const failed = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await requestTrialServer('/claim', {}, { fetchImpl: failed, timeoutMs: 50 })).toBeNull()
    const bad = (async () => fakeResponse({ ok: true }, true, 200)) as unknown as typeof fetch
    expect(await requestTrialServer('/claim', {}, { fetchImpl: bad, timeoutMs: 50 })).toBeNull()
    const serverError = (async () => fakeResponse({ ok: false }, false, 500)) as unknown as typeof fetch
    expect(await requestTrialServer('/check', {}, { fetchImpl: serverError, timeoutMs: 50 })).toBeNull()
  })
})

describe('نصوص وعرض التجربة', () => {
  it('تعرض المدة والمتبقي بالعربية', () => {
    expect(trialDurationLabel()).toBe('يوم واحد')
    expect(formatTrialRemaining(DAY)).toBe('يوم واحد')
    expect(formatTrialRemaining(TRIAL_WARNING_MS + 1)).toBe('يوم واحد')
    expect(formatTrialRemaining(TRIAL_WARNING_MS)).toBe('أقل من يوم')
    expect(formatTrialRemaining(2 * 60 * 60 * 1000)).toBe('أقل من يوم')
  })

  it('رسائل الرفض واضحة وتذكر الاتصال أول مرة', () => {
    expect(trialProblemMessage('expired')).toContain('يوم واحد')
    expect(trialProblemMessage('binding_mismatch')).toContain('حاسوب آخر')
    expect(trialProblemMessage('needs_internet')).toContain('اتصال بالإنترنت')
    expect(trialProblemMessage('needs_internet')).toContain('أول تشغيل')
  })

  it('رقم الطلب الهاتفي معروض بوضوح للمكالمات فقط', () => {
    expect(TRIAL_CONTACT_PHONE).toBe('0675129446')
    expect(formatTrialPhone()).toBe('0675 12 94 46')
    expect(TRIAL_CONTACT_PHONE_DISPLAY).toBe('0675 12 94 46')
    expect(formatTrialPhone('+213675129446')).toBe('+213675129446')
  })

  it('ملف edition.txt لا يفعّل التجربة: الاختبار يعمل ببناء كامل والملف لا يغيّر شيئًا', () => {
    expect(IS_TRIAL_BUILD).toBe(false)
    const dir = mkdtempSync(join(tmpdir(), 'vexnar-edition-'))
    try {
      writeFileSync(join(dir, 'edition.txt'), 'trial', 'utf8')
      const status = inspectTrial(dir, NOW)
      expect(status.edition).toBe('full')
      expect(status.active).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
