import { expect, test } from 'bun:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RiskPlannerService } from '../src/main/risk-planner'
import { DEFAULT_RISK_DICTIONARY, normalizeDictionary } from '../src/shared/textPlan'

// Answers what it was sent: whether the dictionary came along, or only the note that it is the same one.
// The service unrefs its worker. Bun on macOS does not wake for an unref'd worker's message while `expect().rejects`
// waits on the promise (it does on Windows), so a refusal is awaited as a value here.
const refusal = (run: Promise<unknown>): Promise<string> => run.then(() => 'answered', (error: Error) => error.message)

const ECHO_WORKER = `const { parentPort } = require('node:worker_threads')
parentPort.on('message', message => {
  if (message.text === 'fail') { parentPort.postMessage({ id: message.id, ok: false, error: 'refused' }); return }
  parentPort.postMessage({ id: message.id, ok: true, data: { carried: message.dictionary !== undefined, same: message.sameDictionary === true } })
})`

test('an unchanged dictionary goes to the worker once; a new one, a plain object or an error sends it again', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'kaleido-risk-planner-')), 'echo-worker.cjs')
  await writeFile(file, ECHO_WORKER)
  const planner = new RiskPlannerService(file)
  const first = normalizeDictionary({ ...DEFAULT_RISK_DICTIONARY, words: ['坏词'] })
  const sent = async (run: Promise<unknown>) => run as Promise<{ carried: boolean; same: boolean }>
  try {
    expect(await sent(planner.plan('一', 20, first))).toEqual({ carried: true, same: false })
    expect(await sent(planner.mask('二', first))).toEqual({ carried: false, same: true })
    expect(await sent(planner.preview('三', 20, first, 'repeat'))).toEqual({ carried: false, same: true })
    // A saved change is another object.
    const second = normalizeDictionary({ ...DEFAULT_RISK_DICTIONARY, words: ['别的词'] })
    expect(await sent(planner.mask('四', second))).toEqual({ carried: true, same: false })
    expect(await sent(planner.mask('五', second))).toEqual({ carried: false, same: true })
    // One that is not frozen could have changed in place: always sent.
    const plain = { ...DEFAULT_RISK_DICTIONARY, words: ['坏词'] }
    expect(await sent(planner.mask('六', plain))).toEqual({ carried: true, same: false })
    expect(await sent(planner.mask('七', plain))).toEqual({ carried: true, same: false })
    // After an error the worker may not hold it.
    expect(await sent(planner.mask('八', first))).toEqual({ carried: true, same: false })
    expect(await refusal(planner.mask('fail', first))).toContain('refused')
    expect(await sent(planner.mask('九', first))).toEqual({ carried: true, same: false })
  } finally { planner.dispose() }
})

test('the real worker keeps the dictionary it was given and takes a new one when it changes', async () => {
  const planner = new RiskPlannerService(join(import.meta.dir, '../src/main/risk-worker.ts'))
  const custom = normalizeDictionary({ ...DEFAULT_RISK_DICTIONARY, words: ['坏词'] })
  const empty = normalizeDictionary({ ...DEFAULT_RISK_DICTIONARY })
  try {
    expect((await planner.mask('坏词', custom)).text).toBe('***')
    expect((await planner.mask('坏词', custom)).text).toBe('***')
    expect((await planner.plan('坏词', 20, custom)).chunks).toEqual(['***'])
    expect((await planner.mask('坏词', empty)).text).toBe('坏词')
    expect((await planner.mask('坏词', custom)).text).toBe('***')
    // A dictionary the worker refuses leaves nothing behind: the next request carries its own again.
    expect(await refusal(planner.mask('坏词', { ...DEFAULT_RISK_DICTIONARY, words: ['***'] }))).toContain('词条')
    expect((await planner.mask('坏词', custom)).text).toBe('***')
  } finally { planner.dispose() }
})
