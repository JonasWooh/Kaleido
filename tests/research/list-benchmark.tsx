import React, { useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Virtuoso } from '../../test-results/adoption-validation/node_modules/react-virtuoso/dist/index.mjs'
import { MessageRows } from '../../src/renderer/src/MessageRows'
import { ChatItem } from '../../src/renderer/src/ChatItem'
import { foldRepeated } from '../../src/renderer/src/foldRepeated'
import { DEFAULT_DISPLAY } from '../../src/shared/display'
import type { ChatEvent } from '../../src/shared/types'
import '../../src/renderer/src/styles.css'

const prefs = { ...DEFAULT_DISPLAY, mergeRepeated: false }
const empty = new Set<string>()
const afterPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const makeEvent = (room: number, i: number): ChatEvent => ({ kind: 'danmaku', id: `${room}:${i}`, roomId: room, ts: 1793908800000 + i * 1000,
  uid: i + 1000, uname: `观众${i}`, text: i % 9 ? `测试消息 ${i}，观看直播的普通弹幕。` : `长消息 ${i}：${'内容较长时需要正确换行，保持阅读位置。'.repeat(7)}`, avatar: '' })
let setData: React.Dispatch<React.SetStateAction<ChatEvent[][]>>
const handles = new Map<number, { scrollToIndex: (location: object) => void }>()
function VirtualColumn({ events }: { events: ChatEvent[] }) {
  const rows = useMemo(() => foldRepeated(events, prefs, 123), [events])
  const room = events[0].roomId
  const ref = useRef<(value: any) => void>(value => { if (value) handles.set(room, value); else handles.delete(room) })
  return <Virtuoso ref={ref.current} className="event-list" style={{ height: 570 }} data={rows} initialTopMostItemIndex={{ index: rows.length - 1, align: 'end' }}
    followOutput="auto" computeItemKey={(_i, row) => row.event.id} overscan={200}
    itemContent={(_i, row) => <ChatItem event={row.event} selfUid={123} repeating={false} fresh={false} />} />
}
function Bench({ strategy, initial }: { strategy: string; initial: ChatEvent[][] }) {
  const [data, update] = useState(initial); setData = update
  return <div style={{ display: 'flex', gap: 8, height: 600 }}>{data.map((events, i) => <section key={i} className="room-column" style={{ width: 350, minWidth: 350, height: 600 }}>
    {strategy === 'current' ? <ul className="event-list"><MessageRows older={[]} live={events} fresh={empty} selfUid={123} repeating={false} preferences={prefs} /></ul>
      : <VirtualColumn events={events} />}
  </section>)}</div>
}

;(window as any).listTrial = async (strategy: string, rooms: number, count: number) => {
  const container = document.getElementById('root')!
  const root = createRoot(container)
  let data = Array.from({ length: rooms }, (_, room) => Array.from({ length: count }, (_, i) => makeEvent(201 + room, i)))
  const lastVisible = () => data.every(events => {
    const item = container.querySelector(`[data-event-id="${events.at(-1)!.id}"]`)
    const scroller = item?.closest('.event-list')
    if (!item || !scroller) return false
    const row = item.getBoundingClientRect(), frame = scroller.getBoundingClientRect()
    return row.bottom > frame.top && row.top < frame.bottom
  })
  // Both variants must finish following the last row before the sample is complete.
  const settleBottom = async () => {
    for (let step = 0; step < 10; step++) {
      if (strategy === 'current') for (const el of document.querySelectorAll('.event-list')) el.scrollTop = el.scrollHeight
      else for (const handle of handles.values()) handle.scrollToIndex({ index: 'LAST', align: 'end', behavior: 'auto' })
      await afterPaint()
      if (lastVisible()) return
    }
    throw Error('Follow-to-bottom did not settle: ' + strategy)
  }
  const t0 = performance.now()
  flushSync(() => root.render(<Bench strategy={strategy} initial={data} />))
  const mountSyncMs = performance.now() - t0
  await settleBottom()
  const mountSettledMs = performance.now() - t0
  await sleep(150)
  const batchTimes: number[] = [], batchSync: number[] = []
  for (let batch = 0; batch < 6; batch++) {
    data = data.map((events, room) => [...events.slice(30), ...Array.from({ length: 30 }, (_, i) => makeEvent(201 + room, count + batch * 30 + i))])
    const at = performance.now()
    flushSync(() => setData(data))
    batchSync.push(performance.now() - at)
    await settleBottom(); batchTimes.push(performance.now() - at)
    await sleep(20)
  }
  await sleep(100)
  const result = { strategy, rooms, rowsPerRoom: count, mountSyncMs: Math.round(mountSyncMs), mountSettledMs: Math.round(mountSettledMs),
    batchSettledMs: batchTimes.map(Math.round), batchSyncMs: batchSync.map(Math.round), renderedRows: container.querySelectorAll('[data-event-id]').length,
    domNodes: container.querySelectorAll('*').length, lastMessageVisible: lastVisible(), textPresent: container.textContent!.includes('测试消息') || container.textContent!.includes('长消息') }
  flushSync(() => root.unmount()); await afterPaint(); return result
}
