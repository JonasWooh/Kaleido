// Explicit, offscreen hardware check. Only the test elements change routes. The fixture has a silent AAC track.
// No microphone, no change to system sound settings. Never copy the labels or browser ids into the report.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { until } = require('../support/ui.cjs')

module.exports = async ({ ui, views, roomConnections }) => {
  assert.equal(process.platform, 'darwin', 'Mac audio output check')
  const devices = JSON.parse(execFileSync('/usr/sbin/system_profiler', ['SPAudioDataType', '-json'], { encoding: 'utf8' }))
  const outputs = devices.SPAudioDataType.flatMap(group => group._items || []).filter(d => d.coreaudio_device_output > 0)
  const devicesByName = outputs.map(d => [d._name, d.coreaudio_device_transport.replace('coreaudio_device_type_', '')])
  const steps = await ui.evaluate(`(async()=>{
    const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audiooutput')
    const names=${JSON.stringify(devicesByName)}
    window.testOutputs=[]
    for (const d of devices) {
      if (!d.deviceId || d.deviceId==='default') continue
      const keys=names.filter(([name])=>d.label===name || d.label.startsWith(name+' ('))
      if (keys.length===1 && ['usb','bluetooth','builtin','displayport'].includes(keys[0][1])) testOutputs.push([keys[0][1],d.deviceId])
    }
    // The empty id returns these elements to the current system route.
    // It is not another physical device.
    testOutputs.push(['default',''])
    return testOutputs.map(([type],i)=>({type,i}))
  })()`)
  console.log('Mac audio routes visible to the test page:', steps.map(s => s.type))
  assert.ok(steps.filter(s => s.type !== 'default').length > 1, 'at least two accessible devices are needed for the hardware check')

  await ui.fill('.join-form input', '202')
  await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait('document.querySelector(\'.room-slot[data-room-id="202"] .player-toggle\')')
  await ui.click('.room-slot[data-room-id="202"] .player-toggle')
  await until(() => views.uiState(202)?.phase === 'playing', 'second stream')
  await ui.evaluate(`(()=>{
    window.testVideos=[201,202].map(id=>document.querySelector('.player-source[data-room-id="'+id+'"] video'))
    window.soundEvents=[]
    window.secondaryStarts=0
    testVideos[1].addEventListener('play',()=>{window.secondaryStarts++})
    for(const [i,video] of testVideos.entries()) video.addEventListener('volumechange',()=>soundEvents.push([i,video.muted]))
  })()`)
  await ui.wait('testVideos.every(v=>v && v.currentTime > 0) && !testVideos[0].muted && testVideos[1].muted')
  const count = () => [roomConnections.get(201), roomConnections.get(202)]
  const started = count()
  for (const state of ['playing', 'muted', 'paused']) {
    if (state === 'muted') {
      views.toggleMuteAll()
      await ui.wait('testVideos.every(v=>v.muted)')
    }
    if (state === 'paused') {
      await ui.evaluate('window.api.player.command({ roomId:202, action:"pause" })')
      await until(() => !views.canStream(202) && views.uiState(202)?.phase === 'paused', 'manual pause')
      await ui.wait('testVideos[1].paused')
    }
    await ui.evaluate('window.secondaryStarts=0;window.soundEvents=[];void 0')
    for (const { type, i } of steps) {
      const result = await ui.evaluate(`(async()=>{
        const id=testOutputs[${i}][1], start=performance.now()
        const time=testVideos.map(v=>v.currentTime)
        await Promise.all(testVideos.map(v=>v.setSinkId(id)))
        return {routes:testVideos.every(v=>v.sinkId===id),ms:Math.round(performance.now()-start),time}
      })()`)
      assert.ok(result.routes, 'both elements switched')
      await ui.wait(`testVideos[0].currentTime > ${result.time[0]} + 0.35 && !testVideos[0].paused`)
      const secondPaused = state === 'paused'
      if (!secondPaused) await ui.wait(`testVideos[1].currentTime > ${result.time[1]} + 0.35 && !testVideos[1].paused`)
      assert.equal(await ui.evaluate('testVideos[1].paused'), secondPaused)
      assert.equal(views.canStream(202), !secondPaused)
      if (secondPaused) assert.equal(await ui.evaluate('window.secondaryStarts'), 0, 'no brief start on the paused room')
      assert.deepEqual(await ui.evaluate('testVideos.map(v=>v.muted)'), [state !== 'playing', true])
      assert.equal(await ui.evaluate('soundEvents.some(([i,muted])=>!muted && (i===1 || '+String(state !== 'playing')+'))'), false)
      if (state === 'muted') {
        // A route change need not pause. Also inject a direct interruption on the same sinks.
        await ui.evaluate('testVideos.forEach(v=>v.pause())')
        await ui.wait('testVideos.every(v=>!v.paused && v.muted)')
        assert.ok(await ui.evaluate('soundEvents.every(([, muted])=>muted)'))
      }
      assert.deepEqual(count(), started)
      console.log('Mac audio', state, type, 'setSinkId', result.ms + ' ms', 'no new connection or unwanted unmute')
    }
  }
  views.toggleMuteAll()
  await ui.wait('!testVideos[0].muted && testVideos[1].paused && testVideos[1].muted')
  assert.deepEqual(count(), started)
}
