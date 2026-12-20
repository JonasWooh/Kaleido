// Design previews, on request only: KALEIDO_UI_SHOTS=<folder> writes a PNG of the page where a scenario asks for one.
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
module.exports = async (ui, name) => {
  mkdirSync(process.env.KALEIDO_UI_SHOTS, { recursive: true })
  await delay(350)
  writeFileSync(join(process.env.KALEIDO_UI_SHOTS, name + '.png'), (await ui.capture(undefined, `in the picture ${name}`)).toPNG())
}
