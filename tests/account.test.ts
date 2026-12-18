import { expect, test } from 'bun:test'
import type { AutoSendState } from '../src/shared/autoSend'
import type { PlaybackState } from '../src/shared/player'
import type { ScReservation } from '../src/shared/scReservation'
import { logoutImpact, sameAuth } from '../src/renderer/src/account'

const task = (phase: AutoSendState['phase']) => ({ phase }) as AutoSendState
const reservation = (phase: ScReservation['phase']) => ({ phase }) as ScReservation
const playback = (...playing: boolean[]) => ({ mode: 'multi-single', limit: 3, revision: 0,
  rooms: playing.map((on, i) => ({ roomId: i + 1, title: '', playing: on, listening: false })) }) as PlaybackState

test('logging out asks only when something of the account is running, and says what stops', () => {
  expect(logoutImpact([], [], playback())).toBeUndefined()
  expect(logoutImpact([task('stopped'), task('completed')], [reservation('sent'), reservation('cancelled')], playback(false))).toBeUndefined()
  expect(logoutImpact([task('running'), task('paused')], [], undefined)).toBe('退出会停止 2 个独轮车')
  expect(logoutImpact([], [reservation('waiting'), reservation('countdown'), reservation('failed')], playback(true, false, true)))
    .toBe('退出会取消 2 个预约、停止 2 路画面')
  expect(logoutImpact([task('running')], [reservation('checking')], playback(true))).toBe('退出会停止 1 个独轮车、取消 1 个预约、停止 1 路画面')
})

test('a pushed login state that shows the same thing is the same state', () => {
  const user = { uid: 1, uname: 'a', face: '' }
  expect(sameAuth(undefined, { loggedIn: false })).toBe(false)
  expect(sameAuth({ loggedIn: true, user }, { loggedIn: true, user: { ...user } })).toBe(true)
  expect(sameAuth({ loggedIn: true, user }, { loggedIn: true, user: { ...user, uname: 'b' } })).toBe(false)
  expect(sameAuth({ loggedIn: false }, { loggedIn: false, unconfirmed: true })).toBe(false)
  expect(sameAuth({ loggedIn: false, storage: { mode: 'encrypted' } }, { loggedIn: false })).toBe(true)
})
