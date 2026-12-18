import type { OverlayVideoPosition } from '@shared/overlay'
import type { PlayerUiState } from '@shared/player'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'

const clamp = (n: number): number => Math.max(0, Math.min(1, n))

/** The interaction layer follows the decoded picture's real aspect ratio, above the picture drawn under this page. */
export function OverlayVideoEditor({ roomId, position, onChange }: {
  roomId: number; position: OverlayVideoPosition; onChange: (value: OverlayVideoPosition) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [player, setPlayer] = useState<PlayerUiState>()
  const drag = useRef<{ id: number; x: number; y: number; position: OverlayVideoPosition; slackX: number; slackY: number }>(undefined)
  useLayoutEffect(() => {
    const read = () => { const r = root.current!.getBoundingClientRect(); setViewport({ width: r.width, height: r.height }) }
    const observer = new ResizeObserver(read)
    observer.observe(root.current!); read()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let alive = true, pushed = false
    const off = window.api.player.onUiChanged(next => { if (next?.roomId === roomId) { pushed = true; setPlayer(next) } })
    void window.api.player.uiState(roomId).then(next => { if (alive && !pushed) setPlayer(next) }).catch(() => {})
    return () => { alive = false; off() }
  }, [roomId])
  const size = player?.videoSize
  const scale = size ? Math.min(viewport.width / size.width, viewport.height / size.height) : 0
  const width = size ? size.width * scale : 0, height = size ? size.height * scale : 0
  const slackX = Math.max(0, viewport.width - width), slackY = Math.max(0, viewport.height - height)
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const start = drag.current
    if (!start || event.pointerId !== start.id) return
    onChange({ x: start.slackX > 0.5 ? clamp(start.position.x + (event.clientX - start.x) / start.slackX) : start.position.x,
      y: start.slackY > 0.5 ? clamp(start.position.y + (event.clientY - start.y) / start.slackY) : start.position.y })
  }
  return <div className="overlay-video-editor" ref={root}>
    {player?.phase === 'playing' && !player.audioOnly && width > 0 && height > 0
      ? <div className="overlay-video-drag" role="group" aria-label="拖动直播画面" tabIndex={0}
        style={{ left: slackX * position.x, top: slackY * position.y, width, height }}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, position, slackX, slackY }
        }} onPointerMove={move} onPointerUp={event => { move(event); drag.current = undefined }}
        onPointerCancel={() => { drag.current = undefined }} onLostPointerCapture={() => { drag.current = undefined }}
        onKeyDown={event => {
          const dx = event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0
          const dy = event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0
          if (dx || dy) { event.preventDefault(); onChange({ x: slackX > 0.5 ? clamp(position.x + dx / slackX) : position.x, y: slackY > 0.5 ? clamp(position.y + dy / slackY) : position.y }) }
        }}><span>拖动画面，完成后点「保存位置」</span></div>
      : <p className="overlay-position-wait" role="status">等待画面加载后可拖动</p>}
  </div>
}
