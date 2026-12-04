// Anonymous, read-only probe of how Bilibili states the time left of SCs already pinned when a room is opened. Every
// request is a GET without a login; nothing is posted. Prints numbers only (price, the SC's time fields, the server's
// clock), never names or text. Usage:
//   bun tests/research/sc-time-probe.ts [--skew <seconds>] [room id ...]
// Without room ids it looks for rooms with pinned SCs among the most watched live rooms of a few areas. `--skew` makes
// this process's Date.now run that many seconds ahead (negative: behind), as on a computer with a wrong clock, to
// check that the app's countdown still matches the seconds left Bilibili states (`time`).
import { biliRequest, initHttp } from '../../src/main/bili/http'
import { parseSuperChat } from '../../src/main/bili/parse'
import { clockSkew } from '../../src/main/bili/serverClock'
import { signWbi } from '../../src/main/bili/wbi'
import { superChatRemaining } from '../../src/renderer/src/superChats'

const args = process.argv.slice(2)
const skewAt = args.indexOf('--skew'), simulated = skewAt >= 0 ? Number(args[skewAt + 1]) * 1000 : 0
if (!Number.isFinite(simulated)) throw new Error('usage: [--skew <seconds>] [room id ...]')
if (simulated) { const real = Date.now.bind(Date); Date.now = () => real() + simulated }

const cookies = new Map<string, string>()
initHttp({
  loginRevision: 0,
  get: (name: string) => cookies.get(name),
  header: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
  applySetCookie: (lines: string[]) => {
    for (const line of lines) { const [pair] = line.split(';'); const at = pair.indexOf('='); if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim()) }
    return false
  },
  save: async () => {},
} as never)

const LIVE = 'https://api.live.bilibili.com'
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** The server's clock in ms, from the HTTP Date header (whole seconds), and the local clock at the reply. */
async function serverClock(): Promise<{ server: number; local: number }> {
  const res = await fetch(`${LIVE}/xlive/web-room/v1/index/getRoomBaseInfo?room_ids=1&req_biz=web_room_componet`)
  void res.body?.cancel().catch(() => {})
  return { server: Date.parse(res.headers.get('date') ?? ''), local: Date.now() }
}

async function candidateRooms(): Promise<number[]> {
  const rooms: number[] = []
  for (const area of [9, 1, 5, 10, 6, 2, 3, 11]) {
    const res = await biliRequest<{ list?: { roomid?: number }[] }>(
      `${LIVE}/room/v3/area/getRoomList?platform=web&parent_area_id=${area}&cate_id=0&area_id=0&sort_type=online&page=1&page_size=30`)
    for (const item of res.data?.list ?? []) if (Number(item.roomid) > 0) rooms.push(Number(item.roomid))
    await wait(400)
  }
  return rooms
}

const fields = (item: any) => ({ id: item?.id, price: item?.price, time: item?.time, start_time: item?.start_time,
  end_time: item?.end_time, ts: item?.ts, keys: Object.keys(item ?? {}).filter(k => /time|ts|dur|left|remain/i.test(k)) })

/** What the app draws for one item right after the reply, next to what the server's numbers give. */
function appView(roomId: number, item: any): string {
  const parsed = parseSuperChat(roomId, item), now = Date.now(), f = fields(item)
  return JSON.stringify({ seconds: parsed.seconds, appShare: +superChatRemaining(parsed, now).toFixed(3),
    serverShare: +(f.time / (f.end_time - f.start_time)).toFixed(3), appLeft: Math.round(((parsed.endsAt ?? 0) - now) / 1000), serverLeft: f.time })
}

const argRooms = args.filter((v, i) => /^\d+$/.test(v) && (skewAt < 0 || i !== skewAt + 1)).map(Number)
const rooms = argRooms.length ? argRooms : await candidateRooms()
console.log(`checking ${rooms.length} rooms${simulated ? `, this process's clock ${simulated / 1000} s off` : ''}`)
let found = 0
for (const roomId of rooms) {
  if (found >= 2) break
  const list = await biliRequest<{ list?: any[] }>(`${LIVE}/av/v1/SuperChat/getMessageList?room_id=${roomId}`)
  const clock = await serverClock()
  const items = list.data?.list ?? []
  if (!items.length) { await wait(300); continue }
  found++
  console.log(JSON.stringify({ roomId, localMinusServerMs: clock.local - clock.server, serverNow: Math.floor(clock.server / 1000), appSkewMs: clockSkew() }))
  for (const item of items) {
    const f = fields(item)
    console.log('  getMessageList', JSON.stringify({ ...f, endMinusStart: f.end_time - f.start_time, endMinusServerNow: f.end_time - Math.floor(clock.server / 1000) }))
    console.log('    app', appView(roomId, item))
  }
  const query = await signWbi({ room_id: roomId, web_location: '444.8' })
  const info = await biliRequest<any>(`${LIVE}/xlive/web-room/v1/index/getInfoByRoom?${query}`)
  const infoClock = await serverClock()
  console.log(`  getInfoByRoom code ${info.code}`)
  for (const item of info.data?.super_chat_info?.message_list ?? []) {
    const f = fields(item)
    console.log('  getInfoByRoom ', JSON.stringify({ ...f, endMinusStart: f.end_time - f.start_time, endMinusServerNow: f.end_time - Math.floor(infoClock.server / 1000) }))
    console.log('    app', appView(roomId, item))
  }
  await wait(600)
}
if (!found) console.log('no room with pinned SCs right now')
