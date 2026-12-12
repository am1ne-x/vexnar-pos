import React from 'react'
import { Button } from 'antd'
import { FileExcelOutlined, FilePdfOutlined } from '@ant-design/icons'
import type { Tone } from './StatCard'

interface Props {
  title: string
  /** وصف قصير تحت العنوان */
  desc?: string
  icon?: React.ReactNode
  tone?: Tone
  /** نوع التصدير في الخادم (sales | purchases | ...) — يظهر زرا PDF و Excel */
  exportType?: string
  onExport?: (type: string, format: string) => void
  /** عناصر إضافية في رأس البطاقة */
  extra?: React.ReactNode
  children: React.ReactNode
}

/** غلاف موحّد لأقسام التقارير: رأس نظيف + أزرار تصدير + محتوى */
export const ReportCard: React.FC<Props> = ({ title, desc, icon, tone = 'brand', exportType, onExport, extra, children }) => (
  <section className="rep-card" data-tone={tone}>
    <header className="rep-card-head">
      <div className="rep-card-head-main">
        {icon ? <span className="rep-card-icon">{icon}</span> : null}
        <div>
          <h3>{title}</h3>
          {desc ? <p className="rep-card-desc">{desc}</p> : null}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {extra}
        {exportType && onExport ? (
          <div className="rep-export">
            <Button size="small" icon={<FilePdfOutlined />} onClick={() => onExport(exportType, 'pdf')}>PDF</Button>
            <Button size="small" icon={<FileExcelOutlined />} onClick={() => onExport(exportType, 'excel')}>Excel</Button>
          </div>
        ) : null}
      </div>
    </header>
    <div className="rep-card-body">{children}</div>
  </section>
)

export default ReportCard