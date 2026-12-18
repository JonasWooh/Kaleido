// Visible, read-only Bilibili playback probe for 4, 6 and 9 concurrent live streams.
// It reads each room's own player page (a native view), removed with the native pictures on 2026-12-18, and no longer
// runs. The same measure with the pictures in the page: E3 (tests/research/video-in-dom/e3.cjs, KALEIDO_PROBE_ROOMS).
console.error('multi-stream-probe：依赖 2026-12-18 删除的旧版画面，已不能运行；多路真实直播负载改用 bun tests/research/video-in-dom.cjs e3。')
process.exit(2)
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const root = resolve(__dirname, '../..')
const reportPath = join(root, 'test-results/multi-stream/report.json')
const roomIds = (process.env.KALEIDO_PROBE_ROOMS ?? '').split(',').map(value => Number(value.trim())).filter(Number.isSafeInteger)
if (roomIds.length !== 9 || new Set(roomIds).size !== 9 || roomIds.some(roomId => roomId <= 0)) {
  throw new Error('Set KALEIDO_PROBE_ROOMS to nine distinct positive Bilibili room IDs, separated by commas.')
}

if (!process.versions.electron) {
  const modules = ['player-view', 'player-dom', 'playback', 'stream-proxy', 'player-gates', 'popout', 'overlay', 'overlay-window', 'layered-window', 'bili/stream', 'bili/cookies']
  const build = spawnSync('bun', ['tests/build-integration.ts', 'src/preload/index.ts', ...modules.map(name => `src/main/${name}.ts`)], { cwd: root, stdio: 'inherit' })
  if (build.status !== 0) process.exit(build.status ?? 1)
  const result = spawnSync(require('./runtime-path.cjs')(), ['--mute-audio', __filename], { cwd: root, stdio: 'inherit', env: process.env })
  if (result.error) throw result.error
  if (result.status !== 0) console.error(`A0 Electron probe exited with code ${result.status ?? 'unknown'}${result.signal ? ` (${result.signal})` : ''}`)
  process.exit(result.status ?? 1)
} else {
  const { app, protocol, safeStorage, session } = require('electron')
  const { readFile } = require('node:fs/promises')
  const { setTimeout: delay } = require('node:timers/promises')
  const { devServer } = require('../support/ui.cjs')
  const { until } = require('../support/ui.cjs')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-multi-stream-')))
  const output = { startedAt: new Date().toISOString(), roomIds, readOnly: true, trials: [] }
  const save = () => {
    mkdirSync(join(root, 'test-results/multi-stream'), { recursive: true })
    writeFileSync(reportPath, JSON.stringify(output, null, 2))
  }
  let cookieHeader = ''
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.on('window-all-closed', () => {})
  protocol.registerSchemesAsPrivileged([{ scheme: 'kaleido-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
  const timeout = setTimeout(() => { console.error('A0 multi-stream probe timed out'); app.exit(1) }, 18 * 60 * 1000)

  async function readStoredCookieHeader() {
    const file = join(app.getPath('appData'), 'Kaleido', 'session.bin')
    try {
      const raw = await readFile(file)
      let serialized
      try { serialized = (await safeStorage.decryptStringAsync(raw)).result }
      catch { serialized = raw.toString('utf8') }
      const stored = JSON.parse(serialized)
      return Object.entries(stored.cookies ?? {}).map(([name, value]) => `${name}=${value}`).join('; ')
    } catch {
      return ''
    }
  }

  async function request(url) {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36',
        Referer: 'https://live.bilibili.com/', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
      signal: AbortSignal.timeout(20000),
    })
    const body = await response.json()
    if (!response.ok || body.code !== 0) throw new Error(`Bilibili read failed (${response.status}, code ${body.code ?? 'unknown'}): ${body.message ?? body.msg ?? 'no message'}`)
    return body.data
  }

  async function readVideoState(views, ids) {
    return Object.fromEntries(await Promise.all(ids.map(async roomId => {
      const contents = views.contentsFor(roomId)
      if (!contents || contents.isDestroyed()) return [roomId, null]
      const state = await contents.executeJavaScript(`(() => {
        const video = document.querySelector('video')
        if (!video) return null
        const quality = video.getVideoPlaybackQuality()
        return { totalVideoFrames: quality.totalVideoFrames, droppedVideoFrames: quality.droppedVideoFrames,
          currentTime: video.currentTime, videoWidth: video.videoWidth, videoHeight: video.videoHeight,
          phase: document.querySelector('.live-player')?.className ?? '' }
      })()`)
      return [roomId, state]
    })))
  }

  function summarize(trial) {
    const first = trial.samples[0]?.video ?? {}
    const last = trial.samples.at(-1)?.video ?? {}
    trial.framesByRoom = Object.fromEntries(trial.roomIds.map(roomId => {
      const before = first[roomId], after = last[roomId]
      if (!before || !after) return [roomId, { missingFrameData: true }]
      const totalFrames = Math.max(0, after.totalVideoFrames - before.totalVideoFrames)
      const droppedFrames = Math.max(0, after.droppedVideoFrames - before.droppedVideoFrames)
      return [roomId, { totalFrames, droppedFrames, droppedFrameRate: totalFrames ? droppedFrames / totalFrames : null }]
    }))

    const types = [...new Set(trial.samples.flatMap(sample => sample.processes.map(process => process.type)))]
    trial.processesByType = Object.fromEntries(types.map(type => {
      const rows = trial.samples.map(sample => sample.processes.filter(process => process.type === type))
      const totals = rows.map(processes => ({ cpu: processes.reduce((sum, process) => sum + (process.cpuPercent ?? 0), 0),
        memory: processes.reduce((sum, process) => sum + (process.workingSetSizeKB ?? 0), 0) }))
      const mean = key => totals.length ? totals.reduce((sum, value) => sum + value[key], 0) / totals.length : 0
      return [type, { meanCpuPercent: mean('cpu'), meanWorkingSetSizeKB: mean('memory'), maxWorkingSetSizeKB: Math.max(0, ...totals.map(value => value.memory)) }]
    }))

    trial.renderersByRoom = Object.fromEntries(trial.roomIds.map(roomId => {
      const pid = trial.playerPids[roomId]
      const rows = trial.samples.flatMap(sample => sample.processes).filter(process => process.pid === pid)
      return [roomId, { pid, meanCpuPercent: rows.length ? rows.reduce((sum, row) => sum + (row.cpuPercent ?? 0), 0) / rows.length : null,
        meanWorkingSetSizeKB: rows.length ? rows.reduce((sum, row) => sum + (row.workingSetSizeKB ?? 0), 0) / rows.length : null }]
    }))
  }

  async function runProbe(context, ids) {
    const { ui, views, sourceReads } = context
    context.win.setSize(1600, 1200)
    await ui.wait('innerWidth>=1500 && innerHeight>=1100')
    await ui.evaluate('(async()=>{await window.api.player.setLimit(null);await window.api.player.setMode("multi-single")})()')
    const trials = []
    let openCount = 1

    for (const count of [4, 6, 9]) {
      const currentIds = ids.slice(0, count)
      for (const roomId of ids.slice(openCount, count)) {
        await ui.fill('.join-form input', String(roomId))
        await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
        await ui.wait(`document.querySelector('.room-slot[data-room-id="${roomId}"] .player-toggle')`)
        await ui.click(`.room-slot[data-room-id="${roomId}"] .player-toggle`)
      }
      openCount = count
      await ui.wait(currentIds.map(roomId => `document.querySelector('.room-slot[data-room-id="${roomId}"] .player-surface')`).join('&&'))
      await until(async () => {
        for (const roomId of currentIds) {
          if (views.uiState(roomId)?.phase !== 'playing') return false
          const video = await views.contentsFor(roomId)?.executeJavaScript('(()=>{const v=document.querySelector("video");return Boolean(v&&v.videoWidth>0&&v.currentTime>0)})()').catch(() => false)
          if (!video) return false
        }
        return true
      }, `${count} players decoded before applying the measurement layout`, 120000)
      await ui.evaluate(`(()=>{
        const rooms=document.querySelector('.rooms'), rows=${Math.ceil(count / 3)}
        const width=Math.floor((innerWidth-24)/3),height=Math.round(width*9/16),gap=4
        rooms.style.display='grid';rooms.style.position='relative';rooms.style.boxSizing='border-box';rooms.style.width=innerWidth+'px';rooms.style.height=(innerHeight-rooms.getBoundingClientRect().top)+'px';rooms.style.flex='none'
        rooms.style.gridTemplateColumns='repeat(3,'+width+'px)';rooms.style.gridTemplateRows='repeat('+rows+','+(height+gap)+'px)'
        rooms.style.justifyContent='start';rooms.style.alignContent='start';rooms.style.gap=gap+'px';rooms.style.padding='8px';rooms.style.overflow='hidden';rooms.style.scrollSnapType='none';rooms.scrollLeft=0
        const empty=rooms.querySelector('.empty-state');if(empty)empty.style.display='none'
        let index=0
        for(const slot of rooms.querySelectorAll('.room-slot')){
          slot.style.gridColumn=String(index%3+1);slot.style.gridRow=String(Math.floor(index/3)+1);index++
          slot.style.minWidth='0';slot.style.width=width+'px';slot.style.height=(height+gap)+'px';slot.style.flex='none';slot.style.margin='0'
          slot.style.transform='none';slot.style.translate='none';slot.style.animation='none';slot.style.transition='none'
          const column=slot.querySelector('.room-column'),surface=column?.querySelector('.player-surface')
          if(!column||!surface)continue
          column.style.position='relative';column.style.display='block';column.style.width=width+'px';column.style.height=(height+gap)+'px';column.style.minWidth='0';column.style.background='#000';column.style.border='0';column.style.borderRadius='0';column.style.boxShadow='none';column.style.animation='none';column.style.transition='none'
          for(const child of column.children)if(!child.contains(surface))child.style.display='none'
          surface.style.position='absolute';surface.style.inset='0';surface.style.width='100%';surface.style.height='100%'
          const player=surface.querySelector('.live-player'),stage=surface.querySelector('.live-player-stage')
          if(player){player.style.display='flex';player.style.width='100%';player.style.height='100%';player.style.margin='0';player.style.flex='none';player.style.justifyContent='center'}
          if(stage){stage.style.width=width+'px';stage.style.height=height+'px';stage.style.minHeight='0';stage.style.flex='none';stage.style.border='0';stage.style.borderRadius='0';stage.style.transform='translateX(18px)'}
        }
      })()`)
      await ui.settled('.rooms')
      await ui.frames()
      await ui.evaluate('(()=>{const rooms=document.querySelector(".rooms");rooms.scrollLeft=0;rooms.style.left=-rooms.getBoundingClientRect().left+"px"})()')
      await ui.frames()
      try {
        await until(async () => {
          for (const roomId of currentIds) {
            if (views.uiState(roomId)?.phase !== 'playing') return false
            if (!views.contentsFor(roomId)) return false
          }
          return true
        }, `${count} real streams playing`, 120000)
      } catch (error) {
        const diagnostics = await Promise.all(currentIds.map(async roomId => {
          const contents = views.contentsFor(roomId)
          const video = contents && !contents.isDestroyed()
            ? await contents.executeJavaScript('(()=>{const v=document.querySelector("video");return v?{width:v.videoWidth,height:v.videoHeight,currentTime:v.currentTime}:null})()').catch(() => null)
            : null
          return { roomId, phase: views.uiState(roomId)?.phase, message: views.uiState(roomId)?.message,
            requested: views.canStream(roomId), sourceLookups: sourceReads.get(roomId) ?? 0, video }
        }))
        output.failures ??= []
        output.failures.push({ roomCount: count, reason: error.message, rooms: diagnostics, at: new Date().toISOString() })
        save()
        throw new Error(`${error.message}; room diagnostics: ${JSON.stringify(diagnostics)}`)
      }

      const visibleGeometry = await ui.evaluate(`(()=>{const container=document.querySelector('.rooms'),bounds=container.getBoundingClientRect();return [...document.querySelectorAll('.room-slot[data-room-id]')].slice(0,${count}).map(slot=>{
        const stage=slot.querySelector('.live-player-stage')?.getBoundingClientRect(),slotRect=slot.getBoundingClientRect(),r=stage
        return {roomId:Number(slot.dataset.roomId),x:r?Math.round(r.x):null,y:r?Math.round(r.y):null,width:r?Math.round(r.width):0,height:r?Math.round(r.height):0,
          slotX:Math.round(slotRect.x),containerX:Math.round(bounds.x),containerWidth:Math.round(bounds.width),scrollLeft:container.scrollLeft,
          transform:getComputedStyle(slot).transform,visible:Boolean(r&&r.width>1&&r.height>1&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight)}
      })})()`)
      if (visibleGeometry.length !== count || visibleGeometry.some(room => !room.visible)) {
        throw new Error(`${count}-stream test layout does not show every player: ${JSON.stringify(visibleGeometry)}`)
      }
      await until(async () => {
        const video = await readVideoState(views, currentIds)
        return currentIds.every(roomId => video[roomId]?.videoWidth > 0 && video[roomId]?.currentTime > 0 && video[roomId]?.totalVideoFrames > 0)
      }, `${count} visible streams present decoded frames`, 90000)

      console.log(`A0 ${count}-stream trial: 30-second stabilization`)
      await delay(30000)
      const rendererIds = Object.fromEntries(currentIds.map(roomId => [roomId, views.contentsFor(roomId)?.getOSProcessId()]))
      const trial = { roomCount: count, roomIds: currentIds, startedAt: new Date().toISOString(), stabilizationSeconds: 30,
        sampleIntervalSeconds: 2, sampleDurationSeconds: 180, visibleLayout: { columns: 3, tileStages: visibleGeometry },
        playerPids: rendererIds, samples: [] }
      output.currentTrial = trial
      save()
      const started = performance.now()
      console.log(`A0 ${count}-stream trial: collecting three minutes of samples`)
      while (true) {
        const elapsed = performance.now() - started
        const processes = app.getAppMetrics().map(item => ({ type: item.type, pid: item.pid, cpuPercent: item.cpu?.percentCPUUsage ?? null,
          workingSetSizeKB: item.memory?.workingSetSize ?? null, privateBytes: item.memory?.privateBytes ?? null }))
        const video = await readVideoState(views, currentIds)
        trial.samples.push({ elapsedMs: Math.round(elapsed), video, processes })
        if (elapsed >= 180000) break
        await delay(Math.max(0, 2000 - (performance.now() - started - elapsed)))
      }
      trial.durationMs = Math.round(performance.now() - started)
      summarize(trial)
      trials.push(trial)
      output.trials = trials
      delete output.currentTrial
      output.completedAt = new Date().toISOString()
      save()
      console.log(`A0 ${count}-stream trial complete: ${trial.samples.length} samples`)
    }

    output.completedAt = new Date().toISOString()
    output.criteria = { targetDropRate: 0.01, dropRateFormula: 'deltaDroppedFrames / deltaTotalFrames', cpuPercentIsRaw: true }
    save()
    console.log(`A0 report: ${reportPath}`)
  }

  app.whenReady().then(async () => {
    let server
    try {
      const serverApi = await require('../support/ui.cjs').devServer(root)
      server = serverApi
      const url = server.resolvedUrls.local[0]
      const built = join(root, 'test-results/integration')
      const stream = require(join(built, 'main/bili/stream.js'))
      const preflight = []
      cookieHeader = await readStoredCookieHeader()
      output.accountSessionAvailable = cookieHeader.includes('SESSDATA=')
      for (const roomId of roomIds) {
        const info = await stream.getPlayInfo(roomId, 10000, request)
        if (info.liveStatus !== 1) throw new Error(`Room ${roomId} is no longer live. A0 requires nine liveStatus=1 rooms.`)
        preflight.push({ roomId, liveStatus: info.liveStatus, selectedQn: info.qn, qualities: info.qualities.map(quality => quality.qn) })
      }
      output.preflight = preflight
      output.preflightAt = new Date().toISOString()
      save()
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (requestDetails, done) => {
        const allowed = requestDetails.url.startsWith(url) || requestDetails.method === 'GET'
        done({ cancel: !allowed })
      })
      await require('../player-integration.cjs')({ built, dir: profile, url, desktop: false, showWindow: true, roomIds,
        sourceFactory: (roomId, qn) => stream.getPlayInfo(roomId, qn, request), research: context => runProbe(context, roomIds) })
    } catch (error) {
      output.error = error.stack ?? String(error)
      output.completedAt = new Date().toISOString()
      save()
      throw error
    } finally {
      clearTimeout(timeout)
      await server?.close()
      try { rmSync(profile, { recursive: true, force: true }) } catch { /* Electron may still release its profile files. */ }
      app.exit(output.error ? 1 : 0)
    }
  }).catch(error => { console.error(error); app.exit(1) })
}
