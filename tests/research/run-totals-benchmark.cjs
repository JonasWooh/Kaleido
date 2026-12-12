// The list of saved rooms on a large database from before the per-room totals: how long it takes before, while and
// after the older records are counted, what paging and saving wait meanwhile, and how long taking in an offline
// database takes. Synthetic records in a throwaway folder.  bun tests/research/run-totals-benchmark.cjs [rows]
const { spawnSync } = require('node:child_process')
if (!process.versions.electron) {
  const path = require('node:path')
  const cwd = path.resolve(__dirname, '../..')
  const steps = [
    ['bun', ['tests/build-integration.ts', ...['archive', 'archive-client', 'archive-worker', 'buffered-archive'].map(name => 'src/main/' + name + '.ts')]],
    [require('electron'), ['--mute-audio', __filename, ...process.argv.slice(2)]],
  ]
  for (const [command, args] of steps) {
    const result = spawnSync(command, args, { cwd, stdio: 'inherit', windowsHide: true })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
} else {
  const { app } = require('electron')
  const { join } = require('node:path')
  const { mkdirSync, mkdtempSync, writeFileSync, existsSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { DatabaseSync } = require('node:sqlite')
  const root = join(__dirname, '../..')
  const dir = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-totals-bench-')))
  const built = join(root, 'test-results/integration/main')
  const { ArchiveStore } = require(join(built, 'archive.js'))
  const { ArchiveClient } = require(join(built, 'archive-client.js'))
  app.setPath('userData', dir)
  const ROWS = Number(process.argv.find(arg => /^\d+$/.test(arg)) ?? 1_000_000), ROOMS = 40, OFFLINE_ROWS = 200_000
  const summary = values => { const sorted = [...values].sort((a, b) => a - b); const at = share => +sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)].toFixed(2); return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) } }
  const event = (id, roomId) => ({ kind: 'danmaku', roomId, id: String(id), ts: 1_700_000_000_000 + id * 37, uid: 10_000 + id % 5000, uname: `模拟观众${id % 5000}`, text: '本地历史消息，用于统计基准；每个房间按接收序号排序。', guardLevel: 0, isAdmin: false, medal: { name: '粉丝牌', level: 12 + id % 9 } })
  const elapsed = async action => { const started = performance.now(); await action(); return performance.now() - started }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  /** A database as an earlier version left it: the records and their search index, no totals. */
  const fill = (file, rows, firstId = 0) => {
    const store = new ArchiveStore(file)
    store.boundary(1); store.close()
    const db = new DatabaseSync(file)
    db.exec('DROP TRIGGER events_totals; DROP TABLE room_totals; DROP TABLE totals_backfill; BEGIN')
    const insert = db.prepare('INSERT INTO events(room, id, payload) VALUES (?, ?, ?)')
    for (let i = 0; i < rows; i++) { const roomId = 1 + (i * 7) % ROOMS; insert.run(roomId, String(firstId + i), JSON.stringify(event(firstId + i, roomId))) }
    db.exec('COMMIT'); db.close()
  }
  const truth = file => {
    const db = new DatabaseSync(file, { readOnly: true })
    try { return db.prepare('SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes FROM events GROUP BY room ORDER BY room').all().map(row => [Number(row.room), Number(row.count), Number(row.bytes)]) } finally { db.close() }
  }
  const pending = file => {
    const db = new DatabaseSync(file, { readOnly: true })
    try { return Number(db.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor ?? 0) } finally { db.close() }
  }
  const same = (list, expected) => JSON.stringify(list.map(room => [room.roomId, room.count, room.contentBytes]).sort((a, b) => a[0] - b[0])) === JSON.stringify(expected)
  app.whenReady().then(async () => {
    const file = join(dir, 'history.sqlite')
    const filled = await elapsed(async () => fill(file, ROWS))
    console.log(`filled ${ROWS} rows in ${(filled / 1000).toFixed(1)} s`)
    const client = new ArchiveClient(file, join(built, 'archive-worker.js'))
    const results = { rows: ROWS, rooms: ROOMS }
    let nextId = ROWS
    const batch = (count = 200) => [{ roomId: 3, events: Array.from({ length: count }, () => event(nextId++, 3)) }]
    try {
      const before = await client.boundary(1)
      // Before the older records are counted (the counting starts 5 s after the worker does): the list as it was.
      const list = elapsed(() => client.rooms()), page = elapsed(() => client.page(1, { before })), write = elapsed(() => client.append(batch()))
      results.uncounted = { listMs: +(await list).toFixed(1), pageBehindListMs: +(await page).toFixed(1), writeBehindListMs: +(await write).toFixed(1) }
      // While they are counted: paging and saving keep going between the steps.
      const pages = [], writes = []
      const counting = performance.now()
      while (pending(file) > 0) {
        pages.push(await elapsed(() => client.page(1, { before })))
        writes.push(await elapsed(() => client.append(batch(50))))
        await wait(15)
        if (performance.now() - counting > 120_000) throw Error('counting the older records did not finish')
      }
      results.counting = { seconds: +((performance.now() - counting) / 1000).toFixed(1), pageMs: summary(pages), writeMs: summary(writes) }
      if (!same(await client.rooms(), truth(file))) throw Error('totals differ from the records after counting')
      // After: the list alone, then the list with a page and a write asked for at the same moment.
      const lists = []
      for (let i = 0; i < 200; i++) lists.push(await elapsed(() => client.rooms()))
      const together = { listMs: [], pageMs: [], writeMs: [] }
      for (let i = 0; i < 200; i++) {
        const a = elapsed(() => client.rooms()), b = elapsed(() => client.page(1, { before })), c = elapsed(() => client.append(batch()))
        together.listMs.push(await a); together.pageMs.push(await b); together.writeMs.push(await c)
      }
      results.counted = { listMs: summary(lists), together: Object.fromEntries(Object.entries(together).map(([key, values]) => [key, summary(values)])) }
      if (!same(await client.rooms(), truth(file))) throw Error('totals differ from the records after saving')
      const clearing = await elapsed(() => client.clear(5))
      if (!same(await client.rooms(), truth(file))) throw Error('totals differ from the records after clearing a room')
      results.clearRoomMs = +clearing.toFixed(1)
    } finally { await client.close() }
    // Taking in what a run without the records' folder saved, when the records are next opened.
    const offline = join(dir, 'history-offline.sqlite')
    fill(offline, OFFLINE_ROWS, 10_000_000)
    const merged = new ArchiveClient(file, join(built, 'archive-worker.js'), [offline])
    try {
      const firstCall = await elapsed(() => merged.boundary(1))
      if (existsSync(offline)) throw Error('the offline database was not taken in')
      if (!same(await merged.rooms(), truth(file))) throw Error('totals differ from the records after taking in the offline database')
      results.absorb = { rows: OFFLINE_ROWS, firstCallMs: +firstCall.toFixed(0) }
    } finally { await merged.close() }
    const folder = join(root, 'test-results/performance-totals')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `totals-benchmark-${ROWS}.json`), JSON.stringify(results, null, 2))
    console.log(JSON.stringify(results, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
