// Tests the actual Electron/Node SQLite runtime, using a throwaway directory.
const assert = require('node:assert/strict')
const { writeFileSync, existsSync, readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const liveReminders = { enabled: true, favorites: true, opened: true, system: false, pollSeconds: 60, position: 'top-left' }
const dynamicReminders = { enabled: false, system: false, pollSeconds: 120, kinds: { video: true, draw: true, word: true, article: true, forward: false } }
const event = (id, roomId = 1) => ({ kind: 'system', roomId, id: `e${id}`, ts: 1000 - id, text: `消息${id}` })

module.exports = async ({ dir, built }) => {
const { CookieJar } = require(join(built, 'main/bili/cookies.js'))
const { ArchiveStore, writeExportChunk, SEQUENCE_SPAN } = require(join(built, 'main/archive.js'))
const { ExportGate, EXPORT_CANCELLED } = require(join(built, 'main/archive-export.js'))
const { SettingsStore } = require(join(built, 'main/settings.js'))
const { ArchiveClient } = require(join(built, 'main/archive-client.js'))
const { ArchiveOverflowError, BufferedArchive, MAX_PENDING } = require(join(built, 'main/buffered-archive.js'))
  let store = new ArchiveStore(join(dir, 'history.sqlite'))
  let background
  try {
    assert.equal(store.boundary(1), 1)
    store.append([{ roomId: 1, events: Array.from({ length: 205 }, (_, i) => event(i)) }, { roomId: 2, events: [event(999, 2)] }])
    const before = store.boundary(1)
    store.append([{ roomId: 1, events: [event(204), event(205)] }])
    store.remember(1,'测试主播')
    store.remember(3,'没有记录的房间')
    store.close()
    store = new ArchiveStore(join(dir, 'history.sqlite'))
    const page1 = store.page(1, { before })
    const stored=store.rooms()
    assert.deepEqual(stored.map(r=>r.roomId).sort(),[1,2])
    assert.equal(stored.find(r=>r.roomId===1).name,'测试主播')
    assert.equal(stored.find(r=>r.roomId===1).count,206)
    assert.ok(stored.find(r=>r.roomId===1).contentBytes>0)
    assert.equal(page1.events.length, 100)
    assert.equal(page1.events[0].id, 'e105')
    assert.equal(page1.events.at(-1).id, 'e204')
    assert.equal(page1.hasMore, true)
    const page2 = store.page(1, { before: page1.before })
    const page3 = store.page(1, { before: page2.before })
    assert.deepEqual([...page3.events, ...page2.events, ...page1.events].map((e) => e.id), Array.from({ length: 205 }, (_, i) => `e${i}`))
    assert.equal(page3.hasMore, false)
    assert.equal(store.page(1, { before, beforeId: 'e100' }).events.at(-1).id, 'e99')
    assert.equal(store.page(1, { before, beforeId: 'missing' }).events.at(-1).id, 'e204')

    const said = (id, roomId, text, uname = '观众甲', uid = 7) => ({ kind: 'danmaku', roomId, id, ts: 2_000_000_000_000 + Number(id.slice(1)) * 1000, uid, uname, text, guardLevel: 0, isAdmin: false })

    // What a run saved while the records' folder was away is taken in when they are next opened, after what was there,
    // without doubling a message both have, searchable, and its file is removed. An unreadable file is left alone.
    const homeFile = join(dir, 'home.sqlite'), awayFile = join(dir, 'history-offline.sqlite'), brokenFile = join(dir, 'broken.sqlite')
    let home = new ArchiveStore(homeFile)
    home.append([{ roomId: 20, events: [said('a1', 20, '离开之前'), said('a2', 20, '两边都有')] }])
    home.remember(20, '旧名字')
    home.close()
    const away = new ArchiveStore(awayFile)
    away.append([{ roomId: 20, events: [said('a2', 20, '两边都有'), said('a3', 20, '断开期间的弹幕')] }, { roomId: 21, events: [said('a4', 21, '另一个房间')] }])
    away.remember(20, '新名字')
    away.close()
    writeFileSync(brokenFile, 'not a database')
    home = new ArchiveStore(homeFile, [brokenFile, awayFile, join(dir, 'never-existed.sqlite')])
    assert.deepEqual(home.page(20, { before: home.boundary(20) }).events.map(e => e.id), ['a1', 'a2', 'a3'])
    assert.deepEqual(home.rooms().map(r => [r.roomId, r.count, r.name]).sort(), [[20, 3, '新名字'], [21, 1, '']])
    assert.deepEqual(home.search({ text: '断开期间' }).hits.map(h => h.event.id), ['a3'])
    assert.equal(existsSync(awayFile), false)
    assert.equal(existsSync(awayFile + '-wal'), false)
    assert.equal(readFileSync(brokenFile, 'utf8'), 'not a database')
    assert.equal((await home.sessions(20))[0].danmaku, 3)
    home.append([{ roomId: 20, events: [said('a5', 20, '回来之后')] }])
    assert.deepEqual(home.page(20, { before: home.boundary(20) }).events.map(e => e.id), ['a1', 'a2', 'a3', 'a5'])
    const imported = new ArchiveStore(homeFile)
    try { assert.deepEqual(await home.sessions(20), await imported.sessions(20)) } finally { imported.close() }
    home.close()

    // The saved rooms' totals are kept as records are saved, and counted in steps for a database from before they
    // existed. At every point the list equals what counting the records themselves gives.
    const Sqlite = require('node:sqlite').DatabaseSync
    for (const [i, sql] of [
      "CREATE TABLE other(id INTEGER); INSERT INTO other VALUES (5)",
      "CREATE TABLE events (seq INTEGER PRIMARY KEY, room INTEGER, id TEXT)",
      "CREATE TABLE events (seq INTEGER PRIMARY KEY, room INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(room,id)); PRAGMA user_version=9",
      "CREATE TABLE events (seq INTEGER PRIMARY KEY, room INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(room,id)); CREATE TABLE private(content TEXT)",
    ].entries()) {
      const source = join(dir, 'unrecognized-' + i + '.sqlite')
      const foreign = new Sqlite(source)
      foreign.exec(sql); foreign.close()
      const before = readFileSync(source)
      const target = new ArchiveStore(homeFile, [source])
      try {
        assert.match(target.mergeWarning(), /保留原文件/)
        assert.equal(target.rooms().find(r => r.roomId === 20).count, 4)
      } finally { target.close() }
      assert.deepEqual(readFileSync(source), before)
    }
    const totalsFile = join(dir, 'totals.sqlite')
    const old = new Sqlite(totalsFile)
    old.exec('CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, room INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(room, id)); CREATE INDEX events_room_seq ON events(room, seq);')
    const oldInsert = old.prepare('INSERT INTO events(room, id, payload) VALUES (?, ?, ?)')
    for (let i = 1; i <= 90; i++) { const roomId = 30 + i % 3; oldInsert.run(roomId, `o${i}`, JSON.stringify(said(`o${i}`, roomId, `旧记录${i}，汉字按字节计`))) }
    old.exec('DELETE FROM events WHERE seq BETWEEN 20 AND 60 AND room = 31')
    old.close()
    let totals = new ArchiveStore(totalsFile)
    const counted = () => {
      const reader = new Sqlite(totalsFile, { readOnly: true })
      try { return reader.prepare('SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes FROM events GROUP BY room ORDER BY room').all().map(r => [Number(r.room), Number(r.count), Number(r.bytes)]) }
      finally { reader.close() }
    }
    const listed = () => totals.rooms().map(r => [r.roomId, r.count, r.contentBytes]).sort((a, b) => a[0] - b[0])
    const kept = () => {
      const reader = new Sqlite(totalsFile, { readOnly: true })
      try { return reader.prepare('SELECT room, count, bytes FROM room_totals WHERE count > 0 ORDER BY room').all().map(r => [Number(r.room), Number(r.count), Number(r.bytes)]) }
      finally { reader.close() }
    }
    assert.deepEqual(listed(), counted())
    assert.equal(listed().length, 3)
    // Saved, saved twice, cleared and taken in while the older records are only partly counted.
    assert.equal(totals.backfillTotals(25), true)
    totals.append([{ roomId: 30, events: [said('n1', 30, '回填途中的新记录'), said('o3', 30, '已经有的记录不重复计')] }, { roomId: 33, events: [said('n2', 33, '新房间')] }])
    assert.deepEqual(listed(), counted())
    totals.clear(32)
    assert.deepEqual(listed(), counted())
    totals.close()
    const extraFile = join(dir, 'totals-offline.sqlite')
    const extra = new ArchiveStore(extraFile)
    extra.append([{ roomId: 31, events: [said('x1', 31, '并入的记录')] }, { roomId: 32, events: [said('x2', 32, '清空之后又有了')] }])
    extra.close()
    totals = new ArchiveStore(totalsFile, [extraFile])
    assert.deepEqual(listed(), counted())
    let steps = 0
    while (totals.backfillTotals(25)) assert.ok(++steps < 50, 'counting the older records ends')
    assert.equal(totals.backfillTotals(25), false)
    // From here the list reads the kept totals, and they are the same numbers.
    assert.deepEqual(kept(), counted())
    assert.deepEqual(listed(), counted())
    assert.deepEqual(listed().map(r => r[0]), [30, 31, 32, 33])
    const latestBefore = totals.rooms()[0].roomId
    totals.append([{ roomId: 31, events: [said('n3', 31, '汇总完成之后的新记录'), said('n3', 31, '同一批里重复的一条')] }])
    assert.deepEqual(kept(), counted())
    assert.deepEqual(listed(), counted())
    assert.equal(totals.rooms()[0].roomId, 31, `the room saved last is listed first (was ${latestBefore})`)
    assert.equal(totals.rooms()[0].lastTs, said('n3', 31, '').ts)
    totals.clear(31)
    assert.deepEqual(kept(), counted())
    assert.deepEqual(listed().map(r => r[0]), [30, 32, 33])
    totals.close()
    // Opened again: nothing is counted a second time.
    totals = new ArchiveStore(totalsFile)
    assert.equal(totals.backfillTotals(), false)
    assert.deepEqual(listed(), counted())
    totals.close()

    // Keep-for limit: the oldest records go in steps, the totals and the search index follow, and the file is given
    // back to the disk only when asked. A store that never saved anything is not created by the check.
    const neverFile = join(dir, 'never-saved.sqlite')
    const never = new ArchiveStore(neverFile)
    assert.equal(never.prune(Date.now()), false)
    assert.equal(never.compact(), 0)
    never.close()
    assert.equal(existsSync(neverFile), false)
    const keepFile = join(dir, 'keep.sqlite')
    // Half of the old records are there before the totals exist, so some are removed uncounted.
    const early = new Sqlite(keepFile)
    early.exec('CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, room INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(room, id)); CREATE INDEX events_room_seq ON events(room, seq);')
    const earlyInsert = early.prepare('INSERT INTO events(room, id, payload) VALUES (?, ?, ?)')
    const aged = (id, roomId, ts, text) => ({ kind: 'danmaku', roomId, id, ts, uid: 5, uname: '观众', text, guardLevel: 0, isAdmin: false })
    for (let i = 1; i <= 60; i++) earlyInsert.run(40 + i % 2, `a${i}`, JSON.stringify(aged(`a${i}`, 40 + i % 2, 1000 + i, `很早的弹幕${i}`)))
    early.close()
    let keep = new ArchiveStore(keepFile)
    const keepCounted = () => {
      const reader = new Sqlite(keepFile, { readOnly: true })
      try { return reader.prepare('SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes FROM events GROUP BY room ORDER BY room').all().map(r => [Number(r.room), Number(r.count), Number(r.bytes)]) }
      finally { reader.close() }
    }
    const keepListed = () => keep.rooms().map(r => [r.roomId, r.count, r.contentBytes]).sort((a, b) => a[0] - b[0])
    assert.equal(keep.backfillTotals(25), true)
    keep.append([{ roomId: 40, events: Array.from({ length: 40 }, (_, i) => aged(`b${i}`, 40, 2000 + i, `较早的弹幕${i}`)) },
      { roomId: 42, events: [{ ...aged('odd', 42, 0, '没有时间的记录'), ts: undefined }] },
      { roomId: 41, events: Array.from({ length: 30 }, (_, i) => aged(`c${i}`, 41, 9000 + i, `留下的弹幕${i}`)) }])
    while (keep.backfill(50)) { /* index everything, so removal has index rows to take out */ }
    assert.equal(keep.search({ text: '很早的弹幕' }).hits.length, 50)
    await keep.sessions(40)
    // Only the record with no timestamp expires at this cutoff.
    assert.equal(keep.prune(1000), false)
    assert.equal(keepCounted().reduce((sum, r) => sum + r[1], 0), 130)
    // In steps of 32: full steps report more to do, the last one stops at the first record that is new enough.
    let pruned = 0
    while (keep.prune(9000, 32)) { assert.ok(++pruned < 10, 'removing old records ends'); assert.deepEqual(keepListed(), keepCounted()) }
    assert.equal(pruned, 3)
    assert.deepEqual(keepCounted().map(r => [r[0], r[1]]), [[41, 30]], 'only the records inside the limit are left, the one without a time went with the old ones')
    assert.deepEqual(keepListed(), keepCounted())
    assert.equal(keep.search({ text: '很早的弹幕' }).hits.length, 0)
    assert.equal(keep.search({ text: '较早的弹幕' }).hits.length, 0)
    assert.equal(keep.search({ text: '留下的弹幕' }).hits.length, 30)
    assert.deepEqual(await keep.sessions(40), [], 'a summary of removed records is not served from the cache')
    for (const scoped of [false, true]) {
      keep.append([{ roomId: 41, events: [aged('late', 41, 10, 'expiredlate')] }])
      assert.equal(keep.search({ text: 'expiredlate' }).hits.length, 1)
      if (scoped) while (keep.pruneRooms(() => 100, [41], 1)) {}
      else while (keep.prune(100, 1)) {}
      assert.equal(keep.search({ text: 'expiredlate' }).hits.length, 0)
      assert.deepEqual(keepListed(), keepCounted())
      assert.equal(keep.rooms()[0].lastTs, 9029)
    }
    const keptPage = keep.page(41, { before: Number.MAX_SAFE_INTEGER }, 100)
    assert.equal(keptPage.events.length, 30)
    // The records around one record, for showing a search hit in its column: the cursor continues paging before them,
    // and a record that is gone is reported as such instead of showing its neighbours as if it were there.
    const around = keep.context(41, keptPage.before + 10, 5)
    assert.deepEqual([around.events.length, around.hitId, around.before], [11, 'c10', keptPage.before + 5])
    assert.equal(keep.page(41, { before: around.before }, 100).events.at(-1).id, 'c4')
    assert.equal(keep.context(41, keptPage.before, 500).events.length, 30, 'the reach of one read is bounded, and stops at the room\'s ends')
    assert.equal(keep.context(40, 3, 5).hitId, '')
    // Reading on from a record: the ones saved after it, oldest first, a bounded page at a time.
    const onward = keep.page(41, { before: 1, afterId: 'c4' }, 10)
    assert.deepEqual(onward.events.map(event => event.id), Array.from({ length: 10 }, (_, i) => `c${5 + i}`))
    assert.equal(onward.hasMore, true)
    const rest = keep.page(41, { before: 1, afterId: 'c14' })
    assert.equal(rest.events.length, 15); assert.equal(rest.events.at(-1).id, 'c29'); assert.equal(rest.hasMore, false)
    assert.deepEqual(keep.page(41, { before: 1, afterId: 'c29' }).events, [], 'nothing was saved after the newest record')
    assert.deepEqual(keep.page(41, { before: 1, afterId: 'a1' }), { events: [], before: 1, hasMore: false }, 'a record that is gone has nothing after it')
    assert.deepEqual(keep.page(40, { before: 1, afterId: 'c4' }).events, [], 'another room\'s record is not a place in this one')
    while (keep.backfillTotals(25)) { /* the rest of the old stretch is empty now */ }
    assert.deepEqual(keepListed(), keepCounted())
    assert.equal(keep.prune(9000, 32), false)
    // Saving goes on as before, and compacting keeps every record while the file gets smaller.
    keep.append([{ roomId: 40, events: Array.from({ length: 400 }, (_, i) => aged(`d${i}`, 40, 9500 + i, `为了让文件变大的一长串文字${'字'.repeat(200)}${i}`)) }])
    keep.append([{ roomId: 41, events: Array.from({ length: 30 }, (_, i) => aged(`e${i}`, 41, 20000 + i, `最后还在的弹幕${i}`)) }])
    assert.equal(keep.prune(15000, 1000), false)
    assert.deepEqual(keepCounted().map(r => [r[0], r[1]]), [[41, 30]], 'the long records and the ones before them were old and are gone')
    assert.deepEqual(keepListed(), keepCounted())
    const freed = keep.compact()
    assert.ok(freed > 50_000, `compacting gave space back (${freed} bytes)`)
    assert.deepEqual(keepListed(), keepCounted())
    assert.equal(keep.search({ text: '最后还在的弹幕' }).hits.length, 30)
    assert.equal(keep.search({ text: '留下的弹幕' }).hits.length, 0)
    keep.append([{ roomId: 41, events: [aged('after', 41, 20100, '压缩之后还能保存')] }])
    assert.equal(keep.page(41, { before: Number.MAX_SAFE_INTEGER }, 100).events.at(-1).id, 'after')
    assert.ok(keep.compact() < 50_000, 'a second pass has next to nothing to give back')
    assert.equal(keep.tidyIndex(), false, 'the few records removed here are not worth a pass over the search index')
    keep.close()
    // Rooms with limits of their own: each room loses only what is older than its limit, a room that keeps everything
    // is not touched, and the totals and the search index follow as they do for the one limit.
    const ownFile = join(dir, 'own.sqlite'), own = new ArchiveStore(ownFile)
    for (let i = 0; i < 50; i++) own.append([{ roomId: 60, events: [aged(`x${i}`, 60, 1000 + i, `六十的弹幕${i}`)] }, { roomId: 61, events: [aged(`y${i}`, 61, 1000 + i, `六一的弹幕${i}`)] },
      { roomId: 62, events: [aged(`z${i}`, 62, 1000 + i, `六二的弹幕${i}`)] }])
    own.append([{ roomId: 61, events: Array.from({ length: 20 }, (_, i) => aged(`n${i}`, 61, 9000 + i, `六一的新弹幕${i}`)) }])
    while (own.backfill(500)) { /* index everything */ }
    const ownCounted = () => { const reader = new Sqlite(ownFile, { readOnly: true }); try { return reader.prepare('SELECT room, COUNT(*) AS count, SUM(length(CAST(payload AS BLOB))) AS bytes FROM events GROUP BY room ORDER BY room').all().map(r => [Number(r.room), Number(r.count), Number(r.bytes)]) } finally { reader.close() } }
    const ownListed = () => own.rooms().map(r => [r.roomId, r.count, r.contentBytes]).sort((a, b) => a[0] - b[0])
    const limits = room => room === 62 ? undefined : room === 60 ? 5000 : 1020
    await own.sessions(60)
    let ownSteps = 0
    while (own.pruneRooms(limits, undefined, 16)) { assert.ok(++ownSteps < 12, 'removing by room ends'); assert.deepEqual(ownListed(), ownCounted()) }
    // Room 60: 16 + 16 + 16 + 2; room 61: 16 + 4.
    assert.equal(ownSteps, 6)
    assert.deepEqual(ownCounted().map(r => [r[0], r[1]]), [[61, 50], [62, 50]])
    assert.equal(own.page(61, { before: Number.MAX_SAFE_INTEGER }, 100).events[0].id, 'y20')
    assert.equal(own.search({ text: '六十的弹幕' }).hits.length, 0)
    assert.equal(own.search({ text: '六二的弹幕' }).hits.length, 50)
    assert.equal(own.search({ text: '六一的新弹幕' }).hits.length, 20)
    assert.deepEqual(await own.sessions(60), [])
    assert.equal(own.pruneRooms(limits, undefined, 16), false, 'a second pass finds nothing')
    // Only the named rooms are looked at when the rest keep everything; a room that is not saved is no trouble.
    assert.equal(own.pruneRooms(() => 99_999, [62, 777], 100), true)
    assert.equal(own.pruneRooms(() => 99_999, [62, 777], 100), false)
    assert.deepEqual(ownCounted().map(r => [r[0], r[1]]), [[61, 50]])
    assert.deepEqual(ownListed(), ownCounted())
    // A limit changed in the middle of a pass: every room is looked at again.
    own.append([{ roomId: 60, events: [aged('back', 60, 1, '回来的旧弹幕')] }])
    assert.equal(own.pruneRooms(room => room === 61 ? 1040 : undefined, undefined, 5), true)
    own.restartPrune()
    assert.equal(own.pruneRooms(room => room === 60 ? 500 : undefined), true, 'room 60 comes before the room the pass had reached')
    assert.deepEqual(ownCounted().map(r => [r[0], r[1]]), [[61, 45]])
    own.close()
    // What removing many records leaves in the search index is cleared in short steps, with records saved in between:
    // the index never does it by itself inside the removing transaction, the pass ends, and saving still works.
    const tidyFile = join(dir, 'tidy.sqlite'), tidy = new ArchiveStore(tidyFile)
    for (let at = 0; at < 30_000; at += 500) tidy.append([{ roomId: 50, events: Array.from({ length: 500 }, (_, i) => aged(`t${at + i}`, 50, at + i, `整理索引的弹幕 第${(at + i) % 211}句`)) }])
    const peek = action => { const reader = new Sqlite(tidyFile, { readOnly: true }); try { return action(reader) } finally { reader.close() } }
    // The regular check for whether to tidy must not walk through a
    // multi-million-row library or treat gaps like consecutive records.
    const plan = peek(db => db.prepare('EXPLAIN QUERY PLAN ' + SEQUENCE_SPAN).all())
    assert(!plan.some(row => /^SCAN events\b/.test(row.detail)), JSON.stringify(plan))
    const sparse = new Sqlite(':memory:')
    try {
      sparse.exec('CREATE TABLE events(seq INTEGER PRIMARY KEY)')
      const span = sparse.prepare(SEQUENCE_SPAN)
      assert.equal(span.get().n, 0)
      sparse.exec('INSERT INTO events VALUES (400000001)')
      assert.equal(span.get().n, 1)
      sparse.exec('INSERT INTO events VALUES (900000000)')
      assert.equal(span.get().n, 500000000)
    } finally { sparse.close() }
    const indexBytes = () => peek(db => Number(db.prepare('SELECT SUM(length(block)) AS n FROM events_fts_data').get().n))
    const debt = () => peek(db => Number(db.prepare('SELECT removed FROM index_debt WHERE id = 1').get().removed))
    const cleanUp = () => peek(db => Number(db.prepare("SELECT v FROM events_fts_config WHERE k = 'deletemerge'").get().v))
    assert.equal(cleanUp(), 0)
    assert.equal(tidy.tidyIndex(), false, 'nothing was removed yet')
    while (tidy.prune(25_000)) { /* 25 000 of the 30 000 are old */ }
    assert.equal(debt(), 25_000)
    const untidy = indexBytes()
    let tidySteps = 0, late = 0
    while (tidy.tidyIndex()) {
      assert.ok(++tidySteps < 600, 'the pass ends although records keep arriving')
      assert.equal(cleanUp(), 0, 'the index\'s own clean-up is off again after every step')
      tidy.append([{ roomId: 50, events: Array.from({ length: 20 }, () => aged(`late${late}`, 50, 40_000 + late, `整理期间的弹幕${late++}`)) }])
    }
    assert.ok(tidySteps > 0, 'there was something to clear')
    assert.equal(debt(), 0)
    assert.ok(indexBytes() < untidy * 0.6, `the index gave up the removed records (${untidy} -> ${indexBytes()} bytes, ${tidySteps} steps)`)
    assert.equal(tidy.rooms()[0].count, 5000 + late)
    assert.equal(tidy.search({ text: '整理索引的弹幕' }).hits.length, 50)
    assert.ok(tidy.search({ text: '整理索引的弹幕' }).hits.every(hit => hit.event.ts >= 25_000), 'removed records are not found')
    assert.equal(tidy.search({ text: `整理期间的弹幕${late - 1}` }).hits.length, 1)
    assert.equal(tidy.tidyIndex(), false)
    // Clearing a room counts towards the next pass as well.
    tidy.clear(50)
    assert.equal(debt(), 5000 + late)
    tidy.close()
    // Search, export and session statistics on real SQLite, including the FTS5 options the app relies on.
    const toolsFile = join(dir, 'tools.sqlite')
    let tools = new ArchiveStore(toolsFile)
    tools.append([{ roomId: 10, events: [said('h1', 10, '主播好厉害'), said('h2', 10, '草'), said('h3', 10, 'hello world', '观众乙', 8), said('h1', 10, '主播好厉害')] }, { roomId: 11, events: [said('h4', 11, '另一个房间也说草')] }])
    tools.remember(10, '工具房间')
    const texts = result => result.hits.map(hit => hit.event.text)
    assert.deepEqual(texts(tools.search({ text: '草' })), ['另一个房间也说草', '草'], 'one character, newest first')
    assert.deepEqual(texts(tools.search({ text: '草', roomId: 10 })), ['草'])
    assert.equal(tools.search({ text: '草', roomId: 10 }).hits[0].roomName, '工具房间')
    assert.deepEqual(texts(tools.search({ text: '厉害' })), ['主播好厉害'], 'a re-delivered record is indexed once')
    assert.deepEqual(texts(tools.search({ text: '好厉 主播' })), ['主播好厉害'], 'every term must match')
    assert.deepEqual(texts(tools.search({ text: 'hel' })), ['hello world'], 'latin prefix')
    assert.deepEqual(texts(tools.search({ text: '观众乙' })), ['hello world'], 'sender names are searchable')
    assert.deepEqual(texts(tools.search({ text: '草', uid: 999 })), [])
    assert.deepEqual(texts(tools.search({ text: '草', kinds: ['superchat'] })), [])
    assert.deepEqual(texts(tools.search({ text: 'NEAR(" OR 主播' })), [], 'user input is never query syntax')
    assert.throws(() => tools.search({ text: '!!!' }), /请输入/)
    const hit = tools.search({ text: '草', roomId: 10 }).hits[0]
    const context = tools.context(10, hit.seq)
    assert.equal(context.hitId, 'h2'); assert.deepEqual(context.events.map(e => e.id), ['h1', 'h2', 'h3'])
    // Records from before the index existed become searchable through the background step.
    tools.close()
    const { DatabaseSync } = require('node:sqlite')
    const raw = new DatabaseSync(toolsFile)
    raw.exec('DELETE FROM events_fts'); raw.exec('UPDATE fts_backfill SET cursor = (SELECT MAX(seq) FROM events)')
    raw.close()
    tools = new ArchiveStore(toolsFile)
    assert.deepEqual(texts(tools.search({ text: '厉害' })), [])
    assert.equal(tools.search({ text: '厉害' }).indexing, true)
    assert.equal(tools.backfill(2), true); assert.equal(tools.backfill(2), false); assert.equal(tools.backfill(2), false)
    assert.deepEqual(texts(tools.search({ text: '厉害' })), ['主播好厉害'])
    assert.equal(tools.search({ text: '厉害' }).indexing, false)
    // Paging through results.
    tools.append([{ roomId: 12, events: Array.from({ length: 60 }, (_, i) => said(`p${i}`, 12, `翻页 ${i}`)) }])
    const pageOne = tools.search({ text: '翻页', roomId: 12 })
    assert.equal(pageOne.hits.length, 50); assert.equal(pageOne.hasMore, true)
    const pageTwo = tools.search({ text: '翻页', roomId: 12, before: pageOne.before })
    assert.equal(pageTwo.hits.length, 10); assert.equal(pageTwo.hasMore, false)
    assert.equal(new Set([...pageOne.hits, ...pageTwo.hits].map(item => item.event.id)).size, 60)
    // A word that is everywhere in other rooms does not hide a small room's records (2026-12-17): room and type are
    // checked inside SQLite, so 25,000 newer matches elsewhere still give the room's hits in one request (before, the
    // first 20,000 were looked at in JS and the answer was "nothing found" with 加载更多).
    tools.append([{ roomId: 30, events: [said('q0', 30, '小房间的哈')] }])
    tools.append([{ roomId: 31, events: Array.from({ length: 25_000 }, (_, i) => said(`r${i + 2}`, 31, '别处的哈')) }])
    tools.append([{ roomId: 30, events: [{ ...said('q25005', 30, '小房间的哈'), kind: 'superchat', price: 30 }] }, { roomId: 31, events: [said('r25010', 31, '别处的哈')] }])
    const small = tools.search({ text: '哈', roomId: 30 })
    assert.deepEqual(small.hits.map(hit => hit.event.id), ['q25005', 'q0']); assert.equal(small.hasMore, false)
    assert.deepEqual(tools.search({ text: '哈', roomId: 30, kinds: ['superchat'] }).hits.map(hit => hit.event.id), ['q25005'])
    const newest = tools.search({ text: '哈' })
    assert.equal(newest.hits.length, 50)
    const middle = tools.search({ text: '哈', before: newest.before })
    const deep = tools.search({ text: '哈', before: middle.before })
    const upper = newest.hits[0].seq + 1
    const back = tools.search({ text: '哈', after: deep.hits[0].seq, before: upper })
    assert.deepEqual(back.hits, middle.hits)
    assert(back.after && back.hasMore && !back.before)
    const firstAgain = tools.search({ text: '哈', after: back.after, before: upper })
    assert.deepEqual(firstAgain.hits, newest.hits)
    assert(!firstAgain.hasMore)
    // A sparse reverse lookup crosses many empty FTS ranges. Its exclusive lower bound advances every time.
    let after = small.hits[1].seq
    const recentHits = []
    for (let n = 0; n < 100; n++) {
      const page = tools.search({ text: '哈', roomId: 30, after, before: upper, kinds: ['superchat'] }, 0, 1000)
      recentHits.push(...page.hits.map(hit => hit.event.id))
      if (!page.hasMore) break
      assert(page.after > after && page.reached)
      after = page.after
    }
    assert.deepEqual(recentHits, ['q25005'])
    assert.throws(() => tools.search({ text: '哈', before: 20, after: 20 }), /无效/)
    assert.throws(() => tools.search({ text: '哈', after: -1 }), /无效/)
    // Out of time, a request says how far it got; carrying on from there reaches the room's records, each once.
    const found = [], reached = []
    let cursor, requests = 0
    do {
      const step = tools.search({ text: '哈', roomId: 30, ...(cursor ? { before: cursor } : {}) }, 0, 1000)
      found.push(...step.hits.map(hit => hit.event.id)); requests++
      if (step.hasMore) { assert.ok(step.before < (cursor ?? Infinity)); reached.push(step.reached) }
      cursor = step.hasMore ? step.before : undefined
    } while (cursor && requests < 100)
    assert.deepEqual(found, ['q25005', 'q0'])
    assert.ok(requests >= 25, `${requests} requests of 1000 records each`)
    assert.ok(reached.every((ts, i) => ts > 2_000_000_000_000 && (!i || ts < reached[i - 1])), 'each stop names an older time')
    // What a shorter keep-for limit for every room would remove, asked before it is saved: of the rooms that follow
    // it (rooms with their own limit left out).
    const cutoff = 2_000_000_000_000 + 10_000
    const counter = new DatabaseSync(toolsFile, { readOnly: true })
    const older = room => Number(counter.prepare(`SELECT COUNT(*) AS n FROM events WHERE ${room === undefined ? '' : 'room = ? AND '}json_extract(payload, '$.ts') < ?`)
      .get(...(room === undefined ? [] : [room]), cutoff).n)
    const everywhere = older(), in30 = older(30), in31 = older(31); counter.close()
    assert.deepEqual([in30, in31], [1, 8])
    assert.equal(tools.expiredCount(cutoff), everywhere)
    assert.equal(tools.expiredCount(cutoff, [30]), everywhere - in30)
    assert.equal(tools.expiredCount(cutoff, [31, 31, 30]), everywhere - in30 - in31)
    assert.equal(new ArchiveStore(join(dir, 'never-saved.sqlite')).expiredCount(cutoff), 0)
    assert.equal(existsSync(join(dir, 'never-saved.sqlite')), false, 'counting creates no database')
    // A damaged record is skipped, also when the type is checked inside SQLite.
    const damage = new DatabaseSync(toolsFile)
    damage.prepare("UPDATE events SET payload = '{damaged' WHERE id = 'q0'").run(); damage.close()
    assert.deepEqual(tools.search({ text: '哈', roomId: 30, kinds: ['danmaku'] }).hits, [])
    assert.deepEqual(tools.search({ text: '哈', roomId: 30 }).hits.map(hit => hit.event.id), ['q25005'])
    tools.clear(30); tools.clear(31)
    // Export: atomic, filtered, and nothing left behind when there is nothing to write.
    const parts = []
    writeExportChunk(0, '导出😀', (_, bytes, start, length) => {
      const n = Math.min(length, 2)
      parts.push(bytes.subarray(start, start + n))
      return n
    })
    assert.equal(Buffer.concat(parts).toString(), '导出😀')
    assert.throws(() => writeExportChunk(0, 'zero', () => 0), /导出文件写入失败/)
    const exported = join(dir, 'export.csv')
    writeFileSync(exported + '.part', 'belongs to user')
    assert.equal(await tools.exportFile({ roomId: 10, format: 'csv', kinds: ['danmaku'], includeUid: false }, exported), 3)
    const csv = readFileSync(exported, 'utf8')
    assert.ok(csv.startsWith('﻿时间,类型,昵称')); assert.ok(csv.includes('主播好厉害')); assert.ok(!csv.includes('另一个房间'))
    assert.equal(readFileSync(exported + '.part', 'utf8'), 'belongs to user')
    await assert.rejects(tools.exportFile({ roomId: 1234567, format: 'csv', kinds: ['danmaku'], includeUid: false }, exported))
    assert.equal(readFileSync(exported + '.part', 'utf8'), 'belongs to user')
    assert.equal(readFileSync(exported, 'utf8'), csv)
    const missing = join(dir, 'empty.csv')
    await assert.rejects(() => tools.exportFile({ roomId: 10, format: 'csv', kinds: ['guard'], includeUid: true }, missing), /没有符合条件/)
    assert.equal(existsSync(missing), false); assert.equal(existsSync(`${missing}.part`), false)
    assert.equal(await tools.exportFile({ roomId: 10, format: 'jsonl', kinds: ['danmaku'], includeUid: true, from: 2_000_000_002_000 }, join(dir, 'late.jsonl')), 2)
    const concurrentRoom = 13
    const original = Array.from({ length: 4100 }, (_, i) => said(`c${i}`, concurrentRoom, `快照 ${i}`))
    const client = new ArchiveClient(toolsFile, join(built, 'main/archive-worker.js'))
    try {
      await client.append([{ roomId: concurrentRoom, events: original }])
      const path = join(dir, 'concurrent.jsonl')
      const options = { roomId: concurrentRoom, format: 'jsonl', kinds: ['danmaku'], includeUid: true }
      const before = 'original export'
      writeFileSync(path, before)
      const parts = () => readdirSync(dir).filter(name => name.startsWith('concurrent.jsonl.') && name.endsWith('.part'))
      // The call reaches its first batch before it yields. Cancel while that
      // file already has bytes, and also before a queued worker turn.
      const gate = new ExportGate(), progress = () => {}
      const writing = tools.exportFile(options, path, { gate, progress })
      assert.equal(parts().length, 1)
      assert(readFileSync(join(dir, parts()[0])).length > 0)
      assert(gate.cancel())
      await assert.rejects(writing, { code: EXPORT_CANCELLED })
      assert.equal(readFileSync(path, 'utf8'), before)
      assert.deepEqual(parts(), [])
      await assert.rejects(client.exportFile(options, path, { gate, progress }), { code: EXPORT_CANCELLED })
      assert.equal(readFileSync(path, 'utf8'), before)
      assert.deepEqual(parts(), [])
      // A failed rename cannot replace the selected directory or leave the
      // temporary file beside it. The same worker can export again.
      const parent = join(dir, 'export-target')
      require('node:fs').mkdirSync(parent)
      writeFileSync(join(parent, 'keep'), 'unchanged')
      await assert.rejects(client.exportFile(options, parent, { gate: new ExportGate(), progress }))
      assert.equal(readFileSync(join(parent, 'keep'), 'utf8'), 'unchanged')
      assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('export-target.')), [])
      const complete = new ExportGate()
      const exporting = client.exportFile(options, path, { gate: complete, progress })
      const append = client.append([{ roomId: concurrentRoom, events: [said('c9999', concurrentRoom, '之后才到的消息')] }])
      const cleared = client.clear(concurrentRoom)
      await Promise.all([append, cleared])
      assert.equal((await client.page(concurrentRoom, { before: Number.MAX_SAFE_INTEGER })).events.length, 0)
      assert.equal(await exporting, original.length, 'an in-flight export keeps its original snapshot across writes and clear')
      assert(!complete.cancel(), 'a late cancellation cannot undo the rename')
      const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean)
      assert.equal(lines.length, original.length)
      assert.ok(lines.every((line, index) => line.includes(`快照 ${index}"`)), 'export order matches the original snapshot')
    } finally { await client.close() }
    // Quitting during a long export: the close does not wait for the export to finish, and no part file is left behind.
    const quitting = new ArchiveClient(toolsFile, join(built, 'main/archive-worker.js'))
    try {
      await quitting.append([{ roomId: 14, events: Array.from({ length: 20_000 }, (_, i) => said(`quit${i}`, 14, `退出 ${i}`)) }])
      const path = join(dir, 'quitting.jsonl')
      const exporting = quitting.exportFile({ roomId: 14, format: 'jsonl', kinds: ['danmaku'], includeUid: true }, path)
      const closed = quitting.close()
      await assert.rejects(exporting, /退出/)
      await closed
      assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('quitting.jsonl')), [], 'neither the export nor its part file is left')
    } finally { await quitting.terminate() }
    const prepare = DatabaseSync.prototype.prepare
    let scans = 0
    DatabaseSync.prototype.prepare = function (sql) {
      if (sql === 'SELECT seq, payload FROM events WHERE room = ? AND seq > ? ORDER BY seq') scans++
      return prepare.call(this, sql)
    }
    try {
      const [first, repeat] = await Promise.all([tools.sessions(10), tools.sessions(10)])
      assert.equal(first.length, 1); assert.equal(first[0].danmaku, 3); assert.equal(first[0].senders, 2)
      assert.deepEqual(repeat, first)
      assert.equal(scans, 1, 'the second request reuses the same snapshot')
      // A returned object belongs to the caller. Other rooms and duplicate messages do not change this room's snapshot.
      first[0].curve[0] = -1
      tools.append([{ roomId: 11, events: [said('h5', 11, '新消息')] }, { roomId: 10, events: [said('h1', 10, '同一条')] }])
      assert.deepEqual(await tools.sessions(10), repeat)
      assert.equal(scans, 1)

      tools.append([{ roomId: 10, events: [said('h6', 10, '另一条', '7', 0)] }])
      const refreshed = await tools.sessions(10)
      assert.equal(refreshed[0].danmaku, 4)
      assert.equal(refreshed[0].senders, 3)
      assert.equal(scans, 2, 'append scans the new suffix')
      const independent = new ArchiveStore(toolsFile)
      try { assert.deepEqual(refreshed, await independent.sessions(10)) } finally { independent.close() }
      tools.append([{ roomId: 10, events: [{ ...event('marker', 10), text: '直播开始了' }, said('h7', 10, 'later')] }])
      const split = await tools.sessions(10)
      assert.equal(split.length, 2)
      split[1].curve[0] = -100
      tools.append([{ roomId: 10, events: [said('h8', 10, 'latest')] }])
      const full = new ArchiveStore(toolsFile)
      try { assert.deepEqual(await tools.sessions(10), await full.sessions(10)) } finally { full.close() }
      tools.clear(10)
      assert.deepEqual(await tools.sessions(10), [])

      const roomId = 14
      const messages = Array.from({ length: 1100 }, (_, i) => said(`s${i}`, roomId, '测试'))
      tools.append([{ roomId, events: messages }])
      const old = tools.sessions(roomId)
      tools.clear(roomId)
      tools.append([{ roomId, events: [said('s1100', roomId, '清空后到达')] }])
      const recent = await tools.sessions(roomId)
      assert.equal(recent[0].danmaku, 1)
      assert.equal((await old)[0].danmaku, messages.length, 'a scan already started finishes on its original WAL snapshot')
      const afterClear = scans
      assert.deepEqual(await tools.sessions(roomId), recent)
      assert.equal(scans, afterClear, 'an older scan must not replace the newer cached result')
    } finally { DatabaseSync.prototype.prepare = prepare }
    // Clearing a room also clears what can be found.
    assert.deepEqual(texts(tools.search({ text: '厉害' })), [])
    assert.deepEqual(texts(tools.search({ text: '草' })), ['另一个房间也说草'])
    tools.close()
    // Window paging: records stored after the join but older than the window are not skipped.
    store.append([{ roomId: 1, events: [event(300), event(301), event(302)] }])
    assert.equal(store.page(1, { before, windowIds: ['unsaved-a', 'e302', 'unsaved-b'] }).events.at(-1).id, 'e301',
      'the page starts before the oldest stored message of the window')
    assert.deepEqual(store.page(1, { before, windowIds: ['unsaved-a', 'unsaved-b'] }).events.slice(-3).map((e) => e.id), ['e300', 'e301', 'e302'],
      'an unsaved window reads from the newest stored record instead of jumping back to the join boundary')
    assert.equal(store.page(1, { before, windowIds: ['e0'] }).events.length, 0)
    assert.equal(store.page(2, { before: 1, windowIds: ['e300'] }).events[0].id, 'e999', 'window ids are scoped to the room')
    store.append([{roomId:4,events:[event(800,4),event(801,4)]}])
    assert.deepEqual(store.page(4,{before:1,windowIds:[...Array.from({length:6000},(_,i)=>`unsaved-${i}`),'e801']}).events.map(e=>e.id),['e800'],
      'a retained anchor beyond 5000 ids must still bound the first disk page')
    store.clear(4)
    const latest = store.rooms().find((r) => r.roomId === 1)
    assert.equal(latest.lastTs, event(302).ts, 'the storage list reads the newest payload of each room')
    assert.equal(latest.count, 209)
    store.clear(1)
    store.append([{ roomId: 1, events: Array.from({ length: 206 }, (_, i) => event(i)) }])
    store.clear(1)
    assert.deepEqual(store.rooms().map(r=>r.roomId),[2])
    assert.deepEqual(store.page(1, { before: store.boundary(1) }).events, [])
    assert.equal(store.page(2, { before: store.boundary(2) }).events.length, 1)
    assert.throws(() => store.page(0, { before: 1 }))
    assert.throws(() => store.page(1, { before: NaN }))
    const file = join(dir, 'settings.json')
    const settings = new SettingsStore(file)
    await settings.load()
    assert.equal(settings.get().checkUpdates, true)
    assert.equal(settings.get().saveDanmaku, false)
    await settings.update({ saveDanmaku: true })
    const reopened = new SettingsStore(file)
    await reopened.load()
    assert.equal(reopened.get().saveDanmaku, true, 'explicit saved choice overrides the new default')
    await reopened.update({ saveDanmaku: false })
    assert.equal(reopened.get().saveIntervalSeconds, 30)
    assert.equal(reopened.get().liveMessageLimit, 5000)
    await reopened.update({ saveIntervalSeconds: 45 })
    assert.deepEqual(reopened.get(), { saveDanmaku: false, checkUpdates: true, blockLotteryDanmaku: true, saveIntervalSeconds: 45, liveReminders, dynamicReminders, liveMessageLimit: 5000 })
    await Promise.all([reopened.update({ saveDanmaku: true }), reopened.update({ saveIntervalSeconds: 60 })])
    assert.deepEqual(reopened.get(), { saveDanmaku: true, checkUpdates: true, blockLotteryDanmaku: true, saveIntervalSeconds: 60, liveReminders, dynamicReminders, liveMessageLimit: 5000 })
    for (const saveIntervalSeconds of [0, 1.5, 301, '60']) await assert.rejects(reopened.update({ saveIntervalSeconds }))
    writeFileSync(file, JSON.stringify({ saveDanmaku: false }))
    const legacy = new SettingsStore(file); await legacy.load()
    assert.deepEqual(legacy.get(), { saveDanmaku: false, checkUpdates: true, blockLotteryDanmaku: true, saveIntervalSeconds: 30, liveReminders, dynamicReminders, liveMessageLimit: 5000 })
    await legacy.update({ checkUpdates: false })
    const customReminders = { ...liveReminders, system: true, pollSeconds: 120 }
    await legacy.update({ liveReminders: customReminders })
    customReminders.pollSeconds = 10
    const notificationReload = new SettingsStore(file); await notificationReload.load()
    assert.equal(notificationReload.get().checkUpdates, false, 'keep an explicit opt-out across unrelated writes and restarts')
    assert.deepEqual(notificationReload.get().liveReminders, { ...liveReminders, system: true, pollSeconds: 120 })
    const copy = notificationReload.get(); copy.liveReminders.enabled = false
    assert.equal(notificationReload.get().liveReminders.enabled, true)
    for (const pollSeconds of [0, 29, 301, 60.1, '60']) await assert.rejects(legacy.update({ liveReminders: { ...liveReminders, pollSeconds } }))
    await assert.rejects(legacy.update({ liveReminders: { ...liveReminders, enabled: 'true' } }))
    await assert.rejects(reopened.update({ saveDanmaku: 'true' }))
    // Dynamics reminders: nested kinds are copied in and out, bad shapes are refused.
    const customDynamics = { ...dynamicReminders, enabled: true, pollSeconds: 300, kinds: { ...dynamicReminders.kinds, forward: true } }
    await legacy.update({ dynamicReminders: customDynamics })
    customDynamics.kinds.video = false
    const dynamicsReload = new SettingsStore(file); await dynamicsReload.load()
    assert.deepEqual(dynamicsReload.get().dynamicReminders, { ...dynamicReminders, enabled: true, pollSeconds: 300, kinds: { ...dynamicReminders.kinds, forward: true } })
    const dynamicsCopy = dynamicsReload.get(); dynamicsCopy.dynamicReminders.kinds.draw = false
    assert.equal(dynamicsReload.get().dynamicReminders.kinds.draw, true)
    for (const pollSeconds of [59, 601, 120.5]) await assert.rejects(legacy.update({ dynamicReminders: { ...dynamicReminders, pollSeconds } }))
    await assert.rejects(legacy.update({ dynamicReminders: { ...dynamicReminders, kinds: { video: true } } }))
    await legacy.update({ dynamicReminders })
    await legacy.update({liveMessageLimit: 50000})
    const cacheReload = new SettingsStore(file); await cacheReload.load()
    assert.equal(cacheReload.get().liveMessageLimit, 50000)
    await cacheReload.update({liveMessageLimit: 100})
    for (const liveMessageLimit of [0,99,50001,100.5,'5000']) await assert.rejects(cacheReload.update({liveMessageLimit}))
    assert.equal(cacheReload.get().liveMessageLimit,100)
    await cacheReload.update({ playbackMode: 'multi-mix' })
    const playbackReload = new SettingsStore(file); await playbackReload.load()
    assert.equal(playbackReload.get().playbackMode, 'multi-mix')
    await playbackReload.update({ playbackLimit: 6 })
    const limitReload = new SettingsStore(file); await limitReload.load()
    assert.equal(limitReload.get().playbackLimit, 6)
    await limitReload.update({ playbackLimit: null })
    const unlimitedReload = new SettingsStore(file); await unlimitedReload.load()
    assert.equal(unlimitedReload.get().playbackLimit, null)
    await assert.rejects(unlimitedReload.update({ playbackLimit: 0 }))
    await assert.rejects(playbackReload.update({ playbackMode: 'invalid' }))
    // Exercise the real V8 call-argument ceiling with individual queued batches.
    let rejectWrite, written = 0
    const errors = []
    const flaky = { append: () => new Promise((_, reject) => { rejectWrite = reject }) }
    const buffered = new BufferedArchive(flaky, error => errors.push(error))
    buffered.enqueue([{ roomId: 1, events: [event(0)] }])
    const firstWrite = buffered.flush()
    for (let i = 1; i <= MAX_PENDING; i++) buffered.enqueue([{ roomId: 1, events: [event(i)] }])
    rejectWrite(Error('disk full')); await assert.rejects(firstWrite, /disk full/)
    const backlog = buffered.flush()
    rejectWrite(Error('disk full')); await assert.rejects(backlog, /disk full/)
    assert.equal(errors.length, 1)
    assert.ok(errors[0] instanceof ArchiveOverflowError)
    assert.equal(errors[0].dropped, 1)
    flaky.append = async batches => {
      for (const batch of batches) for (const saved of batch.events) assert.equal(saved.id, 'e' + ++written)
    }
    await buffered.sync()
    assert.equal(written, MAX_PENDING)

    const backgroundFile = join(dir, 'background.sqlite')
    background = new BufferedArchive(new ArchiveClient(backgroundFile, join(built, 'main/archive-worker.js')))
    background.configure(30)
    background.enqueue([{ roomId: 1, events: Array.from({length:5000},(_,i)=>event(i)) }])
    await new Promise(resolve => setTimeout(resolve,10))
    assert.equal(existsSync(backgroundFile), false, 'incoming batches must stay buffered before the save interval')
    let ticks = 0
    const heartbeat = setInterval(() => ticks++, 1)
    await background.close(); background = null
    clearInterval(heartbeat)
    assert.ok(ticks > 0, 'the main event loop must remain available during worker writes')
    const check = new ArchiveStore(backgroundFile)
    assert.equal(check.boundary(1), 5001, 'normal close must flush every queued record')
    check.close()
    background = new BufferedArchive(new ArchiveClient(backgroundFile, join(built, 'main/archive-worker.js')))
    background.enqueue([{roomId:1,events:[event(6000)]}])
    await background.remember(1,'后台记录')
    assert.equal((await background.rooms())[0].count,5001,'listing storage must include buffered records')
    assert.equal((await background.rooms())[0].name,'后台记录')
    const pendingPage = await background.page(1,{before:1,beforeId:'e100'})
    assert.equal(pendingPage.events.at(-1).id,'e99')
    await background.clear(1)
    assert.deepEqual(await background.rooms(),[])
    assert.deepEqual((await background.page(1,{before:10000})).events,[])
    await background.close(); background = null
    // A forced stop (used when shutdown saving times out) rejects outstanding requests instead of hanging.
    const forced = new ArchiveClient(backgroundFile, join(built, 'main/archive-worker.js'))
    await forced.boundary(1)
    const outstanding = assert.rejects(forced.append([{ roomId: 1, events: Array.from({length:2000},(_,i)=>event(7000+i)) }]), /已关闭/)
    await forced.terminate()
    await outstanding
    assert.equal(await forced.boundary(1) > 0, true, 'a later request starts a fresh worker')
    await forced.close()
    await forced.terminate()
    // Windows session end (session-end.ts): the main thread waits, blocked, while a worker that was not even started yet
    // writes everything waiting in one go. Nothing on the main thread's event loop may be needed for that.
    const endingFile = join(dir, 'session-end.sqlite'), ending = new BufferedArchive(new ArchiveClient(endingFile, join(built, 'main/archive-worker.js')))
    ending.configure(300)
    ending.enqueue([{ roomId: 3, events: Array.from({ length: 1200 }, (_, i) => event(i, 3)) }])
    assert.equal(ending.saveNow(10_000), 'saved')
    assert.equal(ending.saveNow(10_000), 'none', 'nothing is left to hand over')
    const ended = new ArchiveStore(endingFile)
    assert.equal(ended.boundary(3), 1201, 'the blocked save wrote every waiting record')
    ended.close()
    await ending.close()
    let available = true
    const crypto = { isAsyncEncryptionAvailable: async () => available,
      encryptStringAsync: async text => Buffer.from('test-encrypted:' + Buffer.from(text).toString('base64')),
      decryptStringAsync: async bytes => { const s = bytes.toString(); if (!s.startsWith('test-encrypted:')) throw Error('legacy'); return { result: Buffer.from(s.slice(15), 'base64').toString(), shouldReEncrypt: false } } }
    const sessionFile = join(dir, 'session.bin'), jar = new CookieJar(sessionFile, crypto)
    jar.set('SESSDATA', 'fixture-session'); await jar.save()
    assert.equal(jar.storageStatus().mode, 'encrypted')
    const readback = new CookieJar(sessionFile, crypto); await readback.load(); assert.equal(readback.get('SESSDATA'), 'fixture-session')
    const unreadable = new CookieJar(sessionFile, { ...crypto, decryptStringAsync: async () => { throw Error('keychain denied') } })
    await unreadable.load()
    assert.equal(unreadable.storageStatus().mode, 'error')
    unreadable.set('buvid3', 'guest-device')
    const encryptedLogin = readFileSync(sessionFile)
    await unreadable.save()
    assert.deepEqual(readFileSync(sessionFile), encryptedLogin, 'guest activity preserves unreadable encrypted login')
    unreadable.set('SESSDATA', 'replacement-session')
    await unreadable.save()
    const replacement = new CookieJar(sessionFile, crypto); await replacement.load()
    assert.equal(replacement.get('SESSDATA'), 'replacement-session')
    available = false; await readback.clearLogin(); assert.equal(existsSync(sessionFile), false, 'unavailable encryption must not leave a previous login on disk')
    writeFileSync(sessionFile, JSON.stringify({ cookies: { SESSDATA: 'legacy-fixture' } }))
    const legacyJar = new CookieJar(sessionFile, crypto); await legacyJar.load()
    assert.equal(legacyJar.get('SESSDATA'), 'legacy-fixture'); assert.equal(legacyJar.storageStatus().mode, 'memory'); assert.equal(existsSync(sessionFile), false, 'verified legacy plaintext is removed, credentials remain in memory')
    console.log('PASS: SQLite history, background worker writes without blocking main, queued shutdown flush, settings interval validation/persistence and legacy migration.')
  } finally { if (background) await background.close(); store.close() }
}
