import { expect, test } from 'bun:test'
import { foldRepeated } from '../src/renderer/src/foldRepeated'
import { DEFAULT_DISPLAY, normalizeDisplay, readDisplay, saveDisplay } from '../src/renderer/src/displayPreferences'
import { normalizeFavorites, readFavorites, saveFavorites } from '../src/renderer/src/favorites'
import type { ChatEvent } from '../src/shared/types'
const event=(i:number,text='相同弹幕',ts=i*1000):ChatEvent=>({kind:'danmaku',id:`d${i}`,roomId:1,ts,uid:i+1,uname:`观众${i}`,text,guardLevel:0,isAdmin:false})
const prefs=normalizeDisplay({mergeRepeated:true,mergeWindowSeconds:5,mergeMinCount:3})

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
test('combo merging stops at a gap, a different combo id, another sender, a hidden sender or when disabled',()=>{
  expect(foldRepeated([gift(0,0),gift(1,6000)],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0,{comboId:'a'}),gift(1,500,{comboId:'b'})],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0,{comboId:'a'}),gift(1,9000,{comboId:'a'})],DEFAULT_DISPLAY)).toHaveLength(1)
  expect(foldRepeated([gift(0,0),gift(1,500,{uid:8})],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0,{uid:0}),gift(1,500,{uid:0})],DEFAULT_DISPLAY)).toHaveLength(2)
  expect(foldRepeated([gift(0,0),gift(1,500)],normalizeDisplay({mergeGifts:false}))).toHaveLength(2)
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
