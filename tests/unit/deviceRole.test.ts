import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getDeviceRole, isClient } from '../../src/main/deviceRole'

describe('دور الجهاز', () => {
  let appData: string

  beforeEach(() => {
    appData = mkdtempSync(join(tmpdir(), 'vexnar-role-'))
    vi.stubEnv('APPDATA', appData)
    vi.stubEnv('VEXNAR_ROLE', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(appData, { recursive: true, force: true })
  })

  function writeSettings(value: unknown): void {
    mkdirSync(join(appData, 'Vexnar'), { recursive: true })
    writeFileSync(join(appData, 'Vexnar', 'settings.json'), JSON.stringify({ deviceRole: value }), 'utf8')
  }

  it('يعتمد على متغيّر البيئة أولا', () => {
    vi.stubEnv('VEXNAR_ROLE', 'client')
    writeSettings('server')
    expect(getDeviceRole()).toBe('client')
  })

  it('يقرأ deviceRole من settings.json عند غياب المتغيّر', () => {
    writeSettings('client')
    expect(getDeviceRole()).toBe('client')
    expect(isClient()).toBe(true)
  })

  it('يعيد server افتراضيا عند غياب الملف أو قيمته', () => {
    expect(getDeviceRole()).toBe('server')
    writeSettings(undefined)
    expect(getDeviceRole()).toBe('server')
  })
})
