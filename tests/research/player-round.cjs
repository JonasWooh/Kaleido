const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
// Every room's player is in the main page (since 2026-12-18 the only way): its `<video>` is read there.
const video = id => `document.querySelector('.player-source[data-room-id="${id}"] video')`
module.exports = async ({ ui, views, roundSources }) => {
  const samples = []
  const sampleRoom = async id => {
    const source = roundSources.get(id)
    const sample = await ui.evaluate(`(()=>{const v=${video(id)};return {time:v.currentTime,duration:v.duration,width:v.videoWidth,height:v.videoHeight,rate:v.playbackRate,error:v.error?.code}})()`)
    const position = source.round.position + (Date.now() - source.round.syncedAt) / 1000
    assert.ok(sample.time > 0 && Math.abs(sample.time - position) < 8, `startup round progress ${id}: ${sample.time} versus ${position}`)
    assert.equal(sample.rate,1); assert.equal(sample.error,undefined); assert.ok(sample.width > 0)
    assert.equal(views.uiState(id).round,true); assert.equal(views.uiState(id).buffer,undefined, 'live catch-up disabled for finite MP4')
    samples.push({roomId:id===201?24904525:1883944415,...sample,serverPosition:position})
  }
  // Measure each start immediately. Waiting for a second CDN before measuring the first mixes in later stalls.
  await sampleRoom(201)
  await ui.fill('.join-form input', '202'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait('document.querySelector(\'.room-slot[data-room-id="202"] .player-toggle\')')
  await ui.click('.room-slot[data-room-id="202"] .player-toggle')
  const deadline=Date.now()+110000
  while(views.uiState(202)?.phase!=='playing' && Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100))
  assert.equal(views.uiState(202)?.phase,'playing',JSON.stringify(views.uiState(202)))
  await sampleRoom(202)
  await ui.evaluate(`window.__roundVideo=${video(201)};void 0`)
  const before=roundSources.get(201)
  await ui.click('.room-slot[data-room-id="201"] [aria-label=刷新直播间连接]')
  const refreshed=Date.now()+110000
  while((roundSources.get(201)===before || views.uiState(201)?.phase!=='playing') && Date.now()<refreshed)await new Promise(resolve=>setTimeout(resolve,100))
  assert.notEqual(roundSources.get(201),before,'refresh really reloads the source')
  assert.equal(views.uiState(201)?.phase,'playing')
  assert.equal(await ui.evaluate(`${video(201)}===window.__roundVideo`),true,'refresh keeps the same player')
  writeFileSync(join(__dirname,'../../test-results/player-research/round-public.json'),JSON.stringify({at:new Date().toISOString(),samples,limits:'Anonymous public API and actual native MP4 playback, no saved login session, signed CDN URLs excluded. End-of-item transition is covered with a local short clip separately.'},null,2))
  console.log('PASS public round-play',JSON.stringify(samples))
}
