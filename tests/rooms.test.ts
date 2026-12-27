import { expect, jest, mock, spyOn, test } from 'bun:test'
import type { ChatEvent, RoomEventBatch, RoomStatus } from '../src/shared/types'
import type { LotteryUpdate } from '../src/shared/lottery'
import { SessionRankService } from '../src/main/session-rank'
import { BufferedArchive, type AsyncArchive } from '../src/main/buffered-archive'
const pending: { resolve: (conf: { address: string; key: string }) => void; reject: (err: Error) => void }[] = []
const keys: string[] = []
const sockets: FakeWS[] = []
class FakeWS {
  private handlers = new Map<string, (event: {data: unknown}) => void>()
  closes = 0
  closeSynchronously = false
  constructor(_roomId: number, options: { key: string }) { keys.push(options.key);sockets.push(this) }
  addEventListener(name: string, handler: (event: {data: unknown}) => void) { this.handlers.set(name, handler) }
  emit(data: unknown) { this.handlers.get('msg')?.({data}) }
  signal(name: 'live' | 'heartbeat' | 'close') { this.handlers.get(name)?.({ data: 42 }) }
  close() { this.closes++; if (this.closeSynchronously) this.signal('close') }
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
    expect(watched.some(status => 'title' in status || 'liveStatus' in status)).toBe(false)
    expect(pending.length).toBe(pendingAt+1)
    pending[pendingAt].resolve({address:'wss://example.invalid',key:'shared'});await Bun.sleep(5)
    expect(sockets.length).toBe(socketsAt+1)
    manager.leave(999);const mainCount=statuses.length, watchCount=watched.length
    sockets.at(-1)!.emit({cmd:'LIVE',data:{}})
    expect(watched.length).toBeGreaterThan(watchCount);expect(statuses.length).toBe(mainCount);expect(manager.has(999)).toBe(false)
    stop();const finished=watched.length;sockets.at(-1)!.emit({cmd:'LIVE',data:{}});expect(watched.length).toBe(finished)
  } finally {manager.dispose()}
})

test('a room asked for again (a reloaded page) answers with the state it is in; openRooms lists the page\'s rooms', async () => {
  const manager=new RoomManager({ensureChecked:async()=>{},uid:123} as any,{get:()=>''} as any,()=>{},()=>{})
  const pendingAt=pending.length
  try {
    manager.join({roomId:1234,shortId:0,anchorUid:1,anchorName:'主播',title:'',liveStatus:0})
    await Bun.sleep(5)
    pending[pendingAt].resolve({address:'wss://example.invalid',key:'k'});await Bun.sleep(5)
    const again={roomId:1234,shortId:0,anchorUid:1,anchorName:'主播',title:'',liveStatus:0 as const}
    manager.join(again)
    expect(again.connectionState).toBe(manager.connectionStatus(1234).state)
    expect(manager.openRooms()).toEqual([1234])
    manager.leave(1234)
    expect(manager.openRooms()).toEqual([])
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

const pushOf = (id: string, text = id) => { const meta: unknown[] = Array(16).fill(0); meta[4] = Date.now(); meta[15] = { extra: JSON.stringify({ send_from_me: false, id_str: id }), user: { base: { name: '观众' } } }; return { cmd: 'DANMU_MSG', info: [meta, text, [7, '观众', 0], [], [], [], 0, 0] } }
const recentOf = (id: string): ChatEvent => ({ kind: 'danmaku', id: `dm-${id}`, roomId: 456, ts: Date.now() - 5000, uid: 7, uname: '观众', text: id, guardLevel: 0, isAdmin: false, recent: true })
const roomInfo = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '主播', title: '', liveStatus: 1 as const }

test('a silent first handshake reconnects without a close event and ignores all late events from the old socket', async () => {
  jest.useFakeTimers()
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  const statuses: RoomStatus[] = [], messages: string[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => '' } as any,
    () => {}, status => statuses.push(status), event => messages.push(event.id))
  const start = pending.length
  try {
    manager.join({ ...roomInfo })
    await Promise.resolve()
    pending[start].resolve({ address: 'wss://example.invalid', key: 'silent' })
    await Promise.resolve()
    const old = sockets.at(-1)!
    jest.advanceTimersByTime(74_999)
    expect(old.closes).toBe(0)
    jest.advanceTimersByTime(1)
    expect(old.closes).toBe(1)
    expect(statuses.at(-1)).toMatchObject({ state: 'reconnecting', message: expect.stringContaining('超时') })
    const late = () => { old.signal('live'); old.signal('heartbeat'); old.emit(pushOf('old-socket')); old.signal('close') }
    const beforeRetry = statuses.length
    late()
    expect(statuses).toHaveLength(beforeRetry)
    jest.advanceTimersByTime(1300) // first retry: 1 s with up to 30% jitter
    await Promise.resolve()
    expect(pending).toHaveLength(start + 2)
    pending[start + 1].resolve({ address: 'wss://example.invalid', key: 'recovered' })
    await Promise.resolve()
    const next = sockets.at(-1)!
    expect(next).not.toBe(old)
    next.signal('live')
    const connected = statuses.length
    late()
    next.emit(pushOf('new-socket'))
    expect(statuses).toHaveLength(connected)
    expect(manager.connectionStatus(456).state).toBe('connected')
    expect(messages).toEqual(['dm-new-socket'])
    next.closeSynchronously = true
    manager.leave(456)
    expect(next.closes).toBe(1)
    next.signal('live'); next.emit(pushOf('after-leave'))
    jest.advanceTimersByTime(120_000)
    await Promise.resolve()
    expect(next.closes).toBe(1)
    expect(pending).toHaveLength(start + 2)
    expect(messages).toEqual(['dm-new-socket'])
  } finally { manager.dispose(); warn.mockRestore(); jest.useRealTimers() }
})

test('live, heartbeat and messages reset the deadline, a synchronous close retries once and leaving cancels that retry', async () => {
  jest.useFakeTimers()
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  const statuses: RoomStatus[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => '' } as any,
    () => {}, status => statuses.push(status))
  const start = pending.length
  try {
    manager.join({ ...roomInfo })
    await Promise.resolve()
    pending[start].resolve({ address: 'wss://example.invalid', key: 'active' })
    await Promise.resolve()
    const ws = sockets.at(-1)!
    ws.closeSynchronously = true
    jest.advanceTimersByTime(60_000); ws.signal('live')
    jest.advanceTimersByTime(60_000); ws.signal('heartbeat')
    jest.advanceTimersByTime(60_000); ws.emit(pushOf('still-active'))
    jest.advanceTimersByTime(74_999)
    expect(ws.closes).toBe(0)
    jest.advanceTimersByTime(1)
    expect(ws.closes).toBe(1)
    expect(statuses.filter(item => item.state === 'reconnecting')).toHaveLength(1)
    manager.leave(456)
    jest.advanceTimersByTime(120_000)
    await Promise.resolve()
    expect(pending).toHaveLength(start + 1)
    expect(ws.closes).toBe(1)
  } finally { manager.dispose(); warn.mockRestore(); jest.useRealTimers() }
})

test('recent danmaku go out before what the new connection pushes, nothing is shown twice, and only pushes reach live listeners', async () => {
  const batches: RoomEventBatch[] = [], live: ChatEvent[] = []
  let answer!: (events: ChatEvent[]) => void, reads = 0
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 123 } as any, { get: () => '' } as any, value => batches.push(...value), () => {}, event => live.push(event), undefined, undefined,
    () => { reads++; return new Promise<ChatEvent[]>(resolve => { answer = resolve }) })
  const shown = () => { manager.flushPending(); return batches.flatMap(batch => batch.events).map(event => `${event.id}${event.kind === 'danmaku' && event.recent ? ' recent' : ''}`) }
  try {
    const next = pending.length
    manager.join({ ...roomInfo })
    await Bun.sleep(0); pending[next].resolve({ address: 'wss://example.invalid', key: 'recent' })
    await Bun.sleep(0)
    expect(reads).toBe(1)
    const ws = sockets.at(-1)!
    // Pushed while the list is still on its way: held back.
    ws.emit(pushOf('aaaaaaaa03')); ws.emit(pushOf('aaaaaaaa04'))
    const entered = Date.now(), observed: (number | undefined)[] = []
    manager.watch({ ...roomInfo }, () => {}, (_event, receivedAt) => observed.push(receivedAt))
    expect(shown()).toEqual([])
    expect(live).toEqual([])
    // The list holds two older ones and one that was pushed meanwhile.
    answer([recentOf('aaaaaaaa01'), recentOf('aaaaaaaa02'), recentOf('aaaaaaaa03')])
    await Bun.sleep(0)
    expect(shown()).toEqual(['dm-aaaaaaaa01 recent', 'dm-aaaaaaaa02 recent', 'dm-aaaaaaaa03', 'dm-aaaaaaaa04'])
    expect(live.map(event => event.id)).toEqual(['dm-aaaaaaaa03', 'dm-aaaaaaaa04'])
    expect(observed).toHaveLength(2)
    expect(observed.every(at => at !== undefined && at <= entered)).toBe(true)
    // From here pushes go straight out; one the server repeats is dropped.
    ws.emit(pushOf('aaaaaaaa05')); ws.emit(pushOf('aaaaaaaa05')); ws.emit(pushOf('aaaaaaaa02'))
    expect(shown().slice(4)).toEqual(['dm-aaaaaaaa05'])
    // A reconnect right away does not read the list again.
    manager.restart(456)
    await Bun.sleep(0); pending.at(-1)!.resolve({ address: 'wss://example.invalid', key: 'again' })
    await Bun.sleep(0)
    expect(reads).toBe(1)
    sockets.at(-1)!.emit(pushOf('aaaaaaaa06'))
    expect(shown().filter(id => id.startsWith('dm-')).at(-1)).toBe('dm-aaaaaaaa06')
  } finally { manager.dispose() }
})

test('the recent list is not waited for long, not asked for without a login, and a failed read holds nothing back', async () => {
  const run = async (uid: number, recent: () => Promise<ChatEvent[]>) => {
    const batches: RoomEventBatch[] = []
    const manager = new RoomManager({ ensureChecked: async () => {}, uid } as any, { get: () => '' } as any, value => batches.push(...value), () => {}, undefined, undefined, undefined, recent)
    const next = pending.length
    manager.join({ ...roomInfo })
    await Promise.resolve(); pending[next].resolve({ address: 'wss://example.invalid', key: 'x' })
    await Promise.resolve()
    return { manager, ws: sockets.at(-1)!, shown: () => { manager.flushPending(); return batches.flatMap(batch => batch.events).map(event => event.id) } }
  }
  // Without a login the server's list is empty: not asked, nothing held.
  let reads = 0
  const anonymous = await run(0, async () => { reads++; return [] })
  try { anonymous.ws.emit(pushOf('bbbbbbbb01')); expect(anonymous.shown()).toEqual(['dm-bbbbbbbb01']); expect(reads).toBe(0) } finally { anonymous.manager.dispose() }
  // A read that fails lets the pushes out at once.
  const failing = await run(123, async () => { throw new Error('offline') })
  try { failing.ws.emit(pushOf('bbbbbbbb02')); await Bun.sleep(0); expect(failing.shown()).toEqual(['dm-bbbbbbbb02']) } finally { failing.manager.dispose() }
  // A read that takes too long: the pushes go out after the hold, and the late list is dropped rather than shown out of order.
  jest.useFakeTimers()
  try {
    let late!: (events: ChatEvent[]) => void
    const slow = await run(123, () => new Promise<ChatEvent[]>(resolve => { late = resolve }))
    try {
      slow.ws.emit(pushOf('bbbbbbbb04'))
      jest.advanceTimersByTime(1499)
      expect(slow.shown()).toEqual([])
      jest.advanceTimersByTime(1)
      expect(slow.shown()).toEqual(['dm-bbbbbbbb04'])
      late([recentOf('bbbbbbbb03')])
      await Promise.resolve()
      expect(slow.shown()).toEqual(['dm-bbbbbbbb04'])
    } finally { slow.manager.dispose() }
  } finally { jest.useRealTimers() }
  // The room is left while the list is on its way: nothing arrives for it afterwards.
  let gone!: (events: ChatEvent[]) => void
  const left = await run(123, () => new Promise<ChatEvent[]>(resolve => { gone = resolve }))
  try { left.manager.leave(456); gone([recentOf('bbbbbbbb05')]); await Bun.sleep(0); expect(left.shown()).toEqual([]) } finally { left.manager.dispose() }
})

test('after a reconnect the recent list only adds what was sent while disconnected', async () => {
  const batches: RoomEventBatch[] = []
  const answers: ((events: ChatEvent[]) => void)[] = []
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 123 } as any, { get: () => '' } as any, value => batches.push(...value), () => {}, undefined, undefined, undefined,
    () => new Promise<ChatEvent[]>(resolve => { answers.push(resolve) }))
  const shown = () => { manager.flushPending(); return batches.flatMap(batch => batch.events).map(event => event.id).filter(id => id.startsWith('dm-')) }
  const at = (id: string, ts: number): ChatEvent => ({ ...recentOf(id), ts })
  try {
    const next = pending.length
    manager.join({ ...roomInfo })
    await Bun.sleep(0); pending[next].resolve({ address: 'wss://example.invalid', key: 'first' })
    await Bun.sleep(0)
    answers[0]([])
    await Bun.sleep(0)
    sockets.at(-1)!.emit(pushOf('cccccccc02'))
    expect(shown()).toEqual(['dm-cccccccc02'])
    // Long enough for the list to be read again.
    now += 6000
    manager.restart(456)
    await Bun.sleep(0); pending.at(-1)!.resolve({ address: 'wss://example.invalid', key: 'second' })
    await Bun.sleep(0)
    expect(answers).toHaveLength(2)
    // One never pushed to this connection but sent before what is already shown, the one already shown, and one sent during the gap.
    answers[1]([at('cccccccc01', now - 9000), at('cccccccc02', now - 6000), at('cccccccc03', now - 2000)])
    await Bun.sleep(0)
    expect(shown()).toEqual(['dm-cccccccc02', 'dm-cccccccc03'])
  } finally { Date.now = realNow; manager.dispose() }
})

test('a pending history request cannot discard pushes or charge them to the following broadcast', async () => {
  for (const action of ['restart', 'account', 'leave', 'quit', 'broadcast']) {
    let release!: (events: ChatEvent[]) => void
    const batches: RoomEventBatch[] = [], automated: string[] = [], totals: number[] = []
    const rank = new SessionRankService()
    rank.open(456, 1)
    const manager = new RoomManager({ ensureChecked: async () => {}, uid: 123 } as any, { get: () => '' } as any,
      value => batches.push(...value), status => {
        rank.status(status)
        if (status.liveStatus !== undefined) totals.push(rank.state(456).totalGold)
      }, (event, at, retiring) => {
        if (event.kind === 'danmaku' && !retiring && at) automated.push(event.id)
        rank.observe(event)
      }, undefined, undefined, () => new Promise(resolve => { release = resolve }))
    try {
      const next = pending.length
      manager.join({ ...roomInfo })
      await Bun.sleep(0); pending[next].resolve({ address: 'wss://example.invalid', key: 'held' }); await Bun.sleep(0)
      const ws = sockets.at(-1)!
      ws.emit(pushOf('bbbbbbbb07')); ws.emit(pushOf('bbbbbbbb07'))
      ws.emit({ cmd: 'SEND_GIFT', data: { uid: 1, uname: 'A', coin_type: 'gold', total_coin: 1000, giftName: '花', num: 1 } })
      ws.emit({ cmd: 'SUPER_CHAT_MESSAGE', data: { id: 100, uid: 1, price: 30, message: 'hi', time: 60, user_info: { uname: 'A' } } })
      ws.emit({ cmd: 'USER_TOAST_MSG_V2', data: { sender_uinfo: { uid: 1 }, pay_info: { price: 1000 } } })
      if (action === 'restart') manager.restart(456)
      if (action === 'account') manager.restartAll()
      if (action === 'leave') manager.leave(456)
      if (action === 'quit') manager.dispose()
      if (action === 'broadcast') { ws.emit({ cmd: 'PREPARING' }); ws.emit({ cmd: 'LIVE' }) }
      release([recentOf('aaaaaaaa01')]); await Bun.sleep(0); manager.flushPending()
      expect(batches.flatMap(b => b.events).filter(e => e.kind !== 'system').map(e => e.kind)).toEqual(['danmaku', 'gift', 'superchat', 'guard'])
      expect(automated).toEqual(action === 'broadcast' ? ['dm-bbbbbbbb07'] : [])
      if (action === 'broadcast') expect(totals).toEqual([32000, 0])
    } finally { manager.dispose() }
  }
})

test('a column reopened on a connection a reservation kept takes what it just read, not what the connection was opened with', async () => {
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 123 } as any, { get: () => '' } as any, () => {}, () => {})
  const sc = (id: string) => ({ kind: 'superchat', id, roomId: 4321 }) as any
  const at = pending.length
  try {
    // The reservation's own read of the room; then the first column, its close, and an open hours later.
    const reserved = { roomId: 4321, shortId: 0, anchorUid: 789, anchorName: '主播', title: '旧标题', liveStatus: 0 as const, areaId: 1 }
    const stop = manager.watch(reserved, () => {}, () => {})
    const first = { ...reserved, historyBefore: 1, superChats: [sc('sc-old')], superChatCapability: 'enabled' as const }
    manager.join(first)
    expect(first).toMatchObject({ historyBefore: 1, superChats: [sc('sc-old')], areaId: 1 })
    expect(manager.info(4321)).toBe(reserved)
    manager.leave(4321)
    const again = { roomId: 4321, shortId: 0, anchorUid: 789, anchorName: '主播', title: '新标题', liveStatus: 1 as const, historyBefore: 777, superChats: [sc('sc-new')] }
    manager.join(again)
    expect(again.historyBefore).toBe(777)
    expect(again.superChats).toEqual([sc('sc-new')])
    expect(again).toMatchObject({ title: '新标题', liveStatus: 1, connectionState: 'connecting' })
    // The connection's object is the one services read, and holds nothing of the older read either.
    const held = manager.info(4321)!
    expect(held).toBe(reserved)
    expect(held).toMatchObject({ historyBefore: 777, superChats: [sc('sc-new')], title: '新标题', liveStatus: 1 })
    expect('areaId' in held || 'superChatCapability' in held).toBe(false)
    // A fallback read (no name, no title): what the connection knows stays.
    manager.leave(4321)
    const fallback = { roomId: 4321, shortId: 0, anchorUid: 789, anchorName: '', title: '', titleUnavailable: true, liveStatus: 1 as const }
    manager.join(fallback)
    expect(fallback).toMatchObject({ anchorName: '主播', title: '新标题' })
    expect(fallback.titleUnavailable).toBeUndefined()
    expect(manager.info(4321)!.titleUnavailable).toBeUndefined()
    // 刷新 under risk control reads the fallback as well: the name and avatar the connection knows stay (index.ts roomRefresh).
    manager.patchInfo(4321, { anchorFace: 'https://example.invalid/a.png' })
    manager.patchInfo(4321, { roomId: 4321, shortId: 0, anchorUid: 789, anchorName: '', title: '新标题', liveStatus: 0 })
    expect(manager.info(4321)).toMatchObject({ anchorName: '主播', anchorFace: 'https://example.invalid/a.png', liveStatus: 0 })
    manager.patchInfo(4321, { anchorName: '改名' })
    expect(manager.info(4321)!.anchorName).toBe('改名')
    await Bun.sleep(0)
    expect(pending.length).toBe(at + 1)
    stop()
  } finally { manager.dispose() }
})

test('a refusal says once when the room tries again; a network failure is said in words', async () => {
  const { BiliApiError, BiliNetworkError } = await import('../src/main/bili/http')
  const statuses: RoomStatus[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => '' } as any, () => {}, status => statuses.push(status))
  jest.useFakeTimers()
  const at = pending.length
  try {
    manager.join({ ...roomInfo, roomId: 4322 })
    await Promise.resolve(); await Promise.resolve()
    pending[at].reject(new BiliApiError(-352, '触发风控 [-352]，请稍后重试或先登录', { brief: '触发风控 [-352]' }))
    await Promise.resolve(); await Promise.resolve()
    const refused = statuses.at(-1)!.message!
    expect(refused).toMatch(/^触发风控 \[-352\]，\d+ 分钟后重试$/)
    expect(refused.split('重试')).toHaveLength(2)
    jest.advanceTimersByTime(200_000)
    await Promise.resolve(); await Promise.resolve()
    pending[at + 1].reject(new BiliNetworkError('offline', new TypeError('fetch failed')))
    await Promise.resolve(); await Promise.resolve()
    expect(statuses.at(-1)!.message).toMatch(/^网络连接失败，\d+ 秒后重试$/)
  } finally { manager.dispose(); jest.useRealTimers() }
})
test('a repeated LIVE or PREPARING push shows its line once; a start or end not yet announced is still shown', async () => {
  const batches: RoomEventBatch[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => 'buvid' } as any, value => batches.push(...value), () => {})
  const lines = () => { manager.flushPending(); return batches.flatMap(batch => batch.events).filter(event => event.kind === 'system').map(event => 'text' in event ? event.text : '') }
  const at = pending.length
  try {
    manager.join({ ...roomInfo, roomId: 4401, liveStatus: 0 })
    manager.join({ ...roomInfo, roomId: 4402, liveStatus: 1 })
    await Promise.resolve(); await Promise.resolve()
    pending[at].resolve({ address: 'wss://example.invalid', key: 'offline' })
    pending[at + 1].resolve({ address: 'wss://example.invalid', key: 'live' })
    await Promise.resolve(); await Promise.resolve()
    const [offline, live] = sockets.slice(-2)
    // The server's usual pair at a start, then the end said twice.
    offline.emit({ cmd: 'LIVE' }); offline.emit({ cmd: 'LIVE', live_time: 1 })
    offline.emit({ cmd: 'PREPARING' }); offline.emit({ cmd: 'PREPARING' })
    expect(lines()).toEqual(['直播开始了', '直播结束了'])
    expect(manager.info(4401)!.liveStatus).toBe(0)
    // Opened while live: the streamer's upload reconnecting sends LIVE again.
    live.emit({ cmd: 'LIVE' })
    expect(lines()).toEqual(['直播开始了', '直播结束了'])
    // The live check over HTTP saw the next start before the push did: the push still says it.
    manager.patchInfo(4401, { liveStatus: 1 })
    offline.emit({ cmd: 'LIVE' })
    expect(lines()).toEqual(['直播开始了', '直播结束了', '直播开始了'])
    // An end the push never said (read over HTTP): the next start is shown.
    manager.patchInfo(4402, { liveStatus: 0 })
    live.emit({ cmd: 'LIVE' })
    expect(lines()).toEqual(['直播开始了', '直播结束了', '直播开始了', '直播开始了'])
  } finally { manager.dispose() }
})

test('a connection closed right after its welcome keeps lengthening the wait; one that stayed up starts it over', async () => {
  jest.useFakeTimers()
  const random = spyOn(Math, 'random').mockReturnValue(0.5)
  const statuses: RoomStatus[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => 'buvid' } as any, () => {}, status => statuses.push(status))
  const waits: string[] = []
  const round = async (stayMs: number) => {
    await Promise.resolve(); await Promise.resolve()
    pending.at(-1)!.resolve({ address: 'wss://example.invalid', key: 'welcome' })
    await Promise.resolve(); await Promise.resolve()
    const ws = sockets.at(-1)!
    ws.signal('live')
    jest.advanceTimersByTime(stayMs)
    if (stayMs) ws.signal('heartbeat')
    ws.signal('close')
    waits.push(statuses.at(-1)!.message!)
    jest.advanceTimersByTime(60_000)
  }
  try {
    manager.join({ ...roomInfo, roomId: 4403 })
    await round(0); await round(0); await round(0)
    expect(waits).toEqual(['连接已断开，1 秒后重试', '连接已断开，2 秒后重试', '连接已断开，4 秒后重试'])
    await round(10_000)
    expect(waits.at(-1)).toBe('连接已断开，1 秒后重试')
  } finally { manager.dispose(); random.mockRestore(); jest.useRealTimers() }
})

test('a wait after a refusal counts down in minutes, a manual refresh during it does not ask again, a login change does', async () => {
  const { BiliApiError } = await import('../src/main/bili/http')
  jest.useFakeTimers()
  const random = spyOn(Math, 'random').mockReturnValue(0.5)
  const statuses: RoomStatus[] = [], batches: RoomEventBatch[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => 'buvid' } as any, value => batches.push(...value), status => statuses.push(status))
  const messages = () => statuses.flatMap(status => status.message ? [status.message] : [])
  const refuse = async () => {
    await Promise.resolve(); await Promise.resolve()
    pending.at(-1)!.reject(new BiliApiError(-352, '触发风控 [-352]，请稍后重试或先登录', { brief: '触发风控 [-352]' }))
    await Promise.resolve(); await Promise.resolve()
  }
  const at = pending.length
  try {
    manager.join({ ...roomInfo, roomId: 4404 })
    await refuse()
    expect(messages()).toEqual(['触发风控 [-352]，2 分钟后重试'])
    jest.advanceTimersByTime(60_100)
    expect(messages().at(-1)).toBe('触发风控 [-352]，1 分钟后重试')
    // 刷新 during the wait: the wait is said again, nothing is asked and no note goes into the chat.
    expect(manager.restart(4404)).toBe(false)
    await Promise.resolve()
    expect(pending.length).toBe(at + 1)
    expect(messages().at(-1)).toBe('触发风控 [-352]，1 分钟后重试')
    manager.flushPending()
    expect(batches.flatMap(batch => batch.events)).toEqual([])
    // The wait ends and the room asks again; refused again, the wait doubles.
    jest.advanceTimersByTime(60_000)
    await Promise.resolve(); await Promise.resolve()
    expect(pending.length).toBe(at + 2)
    await refuse()
    expect(messages().at(-1)).toBe('触发风控 [-352]，4 分钟后重试')
    // A login or logout reconnects every room at once, wait or not.
    manager.restartAll()
    await Promise.resolve(); await Promise.resolve()
    expect(pending.length).toBe(at + 3)
    // A short wait (the network) is said once, in seconds, and 刷新 reconnects at once.
    pending.at(-1)!.reject(new Error('网络连接失败'))
    await Promise.resolve(); await Promise.resolve()
    expect(messages().at(-1)).toBe('网络连接失败，1 秒后重试')
    expect(manager.restart(4404)).toBe(true)
    await Promise.resolve(); await Promise.resolve()
    expect(pending.length).toBe(at + 4)
    // Left during a wait: no countdown or retry runs on.
    await refuse()
    const said = statuses.length
    manager.leave(4404)
    jest.advanceTimersByTime(600_000)
    expect(pending.length).toBe(at + 4)
    expect(statuses.length).toBe(said)
  } finally { manager.dispose(); random.mockRestore(); jest.useRealTimers() }
})

test('a manual refresh outside the refusal wait keeps the count of refusals', async () => {
  const { BiliApiError } = await import('../src/main/bili/http')
  jest.useFakeTimers()
  const random = spyOn(Math, 'random').mockReturnValue(0.5)
  const statuses: RoomStatus[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => 'buvid' } as any, () => {}, status => statuses.push(status))
  const messages = () => statuses.flatMap(status => status.message ? [status.message] : [])
  const settle = async () => { await Promise.resolve(); await Promise.resolve() }
  const refuse = async () => {
    await settle()
    pending.at(-1)!.reject(new BiliApiError(-352, '触发风控 [-352]，请稍后重试或先登录', { brief: '触发风控 [-352]' }))
    await settle()
  }
  const at = pending.length
  try {
    manager.join({ ...roomInfo, roomId: 4406 })
    await refuse()
    expect(messages().at(-1)).toBe('触发风控 [-352]，2 分钟后重试')
    // The wait ends; the next try fails on the network, and 刷新 during that short wait reconnects at once.
    jest.advanceTimersByTime(120_000)
    await settle()
    expect(pending.length).toBe(at + 2)
    pending.at(-1)!.reject(new Error('网络连接失败'))
    await settle()
    expect(manager.restart(4406)).toBe(true)
    await settle()
    expect(pending.length).toBe(at + 3)
    // Refused again: the wait still doubles instead of starting over at 2 minutes.
    await refuse()
    expect(messages().at(-1)).toBe('触发风控 [-352]，4 分钟后重试')
  } finally { manager.dispose(); random.mockRestore(); jest.useRealTimers() }
})

test('a manual refresh of a connection that stayed up starts the refusal waits over; one just made keeps them', async () => {
  const { BiliApiError } = await import('../src/main/bili/http')
  jest.useFakeTimers()
  const random = spyOn(Math, 'random').mockReturnValue(0.5)
  const statuses: RoomStatus[] = []
  const manager = new RoomManager({ ensureChecked: async () => {}, uid: 0 } as any, { get: () => 'buvid' } as any, () => {}, status => statuses.push(status))
  const messages = () => statuses.flatMap(status => status.message ? [status.message] : [])
  const settle = async () => { await Promise.resolve(); await Promise.resolve() }
  const refuse = async () => {
    await settle()
    pending.at(-1)!.reject(new BiliApiError(-352, '触发风控 [-352]，请稍后重试或先登录', { brief: '触发风控 [-352]' }))
    await settle()
  }
  /** The wait runs out, the token comes, the socket is welcomed and stays up this long. */
  const connect = async (waitMs: number, stayMs: number) => {
    jest.advanceTimersByTime(waitMs)
    await settle()
    pending.at(-1)!.resolve({ address: 'wss://example.invalid', key: 'stays' })
    await settle()
    const ws = sockets.at(-1)!
    ws.signal('live')
    jest.advanceTimersByTime(stayMs)
    ws.signal('heartbeat')
  }
  try {
    manager.join({ ...roomInfo, roomId: 4407 })
    await refuse()
    jest.advanceTimersByTime(120_000)
    await refuse()
    expect(messages().at(-1)).toBe('触发风控 [-352]，4 分钟后重试')
    // Connected, and refreshed before it settled: the two refusals still count.
    await connect(240_000, 5_000)
    expect(manager.restart(4407)).toBe(true)
    await refuse()
    expect(messages().at(-1)).toBe('触发风控 [-352]，8 分钟后重试')
    // Connected and up for a while (the picture got stuck an hour in): 刷新 starts the waits over, as a drop would.
    await connect(480_000, 60_000)
    expect(manager.restart(4407)).toBe(true)
    await refuse()
    expect(messages().at(-1)).toBe('触发风控 [-352]，2 分钟后重试')
  } finally { manager.dispose(); random.mockRestore(); jest.useRealTimers() }
})

test('a missing device id is asked for alongside the token and its failure does not hold the connection', async () => {
  let asked = 0, buvid = ''
  const auth = { ensureChecked: async () => {}, uid: 0, ensureBuvid: () => { asked++; return Promise.reject(new Error('fetch failed')) } }
  const manager = new RoomManager(auth as any, { get: (name: string) => name === 'buvid3' ? buvid : '' } as any, () => {}, () => {})
  const at = pending.length
  try {
    manager.join({ ...roomInfo, roomId: 4405 })
    await Promise.resolve(); await Promise.resolve()
    expect(asked).toBe(1)
    expect(pending.length).toBe(at + 1)
    pending.at(-1)!.resolve({ address: 'wss://example.invalid', key: 'no-buvid' })
    await Promise.resolve(); await Promise.resolve()
    expect(keys.at(-1)).toBe('no-buvid')
    // Once there, it is not asked for again.
    buvid = 'fixture'
    manager.restart(4405)
    await Promise.resolve(); await Promise.resolve()
    expect(asked).toBe(1)
  } finally { manager.dispose() }
})
