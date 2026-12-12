// Read-only probe: what the live site's "recent danmaku" read returns for a room, with and without the stored login.
// Only GET requests are made, to the three read endpoints listed in READS below; nothing is ever sent or posted.
// Prints shapes, counts and ages; names and texts are not printed.
//   bun tests/research/recent-messages-probe.cjs [roomId ...]
const { spawnSync } = require('node:child_process')
if (!process.versions.electron) {
  const result = spawnSync(require('electron'), ['--mute-audio', __filename, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
} else {
  const { app, safeStorage } = require('electron')
  const { join } = require('node:path')
  const { readFile } = require('node:fs/promises')
  const { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-recent-probe-')))
  const storedSession = join(app.getPath('appData'), 'Kaleido', 'session.bin')
  // The key that opens the stored login is kept (itself protected for this Windows user) in the app folder's Local
  // State; a copy of it in the throwaway profile lets this run read the login without writing to the real folder.
  const realState = join(app.getPath('appData'), 'Kaleido', 'Local State')
  if (existsSync(realState)) copyFileSync(realState, join(profile, 'Local State'))
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  const READS = {
    list: 'https://api.live.bilibili.com/room/v1/Area/getListByAreaID?areaId=0&sort=online&pageSize=12&page=1',
    history: roomId => `https://api.live.bilibili.com/xlive/web-room/v1/dM/gethistory?roomid=${roomId}&room_type=0`,
    info: roomId => `https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${roomId}`,
  }
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
  async function get(url, cookie) {
    if (!Object.values(READS).some(read => (typeof read === 'string' ? read : read(0)).split('?')[0] === url.split('?')[0])) throw Error('not a listed read')
    const started = performance.now()
    const response = await fetch(url, { method: 'GET', headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(15000) })
    const body = await response.json().catch(() => ({}))
    return { status: response.status, code: body.code, message: body.message ?? body.msg, data: body.data, ms: Math.round(performance.now() - started) }
  }
  async function storedCookie() {
    try {
      const raw = await readFile(storedSession)
      let text
      try { text = (await safeStorage.decryptStringAsync(raw)).result } catch { text = raw.toString('utf8') }
      return Object.entries(JSON.parse(text).cookies ?? {}).map(([name, value]) => `${name}=${value}`).join('; ')
    } catch { return '' }
  }
  const shape = value => Array.isArray(value) ? `array(${value.length})` : value === null ? 'null' : typeof value
  const describe = (items, now) => {
    if (!items.length) return { count: 0 }
    const times = items.map(item => Number(item.check_info?.ts) * 1000 || Date.parse(String(item.timeline).replace(' ', 'T') + '+08:00')).filter(Number.isFinite)
    const masked = items.filter(item => /\*{2,}/.test(String(item.nickname ?? ''))).length
    return { count: items.length, keys: Object.keys(items[0]).sort().join(','), oldestSecondsAgo: Math.round((now - Math.min(...times)) / 1000), newestSecondsAgo: Math.round((now - Math.max(...times)) / 1000),
      withIdStr: items.filter(item => typeof item.id_str === 'string' && item.id_str).length, withUid: items.filter(item => Number(item.uid) > 0).length, maskedNames: masked,
      withEmoticon: items.filter(item => item.emoticon?.url || item.dm_type === 1).length, withInlineEmots: items.filter(item => item.emots && Object.keys(item.emots).length).length,
      withMedal: items.filter(item => Array.isArray(item.medal) && item.medal.length).length, withUserObject: items.filter(item => item.user?.base).length,
      fieldShapes: Object.fromEntries(Object.entries(items[0]).map(([key, value]) => [key, shape(value)])) }
  }
  app.whenReady().then(async () => {
    const cookie = await storedCookie()
    const report = { at: new Date().toISOString(), loggedIn: /SESSDATA=/.test(cookie), rooms: [] }
    let rooms = process.argv.slice(2).map(Number).filter(n => Number.isSafeInteger(n) && n > 0)
    if (!rooms.length) {
      const list = await get(READS.list)
      report.list = { status: list.status, code: list.code, ms: list.ms, count: Array.isArray(list.data) ? list.data.length : 0 }
      const live = Array.isArray(list.data) ? list.data : []
      // One busy room, one in the middle and one quiet one of those that are live now.
      rooms = [live[0], live[Math.floor(live.length / 2)], live.at(-1)].filter(Boolean).map(room => Number(room.roomid))
    }
    for (const roomId of [...new Set(rooms)]) {
      const entry = { live: undefined, anonymous: undefined, loggedIn: undefined, again: undefined }
      const info = await get(READS.info(roomId))
      entry.live = info.data?.live_status
      // The answer is cached by the server for a few seconds whoever asks, so the reads are kept apart: asked right
      // after a read without a login, a read with one gets that read's empty list back.
      for (const [label, value] of [['loggedIn', cookie], ['anonymous', '']]) {
        if (label === 'loggedIn' && !cookie) continue
        if (label === 'anonymous') await new Promise(resolve => setTimeout(resolve, 20000))
        const read = await get(READS.history(roomId), value), now = Date.now()
        entry[label] = { status: read.status, code: read.code, message: read.code ? read.message : undefined, ms: read.ms, dataKeys: read.data ? Object.keys(read.data).join(',') : '',
          room: describe(Array.isArray(read.data?.room) ? read.data.room : [], now), admin: (Array.isArray(read.data?.admin) ? read.data.admin : []).length }
        entry[label + 'Ids'] = (Array.isArray(read.data?.room) ? read.data.room : []).map(item => item.id_str)
      }
      // Asked again later: how much of the list has been replaced tells how far back one read reaches.
      await new Promise(resolve => setTimeout(resolve, 20000))
      const later = await get(READS.history(roomId), cookie)
      const ids = (Array.isArray(later.data?.room) ? later.data.room : []).map(item => item.id_str), first = entry.loggedInIds ?? entry.anonymousIds
      entry.again = { afterSeconds: 40, count: ids.length, stillThere: ids.filter(id => first.includes(id)).length }
      entry.sameIdsWithAndWithoutLogin = entry.loggedInIds ? entry.anonymousIds.filter(id => entry.loggedInIds.includes(id)).length : undefined
      delete entry.anonymousIds; delete entry.loggedInIds
      report.rooms.push(entry)
    }
    const folder = join(__dirname, '../../test-results/recent-messages')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
