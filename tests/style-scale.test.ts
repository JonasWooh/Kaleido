// Spacing, corners, type sizes and icon sizes stay on the scales in docs/ui-scale.md. Before these checks the stylesheets
// held 30 spacing values, 27 corner radii, 20 type sizes and 17 icon sizes, most of them one pixel apart.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const renderer = fileURLToPath(new URL('../src/renderer/src/', import.meta.url))
const sheets = [join(renderer, 'styles'), renderer].flatMap(dir => readdirSync(dir).filter(name => name.endsWith('.css')).map(name => join(dir, name)))

interface Declaration { file: string, selector: string, prop: string, value: string, after: string[] }
// Every declaration with the selector of its own rule; `after` is what follows it in that rule.
const declarations: Declaration[] = sheets.flatMap(path => {
  const file = path.slice(renderer.length).replaceAll('\\', '/')
  const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(rule => {
    const parts = rule[2].split(';').map(part => part.trim()).filter(part => part.includes(':'))
    return parts.map((part, index) => ({ file, selector: rule[1].trim().replace(/\s+/g, ' '), prop: part.slice(0, part.indexOf(':')).trim(), value: part.slice(part.indexOf(':') + 1).trim(), after: parts.slice(index + 1) }))
  })
})
const where = (d: Declaration): string => `${d.file} ${d.selector} { ${d.prop}: ${d.value} }`
const hint = ' (scales: docs/ui-scale.md)'

const SPACING = new Set([0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 80])
// Not free choices: each follows from two fixed sizes.
const DERIVED: Record<string, string> = {
  '.join-form|padding': 'a 38 px pill around a 30 px button: (38 - 2 - 30) / 2',
  '.account-chip|padding': 'a 38 px pill around a 30 px avatar',
  ".picture-danmaku-options input[type='range']::-webkit-slider-thumb|margin-top": 'a 14 px thumb centred on a 4 px track',
}

test('padding, margin and gap use the spacing scale', () => {
  const off = declarations.filter(d => /^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^((row|column)-)?gap$/.test(d.prop))
    .filter(d => !DERIVED[`${d.selector}|${d.prop}`])
    .filter(d => [...d.value.matchAll(/(\d*\.?\d+)px/g)].some(px => !SPACING.has(Number(px[1]))))
  expect(off.map(where), `off the spacing scale${hint}`).toEqual([])
  for (const key of Object.keys(DERIVED)) expect(declarations.some(d => `${d.selector}|${d.prop}` === key), `stale exception ${key}`).toBe(true)
})

test('corners use the radius tokens', () => {
  const allowed = /^(0|2px|999px|50%|inherit|var\(--radius(-(2xs|xs|sm|lg|xl|2xl))?\))$/
  // A chat row names its corner, --row-radius, so that the plate under its copy and +1 buttons takes the same one
  // (messages.css). The name may stand for a corner, and what it is given is held to the tokens like any corner.
  const rowCorner = /^var\(--row-radius(, var\(--radius-sm\))?\)$/
  const off = declarations.filter(d => /^(border(-(top|bottom|start|end)-(left|right|start|end))?-radius|--row-radius)$/.test(d.prop))
    .filter(d => !rowCorner.test(d.value.trim()) && d.value.replace('!important', '').trim().split(/[\s/]+/).some(part => !allowed.test(part)))
  expect(off.map(where), `corner radius written as a number${hint}`).toEqual([])
})

test('type sizes use the type scale', () => {
  const SIZES = new Set([10, 11, 12, 13, 14, 16, 18, 20, 24])
  const size = (d: Declaration): number | undefined => {
    const match = d.prop === 'font-size' ? d.value.match(/^(\d*\.?\d+)px$/) : d.prop === 'font' ? d.value.match(/(?:^|\s)(\d*\.?\d+)px(?=\/|\s)/) : null
    return match ? Number(match[1]) : undefined
  }
  const off = declarations.filter(d => { const px = size(d); return px !== undefined && !SIZES.has(px) })
  expect(off.map(where), `off the type scale${hint}`).toEqual([])
})

test('text has two weights', () => {
  // Measured in the running app: with HarmonyOS Sans SC and with Microsoft YaHei, 600, 650, 700 and 800 are one bold
  // face, and 500 is regular under YaHei. Six written weights were two drawn ones.
  const weight = (d: Declaration): string | undefined => d.prop === 'font-weight' ? d.value : d.prop === 'font' ? d.value.match(/^(?:italic\s+)?(\d{3}|bold|bolder|lighter)\b/)?.[1] : undefined
  const off = declarations.filter(d => { const w = weight(d); return w !== undefined && !['400', '600', 'normal', 'inherit'].includes(w) })
  expect(off.map(where), `a weight other than 400 or 600${hint}`).toEqual([])
})

test('the numeric font always comes with tabular figures', () => {
  // `font:` resets font-variant-numeric, so the declaration has to follow it within the rule.
  const numeric = declarations.filter(d => (d.prop === 'font' || d.prop === 'font-family') && d.value.includes('var(--font-num'))
  expect(numeric.filter(d => !d.after.some(next => /^font-variant-numeric\s*:\s*tabular-nums/.test(next))).map(where), 'numeric font without tabular-nums after it').toEqual([])
  const undone = declarations.filter(d => d.prop === 'font-variant-numeric' && d.after.some(next => /^font\s*:/.test(next)))
  expect(undone.map(where), 'a later font shorthand resets font-variant-numeric').toEqual([])
})

test('icons use the icon sizes', () => {
  const SIZES = new Set([12, 14, 16, 18, 20, 24, 32])
  // Components with a size of their own that are not icons.
  const others = new Set(['Avatar', 'GuardIcon'])
  const off: string[] = []
  for (const name of readdirSync(renderer).filter(file => file.endsWith('.tsx'))) {
    const text = readFileSync(join(renderer, name), 'utf8')
    for (const match of text.matchAll(/size=\{(\d+)\}/g)) {
      const tag = text.slice(0, match.index).match(/<([A-Za-z][\w.]*)(?![\s\S]*<[A-Za-z/])[^<]*$/)?.[1] ?? ''
      if (!others.has(tag) && !SIZES.has(Number(match[1]))) off.push(`${name} <${tag} ${match[0]}>`)
    }
  }
  expect(off, `icon size off the scale${hint}`).toEqual([])
})
