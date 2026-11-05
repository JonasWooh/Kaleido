import type { DisplayPreferences } from './community'
import type { LiveStatus } from './types'
/** Always-on-top transparent danmaku window for one open room. */
export type OverlayMode = 'list' | 'scroll'

export interface OverlayPreferences {
  /** `list`: newest at the bottom, each line fades out; `scroll`: lines fly right to left. */
  mode: OverlayMode
  fontSize: number
  /** Background opacity, 0 (fully transparent) to 0.9. */
  background: number
  /** How long a line stays in list mode, in seconds. */
  fadeSeconds: number
  showDanmaku: boolean
  showSuperChat: boolean
  /** Paid (battery) gifts and 大航海 only; free gifts would flood the window. */
  showGift: boolean
  /** Moves the room's picture into this window, under the messages. Off by default. */
  showVideo: boolean
}

export interface OverlayState {
  open: boolean
  roomId?: number
  roomName?: string
  liveStatus?: LiveStatus
  /** Locked: clicks pass through to whatever is underneath, and the toolbar is hidden. */
  locked: boolean
  display?: DisplayPreferences
  preferences: OverlayPreferences
  /** Global lock/unlock shortcut and whether the system let us register it. */
  shortcut: string
  shortcutRegistered: boolean
}

export const OVERLAY_SHORTCUT = 'CommandOrControl+Alt+L'
export const OVERLAY_SHORTCUT_LABEL = 'Ctrl+Alt+L'
export const OVERLAY_MIN_SIZE = { width: 240, height: 120 }

export const DEFAULT_OVERLAY_PREFERENCES: OverlayPreferences = {
  mode: 'list', fontSize: 18, background: 0.25, fadeSeconds: 20, showDanmaku: true, showSuperChat: true, showGift: true, showVideo: false,
}
const LIMITS = { fontSize: [12, 40], background: [0, 0.9], fadeSeconds: [5, 120] } as const

const inRange = (value: unknown, [min, max]: readonly [number, number]): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

export function normalizeOverlayPreferences(value: unknown): OverlayPreferences {
  const v = value && typeof value === 'object' ? value as Partial<OverlayPreferences> : {}
  const d = DEFAULT_OVERLAY_PREFERENCES
  return {
    mode: v.mode === 'list' || v.mode === 'scroll' ? v.mode : d.mode,
    fontSize: inRange(v.fontSize, LIMITS.fontSize) ? Math.round(v.fontSize) : d.fontSize,
    background: inRange(v.background, LIMITS.background) ? v.background : d.background,
    fadeSeconds: inRange(v.fadeSeconds, LIMITS.fadeSeconds) ? Math.round(v.fadeSeconds) : d.fadeSeconds,
    showDanmaku: typeof v.showDanmaku === 'boolean' ? v.showDanmaku : d.showDanmaku,
    showSuperChat: typeof v.showSuperChat === 'boolean' ? v.showSuperChat : d.showSuperChat,
    showGift: typeof v.showGift === 'boolean' ? v.showGift : d.showGift,
    showVideo: typeof v.showVideo === 'boolean' ? v.showVideo : d.showVideo,
  }
}

export function validOverlayPatch(value: unknown): value is Partial<OverlayPreferences> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return Object.keys(v).every((key) => key in DEFAULT_OVERLAY_PREFERENCES) &&
    (v.mode === undefined || v.mode === 'list' || v.mode === 'scroll') &&
    (v.fontSize === undefined || inRange(v.fontSize, LIMITS.fontSize)) &&
    (v.background === undefined || inRange(v.background, LIMITS.background)) &&
    (v.fadeSeconds === undefined || inRange(v.fadeSeconds, LIMITS.fadeSeconds)) &&
    ['showDanmaku', 'showSuperChat', 'showGift', 'showVideo'].every((key) => v[key] === undefined || typeof v[key] === 'boolean')
}

export const OVERLAY_LIMITS = LIMITS
