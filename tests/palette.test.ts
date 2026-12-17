import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { DEFAULT_PALETTE, PALETTES, validPalette } from '../src/shared/palette'
import { sortSuperChatHistory, type PinnedSuperChat } from '../src/renderer/src/superChats'
import { normalizeDisplay } from '../src/shared/display'
import type { SuperChatEvent } from '../src/shared/types'

const css = readFileSync(new URL('../src/renderer/src/styles/tokens.css', import.meta.url), 'utf8')
const block = (selector: string): Record<string, string> => {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`Missing ${selector}`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(match => [match[1], match[2]]))
}
const light = block(":root[data-theme='light']")
const tokens: Record<string, Record<string, string>> = {
  green: light,
  pink: { ...light, ...block(":root[data-theme='light'][data-palette='pink']") },
  purple: { ...light, ...block(":root[data-theme='light'][data-palette='purple']") },
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('gift price colors remain readable in dark mode and every light palette', () => {
  const mix = (front: string, back: string, opacity: number): string => '#' + [1, 3, 5].map(at => Math.round(parseInt(front.slice(at, at + 2), 16) * opacity + parseInt(back.slice(at, at + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')
  for (const t of [block(':root'), ...Object.values(tokens)]) {
    for (const tier of ['cyan', 'purple', 'gold', 'rose']) {
      const color = t[`--gift-${tier}`], fill = mix(color, t['--surface-1'], 0.09)
      for (const behind of ['--surface-1', '--surface-2']) {
        // The newest hint has group opacity .92, including its tinted background.
        expect(contrast(mix(color, t[behind], 0.92), mix(fill, t[behind], 0.92))).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
})

describe('light palettes', () => {
  test('every scheme has a token block and the default is pink', () => {
    expect(DEFAULT_PALETTE).toBe('pink')
    expect(PALETTES.map(palette => palette.id)).toEqual(['green', 'pink', 'purple'])
    expect(validPalette('purple')).toBe(true)
    expect(validPalette('red')).toBe(false)
  })

  for (const palette of PALETTES) {
    const t = tokens[palette.id]
    test(`${palette.id}: all reading text stays readable on the page and raised surfaces`, () => {
      for (const text of ['--text', '--text-2', '--text-3', '--accent']) {
        for (const surface of ['--surface-1', '--surface-2', '--bg']) {
          expect(contrast(t[text], t[surface])).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
    test(`${palette.id}: the swatches shown in settings are the scheme's real colors`, () => {
      expect(palette.swatches).toEqual([t['--surface-2'], t['--brand-tint'], t['--brand'], t['--accent']] as never)
    })
  }

  test('small button labels stay readable on every normal and hover gradient endpoint', () => {
    // The 动态 badge is a --brand fill like the room chip's unread count, so it takes --accent-fg too (white on the pale
    // green was 1.65:1).
    const dynamics = readFileSync(new URL('../src/renderer/src/styles/dynamics.css', import.meta.url), 'utf8')
    expect(dynamics).toMatch(/\.dynamics-count, \.community-tab-count \{[^}]*background: var\(--brand\); color: var\(--accent-fg\)/)
    for (const id of ['green', 'pink', 'purple']) {
      expect(contrast(tokens[id]['--accent-fg'], tokens[id]['--brand'])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens[id]['--accent-fg'], tokens[id]['--brand-strong'])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens[id]['--accent-fg'], tokens[id]['--brand-hover'])).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('warning, success and danger words', () => {
  const dark = block(':root')
  const schemes: Record<string, Record<string, string>> = { dark, ...Object.fromEntries(Object.entries(tokens).map(([id, t]) => [id, { ...dark, ...t }])) }
  const mix = (front: string, back: string, opacity: number): string => '#' + [1, 3, 5].map(at => Math.round(parseInt(front.slice(at, at + 2), 16) * opacity + parseInt(back.slice(at, at + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')
  const hex = (rgb: string): [string, number] => {
    const [r, g, b, a] = rgb.match(/[\d.]+/g)!.map(Number)
    return ['#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''), a / 100]
  }

  for (const [id, t] of Object.entries(schemes)) {
    test(`${id}: each reads at 4.5:1 on the page, the raised surfaces and its own soft fill`, () => {
      // The soft fills behind these words: --warn-soft / --danger-soft, and --ok mixed in at up to 16%.
      const soft: Record<string, [string, number]> = { ok: [t['--ok'], 0.16], warn: hex(t['--warn-soft']), danger: hex(t['--danger-soft']) }
      for (const kind of ['ok', 'warn', 'danger']) {
        const text = t[`--${kind}-text`]
        expect(text).toMatch(/^#[0-9a-f]{6}$/)
        for (const surface of ['--surface-1', '--surface-2', '--bg']) {
          expect(contrast(text, t[surface])).toBeGreaterThanOrEqual(4.5)
          expect(contrast(text, mix(soft[kind][0], t[surface], soft[kind][1]))).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
    test(`${id}: a white label reads at 4.5:1 on the danger fill`, () => {
      expect(contrast('#ffffff', t['--danger-fill'])).toBeGreaterThanOrEqual(4.5)
    })
  }

  test('no rule colours words with the fill step', () => {
    const dir = new URL('../src/renderer/src/styles/', import.meta.url)
    const found: string[] = []
    for (const name of readdirSync(dir).filter(file => file.endsWith('.css'))) {
      readFileSync(new URL(name, dir), 'utf8').split('\n').forEach((line, at) => {
        if (/(?<![-\w])color:\s*var\(--(ok|warn|danger)\)/.test(line)) found.push(`${name}:${at + 1}`)
        // White on the plain danger colour was 2.99:1 in the dark theme.
        if (/background:\s*var\(--danger\)/.test(line) && /(?<![-\w])color:\s*#fff\b/.test(line)) found.push(`${name}:${at + 1}`)
      })
    }
    expect(found).toEqual([])
  })

  test('an error on the always-black player surface keeps a fixed light red in every theme', () => {
    // --danger-text is dark in the light themes (3.25:1 on the black surface), so the placeholder error must not use it.
    const styles = new URL('../src/renderer/src/styles/', import.meta.url)
    const surface = readFileSync(new URL('integrations.css', styles), 'utf8').match(/\.player-surface \{[^}]*background: (#[0-9a-f]{6})/)![1]
    const rule = readFileSync(new URL('player.css', styles), 'utf8').match(/\.player-placeholder \.error \{[^}]*\}/)![0]
    const color = rule.match(/(?<![-\w])color:\s*(#[0-9a-f]{6})/)![1]
    expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('SC history order', () => {
  const pinned = (id: string, price: number, ts: number): PinnedSuperChat => ({ event: { id, price, ts } as SuperChatEvent })
  const list = [pinned('cheap-new', 30, 300), pinned('dear-old', 500, 100), pinned('dear-new', 500, 200), pinned('same-time', 100, 300)]

  test('by amount like the strip, or latest first; the amount breaks a tie in time', () => {
    expect(sortSuperChatHistory(list, 'price').map(item => item.event.id)).toEqual(['dear-new', 'dear-old', 'same-time', 'cheap-new'])
    expect(sortSuperChatHistory(list, 'time').map(item => item.event.id)).toEqual(['same-time', 'cheap-new', 'dear-new', 'dear-old'])
  })

  test('does not change the list it was given', () => {
    const before = list.map(item => item.event.id)
    sortSuperChatHistory(list, 'time')
    expect(list.map(item => item.event.id)).toEqual(before)
  })

  test('defaults to the amount order, including for preferences saved before the choice existed', () => {
    expect(normalizeDisplay({}).scHistorySort).toBe('price')
    expect(normalizeDisplay({ scHistorySort: 'time' }).scHistorySort).toBe('time')
    expect(normalizeDisplay({ scHistorySort: 'other' as never }).scHistorySort).toBe('price')
  })
})
