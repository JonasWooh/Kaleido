// Read-only: joins one busy room through the app's own room manager (a viewer's connection, nothing is sent to the
// chat) and checks what a column would be given: the recent danmaku first, nothing twice, and what a reconnect adds.
// Prints counts only, no names or texts.
//   bun tests/research/recent-join-probe.cjs [roomId] [--seconds=8]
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
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-recent-join-')))
  // Copies of the stored login and of the key that opens it: the real folder is only read.
  for (const name of ['Local State', 'session.bin']) { const from = join(app.getPath('appData'), 'Kaleido', name); if (existsSync(from)) copyFileSync(from, join(profile, name)) }
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  const SECONDS = Number(process.argv.find(arg => arg.startsWith('--seconds='))?.slice(10) ?? 8)
  const asked = Number(process.argv.slice(2).find(arg => /^\d+$/.test(arg)))
  const wait = ms => new Promise(done => setTimeout(done, ms))
  app.whenReady().then(async () => {
    const { CookieJar, initHttp, biliData, getRecentDanmaku, RoomManager } = require(join(root, 'test-results/recent-messages/entry.cjs'))
    const jar = new CookieJar(join(profile, 'session.bin'))
    await jar.load()
    initHttp(jar)
    const uid = Number(jar.get('DedeUserID')) || 0
    if (!uid) throw Error('no stored login: the recent list is empty without one')
    const roomId = asked || Number((await biliData('https://api.live.bilibili.com/room/v1/Area/getListByAreaID?areaId=0&sort=online&pageSize=3&page=1'))[0].roomid)
    const seen = [], live = [], states = []
    let reads = 0
    const manager = new RoomManager({ ensureChecked: async () => {}, uid }, jar, batches => { for (const batch of batches) for (const event of batch.events) if (event.kind === 'danmaku') seen.push({ id: event.id, ts: event.ts, recent: !!event.recent, at: Date.now() }) },
      status => states.push(status.state), event => { if (event.kind === 'danmaku') live.push(event.id) }, undefined, undefined, id => { reads++; return getRecentDanmaku(id) })
    const started = Date.now()
    manager.join({ roomId, shortId: 0, anchorUid: 0, anchorName: '', title: '', liveStatus: 1 })
    await wait(SECONDS * 1000)
    const beforeRestart = seen.length
    // A reconnect, as after a dropped connection: the list is read again and only what was missed is added.
    manager.restart(roomId)
    await wait(SECONDS * 1000)
    manager.dispose()
    const first = seen.slice(0, beforeRestart), second = seen.slice(beforeRestart)
    const leading = list => { let count = 0; while (count < list.length && list[count].recent) count++; return count }
    const ordered = list => list.every((item, index) => index === 0 || list[index - 1].ts <= item.ts)
    const report = { at: new Date().toISOString(), seconds: SECONDS, listReads: reads, states: [...new Set(states)],
      join: { shown: first.length, recent: first.filter(item => item.recent).length, recentAllFirst: leading(first) === first.filter(item => item.recent).length, recentInTimeOrder: ordered(first.filter(item => item.recent)),
        msUntilFirstShown: first.length ? first[0].at - started : null, oldestRecentAgeSeconds: first.some(item => item.recent) ? Math.round((started - Math.min(...first.filter(item => item.recent).map(item => item.ts))) / 1000) : null,
        // A push older than the newest recent one would mean the list jumped ahead of a push that was still on its way.
        pushesOlderThanNewestRecent: (() => { const newest = Math.max(0, ...first.filter(item => item.recent).map(item => item.ts)); return first.filter(item => !item.recent && item.ts < newest - 1000).length })() },
      reconnect: { shown: second.length, addedFromList: second.filter(item => item.recent).length, addedAllFirst: leading(second) === second.filter(item => item.recent).length },
      total: seen.length, distinctIds: new Set(seen.map(item => item.id)).size, withServerId: seen.filter(item => item.id.startsWith('dm-')).length,
      recentGivenToLiveListeners: seen.filter(item => item.recent && live.includes(item.id)).length, pushesGivenToLiveListeners: live.length }
    mkdirSync(join(root, 'test-results/recent-messages'), { recursive: true })
    writeFileSync(join(root, 'test-results/recent-messages/join.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
