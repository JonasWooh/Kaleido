import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { DEFAULT_PALETTE, PALETTES, validPalette } from '../src/shared/palette'
import { sortSuperChatHistory, type PinnedSuperChat } from '../src/renderer/src/superChats'
import { normalizeDisplay } from '../src/shared/display'
import type { SuperChatEvent } from '../src/shared/types'

const css = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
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

describe('light palettes', () => {
  test('every scheme has a token block and the default is the existing green', () => {
    expect(DEFAULT_PALETTE).toBe('green')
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

  test('text on a solid fill is readable; pink keeps its original white text, which only reaches 3:1 on bold labels', () => {
    for (const id of ['green', 'purple']) {
      expect(contrast(tokens[id]['--accent-fg'], tokens[id]['--brand'])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens[id]['--accent-fg'], tokens[id]['--brand-strong'])).toBeGreaterThanOrEqual(4.5)
    }
    expect(tokens.pink['--accent-fg']).toBe('#fff')
    expect(contrast('#ffffff', tokens.pink['--brand'])).toBeGreaterThanOrEqual(3)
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
