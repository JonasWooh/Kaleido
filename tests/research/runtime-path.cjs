const { readFileSync, existsSync } = require('node:fs')
const { resolve } = require('node:path')
module.exports = () => {
  if (process.env.KALEIDO_RESEARCH_ELECTRON) return process.env.KALEIDO_RESEARCH_ELECTRON
  const file = resolve(__dirname, '../../test-results/adoption-validation/runtime.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).executable : require('electron')
}
