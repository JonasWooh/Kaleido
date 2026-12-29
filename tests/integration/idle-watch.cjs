// Opt-in background baseline. No room open during the idle interval, no live services.
const assert = require('node:assert/strict')
const { appendFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const seconds = exports.seconds = Number(process.env.KALEIDO_IDLE_SECONDS ?? 60)
assert(Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= 86400)
exports.run = async ({ win, ui, join: enter, data, assertClean }) => {
  const { app } = require('electron')
  const root = process.env.KALEIDO_UI_SHOTS || join(process.cwd(), 'test-results', 'idle-watch')
  mkdirSync(root, { recursive: true })
  const wire = win.webContents.debugger
  wire.attach()
  const ask = method => wire.sendCommand(method)
  const cycle = async () => {
    const start = performance.now()
    await enter(456)
    await ui.settled('.room-slot')
    const shownMs = performance.now() - start
    await ui.click('.room-slot [aria-label=关闭直播间]')
    await ui.wait('!document.querySelector(".room-slot")')
    await ui.frames()
    assert.equal(data.rooms.size, 0)
    return { shownMs, cycleMs: performance.now() - start }
  }
  let began
  const sample = async (stage, interaction) => {
    const heap = (await ask('Runtime.getHeapUsage')).usedSize
    await ask('HeapProfiler.collectGarbage')
    const { usedSize, embedderHeapUsedSize } = await ask('Runtime.getHeapUsage')
    const { Nodes, Documents, JSEventListeners, TaskDuration, ScriptDuration } =
      Object.fromEntries((await ask('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
    const elapsed = performance.now() - began
    const videos = await ui.evaluate('document.querySelectorAll("video").length')
    const processes = app.getAppMetrics().map(m => [m.type, m.memory.workingSetSize, m.cpu.percentCPUUsage])
    const handles = process.getActiveResourcesInfo().sort()
    const sample = { at: new Date(), stage, elapsed, seconds, heap, usedSize, embedderHeapUsedSize, Nodes, Documents, JSEventListeners,
      TaskDuration, ScriptDuration, videos, main: process.memoryUsage(), handles, processes, interaction }
    appendFileSync(join(root, 'samples.jsonl'), JSON.stringify(sample) + '\n')
    assertClean()
    assert.equal(data.rooms.size, 0)
    assert.equal(videos, 0)
  }
  try {
    await ask('Performance.enable')
    await cycle()
    const ready = await cycle()
    began = performance.now()
    await sample('ready', ready)
    const end = began + seconds * 1000
    for (let due = began + 600000; due < end; due += 600000) {
      await delay(Math.max(0, due - performance.now()))
      await sample('idle')
    }
    await delay(Math.max(0, end - performance.now()))
    await sample('end')
    await sample('resumed', await cycle())
  } finally { wire.detach() }
}
