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
test('no :has() on an element the message lists are inside', () => {
  const containers = /^(?:html|body|:root|#root|\.app|\.shell|\.rooms|\.room-slot|\.room-column|\.event-list|\.event-chunk|\.event-chunk-rows|\.focus-stage|\.focus-chat-preview)(?![\w-])[^ >+~]*:has\(/
  const all = selectors()
  expect(all.length).toBeGreaterThan(500) // The parser found the rules at all.
  expect(all.some(item => item.selector.includes(':has('))).toBe(true)
  expect(all.filter(item => containers.test(item.selector)).map(item => `${item.file}:${item.line} ${item.selector}`)).toEqual([])
})
