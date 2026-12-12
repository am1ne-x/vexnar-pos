import React, { useCallback, useEffect, useState } from 'react'
import { Modal, Input, Tabs, Spin, Empty, Button, message, Tag } from 'antd'
import { SearchOutlined, ArrowRightOutlined, CheckOutlined, StarOutlined } from '@ant-design/icons'
import { api } from '../../api/client'
import { searchWebImages, type WebImageResult, type ImageProvider } from '../../utils/webImageSearch'
import { t } from '../../../common/i18n'

interface Props {
  open: boolean
  initialQuery: string
  onSelect: (dataUrl: string) => void
  onClose: () => void
}

export const ImageSearchModal: React.FC<Props> = ({ open, initialQuery, onSelect, onClose }) => {
  const [query, setQuery] = useState(initialQuery)
  const [provider, setProvider] = useState<ImageProvider>('openverse')
  const [results, setResults] = useState<WebImageResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searched, setSearched] = useState(false)
  const [detail, setDetail] = useState<WebImageResult | null>(null)
  const [downloading, setDownloading] = useState(false)

  const doSearch = useCallback(
    async (q: string, p: ImageProvider) => {
      const term = q.trim()
      if (!term) {
        message.warning(t('اكتب اسم المنتج أولاً'))
        return
      }
      setLoading(true)
      setError(null)
      setDetail(null)
      try {
        const items = await searchWebImages(term, p)
        setResults(items)
        setSearched(true)
        if (!items.length) setError(t('لا توجد نتائج — جرّب كلمات أخرى (يفضل اسم الماركة بالفرنسية أو الإنجليزية)'))
      } catch (e) {
        setResults([])
        setSearched(true)
        setError(e instanceof Error ? e.message : t('فشل البحث'))
      }
      setLoading(false)
    },
    []
  )

  // بحث تلقائي عند الفتح باسم المنتج
  useEffect(() => {
    if (open) {
      setQuery(initialQuery)
      setResults([])
      setError(null)
      setDetail(null)
      setSearched(false)
      if (initialQuery.trim()) doSearch(initialQuery, 'openverse')
      setProvider('openverse')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const changeProvider = (p: ImageProvider) => {
    setProvider(p)
    if (query.trim()) doSearch(query, p)
  }

  const useImage = async (item: WebImageResult) => {
    setDownloading(true)
    try {
      const res = (await api.images.fetch(item.fullUrl)) as { dataUrl?: string }
      if (!res?.dataUrl) throw new Error(t('تعذر تجهيز الصورة'))
      onSelect(res.dataUrl)
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('تعذر تنزيل الصورة'))
    }
    setDownloading(false)
  }

  return (
    <Modal
      title={<span><StarOutlined style={{ color: '#e6a817', marginInlineEnd: 6 }} />{t('البطاقة السحرية — صور المنتج من الإنترنت')}</span>}
      open={open}
      onCancel={onClose}
      footer={null}
      width={860}
      destroyOnClose
    >
      {detail ? (
        /* ── العرض التفصيلي ── */
        <div>
          <Button icon={<ArrowRightOutlined />} onClick={() => setDetail(null)} style={{ marginBottom: 12 }}>
            {t('رجوع للنتائج')}
          </Button>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <img
              src={detail.fullUrl}
              alt={detail.title}
              style={{ flex: '1 1 420px', maxHeight: 440, objectFit: 'contain', background: '#f5f6f8', borderRadius: 10, border: '1px solid #e3e7ee' }}
            />
            <div style={{ flex: '1 1 240px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 800, fontSize: 16 }}>{detail.title}</div>
              <div>
                {detail.width && detail.height && <Tag>{t('الأبعاد: {width} × {height}', { width: detail.width, height: detail.height })}</Tag>}
                <Tag style={{ marginInlineStart: 4 }}>{t('المصدر: {source}', { source: detail.source })}</Tag>
              </div>
              {detail.license && <div style={{ fontSize: 12, color: '#78909c' }}>{t('الترخيص: {license}', { license: detail.license })}</div>}
              <Button
                type="primary"
                size="large"
                icon={<CheckOutlined />}
                loading={downloading}
                onClick={() => useImage(detail)}
                style={{ marginTop: 8, background: '#2e9e5b', borderColor: '#2e9e5b' }}
              >
                {t('استخدام هذه الصورة')}
              </Button>
              <div style={{ fontSize: 11, color: '#90a4ae' }}>{t('ستُحفظ نسخة مضغوطة داخل البرنامج وتعمل دون إنترنت')}</div>
            </div>
          </div>
        </div>
      ) : (
        /* ── البحث والشبكة ── */
        <div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <Input.Search
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onSearch={(v) => doSearch(v, provider)}
              placeholder={t('اسم المنتج بالتفصيل...')}
              enterButton={<span><SearchOutlined /> {t('بحث')}</span>}
              size="large"
              loading={loading}
            />
          </div>
          <Tabs
            activeKey={provider}
            onChange={(k) => changeProvider(k as ImageProvider)}
            items={[
              { key: 'openverse', label: t('Openverse (منتجات)') },
              { key: 'wikimedia', label: t('Wikimedia (احتياطي)') },
            ]}
            style={{ marginBottom: 4 }}
          />
          {loading ? (
            <div style={{ textAlign: 'center', padding: 50 }}>
              <Spin size="large" />
              <div style={{ marginTop: 10, color: '#78909c' }}>{t('جارٍ البحث في الإنترنت...')}</div>
            </div>
          ) : error ? (
            <Empty description={error} style={{ padding: 30 }} />
          ) : !searched ? (
            <Empty description={t('اكتب اسم المنتج ثم اضغط بحث')} style={{ padding: 30 }} />
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                gap: 10,
                maxHeight: 420,
                overflowY: 'auto',
                padding: 2,
              }}
            >
              {results.map((it) => (
                <button
                  key={it.id}
                  onClick={() => setDetail(it)}
                  title={it.title}
                  style={{
                    border: '1px solid #e3e7ee',
                    borderRadius: 8,
                    background: '#fff',
                    cursor: 'pointer',
                    padding: 6,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontFamily: 'inherit',
                  }}
                >
                  <img
                    src={it.thumbUrl}
                    alt={it.title}
                    loading="lazy"
                    style={{ width: '100%', height: 110, objectFit: 'cover', borderRadius: 5, background: '#f5f6f8' }}
                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                  />
                  <span style={{ fontSize: 11, color: '#455a64', lineHeight: 1.4, height: 30, overflow: 'hidden' }}>{it.title}</span>
                </button>
              ))}
            </div>
          )}
          {searched && !loading && results.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 11, color: '#90a4ae', textAlign: 'center' }}>
              {t('اضغط على أي صورة لرؤيتها بالتفصيل — {count} نتيجة', { count: results.length })}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

export default ImageSearchModal
