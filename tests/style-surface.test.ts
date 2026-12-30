// Keeps the interface quiet (docs/ui-surface.md): no decorative gradients, no coloured glows, faint outlines, and the
// tokens that carried the old glow and second hue stay gone.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join(import.meta.dir, '..', 'src', 'renderer', 'src', 'styles')

interface Rule { file: string; line: number; selector: string; declarations: [string, string][] }

function rules(): Rule[] {
  const out: Rule[] = []
  for (const file of readdirSync(DIR).filter(name => name.endsWith('.css'))) {
    const css = readFileSync(join(DIR, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const declarations = match[2].split(';').map(part => part.trim()).filter(Boolean).map(part => {
        const colon = part.indexOf(':')
        return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()] as [string, string]
      })
      out.push({ file, line: css.slice(0, match.index! + match[1].length).split('\n').length, selector: match[1].trim().replace(/\s+/g, ' '), declarations })
    }
  }
  return out
}

/** A gradient is allowed only where it does a job a flat fill cannot. Selector → the job. */
const GRADIENTS: Record<string, string> = {
  'button:hover:not(:disabled)': 'one flat colour laid over whatever fill the button has (the pointer-over tint)',
  '.icon-btn:hover:not(:disabled)': 'the same pointer-over tint',
  '.message-actions, .focus-chat-preview .ev-danmaku .message-end': "two flat layers, the row's fill over the surface the rows lie on: what is under the plate, painted again to hide the text there",
  '.history-skeleton > span, .skeleton': 'loading shimmer',
  '.dynamic-skeleton .is-skeleton :is(.dynamic-face, .dynamic-meta i, .dynamic-skeleton-line, .dynamic-skeleton-media)': 'loading shimmer',
  '.reply-skeleton .reply-main i': 'loading shimmer',
  '.qr-placeholder': 'loading shimmer',
  '.gift-ticker': 'a mask that fades lines out as they leave',
  '.fans-medal': "Bilibili's own two medal colours",
  '.overlay-grip': 'the resize grip is drawn with stripes',
  '.live-player-bar, .live-player-bar::before': 'scrim that keeps white controls readable over video',
  '.popout-bar': 'scrim that keeps white controls readable over video',
  '.image-viewer-bar': 'scrim that keeps white controls readable over a picture',
  '.wall-bar': 'scrim that keeps white controls readable over video',
  ".playback-slider::-webkit-slider-runnable-track": 'the filled part of a slider',}

/** Colours that mean something. As a blurred shadow they are a glow; as a ring (no blur) they mark a state. */
const HUES = /var\(--(brand|accent|gold|guard|sc-body|danger|warn|ok|phase|fact|lottery|medal|bubble)/

function layers(value: string): string[] {
  const out: string[] = []
  let depth = 0, start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) { out.push(value.slice(start, i)); start = i + 1 }
  }
  out.push(value.slice(start))
  return out.map(layer => layer.trim())
}

describe('quiet surfaces', () => {
  const all = rules()

  test('gradients only where a flat fill cannot do the job', () => {
    const found = all.filter(rule => rule.declarations.some(([name, value]) => !name.startsWith('--') && /gradient\(/.test(value)))
    const unexpected = found.filter(rule => !(rule.selector in GRADIENTS)).map(rule => `${rule.file}:${rule.line} ${rule.selector}`)
    expect(unexpected).toEqual([])
    // An entry nothing uses any more would let a decorative gradient back in under its name.
    const stale = Object.keys(GRADIENTS).filter(selector => !found.some(rule => rule.selector === selector))
    expect(stale).toEqual([])
  })

  test('no gradient is kept in a token', () => {
    const tokens = all.filter(rule => rule.declarations.some(([name, value]) => name.startsWith('--') && /gradient\(/.test(value)))
    expect(tokens.map(rule => `${rule.file}:${rule.line} ${rule.selector}`)).toEqual([])
  })

  test('a meaningful colour is a ring, never a glow', () => {
    const glows: string[] = []
    for (const rule of all) for (const [name, value] of rule.declarations) {
      if (name !== 'box-shadow' && name !== 'text-shadow' && name !== 'filter') continue
      for (const layer of layers(value)) {
        if (!HUES.test(layer)) continue
        // Lengths outside the colour: x, y, blur, spread. A third length above zero is a blur.
        const lengths = layer.replace(/(color-mix|rgb|var)\((?:[^()]|\([^()]*\))*\)/g, '').match(/-?\d*\.?\d+(?:px)?(?=\s|$)/g) ?? []
        if (name !== 'box-shadow' || parseFloat(lengths[2] ?? '0') > 0) glows.push(`${rule.file}:${rule.line} ${rule.selector} { ${name}: ${layer} }`)
      }
    }
    expect(glows).toEqual([])
  })

  test('outlines stay faint and the glow tokens stay gone', () => {
    const tokens = readFileSync(join(DIR, 'tokens.css'), 'utf8')
    const alpha = (name: string): number[] => [...tokens.matchAll(new RegExp(`${name}:\\s*rgb\\([^)]*/\\s*([\\d.]+)%\\)`, 'g'))].map(match => Number(match[1]))
    expect(alpha('--border').length).toBe(4)
    expect(Math.max(...alpha('--border'))).toBeLessThanOrEqual(8)
    expect(Math.max(...alpha('--border-strong'))).toBeLessThanOrEqual(14)
    const css = readdirSync(DIR).filter(name => name.endsWith('.css')).map(name => readFileSync(join(DIR, name), 'utf8')).join('\n')
    for (const gone of ['--brand-shadow', '--brand-glow', '--brand-highlight', '--bg-glow', '--live-gradient', '--accent-wash', '--topbar-shadow', '--blue']) {
      expect(css.includes(`${gone}:`) || css.includes(`var(${gone}`)).toBe(false)
    }
  })

  test('switches, the chosen segment and pressed toggles keep their state in a Windows contrast theme', () => {
    // Drawn only with fills, they vanished there: the system replaces every background with its own colour.
    const css = readdirSync(DIR).filter(name => name.endsWith('.css')).map(name => readFileSync(join(DIR, name), 'utf8')).join('\n')
    const forced = [...css.matchAll(/@media \(forced-colors: active\) \{([\s\S]*?)\r?\n\}/g)].map(match => match[1]).join('\n')
    for (const state of ['.pop-menu-switch.is-on', ".settings-toggle input[type='checkbox']:checked", ".menu-switch input[type='checkbox']:checked",
      ".entry-setting input[type='checkbox']:checked", '.segmented > i', "[aria-pressed='true']",
      // The hover forms: the components' own hover rules outrank the plain state (tests/integration/history.cjs measures).
      ".segmented button[aria-pressed='true']:hover:not(:disabled)", ".settings-nav [role='tab'][aria-selected='true']:hover:not(:disabled)"]) expect(forced).toContain(state)
    expect(forced).toMatch(/background: Highlight/)
    expect(forced).toMatch(/outline: 2px solid Highlight/)
  })

  test('every custom property a rule reads is set somewhere', () => {
    // `.composer-summary.warn` read a --warning no sheet had ever set, so the folded composer's warnings were the grey of
    // its fallback; a fallback does not make a misspelt name right. Set by tokens.css and the other sheets, or here: the
    // properties components write on an element, each with the file that writes it.
    const RUNTIME: Record<string, string> = {
      '--at': 'Segmented.tsx', '--count': 'Segmented.tsx', '--n': 'ChatItem.tsx', '--i': 'GiftTicker.tsx', '--cols': 'DynamicCard.tsx',
      '--bubble': 'ChatItem.tsx', '--bubble-dark-image': 'ChatItem.tsx', '--bubble-dark-slice': 'ChatItem.tsx', '--bubble-dark-width': 'ChatItem.tsx',
      '--bubble-dark-background': 'ChatItem.tsx', '--bubble-light-image': 'ChatItem.tsx', '--bubble-light-slice': 'ChatItem.tsx',
      '--bubble-light-width': 'ChatItem.tsx', '--bubble-light-background': 'ChatItem.tsx',
      '--self-bubble-bg': 'RoomColumn.tsx', '--self-bubble-fg': 'RoomColumn.tsx', '--chat-font': 'RoomColumn.tsx', '--picker-room': 'DanmakuInput.tsx',
      '--panel-max-height': 'FloatingPanel.tsx',
      '--medal-accent': 'CommunityPanel.tsx', '--tail': 'FollowEgg.tsx', '--toast-life': 'toasts.tsx', '--notice-limit': 'toastPosition.ts',
      '--chip-ratio': 'SuperChatBoard.tsx', '--chip-fill': 'SuperChatBoard.tsx', '--chip-rest': 'SuperChatBoard.tsx', '--chip-duration': 'SuperChatBoard.tsx', '--chip-delay': 'SuperChatBoard.tsx',
      '--ov-bg': 'OverlayApp.tsx', '--ov-font': 'OverlayApp.tsx', '--ov-fade': 'OverlayApp.tsx', '--ov-start': 'OverlayApp.tsx',
      '--fill': 'PictureDanmaku.tsx', '--picture-danmaku-start': 'PictureDanmaku.tsx', '--picture-danmaku-opacity': 'PictureDanmaku.tsx',
      '--bar-overlap': 'MonitorWall.tsx', '--wall-zoom': 'wallPeek.ts',
      '--player-h': 'PlayerSurfaceInDom.tsx', '--player-backdrop': 'PlayerSurfaceInDom.tsx', '--player-position': 'PlayerSurfaceInDom.tsx',
    }
    // Read by a sheet another change is taking care of; the entry goes when that is done (a stale one fails below).
    const PENDING: Record<string, string> = {}
    const source = join(DIR, '..')
    const sheets = readdirSync(DIR).filter(name => name.endsWith('.css')).map(name => [name, readFileSync(join(DIR, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')])
    const set = new Set(sheets.flatMap(([, css]) => [...css.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1])))
    const read = new Map<string, string>()
    for (const [name, css] of sheets) for (const match of css.matchAll(/var\(\s*(--[\w-]+)/g)) if (!read.has(match[1])) read.set(match[1], name)
    // Components read them too, in inline styles.
    for (const name of readdirSync(source).filter(file => /\.tsx?$/.test(file))) {
      for (const match of readFileSync(join(source, name), 'utf8').matchAll(/var\(\s*(--[\w-]+)/g)) if (!read.has(match[1])) read.set(match[1], name)
    }
    const unset = [...read].filter(([name]) => !set.has(name) && !(name in RUNTIME) && !(name in PENDING)).map(([name, file]) => `${file}: ${name}`)
    expect(unset).toEqual([])
    // Each component named still writes its property (`--bubble-${mode}-image` writes both schemes' names), and each
    // entry is still read: a stale one would let a misspelt name through.
    const writes = (file: string, name: string): boolean => {
      const text = readFileSync(join(source, file), 'utf8')
      return [name, name.replace(/-(dark|light)-/, '-${mode}-')].some(form => new RegExp(`['"\`]${form.replace(/[$]/g, '\\$&').replace(/[{}]/g, '\\$&')}['"\`]`).test(text))
    }
    expect(Object.entries(RUNTIME).filter(([name, file]) => !writes(file, name) || !read.has(name)).map(([name, file]) => `${file}: ${name}`)).toEqual([])
    expect(Object.keys(PENDING).filter(name => set.has(name) || !read.has(name))).toEqual([])
  })

  test('plain buttons and chips are a fill without an outline', () => {
    const base = readFileSync(join(DIR, 'base.css'), 'utf8')
    for (const selector of ['button', '.chip']) {
      const body = base.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? ''
      expect(body).toContain('border: 1px solid transparent')
      expect(body).toContain('background: var(--control)')
    }
  })
})
