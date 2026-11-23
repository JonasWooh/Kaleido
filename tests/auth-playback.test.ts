import { expect, test } from 'bun:test'
import { AuthService } from '../src/main/bili/auth'
import { initHttp } from '../src/main/bili/http'
import type { CookieJar } from '../src/main/bili/cookies'
import { PlaybackCoordinator } from '../src/main/playback'
import { StreamProxy } from '../src/main/stream-proxy'
import { streamUrl } from '../src/shared/player'

test('concurrent auth reads coalesce; late nav responses and cookies cannot restore a logged-out identity', async () => {
  const cookies = new Map([['SESSDATA', 'old-session']])
  let applied = 0, calls = 0, resolve!: (response: Response) => void
  const jar = { loginRevision: 0, get: (name: string) => cookies.get(name), header: () => '', save: async () => {},
    clearLogin: async () => { cookies.clear(); jar.loginRevision++ }, applySetCookie: () => { applied++; return false } } as unknown as CookieJar
  const fetchBefore = globalThis.fetch
  globalThis.fetch = (() => { calls++; return new Promise<Response>(done => { resolve = done }) }) as typeof fetch
  initHttp(jar)
  try {
    const auth = new AuthService(jar), first = auth.status(), second = auth.status()
    expect(calls).toBe(1)
    await auth.logout()
    resolve(Response.json({ code: 0, data: { isLogin: true, mid: 123, uname: 'old account' } }, { headers: { 'Set-Cookie': 'SESSDATA=old-session' } }))
    expect(await first).toEqual({ loggedIn: false }); expect(await second).toEqual({ loggedIn: false })
    expect(auth.uid).toBe(0); expect(cookies.has('SESSDATA')).toBe(false); expect(applied).toBe(0)
  } finally { globalThis.fetch = fetchBefore }
})

test('playback ownership spans clients; old releases and delayed source reads cannot start a superseded stream', async () => {
  const coordinator = new PlaybackCoordinator(() => {})
  let finish!: () => void, requests = 0
  const sourceGate = new Promise<void>(resolve => { finish = resolve })
  const proxy = new StreamProxy({ userAgent: 'test', canPlay: (room, owner) => coordinator.canPlay(room, owner),
    playInfo: async roomId => { await sourceGate; return { roomId, liveStatus: 1, qn: 400, qualities: [], urls: ['https://test.invalid/stream'] } },
    fetch: async () => { requests++; return new Response('stream') } })
  coordinator.claim('main', 1, 10)
  const old = proxy.handle(new Request(streamUrl(1, 400, 1, 'main')))
  coordinator.claim('popout', 2, 11); coordinator.release('main', 10); finish()
  expect((await old).status).toBe(409); expect(requests).toBe(0)
  expect(coordinator.canPlay(2, 'popout')).toBe(true)
  expect((await proxy.handle(new Request(streamUrl(1, 400, 2, 'main')))).status).toBe(409)
  coordinator.releaseClient(11); expect(coordinator.canPlay(2, 'popout')).toBe(false)
})

test('WBI and buvid initializations share pending work and invalidate stale results', async () => {
  const { signWbi, invalidateWbiKey } = await import('../src/main/bili/wbi')
  const cookies = new Map<string,string>(); let saves=0, nav=0, spi=0
  let finishSave!: () => void
  const keychainDecision = new Promise<void>(resolve => { finishSave = resolve })
  const jar = {get:(key:string)=>cookies.get(key),set:(key:string,value:string)=>cookies.set(key,value),header:()=>'',applySetCookie:()=>false,save:async()=>{saves++; await keychainDecision},clearLogin:async()=>{cookies.clear()}} as unknown as CookieJar
  initHttp(jar); invalidateWbiKey()
  const before=globalThis.fetch
  globalThis.fetch=(async (url: string) => {
    await Bun.sleep(5)
    if(url.includes('/nav')) { nav++; return Response.json({code:0,data:{wbi_img:{img_url:'https://test.invalid/abcdefghijklmnopqrstuvwxyz012345.png',sub_url:'https://test.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png'}}}) }
    spi++;return Response.json({code:0,data:{b_3:'fixture3',b_4:'fixture4'}})
  }) as typeof fetch
  try {
    await Promise.all(Array.from({length:8},()=>signWbi({id:1})));expect(nav).toBe(1)
    const auth=new AuthService(jar)
    await Promise.all(Array.from({length:8},()=>auth.ensureBuvid()));expect(spi).toBe(1);expect(saves).toBe(1)
    // Room joins can use the in-memory identity while persistent storage is still waiting for the user.
    finishSave()
    cookies.clear();const stale=auth.ensureBuvid();await auth.logout();await expect(stale).rejects.toThrow('会话已变化');expect(cookies.has('buvid3')).toBe(false)
  } finally {globalThis.fetch=before;invalidateWbiKey()}
})
