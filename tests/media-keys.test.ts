import { expect, test } from 'bun:test'
import { claimMediaKeys } from '../src/renderer/src/mediaKeys'

function controls() {
  let next: MediaSessionActionHandler | null = null
  const session = {
    metadata: null as MediaMetadata | null,
    setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
      if (action === 'nexttrack') next = handler
      else throw new Error('unsupported action')
    },
  }
  return { session, key: () => next?.({ action: 'nexttrack' }), active: () => !!next }
}

test('next track follows the newest audible room, then returns to the previous room with its latest title', () => {
  const { session, key, active } = controls(), calls: number[] = []
  const first = claimMediaKeys(session, () => calls.push(1))
  first.update({ title: 'first' } as MediaMetadata)
  key()
  const second = claimMediaKeys(session, () => calls.push(2))
  second.update({ title: 'second' } as MediaMetadata)
  first.update({ title: 'changed' } as MediaMetadata)
  expect(session.metadata?.title).toBe('second')
  key()
  second.release()
  expect(session.metadata?.title).toBe('changed')
  key()
  first.release()
  key()
  expect(calls).toEqual([1, 2, 1])
  expect(active()).toBe(false)
  expect(session.metadata).toBeNull()
})

test('a background room leaving cannot clear the keys of another player or window', () => {
  const main = controls(), other = controls(), calls: number[] = []
  const first = claimMediaKeys(main.session, () => calls.push(1))
  const second = claimMediaKeys(main.session, () => calls.push(2))
  const separate = claimMediaKeys(other.session, () => calls.push(3))
  first.release()
  main.key()
  other.key()
  second.release()
  const reopened = claimMediaKeys(main.session, () => calls.push(4))
  second.release()
  main.key()
  expect(calls).toEqual([2, 3, 4])
  separate.release()
  reopened.release()
})
