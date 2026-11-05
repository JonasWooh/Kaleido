const { app, BrowserWindow, protocol, session } = require('electron')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')
const { generate, liveFlv } = require('../flv-fixture.cjs')
const output = process.env.LAPCHAT_RESEARCH_ROOT
const realNetwork = process.env.LAPCHAT_RESEARCH_NETWORK === 'real'
const softMode = process.env.LAPCHAT_RESEARCH_PREFIX === 'soft'
const { StreamProxy } = require(join(output, 'built/src/main/stream-proxy.js'))
const { prefixFetch } = require(join(output, 'built/tests/research/stream-prefix.js'))
const profile = mkdtempSync(join(output, 'profile-'))
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.disableHardwareAcceleration(); app.commandLine.appendSwitch('mute-audio')
app.on('window-all-closed', () => {})
protocol.registerSchemesAsPrivileged([{ scheme: 'laplace-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
process.on('uncaughtException', error => { console.error(error); app.exit(1) })
process.on('unhandledRejection', error => { console.error(error); app.exit(1) })
const deadline = setTimeout(() => { console.error('Playback experiment deadline'); app.exit(1) }, realNetwork ? 240000 : 150000)
app.whenReady().then(async () => {
  let win, server, proxy, serve
  let active = 0, trialRequests = 0, trialBytes = 0, scenario = '', strategy = ''
  const samples = []
  const mpegts = readFileSync(require.resolve('mpegts.js'), 'utf8')
  const html = `<!doctype html><meta charset="utf-8"><video muted autoplay width="320" height="180"></video><script>${mpegts.replace(/<\/script/gi, '<\\/script')}</script><script>
    window.startTrial = function(address, timeout) {
      window.stopTrial?.(); const video=document.querySelector('video'); const start=performance.now();
      const metrics={firstFrameMs:null, errors:[], waiting:0, stallMs:0, frames:0}; let waitingAt=0, done=false, stopped=false, frameId;
      const player=mpegts.createPlayer({type:'flv',isLive:true,url:address,hasAudio:true,hasVideo:true},{enableWorker:true,enableWorkerForMSE:false,enableStashBuffer:false,lazyLoad:false,autoCleanupSourceBuffer:true,liveSync:false,liveBufferLatencyChasing:false});
      player.on(mpegts.Events.ERROR,(type,detail)=>metrics.errors.push({type,detail}));
      const onWaiting=()=>{if(metrics.firstFrameMs!==null&&!waitingAt){waitingAt=performance.now();metrics.waiting++}};
      const onPlaying=()=>{if(waitingAt){metrics.stallMs+=performance.now()-waitingAt;waitingAt=0}};
      video.addEventListener('waiting',onWaiting);video.addEventListener('playing',onPlaying);
      player.attachMediaElement(video);player.load();player.play().catch(e=>metrics.errors.push({type:'play',detail:e.name}));
      return new Promise(resolve=>{
        const finish=()=>{if(done)return;done=true;if(waitingAt)metrics.stallMs+=performance.now()-waitingAt;const q=video.getVideoPlaybackQuality();metrics.decoded=q.totalVideoFrames;metrics.dropped=q.droppedVideoFrames;metrics.currentTime=video.currentTime;resolve(metrics)};
        const frame=()=>{metrics.frames++;if(metrics.firstFrameMs===null){metrics.firstFrameMs=Math.round(performance.now()-start);setTimeout(finish,1200)}frameId=video.requestVideoFrameCallback(frame)};
        frameId=video.requestVideoFrameCallback(frame);const timer=setTimeout(finish,timeout);
        window.stopTrial=()=>{if(stopped)return;stopped=true;clearTimeout(timer);if(frameId)video.cancelVideoFrameCallback(frameId);video.removeEventListener('waiting',onWaiting);video.removeEventListener('playing',onPlaying);player.destroy();finish()};
      });
    };
    </script>`
  const modes = realNetwork ? ['room-6','room-7777'] : ['both-healthy', 'fast-headers-slow-body', 'fast-headers-no-body', 'http-200-error-page', 'both-valid-slow-body']
  const sources = new Map(), skipped = []
  try {
    server = createServer((req, res) => {
      if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); return }
      if (!req.url.startsWith('/cdn/')) { res.writeHead(404); res.end(); return }
      trialRequests++; active++
      let closed = false, bodyTimer
      const original = res.write.bind(res)
      res.write = (chunk, ...args) => { trialBytes += Buffer.byteLength(chunk); return original(chunk, ...args) }
      const originalEnd = res.end.bind(res)
      res.end = (chunk, ...args) => { if (chunk && typeof chunk !== 'function') trialBytes += Buffer.byteLength(chunk); return originalEnd(chunk, ...args) }
      res.once('close', () => { closed = true; active--; clearTimeout(bodyTimer) })
      res.writeHead(200, { 'Content-Type': 'video/x-flv' }); res.flushHeaders()
      const primary = req.url.includes('/0')
      if (primary && scenario === 'fast-headers-no-body') return
      const delay = scenario === 'both-valid-slow-body' ? 3000 : primary && scenario === 'fast-headers-slow-body' ? 900 : 20
      bodyTimer = setTimeout(() => {
        if (closed) return
        if (primary && scenario === 'http-200-error-page') { res.end('<html>upstream failed</html>'); return }
        serve(res)
      }, delay)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(origin + '/') }))
    protocol.handle('laplace-stream', request => proxy.handle(request))
    win = new BrowserWindow({ show: false, width: 480, height: 320, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
    const errors = []
    win.webContents.on('render-process-gone', (_e, d) => errors.push(d.reason))
    await win.loadURL(origin)
    const fixture = await win.webContents.executeJavaScript(generate({ width: 320, height: 180, bitrate: 400000 }))
    if (realNetwork) for (const roomId of [6,7777]) {
      const query = new URLSearchParams({room_id:String(roomId),protocol:'0,1',format:'0,1,2',codec:'0',qn:'400',platform:'web',ptype:'8'})
      const result = await fetch('https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?'+query, {headers:{'User-Agent':'Mozilla/5.0','Referer':'https://live.bilibili.com/'},signal:AbortSignal.timeout(10000)})
      const json=await result.json(), data=json.data
      const codec=data?.playurl_info?.playurl?.stream?.find(s=>s.protocol_name==='http_stream')?.format?.find(f=>f.format_name==='flv')?.codec?.find(c=>c.codec_name==='avc')
      if(json.code!==0||data?.live_status!==1||!codec?.url_info?.length){skipped.push({roomId,http:result.status,code:json.code,live:data?.live_status});continue}
      sources.set(roomId,{roomId,liveStatus:1,qn:codec.current_qn,qualities:[],urls:codec.url_info.map(info=>info.host+codec.base_url+info.extra)})
      console.log('REAL SOURCE',JSON.stringify({roomId,qn:codec.current_qn,hosts:codec.url_info.map(info=>new URL(info.host).hostname)}))
    }
    for (const mode of ['warmup', ...modes]) {
      scenario = mode
      const roomId=mode.startsWith('room-')?Number(mode.slice(5)):5
      if(roomId!==5&&!sources.has(roomId))continue
      const candidate = softMode ? 'flv-soft' : 'flv-prefix'
      const order = ['headers', candidate, candidate, 'headers']
      for (const selection of realNetwork&&mode!=='warmup'?[...order,...order]:order) {
        strategy = selection; trialRequests = 0; trialBytes = 0; serve = liveFlv(fixture)
        const realSource=sources.get(roomId)
        const networkFetch=async(u,o)=>{
          trialRequests++
          const response=await fetch(u,o)
          if(!response.body)return response
          const reader=response.body.getReader()
          return new Response(new ReadableStream({async pull(c){try{const next=await reader.read();if(next.done)c.close();else{trialBytes+=next.value.byteLength;c.enqueue(next.value)}}catch(error){c.error(error)}},cancel(reason){return reader.cancel(reason)}}),{status:response.status,headers:response.headers})
        }
        const upstream=realSource?networkFetch:(u,o)=>fetch(u,o)
        proxy = new StreamProxy({ userAgent: 'local-playback-experiment',
          readiness: strategy === 'flv-soft' ? 'flv-prefix' : 'headers',
          fetch: strategy === 'flv-prefix' ? prefixFetch(upstream, 2500) : upstream,
          playInfo: async () => realSource || ({ roomId: 5, liveStatus: 1, qn: 10000, qualities: [], urls: [0,1].map(i => `${origin}/cdn/${i}`) }),
        })
        const result = await win.webContents.executeJavaScript(`window.startTrial('laplace-stream://live/${roomId}?qn=400&n=${Date.now()}', ${realSource?12000:mode==='both-valid-slow-body'?4500:3200})`)
        await win.webContents.executeJavaScript('window.stopTrial()')
        proxy.dispose()
        const end = Date.now() + 2000
        while (active && Date.now() < end) await new Promise(r => setTimeout(r, 20))
        assert.equal(active, 0, 'all upstream HTTP connections closed')
        assert.equal(proxy.streams, 0)
        if (strategy !== 'headers'&&!realSource&&(softMode||mode!=='both-valid-slow-body')) { assert.ok(result.firstFrameMs !== null, mode + ' must decode'); assert.deepEqual(result.errors, []) }
        const row = { scenario: mode, strategy, actualQn:realSource?.qn, ...result, requests: trialRequests, bytes: trialBytes, activeAfterStop: active }
        if (mode !== 'warmup') samples.push(row)
        console.log(JSON.stringify(row))
      }
    }
    assert.deepEqual(errors, [])
    const summary = []
    for (const mode of modes) for (const selection of ['headers', softMode ? 'flv-soft' : 'flv-prefix']) {
      const rows = samples.filter(r => r.scenario === mode && r.strategy === selection), times = rows.flatMap(r => r.firstFrameMs === null ? [] : [r.firstFrameMs]).sort((a,b)=>a-b)
      const median = times.length ? (times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2 : null
      summary.push({ scenario: mode, strategy: selection, runs: rows.length, decoded: times.length, medianFirstFrameMs: median,
        requests: rows.map(r=>r.requests), drops: rows.map(r=>r.dropped), stallMs: rows.map(r=>Math.round(r.stallMs)) })
    }
    const filename=(realNetwork?'real-cdn-playback':'playback')+(softMode?'-soft':'')+'-ab.json'
    writeFileSync(join(output, filename), JSON.stringify({ generatedAt: new Date().toISOString(), network: realNetwork?'anonymous Bilibili CDN, sequential trials':'loopback only', rendering: 'Electron hidden/offscreen, software decoding', fixture: realNetwork?'Bilibili supplied FLV/H264':'320x180 H264 + silent AAC', sampleOrder: realNetwork?'ABBA twice':'ABBA', skipped, samples, summary,
      limits:'Warmup excluded. Received body bytes only, excluding unread/in-flight bytes and TLS overhead. Short runs cannot establish P95, long-term stalls, end-to-end latency or GPU performance.' }, null, 2))
    console.log('PLAYBACK SUMMARY', JSON.stringify(summary))
  } finally {
    proxy?.dispose(); win?.destroy(); if (server) { server.closeAllConnections(); await new Promise(r=>server.close(r)) } clearTimeout(deadline)
  }
  app.exit(0)
}).catch(error=>{console.error(error);app.exit(1)})
