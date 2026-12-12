/**
 * متجر الإعدادات: يجب أن يحتفظ بلغة قاعدة البيانات (language) لأنها ليست
 * مفتاحاً في سجل الإعدادات، وكانت buildSettingsMap تُسقطها فلا تُطبَّق عند الإقلاع.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getPublic = vi.hoisted(() => vi.fn())

vi.mock('../../src/renderer/api/client', () => ({
  api: { settings: { getPublic } },
  isElectron: () => false,
  isWebMode: () => true,
  getApiBase: () => '',
  clearAuthToken: vi.fn(),
}))

import { defaultSettings, useSettingsStore } from '../../src/renderer/stores/settingsStore'

describe('متجر الإعدادات', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSettingsStore.setState({
      settings: { ...defaultSettings },
      loading: false,
      loaded: false,
    })
  })

  it('يحتفظ بالغة القادمة من الإعدادات العامة ويعيدها للمستدعي', async () => {
    getPublic.mockResolvedValue({
      language: 'fr',
      store_name: 'Boutique',
      ui_theme: 'dark',
      currency: 'DZD',
    })

    const result = await useSettingsStore.getState().refresh()

    expect(result.language).toBe('fr')
    expect(useSettingsStore.getState().settings.language).toBe('fr')
    expect(useSettingsStore.getState().settings.store_name).toBe('Boutique')
    expect(useSettingsStore.getState().settings.ui_theme).toBe('dark')
    expect(useSettingsStore.getState().loaded).toBe(true)
  })

  it('لا يضيف لغة وهمية عند عدم وجودها في الإعدادات', async () => {
    getPublic.mockResolvedValue({ store_name: 'Boutique' })

    const result = await useSettingsStore.getState().refresh()

    expect(result.language).toBeUndefined()
    expect(useSettingsStore.getState().settings.store_name).toBe('Boutique')
  })
})
