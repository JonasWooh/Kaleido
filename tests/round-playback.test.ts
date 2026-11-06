import { expect, spyOn, test } from 'bun:test'
import { getPlayInfo, parseRoundPlay, type StreamSource } from '../src/main/bili/stream'
import type { biliData } from '../src/main/bili/http'
import { StreamProxy } from '../src/main/stream-proxy'
import { canEnhancePlayer, streamUrl } from '../src/shared/player'
import { playRound, roundPosition } from '../src/renderer/src/roundPlayback'
import { enhancementSize } from '../src/renderer/src/enhancementPolicy'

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
