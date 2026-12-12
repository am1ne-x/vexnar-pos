import React from 'react'
import { formatDZD } from '../../utils/format'

export const Money: React.FC<{ value: number | string | null | undefined; strong?: boolean; color?: string }> = ({ value, strong, color }) => {
  return <span style={{ fontWeight: strong ? 700 : 500, color: color || undefined, fontFamily: 'Tajawal, monospace', direction: 'ltr', display: 'inline-block' }}>{formatDZD(value)}</span>
}
