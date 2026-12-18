import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { DEFAULT_PALETTE, validPalette, type Palette } from '../../shared/palette'
import { STORAGE_KEYS } from '../../shared/storageKeys'

export type ThemePreference = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const STORAGE_KEY = STORAGE_KEYS.theme
/** Slower in the middle than the usual ease-out, which covers most of the window in its first frames. */
const THEME_REVEAL_MS = 480
const ORDER: ThemePreference[] = ['system', 'dark', 'light']

// Read by the timeline on message arrival, without asking every column to render when the reveal starts or ends.
let activeThemeTransition: ViewTransition | undefined
export const isThemeTransitionActive = (): boolean => activeThemeTransition !== undefined

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  } catch {
    return 'system'
  }
}

export function readPalette(): Palette {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.palette)
    return validPalette(saved) ? saved : DEFAULT_PALETTE
  } catch {
    return DEFAULT_PALETTE
  }
}

const systemTheme = (): Theme => (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')

/** Resolves the user's preference (default: follow the OS) and mirrors it onto `<html data-theme>`. */
export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(readPreference)
  const [system, setSystem] = useState<Theme>(systemTheme)
  const [palette, setPalette] = useState<Palette>(readPalette)

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: light)')
    const update = (): void => setSystem(query.matches ? 'light' : 'dark')
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const theme: Theme = preference === 'system' ? system : preference

  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = root.dataset.theme
    const paletteChanged = root.dataset.palette !== palette
    // The startup shell normally applied both already. Remember a future light palette in dark mode
    // without disabling and restoring transitions across every open room.
    if (previous === theme && (theme === 'dark' || !paletteChanged)) {
      if (paletteChanged) root.dataset.palette = palette
      return
    }
    let active = true
    let transition: ViewTransition | undefined
    let release = 0
    const commit = (): void => {
      if (!active) return
      // Only the root snapshot animates. The underlying message tree changes palette once.
      root.classList.add('theme-changing')
      if (previous !== theme) root.dataset.theme = theme
      if (paletteChanged) root.dataset.palette = palette
      // Even if Chromium skips capture, apply the colors before per-element transitions return.
      void getComputedStyle(document.body).color
    }
    const releaseArrivals = (): void => {
      if (activeThemeTransition === transition) activeThemeTransition = undefined
    }
    const restore = (): void => {
      releaseArrivals()
      if (active) release = requestAnimationFrame(() => root.classList.remove('theme-changing'))
    }
    if (previous && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof document.startViewTransition === 'function') {
      try {
        // The new look opens as a circle from the control that asked for it, or from the top bar's button when the
        // system switched; from the middle if neither is on screen. Only the new snapshot's mask is animated.
        const focus = document.activeElement
        const source = (focus instanceof HTMLElement && focus.closest<HTMLElement>('.theme-toggle, .theme-choice, .palette-choice')) || document.querySelector<HTMLElement>('.theme-toggle')
        const box = source?.getBoundingClientRect()
        const x = Math.round(box?.width ? box.left + box.width / 2 : innerWidth / 2), y = Math.round(box?.width ? box.top + box.height / 2 : innerHeight / 2)
        const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)))
        // The centre and radius go straight into the animation. As custom properties on the root they would be two
        // more restyles of the whole document, on top of the one the new theme needs anyway.
        // Show the new colour over the icon on the very first frame. A zero-radius circle easing from rest
        // looks stationary for several frames, on top of the time spent capturing and repainting the rooms.
        const startRadius = box?.width ? Math.min(10, box.width / 2, box.height / 2) : 0
        const reveal = (): void => {
          if (!active) return
          root.animate({ clipPath: [`circle(${startRadius}px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: THEME_REVEAL_MS, easing: 'cubic-bezier(0.42, 0.12, 0.24, 1)', fill: 'both', pseudoElement: '::view-transition-new(root)' })
        }
        transition = document.startViewTransition(commit)
        activeThemeTransition = transition
        // Chromium may skip a capture (for example while hidden). The DOM update still runs.
        void transition.ready.then(reveal, () => {})
        void transition.finished.then(restore, restore)
      } catch {
        commit()
        restore()
      }
    } else {
      commit()
      restore()
    }
    return () => {
      active = false
      releaseArrivals()
      transition?.skipTransition()
      cancelAnimationFrame(release)
      // A completed reveal already removed it. DOMTokenList.remove still writes the class attribute in that case.
      root.classList.toggle('theme-changing', false)
    }
  }, [theme, palette])

  const choosePalette = useCallback((next: Palette) => {
    setPalette(next)
    try {
      localStorage.setItem(STORAGE_KEYS.palette, next)
    } catch {
      // Palette persistence is a convenience only.
    }
  }, [])
  const choose = useCallback((next: ThemePreference) => {
    setPreference(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Theme persistence is a convenience only.
    }
  }, [])
  const cycle = useCallback(() => choose(ORDER[(ORDER.indexOf(readPreference()) + 1) % ORDER.length]), [choose])

  return { theme, preference, cycle, choose, palette, choosePalette }
}
