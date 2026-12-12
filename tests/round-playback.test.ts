import { expect, spyOn, test } from 'bun:test'
import { getPlayInfo, parseRoundPlay, type StreamSource } from '../src/main/bili/stream'
import type { biliData } from '../src/main/bili/http'
import { StreamProxy } from '../src/main/stream-proxy'
import { canEnhancePlayer, streamUrl } from '../src/shared/player'
import { playRound, roundPosition } from '../src/renderer/src/roundPlayback'
import { CAS_SHARPNESS, enhancementDetail, enhancementLadder, enhancementSize, frameInterval, overBudget } from '../src/renderer/src/enhancementPolicy'

test('round-play follows the current archive item, not the absent live FLV', async () => {
  const calls: string[] = []
  const request = (async (url: string) => {
    calls.push(url)
    if (url.includes('getRoomPlayInfo')) return { live_status: 2 }
    if (url.includes('getRoundPlayVideo')) return { cid: 123, aid: 456, play_time: 42 }
    return { format: 'mp4720', quality: 64, durl: [{ url: 'https://video.invalid/a.mp4', length: 90000, backup_url: ['http://backup.invalid/a.mp4'] }] }
  }) as typeof biliData
  const source = await getPlayInfo(5,10000,request)
  expect(calls).toHaveLength(3)
  expect(calls[2]).toContain('avid=456&cid=123')
  expect(source).toMatchObject({ roomId:5,liveStatus:2,format:'mp4',qn:64,qualities:[],round:{position:42,duration:90},urls:['https://video.invalid/a.mp4','https://backup.invalid/a.mp4'] })
  await expect(getPlayInfo(5,10000,(async (url:string)=>url.includes('getRoomPlayInfo')?{live_status:2}:{cid:-3}) as typeof biliData)).rejects.toThrow('正在切换')
  expect(()=>parseRoundPlay(5,{}, {format:'flv',durl:[{url:'https://test'}]},0)).toThrow('MP4')
  expect(()=>parseRoundPlay(5,{}, {format:'mp4',durl:[{url:'https://test'},{url:'https://test2'}]},0)).toThrow('MP4')
  expect(()=>parseRoundPlay(5,{}, {format:'mp4',durl:[{url:'javascript:bad'}]},0)).toThrow('不可用')
})

test('round progress includes metadata loading time and never seeks past the video end', () => {
  const round={position:20,syncedAt:1000,duration:100}
  expect(roundPosition(round,100,6000)).toBe(25)
  expect(roundPosition(round,100,999999)).toBe(99.75)
  expect(roundPosition(round,NaN,6000)).toBe(25)
  expect(roundPosition({...round,position:0,duration:0},NaN,1000)).toBe(0)
})

test('a slow initial MP4 seek corrects server progress once and abort prevents another seek', async () => {
  const clock=spyOn(Date,'now').mockReturnValue(0),seeks:number[]=[]
  class Media extends EventTarget {
    src='';duration=100;time=0;plays=0
    get currentTime(){return this.time}
    set currentTime(value:number){this.time=value;seeks.push(value);this.dispatchEvent(new Event('seeked'))}
    load(){this.dispatchEvent(new Event('loadedmetadata'))}
    async play(){this.plays++;clock.mockReturnValue(this.plays*5000)}
  }
  try {
    const media=new Media()
    await playRound(media as unknown as HTMLMediaElement,'local',{position:20,syncedAt:0,duration:100},new AbortController().signal)
    expect(seeks).toEqual([20,25]);expect(media.plays).toBe(2)
    const abort=new AbortController();abort.abort()
    await expect(playRound(new Media() as unknown as HTMLMediaElement,'local',{position:20,syncedAt:0,duration:100},abort.signal)).rejects.toThrow('播放已停止')
  } finally {clock.mockRestore()}
})

test('MP4 proxy preserves seek ranges and pins an item across concurrent ranges, cache expiry and login reset', async () => {
  let now=0, reads=0
  const calls: {url:string;range:unknown}[]=[]
  const source = ():StreamSource => ({roomId:5,liveStatus:2,format:'mp4',qn:64,qualities:[],round:{position:10,syncedAt:0,duration:100},urls:[`https://cdn.invalid/${++reads}.mp4`]})
  const service=new StreamProxy({now:()=>now,userAgent:'test',playInfo:async()=>source(),fetch:async(url,init)=>{
    const range=(init.headers as Record<string,string>).Range;calls.push({url,range})
    return new Response(new Uint8Array([1,2,3,4]),{status:206,headers:{'Content-Type':'video/mp4','Content-Range':range==='bytes=10-'?'bytes 10-13/100':'bytes 0-3/100','Content-Length':'4','Accept-Ranges':'bytes'}})
  }})
  const info=await service.info(5,10000);expect(info).not.toHaveProperty('urls')
  const request=(owner:string,range:string)=>new Request(streamUrl(5,10000,1,owner),{headers:{Range:range}})
  const first=await service.handle(request('a','bytes=0-'))
  now=120000;service.reset()
  const second=await service.handle(request('a','bytes=10-'))
  expect(first.status).toBe(206);expect(first.headers.get('Accept-Ranges')).toBe('bytes');expect(second.headers.get('Content-Range')).toBe('bytes 10-13/100')
  expect(second.headers.get('Content-Type')).toBe('video/mp4')
  expect(calls.map(c=>c.url)).toEqual(['https://cdn.invalid/1.mp4','https://cdn.invalid/1.mp4'])
  expect(calls.map(c=>c.range)).toEqual(['bytes=0-','bytes=10-'])
  expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array([1,2,3,4]))
  await second.arrayBuffer()
  service.retainOwners([])
  await (await service.handle(request('b','bytes=0-'))).arrayBuffer()
  expect(reads).toBe(2)
  await service.info(5,10000);expect(reads).toBe(3,'a new info request refreshes the round item')
  service.dispose()
})

test('MP4 range validation rejects mismatched CDN responses and falls back to a valid host', async () => {
  const requests:string[]=[]
  const service=new StreamProxy({userAgent:'test',playInfo:async()=>({roomId:5,liveStatus:2,format:'mp4',qn:64,qualities:[],urls:['https://bad','https://good']}),fetch:async url=>{
    requests.push(url)
    return new Response(new Uint8Array([1,2,3,4]),{status:206,headers:{'Content-Range':url==='https://bad'?'bytes 0-3/100':'bytes 10-13/100'}})
  }})
  expect((await service.handle(new Request(streamUrl(5,10000,1),{headers:{Range:'bytes=-'}}))).status).toBe(416)
  const response=await service.handle(new Request(streamUrl(5,10000,1),{headers:{Range:'bytes=10-'}}))
  expect(response.status).toBe(206);expect(response.headers.get('Accept-Ranges')).toBe('bytes');await response.arrayBuffer();expect(requests).toEqual(['https://bad','https://good']);service.dispose()
})

test('enhancement is limited to focus or a fullscreen column picture', () => {
  expect(canEnhancePlayer('focus')).toBe(true)
  expect(canEnhancePlayer('focus', true)).toBe(true)
  expect(canEnhancePlayer('column')).toBe(false)
  expect(canEnhancePlayer('column', true)).toBe(true)
  for (const variant of ['popout', 'overlay'] as const) {
    expect(canEnhancePlayer(variant)).toBe(false)
    expect(canEnhancePlayer(variant, true)).toBe(false)
  }
})

test('enhancement dimensions follow displayed size and bound texture cost', () => {
  expect(enhancementSize(1280,720,2560,1440,1)).toEqual({width:2560,height:1440})
  expect(enhancementSize(1920,1080,7680,4320,2)).toEqual({width:3840,height:2160})
  expect(enhancementSize(1280,720,640,360,1)).toEqual({width:1280,height:720})
  expect(enhancementSize(7680,4320,7680,4320,1)).toBeUndefined()
  expect(enhancementSize(0,0,200,100,1)).toBeUndefined()
})

test('动漫超分 restores first, enlarges only a picture shown clearly larger, and has cheaper plans to fall back to', () => {
  const plans = (strength: 'low' | 'medium' | 'high', width: number, height: number, shown: [number, number]) =>
    enhancementLadder('anime', strength, width, height, { width: shown[0], height: shown[1] }).map(plan => `${plan.label} ${plan.width}x${plan.height}`)
  // A 1080p stream in a 1080p window: nothing to enlarge, so the 2x network never runs.
  expect(plans('medium', 1920, 1080, [1920, 1080])).toEqual(['修复 1920x1080', '柔和修复 1920x1080', '锐化 1920x1080'])
  // Shown a little larger (under 1.2 times): still restore only, and the browser does the small enlargement.
  expect(plans('medium', 1920, 1080, [2200, 1238])[0]).toBe('修复 1920x1080')
  // 720p shown at 1440p: restore, then 2x.
  expect(plans('medium', 1280, 720, [2560, 1440])).toEqual(['修复 + 2 倍放大 2560x1440', '柔和修复 + 2 倍放大 2560x1440', '柔和修复 1280x720', 'Lanczos 放大 + 锐化 2560x1440'])
  expect(plans('high', 1280, 720, [2560, 1440])).toEqual(['高质量修复 + 2 倍放大 2560x1440', '修复 + 2 倍放大 2560x1440', '修复 1280x720', '柔和修复 1280x720', 'Lanczos 放大 + 锐化 2560x1440'])
  expect(plans('low', 1280, 720, [2560, 1440])).toEqual(['柔和修复 + 2 倍放大 2560x1440', '柔和修复 1280x720', 'Lanczos 放大 + 锐化 2560x1440'])
  // Above 1080p of input: restored at its own size, not handed to another algorithm, and never with the largest network.
  expect(plans('high', 2560, 1440, [3840, 2160])).toEqual(['修复 2560x1440', '柔和修复 2560x1440', 'Lanczos 放大 + 锐化 3840x2160'])
  expect(plans('medium', 3840, 2160, [3840, 2160])).toEqual(['修复 3840x2160', '柔和修复 3840x2160', '锐化 3840x2160'])
  // Every ladder ends in 轻量增强, never repeats a plan, and only ever gets cheaper.
  for (const strength of ['low', 'medium', 'high'] as const) for (const [w, h, sw, sh] of [[1280, 720, 2560, 1440], [1920, 1080, 1920, 1080], [1920, 1080, 3840, 2160], [2560, 1440, 2560, 1440], [640, 360, 1280, 720]] as const) {
    const ladder = enhancementLadder('anime', strength, w, h, { width: sw, height: sh })
    expect(ladder.at(-1)!.kind).toBe('light')
    expect(new Set(ladder.map(plan => JSON.stringify(plan))).size).toBe(ladder.length)
    const cost = (plan: typeof ladder[number]) => plan.kind === 'light' ? 0 : ({ soft: 1, m: 2, vl: 6 }[plan.restore!]) + (plan.upscale ? 8 : 0)
    for (let i = 1; i < ladder.length; i++) expect(cost(ladder[i])).toBeLessThan(cost(ladder[i - 1]))
  }
})

test('轻量增强 sharpens by the chosen strength and enlarges only when there is something to enlarge', () => {
  expect(enhancementLadder('clarity', 'low', 1280, 720, { width: 2560, height: 1440 })).toEqual([{ kind: 'light', upscale: true, sharpness: 0.1, width: 2560, height: 1440, label: 'Lanczos 放大 + 锐化' }])
  expect(enhancementLadder('clarity', 'high', 1920, 1080, { width: 1920, height: 1080 })).toEqual([{ kind: 'light', upscale: false, sharpness: 0.8, width: 1920, height: 1080, label: '锐化' }])
  expect(CAS_SHARPNESS.low).toBeLessThan(CAS_SHARPNESS.medium)
  expect(CAS_SHARPNESS.medium).toBeLessThan(CAS_SHARPNESS.high)
})

test('the cost of a frame is held against the time between two frames of the stream', () => {
  expect(frameInterval(120, 2000)).toBeCloseTo(16.67, 1)
  expect(frameInterval(60, 2000)).toBeCloseTo(33.33, 1)
  // Not known, or absurd: 30 a second, and never less than 120 or more than 20 a second.
  expect(frameInterval(0, 2000)).toBeCloseTo(33.33, 1)
  expect(frameInterval(10_000, 2000)).toBeCloseTo(8.33, 1)
  expect(frameInterval(2, 2000)).toBe(50)
  expect(overBudget(14, 16.67)).toBe(false)
  expect(overBudget(15.1, 16.67)).toBe(true)
  expect(overBudget(20, 33.33)).toBe(false)
  const [plan] = enhancementLadder('anime', 'medium', 1280, 720, { width: 2560, height: 1440 })
  expect(enhancementDetail(plan, 1280, 720, undefined, 33.3, false)).toBe('修复 + 2 倍放大：1280×720 → 2560×1440')
  expect(enhancementDetail(plan, 1280, 720, 6.24, 16.67, false)).toBe('修复 + 2 倍放大：1280×720 → 2560×1440，每帧约 6.2 毫秒（每帧间隔 17 毫秒）')
  expect(enhancementDetail({ ...plan, upscale: false, width: 1280, height: 720, label: '修复' }, 1280, 720, 21.7, 33.3, true)).toBe('修复：1280×720，每帧约 22 毫秒（每帧间隔 33 毫秒）。显卡处理不过来，已自动降了一档')
  expect(enhancementDetail(plan, 1280, 720, 40, 33.3, true, true)).toContain('画面可能掉帧')
})


test('补帧: which frames get a picture between them, whether the display has room, and what it says it costs', async () => {
  const policy = await import('../src/renderer/src/interpolationPolicy')
  // The stream's frame time is the usual step between media times: one dropped frame does not change it.
  const times = Array.from({ length: 12 }, (_, i) => i / 30 + (i > 6 ? 1 / 30 : 0))
  expect(policy.streamInterval(times)).toBeCloseTo(33.33, 1)
  expect(policy.streamInterval([0, 1 / 30])).toBeUndefined()
  expect(policy.median([])).toBeUndefined()
  expect(policy.median([3, 1, 2, 10])).toBe(2.5)
  // No picture between frames that are not neighbours: a dropped frame, a jump back, the same frame twice.
  expect(policy.neighbours(1, 1 + 1 / 30, 33.3)).toBe(true)
  expect(policy.neighbours(1, 1 + 2 / 30, 33.3)).toBe(false)
  expect(policy.neighbours(1, 0.5, 33.3)).toBe(false)
  expect(policy.neighbours(1, 1, 33.3)).toBe(false)
  // Twice the stream's frames have to fit on the display.
  expect(policy.displayFastEnough(1000 / 60, 1000 / 30)).toBe(true)
  expect(policy.displayFastEnough(1000 / 60, 1000 / 60)).toBe(false)
  expect(policy.displayFastEnough(1000 / 144, 1000 / 60)).toBe(true)
  expect(policy.displayFastEnough(1000 / 360, 1000 / 60)).toBe(true)
  // The work has to be done before the next frame of the stream, with room to spare.
  expect(policy.overBudget(4, 33.3)).toBe(false)
  expect(policy.overBudget(16, 33.3)).toBe(false)
  expect(policy.overBudget(8, 16.7)).toBe(false)
  expect(policy.overBudget(28, 33.3)).toBe(true)
  expect(policy.overBudget(14, 16.7)).toBe(true)
  expect(policy.addedDelay(33.3, 3.3)).toBeCloseTo(19.95, 1)
  expect(policy.interpolationDetail(1920, 1080, {})).toBe('补帧 ×2（实验）：1920×1080。快速运动、字幕和场景切换处可能有拖影')
  expect(policy.interpolationDetail(1920, 1080, { sourceFps: 30, outputFps: 59.94, averageMs: 3.42, intervalMs: 33.3, between: 0.98 }))
    .toBe('补帧 ×2（实验）：1920×1080，30 → 59.9 帧/秒，其中 98% 的间隔补了帧，每对帧计算约 3.4 毫秒，画面比不补帧晚约 20 毫秒。快速运动、字幕和场景切换处可能有拖影')
})

test('a step down is kept as the plans that failed: a resized window never gets one of them back, and gets back what did not fail', async () => {
  const { ladderStep, asHeavy, capKey, enhancementBarText } = await import('../src/renderer/src/enhancementPolicy')
  const enlarged = enhancementLadder('anime', 'high', 1280, 720, { width: 2560, height: 1440 }) // 高质量+2x, 修复+2x, 修复, 柔和, 轻量
  const same = enhancementLadder('anime', 'high', 1280, 720, { width: 1400, height: 788 })       // 高质量, 修复, 柔和, 轻量
  expect(ladderStep(enlarged)).toBe(0); expect(ladderStep(same)).toBe(0)
  // Within one ladder each failure lands on the next plan, down to 轻量增强, which may always run.
  for (const ladder of [enlarged, same]) ladder.forEach((_, index) => expect(ladderStep(ladder, ladder.slice(0, index))).toBe(index))
  expect(ladderStep(same, same)).toBe(same.length - 1)
  // 高质量 + 2x and 修复 + 2x failed in the large window, then the window is made small: the 2x network is what was
  // too much, so the largest network is tried again by itself (this used to stay at 修复 for good).
  expect(same[ladderStep(same, enlarged.slice(0, 2))].label).toBe('高质量修复')
  // That failed too. Enlarged again: nothing with the largest network, nothing with 2x on 修复 or more.
  expect(enlarged[ladderStep(enlarged, [...enlarged.slice(0, 2), same[0]])].label).toBe('修复')
  // 修复 without 2x failed in the large window: 修复 and anything above it stays out in the small one as well.
  expect(same[ladderStep(same, enlarged.slice(0, 3))].label).toBe('柔和修复')
  // 高质量 failed in the small window, then enlarged: not 高质量 + 2x, but 修复 + 2x has not been tried.
  expect(enlarged[ladderStep(enlarged, [same[0]])].label).toBe('修复 + 2 倍放大')
  // Everything failed in one window: 轻量增强 in every other.
  expect(same[ladderStep(same, enlarged.slice(0, 4))].kind).toBe('light'); expect(enlarged[ladderStep(enlarged, same.slice(0, 3))].kind).toBe('light')
  expect(asHeavy(enlarged[0], enlarged[1])).toBe(true); expect(asHeavy(enlarged[1], enlarged[0])).toBe(false)
  expect(asHeavy(same[0], enlarged[0])).toBe(false); expect(asHeavy(enlarged[0], same[0])).toBe(true)
  expect(asHeavy(enlarged.at(-1)!, enlarged[0])).toBe(false)
  // The same failures in another order are the same thing to build for; one more is another.
  expect(capKey()).toBe('')
  expect(capKey([enlarged[0], same[0]])).toBe(capKey([same[0], enlarged[0]]))
  expect(new Set(enlarged.slice(0, 4).map((_, index) => capKey(enlarged.slice(0, index + 1)))).size).toBe(4)
  // On the bar: what is being done, in a few words.
  expect(enhancementBarText('修复 + 2 倍放大', false)).toBe('修复 + 2 倍放大')
  expect(enhancementBarText('Lanczos 放大 + 锐化', false)).toBe('放大 + 锐化')
  expect(enhancementBarText('柔和修复', true)).toBe('已降档：柔和修复')
})

test('补帧: a card that misses every second frame does not make a 60-frame stream look like a 30-frame one', async () => {
  const policy = await import('../src/renderer/src/interpolationPolicy')
  // Every frame caught: the step is the frame time.
  expect(policy.frameStep(1, 1 + 1 / 60, 1)).toBeCloseTo(16.67, 1)
  // Every second frame caught: the media time moved two frame times, the video put out two frames, the frame time is the same.
  expect(policy.frameStep(1, 1 + 2 / 60, 2)).toBeCloseTo(16.67, 1)
  const steps = Array.from({ length: 10 }, (_, i) => policy.frameStep(i * 2 / 60, (i + 1) * 2 / 60, 2)!)
  expect(policy.intervalOf(steps)).toBeCloseTo(16.67, 1)
  expect(policy.intervalOf(steps.slice(0, 2))).toBeUndefined()
  // A jump of the stream, or a count that is not there, gives nothing absurd.
  expect(policy.frameStep(1, 9, 1)).toBeUndefined()
  expect(policy.frameStep(1, 1, 1)).toBeUndefined()
  expect(policy.frameStep(1, 1 + 1 / 30, 0)).toBeCloseTo(33.33, 1)
})

test('补帧: a stream whose frame time cannot be measured is given up after a bounded number of frames, not 准备中 for ever', async () => {
  const { frameClock, frameStep, UNMEASURED_FRAMES_TO_STOP } = await import('../src/renderer/src/interpolationPolicy')
  // Frames fed to the clock frameInterpolation.ts uses, as it catches them: when the frame time is first known, and
  // at which frame it gives up (undefined: never, within the frames fed).
  const run = (fps: number, frames = 40) => {
    const clock = frameClock(); let known: number | undefined, gaveUp: number | undefined, interval: number | undefined
    for (let i = 0; i < frames; i++) {
      const out = clock(i ? frameStep((i - 1) / fps, i / fps, 1) : undefined)
      if (out.interval !== undefined && known === undefined) known = i + 1
      if (out.giveUp && gaveUp === undefined) gaveUp = i + 1
      interval = out.interval
    }
    return { known, gaveUp, interval }
  }
  // 30 and 3 frames a second are measured at the fourth frame and never given up.
  expect(run(30)).toEqual({ known: 4, gaveUp: undefined, interval: expect.closeTo(33.33, 1) })
  expect(run(3)).toMatchObject({ known: 4, gaveUp: undefined })
  // 2 or 1 a second never are, and are given up at the bound exactly.
  for (const fps of [2, 1]) expect(run(fps)).toEqual({ known: undefined, gaveUp: UNMEASURED_FRAMES_TO_STOP, interval: undefined })
  // A frame time once known stays when the steps after it say nothing (a stall, a jump): no giving up later.
  const clock = frameClock()
  for (let i = 0; i < 4; i++) clock(i ? 1000 / 30 : undefined)
  for (let i = 0; i < 40; i++) expect(clock(undefined)).toEqual({ interval: expect.closeTo(33.33, 1), giveUp: false })
})

test('a step down counts once for the plan that runs: slow frames before the cheaper one is in place change nothing', async () => {
  const { recordFailure, capKey, ladderStep } = await import('../src/renderer/src/enhancementPolicy')
  const ladder = enhancementLadder('anime', 'high', 1280, 720, { width: 2560, height: 1440 }) // 高质量+2x, 修复+2x, 修复, 柔和, 轻量
  const failed: Parameters<typeof recordFailure>[0] = []
  expect(recordFailure(failed, ladder[0])).toBe(true)
  const asked = capKey(failed)
  // The same plan is still running (its replacement is being made): counted again, the replacement would no longer
  // match what is asked for, and be thrown away and made again.
  expect(recordFailure(failed, ladder[0])).toBe(false); expect(recordFailure(failed, ladder[0])).toBe(false)
  expect(capKey(failed)).toBe(asked); expect(ladderStep(ladder, failed)).toBe(1)
  // Once the next plan runs and is too much as well, that is a new step.
  expect(recordFailure(failed, ladder[1])).toBe(true); expect(ladderStep(ladder, failed)).toBe(2)
  // A plan at least as heavy as one that failed is no news either.
  expect(recordFailure(failed, ladder[0])).toBe(false); expect(failed).toHaveLength(2)
})

test('the processed picture is on screen, and 对比 offered, by one rule: after a failed chain 超分 by itself', async () => {
  const { showsProcessed } = await import('../src/renderer/src/enhancementPolicy')
  type Status = 'off' | 'preparing' | 'active' | 'unavailable'
  const anime = (status: Status) => ({ mode: 'anime' as const, status }), off = { mode: 'off' as const, status: 'off' as const }
  const chain = (status: Status) => ({ on: true, status })
  // Both on and the chain runs: the chain decides (超分 inside it reports the same).
  expect(showsProcessed(anime('active'), chain('active'))).toBe(true)
  expect(showsProcessed(anime('preparing'), chain('preparing'))).toBe(false)
  // The chain failed (a 60-frame stream on a 60 Hz display, say): 超分 runs alone and is shown once it runs.
  expect(showsProcessed(anime('preparing'), chain('unavailable'))).toBe(false)
  expect(showsProcessed(anime('active'), chain('unavailable'))).toBe(true)
  // …and fails as well (no graphics card): the original picture.
  expect(showsProcessed(anime('unavailable'), chain('unavailable'))).toBe(false)
  // 补帧 alone: shown when it runs, the original picture when it failed.
  expect(showsProcessed(off, chain('active'))).toBe(true)
  expect(showsProcessed(off, chain('unavailable'))).toBe(false)
  // 超分 alone.
  expect(showsProcessed(anime('active'), { on: false, status: 'off' })).toBe(true)
  expect(showsProcessed(anime('active'), undefined)).toBe(true)
  expect(showsProcessed(off, { on: false, status: 'off' })).toBe(false)
  expect(showsProcessed(undefined, undefined)).toBe(false)
})