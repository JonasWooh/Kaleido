// What a room connection costs the main process per message: Brotli decompression (the connection library does it
// synchronously), JSON.parse of every command, and parseCommand. Synthetic packets in the shape of live ones (a danmaku
// with its user object and a `dm_v2` blob of random bytes, as on the wire), since no real room is needed for the sizes.
//
//   bun tests/research/room-decode-cost.ts
//
// Bun's zlib and JSON, not Electron's: the order of magnitude is what is asked for (docs/low-frames-2026-12-01.md).
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import { parseCommand } from '../../src/main/bili/parse'

function danmaku(seq: number): unknown {
  const meta: unknown[] = Array(18).fill(0)
  meta[4] = 1_792_000_000_000 + seq
  meta[11] = ''
  meta[13] = '{}'
  meta[15] = { extra: JSON.stringify({ send_from_me: false, mode: 0, color: 16777215, dm_type: 0, font_size: 25, player_mode: 1, show_player_type: 0, content: `弹幕内容 ${seq}`, user_hash: '1234567890', emoticon_unique: '', bulge_display: 0, recommend_score: 3, main_state_dm_color: '', objective_state_dm_color: '', direction: 0, pk_direction: 0, quartet_direction: 0, anniversary_crowd: 0, yeah_space_type: '', yeah_space_url: '', jump_to_url: '', space_type: '', space_url: '', animation: {}, emots: null, is_audited: false, id_str: `${seq}abcdef0123456789`, icon: null, show_reply: true, reply_mid: 0, reply_uname: '', reply_uname_color: '', reply_is_mystery: false, reply_type_enum: 0, hit_combo: 0, esports_jump_url: '' }),
    mode: 0, show_player_type: 0, user: { base: { face: 'https://i0.hdslb.com/bfs/face/0123456789abcdef0123456789abcdef01234567.jpg', is_mystery: false, name: `测试用户${seq % 500}`, name_color: 0, name_color_str: '', official_info: { desc: '', role: 0, title: '', type: -1 }, origin_info: { face: 'https://i0.hdslb.com/bfs/face/0123456789abcdef0123456789abcdef01234567.jpg', name: `测试用户${seq % 500}` }, risk_ctrl_info: null },
      guard: null, guard_leader: { is_guard_leader: false }, medal: { color: 13081892, color_border: 13081892, color_end: 13081892, color_start: 13081892, guard_icon: '', guard_level: 0, honor_icon: '', id: 0, is_light: 1, level: 12, name: '粉丝牌', ruid: 123456, score: 50001234, typ: 0, user_receive_count: 0, v2_medal_color_border: '#D47AFFFF', v2_medal_color_end: '#9660E5CC', v2_medal_color_level: '#6C0DE980', v2_medal_color_start: '#9660E5CC', v2_medal_color_text: '#FFFFFFFF' },
      title: { old_title_css_id: '', title_css_id: '' }, uhead_frame: null, uid: 100000 + seq % 500, wealth: null } }
  return { cmd: 'DANMU_MSG', dm_v2: randomBytes(600).toString('base64'), info: [meta, `弹幕内容 ${seq}`, [100000 + seq % 500, `测试用户${seq % 500}`, 0, 0, 0, 10000, 1, ''], [12, '粉丝牌', '主播', 123456, 13081892, '', 0, 13081892, 13081892, 13081892, 0, 1, 123456], [10, 0, 5805790, '>50000', 0], ['', ''],
    0, 0, null, { ts: 1_792_000_000 + seq, ct: 'ABCDEF01' }, 0, 0, null, null, 0, 70, [12], null] }
}

/** One operation-5 packet body as the server builds it: each command with its own 16-byte header, compressed together. */
function frame(count: number, from: number): { packed: Buffer; raw: number } {
  const parts: Buffer[] = []
  for (let index = 0; index < count; index++) {
    const body = Buffer.from(JSON.stringify(danmaku(from + index))), header = Buffer.alloc(16)
    header.writeInt32BE(16 + body.length, 0); header.writeInt16BE(16, 4); header.writeInt16BE(0, 6); header.writeInt32BE(5, 8); header.writeInt32BE(0, 12)
    parts.push(header, body)
  }
  const plain = Buffer.concat(parts)
  return { packed: brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }), raw: plain.length }
}

function measure(perFrame: number): Record<string, number> {
  const frames = Array.from({ length: Math.ceil(4000 / perFrame) }, (_, index) => frame(perFrame, index * perFrame)), messages = frames.length * perFrame
  let inflate = 0, json = 0, parse = 0, events = 0
  for (let round = 0; round < 6; round++) {
    // The first round warms up and is not counted.
    if (round === 1) inflate = json = parse = events = 0
    for (const { packed } of frames) {
      let at = performance.now()
      const plain = brotliDecompressSync(packed)
      inflate += performance.now() - at
      for (let offset = 0; offset < plain.length;) {
        const size = plain.readInt32BE(offset)
        at = performance.now()
        const command = JSON.parse(plain.toString('utf8', offset + 16, offset + size))
        json += performance.now() - at
        at = performance.now()
        if (parseCommand(1, command, true).event) events++
        parse += performance.now() - at
        offset += size
      }
    }
  }
  const counted = messages * 5, micro = (ms: number): number => +(ms * 1000 / counted).toFixed(1)
  return { perFrame, bytesPerMessage: Math.round(frames[0].raw / perFrame), compressedPerMessage: Math.round(frames[0].packed.length / perFrame),
    inflateUs: micro(inflate), jsonUs: micro(json), parseCommandUs: micro(parse), totalUs: micro(inflate + json + parse), events: events / 5 }
}

const results = [1, 4, 16].map(measure)
console.table(results)
for (const rate of [100, 500, 3000]) {
  const worst = Math.max(...results.map(result => result.totalUs))
  console.log(`${rate} messages/s in all rooms together: about ${(rate * worst / 10000).toFixed(2)} % of one core (at ${worst} µs per message)`)
}
