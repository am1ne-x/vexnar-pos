import { t } from '../../common/i18n'

/**
 * البحث عن صور المنتجات في الإنترنت (للبطاقة السحرية)
 * - Openverse: مجهول بدون مفتاح (حتى 20 نتيجة، ~1 طلب/ثانية)
 * - Wikimedia Commons: مفتوح CORS عبر origin=*
 * البحث يتم مباشرة من الواجهة — التنزيل يتم عبر الخادم (api.images.fetch)
 */

export interface WebImageResult {
  id: string
  title: string
  thumbUrl: string
  fullUrl: string
  width?: number
  height?: number
  source: string
  license?: string
  pageUrl?: string
}

export type ImageProvider = 'openverse' | 'wikimedia'

const FETCH_TIMEOUT = 20000

async function fetchJson(url: string): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (res.status === 429) throw new Error(t('كثرة الطلبات — انتظر قليلاً ثم أعد المحاولة'))
    if (!res.ok) throw new Error(t('خطأ في البحث ({status})', { status: res.status }))
    return await res.json()
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw new Error(t('انتهت مهلة البحث — تحقق من الإنترنت'))
    if (err instanceof TypeError) throw new Error(t('تعذر الاتصال بالإنترنت'))
    throw err
  } finally {
    clearTimeout(timer)
  }
}

interface OpenverseItem {
  id?: string
  title?: string
  thumbnail?: string
  url?: string
  width?: number
  height?: number
  license?: string
  foreign_landing_url?: string
}

export async function searchOpenverse(query: string, pageSize = 20): Promise<WebImageResult[]> {
  const q = query.trim()
  if (!q) return []
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${Math.min(20, Math.max(1, pageSize))}&filter_dead=false`
  const json = (await fetchJson(url)) as { results?: OpenverseItem[] }
  return (json.results || [])
    .filter((it) => it.thumbnail || it.url)
    .map((it, i) => ({
      id: `ov-${it.id || i}`,
      title: it.title || q,
      thumbUrl: it.thumbnail || it.url || '',
      fullUrl: it.url || it.thumbnail || '',
      width: it.width,
      height: it.height,
      source: 'Openverse',
      license: it.license,
      pageUrl: it.foreign_landing_url,
    }))
}

interface CommonsPage {
  title?: string
  imageinfo?: Array<{ url?: string; thumburl?: string; width?: number; height?: number; mime?: string; extmetadata?: { LicenseShortName?: { value?: string } } }>
}

export async function searchWikimedia(query: string, limit = 20): Promise<WebImageResult[]> {
  const q = query.trim()
  if (!q) return []
  const n = Math.min(20, Math.max(1, limit))
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
    `&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=${n}` +
    `&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=400`
  const json = (await fetchJson(url)) as { query?: { pages?: Record<string, CommonsPage> } }
  const pages = json.query?.pages || {}
  return Object.entries(pages)
    .map(([key, p], i) => {
      const info = p.imageinfo?.[0]
      if (!info?.url || info.mime === 'image/svg+xml') return null
      return {
        id: `wc-${key}-${i}`,
        title: (p.title || q).replace(/^File:/, '').replace(/_/g, ' '),
        thumbUrl: info.thumburl || info.url,
        fullUrl: info.url,
        width: info.width,
        height: info.height,
        source: 'Wikimedia',
        license: info.extmetadata?.LicenseShortName?.value,
      } as WebImageResult
    })
    .filter((x): x is WebImageResult => x !== null)
}

export async function searchWebImages(query: string, provider: ImageProvider): Promise<WebImageResult[]> {
  if (provider === 'wikimedia') return searchWikimedia(query)
  return searchOpenverse(query)
}
