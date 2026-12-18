// The checkable part of docs/ui-text-style.md: how long each kind of interface text may be, and the words it does not
// use. Texts that broke a rule before these checks (2026-12-13) are listed in tests/ui-text-known.json; a new one fails,
// and an entry whose text was fixed or removed has to leave the list. Whether a text says one thing, explains how the
// app works or reassures is left to whoever writes it.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { collect } from '../scripts/ui-text-rows.mjs'

const ROOT = join(import.meta.dir, '..')
const KNOWN_FILE = 'tests/ui-text-known.json'
const hint = ` (docs/ui-text-style.md; a payment, privacy or cannot-be-undone text that must stay longer goes into ${KNOWN_FILE} with its reason)`

/** Words the interface does not use (alternatives split by |), with what it says instead. */
export const WORDING: [string, string][] = [
  ['本软件', '客户端'],
  ['哔哩哔哩|Bilibili', 'B 站'],
  ['[“”]', '「」'],
  ['回车', 'Enter'],
  ['退出键', 'Esc'],
  ['置顶窗|浮窗', '置顶弹幕窗'],
  ['栏头', '标题栏'],
  ['点一下', '点击，或「点」加对象'],
  ['毫秒', 'ms'],
  ['赫兹', 'Hz'],
  ['你', '省略主语'],
  ['这个|那个', '「当前」「本」「该」，或省略'],
  ['可以', '可'],
  ['还没有', '暂无'],
  ['没能', '「…失败」'],
  ['稍后再试', '稍后重试'],
]

/** Places that end without a full stop (docs/ui-text-style.md, rule 4): list items, toasts and notices, tooltips, labels. */
const NO_FULL_STOP = /<li>$|(toast|setNotice|setHint)\(\)$|属性 (title|aria-label|placeholder)$|› label$|<(button|option|label)>$/

interface Known { file: string; text: string; rule: string; why?: string }
const known: Known[] = JSON.parse(readFileSync(join(ROOT, KNOWN_FILE), 'utf8'))
const { files, missed } = collect(ROOT)
const shown = files.flatMap(file => file.rows.filter((row: any) => !row.indirect).map((row: any) => ({ ...row, file: file.path })))
const where = (row: any): string => `${row.file}:${row.line} ${row.place} 「${row.text}」${row.over ? ` ${row.over}` : ''}`

/** Breaks of one rule that are not on the known list, and known entries of that rule that no longer break it. */
function check(rule: string, broken: any[]): { fresh: string[], stale: string[] } {
  const listed = known.filter(entry => entry.rule === rule)
  const isListed = (row: any): boolean => listed.some(entry => entry.file === row.file && entry.text === row.text)
  return {
    fresh: broken.filter(row => !isListed(row)).map(where),
    stale: listed.filter(entry => !broken.some(row => row.file === entry.file && row.text === entry.text)).map(entry => `${entry.file} 「${entry.text}」`),
  }
}

test('every line with Chinese outside a comment is collected, so the rules below see it', () => {
  expect(missed).toEqual([])
})

test('interface texts keep to the length of their kind of place', () => {
  const { fresh, stale } = check('length', shown.filter(row => row.over))
  expect(fresh, `longer than its place allows (length / limit in the message)${hint}`).toEqual([])
  expect(stale, `fixed or gone: remove from ${KNOWN_FILE}`).toEqual([])
})

for (const [rule, instead] of WORDING) {
  const pattern = new RegExp(rule)
  test(`interface texts write ${instead} instead of ${rule}`, () => {
    const { fresh, stale } = check(rule, shown.filter(row => pattern.test(row.text)))
    expect(fresh, `write ${instead}${hint}`).toEqual([])
    expect(stale, `fixed or gone: remove from ${KNOWN_FILE}`).toEqual([])
  })
}

test('list items, toasts, tooltips and labels end without a full stop', () => {
  const ended = shown.filter(row => NO_FULL_STOP.test(row.place) && /。\s*$/.test(row.text))
  expect(ended.map(where), 'drop the final 。 (docs/ui-text-style.md, rule 4); two sentences are joined with ；').toEqual([])
})

test('a place in the settings names a page the settings dialog has', () => {
  const dialog = readFileSync(join(ROOT, 'src/renderer/src/SettingsDialog.tsx'), 'utf8')
  const pages = new Set([...dialog.matchAll(/\{ id: '\w+', label: '([^']+)'/g)].map(match => match[1]))
  expect(pages.size).toBeGreaterThan(5)
  const wrong = shown.flatMap(row => [...row.text.matchAll(/设置 → ([^\s」→]+)/g)].filter(match => !pages.has(match[1])).map(match => `${where(row)} → ${match[1]}`))
  expect(wrong, `not a page of the settings dialog: ${[...pages].join(' / ')}`).toEqual([])
  expect(shown.filter(row => /(^|[^「])设置 → /.test(row.text)).map(where), 'a place in the settings is quoted: 「设置 → 页名」').toEqual([])
})

/** Entries kept from before the checks. Fixing one lowers this; nothing raises it (a new entry states its exception). */
// 44 on `main`; three of them name a key and are written with `keyLabel` on this branch, which also made them fit.
const LEGACY_LEFT = 41

test('a text joins the known list only as a payment, privacy or cannot-be-undone statement', () => {
  // Everything listed on 2026-12-13 was there before the checks; anything added later states which exception it is.
  const reason = /^(2026-12-13 前已有|付款：|隐私：|删除不可恢复：)/
  expect(known.filter(entry => !reason.test(entry.why ?? '')).map(entry => `${entry.file} 「${entry.text}」 why: ${entry.why ?? '(none)'}`),
    'why must start with 付款：, 隐私： or 删除不可恢复： followed by the reason').toEqual([])
  // Without a count a new entry could call itself old and pass.
  const legacy = known.filter(entry => entry.why?.startsWith('2026-12-13 前已有')).length
  expect(legacy, `entries before the checks only go down: fixed ones leave, then lower LEGACY_LEFT to ${legacy}`).toBe(LEGACY_LEFT)
})

test('the known list holds no entry twice and names a rule this file checks', () => {
  const rules = new Set(['length', ...WORDING.map(([rule]) => rule)])
  expect(known.filter(entry => !rules.has(entry.rule)).map(entry => entry.rule)).toEqual([])
  const keys = known.map(entry => `${entry.rule}|${entry.file}|${entry.text}`)
  expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([])
})
