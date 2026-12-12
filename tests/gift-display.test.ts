import { expect, test } from 'bun:test'
import { DEFAULT_DISPLAY, giftsHidden, normalizeDisplay, withGiftsHidden } from '../src/shared/display'
import { giftPlacement, giftThresholdYuan, isGiftTimelineEvent, parseGiftThresholdYuan } from '../src/shared/giftDisplay'
import { PREFERENCE_FORMAT, sanitizePreferences } from '../src/shared/preferences'
import type { GiftEvent } from '../src/shared/types'

const gift = (patch: Partial<GiftEvent> = {}): GiftEvent => ({
  kind: 'gift', id: 'gift', roomId: 7, ts: 0, uid: 12, uname: '观众', action: '赠送', giftName: '表情',
  num: 1, coinType: 'gold', totalCoin: 1000, ...patch,
})

test('gift placement uses the displayed value of one broadcast and includes the threshold', () => {
  const rules = DEFAULT_DISPLAY
  expect(giftPlacement(gift({ totalCoin: 999 }), 7, rules)).toBe('ticker')
  expect(giftPlacement(gift(), 7, rules)).toBe('inline')
  expect(giftPlacement(gift({ num: 3, totalCoin: 1200, bag: true, paidGold: 0 }), 7, rules)).toBe('inline')
  expect(giftPlacement(gift({ uid: 0 }), 0, { ...rules, giftDisplayMode: 'compact' })).toBe('ticker')
  expect(isGiftTimelineEvent(gift({ totalCoin: 999 }), 7, rules)).toBe(false)
  expect(isGiftTimelineEvent(gift(), 7, rules)).toBe(true)
})

test('own free gifts and the zero threshold still work with the brief-hint switch disabled', () => {
  const free = gift({ coinType: 'silver', totalCoin: 1000 })
  expect(giftPlacement(free, 12, { ...DEFAULT_DISPLAY, giftTicker: false, giftDisplayMode: 'compact' })).toBe('inline')
  expect(giftPlacement(free, 7, DEFAULT_DISPLAY)).toBe('hidden')
  expect(giftPlacement(free, 7, { ...DEFAULT_DISPLAY, giftTickerFree: true })).toBe('ticker')
  expect(giftPlacement(free, 7, { ...DEFAULT_DISPLAY, giftInlineMinGold: 0, giftTicker: false })).toBe('inline')
  expect(giftPlacement(gift(), 7, { ...DEFAULT_DISPLAY, giftTicker: false })).toBe('inline')
  expect(giftPlacement(gift(), 7, { ...DEFAULT_DISPLAY, giftDisplayMode: 'compact', giftInlineMinGold: 0 })).toBe('ticker')
})

test('a room that hides gifts shows none from other viewers, and the account\'s own still', () => {
  const hidden = { ...DEFAULT_DISPLAY, hideOthers: true }
  expect(giftPlacement(gift({ totalCoin: 999 }), 7, hidden)).toBe('hidden')
  expect(giftPlacement(gift({ totalCoin: 500000 }), 7, hidden)).toBe('hidden')
  expect(giftPlacement(gift({ totalCoin: 1 }), 12, hidden)).toBe('inline')
  expect(isGiftTimelineEvent(gift({ totalCoin: 500000 }), 7, hidden)).toBe(false)
  expect(isGiftTimelineEvent(gift(), 12, hidden)).toBe(true)
  // Stored without the room's switch, so the rows are there again when it is turned back on.
  expect(isGiftTimelineEvent(gift(), 7, DEFAULT_DISPLAY)).toBe(true)
})

test('each room keeps its own gift switch', () => {
  const one = withGiftsHidden(DEFAULT_DISPLAY, 456, true), two = withGiftsHidden(one, 457, true)
  expect([giftsHidden(one, 456), giftsHidden(one, 457)]).toEqual([true, false])
  expect(withGiftsHidden(two, 456, true).giftHiddenRooms).toEqual([457, 456])
  expect(withGiftsHidden(two, 456, false).giftHiddenRooms).toEqual([457])
  expect(DEFAULT_DISPLAY.giftHiddenRooms).toEqual([])
  expect(normalizeDisplay({ giftHiddenRooms: [456, 456, -1, 1.5, 'x', 457] as number[] }).giftHiddenRooms).toEqual([456, 457])
  expect(normalizeDisplay({}).giftHiddenRooms).toEqual([])
  expect(normalizeDisplay({ giftHiddenRooms: Array.from({ length: 600 }, (_, index) => index + 1) }).giftHiddenRooms.length).toBe(500)
})

test('gift display settings migrate and transfer the exact integer threshold', () => {
  expect(normalizeDisplay({ giftTicker: false })).toMatchObject({ giftTicker: false, giftDisplayMode: 'threshold', giftInlineMinGold: 1000 })
  expect(normalizeDisplay({ giftInlineMinGold: -1 }).giftInlineMinGold).toBe(1000)
  expect(parseGiftThresholdYuan('0')).toBe(0)
  expect(parseGiftThresholdYuan('0.999')).toBe(999)
  expect(parseGiftThresholdYuan('.25')).toBe(250)
  expect(parseGiftThresholdYuan('-0.1')).toBeUndefined()
  expect(parseGiftThresholdYuan('0.0001')).toBeUndefined()
  expect(parseGiftThresholdYuan('')).toBeUndefined()
  expect(giftThresholdYuan(1201)).toBe('1.201')
  const withDisplay = (preferences: object) => sanitizePreferences({
    format: PREFERENCE_FORMAT, version: 1, appVersion: 'test', exportedAt: '2026-11-30T00:00:00Z',
    groups: { display: { theme: 'system', preferences } },
  }).groups.display?.preferences
  expect(withDisplay({ giftDisplayMode: 'compact', giftInlineMinGold: 251 })).toEqual({ giftDisplayMode: 'compact', giftInlineMinGold: 251 })
  expect(withDisplay({ giftTicker: false })).toEqual({ giftTicker: false })
})
