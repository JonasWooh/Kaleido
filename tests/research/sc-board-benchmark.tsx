import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { SuperChatBoard } from '../../src/renderer/src/SuperChatBoard'
import { SuperChatBoard as BaselineBoard } from '../../test-results/adoption-validation/sc-baseline/SuperChatBoard'
import type { PinnedSuperChat } from '../../src/renderer/src/superChats'
import '../../src/renderer/src/styles.css'

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
let previous: ReturnType<typeof createRoot> | undefined
async function trial(mode: 'baseline' | 'current', count: number, open: boolean) {
  previous?.unmount()
  const parent = document.querySelector<HTMLDivElement>('#root')!
  parent.replaceChildren()
  const now = Date.now()
  const sc: PinnedSuperChat[] = Array.from({ length: count }, (_, i) => ({ event: {
    kind: 'superchat', id: `sc-${i}`, roomId: 1, uid: i + 1, uname: `观众 ${i}`, price: (i % 10 + 1) * 30,
    ts: now - 120_000 - i * 1000, endsAt: i < count / 4 ? now + 600_000 : now - 1000,
    text: `用真实 SC 组件验证无关普通弹幕更新 ${i}。`,
  } }))
  const Board = mode === 'current' ? SuperChatBoard : BaselineBoard
  let update!: (tick: number) => void
  function Harness() {
    const [tick, setTick] = useState(0); update = setTick
    const [order, setOrder] = useState<'price' | 'time'>('price')
    return <div style={{ width: 400 }}><p id="ordinary-message">普通消息批次 {tick}</p><Board superChats={sc} historySort={order} onHistorySort={setOrder}/></div>
  }
  const root = createRoot(parent); previous = root
  flushSync(() => root.render(<Harness/>))
  await frame(); await frame()
  if (open) {
    document.querySelector<HTMLButtonElement>('.sc-history-toggle')!.click()
    await frame(); await frame()
  }
  // Finish finite entry transitions before measuring unrelated updates; live chip countdowns keep running.
  await Promise.allSettled(document.getAnimations().filter(animation => {
    const timing = animation.effect?.getComputedTiming()
    return timing && typeof timing.endTime === 'number' && timing.endTime <= 1000
  }).map(animation => animation.finished))
  await frame(); await frame()
  const start = performance.now()
  for (let tick = 1; tick <= 60; tick++) flushSync(() => update(tick))
  const syncWorkMs = performance.now() - start
  await frame(); await frame()
  const settledMs = performance.now() - start
  const rect = document.querySelector('#ordinary-message')!.getBoundingClientRect()
  const latestVisible = rect.top >= 0 && rect.bottom <= innerHeight
  let firstSortAnimations = 0
  const originalAnimate = Element.prototype.animate
  if (open) {
    Element.prototype.animate = function(...args) {
      if (this.matches('.sc-history-list > .ev-sc')) firstSortAnimations++
      return Reflect.apply(originalAnimate, this, args)
    }
    try { flushSync(() => document.querySelectorAll<HTMLButtonElement>('.sc-sort button')[1].click()) }
    finally { Element.prototype.animate = originalAnimate }
  }
  return { mode, count, open, syncWorkMs, settledMs,
    latest: document.querySelector('#ordinary-message')?.textContent, latestVisible, firstSortAnimations,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    firstHistoryId: document.querySelector<HTMLElement>('.sc-history-list > li')?.dataset.eventId,
    active: document.querySelectorAll('.sc-chip').length, history: document.querySelectorAll('.sc-history-list > li').length }
}
Object.assign(window, { scBoardTrial: trial })
