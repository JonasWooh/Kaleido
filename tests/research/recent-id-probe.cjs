// Read-only: does a danmaku pushed over a room's connection carry the same id as the same danmaku in the "recent
// danmaku" read? Joins one busy room the way the app does (a viewer's connection, nothing is sent to the chat),
// listens for a while, then reads the recent list and compares. Prints counts only, no names or texts.
//   bun tests/research/recent-id-probe.cjs [roomId] [--seconds=15]
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '../..')
if (!process.versions.electron) {
  const build = spawnSync('bun', ['build', 'tests/research/recent-id-entry.ts', '--target=node', '--format=cjs', '--external=electron', '--outfile=test-results/recent-messages/entry.cjs'], { cwd: root, stdio: 'inherit', windowsHide: true })
  if (build.status !== 0) process.exit(build.status ?? 1)
  const result = spawnSync(require('electron'), ['--mute-audio', __filename, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
} else {
  const { app } = require('electron')
  const { mkdtempSync, copyFileSync, existsSync, mkdirSync, writeFileSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-recent-id-')))
  // Copies of the stored login and of the key that opens it: the real folder is only read.
  for (const name of ['Local State', 'session.bin']) { const from = join(app.getPath('appData'), 'Kaleido', name); if (existsSync(from)) copyFileSync(from, join(profile, name)) }
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  const SECONDS = Number(process.argv.find(arg => arg.startsWith('--seconds='))?.slice(10) ?? 15)
  const asked = Number(process.argv.slice(2).find(arg => /^\d+$/.test(arg)))
  app.whenReady().then(async () => {
    const { LiveWS, CookieJar, initHttp, biliData, getDanmuConf, parseCommand } = require(join(root, 'test-results/recent-messages/entry.cjs'))
    const jar = new CookieJar(join(profile, 'session.bin'))
    await jar.load()
    initHttp(jar)
    const uid = Number(jar.get('DedeUserID')) || 0
    if (!uid) throw Error('no stored login: the recent list is empty without one')
    const roomId = asked || Number((await biliData('https://api.live.bilibili.com/room/v1/Area/getListByAreaID?areaId=0&sort=online&pageSize=3&page=1'))[0].roomid)
    const conf = await getDanmuConf(roomId)
    const live = new LiveWS(roomId, { address: conf.address, key: conf.key, uid, buvid: jar.get('buvid3') })
    const pushed = new Map(), shapes = { withExtra: 0, withIdStr: 0, total: 0 }, parsed = new Map()
    live.addEventListener('msg', ({ data }) => {
      if (!String(data?.cmd).startsWith('DANMU_MSG')) return
      shapes.total++
      const extra = data.info?.[0]?.[15]?.extra
      if (typeof extra !== 'string') return
      shapes.withExtra++
      let id
      try { id = JSON.parse(extra).id_str } catch { return }
      if (typeof id !== 'string' || !id) return
      shapes.withIdStr++
      pushed.set(id, { text: String(data.info[1]), uid: Number(data.info[2]?.[0]) || 0, ts: data.info[0][4], idShape: /^[0-9a-f]+$/i.test(id) ? `hex(${id.length})` : `other(${id.length})` })
      const event = parseCommand(roomId, data, false).event
      if (event) parsed.set(id, event.id)
    })
    await new Promise(done => setTimeout(done, SECONDS * 1000))
    const recent = (await biliData(`https://api.live.bilibili.com/xlive/web-room/v1/dM/gethistory?roomid=${roomId}&room_type=0`)).room ?? []
    live.close()
    const both = recent.filter(item => pushed.has(item.id_str))
    const report = { at: new Date().toISOString(), seconds: SECONDS, pushed: shapes, idShapes: [...new Set([...pushed.values()].map(item => item.idShape))], recent: recent.length,
      recentAlsoPushed: both.length, sameText: both.filter(item => pushed.get(item.id_str).text === item.text).length, sameUid: both.filter(item => pushed.get(item.id_str).uid === Number(item.uid)).length,
      // The time the list gives against the time the push gave, for the ones seen both ways.
      timeDifferenceMs: both.map(item => Number(item.check_info?.ts) * 1000 - pushed.get(item.id_str).ts).slice(0, 10),
      recentOlderThanListening: recent.length - both.length, parsedIds: [...parsed.values()].slice(0, 2).map(id => id.replace(/[0-9a-f]{6,}/gi, '…')) }
    mkdirSync(join(root, 'test-results/recent-messages'), { recursive: true })
    writeFileSync(join(root, 'test-results/recent-messages/ids.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
