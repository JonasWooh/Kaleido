// Limits the scenarios check against, read from the source, so a changed value does not need the tests rewritten.
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

function constant(file, name) {
  const source = readFileSync(join(__dirname, '../..', file), 'utf8')
  const match = new RegExp(`export const ${name} = ([\\d_]+)`).exec(source)
  if (!match) throw new Error(`${name} not found in ${file}`)
  return Number(match[1].replaceAll('_', ''))
}

/** Rows a column renders while it follows the latest message. */
const LIVE_RENDER_LIMIT = constant('src/shared/messageMemory.ts', 'LIVE_RENDER_LIMIT')
/** Messages a room kept only for the monitor wall holds. */
const WALL_ONLY_MESSAGE_LIMIT = constant('src/shared/messageMemory.ts', 'WALL_ONLY_MESSAGE_LIMIT')
/** Rows per chunk of a column's list. */
const CHUNK_ROWS = constant('src/renderer/src/MessageRows.tsx', 'CHUNK_ROWS')

module.exports = { constant, LIVE_RENDER_LIMIT, WALL_ONLY_MESSAGE_LIMIT, CHUNK_ROWS }
