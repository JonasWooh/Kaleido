// Tests the ledger on the actual Electron/Node SQLite runtime, using a throwaway directory.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '', liveStatus: 1 }
const quote = (patch = {}) => ({ id: 'q', expiresAt: 0, uid: 1, room, source: 'superchat', description: '醒目留言 SC · ¥30', quantity: 1,
  totalGold: 30000, unitGold: 30000, requiresAmountInput: false, sessionSpentGold: 0, unsettledGold: 0, wallet: { gold: 50000 },
  text: '中文, "引号"\n换行', ...patch })

module.exports = async ({ dir, built }) => {
const { SqliteLedgerDb } = require(join(built, 'main/ledger-db.js'))
const { LedgerService, INTERRUPTED_MESSAGE } = require(join(built, 'main/ledger.js'))
  const file = join(dir, 'ledger.sqlite')
  let uid = 1
  let n = 0
  let open = []
  const make = () => {
    const db = new SqliteLedgerDb(file)
    open.push(db)
    let now = Date.UTC(2026, 9, 30, 12)
    return new LedgerService({ db, getUid: () => uid, publish: () => {}, now: () => now++, id: () => `test-${++n}` })
  }
  try {
    let ledger = make()
    const settled = ledger.begin(quote(), 'manual')
    ledger.settle(settled, { state: 'accepted', message: '已派发', orderId: 'o-1' })
    ledger.balance(settled, 20000)
    // Simulates quitting (or crashing) while the POST is in flight: the row stays `submitting` on disk.
    const inFlight = ledger.begin(quote({ totalGold: 50000, text: undefined }), 'reservation')
    ledger.setPreferences({ monthlyReminderGold: 500000 })
    ledger.close()

    ledger = make()
    const snapshot = ledger.snapshot()
    assert.equal(snapshot.entries.length, 2)
    assert.deepEqual(snapshot.preferences, { enabled: true, monthlyReminderGold: 500000 })
    const done = snapshot.entries.find((e) => e.id === settled)
    assert.equal(done.state, 'accepted')
    assert.equal(done.orderId, 'o-1')
    assert.equal(done.balanceAfter, 20000)
    assert.equal(done.text, '中文, "引号"\n换行', 'text round-trips exactly')
    const recovered = snapshot.entries.find((e) => e.id === inFlight)
    assert.equal(recovered.state, 'unknown', 'an interrupted payment is reopened as 待核实')
    assert.equal(recovered.message, INTERRUPTED_MESSAGE)
    assert.equal(recovered.origin, 'reservation')
    assert.ok(snapshot.entries[0].at >= snapshot.entries[1].at, 'newest first')
    assert.deepEqual(ledger.month(1), { spentGold: 30000, reminderGold: 500000 })
    ledger.mark(inFlight, 'charged', '网页订单里有')
    ledger.close()

    ledger = make()
    assert.equal(ledger.snapshot().entries.find((e) => e.id === inFlight).verdict, 'charged', 'the recovery write does not undo later marks')
    assert.equal(ledger.month(1).spentGold, 80000)
    uid = 2
    assert.equal(ledger.snapshot().entries.length, 0)
    const other = ledger.begin(quote({ uid, text: '另一个账号' }), 'manual')
    ledger.settle(other, { state: 'accepted', message: 'ok' })
    uid = 1
    ledger.clear(uid)
    ledger.close()
    ledger = make()
    assert.equal(ledger.snapshot().entries.length, 0)
    assert.equal(ledger.snapshot().preferences.monthlyReminderGold, 500000, 'clearing keeps the settings')
    uid = 2
    assert.deepEqual(ledger.snapshot().entries.map(e => e.text), ['另一个账号'], 'clearing keeps other accounts on disk')
    ledger.close()
    uid = 1
    const { DatabaseSync } = require('node:sqlite')
    const damaged = new DatabaseSync(file)
    damaged.prepare("UPDATE meta SET value = ? WHERE key = 'preferences'").run('{"enabled":fa')
    damaged.close()
    for (const useWorker of [true, false]) {
      ledger = make()
      if (useWorker) await ledger.requireReady()
      assert.equal(ledger.snapshot().preferences.enabled, false, 'bad JSON must differ from a new installation')
      assert.equal(ledger.begin(quote(), 'manual'), undefined)
      assert.equal(ledger.month(1), undefined)
      ledger.close()
    }
    const largeFile = join(dir, 'large.sqlite')
    const seed = new SqliteLedgerDb(largeFile); seed.put({ ...done, id: 'seed' }); seed.close()
    const raw = new DatabaseSync(largeFile)
    raw.exec('BEGIN'); const insert = raw.prepare('INSERT INTO entries(id,at,payload) VALUES (?,?,?)')
    for (let i=0;i<5000;i++) { const e={...done,id:'bulk-'+i,at:done.at-i}; insert.run(e.id,e.at,JSON.stringify(e)) }
    raw.exec('COMMIT'); raw.close()
    const updates=[]; const asyncLedger = new LedgerService({db:new SqliteLedgerDb(largeFile),getUid:()=>uid,publish:()=>assert.fail('full snapshot should not be pushed'),publishUpdate:u=>updates.push(u)})
    let ticks=0; const beat=setInterval(()=>ticks++,1)
    await asyncLedger.ready(); clearInterval(beat)
    assert.ok(ticks>0,'worker initial read leaves main event loop responsive'); assert.equal(asyncLedger.snapshot().entries.length,5001)
    const added=asyncLedger.begin(quote(),'manual'); asyncLedger.settle(added,{state:'accepted',message:'ok'}); asyncLedger.balance(added,123)
    assert.deepEqual(updates.map(u=>u.entries.length),[1,1,1]); assert.ok(updates[2].revision>updates[0].revision)
    asyncLedger.close()
    console.log('PASS: SQLite ledger persistence, crash recovery to 待核实, verdicts, preferences and clearing.')
  } finally { for (const db of open) db.close() }
}
