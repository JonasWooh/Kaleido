import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { DEFAULT_PALETTE, PALETTES, validPalette } from '../src/shared/palette'
import { superChatTierColors } from '../src/renderer/src/superChats'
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

test('gold and the guard colours have a step that reads as text, on each surface and on their own tints', () => {
  // The fills are 1.8–3:1 on a white surface; they were the colour of the 房管 tag, combo counts, guard names, the
  // guard card's rank, first place in a ranking and the lottery card's kind in the light schemes until 2026-12-19.
  const mix = (front: string, back: string, opacity: number): string => '#' + [1, 3, 5].map(at => Math.round(parseInt(front.slice(at, at + 2), 16) * opacity + parseInt(back.slice(at, at + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')
  const dark = block(':root')
  for (const t of [dark, ...Object.values(tokens).map(light => ({ ...dark, ...light }))]) {
    for (const name of ['gold', 'guard-1', 'guard-2', 'guard-3']) {
      const text = t[`--${name}-text`], fill = t[`--${name}`]
      expect(text, name).toMatch(/^#[0-9a-f]{6}$/)
      for (const surface of ['--surface-1', '--surface-2', '--surface-3']) {
        expect(contrast(text, t[surface]), `${name} on ${surface} ${t[surface]}`).toBeGreaterThanOrEqual(4.5)
        // On a tint of its own fill, in a message list: gold in the 房管 tag (22%) and a gift's price (16%), a guard
        // colour in its card (14%).
        if (surface !== '--surface-3') expect(contrast(text, mix(fill, t[surface], name === 'gold' ? 0.22 : 0.14)), `${name} on its tint over ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
  // Each of these is text: it uses the text step, and no rule goes back to the fill.
  const styles = readdirSync(new URL('../src/renderer/src/styles/', import.meta.url)).map(name => readFileSync(new URL(`../src/renderer/src/styles/${name}`, import.meta.url), 'utf8')).join('\n')
  expect(styles.match(/(?<![\w-])color: var\(--(gold|guard-[123])\)/g) ?? []).toEqual([])
})

test('the 去 B 站 pill on a gift card shows as a pill before the pointer is on it, and its words read', () => {
  // It had the card's own --surface-2, so at rest it was a line of small grey words; only hover drew the pill.
  const sheet = readFileSync(new URL('../src/renderer/src/styles/revenue.css', import.meta.url), 'utf8')
  const fill = (selector: string): string => sheet.match(new RegExp(`${selector.replace(/[.]/g, '\\.')} \\{[^}]*?background: var\\((--[\\w-]+)\\)`))![1]
  const card = fill('.gift-card'), pill = fill('.gift-card .gift-official')
  const over = (value: string, back: string): string => {
    const rgb = value.match(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)$/)
    if (!rgb) return value
    const alpha = Number(rgb[4]) / 100
    return '#' + [1, 2, 3].map((at, i) => Math.round(Number(rgb[at]) * alpha + parseInt(back.slice(1 + i * 2, 3 + i * 2), 16) * (1 - alpha)).toString(16).padStart(2, '0')).join('')
  }
  const dark = block(':root')
  for (const t of [dark, ...Object.values(tokens).map(light => ({ ...dark, ...light }))]) {
    const ground = t[card], shape = over(t[pill], ground)
    expect(contrast(shape, ground), `${pill} on ${card} ${ground}`).toBeGreaterThanOrEqual(1.07)
    expect(contrast(t['--text-2'], shape)).toBeGreaterThanOrEqual(4.5)
  }
})

test('an SC amount reads on its tier\'s header', () => {
  // `.sc-price` mixes the tier's price colour with the card's ink; under the brightness filter it had, ¥100 was 1.9:1.
  const sheet = readFileSync(new URL('../src/renderer/src/styles/gifts-superchat.css', import.meta.url), 'utf8')
  const share = Number(sheet.match(/\.sc-price \{ color: color-mix\(in srgb, var\(--sc-price\) (\d+)%, #18191c\)/)?.[1]) / 100
  expect(share).toBeGreaterThan(0)
  const tiers = [...sheet.matchAll(/--sc-header: (#[0-9a-f]{6});\s*--sc-body: #[0-9a-f]{6};\s*--sc-price: (#[0-9a-f]{6})/g)]
  expect(tiers.length).toBe(6)
  const mix = (front: string, back: string, opacity: number): string => '#' + [1, 3, 5].map(at => Math.round(parseInt(front.slice(at, at + 2), 16) * opacity + parseInt(back.slice(at, at + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')
  for (const [, header, price] of tiers) expect(contrast(mix(price, '#18191c', share), header), `${price} on ${header}`).toBeGreaterThanOrEqual(4.5)
})

test('an SC chip\'s amount reads on the fill that is draining and on what the fill leaves behind', () => {
  const sheet = readFileSync(new URL('../src/renderer/src/styles/gifts-superchat.css', import.meta.url), 'utf8')
  const ink = sheet.match(/\.sc-chip \{[^}]*?\n  color: (#[0-9a-f]{6});/)?.[1] ?? ''
  const share = Number(sheet.match(/\.sc-chip::before \{[^}]*background: color-mix\(in srgb, var\(--chip-fill\) (\d+)%, #fff\)/)?.[1]) / 100
  expect(ink).toMatch(/^#/); expect(share).toBeGreaterThan(0)
  const mix = (front: string, back: string, opacity: number): string => '#' + [1, 3, 5].map(at => Math.round(parseInt(front.slice(at, at + 2), 16) * opacity + parseInt(back.slice(at, at + 2), 16) * (1 - opacity)).toString(16).padStart(2, '0')).join('')
  for (const price of [30, 50, 100, 500, 1000, 2000]) {
    const { header, body } = superChatTierColors(price), fill = mix(body.toLowerCase(), '#ffffff', share)
    expect(contrast(ink, fill), `¥${price} on its fill ${fill}`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(ink, header.toLowerCase()), `¥${price} on its header`).toBeGreaterThanOrEqual(4.5)
    // The two are told apart, or the chip would not show how much time is left.
    expect(contrast(fill, header.toLowerCase()), `¥${price} fill against header`).toBeGreaterThanOrEqual(1.3)
  }
})

// Dialogs, menus, toasts and floating panels sit on --surface-3; their 12 px hints are --text-3.
const readable = (t: Record<string, string>): string[] => ['--text', '--text-2', '--text-3', '--accent']
  .flatMap(text => ['--bg', '--surface-1', '--surface-2', '--surface-3'].filter(surface => contrast(t[text], t[surface]) < 4.5).map(surface => `${text} on ${surface}: ${contrast(t[text], t[surface]).toFixed(2)}`))

test('dark: all reading text stays readable on the page, the raised surfaces and dialogs', () => {
  // --text-3 was 4.43:1 on the dialog surface before 2026-12-17.
  expect(readable(block(':root'))).toEqual([])
})

test('the pointer tooltip takes its colours from the theme and reads in each', () => {
  // It was a fixed green-tinted dark bubble with green-tinted white words in every scheme (docs/ui-surface.md: one hue).
  const rule = readFileSync(new URL('../src/renderer/src/styles/activity.css', import.meta.url), 'utf8').match(/\.app-tooltip \{[^}]*\}/)![0]
  expect(rule).toContain('background: var(--tooltip-bg)')
  expect(rule).toContain('color: var(--tooltip-fg)')
  const resolve = (t: Record<string, string>, value: string): string => {
    const ref = value.match(/^var\((--[\w-]+)\)$/)
    if (ref) return resolve(t, t[ref[1]])
    const rgb = value.match(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)$/)
    if (!rgb) return value
    const back = t['--bg'], alpha = Number(rgb[4]) / 100
    return '#' + [1, 2, 3].map((at, i) => Math.round(Number(rgb[at]) * alpha + parseInt(back.slice(1 + i * 2, 3 + i * 2), 16) * (1 - alpha)).toString(16).padStart(2, '0')).join('')
  }
  for (const t of [block(':root'), ...Object.values(tokens).map(light => ({ ...block(':root'), ...light }))]) {
    expect(contrast(resolve(t, t['--tooltip-fg']), resolve(t, t['--tooltip-bg']))).toBeGreaterThanOrEqual(7)
  }
})

describe('the start-up page, painted before the stylesheets load', () => {
  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8')
  const shell = (selector: string): Record<string, string> => {
    const body = html.match(new RegExp(`${selector.replace(/[[\]]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
    return Object.fromEntries([...body.matchAll(/(--shell-[\w-]+):\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]))
  }
  const dark = shell(':root'), green = { ...dark, ...shell(':root[data-theme="light"]') }
  const schemes: [string, Record<string, string>, Record<string, string>][] = [
    ['dark', dark, block(':root')],
    ['green', green, tokens.green],
    ['pink', { ...green, ...shell(':root[data-theme="light"][data-palette="pink"]') }, tokens.pink],
    ['purple', { ...green, ...shell(':root[data-theme="light"][data-palette="purple"]') }, tokens.purple],
  ]

  for (const [id, own, app] of schemes) test(`${id}: the shell and its error page take the theme's page and text colours`, () => {
    expect([own['--shell-bg'], own['--shell-text'], own['--shell-strong']]).toEqual([app['--bg'], app['--text-2'], app['--text']])
  })

  test('the error page has no colour of its own, and the theme is read under the keys the app writes', () => {
    // It was fixed dark: a light-theme user met a black window exactly when asked to recover their settings.
    const error = [...html.matchAll(/\.startup-error[^{]*\{([^}]*)\}/g)].map(match => match[1]).join('')
    expect(error).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
    const entry = readFileSync(new URL('../src/renderer/src/main.tsx', import.meta.url), 'utf8')
    expect(entry).toContain('STORAGE_KEYS.theme')
    expect(entry).toContain('STORAGE_KEYS.palette')
    expect(entry).not.toMatch(/getItem\('/)
  })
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
    test(`${palette.id}: all reading text stays readable on the page, the raised surfaces and dialogs`, () => {
      expect(readable(t)).toEqual([])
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

  test('no words take a mix of the fill step, written in place or through a property', () => {
    // The recorder's 等开播 was `--record-pending: color-mix(in srgb, var(--warn) 70%, var(--text))`, read by `color:`: under
    // 4.5:1 in the light schemes, and the line-by-line check above cannot see through a property. Words use the -text
    // step; a mix of the fill is for fills and edges. Only a mix is looked for: a property that is the plain fill in one
    // state (--phase, --fact in player.css) is overridden for words or colours an icon, which a sheet cannot tell apart.
    const dir = new URL('../src/renderer/src/styles/', import.meta.url)
    const sheets = readdirSync(dir).filter(file => file.endsWith('.css')).map(name => [name, readFileSync(new URL(name, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')])
    const values = new Map<string, string[]>()
    for (const [, css] of sheets) for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) values.set(match[1], [...values.get(match[1]) ?? [], match[2].trim()])
    const mix = /color-mix\([^;]*var\(--(ok|warn|danger)\s*[,)]/
    // A mix of the fill, written in place or reached through the properties the value reads (set in several places).
    const takesFill = (value: string, seen = new Set<string>()): boolean => mix.test(value) || [...value.matchAll(/var\((--[\w-]+)/g)]
      .some(([, name]) => !seen.has(name) && (values.get(name) ?? []).some(inner => takesFill(inner, new Set(seen).add(name))))
    const found: string[] = []
    for (const [name, css] of sheets) for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const declaration of match[2].matchAll(/(?<![-\w])color\s*:\s*([^;]+)/g)) if (takesFill(declaration[1])) found.push(`${name}: ${match[1].trim()} { color: ${declaration[1].trim()} }`)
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
