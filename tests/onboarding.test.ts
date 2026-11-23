import { expect, test } from 'bun:test'
import { isFirstLaunch, LOGIN_SAFETY, markTourSeen, roomGuide, tourGuide, tourCardPlace, tourSteps } from '../src/renderer/src/onboarding'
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
  const login = tourSteps(false, process.platform).find(step => step.title === '扫码登录')
  expect(login?.body).toContain(LOGIN_SAFETY)
  expect(tourSteps(false, process.platform)).toHaveLength(tourGuide(process.platform).length)
  expect(tourSteps(true, process.platform).map(step => step.title)).not.toContain('扫码登录')
  expect(tourSteps(true, process.platform)).toHaveLength(tourGuide(process.platform).length - 1)
})

test('the safety statement says what the login relies on and does not present the app itself as official', () => {
  for (const claim of ['B 站官方的扫码登录', '不需要输入密码', '加密保存在本机', '只用于访问 B 站', '不会上传给开发者或其他第三方']) expect(LOGIN_SAFETY).toContain(claim)
  expect(LOGIN_SAFETY).not.toContain('官方客户端')
})

test('the room guide stays reference text and does not become steps with targets', () => {
  expect(roomGuide(process.platform).map(item => item.title)).toEqual(['直播间按钮', '聚焦时切换直播间', '弹幕列表', '发送弹幕', '礼物和 SC'])
  expect(roomGuide(process.platform).every(item => !('target' in item))).toBe(true)
})

test('the card stays fully inside the window next to its target', () => {
  const viewport = { width: 1000, height: 700 }
  expect(tourCardPlace({ left: 400, right: 500, top: 10, bottom: 50 }, 340, viewport)).toEqual({ x: 280, y: 58 })
  expect(tourCardPlace({ left: 950, right: 990, top: 10, bottom: 50 }, 340, viewport)).toEqual({ x: 644, y: 58 })
  expect(tourCardPlace({ left: 0, right: 40, top: 10, bottom: 50 }, 340, viewport)).toEqual({ x: 16, y: 58 })
  expect(tourCardPlace({ left: 400, right: 500, top: 600, bottom: 650 }, 340, viewport)).toEqual({ x: 280, bottom: 108 })
})
