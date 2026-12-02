import { expect, mock, test } from 'bun:test'
import type { ChatEvent, RoomEventBatch } from '../src/shared/types'
import type { LotteryUpdate } from '../src/shared/lottery'
import { BufferedArchive, type AsyncArchive } from '../src/main/buffered-archive'
const pending: { resolve: (conf: { address: string; key: string }) => void; reject: (err: Error) => void }[] = []
const keys: string[] = []
const sockets: FakeWS[] = []
class FakeWS {
  private handlers = new Map<string, (event: {data: unknown}) => void>()
  constructor(_roomId: number, options: { key: string }) { keys.push(options.key);sockets.push(this) }
  addEventListener(name: string, handler: (event: {data: unknown}) => void) { this.handlers.set(name, handler) }
  emit(data: unknown) { this.handlers.get('msg')?.({data}) }
  close() {}
}
mock.module('@laplace.live/ws', () => ({ LiveWS: FakeWS }))
mock.module('../src/main/bili/room', () => ({ getDanmuConf: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) }))
const { RoomManager } = await import('../src/main/rooms')

test('refresh invalidates in-flight credentials, stale failures cannot trigger another reconnect, closure prevents new sockets', async () => {
  const statuses: any[] = []
  const flushed: any[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 123 } as any,
    { get: () => 'fake' } as any, (batches) => flushed.push(...batches), (status) => statuses.push(status))
  try {
    manager.join({ roomId: 456, shortId: 0, anchorUid: 789, anchorName: 'test', title: '', liveStatus: 1 })
    await Bun.sleep(5)
    manager.restart(456)
    await Bun.sleep(5)
    pending[0].resolve({ address: 'wss://example.invalid', key: 'old' })
    pending[1].resolve({ address: 'wss://example.invalid', key: 'fresh' })
    await Bun.sleep(5)
    expect(keys).toEqual(['fresh'])
    manager.restart(456)
    await Bun.sleep(5)
    manager.restart(456)
    await Bun.sleep(5)
    pending[2].reject(new Error('stale failure'))
    await Bun.sleep(5)
    expect(statuses.some((s) => s.message?.includes('stale failure'))).toBe(false)
    manager.flushPending()
    expect(flushed.flatMap((b) => b.events).filter((e) => e.kind === 'system')).toHaveLength(3)
    manager.leave(456)
    pending[3].resolve({ address: 'wss://example.invalid', key: 'closed' })
    await Bun.sleep(5)
    expect(keys).toEqual(['fresh'])
  } finally { manager.dispose() }
})

test('interaction hints deduplicate across commands, batch with a fixed cap and never become archived chat events',async()=>{
  const batches:any[]=[]
  const manager=new RoomManager({ensureChecked:async()=>{},uid:123} as any,{get:()=>''} as any,value=>batches.push(...value),()=>{})
  try{
    const next=pending.length
    manager.join({roomId:456,shortId:0,anchorUid:789,anchorName:'主播',title:'',liveStatus:1})
    await Bun.sleep(0);pending[next].resolve({address:'wss://example.invalid',key:'hints'})
    await Bun.sleep(0)
    const ws=sockets.at(-1)!,now=Date.now()
    for(let uid=1;uid<=50;uid++){
      ws.emit({cmd:'INTERACT_WORD',data:{uid,uname:`观众 ${uid}`,msg_type:1,timestamp:now}})
      ws.emit({cmd:'ENTRY_EFFECT',data:{uid,copy_writing:`<%观众 ${uid}%> 来了`,timestamp:now}})
    }
    manager.flushPending()
    expect(batches).toHaveLength(1)
    expect(batches[0].events).toEqual([])
    expect(batches[0].interactions).toHaveLength(8)
    expect(batches[0].interactions.map((n:any)=>n.uid)).toEqual([43,44,45,46,47,48,49,50])
    ws.emit({cmd:'INTERACT_WORD',data:{uid:50,uname:'观众 50',msg_type:1,timestamp:now}})
    manager.flushPending();expect(batches).toHaveLength(1)
    manager.leave(456)
    ws.emit({cmd:'INTERACT_WORD',data:{uid:99,uname:'已离开的房间',msg_type:2,timestamp:now}})
    manager.flushPending();expect(batches).toHaveLength(1)
  }finally{manager.dispose()}
})

test('open columns and reservations reuse one socket and release only their own reference', async () => {
  const statuses:any[]=[], watched:any[]=[], batches:any[]=[]
  const manager=new RoomManager({ensureChecked:async()=>{},uid:123} as any,{get:()=>''} as any,b=>batches.push(...b),s=>statuses.push(s))
  const info={roomId:999,shortId:0,anchorUid:789,anchorName:'test',title:'old',liveStatus:0 as const}
  const pendingAt=pending.length, socketsAt=sockets.length
  try {
    const stop=manager.watch(info,s=>watched.push(s),()=>{})
    manager.join(info);await Bun.sleep(5)
    expect(pending.length).toBe(pendingAt+1)
    pending[pendingAt].resolve({address:'wss://example.invalid',key:'shared'});await Bun.sleep(5)
    expect(sockets.length).toBe(socketsAt+1)
    manager.leave(999);const mainCount=statuses.length, watchCount=watched.length
    sockets.at(-1)!.emit({cmd:'LIVE',data:{}})
    expect(watched.length).toBeGreaterThan(watchCount);expect(statuses.length).toBe(mainCount);expect(manager.has(999)).toBe(false)
    stop();const finished=watched.length;sockets.at(-1)!.emit({cmd:'LIVE',data:{}});expect(watched.length).toBe(finished)
  } finally {manager.dispose()}
})

test('real self echoes bypass the timer, coalesce in one socket turn and preserve earlier messages without duplicates',async()=>{
  const batches:any[]=[],auth={ensureChecked:async()=>{},uid:123}
  const manager=new RoomManager(auth as any,{get:()=>''} as any,value=>batches.push(...value),()=>{})
  const message=(uid:number,text:string)=>({cmd:'DANMU_MSG',info:[[0,1,25,16777215,Date.now(),0,0,0,0,0],text,[uid,'观众']]})
  try{
    const next=pending.length
    manager.join({roomId:7890,shortId:0,anchorUid:999,anchorName:'主播',title:'',liveStatus:1})
    await Bun.sleep(0);pending[next].resolve({address:'wss://example.invalid',key:'self-echo'});await Bun.sleep(0)
    const ws=sockets.at(-1)!
    ws.emit(message(456,'before'));ws.emit(message(0,'anonymous'))
    await Promise.resolve();expect(batches).toHaveLength(0)
    ws.emit(message(123,'self'));ws.emit(message(123,'second self'));ws.emit(message(456,'after'))
    expect(batches).toHaveLength(0)
    await Promise.resolve()
    expect(batches).toHaveLength(1)
    expect(batches[0].events.map((event:any)=>event.text)).toEqual(['before','anonymous','self','second self','after'])
    manager.flushPending();expect(batches).toHaveLength(1)
    auth.uid=0;ws.emit(message(0,'logged out'));await Promise.resolve();expect(batches).toHaveLength(1)
    auth.uid=123;ws.emit(message(123,'close while priority flush is queued'))
    manager.dispose();expect(batches).toHaveLength(2)
    await Promise.resolve();expect(batches).toHaveLength(2)
  }finally{manager.dispose()}
})

test('lottery bursts never reach room batches, watchers or the archive, and switching applies to both live sockets', async () => {
  const batches: RoomEventBatch[] = [], archived: RoomEventBatch[] = []
  const watched: ChatEvent[] = [], lotteries: LotteryUpdate[] = []
  const archive = new BufferedArchive({ append: async value => { archived.push(...value) }, close: async () => {} } as AsyncArchive)
  let blocked = true
  const socketStart = sockets.length, confStart = pending.length
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 123 } as any, { get: () => '' } as any,
    value => { batches.push(...value); archive.enqueue(value) }, () => {}, undefined,
    (_roomId, update) => lotteries.push(update), () => blocked)
  const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '主播', title: '', liveStatus: 1 as const }
  const danmu = (text: string, scene = 0, dm_v2?: string, uid = 9) => ({
    cmd: 'DANMU_MSG', info: [[0, 1, 25, 16777215, Date.now(), 0, 0, 0, 0, scene], text, [uid, '观众']], dm_v2,
  })
  const texts = (value: RoomEventBatch[]) => value.flatMap(batch => batch.events.map(event => 'text' in event && event.text))
  try {
    manager.join(room)
    manager.join({ ...room, roomId: 457 })
    manager.watch(room, () => {}, event => watched.push(event))
    await Bun.sleep(0)
    for (const conf of pending.slice(confStart)) conf.resolve({ address: 'wss://example.invalid', key: 'lottery' })
    await Bun.sleep(0)

    const [first, second] = sockets.slice(socketStart)
    for (let i = 0; i < 1000; i++) {
      first.emit(danmu('隐藏口令', 1))
      second.emit(danmu('另一房间口令', 0, 'WAI='))
    }
    manager.flushPending()
    await archive.flush()
    expect(batches).toEqual([])
    expect(archived).toEqual([])
    expect(watched).toEqual([])

    first.emit(danmu('隐藏口令'))
    first.emit(danmu('发送回显', 0, undefined, 123))
    second.emit(danmu('普通聊天', 1, 'WAA='))
    first.emit({ cmd: 'ANCHOR_LOT_AWARD', data: { id: 7 } })
    second.emit({ cmd: 'POPULARITY_RED_POCKET_V2_WINNER_LIST', data: { lot_id: 8 } })
    await Promise.resolve()
    expect(batches.map(batch => batch.roomId)).toEqual([456, 457])
    expect(texts(batches)).toEqual(['隐藏口令', '发送回显', '普通聊天'])
    expect(lotteries).toEqual([{ op: 'end', kind: 'anchor', id: 7 }, { op: 'end', kind: 'red', id: 8 }])

    blocked = false
    first.emit(danmu('关闭之后的新口令', 1))
    second.emit(danmu('第二个房间重新接收', 0, 'WAI='))
    manager.flushPending()
    await archive.flush()
    expect(sockets.length).toBe(socketStart + 2)
    expect(texts(archived)).toEqual(['隐藏口令', '发送回显', '普通聊天', '关闭之后的新口令', '第二个房间重新接收'])
    expect(watched).toHaveLength(3)
  } finally { manager.dispose(); await archive.close() }
})

test('the audience count, pushed every few seconds, reaches the window only when it changed and at most once in five seconds', async () => {
  const statuses:any[]=[]
  const manager=new RoomManager({ensureChecked:async()=>{},uid:123} as any,{get:()=>''} as any,()=>{},s=>statuses.push(s))
  const pendingAt=pending.length
  const realNow=Date.now; let now=realNow()
  Date.now=()=>now
  try {
    manager.join({roomId:998,shortId:0,anchorUid:789,anchorName:'test',title:'t',liveStatus:1 as const});await Bun.sleep(5)
    pending[pendingAt].resolve({address:'wss://example.invalid',key:'audience'});await Bun.sleep(5)
    const ws=sockets.at(-1)!, counts=()=>statuses.filter(s=>s.audience!==undefined).map(s=>s.audience)
    const push=(online_count:number)=>ws.emit({cmd:'ONLINE_RANK_COUNT',data:{count:online_count,online_count}})
    push(700);push(701);now+=3000;push(702)
    expect(counts()).toEqual([700])
    now+=3000;push(703);now+=6000;push(703)
    expect(counts()).toEqual([700,703])
    now+=6000;push(710)
    expect(counts()).toEqual([700,703,710])
  } finally {Date.now=realNow;manager.dispose()}
})
