import { expect, test } from 'bun:test'
import { BASIC_GUIDE, isFirstLaunch, LOGIN_SAFETY, markTourSeen, ROOM_GUIDE, tourCardPlace, tourSteps } from '../src/renderer/src/onboarding'
import { STORAGE_KEYS } from '../src/shared/storageKeys'

const store = (values: Record<string, string> = {}) => ({
  values,
  getItem: (key: string) => values[key] ?? null,
  setItem: (key: string, value: string) => { values[key] = value },
})

test('the guide appears on a true first launch and never again', () => {
  const fresh = store()
  expect(isFirstLaunch(fresh)).toBe(true)
  markTourSeen(fresh)
  expect(isFirstLaunch(fresh)).toBe(false)
})

test('anyone who already used the app is not interrupted by an upgrade', () => {
  for (const key of [STORAGE_KEYS.display, STORAGE_KEYS.legacyDisplay, STORAGE_KEYS.favorites, STORAGE_KEYS.layouts])
    expect(isFirstLaunch(store({ [key]: '{}' }))).toBe(false)
})

test('broken storage keeps the guide away, because the answer could not be remembered', () => {
  expect(isFirstLaunch({ getItem: () => { throw Error('denied') } })).toBe(false)
  expect(() => markTourSeen({ setItem: () => { throw Error('denied') } })).not.toThrow()
})

test('only logged-out users get the login step, which carries the safety statement', () => {
  const login = tourSteps(false).find(step => step.title === '扫码登录')
  expect(login?.body).toContain(LOGIN_SAFETY)
  expect(tourSteps(false).map(step => step.title)).toEqual(['打开直播间', '直播列表', '扫码登录', '设置'])
  expect(tourSteps(true).map(step => step.title)).toEqual(['打开直播间', '直播列表', '设置'])
})

test('the safety statement says what the login relies on and does not present the app itself as official', () => {
  for (const claim of ['B 站官方扫码登录', '无需输入密码', '加密保存在本机', '不上传给开发者']) expect(LOGIN_SAFETY).toContain(claim)
  expect(LOGIN_SAFETY).not.toContain('官方客户端')
})

test('the room guide stays reference text and does not become steps with targets', () => {
  expect(ROOM_GUIDE.map(item => item.title)).toEqual(['直播间按钮', '播放与声音', '监控室', '自由排布', '聚焦时切换直播间', '弹幕列表', '发送弹幕', '本地记录', '录像', '回看', '礼物和 SC', '收藏与提醒', '收藏动态'])
  expect(ROOM_GUIDE.every(item => !('target' in item))).toBe(true)
})

// The limits of docs/ui-text-style.md. A text that needs more room is saying more than one thing.
test('the guide keeps to the wording style: short steps, at most five short points a subject', () => {
  for (const step of BASIC_GUIDE) {
    // The sign-in step states in full what happens to the credentials.
    if (!step.body.includes(LOGIN_SAFETY)) expect([...step.body].length, step.body).toBeLessThanOrEqual(40)
    expect(step.body.endsWith('。'), step.body).toBe(true)
  }
  const points = ROOM_GUIDE.flatMap(topic => topic.points)
  // The page keys its list items by their text.
  expect(new Set(points).size).toBe(points.length)
  for (const topic of ROOM_GUIDE) {
    expect(topic.points.length).toBeGreaterThan(0)
    expect(topic.points.length, topic.title).toBeLessThanOrEqual(5)
  }
  for (const point of points) {
    expect([...point].length, point).toBeLessThanOrEqual(24)
    // A phrase, not a sentence: no full stop, no chain of clauses.
    expect(point).not.toMatch(/[。；]/)
  }
  for (const text of [...BASIC_GUIDE.map(step => step.body), ...points]) expect(text).not.toMatch(/[“”（）]|可以|你|它/)
})

test('the card stays fully inside the window next to its target', () => {
  const viewport = { width: 1000, height: 700 }
  expect(tourCardPlace({ left: 400, right: 500, top: 10, bottom: 50 }, 340, viewport)).toEqual({ x: 280, y: 58 })
  expect(tourCardPlace({ left: 950, right: 990, top: 10, bottom: 50 }, 340, viewport)).toEqual({ x: 644, y: 58 })
  expect(tourCardPlace({ left: 0, right: 40, top: 10, bottom: 50 }, 340, viewport)).toEqual({ x: 16, y: 58 })
  expect(tourCardPlace({ left: 400, right: 500, top: 600, bottom: 650 }, 340, viewport)).toEqual({ x: 280, bottom: 108 })
})
