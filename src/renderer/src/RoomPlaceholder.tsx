import { LoaderCircle } from '@icons'

/** Occupies a column's slot while its room is being opened, so the row does not jump when it arrives. */
export function RoomPlaceholder({ label, width, error, onRetry, onRetryAll, onDismiss }: { label: string; width: number; error?: string; onRetry?: () => void
  /** Given when more than one room failed (a start while offline): tries them all again. */
  onRetryAll?: () => void; onDismiss?: () => void }) {
  return (
    <div className={`room-placeholder${error ? ' is-error' : ''}`} role="status" aria-label={`${error ? '打开失败：' : '正在打开'}${label}`}
      style={{ flex: `0 0 ${width}px`, width }}>
      <div className="room-placeholder-card">
        <div className="placeholder-head">
          <span className="skeleton skeleton-avatar" />
          <span className="placeholder-lines"><span className="skeleton" /><span className="skeleton short" /></span>
        </div>
        <p className="placeholder-state">{!error && <LoaderCircle size={14} className="spin" aria-hidden />}{error ? `${label} 打开失败` : `正在连接 ${label}`}</p>
        {error && <><p className="error" style={{ overflowWrap: 'anywhere' }}>{error}</p><button onClick={onRetry}>重试</button> {onRetryAll && <><button onClick={onRetryAll}>全部重试</button> </>}<button onClick={onDismiss}>移除此项</button></>}
        {!error && <div className="placeholder-rows" aria-hidden>
          {[78, 52, 66, 40, 70].map((width, i) => <span key={i} className="skeleton" style={{ width: `${width}%` }} />)}
        </div>}
      </div>
    </div>
  )
}
