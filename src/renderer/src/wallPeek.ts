/** Match the headphones' hold gesture. Movement to a new tile takes precedence until this timer fires. */
export const WALL_HOLD_MS = 320

interface Size { width: number; height: number }

/** Enlarge the contained picture, without stretching it or counting its letterbox as video. */
export function peekScale(tile: Size, grid: Size, video: Size): number {
  if (Math.min(video.width, video.height, tile.width, tile.height, grid.width, grid.height) <= 0) return 1
  const current = Math.min(tile.width / video.width, tile.height / video.height)
  const fit = Math.min((grid.width - 24) / video.width, (grid.height - 24) / video.height)
  return Math.max(1, fit / current)
}

/** There is one preview per wall. A transform leaves the video element, its controls' layout and every slot untouched. */
export class WallPeek {
  private clear?: () => void

  reset(): void { this.clear?.() }

  show(tile: HTMLElement, grid: HTMLElement, cancel: () => void): (() => void) | undefined {
    const surface = tile.querySelector<HTMLElement>('.player-surface.is-active')
    const player = surface?.querySelector<HTMLElement>('.live-player.phase-playing:not(.audio-only)')
    const video = player?.querySelector('video')
    if (!surface || !player || !video || !tile.isConnected || document.fullscreenElement) return
    const start = tile.getBoundingClientRect(), area = grid.getBoundingClientRect()
    const scale = peekScale(start, area, { width: video.videoWidth, height: video.videoHeight })
    if (scale <= 1) return
    const x = area.left - start.left + (area.width - start.width) / 2
    const y = area.top - start.top + (area.height - start.height) / 2
    // The tile itself stays in place for hit testing. Read its geometry first so a
    // new Space press during the closing transition can reverse from the current frame.
    this.reset()
    tile.style.setProperty('--wall-zoom', `translate(${x}px, ${y}px) scale(${scale})`)
    tile.dataset.peek = 'open'
    grid.dataset.peeking = ''

    // The player can stop or move to another surface while the mouse is still down.
    const change = () => {
      if (!player.matches('.phase-playing:not(.audio-only)') || !tile.contains(video)) cancel()
    }
    const observer = new MutationObserver(change)
    observer.observe(player, { attributes: true, attributeFilter: ['class'] })
    observer.observe(tile, { childList: true, subtree: true })
    video.addEventListener('resize', cancel)
    document.addEventListener('fullscreenchange', cancel)
    const disconnect = () => {
      observer.disconnect()
      video.removeEventListener('resize', cancel)
      document.removeEventListener('fullscreenchange', cancel)
    }
    const clear = () => {
      if (this.clear !== clear) return
      this.clear = undefined
      disconnect()
      delete grid.dataset.peeking
      delete tile.dataset.peek
      tile.style.removeProperty('--wall-zoom')
    }
    this.clear = clear
    return () => {
      if (this.clear !== clear) return
      disconnect()
      delete grid.dataset.peeking
      tile.dataset.peek = 'leaving'
      const zoom = surface.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'transform')
      if (zoom) void zoom.finished.then(clear, clear)
      else clear()
    }
  }
}
