// 回到最新 while the room is recorded, end to end on the real player (mpegts.js through the real StreamProxy, decoding the
// local fixture): the picture starts at once from the recording's own connection, held in memory (src/main/live-tap.ts),
// and goes over to a connection of its own behind it (src/main/live-stitch.ts). Every connection numbers its tags from
// its own first picture, as Bilibili's do, so the two are lined up only by the bytes of a frame both sent. The player's
// own connection is made slow by holding its request; the recorder's is never held. Which frame is on screen is read
// from the picture itself (the fixture's barcode), so a frame left out or shown twice at the hand-over is seen whatever
// the times say. KALEIDO_SHIFTLIVE_DUMP=<file>: every frame read, the element's events, the connections and the starts
// from the tap are written there, for a look at a run.
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { until } = require('../support/ui.cjs')

/** Pictures in the fixture's loop (eight seconds at 25 a second, integration.cjs); the numbers go round after this. */
const LOOP = 200
/** Longer than any wait between two frames of a picture that plays (25 a second; 70 ms at most here, at its start). */
const STILL_MS = 200

// In the page, on the room's video: one sample per presented frame, [frame number or -1 when unreadable, source,
// presentation time, media time, frames dropped so far, 1 when the player shows the element (it hides it until its
// phase is playing)], and the element's events, [type, source, time]. The element stays when the picture goes from the
// recording to live, its source does not: sources are numbered, and the reader is armed again on each new one (a
// callback of the old arming stops itself, so each frame is read once).
const READER = `(()=>{
  const video=document.querySelector('.player-source video'),canvas=document.createElement('canvas')
  canvas.width=16;canvas.height=1
  const context=canvas.getContext('2d',{willReadFrequently:true}),state=window.__frames={frames:[],events:[],sources:[]}
  const source=()=>{const at=state.sources.indexOf(video.src);return at<0?state.sources.push(video.src)-1:at}
  let generation=0
  const arm=()=>{
    const mine=++generation
    const read=(_now,meta)=>{
      if(mine!==generation)return
      const strip=Math.round(video.videoHeight/9)
      context.drawImage(video,0,Math.round(strip*0.25),video.videoWidth,Math.round(strip*0.5),0,0,16,1)
      const data=context.getImageData(0,0,16,1).data
      let low=0,high=0,clean=true
      for(let k=0;k<16;k++){
        const luma=(data[k*4]*299+data[k*4+1]*587+data[k*4+2]*114)/1000
        if(luma>80&&luma<176)clean=false
        if(luma>=128){if(k<8)low|=1<<k;else high|=1<<(k-8)}
      }
      state.frames.push([clean&&(low^high)===255&&low<${LOOP}?low:-1,source(),meta.presentationTime,meta.mediaTime,video.getVideoPlaybackQuality().droppedVideoFrames,video.style.visibility==='hidden'?0:1])
      video.requestVideoFrameCallback(read)
    }
    video.requestVideoFrameCallback(read)
  }
  for(const type of ['loadstart','waiting','seeking','playing'])video.addEventListener(type,()=>{state.events.push([type,source(),performance.now()]);if(type==='loadstart')arm()})
  arm()
})();void 0`

/**
 * Where the pictures shown do not follow each other. Each sample is one presented frame, so two readable numbers k
 * samples apart should differ by k: `extra` above 0 is pictures left out, below 0 pictures shown again.
 */
function breaks(frames) {
  const out = []
  let last = -1
  frames.forEach((frame, index) => {
    if (frame[0] < 0) return
    if (last >= 0) {
      const extra = (frame[0] - frames[last][0] - (index - last) + 2 * LOOP) % LOOP
      if (extra) out.push({ from: frames[last][0], to: frame[0], extra: extra > LOOP / 2 ? extra - LOOP : extra, dropped: frame[4] - frames[last][4] })
    }
    last = index
  })
  return out
}
const readable = frames => frames.filter(frame => frame[0] >= 0).length / Math.max(1, frames.length)
/** Frames whose media time is before the one shown just before them. */
const backwards = frames => frames.filter((frame, index) => index > 0 && frame[3] < frames[index - 1][3]).map(frame => frame[3])
/** `waiting` after `from`, unless within a second of a seek of the player's own (catching up). */
const waits = (events, from) => events.filter(([type, , at]) => type === 'waiting' && at > from && !events.some(([other, , when]) => other === 'seeking' && at >= when && at - when <= 1000))
/** Where the picture stood still: the frame shown before each wait of more than `STILL_MS`, and the wait. */
const stills = frames => frames.flatMap((frame, index) => index && frame[2] - frames[index - 1][2] > STILL_MS ? [{ after: frames[index - 1][0], ms: Math.round(frame[2] - frames[index - 1][2]), at: frames[index - 1][2] }] : [])

module.exports = () => {
  // Each connection to the room as it arrives: the recorder's by its user agent, the rest held `delayMs` first.
  const control = { delayMs: 0, requests: [] }
  const hook = (req, _response, roomId, answer) => {
    const recorder = req.headers['user-agent'] === 'fixture-recorder'
    const entry = { roomId, recorder, at: Date.now(), delayMs: recorder ? 0 : control.delayMs }
    control.requests.push(entry)
    if (!entry.delayMs) { entry.answeredAt = entry.at; return false }
    // A host slow to answer: it then sends from the keyframe current at that moment, as a CDN does.
    setTimeout(() => { entry.answeredAt = Date.now(); answer() }, entry.delayMs)
    return true
  }

  const run = async ({ ui, views, port, dir, built, shift, liveTap, proxy, proxyRequests, upstreamActive, encoded }) => {
    const { captureFlv } = require(join(built, 'main/recorder/capture.js')), { ShiftTape } = require(join(built, 'main/recorder/shift.js'))
    const { LiveTap } = require(join(built, 'main/live-tap.js'))
    const room = 201, video = 'document.querySelector(".player-source video")'
    const button = `.room-slot[data-room-id="${room}"] .variant-column .live-player-bar .shift-live`
    const state = () => views.uiState(room)
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    const command = (action, value, tape) => ui.evaluate(`window.api.player.command(${JSON.stringify({ roomId: room, action, value, tape })}).then(()=>true)`)
    const looking = () => state()?.shift && state().phase === 'playing' && !state().shift.jump
    const live = () => state() && !state().shift && state().phase === 'playing'
    const players = () => control.requests.filter(entry => entry.roomId === room && !entry.recorder)
    const kinds = since => (proxy.diagnostics(room)?.events ?? []).filter(event => event.at >= since).map(event => event.kind)
    const eventAt = (since, kind) => proxy.diagnostics(room)?.events.find(event => event.at >= since && event.kind === kind)?.at
    const newest = () => ui.evaluate('(()=>{const s=window.__frames,f=s.frames.at(-1);return f?{source:s.sources[f[1]],at:f[2]}:null})()')
    /** What the page saw from page time `from.at` on, from sources other than `from.src` (the one in use then). */
    const since = async from => {
      const seen = await ui.evaluate(`(()=>{const s=window.__frames;return {sources:s.sources,frames:s.frames.filter(f=>f[2]>=${from.at}),events:s.events.filter(e=>e[2]>=${from.at})}})()`)
      const fresh = [...new Set(seen.frames.filter(frame => seen.sources[frame[1]] !== from.src).map(frame => frame[1]))]
      return { fresh, frames: seen.frames.filter(frame => frame[1] === fresh[0]), events: seen.events.filter(event => event[1] === fresh[0]) }
    }
    /** Presses 回到最新 and notes, in the same task, when (page and wall clock) and which source was playing. */
    const back = async delayMs => {
      control.delayMs = delayMs
      const before = { requests: proxyRequests.get(room) ?? 0, asked: players().length }
      const click = await ui.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(button)});if(!el)return null;const at=performance.now(),epoch=Date.now(),src=${video}.src;el.click();return {at,epoch,src}})()`)
      assert.ok(click, 'the 回到最新 button is there while looking back')
      return { ...click, ...before }
    }
    const phases = []
    const sampler = setInterval(() => {
      const now = state()
      if (now && (phases.at(-1)?.phase !== now.phase || phases.at(-1)?.shift !== !!now.shift)) phases.push({ phase: now.phase, shift: !!now.shift, message: now.message, at: Date.now() })
    }, 50)
    /** The player stayed on: once live it never went back to loading or to an error. */
    const steady = from => {
      const after = phases.filter(entry => entry.at >= from)
      const playing = after.findIndex(entry => entry.phase === 'playing' && !entry.shift)
      return playing >= 0 && after.slice(playing).every(entry => entry.phase === 'playing' && !entry.shift)
    }
    // How the picture looks through each step is checked as it goes and told at the end, so that a picture that
    // stutters still has every later step measured.
    const problems = []
    const note = (ok, problem) => { if (!ok) problems.push(problem) }

    // The recording, as the recorder makes it: the room's own stream through the real capture, and a tap for each of
    // its FLV connections (recorder.ts), for the quality and codec the player is given.
    const qn = state()?.current
    assert.ok(qn > 0, 'the live picture has a quality')
    const tape = new ShiftTape(), closings = [], starts = []
    let tap, files = 0, recording
    const publish = () => shift.tell(tape.growing ? [{ roomId: room, name: '测试主播', phase: 'recording', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files }] : [],
      tape.pieces().length ? [{ roomId: room, tape: tape.id, pieces: tape.pieces(), growing: tape.growing, over: tape.offline }] : [])
    shift.source(id => id === room ? tape.source() : undefined)
    liveTap(id => id === room ? tap : undefined)
    const record = () => {
      const stop = new AbortController()
      tape.growing = true
      tap = new LiveTap(room, qn, undefined)
      // What each start from the tap was given: how far its keyframe is behind the newest picture or sound, and where the
      // keyframes in it are (ms after the first).
      const subscribe = tap.subscribe.bind(tap)
      tap.subscribe = (listener, lead) => {
        const start = subscribe(listener, lead), media = start?.tags.filter(item => (item.type === 8 || item.type === 9) && !item.config) ?? []
        if (start) starts.push({ at: Date.now(), leadMs: Math.max(...media.map(item => item.ts)) - start.tags[0].ts, keys: start.tags.filter(item => item.key).map(item => item.ts - start.tags[0].ts) })
        return start
      }
      const done = captureFlv([`http://127.0.0.1:${port}/live/${room}`], { fetch: (address, init) => fetch(address, init), userAgent: 'fixture-recorder', splitMs: 0,
        nextPath: extension => join(dir, `recording-${++files}.${extension}`), progress: publish, closing: closed => closings.push(closed.catch(error => error)),
        shift: tape.join('原画'), tap }, stop.signal).then(result => { tape.growing = false; publish(); return result })
      return { stop: () => { stop.abort(); return done } }
    }
    const length = () => tape.pieces().at(-1)?.to ?? 0

    try {
      await ui.evaluate(READER)
      await until(async () => (await newest())?.source, 'the live picture is read frame by frame')
      const origin = await ui.evaluate('performance.timeOrigin')

      // Control: nothing recorded, so a live start waits for the player's own connection, held 1.5 s here.
      control.delayMs = 1500
      await command('pause')
      await until(() => state()?.phase === 'paused', 'paused')
      const asked = players().length
      const play = await ui.evaluate(`(()=>{const at=performance.now(),epoch=Date.now(),src=${video}.src;window.api.player.command(${JSON.stringify({ roomId: room, action: 'play' })});return {at,epoch,src}})()`)
      await until(live, 'the live picture after the pause', 8000)
      await until(async () => (await since(play)).frames.some(frame => frame[5]), 'its first frame shown', 8000)
      const plainMs = Math.round((await since(play)).frames.find(frame => frame[5])[2] - play.at)
      assert.deepEqual(players().slice(asked).map(entry => entry.delayMs), [1500], 'one connection, held 1.5 s')
      assert.ok(plainMs >= 1500, `the first frame waits for its own connection, held 1.5 s: ${plainMs} ms`)

      // Recorded for twelve seconds, then looked back into three seconds behind the newest saved picture.
      recording = record()
      await until(() => length() >= 12_000, 'twelve seconds recorded', 25_000)
      assert.ok(tap.ready(Date.now()) && tap.held.keys >= 1, `the tap holds a keyframe to start from: ${JSON.stringify(tap.held)}`)
      await command('shift', length() - 3000, tape.id)
      await until(looking, 'the recording plays three seconds behind', 8000)
      await until(async () => (await newest())?.source === await ui.evaluate(`${video}.src`), 'frames of the recording are read')

      // 回到最新 with its own connection 1.5 s late: the picture comes from the recording's connection at once.
      const first = await back(1500)
      await until(live, 'live again', 8000)
      await until(async () => (await since(first)).frames.some(frame => frame[5]), 'the first live frame shown', 8000)
      const opening = (await since(first)).frames, shownFirst = opening.find(frame => frame[5])[2]
      const decodedMs = Math.round(opening[0][2] - first.at), tapMs = Math.round(shownFirst - first.at)
      assert.ok(tapMs < 800, `the first live frame comes from the recording's connection, long before its own answers (1.5 s): ${tapMs} ms`)
      await until(() => kinds(first.epoch).includes('own-connection'), 'over to its own connection', 8000)
      const switched = eventAt(first.epoch, 'own-connection')
      // What the player held when it went over (under two seconds) plays out first; then its own connection's frames.
      await until(async () => origin + (await newest()).at > switched + 2500, 'frames from its own connection are shown', 8000)
      const handover = await since(first), own = players().slice(first.asked)
      assert.deepEqual(own.map(entry => entry.delayMs), [1500], `one own connection, the held one, and no retry: ${JSON.stringify(own)}`)
      assert.equal(proxyRequests.get(room) - first.requests, 1, 'the player asked once')
      assert.equal(handover.fresh.length, 1, 'one live source: the player never reconnected')
      const firstKinds = kinds(first.epoch)
      assert.ok(firstKinds.indexOf('from-recording') >= 0 && firstKinds.indexOf('from-recording') < firstKinds.indexOf('own-connection') && !firstKinds.some(kind => ['failed', 'stay-on-recording'].includes(kind)),
        `started from the recording, then its own connection: ${firstKinds}`)
      assert.ok(origin + shownFirst < own[0].answeredAt, 'the picture was there before its own connection answered')
      assert.ok(switched >= own[0].answeredAt, 'it went over only once its own connection had answered')
      assert.ok(steady(first.epoch), `the player stayed on after the click: ${JSON.stringify(phases.filter(entry => entry.at >= first.epoch))}`)
      // From the first live frame through the hand-over the pictures follow each other: at most a small skip at the
      // switch, nothing shown twice, the media time never going back, no waiting, and the picture never standing still.
      // What the tap sends at once is meant to meet the player's start-up hold (0.8 s, latencyController.ts); short of
      // that, the player pauses the picture it has just shown.
      const frames = handover.frames
      assert.ok(frames.length >= 60 && readable(frames) >= 0.9, `enough frames read: ${frames.length}, ${readable(frames)}`)
      const jumps = breaks(frames), handoverStills = stills(frames)
      note(jumps.length <= 1 && jumps.every(jump => jump.extra > 0 && jump.extra <= 3), `回到最新: the frame numbers go up one by one through the hand-over: ${JSON.stringify(jumps)}`)
      note(!backwards(frames).length, `回到最新: the media time never goes back: ${backwards(frames)}`)
      note(!waits(handover.events, shownFirst).length, `回到最新: no waiting after the first live frame: ${JSON.stringify(handover.events)}`)
      note(!handoverStills.length, `回到最新: the picture never stands still after its first live frame: ${JSON.stringify(handoverStills)} ms; ` +
        `the tap's start was ${starts[0]?.leadMs} ms behind the newest picture, with keyframes at ${starts[0]?.keys} ms of it`)

      // On its own connection, the picture no longer needs the recording's: stopping the recording ends the tap, and the
      // picture plays on with nothing new asked for.
      const quietAt = await ui.evaluate('performance.now()')
      const beforeStop = { requests: proxyRequests.get(room), asked: players().length }
      await recording.stop()
      assert.equal(tap.ended, true, 'the tap ended with its connection')
      await sleep(2000)
      const alone = await ui.evaluate(`(()=>{const s=window.__frames;return {frames:s.frames.filter(f=>f[2]>=${quietAt}),events:s.events.filter(e=>e[2]>=${quietAt})}})()`)
      assert.ok(alone.frames.length >= 40 && alone.frames.every(frame => frame[1] === frames[0][1]), `the same picture goes on: ${alone.frames.length} frames`)
      assert.deepEqual(alone.events.filter(event => event[0] === 'waiting' || event[0] === 'loadstart'), [], 'no waiting, no new source')
      assert.deepEqual([proxyRequests.get(room), players().length], [beforeStop.requests, beforeStop.asked], 'nothing new asked for')
      await until(() => upstreamActive() === 1, 'only its own connection is open')
      note(!breaks(alone.frames).length && !stills(alone.frames).length, `after the recording stopped: frame after frame, never standing still: ${JSON.stringify([breaks(alone.frames), stills(alone.frames)])}`)

      // Again, with its own connection 3 s late and the recording stopped half a second after the click: the picture plays
      // what the recording's connection gave it, then goes on over its own once that answers, without reconnecting.
      recording = record()
      await until(() => tape.pieces().length === 2 && length() - tape.pieces()[1].from >= 5000, 'five seconds of a second recording', 15_000)
      await command('shift', length() - 3000, tape.id)
      await until(looking, 'the second recording plays three seconds behind', 8000)
      await until(async () => (await newest())?.source === await ui.evaluate(`${video}.src`), 'frames of the second recording are read')
      const late = await back(3000)
      await until(() => kinds(late.epoch).includes('from-recording'), 'started from the recording', 3000)
      await sleep(Math.max(0, late.epoch + 500 - Date.now()))
      const stoppedAt = Date.now()
      await recording.stop()
      await until(() => kinds(late.epoch).includes('own-connection'), 'over to its own connection once it answers', 10_000)
      const answered = players().slice(late.asked)
      assert.deepEqual(answered.map(entry => entry.delayMs), [3000], `one own connection, the held one, and no retry: ${JSON.stringify(answered)}`)
      const ownAnswered = answered[0].answeredAt
      await until(async () => origin + (await newest()).at > ownAnswered + 3500, 'the picture goes on', 8000)
      const after = await since(late)
      assert.equal(after.fresh.length, 1, 'one live source: the player never reconnected')
      assert.equal(proxyRequests.get(room) - late.requests, 1, 'the player asked once')
      const lateKinds = kinds(late.epoch)
      assert.ok(lateKinds.indexOf('from-recording') < lateKinds.indexOf('own-connection') && !lateKinds.some(kind => ['failed', 'stay-on-recording'].includes(kind)),
        `started from the recording, then its own connection: ${lateKinds}`)
      assert.ok(steady(late.epoch), `the player stayed on after the click: ${JSON.stringify(phases.filter(entry => entry.at >= late.epoch))}`)
      const lateFrames = after.frames, shownAfter = lateFrames.filter(frame => origin + frame[2] > ownAnswered)
      assert.ok(shownAfter.length >= 25 && readable(lateFrames) >= 0.9, `the picture went on once its own connection answered: ${shownAfter.length} frames`)
      assert.deepEqual(backwards(lateFrames), [], 'the media time never goes back')
      const skipped = breaks(lateFrames), lateStills = stills(lateFrames)
      assert.ok(skipped.every(jump => jump.extra > 0), `nothing shown twice: ${JSON.stringify(skipped)}`)
      // Standing still is unavoidable here (nothing comes between the recording's end and its own connection's answer);
      // how long, and when the picture moved again, is told. The last wait is the one for its own connection.
      const resumed = lateStills.at(-1), resumedMs = resumed && Math.round(origin + resumed.at + resumed.ms - ownAnswered)
      console.log(`${problems.length ? 'MEASURED' : 'PASS'}: 回到最新 first frame shown ${tapMs} ms after the click (presented at ${decodedMs} ms) with its own connection 1.5 s late (${plainMs} ms without the recording; ` +
        `the tap's start ${starts[0]?.leadMs} ms behind its newest picture), over to its own ${Math.round(switched - first.epoch)} ms after the click, ` +
        `frames ${jumps.length ? `skipped ${jumps.map(jump => jump.extra)}` : 'continuous'} with ${handoverStills.length ? `stops of ${handoverStills.map(still => still.ms)} ms` : 'no stop'}; ` +
        `own 3 s late and the recording stopped at ${stoppedAt - late.epoch} ms (the tap's start ${starts[1]?.leadMs} ms behind): the picture stood still ${lateStills.map(still => `${still.ms} ms after frame ${still.after}`).join(', ') || 'never'}, ` +
        `moving again ${resumedMs} ms after its own connection answered (${skipped.map(jump => jump.extra).join(', ') || 'no'} frames left out)`)
      assert.deepEqual(problems, [], 'the picture through 回到最新')
    } finally {
      clearInterval(sampler)
      if (process.env.KALEIDO_SHIFTLIVE_DUMP) {
        const reader = await ui.evaluate('(()=>{const s=window.__frames;return s&&{sources:s.sources,frames:s.frames,events:s.events}})()').catch(error => String(error))
        writeFileSync(process.env.KALEIDO_SHIFTLIVE_DUMP, JSON.stringify({ origin: await ui.evaluate('performance.timeOrigin').catch(() => null), reader, requests: control.requests, phases,
          diagnostics: proxy.diagnostics(room), starts, keyframes: encoded.video.flatMap((frame, index) => frame.key ? [index] : []) }))
      }
      await recording?.stop().catch(() => {})
      await Promise.all(closings)
    }
  }
  return { hook, run }
}
