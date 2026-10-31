import type { LiveStatus } from './types'

/** Custom scheme served by the main process; the renderer never sees the signed CDN address. */
export const STREAM_SCHEME = 'laplace-stream'
export const streamUrl = (roomId: number, qn: number, nonce: number | string): string => `${STREAM_SCHEME}://live/${roomId}?qn=${qn}&n=${nonce}`

/** Bilibili's 原画 (best available). The server answers with the best quality the account may use. */
export const DEFAULT_QN = 10000

export interface StreamQuality { qn: number; name: string }

/** The always-on-top picture window (our own, replacing Chromium's picture-in-picture). One at a time. */
export interface PopoutState {
  open: boolean
  roomId?: number
  title?: string
  subtitle?: string
  liveStatus?: LiveStatus
}
export const POPOUT_MIN_SIZE = { width: 256, height: 144 }
export const POPOUT_DEFAULT_SIZE = { width: 480, height: 270 }

/** What the player UI needs; CDN URLs stay in the main process. */
export interface StreamInfo {
  roomId: number
  liveStatus: LiveStatus
  qn: number
  qualities: StreamQuality[]
}
