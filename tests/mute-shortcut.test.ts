import { expect, test } from 'bun:test'
import { MuteShortcut } from '../src/main/mute-shortcut'
import { muteKeys, muteModifiers, validMuteShortcut } from '../src/shared/muteShortcut'

test('the picker accepts complete combinations and protects the app shortcuts on both platforms', () => {
  for (const mac of [true, false]) {
    for (const [name] of muteModifiers(mac)) expect(validMuteShortcut(name + '+M', mac)).toBe(true)
    for (const key of muteKeys) expect(validMuteShortcut('Control+Alt+Shift+' + key, mac)).toBe(true)
    for (const key of ['', undefined, 123, {}, 'M', 'Command+M', 'Control+Shift+2', 'Control+Alt+A+B', 'Control+Alt+F13', 'Control+Alt+MediaPlayPause']) expect(validMuteShortcut(key, mac)).toBe(false)
    expect(validMuteShortcut(null, mac)).toBe(true)
  }
  for (const key of ['Alt+Command+1', 'Shift+Command+T', 'Shift+Command+D', 'Alt+Command+L', 'Alt+Command+W', 'Shift+Command+R']) expect(validMuteShortcut(key, true)).toBe(false)
  for (const key of ['Control+Alt+L', 'Control+Shift+R', 'Control+Shift+T', 'Alt+Command+M']) expect(validMuteShortcut(key, false)).toBe(false)
})

const first = 'Control+Alt+M', second = 'Control+Alt+F12'
function setup() {
  let count = 0
  const keys = new Map<string, () => void>()
  const binding = new MuteShortcut({
    register: (key, callback) => {
      if (key === 'Alt+Shift+Z') throw new Error('not available')
      if (keys.has(key)) return false
      keys.set(key, callback)
      return true
    },
    unregister: key => { expect(keys.delete(key)).toBe(true) },
  }, () => count++, false)
  return { keys, binding, count: () => count }
}

test('an unavailable shortcut at startup is reported and can be retried, disabled or replaced', async () => {
  const { keys, binding, count } = setup()
  keys.set(first, () => {})
  binding.start(first)
  expect(binding.unavailable(first)).toBe(true)
  keys.delete(first)
  await binding.change(first, async () => {})
  expect(binding.unavailable(first)).toBe(false)
  await binding.change(first, async () => {})
  const old = keys.get(first)!
  old()
  expect(count()).toBe(1)
  const saved = await binding.change(second, async () => {
    old()
    keys.get(second)!()
    expect(count()).toBe(2)
    await expect(binding.change(null, async () => {})).rejects.toThrow('更改')
    return 7
  })
  expect(saved).toBe(7)
  expect([...keys.keys()]).toEqual([second])
  old()
  keys.get(second)!()
  expect(count()).toBe(3)
  await binding.change(null, async () => {})
  expect(keys.size).toBe(0)
})

test('failed registration never writes settings and failed saving does not release the old key', async () => {
  const { keys, binding, count } = setup()
  binding.start(first)
  keys.set('Alt+Shift+A', () => {})
  let writes = 0
  for (const key of ['Alt+Shift+A', 'Alt+Shift+Z', 'Control+Alt+L']) {
    await expect(binding.change(key, async () => { writes++ })).rejects.toThrow('静音快捷键')
  }
  expect(writes).toBe(0)
  await expect(binding.change(second, async () => { throw new Error('write') })).rejects.toThrow('write')
  expect([...keys.keys()]).toEqual([first, 'Alt+Shift+A'])
  keys.get(first)!()
  expect(count()).toBe(1)
  await binding.change(second, async () => { binding.dispose() })
  binding.dispose()
  expect([...keys.keys()]).toEqual(['Alt+Shift+A'])
})
