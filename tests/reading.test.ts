import { expect, test } from 'bun:test'
import { foldRepeated } from '../src/renderer/src/foldRepeated'
import { DEFAULT_DISPLAY, normalizeDisplay, readDisplay, saveDisplay } from '../src/renderer/src/displayPreferences'
import { normalizeFavorites, readFavorites, saveFavorites } from '../src/renderer/src/favorites'
import type { ChatEvent } from '../src/shared/types'
import { DEFAULT_LIVE_MESSAGE_LIMIT, LIVE_RENDER_LIMIT, estimateMessageMemory, liveMessageLimit, sampleMessageMemory, validLiveMessageLimit } from '../src/shared/messageMemory'
import { appendHistory, bufferedPage, historyWindowIds, liveWindow, MAX_READING_EVENTS, prependBuffered } from '../src/renderer/src/chatWindow'
const event=(i:number,text='相同弹幕',ts=i*1000):ChatEvent=>({kind:'danmaku',id:`d${i}`,roomId:1,ts,uid:i+1,uname:`观众${i}`,text,guardLevel:0,isAdmin:false})
const prefs=normalizeDisplay({mergeRepeated:true,mergeWindowSeconds:5,mergeMinCount:3})

test('retention estimates scale with counts, rooms and actual message size while sampling stays bounded', () => {
  expect(liveMessageLimit(undefined)).toBe(DEFAULT_LIVE_MESSAGE_LIMIT)
  for (const bad of [0, 99, 50001, 1000.5, NaN, '5000']) expect(validLiveMessageLimit(bad)).toBe(false)
  expect(validLiveMessageLimit(100)).toBe(true); expect(validLiveMessageLimit(50000)).toBe(true)
  const empty = sampleMessageMemory([])
  expect(empty.sampleCount).toBe(0)
  const fallback = estimateMessageMemory(5000, empty)
  expect(fallback.perRoomLow).toBeGreaterThan(0); expect(fallback.allRoomsHigh).toBe(0)
  const small = sampleMessageMemory([Array(50000).fill(event(0)), Array(50000).fill(event(1))])
  expect(small.sampleCount).toBeLessThanOrEqual(256); expect(small.currentMessages).toBe(100000)
  const base = estimateMessageMemory(5000, small), doubled = estimateMessageMemory(10000, small)
  expect(doubled.perRoomHigh).toBe(base.perRoomHigh * 2)
  expect(base.allRoomsHigh).toBe(base.perRoomHigh * 2)
  const large = estimateMessageMemory(5000, sampleMessageMemory([[event(0, '长文本'.repeat(1000))]]))
  expect(large.perRoomLow).toBeGreaterThan(base.perRoomLow)
  expect(large.perRoomHigh).toBeGreaterThan(large.perRoomLow)
})

test('a large live cache pages entirely in memory with bounded rendering and preserves disk lookup anchors', () => {
  const buffer = Array.from({length:50000}, (_, i) => event(i))
  let view = { events: liveWindow(buffer), historicalCount: 0 }
  expect(view.events).toHaveLength(LIVE_RENDER_LIMIT); expect(view.events[0].id).toBe(`d${50000 - LIVE_RENDER_LIMIT}`)
  const bufferedCount = buffer.length - view.events.length
  for (let i = 0; i < bufferedCount; i += 100) {
    const older = bufferedPage(view, buffer)
    expect(older).toHaveLength(Math.min(100, bufferedCount - i))
    view = prependBuffered(view, older)
    expect(view.events.length).toBeLessThanOrEqual(MAX_READING_EVENTS)
  }
  expect(view.events[0].id).toBe('d0'); expect(view.historicalCount).toBe(0)
  expect(bufferedPage(view, buffer)).toEqual([])
  expect(buffer).toHaveLength(50000)
  const ids = historyWindowIds(view, buffer)
  expect(ids).toHaveLength(50000)
  expect(ids).toContain('d25000'); expect(ids).toContain('d49999')
})

test('repeat merging is opt-in and anchors each segment to the first message, including the exact boundary',()=>{
  const source=Array.from({length:12},(_,i)=>event(i))
  expect(foldRepeated(source,DEFAULT_DISPLAY)).toHaveLength(12)
  expect(foldRepeated(source,prefs).map(r=>[r.event.id,r.count])).toEqual([['d0',5],['d5',5],['d10',1],['d11',1]])
  expect(source).toHaveLength(12)
  expect(Object.keys(source[0])).not.toContain('count')
})
test('other text, non-danmaku, image variants and backwards timestamps break the consecutive run',()=>{
  const source=[event(0),event(1),event(2),event(3,'不同内容'),event(4),event(5),event(6)]
  expect(foldRepeated(source,prefs).map(r=>r.count)).toEqual([3,1,3])
  expect(foldRepeated([event(0),event(1),{kind:'system',id:'s',roomId:1,ts:1000,text:'提示'},event(2)],prefs)).toHaveLength(4)
  expect(foldRepeated([event(0),{...event(1),emoteUrl:'https://i0.hdslb.com/a.png'},event(2)],prefs)).toHaveLength(3)
  expect(foldRepeated([event(2),event(1),event(3)],prefs)).toHaveLength(3)
  expect(foldRepeated([event(0,'空格'),event(1,'空格 '),event(2,'空格')],prefs)).toHaveLength(3)
})
test('same text with different inline emoji artwork does not merge; high rate segments remain independent',()=>{
  const a={...event(0,'[笑]'),emots:{'[笑]':{url:'https://i0.hdslb.com/a.png',width:20,height:20}}}
  const b={...event(1,'[笑]'),emots:{'[笑]':{url:'https://i0.hdslb.com/b.png',width:20,height:20}}}
  expect(foldRepeated([a,b,{...a,id:'last',ts:2000}],prefs)).toHaveLength(3)
  const rows=foldRepeated(Array.from({length:1000},(_,i)=>event(i,'刷屏',i*10)),prefs)
  expect(rows.map(r=>r.count)).toEqual([500,500])
  expect(rows[0].event.id).not.toBe(rows[1].event.id)
})
const gift=(i:number,ts:number,extra:Partial<Extract<ChatEvent,{kind:'gift'}>>={}):ChatEvent=>({kind:'gift',id:`g${i}`,roomId:1,ts,uid:7,uname:'送礼的人',
  action:'投喂',giftName:'小花花',giftId:31036,num:1,coinType:'gold',totalCoin:100,...extra})
test('combo gifts merge into one row at the latest send, even with chat in between',()=>{
  const rows=foldRepeated([gift(0,0),event(1,'聊天',500),gift(2,1000),gift(3,2000,{num:2,totalCoin:200})],DEFAULT_DISPLAY)
  expect(rows.map(r=>r.event.id)).toEqual(['d1','g0'])
  expect(rows[1]).toMatchObject({lastId:'g3',endTs:2000,gift:{num:4,totalCoin:400,sends:3}})
})
test('a combo keeps its row and latest known artwork when the same gift id changes image',()=>{
  const original = 'https://s1.hdslb.com/bfs/live/old.png'
  const updated = 'https://i0.hdslb.com/bfs/live/new.webp'
  const first = gift(0, 0, { giftImage: original, giftImageStill: true })
  const missing = gift(1, 500)
  const changed = gift(2, 1000, { giftImage: updated })
  expect(foldRepeated([first, missing], DEFAULT_DISPLAY)[0].gift)
    .toMatchObject({ image: original, imageIsStill: true, num: 2 })
  const rows = foldRepeated([first, missing, changed, gift(3, 2000)], DEFAULT_DISPLAY)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ event: { id: 'g0' }, lastId: 'g3', gift: { image: updated, num: 4, sends: 4 } })
  expect(rows[0].gift?.imageIsStill).toBeUndefined()
})
test('combo merging stops at a gap, a different combo id, another sender, a hidden sender or when disabled',()=>{
  expect(foldRepeated([gift(0,0),gift(1,6000)],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0,{comboId:'a'}),gift(1,500,{comboId:'b'})],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0,{comboId:'a'}),gift(1,9000,{comboId:'a'})],DEFAULT_DISPLAY)).toHaveLength(1)
  expect(foldRepeated([gift(0,0),gift(1,500,{uid:8})],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0,{uid:0}),gift(1,500,{uid:0})],DEFAULT_DISPLAY)).toHaveLength(2)
})
test('new defaults and one-time migration turn hints off without discarding block rules; explicit choices persist',()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),values=new Map<string,string>()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)}})
  try{
    expect(readDisplay().entryHints).toBe(false)
    values.set('displayPreferences.v1',JSON.stringify({entryHints:true,blockedKeywords:['广告'],blockedUsers:[{uid:12,name:'a'}]}))
    expect(readDisplay()).toMatchObject({entryHints:false,blockedKeywords:['广告'],blockedUsers:[{uid:12,name:'a'}],mergeRepeated:false})
    saveDisplay(normalizeDisplay({...readDisplay(),entryHints:true,mergeRepeated:true}))
    expect(readDisplay()).toMatchObject({entryHints:true,mergeRepeated:true})
    saveFavorites([{roomId:123,name:'常看'}, {roomId:456,name:'电台'}])
    expect(readFavorites()).toEqual([{roomId:123,name:'常看'},{roomId:456,name:'电台'}])
  }finally{if(prior)Object.defineProperty(globalThis,'localStorage',prior);else delete (globalThis as any).localStorage}
  expect(normalizeFavorites([{roomId:1,name:'old'},{roomId:1,name:'new'},{roomId:-1},{roomId:'bad'}])).toEqual([{roomId:1,name:'new'}])
  expect(normalizeDisplay({mergeWindowSeconds:0,mergeMinCount:1})).toMatchObject({mergeWindowSeconds:5,mergeMinCount:3})
})


test('repeat groups tolerate the configured raw-message gap without hiding intervening messages', () => {
  const options = normalizeDisplay({ ...prefs, mergeMaxGap: 1, mergeWindowSeconds: 10 })
  const source = [event(0), event(1, '中间一句'), event(2), event(3, '另一句'), event(4)]
  expect(foldRepeated(source, options).map(r => [r.event.id, r.count])).toEqual([['d0', 3], ['d1', 1], ['d3', 1]])
  expect(source).toHaveLength(5)
  expect(foldRepeated(source, prefs)).toHaveLength(5)
  expect(foldRepeated([event(0), event(1,'a'), event(2,'b'), event(3), event(4)], options)).toHaveLength(5)
  expect(foldRepeated(source, { ...options, mergeWindowSeconds: 4 })).toHaveLength(5)
})

test('sticker ids merge changing CDN urls and labels, while different stickers and inline art stay separate', () => {
  const sticker = (i: number) => ({ ...event(i, '表情' + i), emoteId: 'same', emoteUrl: 'https://i0.hdslb.com/' + i + '.png' })
  const source = [sticker(0), event(1, '聊天'), sticker(2), event(3, '聊天2'), sticker(4)]
  const options = normalizeDisplay({ ...prefs, mergeMaxGap: 1 })
  expect(foldRepeated(source, options).map(r => [r.event.id, r.count])).toEqual([['d0', 3], ['d1', 1], ['d3', 1]])
  expect(foldRepeated([sticker(0), { ...sticker(1), emoteId: 'other' }, sticker(2)], prefs)).toHaveLength(3)
  const inline = (i: number) => ({ ...event(i, '[笑]'), emots: { '[笑]': { url: 'https://i0.hdslb.com/a.png?t=' + i, width: 20 + i, height: 20 } } })
  expect(foldRepeated([inline(0), inline(1), inline(2)], prefs)[0].count).toBe(3)
  expect(normalizeDisplay({ mergeMaxGap: 21 }).mergeMaxGap).toBe(0)
  expect(normalizeDisplay({ mergeMaxGap: -1 }).mergeMaxGap).toBe(0)
  expect(normalizeDisplay({ mergeMaxGap: 2 }).mergeMaxGap).toBe(2)
})

test('reading on from saved records adds below and gives up the oldest rows of a full window', () => {
  const row = (n: number) => ({ kind: 'danmaku', id: `r${n}`, roomId: 1, ts: n, uid: 1, uname: 'u', text: String(n), guardLevel: 0, isAdmin: false }) as ChatEvent
  const start = { events: [row(1), row(2), row(3)], historicalCount: 3, lastOrdinal: 10 }
  // Rows already there are not added twice; the ones that stay keep their places (the last place moves on by what was added).
  const next = appendHistory(start, [row(3), row(4), row(5)])
  expect(next.events.map(event => event.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
  expect(next).toMatchObject({ historicalCount: 5, lastOrdinal: 12 })
  expect(appendHistory(start, [])).toMatchObject({ historicalCount: 3, lastOrdinal: 10 })
  const full = { events: Array.from({ length: MAX_READING_EVENTS }, (_, i) => row(i)), historicalCount: MAX_READING_EVENTS, lastOrdinal: MAX_READING_EVENTS - 1 }
  const slid = appendHistory(full, [row(MAX_READING_EVENTS), row(MAX_READING_EVENTS + 1)])
  expect(slid.events).toHaveLength(MAX_READING_EVENTS)
  expect([slid.events[0].id, slid.events.at(-1)!.id]).toEqual(['r2', `r${MAX_READING_EVENTS + 1}`])
  // Row r2 was at place 2 and still is: last place minus the rows after it.
  expect(slid.lastOrdinal! - (slid.events.length - 1)).toBe(2)
})
