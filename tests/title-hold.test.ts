import { expect, test } from 'bun:test'
import { holdTitle, releaseTitle, retakeTitle, type TitleHolder } from '../src/renderer/src/titleHold'

// The title TitleTooltip.tsx holds while its bubble describes an element. Removing an attribute that is not there
// changes nothing, so the title is held as an empty one: the app taking it away meanwhile is then seen.
function element(title?: string): TitleHolder & { attributes: Map<string, string> } {
  const attributes = new Map<string, string>()
  if (title !== undefined) attributes.set('title', title)
  return {
    attributes,
    dataset: {},
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attributes.set(name, value) },
  } as TitleHolder & { attributes: Map<string, string> }
}

test('held, the title is empty, so the browser draws no bubble; leaving gives it back', () => {
  const button = element('回到顶部')
  holdTitle(button, '回到顶部')
  expect(button.getAttribute('title')).toBe('')
  expect(button.dataset.tipTitle).toBe('回到顶部')
  releaseTitle(button)
  expect(button.getAttribute('title')).toBe('回到顶部')
  expect(button.dataset.tipTitle).toBeUndefined()
})

test('a title the app takes away while it is held is not written back', () => {
  const button = element('回到顶部')
  holdTitle(button, '回到顶部')
  // React's update for `title={undefined}`, seen by the observer.
  button.attributes.delete('title')
  expect(retakeTitle(button)).toBeUndefined()
  releaseTitle(button)
  expect(button.getAttribute('title')).toBeNull()

  // And when the pointer leaves before the observer has reported it.
  const other = element('回到顶部')
  holdTitle(other, '回到顶部')
  other.attributes.delete('title')
  releaseTitle(other)
  expect(other.getAttribute('title')).toBeNull()
})

test('a title rewritten while held is held again with its new text', () => {
  const chip = element('房间观众 5,000')
  holdTitle(chip, '房间观众 5,000')
  chip.setAttribute('title', '房间观众 5,001')
  expect(retakeTitle(chip)).toBe('房间观众 5,001')
  expect(chip.getAttribute('title')).toBe('')
  releaseTitle(chip)
  expect(chip.getAttribute('title')).toBe('房间观众 5,001')
})
