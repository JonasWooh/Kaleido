const assert = require('node:assert/strict')
const { join } = require('node:path')
module.exports = async ({ built }) => {
  const { RiskPlannerService } = require(join(built, 'main/risk-planner.js'))
  const planner = new RiskPlannerService(join(built, 'main/risk-worker.js'))
  const dictionary = { enabled: true, words: [], disabled: [], allow: [] }
  let heartbeat, ticks = 0
  try {
    assert.equal(planner.started, false)
    const neutral = '美国 法国 assistant analysis 尼伯龙根'
    assert.equal((await planner.mask(neutral, dictionary)).text, neutral)
    assert.equal((await planner.stats()).loaded, false, 'default mode never loads broad vocabularies')
    const preview = await planner.preview('刷单返利', 20, dictionary, 'repeat')
    assert.deepEqual(preview.chunks, ['***'])
    assert.deepEqual(preview.matches, [{ original: '刷单返利', word: '刷单返利', sources: ['core'] }])
    const external = { ...dictionary, sources: ['houbb', 'konsheng'] }
    heartbeat = setInterval(() => ticks++, 1)
    assert.equal((await planner.mask('赌博', external)).text, '***')
    clearInterval(heartbeat)
    assert.ok(ticks > 0, 'dictionary loading leaves the Electron main loop responsive')
    const first = await planner.stats()
    await planner.mask('今天阳光很好。', external)
    assert.equal((await planner.stats()).builds, first.builds, 'reuse the compiled dictionary')
  } finally { clearInterval(heartbeat); planner.dispose() }
}
