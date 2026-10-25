import { LoaderCircle } from 'lucide-react'

/** Occupies a column's slot while its room is being opened, so the row does not jump when it arrives. */
export function RoomPlaceholder({ label, width }: { label: string; width?: number }) {
  return (
    <div className="room-placeholder" role="status" aria-label={`正在打开${label}`}
      style={width ? { flex: `0 0 ${width}px`, width } : undefined}>
      <div className="room-placeholder-card">
        <div className="placeholder-head">
          <span className="skeleton skeleton-avatar" />
          <span className="placeholder-lines"><span className="skeleton" /><span className="skeleton short" /></span>
        </div>
        <p className="placeholder-state"><LoaderCircle size={14} className="spin" aria-hidden />正在连接 {label}</p>
        <div className="placeholder-rows" aria-hidden>
          {[78, 52, 66, 40, 70].map((width, i) => <span key={i} className="skeleton" style={{ width: `${width}%` }} />)}
        </div>
      </div>
    </div>
  )
}
