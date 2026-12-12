import { app } from 'electron'
import type { BrowserWindow } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { normalizeZoom, ZOOM_DEFAULT } from '../common/utils/zoom'

/**
 * حالة تكبير الواجهة، محفوظة في ملف واجهة مستقل داخل مجلد بيانات المستخدم
 * (app.getPath('userData')، وهو %APPDATA%\cosmetic-store في هذه النسخة)
 * خارج قاعدة البيانات حتى لا تدخل في التصدير/الاستعادة، وحتى تعمل قبل تسجيل الدخول.
 *
 * ملاحظة: تكبير Chromium في Electron مشترك بين كل النوافذ التي تحمّل نفس
 * الأصل (file://.../index.html)، لذلك التكبير قيمة واحدة لكل البرنامج
 * وليس لكل نافذة على حدة.
 */

interface UiState {
  zoom?: number
}

let cache: UiState | null = null

function statePath(): string {
  return join(app.getPath('userData'), 'ui-state.json')
}

function loadState(): UiState {
  if (cache) return cache
  cache = {}
  try {
    const file = statePath()
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as UiState
      if (parsed && typeof parsed === 'object') {
        cache = { zoom: typeof parsed.zoom === 'number' ? parsed.zoom : undefined }
      }
    }
  } catch {
    // ملف تالف أو غير قابل للقراءة — نبدأ من الإعدادات الافتراضية
    cache = {}
  }
  return cache
}

export function getZoom(): number {
  const stored = loadState().zoom
  return typeof stored === 'number' ? normalizeZoom(stored) : ZOOM_DEFAULT
}

export function setZoom(factor: number): number {
  const value = normalizeZoom(factor)
  const state = loadState()
  state.zoom = value
  try {
    const file = statePath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(state, null, 2), 'utf8')
  } catch {
    // تعذّر الحفظ لا يجب أن يمنع التكبير في الجلسة الحالية
  }
  return value
}

/** يطبّق التكبير المحفوظ على نافذة بعد اكتمال تحميلها (setZoomFactor تُعاد بعد التنقل) */
export function applySavedZoom(win: BrowserWindow): void {
  if (win.isDestroyed() || win.webContents.isDestroyed()) return
  try {
    win.webContents.setZoomFactor(getZoom())
  } catch {
    /* نافذة قيد الإغلاق */
  }
}
