// The keep-for limit on a large database: how long removing the old half takes, what paging and saving wait
// meanwhile, and what 压缩记录文件 takes and gives back afterwards. Synthetic records in a throwaway folder.
//   bun tests/research/run-retention-benchmark.cjs [rows]
//   bun tests/research/run-retention-benchmark.cjs --file=<history.sqlite> [--keep=90]
//   bun tests/research/run-retention-benchmark.cjs --rooms     (synthetic: room 2 keeps everything, room 3 keeps 30 days, the rest --keep)
// With --file the records of a real database are used: it is copied into the throwaway folder first and the original is
// only ever read. Nothing of its contents is printed, only counts, sizes and times.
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
  const { mkdirSync, mkdtempSync, writeFileSync, statSync, copyFileSync, existsSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { DatabaseSync } = require('node:sqlite')
  const root = join(__dirname, '../..')
  const dir = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-retention-bench-')))
  const built = join(root, 'test-results/integration/main')
  const { ArchiveStore } = require(join(built, 'archive.js'))
  const { ArchiveClient } = require(join(built, 'archive-client.js'))
  app.setPath('userData', dir)
  const SOURCE = process.argv.find(arg => arg.startsWith('--file='))?.slice(7)
  const OWN = process.argv.includes('--rooms') && !SOURCE ? { 2: 0, 3: 30 } : undefined
  let ROWS = Number(process.argv.find(arg => /^\d+$/.test(arg)) ?? 1_000_000), ROOMS = 40
  const DAY = 86_400_000, SPAN_DAYS = 180, KEEP_DAYS = Number(process.argv.find(arg => arg.startsWith('--keep='))?.slice(7) ?? 90)
  const started = Date.now(), first = started - SPAN_DAYS * DAY
  const summary = values => { if (!values.length) return null; const sorted = [...values].sort((a, b) => a - b); const at = share => +sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)].toFixed(2); return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) } }
  // Spread evenly over the last 180 days, in the order they arrived: a 90-day limit removes the older half.
  const event = (id, roomId, ts = Math.round(first + id * (SPAN_DAYS * DAY / ROWS))) => ({ kind: 'danmaku', roomId, id: String(id), ts, uid: 10_000 + id % 5000, uname: `模拟观众${id % 5000}`,
    text: `本地历史消息 ${id % 977}，用于保留期限基准；每个房间按接收序号排序。`, guardLevel: 0, isAdmin: false, medal: { name: '粉丝牌', level: 12 + id % 9 } })
  const elapsed = async action => { const at = performance.now(); await action(); return performance.now() - at }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const read = (file, action) => { const db = new DatabaseSync(file, { readOnly: true }); try { return action(db) } finally { db.close() } }
  const truth = file => read(file, db => db.prepare('SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes FROM events GROUP BY room ORDER BY room').all().map(row => [Number(row.room), Number(row.count), Number(row.bytes)]))
  const oldest = file => read(file, db => Number(db.prepare("SELECT json_extract(payload, '$.ts') AS ts FROM events ORDER BY seq LIMIT 1").get()?.ts ?? Infinity))
  const rowsLeft = file => read(file, db => Number(db.prepare('SELECT COUNT(*) AS n FROM events').get().n))
  const onDisk = file => ['', '-wal'].reduce((sum, suffix) => { try { return sum + statSync(file + suffix).size } catch { return sum } }, 0)
  const same = (list, expected) => JSON.stringify(list.map(room => [room.roomId, room.count, room.contentBytes]).sort((a, b) => a[0] - b[0])) === JSON.stringify(expected)
  app.whenReady().then(async () => {
    const file = join(dir, 'history.sqlite')
    // Saved the way the app saves: records, search index and totals together.
    let pageRoom = 1
    const filled = await elapsed(async () => {
      if (SOURCE) {
        for (const part of ['', '-wal', '-shm']) if (existsSync(SOURCE + part)) copyFileSync(SOURCE + part, file + part)
        // Opened once the way the app opens it, so a file from an older version gets its tables; then what it holds.
        { const opened = new ArchiveStore(file); opened.rooms(); opened.close() }
        const shape = read(file, db => ({ ...db.prepare(`SELECT COUNT(*) AS rows, COUNT(DISTINCT room) AS rooms FROM events`).get(),
          top: db.prepare('SELECT room FROM events GROUP BY room ORDER BY COUNT(*) DESC LIMIT 1').get()?.room,
          older: Object.fromEntries([30, 90, 180, 365].map(days => [days, Number(db.prepare(`SELECT COUNT(*) AS n FROM events WHERE json_extract(payload, '$.ts') < ?`).get(started - days * DAY).n)])),
          days: Math.round((started - Number(db.prepare(`SELECT MIN(json_extract(payload, '$.ts')) AS ts FROM events`).get().ts)) / DAY) }))
        ROWS = Number(shape.rows); ROOMS = Number(shape.rooms); pageRoom = Number(shape.top)
        console.log('real records:', JSON.stringify({ rows: ROWS, rooms: ROOMS, oldestDaysAgo: shape.days, olderThanDays: shape.older }))
        return
      }
      const store = new ArchiveStore(file)
      for (let at = 0; at < ROWS; at += 5000) {
        const rooms = new Map()
        for (let i = at; i < Math.min(ROWS, at + 5000); i++) { const roomId = 1 + (i * 7) % ROOMS; (rooms.get(roomId) ?? rooms.set(roomId, []).get(roomId)).push(event(i, roomId)) }
        store.append([...rooms].map(([roomId, events]) => ({ roomId, events })))
      }
      store.close()
    })
    const results = { source: SOURCE ? 'real' : 'synthetic', rows: ROWS, rooms: ROOMS, ...(SOURCE ? {} : { spanDays: SPAN_DAYS }), keepDays: KEEP_DAYS, ...(OWN ? { ownLimits: OWN } : {}), fillSeconds: +(filled / 1000).toFixed(1), fileMB: +(onDisk(file) / 1048576).toFixed(1) }
    console.log(`filled ${ROWS} rows in ${results.fillSeconds} s, ${results.fileMB} MB`)
    const client = new ArchiveClient(file, join(built, 'archive-worker.js'))
    let nextId = ROWS
    const batch = (count = 50) => [{ roomId: pageRoom, events: Array.from({ length: count }, () => ({ ...event(nextId, pageRoom, Date.now()), id: 'bench-' + nextId++ })) }]
    try {
      const before = await client.boundary(pageRoom)
      // A file from before the totals existed has them counted first (the worker starts 5 s in).
      const counting = performance.now()
      while (read(file, db => Number(db.prepare('SELECT cursor FROM totals_backfill WHERE id = 1').get()?.cursor ?? 0)) > 0) { await wait(200); if (performance.now() - counting > 120_000) throw Error('counting the records did not finish') }
      // With no limit: what a page and a write take on this database.
      const idle = { pageMs: [], writeMs: [], searchMs: [] }
      for (let i = 0; i < 100; i++) { idle.pageMs.push(await elapsed(() => client.page(pageRoom, { before }))); idle.writeMs.push(await elapsed(() => client.append(batch()))) }
      for (let i = 0; i < 20; i++) idle.searchMs.push(await elapsed(() => client.search({ text: `消息 ${i * 31}` })))
      results.idle = Object.fromEntries(Object.entries(idle).map(([key, values]) => [key, summary(values)]))
      // The limit is set, as from 设置: removing starts a second later and goes on in steps.
      const cutoff = Date.now() - KEEP_DAYS * DAY
      const pruning = performance.now(), pages = [], writes = [], searches = []
      await client.setRetention(KEEP_DAYS, true, OWN)
      // With limits by room: something old is left while any room's oldest record is before that room's limit.
      const oldLeft = () => !OWN ? oldest(file) < cutoff : read(file, db => { const first = db.prepare("SELECT json_extract(payload, '$.ts') AS ts FROM events WHERE room = ? ORDER BY seq LIMIT 1")
        for (let room = 1; room <= ROOMS; room++) { const days = OWN[room] ?? KEEP_DAYS; if (days > 0 && Number(first.get(room)?.ts ?? Infinity) < cutoff + (KEEP_DAYS - days) * DAY) return true }
        return false })
      while (oldLeft()) {
        pages.push(await elapsed(() => client.page(pageRoom, { before })))
        writes.push(await elapsed(() => client.append(batch())))
        if (pages.length % 10 === 0) searches.push(await elapsed(() => client.search({ text: `消息 ${pages.length % 977}` })))
        await wait(15)
        if (performance.now() - pruning > 300_000) throw Error('removing the old records did not finish')
      }
      results.prune = { seconds: +((performance.now() - pruning) / 1000).toFixed(1), removed: ROWS + (nextId - ROWS) - rowsLeft(file),
        pageMs: summary(pages), writeMs: summary(writes), searchMs: summary(searches), fileMB: +(onDisk(file) / 1048576).toFixed(1) }
      // What removing left in the search index is cleared next, in steps of its own.
      const ftsBytes = () => read(file, db => Number(db.prepare('SELECT SUM(length(block)) AS n FROM events_fts_data').get().n))
      const debt = () => read(file, db => Number(db.prepare('SELECT removed FROM index_debt WHERE id = 1').get().removed))
      const tidying = performance.now(), tidyPages = [], tidyWrites = [], indexBefore = ftsBytes()
      await wait(200)
      // Fewer than 20 000 removed records are left in the index (archive.ts's TIDY_MIN): nothing to wait for.
      while (debt() >= 20_000) {
        tidyPages.push(await elapsed(() => client.page(pageRoom, { before })))
        tidyWrites.push(await elapsed(() => client.append(batch())))
        await wait(15)
        if (performance.now() - tidying > 300_000) throw Error('tidying the search index did not finish')
      }
      results.tidy = { seconds: +((performance.now() - tidying) / 1000).toFixed(1), indexMB: [indexBefore, ftsBytes()].map(bytes => +(bytes / 1048576).toFixed(1)), pageMs: summary(tidyPages), writeMs: summary(tidyWrites) }
      if (!same(await client.rooms(), truth(file))) throw Error('totals differ from the records after removing old ones')
      if (oldLeft()) throw Error('a record older than the limit is left')
      if (OWN) { const kept = Math.round(ROWS / ROOMS); const left = Object.fromEntries(truth(file).map(row => [row[0], row[1]])); results.prune.byRoom = { keepsAll: left[2], days30: left[3], others: left[5] }; if (left[2] < kept - 1) throw Error('the room that keeps everything lost records') }
      // Nothing old is left: the hourly check alone.
      const hits = await client.search({ text: '保留期限基准' })
      if (!hits.hits.length) throw Error('the records that are left cannot be searched')
      // 压缩记录文件: the whole file is rewritten; a page asked for meanwhile waits for it.
      const compacting = elapsed(() => client.compact()), waiting = elapsed(() => client.page(pageRoom, { before }))
      const compactMs = await compacting
      results.compact = { seconds: +(compactMs / 1000).toFixed(1), pageBehindItMs: +(await waiting).toFixed(0), fileMB: +(onDisk(file) / 1048576).toFixed(1) }
      if (!same(await client.rooms(), truth(file))) throw Error('totals differ from the records after compacting')
      if (!(await client.search({ text: '保留期限基准' })).hits.length) throw Error('search is empty after compacting')
      const after = { pageMs: [], writeMs: [] }
      for (let i = 0; i < 100; i++) { after.pageMs.push(await elapsed(() => client.page(pageRoom, { before }))); after.writeMs.push(await elapsed(() => client.append(batch()))) }
      results.afterCompact = Object.fromEntries(Object.entries(after).map(([key, values]) => [key, summary(values)]))
    } finally { await client.close() }
    const folder = join(root, 'test-results/performance-retention')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `retention-benchmark-${SOURCE ? 'real' : ROWS}${OWN ? '-rooms' : ''}.json`), JSON.stringify(results, null, 2))
    console.log(JSON.stringify(results, null, 2))
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
