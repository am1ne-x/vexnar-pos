import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  BINDING_FILE_NAME,
  bindingMatches,
  bindingProblemMessage,
  checkInstalledBinding,
  createBindingRecord,
  hashSignal,
  normalizeSignal,
  parseRecord,
  parseRegQueryOutput,
  readRegistryValue,
  resolveInstallRoot,
  serializeRecord,
  verifyBindingRecord,
  verifyRecordSignature,
} from '../../src/main/deviceBinding'

const MACHINE_A = { hw: '64E422FF-880A-559A-A03F-15F7096511BB', guid: '1FBB4B5E-53DD-4D64-873F-6B2020D62F92' }
const MACHINE_B = { hw: 'AAAAAAAA-1111-2222-3333-444455556666', guid: 'BBBBBBBB-7777-8888-9999-000011112222' }

describe('ربط النسخة بالحاسوب', () => {
  it('يطبّع القيم من السجل بإزالة الأقواس والمسافات وتوحيد الحالة', () => {
    expect(normalizeSignal('  {64e422ff-880a}  ')).toBe('64E422FF-880A')
    expect(normalizeSignal(null)).toBe('')
    expect(normalizeSignal(undefined)).toBe('')
  })

  it('يستخرج القيمة من مخرجات reg query حتى لو احتوت مسافات', () => {
    const output = [
      'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\SystemInformation',
      '    ComputerHardwareId    REG_SZ    {64e422ff-880a-559a-a03f-15f7096511bb}',
      '',
    ].join('\r\n')
    expect(parseRegQueryOutput(output, 'ComputerHardwareId')).toBe('{64e422ff-880a-559a-a03f-15f7096511bb}')
    expect(parseRegQueryOutput(output, 'MachineGuid')).toBeNull()
    expect(parseRegQueryOutput('', 'ComputerHardwareId')).toBeNull()
  })

  it('يقرأ ComputerHardwareId الحقيقي من هذا الجهاز', () => {
    const value = readRegistryValue('HKLM\\SYSTEM\\CurrentControlSet\\Control\\SystemInformation', 'ComputerHardwareId')
    expect(value === null || value.length > 0).toBe(true)
  })

  it('يوقّع السجل ويتحقق منه', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    expect(record.hw).toHaveLength(64)
    expect(record.guid).toHaveLength(64)
    expect(record.sig).toHaveLength(64)
    expect(verifyRecordSignature(record)).toBe(true)
    expect(verifyBindingRecord(record, MACHINE_A).ok).toBe(true)
  })

  it('يرفض السجل إذا عُدّل أي حقل', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    const tampered = { ...record, serial: 'VX-20261127-9999' }
    expect(verifyRecordSignature(tampered)).toBe(false)
    expect(verifyBindingRecord(tampered, MACHINE_A).problem).toBe('tampered')
  })

  it('يرفض جهازًا آخر بمجرد اختلاف الإشارتين', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    const result = verifyBindingRecord(record, MACHINE_B)
    expect(result.ok).toBe(false)
    expect(result.problem).toBe('mismatch')
  })

  it('يقبل الجهاز نفسه بعد إعادة تثبيت ويندوز (تغيّر MachineGuid وحده)', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    const afterFormat = { hw: MACHINE_A.hw, guid: 'NEW-GUID-AFTER-FORMAT-0000' }
    expect(bindingMatches(record, afterFormat)).toBe(true)
  })

  it('يقبل الجهاز نفسه إذا غاب ComputerHardwareId وطابق MachineGuid', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    expect(bindingMatches(record, { hw: '', guid: MACHINE_A.guid })).toBe(true)
  })

  it('يرفض إذا لم تتوفر أي إشارة على الجهاز', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    expect(bindingMatches(record, { hw: '', guid: '' })).toBe(false)
  })

  it('يرفض سجلًا بلا أي بصمة مخزّنة', () => {
    const record = createBindingRecord({ hw: '', guid: '' }, 'VX-1', '2026-11-27T10:00:00.000Z')
    expect(verifyRecordSignature(record)).toBe(true)
    expect(verifyBindingRecord(record, MACHINE_A).problem).toBe('mismatch')
  })

  it('يبقي البصمة مستقلة عن نوع الإشارة', () => {
    expect(hashSignal('hw', MACHINE_A.hw)).not.toBe(hashSignal('guid', MACHINE_A.hw))
    expect(hashSignal('hw', MACHINE_A.hw)).toBe(hashSignal('hw', MACHINE_A.hw.toLowerCase()))
  })

  it('يحفظ السجل ويقرؤه من JSON', () => {
    const record = createBindingRecord(MACHINE_A, 'VX-20261127-0001', '2026-11-27T10:00:00.000Z')
    const text = serializeRecord(record)
    expect(parseRecord(text)).toEqual(record)
    expect(parseRecord('ليس JSON')).toBeNull()
  })

  it('يستنتج جذر التثبيت من مسار التنفيذ', () => {
    expect(resolveInstallRoot('C:\\Users\\X\\AppData\\Local\\Vexnar\\app\\Vexnar.exe')).toBe(
      'C:\\Users\\X\\AppData\\Local\\Vexnar',
    )
  })

  it('يتخطى الفحص في التطوير', () => {
    const result = checkInstalledBinding({ execPath: 'C:\\dev\\dist\\win-unpacked\\Vexnar.exe', packaged: false })
    expect(result.ok).toBe(true)
    expect(result.skipped).toBe(true)
  })

  it('يتخطى الفحص في بناء غير مثبّت (بلا mysql وبلا ملف ربط)', () => {
    const result = checkInstalledBinding({ execPath: 'C:\\dev\\dist\\win-unpacked\\Vexnar.exe', packaged: true })
    expect(result.ok).toBe(true)
    expect(result.skipped).toBe(true)
  })

  it('يفحص تثبيت عميل بلا MySQL حتى عند حذف ملف الربط', () => {
    const root = mkdtempSync(join(tmpdir(), 'vexnar-client-bind-'))
    try {
      writeFileSync(join(root, 'role.txt'), 'client', 'utf8')
      const result = checkInstalledBinding({
        execPath: join(root, 'app', 'Vexnar.exe'),
        packaged: true,
        signals: MACHINE_A,
      })
      expect(result.ok).toBe(false)
      expect(result.problem).toBe('missing')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('يفحص تثبيتًا حقيقيًا: ملف موجود ومطابق', () => {
    const root = mkdtempSync(join(tmpdir(), 'vexnar-bind-'))
    try {
      mkdirSync(join(root, 'mysql', 'bin'), { recursive: true })
      writeFileSync(join(root, 'mysql', 'bin', 'mysqld.exe'), '')
      const record = createBindingRecord(MACHINE_A, 'VX-1', '2026-11-27T10:00:00.000Z')
      writeFileSync(join(root, BINDING_FILE_NAME), serializeRecord(record), 'utf8')

      const ok = checkInstalledBinding({
        execPath: join(root, 'app', 'Vexnar.exe'),
        packaged: true,
        signals: MACHINE_A,
      })
      expect(ok.ok).toBe(true)

      const other = checkInstalledBinding({
        execPath: join(root, 'app', 'Vexnar.exe'),
        packaged: true,
        signals: MACHINE_B,
      })
      expect(other.ok).toBe(false)
      expect(other.problem).toBe('mismatch')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('يعطي رسالة عربية واضحة لكل سبب رفض', () => {
    expect(bindingProblemMessage('mismatch')).toContain('مربوطة بحاسوب آخر')
    expect(bindingProblemMessage('missing')).toContain('أعد تثبيت')
    expect(bindingProblemMessage('tampered')).toContain('تعرّض للتعديل')
  })

  it('يقرأ قالب الربط غير المربوط المرفق في الحزمة ويتحقق من توقيعه', () => {
    const template = readFileSync(join(process.cwd(), 'tools', 'support', 'binding-single.dat'), 'utf8')
    const record = parseRecord(template)
    expect(record).not.toBeNull()
    expect(verifyRecordSignature(record!)).toBe(true)
    expect(record!.hw).toBe('')
    expect(record!.guid).toBe('')
    expect(record!.serial).toBe('')
  })
})
