// Tab inside a modal: the comments page over the drawer (whose other parts are inert) and the picture viewer.
import { expect, test } from 'bun:test'
import { isTabKey, tabStops, wrapIndex } from '../src/renderer/src/focusTrap'

const element = (name: string, { inert = false, hidden = false, laidOut = true, tabIndex = 0 } = {}) => ({
  name, tabIndex,
  getClientRects: () => ({ length: laidOut ? 1 : 0 }),
  closest: (selector: string) => (selector.includes('[inert]') && inert) || (selector.includes('[hidden]') && hidden) ? {} : null,
})

test('stops leave out what is inert, hidden, not laid out or taken out of the Tab order', () => {
  // The drawer's tabs and close button are inert while the comments page is open over it.
  const candidates = [element('页签', { inert: true }), element('关闭', { inert: true }), element('返回'), element('100%', { hidden: true }),
    element('折叠', { laidOut: false }), element('表情分组', { tabIndex: -1 }), element('评论框')]
  expect(tabStops(candidates).map(item => item.name)).toEqual(['返回', '评论框'])
})

test('Tab wraps at both ends and enters from outside; in between it is left to the browser', () => {
  // Focus on the last stop (the comment box while 发布 is disabled): Tab goes to the first, 返回.
  expect(wrapIndex(2, 1, false)).toBe(0)
  // Shift+Tab on 返回 goes to the last stop instead of out of the dialog.
  expect(wrapIndex(2, 0, true)).toBe(1)
  expect(wrapIndex(3, 1, false)).toBeUndefined()
  expect(wrapIndex(3, 1, true)).toBeUndefined()
  // Focus left on the page under the picture viewer: Tab enters at the first stop, Shift+Tab at the last.
  expect(wrapIndex(3, -1, false)).toBe(0)
  expect(wrapIndex(3, -1, true)).toBe(2)
  expect(wrapIndex(0, -1, false)).toBeUndefined()
})

test('only plain Tab and Shift+Tab are kept in; Ctrl+Tab stays a shortcut', () => {
  const key = (extra: Partial<{ key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }>) => ({ key: 'Tab', ctrlKey: false, altKey: false, metaKey: false, ...extra })
  expect(isTabKey(key({}))).toBe(true)
  expect(isTabKey(key({ ctrlKey: true }))).toBe(false)
  expect(isTabKey(key({ altKey: true }))).toBe(false)
  expect(isTabKey(key({ key: 'Escape' }))).toBe(false)
})
