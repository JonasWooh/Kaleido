// Anonymous, read-only probe of public Bilibili responses the dynamics features rely on. Every request is a GET with
// a fresh buvid cookie and no login; nothing is posted. Prints structure only (field names, shapes, counts, image
// hosts), never names or text. Usage:
//   bun tests/research/dynamics-anon-probe.ts <space uid> <dynamic id> [room id ...]
import { biliRequest, initHttp } from '../../src/main/bili/http'
import { signWbi } from '../../src/main/bili/wbi'

const cookies = new Map<string, string>()
const jar = {
  loginRevision: 0,
  get: (name: string) => cookies.get(name),
  header: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
  applySetCookie: (lines: string[]) => {
    for (const line of lines) { const [pair] = line.split(';'); const at = pair.indexOf('='); if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim()) }
    return false
  },
  save: async () => {},
}
initHttp(jar as never)

const [uid, dynamicId, ...rooms] = process.argv.slice(2)
if (!/^\d+$/.test(uid ?? '') || !/^\d+$/.test(dynamicId ?? '')) throw new Error('usage: <space uid> <dynamic id> [room id ...]')
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const shape = (v: unknown) => v === null || v === undefined ? 'null' : Array.isArray(v) ? `array(${v.length})` : typeof v
const fieldShapes = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : shape(v)
const host = (url: unknown) => { try { return new URL(String(url).replace(/^\/\//, 'https://')).hostname } catch { return 'invalid' } }

/** Rich-text node types in an item's text, and the first emoji node's field shapes (no text). */
function nodes(raw: any) {
  const dynamic = raw?.modules?.module_dynamic
  const list = [...(dynamic?.desc?.rich_text_nodes ?? []), ...(dynamic?.major?.opus?.summary?.rich_text_nodes ?? [])]
  const types: Record<string, number> = {}
  for (const node of list) types[node?.type] = (types[node?.type] ?? 0) + 1
  const emoji = list.find((node: any) => node?.type === 'RICH_TEXT_NODE_TYPE_EMOJI')
  return { types, ...(emoji ? { emojiNode: fieldShapes(emoji), emoji: fieldShapes(emoji.emoji), emojiIconHost: host(emoji.emoji?.icon_url ?? emoji.emoji?.gif_url), textIsCode: /^\[.+\]$/.test(emoji.text ?? ''), textEqualsEmojiText: emoji.text === emoji.emoji?.text, size: emoji.emoji?.size } : {}) }
}

function item(raw: any) {
  const dynamic = raw?.modules?.module_dynamic, major = dynamic?.major, opus = major?.opus, draw = major?.draw
  return {
    nodes: nodes(raw), ...(raw?.orig ? { origNodes: nodes(raw.orig) } : {}),
    type: raw?.type, majorType: major?.type ?? shape(major), desc: shape(dynamic?.desc), descTextLength: typeof dynamic?.desc?.text === 'string' ? dynamic.desc.text.length : undefined,
    ...(opus ? { opus: { title: shape(opus.title), summaryTextLength: opus.summary?.text?.length ?? null, pics: shape(opus.pics), picHosts: [...new Set((opus.pics ?? []).map((p: any) => host(p.url)))], picFields: fieldShapes(opus.pics?.[0]) } } : {}),
    ...(draw ? { draw: { items: shape(draw.items), hosts: [...new Set((draw.items ?? []).map((p: any) => host(p.src)))] } } : {}),
    basic: { comment_type: raw?.basic?.comment_type, comment_id_str: shape(raw?.basic?.comment_id_str), rid_str: shape(raw?.basic?.rid_str), sameAsId: raw?.basic?.comment_id_str === raw?.id_str },
    stat: Object.fromEntries(Object.entries(raw?.modules?.module_stat ?? {}).map(([k, v]: [string, any]) => [k, v && typeof v === 'object' ? { status: shape(v.status), count: shape(v.count), forbidden: v.forbidden } : shape(v)])),
  }
}

async function get(label: string, url: string, referer = 'https://www.bilibili.com/') {
  await wait(1500)
  try {
    const res: any = await biliRequest(url, { referer })
    console.log(`\n## ${label}\ncode=${res.code} message=${res.message ?? ''}`)
    return res
  } catch (error) { console.log(`\n## ${label}\nfailed: ${error instanceof Error ? error.message : error}`) }
}

const spi: any = await biliRequest('https://api.bilibili.com/x/frontend/finger/spi', { referer: 'https://www.bilibili.com/' })
if (spi?.data?.b_3) cookies.set('buvid3', spi.data.b_3)
if (spi?.data?.b_4) cookies.set('buvid4', spi.data.b_4)
console.log('buvid3', cookies.has('buvid3'), 'buvid4', cookies.has('buvid4'))

const API = 'https://api.bilibili.com/x/polymer/web-dynamic/v1'
for (const [label, params, signed] of [
  ['space feed, plain', { host_mid: uid }, false],
  ['space feed, itemOpusStyle', { host_mid: uid, features: 'itemOpusStyle' }, false],
  ['space feed, itemOpusStyle, WBI', { host_mid: uid, features: 'itemOpusStyle' }, true],
] as const) {
  const query = signed ? await signWbi(params) : new URLSearchParams(params).toString()
  const res = await get(label, `${API}/feed/space?${query}`, `https://space.bilibili.com/${uid}/dynamic`)
  const items = res?.data?.items ?? []
  console.log(`items=${items.length}`)
  for (const raw of items.slice(0, 12)) console.log(JSON.stringify(item(raw)))
  const target = items.find((raw: any) => raw?.id_str === dynamicId)
  console.log('target present:', !!target, target ? JSON.stringify(item(target)) : '')
}

const detail = await get('detail, itemOpusStyle', `${API}/detail?${new URLSearchParams({ id: dynamicId, features: 'itemOpusStyle' })}`, `https://t.bilibili.com/${dynamicId}`)
if (detail?.data?.item) console.log(JSON.stringify(item(detail.data.item)))
const target = detail?.data?.item
const oid = target?.basic?.comment_id_str, type = target?.basic?.comment_type

if (oid && type) {
  const replies = await get('replies (x/v2/reply, sort=1)', `https://api.bilibili.com/x/v2/reply?${new URLSearchParams({ type: String(type), oid, sort: '1', pn: '1', ps: '20' })}`, `https://t.bilibili.com/${dynamicId}`)
  const data = replies?.data
  if (data) {
    console.log('data fields', JSON.stringify(fieldShapes(data)))
    console.log('page', JSON.stringify(data.page))
    const first = data.replies?.[0]
    if (first) {
      console.log('reply fields', JSON.stringify(fieldShapes(first)))
      console.log('member fields', JSON.stringify(fieldShapes(first.member)))
      console.log('content fields', JSON.stringify(fieldShapes(first.content)))
      console.log('reply values', JSON.stringify({ action: first.action, like: shape(first.like), rcount: shape(first.rcount), ctime: shape(first.ctime), root: first.root, parent: first.parent, emote: shape(first.content?.emote), pictures: shape(first.content?.pictures), avatarHost: host(first.member?.avatar), replyPreview: shape(first.replies), reply_control: fieldShapes(first.reply_control) }))
      const withChildren = (data.replies as any[]).find(r => r.rcount > 0)
      if (withChildren) {
        const sub = await get('sub replies (x/v2/reply/reply)', `https://api.bilibili.com/x/v2/reply/reply?${new URLSearchParams({ type: String(type), oid, root: String(withChildren.rpid), pn: '1', ps: '10' })}`, `https://t.bilibili.com/${dynamicId}`)
        console.log('sub data fields', JSON.stringify(fieldShapes(sub?.data)), 'page', JSON.stringify(sub?.data?.page))
        const child = sub?.data?.replies?.[0]
        if (child) console.log('child values', JSON.stringify({ root: shape(child.root), parent: shape(child.parent), rootIsParentRpid: child.root === withChildren.rpid, dialog: shape(child.dialog), message: shape(child.content?.message), atName: /^回复 @/.test(child.content?.message ?? '') }))
      }
    }
  }
  for (const mode of [3, 2]) {
    const main = await get(`replies (x/v2/reply/wbi/main, mode=${mode})`, `https://api.bilibili.com/x/v2/reply/wbi/main?${await signWbi({ type: String(type), oid, mode, pagination_str: JSON.stringify({ offset: '' }), plat: 1, web_location: 1315875 })}`, `https://t.bilibili.com/${dynamicId}`)
    if (!main?.data) continue
    console.log('main data fields', JSON.stringify(fieldShapes(main.data)))
    console.log('cursor', JSON.stringify(fieldShapes(main.data.cursor)), 'pagination_reply', JSON.stringify(fieldShapes(main.data.cursor?.pagination_reply)), 'all_count', shape(main.data.cursor?.all_count), 'is_end', main.data.cursor?.is_end)
    console.log('upper', JSON.stringify(fieldShapes(main.data.upper)), 'top', JSON.stringify(fieldShapes(main.data.top)), 'control', JSON.stringify(fieldShapes(main.data.control)))
    const first = main.data.replies?.[0]
    if (first) console.log('main reply fields', JSON.stringify(fieldShapes(first)), 'preview', shape(first.replies), 'reply_control', JSON.stringify(fieldShapes(first.reply_control)))
  }
}

// Sub replies: the first reply with children among this space's most commented items.
const space: any = await get('space feed for sub replies', `${API}/feed/space?${await signWbi({ host_mid: uid, features: 'itemOpusStyle' })}`, `https://space.bilibili.com/${uid}/dynamic`)
const candidates = [...(space?.data?.items ?? [])].sort((a: any, b: any) => (b?.modules?.module_stat?.comment?.count ?? 0) - (a?.modules?.module_stat?.comment?.count ?? 0)).slice(0, 4)
probe: for (const candidate of candidates) {
  const oid = candidate?.basic?.comment_id_str, type = candidate?.basic?.comment_type
  if (!oid || !type) continue
  const list = await get('replies for sub-reply search', `https://api.bilibili.com/x/v2/reply/wbi/main?${await signWbi({ type: String(type), oid, mode: 3, pagination_str: JSON.stringify({ offset: '' }), plat: 1, web_location: 1315875 })}`, `https://t.bilibili.com/${candidate.id_str}`)
  for (const reply of list?.data?.replies ?? []) {
    if (!(reply.rcount > 0)) continue
    console.log('parent preview', shape(reply.replies), 'preview root matches', (reply.replies ?? []).every((child: any) => child.root === reply.rpid))
    const sub = await get('sub replies (x/v2/reply/reply)', `https://api.bilibili.com/x/v2/reply/reply?${new URLSearchParams({ type: String(type), oid, root: String(reply.rpid), pn: '1', ps: '10' })}`, `https://t.bilibili.com/${candidate.id_str}`)
    console.log('sub data fields', JSON.stringify(fieldShapes(sub?.data)), 'page', JSON.stringify(sub?.data?.page), 'root', JSON.stringify(fieldShapes(sub?.data?.root)))
    const child = sub?.data?.replies?.[0]
    if (child) console.log('child values', JSON.stringify({ root: shape(child.root), parent: shape(child.parent), rootIsParentRpid: child.root === reply.rpid, dialog: shape(child.dialog), message: shape(child.content?.message), replyPrefix: /^回复 @/.test(child.content?.message ?? ''), members: shape(child.content?.members) }))
    break probe
  }
}

if (rooms.length) {
  const query = rooms.map(room => `room_ids=${encodeURIComponent(room)}`).join('&')
  const base = await get('getRoomBaseInfo (batch)', `https://api.live.bilibili.com/xlive/web-room/v1/index/getRoomBaseInfo?${query}&req_biz=web_room_componet`, 'https://live.bilibili.com/')
  const map = base?.data?.by_room_ids
  if (map) {
    console.log('keys', Object.keys(map).length, 'of', rooms.length)
    const first: any = Object.values(map)[0]
    console.log('entry fields', JSON.stringify(fieldShapes(first)))
    console.log('room_id matches key', Object.entries(map).every(([key, v]: [string, any]) => String(v.room_id) === key), 'uid positive', Object.values(map).every((v: any) => Number(v.uid) > 0))
  } else console.log('data fields', JSON.stringify(fieldShapes(base?.data)))
}
