/** The 回看 bar is drawn at most this often: what moves on it by itself moves a few px a second. */
export const FRAME_MS = 30
/** Shown, with nothing on it moving: the end of a finished recording, a picture paused on one. */
export const IDLE_MS = 250
/**
 * Up only because the picture is not playing (paused, loading), with no pointer or keyboard on it: a paused picture falls
 * behind by a second each second, which is a fraction of a pixel on any recording worth a bar. A timer, not every frame:
 * left paused for hours, the bar no longer wakes a 360 Hz display for nothing.
 */
export const QUIET_MS = 1000

export interface SeekActivity {
  /** The pointer is over the picture, or the keyboard is in its controls. */
  shown: boolean
  /** Pressed, dragged, or stepped with the keys. */
  handled: boolean
  /** A glide, a refit or a place asked for is under way, or the tip is up. */
  animating: boolean
  /** The recording is being added to, or the picture plays along it. */
  moving: boolean
}

/** How the bar is drawn next: on the display's frames at most every `every` ms, or by a timer. */
export function seekCadence(activity: SeekActivity): { by: 'frame' | 'timer'; every: number } {
  if (activity.handled || activity.animating) return { by: 'frame', every: FRAME_MS }
  if (!activity.shown) return { by: 'timer', every: QUIET_MS }
  return { by: 'frame', every: activity.moving ? FRAME_MS : IDLE_MS }
}
