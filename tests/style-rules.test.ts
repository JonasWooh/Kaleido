import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dir, '../src/renderer/src/styles')
/** Every selector of the style sheets, with the file and line it is on (comments removed, at-rule preludes skipped). */
function selectors(): { file: string; line: number; selector: string }[] {
  const found: { file: string; line: number; selector: string }[] = []
  for (const file of readdirSync(dir).filter(name => name.endsWith('.css'))) {
    const text = readFileSync(join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
    let start = 0
    for (let index = 0; index < text.length; index++) {
      const char = text[index]
      if (char === '{') {
        const prelude = text.slice(start, index)
        if (!prelude.trim().startsWith('@')) {
          const line = text.slice(0, start + prelude.length - prelude.trimStart().length).split('\n').length
          for (const selector of prelude.split(/,(?![^()]*\))/)) if (selector.trim()) found.push({ file, line, selector: selector.trim().replace(/\s+/g, ' ') })
        }
        start = index + 1
      } else if (char === '}' || char === ';') start = index + 1
    }
  }
  return found
}

/**
 * `:has()` on an element that contains the chat makes every arriving message a possible change of that element's style:
 * the browser looks through the whole page again, re-tests the rule and restyles whatever any `:has()` rule names. One
 * such rule on the body (the fullscreen picture) was the page's slowest selector and cost a slow computer a tenth to a fifth
 * of its frames (docs/low-frames-2026-12-01.md). State a container needs from inside it is set as a class or attribute
 * by the code that knows it.
 */
/**
 * Words take a colour's text step (`--danger-text`, `--gold-text`…), never a mix of its fill: the fill steps are for
 * fills and edges, and a mix of one with the body text was under 4.5:1 in the light schemes (the recorder's 等开播, a
 * lottery's icon at 2.89–2.94:1). palette.test.ts looked for `color-mix(… var(--ok|warn|danger) …)` written in one line;
 * this reads every `color-mix()` a `color:` reaches, written in place or through custom properties, over lines, with
 * its arguments in any order and in any colour space, and knows every colour that has a text step.
 */
test('no words take a mix of a colour’s fill step', () => {
  // Found when the check learnt these forms (2026-12-19); each waits for a decision, and goes when it is fixed (a stale
  // entry fails below). Not a place for new ones.
  const KNOWN: Record<string, string> = {
    ".ev-gift[data-gift-sender='other'] .gift-name": 'the gift name in another viewer’s gift row: 45% of --gold in --text; reported 2026-12-19',
  }
  const sheets = readdirSync(dir).filter(name => name.endsWith('.css')).map(name => [name, readFileSync(join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')] as const)
  // The colours with a text step: those tokens.css gives an `--x-text` beside `--x`.
  const tokens = readFileSync(join(dir, 'tokens.css'), 'utf8')
  const fills = new Set([...tokens.matchAll(/--([\w-]+)-text\s*:/g)].map(match => match[1]))
  expect([...fills].sort()).toEqual(expect.arrayContaining(['danger', 'gold', 'ok', 'warn']))
  const values = new Map<string, string[]>()
  for (const [, css] of sheets) for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) values.set(match[1], [...values.get(match[1]) ?? [], match[2].trim()])
  // A plain colour that is a fill step, written as one or through properties that hold one (`--lottery: var(--gold)`).
  const isFill = (value: string, seen = new Set<string>()): boolean => [...value.matchAll(/var\(\s*--([\w-]+)/g)].some(([, name]) => fills.has(name)
    || (!seen.has(name) && (values.get('--' + name) ?? []).some(inner => !inner.includes('color-mix(') && isFill(inner, new Set(seen).add(name)))))
  // The arguments of each color-mix() in a value, however it is laid out.
  const mixes = (text: string): string[] => {
    const out: string[] = []
    for (let at = text.indexOf('color-mix('); at >= 0; at = text.indexOf('color-mix(', at + 1)) {
      let depth = 0, end = at + 'color-mix'.length
      for (; end < text.length; end++) { if (text[end] === '(') depth++; else if (text[end] === ')' && --depth === 0) break }
      out.push(text.slice(at + 'color-mix('.length, end))
    }
    return out
  }
  // The first argument is the colour space; any of the colours may be the fill.
  const takesFill = (value: string, seen = new Set<string>()): boolean => mixes(value).some(inner => inner.split(/,(?![^()]*\))/).slice(1).some(part => isFill(part)))
    || [...value.matchAll(/var\(\s*(--[\w-]+)/g)].some(([, name]) => !seen.has(name) && (values.get(name) ?? []).some(inner => takesFill(inner, new Set(seen).add(name))))
  // The forms it must see, the old pattern's blind spots among them.
  expect(takesFill('color-mix(in oklab,\n    var(--text) 30%,\n    var(--danger))')).toBe(true)
  expect(takesFill('color-mix(in srgb, var(--gold) 45%, var(--text))')).toBe(true)
  expect(takesFill('color-mix(in srgb, var(--gold-text) 60%, var(--text-2))')).toBe(false)
  const found = new Map<string, string>()
  for (const [name, css] of sheets) for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim().replace(/\s+/g, ' ').replace(/^@[^{]*$/, '')
    for (const declaration of match[2].matchAll(/(?<![-\w])color\s*:\s*([^;]+)/g)) {
      if (takesFill(declaration[1])) found.set(selector, `${name}: ${selector} { color: ${declaration[1].trim().replace(/\s+/g, ' ')} }`)
    }
  }
  expect([...found].filter(([selector]) => !(selector in KNOWN)).map(([, line]) => line)).toEqual([])
  expect(Object.keys(KNOWN).filter(selector => !found.has(selector))).toEqual([])
})

test('no :has() on an element the message lists are inside', () => {
  const containers = /^(?:html|body|:root|#root|\.app|\.shell|\.rooms|\.room-slot|\.room-column|\.event-list|\.event-chunk|\.event-chunk-rows|\.focus-stage|\.focus-chat-preview)(?![\w-])[^ >+~]*:has\(/
  const all = selectors()
  expect(all.length).toBeGreaterThan(500) // The parser found the rules at all.
  expect(all.some(item => item.selector.includes(':has('))).toBe(true)
  expect(all.filter(item => containers.test(item.selector)).map(item => `${item.file}:${item.line} ${item.selector}`)).toEqual([])
})
