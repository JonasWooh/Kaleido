// Tests the ledger on the actual Electron/Node SQLite runtime, using a throwaway directory.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { SqliteLedgerDb } = require('../test-results/ledger-test/ledger-db.js')
const { LedgerService, INTERRUPTED_MESSAGE } = require('../test-results/ledger-test/ledger.js')

const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '', liveStatus: 1 }
const quote = (patch = {}) => ({ id: 'q', expiresAt: 0, uid: 1, room, source: 'superchat', description: '醒目留言 SC · ¥30', quantity: 1,
  totalGold: 30000, unitGold: 30000, requiresAmountInput: false, sessionSpentGold: 0, unsettledGold: 0, wallet: { gold: 50000 },
  text: '中文, "引号"\n换行', ...patch })

app.whenReady().then(() => {
  const dir = mkdtempSync(join(tmpdir(), 'laplace-ledger-test-'))
  const file = join(dir, 'ledger.sqlite')
  let code = 0
  let open = []
  const make = () => {
    const db = new SqliteLedgerDb(file)
    open.push(db)
    let n = 0
    let now = Date.UTC(2026, 9, 30, 12)
    return new LedgerService({ db, publish: () => {}, now: () => now++, id: () => `${Date.now()}-${++n}` })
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
    ledger.clear()
    ledger.close()
    ledger = make()
    assert.equal(ledger.snapshot().entries.length, 0)
    assert.equal(ledger.snapshot().preferences.monthlyReminderGold, 500000, 'clearing keeps the settings')
    ledger.close()
    console.log('PASS: SQLite ledger persistence, crash recovery to 待核实, verdicts, preferences and clearing.')
  } catch (error) { code = 1; console.error(error) }
  finally { for (const db of open) db.close(); rmSync(dir, { recursive: true, force: true }); app.exit(code) }
})
