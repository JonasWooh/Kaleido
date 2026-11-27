// Deterministic mixed room traffic, shared by stress.cjs and the video-in-DOM load experiment (E3): the same seed
// gives the same messages in the same order. Events are what RoomManager would hand to the page.
const PHRASES = ['草', '哈哈哈哈哈哈', '？？？', '好听', '来了来了', '晚上好', '主播今天状态真好', '这也太强了吧', '前方高能预警', 'awsl', 'hello from the other side',
  '这是一条比较长的弹幕，用来让消息换行，看看一栏里同时出现很多行高度不一样的内容时排版是否稳定', '8888888888', '高亮 这条带有高亮关键词', '屏蔽词 这条应当被过滤掉',
  '😀🎉🔥', '[笑]今天也要开心[笑]', '第一次来，关注了', '歌单求一份', '上舰了上舰了', 'www', '啊这', '666', '泪目', '我超，这也行']
const REPEATED = ['666', '哈哈哈哈哈哈', '草', '？？？']
const GIFTS = [['辣条', 'silver', 100], ['小花花', 'gold', 100], ['牛哇牛哇', 'gold', 100], ['干杯', 'gold', 6600], ['告白气球', 'gold', 2000]]
const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')

/** `room` is `{ id, seq, superChats }`; `nextEvent` advances `seq` and keeps `superChats` for later deletions. */
module.exports = initialSeed => {
  let seed = initialSeed >>> 0
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const pick = list => list[Math.floor(rand() * list.length)]
  const medal = () => ({ name: pick(['压测', '粉丝', '单推']), level: 1 + Math.floor(rand() * 40), lighted: rand() > 0.2, guardLevel: pick([0, 0, 0, 3, 2]),
    colors: { start: '#5c968e', end: '#5c968e', border: '#5c968e', level: '#5c968e', text: '#ffffff' } })
  function nextEvent(room, force) {
    const roomId = room.id, id = `s${roomId}-${++room.seq}`, ts = Date.now(), uid = 1000 + Math.floor(rand() * 3000), uname = `观众${uid}`
    const said = (text, extra) => ({ kind: 'danmaku', roomId, id, ts, uid, uname, text, guardLevel: 0, isAdmin: false, ...extra })
    if (force === 'superchat') { room.superChats.push(id); const seconds = pick([60, 120, 300]); return { kind: 'superchat', roomId, id, ts, uid, uname, text: pick(PHRASES), price: pick([30, 50, 100, 500, 1000]), seconds, endsAt: ts + seconds * 1000 } }
    if (force) return said(force)
    const r = rand()
    if (r < 0.0005 && room.superChats.length) return { kind: 'superchat-delete', roomId, id, ts, ids: [room.superChats.splice(Math.floor(rand() * room.superChats.length), 1)[0]] }
    if (r < 0.006) return { kind: 'guard', roomId, id, ts, uid, uname, guardLevel: pick([3, 3, 3, 2, 1]), num: 1, unit: '月', price: 198000 }
    if (r < 0.008) return { kind: 'system', roomId, id, ts, text: '系统提示：直播间公告更新' }
    if (r < 0.08) {
      const [giftName, coinType, unit] = pick(GIFTS), num = pick([1, 1, 1, 5, 10, 99])
      return { kind: 'gift', roomId, id, ts, uid, uname, action: '投喂', giftName, giftId: unit, comboId: rand() < 0.6 ? `combo-${roomId}-${uid}-${giftName}` : undefined,
        num, coinType, totalCoin: unit * num, paidGold: coinType === 'gold' ? unit * num : 0, tid: id, medal: rand() < 0.3 ? medal() : undefined }
    }
    if (r < 0.11) return said('', { emoteUrl: image, emoteId: 'room-sticker' })
    if (r < 0.2) return said(pick(REPEATED))
    return said(pick(PHRASES), { medal: rand() < 0.35 ? medal() : undefined, guardLevel: rand() < 0.05 ? 3 : 0, isAdmin: rand() < 0.01, wealthLevel: rand() < 0.2 ? 1 + Math.floor(rand() * 30) : 0,
      emots: rand() < 0.05 ? { '[笑]': { url: image, width: 20, height: 20 } } : undefined })
  }
  return { rand, pick, nextEvent }
}
