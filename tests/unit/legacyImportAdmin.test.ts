import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  installRootCandidates,
  loadMysqlAdminConfig,
  parseMysqlClientCnf,
} from '../../src/main/legacyImport/mysqlAdmin'
import { decideLegacyImportGate, needsLegacyImportUpgrade, type LegacyMarker } from '../../src/main/legacyImport/paths'

describe('إعداد MySQL الإداري للاستيراد', () => {
  it('يقرأ قسم [client] فقط ويتجاهل الأقسام الأخرى والتعليقات', () => {
    const parsed = parseMysqlClientCnf(
      '[mysqld]\nuser=other\nport=9999\n[client]\nuser=root\npassword=p@ss=word\nhost=127.0.0.1\nport=3307\n'
    )
    expect(parsed).toEqual({ user: 'root', password: 'p@ss=word', host: '127.0.0.1', port: 3307 })
  })

  it('يبني هوية root من root.cnf بمنفذ اتصال Vexnar الفعلي', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vx-rootcnf-'))
    try {
      writeFileSync(join(dir, 'root.cnf'), '[client]\nuser=root\npassword=secret\nhost=127.0.0.1\nport=3307\n', 'utf8')
      const admin = loadMysqlAdminConfig({ host: '127.0.0.1', port: 3309 }, [join(dir, 'missing'), dir])
      expect(admin).toEqual({ host: '127.0.0.1', port: 3309, user: 'root', password: 'secret', database: '' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('يرجع null إن لم توجد بيانات إدارية فيتابع المستورد بهوية التطبيق العادية', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vx-nocnf-'))
    try {
      expect(loadMysqlAdminConfig({ host: '127.0.0.1', port: 3307 }, [dir])).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('يرتب جذور التثبيت ويشمل جذر الحزمة المثبتة <install>\\app\\Vexnar.exe', () => {
    const roots = installRootCandidates(
      { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local', VEXNAR_LAUNCHER: 'D:\\Apps\\Vexnar\\Vexnar.exe' } as NodeJS.ProcessEnv,
      'D:\\Apps\\Vexnar\\app\\Vexnar.exe'
    )
    expect(roots[0]).toBe('D:\\Apps\\Vexnar')
    expect(roots).toContain('C:\\Users\\x\\AppData\\Local\\Vexnar')
    expect(roots.filter((r) => r === 'D:\\Apps\\Vexnar').length).toBe(1)
  })
})

describe('قرار بوابة الاستيراد وإعادة المحاولة', () => {
  const marker = (status: LegacyMarker['status']): LegacyMarker => ({
    version: 1,
    status,
    at: '2026-12-31T00:00:00.000Z',
  })
  const base = { clientMode: false, trialBuild: false, productCount: 0 }

  it('يعيد المحاولة تلقائيًا بعد علامة failed ما دامت قاعدة Vexnar فارغة', () => {
    expect(decideLegacyImportGate({ ...base, marker: marker('failed') })).toBe('run')
  })

  it('لا يعيد الاستيراد بعد النجاح أو التخطي أو انتهاء البحث', () => {
    for (const status of ['imported', 'none-found', 'skipped-existing-data', 'skipped-by-user'] as const) {
      expect(decideLegacyImportGate({ ...base, marker: marker(status) })).toBe('skip')
    }
  })

  it('يعلّم وجود بيانات سابقة إذا كانت قاعدة Vexnar غير فارغة', () => {
    expect(decideLegacyImportGate({ ...base, productCount: 3, marker: null })).toBe('mark-existing')
    expect(decideLegacyImportGate({ ...base, productCount: 3, marker: marker('failed') })).toBe('mark-existing')
  })

  it('يتخطى العميل والنسخة التجريبية والمعطّل وقاعدة Vexnar غير الجاهزة', () => {
    expect(decideLegacyImportGate({ ...base, marker: null, clientMode: true })).toBe('skip')
    expect(decideLegacyImportGate({ ...base, marker: null, trialBuild: true })).toBe('skip')
    expect(decideLegacyImportGate({ ...base, marker: null, disabled: true })).toBe('skip')
    expect(decideLegacyImportGate({ ...base, marker: null, productCount: null })).toBe('skip')
  })
})

describe('قرار ترقية المنتجات المستوردة سابقًا', () => {
  const marker = (patch: Partial<LegacyMarker> = {}): LegacyMarker => ({
    version: 1,
    status: 'imported',
    at: '2026-12-31T00:00:00.000Z',
    source: 'MySQL — boutique (MySQL)',
    ...patch,
  })

  it('يطبّق الترقية على استيراد قاعدة محل قديم لم تُطبَّق عليه قواعد الإصدار 2', () => {
    expect(needsLegacyImportUpgrade(marker())).toBe(true)
    expect(needsLegacyImportUpgrade(marker({ rulesVersion: 1 }))).toBe(true)
    expect(needsLegacyImportUpgrade(marker({ rulesVersion: 2 }))).toBe(false)
  })

  it('لا يطبّقها على Excel/CSV ولا على الحالات غير المستوردة', () => {
    expect(needsLegacyImportUpgrade(marker({ source: 'ملف Excel/CSV — produits.xlsx' }))).toBe(false)
    expect(needsLegacyImportUpgrade(marker({ status: 'failed' }))).toBe(false)
    expect(needsLegacyImportUpgrade(marker({ status: 'skipped-existing-data' }))).toBe(false)
    expect(needsLegacyImportUpgrade(marker({ status: 'skipped-by-user' }))).toBe(false)
    expect(needsLegacyImportUpgrade(marker({ status: 'none-found' }))).toBe(false)
    expect(needsLegacyImportUpgrade(null)).toBe(false)
  })
})
