import { expect, test } from 'bun:test'
import { ReplyEmoteStore, resolveRecent } from '../src/renderer/src/replyEmotes'
import type { ReplyEmoteCatalog, ReplyEmotePack } from '../src/shared/dynamics'

const pic = 'https://i0.hdslb.com/bfs/emote/a.png'
const account: ReplyEmotePack[] = [
  { id: 1, name: '小黄脸', large: false, emotes: [{ code: '[doge]', url: pic, name: 'doge' }, { code: '[笑哭]', url: pic, name: '笑哭', locked: true }] },
  { id: 4, name: '颜文字', large: false, emotes: [{ code: '_(:з」∠)_' }] },
]
const charge = (up: number, locked: boolean): ReplyEmotePack => ({ id: -up, name: '充电表情', large: true, emotes: [
  { code: `[UPOWER_${up}_开心]`, url: pic, name: '开心', ...(locked ? { locked: true, unlock: '需要为 UP 充电' } : {}) }] })

test('最近使用 shows each emote as the packs read now have it, locks included, and leaves out what none of them lists', () => {
  // Stored per machine as code and picture only.
  const recent = [{ code: '[UPOWER_789_开心]', url: pic }, { code: '[笑哭]', url: pic }, { code: '[doge]', url: pic }, { code: '_(:з」∠)_' },
    { code: '[大会员_过期]', url: pic }, { code: '[UPOWER_790_好]', url: pic }]
  expect(resolveRecent(recent, [...account, charge(789, false)], 789).map(emote => [emote.code, !!emote.locked])).toEqual([
    ['[UPOWER_789_开心]', false], ['[笑哭]', true], ['[doge]', false], ['_(:з」∠)_', false]])
  // A lapsed 充电: locked here as in its own group, with what unlocks it.
  expect(resolveRecent(recent, [...account, charge(789, true)], 789)[0]).toEqual({ code: '[UPOWER_789_开心]', url: pic, name: '开心', locked: true, unlock: '需要为 UP 充电' })
  // The UP's pack no longer lists it, the UP has none, or it is not read yet: not offered.
  expect(resolveRecent(recent, [...account, { ...charge(789, false), emotes: [] }], 789).map(emote => emote.code)).toEqual(['[笑哭]', '[doge]', '_(:з」∠)_'])
  expect(resolveRecent(recent, [...account, null], 789).map(emote => emote.code)).toEqual(['[笑哭]', '[doge]', '_(:з」∠)_'])
  // Nothing read (the panel failed, or another account's packs): nothing offered.
  expect(resolveRecent(recent, [], 789)).toEqual([])
  // Another UP's 充电表情 stays out of this UP's comment area even if the account's panel listed it.
  expect(resolveRecent(recent, [{ id: 9, name: '面板', large: true, emotes: [{ code: '[UPOWER_790_好]', url: pic }] }], 789)).toEqual([])
  // The account's panel listing a code wins over the 充电 pack's entry.
  expect(resolveRecent([{ code: '[UPOWER_789_开心]' }], [{ id: 9, name: '面板', large: true, emotes: [{ code: '[UPOWER_789_开心]', url: pic, locked: true }] }, charge(789, false)], 789)[0].locked).toBe(true)
})

function reader() {
  const calls: unknown[][] = [], gates: (() => void)[] = []
  let failCharge = false
  const wait = () => new Promise<void>(resolve => gates.push(resolve))
  const store = new ReplyEmoteStore({
    emotes: async refresh => { calls.push(['emotes', refresh]); await wait(); return { packs: [{ ...account[0], name: `面板${calls.length}` }] } satisfies ReplyEmoteCatalog },
    chargeEmotes: async (up, refresh) => { calls.push(['charge', up, refresh]); await wait(); if (failCharge) throw new Error('读不到'); return charge(up, false) },
  })
  const open = async () => { await Promise.resolve(); while (gates.length) gates.shift()!() ; await new Promise(resolve => setTimeout(resolve, 0)) }
  return { store, calls, open, fail: (value: boolean) => { failCharge = value } }
}

test('the panel\'s copies belong to one account: another uid starts empty and an answer for the last one is refused', async () => {
  const f = reader()
  f.store.use(10)
  const first = f.store.loadCatalog(), again = f.store.loadCatalog()
  await f.open()
  expect(await first).toBe(await again)
  await f.store.loadCatalog()
  expect(f.calls).toEqual([['emotes', false]])
  // 刷新 goes to the main process with the flag.
  const refreshed = f.store.loadCatalog(true); await f.open(); await refreshed
  expect(f.calls.at(-1)).toEqual(['emotes', true])
  const pack = f.store.loadCharge(789); await f.open(); await pack
  expect(f.store.charge.get(789)?.emotes[0].code).toBe('[UPOWER_789_开心]')

  // Another account in the same window: nothing of the last one is shown or kept.
  f.store.use(20)
  expect(f.store.catalog).toBeUndefined()
  expect(f.store.charge.size).toBe(0)
  // A read that fails for the new account shows nothing from the old one either.
  f.fail(true)
  const failed = f.store.loadCharge(789).catch((error: Error) => error.message); await f.open()
  expect(await failed).toBe('读不到')
  expect(f.store.charge.size).toBe(0)
  f.fail(false)

  // Answers still out when the account changes are refused, not kept for the new account.
  const late = f.store.loadCatalog().catch((error: Error) => error.message), lateCharge = f.store.loadCharge(789).catch((error: Error) => error.message)
  f.store.use(30)
  // The new account's panel opening while the old read is still out reads its own, not joining the old one.
  const emoteCalls = () => f.calls.filter(call => call[0] === 'emotes').length, before = emoteCalls()
  const own = f.store.loadCatalog().catch((error: Error) => error.message)
  expect(emoteCalls()).toBe(before + 1)
  const ownName = `面板${f.calls.length}`
  await f.open()
  expect(await late).toContain('登录账号已变化')
  expect(await lateCharge).toContain('登录账号已变化')
  expect(f.store.charge.size).toBe(0)
  const catalog = await own
  expect(typeof catalog === 'string' ? catalog : catalog.packs[0].name).toBe(ownName)
  expect(f.store.catalog).toBe(catalog as ReplyEmoteCatalog)
})
