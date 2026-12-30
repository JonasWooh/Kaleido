import type Mpegts from 'mpegts.js'
import type Hls from 'hls.js'

const destroyed = new WeakSet<Mpegts.Player>()
/** Defer out of the library's event stack; destroy already owns unload and detach. */
export function teardown(player: Mpegts.Player): void {
  if (destroyed.has(player)) return
  destroyed.add(player)
  try { player.pause() } catch { /* attachment may not have completed */ }
  queueMicrotask(() => { try { player.destroy() } catch (error) { console.warn('[player] teardown failed', error) } })
}

let library: Promise<typeof Mpegts> | undefined
export const loadLibrary = (): Promise<typeof Mpegts> => (library ??= import('mpegts.js').then((m) => m.default))

/**
 * hls.js plays the rooms that only offer HLS. The light build (no subtitles, alternate audio or DRM) reads fMP4 with
 * H.264, H.265 or AV1 and MPEG-TS with H.264. Its UMD file is the one that carries its own worker (a blob, like
 * mpegts.js's); the ES module build would demux on the page's thread. Loaded the first time an HLS room plays.
 */
let hlsLibrary: Promise<typeof Hls> | undefined
export const loadHls = (): Promise<typeof Hls> => (hlsLibrary ??= import('hls.js/dist/hls.light.min.js').then((m) => m.default))
const stoppedHls = new WeakSet<Hls>()
/** Stops loading at once; the rest is deferred out of hls.js's event stack, as for mpegts.js. */
export function teardownHls(player: Hls): void {
  if (stoppedHls.has(player)) return
  stoppedHls.add(player)
  try { player.stopLoad() } catch { /* never started */ }
  queueMicrotask(() => { try { player.destroy() } catch (error) { console.warn('[player] teardown failed', error) } })
}

/** Troubleshooting switch: `localStorage['player.worker.v1'] = 'off'` plays on the main thread (read at each connect). */
const WORKER_KEY = 'player.worker.v1'
export function workerEnabled(): boolean {
  try { return localStorage.getItem(WORKER_KEY) !== 'off' } catch { return true }
}
