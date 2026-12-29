import { expect, test } from 'bun:test'
import { avatarInitial, biliThumbnail } from '../src/renderer/src/ThumbnailImage'
import { CommunityService, communityGateway, parseCommunityUser, parseFollowing, parseFollowingPage, parseMedals, type CommunityGateway } from '../src/main/bili/community'
import { parseInteraction } from '../src/main/bili/interactions'
import { displayFilter, normalizeDisplay } from '../src/renderer/src/displayPreferences'
import { BiliApiError, initHttp } from '../src/main/bili/http'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import type { CookieJar } from '../src/main/bili/cookies'
import { byLiveStatus } from '../src/shared/community'

test('the directory lists 直播中, then 轮播中, then the rest, each group in its saved order', () => {
  const rooms = [{ id: 1, liveStatus: 0 }, { id: 2, liveStatus: 2 }, { id: 3 }, { id: 4, liveStatus: 1 }, { id: 5, liveStatus: 2 }, { id: 6, liveStatus: 1 }, { id: 7, liveStatus: 0 }]
  const saved = rooms.map(room => room.id)
  expect(byLiveStatus(rooms).map(room => room.id)).toEqual([4, 6, 2, 5, 1, 3, 7])
  expect(rooms.map(room => room.id)).toEqual(saved)
})

const room = { roomId:456,shortId:0,anchorUid:789,anchorName:'主播',title:'',liveStatus:1 as const }
const rawMedals = () => ({ list:[{medal:{medal_id:10,target_id:999,medal_name:'远方',level:20,wearing_status:0,medal_color_start:0x5199ee},anchor_info:{nick_name:'另一位主播'},room_info:{room_id:123}}],special_list:[],total_number:1 })
function backend() {
  let uid=123,csrf='csrf',now=0,closed=false,medals=rawMedals(),failRefresh=false
  let onGet=async(_path:string)=>{},onPost=async()=>{}
  const gets:{path:string;params:Record<string,string|number>}[]=[],posts:{path:string;form:Record<string,string|number>}[]=[]
  const gateway:CommunityGateway={
    async get(path,params){gets.push({path,params});await onGet(path);if(path.endsWith('/panel')){if(failRefresh)throw Error('refresh failed');return medals}
      if(path.endsWith('/user'))return{uid:501,uname:'观众',desc:'简介'}
      return{rooms:[{room_id:456,uid:789,uname:'主播',title:'直播',face:'https://i0.hdslb.com/a.jpg',live_status:1}],not_living_num:4}},
    async post(path,form,check){await onPost();check();posts.push({path,form});return{}},
  }
  const service=new CommunityService({uid:()=>uid,csrf:()=>csrf,ensureChecked:async()=>{},room:()=>closed?undefined:room,gateway,now:()=>now})
  return{service,gets,posts,setUid:(value:number)=>{uid=value},setCsrf:(value:string)=>{csrf=value},setNow:(value:number)=>{now=value},close:()=>{closed=true},
    onGet:(fn:typeof onGet)=>{onGet=fn},onPost:(fn:typeof onPost)=>{onPost=fn},medals:(value:ReturnType<typeof rawMedals>)=>{medals=value},failRefresh:()=>{failRefresh=true}}
}
test('following and medals parse the actual web structures, deduplicate and reject malformed contracts',()=>{
  const parsed=parseFollowing({rooms:[{room_id:1,uid:2,uname:'主播',live_status:1,face:'javascript:bad'}, {room_id:1,uid:2}, {room_id:'bad',uid:9}],not_living_num:4},123)
  expect(parsed).toMatchObject({notLiveCount:4,fetchedAt:123,rooms:[{roomId:1,uid:2,liveStatus:1,face:undefined}]})
  expect(parseMedals(rawMedals(),1)).toMatchObject({page:1,hasMore:false,items:[{id:10,anchorUid:999,roomId:123,wearing:false,level:20}]})
  expect(()=>parseFollowing({list:[]})).toThrow()
  expect(()=>parseMedals({},1)).toThrow()
})
test('a page of every followed room reads the site\'s field names and says whether more follow',async()=>{
  const raw={totalPage:3,list:[{roomid:11,uid:21,uname:'在播',title:'标题',live_status:1,area_name_v2:'虚拟主播',face:'https://i0.hdslb.com/a.jpg'},
    {roomid:12,uid:22,uname:'没播',live_status:0},{roomid:13,uid:23,live_status:2},{roomid:12,uid:22},{roomid:'bad',uid:9},{roomid:14}]}
  expect(parseFollowingPage(raw,2)).toEqual({page:2,hasMore:true,rooms:[
    {roomId:11,uid:21,name:'在播',title:'标题',face:'https://i0.hdslb.com/a.jpg',liveStatus:1,area:'虚拟主播'},
    {roomId:12,uid:22,name:'没播',title:'',face:undefined,liveStatus:0,area:''},
    {roomId:13,uid:23,name:'主播 23',title:'',face:undefined,liveStatus:2,area:''}]})
  expect(parseFollowingPage(raw,3).hasMore).toBe(false)
  expect(parseFollowingPage({list:[],totalPage:9},1).hasMore).toBe(false)
  expect(()=>parseFollowingPage({rooms:[]},1)).toThrow()
  const gets:{path:string;params:Record<string,string|number>}[]=[]
  let uid=123
  const service=new CommunityService({uid:()=>uid,csrf:()=>'csrf',ensureChecked:async()=>{},room:()=>undefined,now:()=>0,
    gateway:{async get(path,params){gets.push({path,params});return raw},async post(){return{}}}})
  await Promise.all([service.followingPage(2),service.followingPage(2)]);await service.followingPage(3)
  expect(gets.map(g=>[g.path,g.params.page,g.params.page_size])).toEqual([['/xlive/web-ucenter/user/following',2,9],['/xlive/web-ucenter/user/following',3,9]])
  await expect(service.followingPage(0)).rejects.toThrow('页码')
  uid=0;await expect(service.followingPage(1)).rejects.toThrow('登录')
  expect(gets).toHaveLength(2)
})
test('the favorites page reads its rooms twenty to a request, answers from memory for 30 seconds and stops at a refusal',async()=>{
  let now=0,refuseFrom=Infinity,failChunk=-1
  const asked:number[][]=[]
  const service=new CommunityService({uid:()=>123,csrf:()=>'csrf',ensureChecked:async()=>{},room:()=>undefined,now:()=>now,
    gateway:{async get(){throw Error('no signed lookups here')},async post(){return{}}},
    roomsBase:async ids=>{
      const index=asked.push(ids)-1
      if(index>=refuseFrom)throw new BiliApiError(-352,'风控校验失败')
      if(index===failChunk)throw Error('网络连接失败')
      // 9 is not in the answer (an unknown room); the rest are, 7 without a title.
      return new Map(ids.filter(id=>id!==9).map(id=>[id,{roomId:id,anchorName:`主播${id}`,title:id===7?'':`标题${id}`,...(id===7?{titleUnavailable:true}:{}),liveStatus:(id%2) as 0|1}]))
    }})
  const ids=Array.from({length:45},(_,i)=>i+1)
  const first=await service.roomStates(ids)
  // A hundred favorites used to be a hundred signed requests a minute; 45 are three unsigned ones.
  expect(asked.map(chunk=>chunk.length)).toEqual([20,20,5])
  expect(first.failed).toEqual([])
  expect(first.rooms.map(room=>room.roomId)).toEqual(ids.filter(id=>id!==9))
  expect(first.rooms.find(room=>room.roomId===7)).toEqual({roomId:7,anchorName:'主播7',title:'',titleUnavailable:true,liveStatus:1,fetchedAt:0})
  // Within 30 seconds nothing is asked again; 9, never answered, is asked each time; 刷新 asks for everything.
  now=29_999;await service.roomStates(ids)
  expect(asked.slice(3)).toEqual([[9]])
  await service.roomStates([1,2],true)
  expect(asked.slice(4)).toEqual([[1,2]])
  now=60_000
  // A failed request reports its rooms; the others still come.
  failChunk=6
  const partial=await service.roomStates(ids)
  expect(asked.slice(5).map(chunk=>chunk.length)).toEqual([20,20,5])
  expect(partial.failed).toEqual(ids.slice(20,40))
  expect(partial.rooms.length).toBe(44-20)
  // Refused for asking too often: no further request, the rest reported failed.
  now=120_000;refuseFrom=asked.length+1
  const refused=await service.roomStates(ids)
  expect(asked.length).toBe(refuseFrom+1)
  expect(refused.failed).toEqual(ids.slice(20))
  // Another account: nothing is answered from the previous one's memory.
  service.reset();asked.length=0;refuseFrom=Infinity;failChunk=-1
  await service.roomStates([1])
  expect(asked).toEqual([[1]])
  await expect(service.roomStates([0])).rejects.toThrow('无效的直播间列表')
  await expect(service.roomStates(Array.from({length:101},(_,i)=>i+1))).rejects.toThrow('无效的直播间列表')
})
test('cards mask mystery users and validate the returned identity',()=>{
  expect(parseCommunityUser({uid:501,uname:'private',is_mystery:true,face:'https://i0.hdslb.com/a.jpg'},501)).toEqual({uid:0,name:'神秘观众',mystery:true,description:'该用户隐藏了身份'})
  expect(parseCommunityUser({uid:501,uname:'观众',follow_num:20,attention_num:4,uinfo_medal:{name:'牌子',level:3}},501)).toMatchObject({name:'观众',followers:20,following:4,medal:{name:'牌子',level:3}})
  expect(()=>parseCommunityUser({uid:502},501)).toThrow()
})
test('on-demand requests coalesce, cache with TTL and are isolated after account resets',async()=>{
  const b=backend()
  await Promise.all([b.service.following(),b.service.following()])
  expect(b.gets).toHaveLength(1)
  await b.service.following();expect(b.gets).toHaveLength(1)
  b.setNow(30001);await b.service.following();expect(b.gets).toHaveLength(2)
  await Promise.all([b.service.user(456,501),b.service.user(456,501)])
  expect(b.gets.filter(g=>g.path.endsWith('/user'))).toHaveLength(1)
  b.setUid(456);b.service.reset();await b.service.following();expect(b.gets).toHaveLength(4)
})
test('login and open-room requirements fail before requests; stale reads cannot cross a session switch',async()=>{
  const b=backend();b.setUid(0)
  await expect(b.service.following()).rejects.toThrow('登录')
  expect(b.gets).toHaveLength(0)
  b.setUid(123);b.close();await expect(b.service.user(456,501)).rejects.toThrow('关闭')
  const c=backend();c.onGet(async()=>{c.setUid(999);c.service.reset()})
  await expect(c.service.following()).rejects.toThrow('账号已变化')
})
test('wearing uses an owned medal and the CURRENT room anchor, never the selected medals owner as target_id',async()=>{
  const b=backend()
  await expect(b.service.wear(456,10)).rejects.toThrow('先从')
  await b.service.medals(456)
  expect(b.posts).toHaveLength(0)
  await b.service.wear(456,10)
  expect(b.posts).toEqual([{path:'/xlive/app-ucenter/v1/fansMedal/wear',form:{medal_id:10,target_id:789,csrf:'csrf',csrf_token:'csrf'}}])
  await b.service.wear(456,null)
  expect(b.posts[1]).toMatchObject({path:'/xlive/app-ucenter/v1/fansMedal/take_off',form:{target_id:789}})
})
test('removed medals, changed sessions or room closure before the write never send a POST',async()=>{
  for(const fail of ['removed','session','room'] as const){
    const b=backend();await b.service.medals(456)
    if(fail==='removed')b.medals({list:[],special_list:[],total_number:0})
    else b.onPost(async()=>{if(fail==='session')b.setCsrf('changed');else b.close()})
    await expect(b.service.wear(456,10)).rejects.toThrow()
    expect(b.posts).toHaveLength(0)
  }
})
test('medal writes serialize and successful writes survive view-refresh failures without retrying',async()=>{
  const b=backend();await b.service.medals(456)
  let release:()=>void=()=>{}
  b.onPost(()=>new Promise<void>(resolve=>{release=resolve}))
  const first=b.service.wear(456,10)
  await Bun.sleep(0)
  await expect(b.service.wear(456,null)).rejects.toThrow('正在切换')
  b.failRefresh();release()
  expect((await first).items[0].wearing).toBe(true)
  expect(b.posts).toHaveLength(1)
})

test('a medal read started before a successful switch cannot restore the old wearing state',async()=>{
  let release:(value:unknown)=>void=()=>{},switched=false,pageTwoReads=0
  const gateway:CommunityGateway={
    async get(_path,params){
      if(params.page===2){
        pageTwoReads++
        if(pageTwoReads===1)return new Promise(resolve=>{release=resolve})
      }
      const raw=rawMedals();raw.list[0].medal.wearing_status=switched?1:0
      return raw
    },
    async post(_path,_form,check){check();switched=true;return{}},
  }
  const service=new CommunityService({uid:()=>123,csrf:()=>'csrf',ensureChecked:async()=>{},room:()=>room,gateway})
  await service.medals(456)
  const stale=service.medals(456,2)
  const outcome=stale.then(()=>undefined,error=>error as Error)
  await Bun.sleep(0)
  expect((await service.wear(456,10)).items[0].wearing).toBe(true)
  release(rawMedals());expect((await outcome)?.message).toContain('粉丝牌已更新')
  expect((await service.medals(456,2)).items[0].wearing).toBe(true)
  expect(pageTwoReads).toBe(2)
})

test('gateway signs reads, uses existing cookie/referrer and sends CSRF forms once after the session check',async()=>{
  const original=globalThis.fetch,requests:{url:URL;init:RequestInit|undefined}[]=[]
  initHttp({get:()=>undefined,header:()=>'test=fake',applySetCookie:()=>false} as unknown as CookieJar)
  invalidateWbiKey()
  try{
    globalThis.fetch=(async(input,init)=>{
      const url=new URL(String(input));requests.push({url,init})
      const data=url.pathname.endsWith('/nav')?{wbi_img:{img_url:'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png',sub_url:'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png'}}:{}
      return new Response(JSON.stringify({code:0,data}))
    }) as typeof fetch
    await communityGateway.get('/xlive/app-ucenter/v2/card/user',{uid:501,ruid:789})
    const get=requests.at(-1)!
    expect(get.url.searchParams.get('w_rid')).toMatch(/^[a-f0-9]{32}$/)
    expect(get.init?.headers).toMatchObject({Cookie:'test=fake',Referer:'https://live.bilibili.com/'})
    await expect(communityGateway.post('/xlive/app-ucenter/v1/fansMedal/wear',{medal_id:10},()=>{throw Error('changed')})).rejects.toThrow('changed')
    expect(requests).toHaveLength(2)
    await communityGateway.post('/xlive/app-ucenter/v1/fansMedal/wear',{medal_id:10,target_id:789,csrf:'fake'},()=>{})
    expect(requests).toHaveLength(3)
    expect(requests[2].init?.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(String(requests[2].init?.body)))).toEqual({medal_id:'10',target_id:'789',csrf:'fake'})
  }finally{globalThis.fetch=original;invalidateWbiKey()}
})
test('display filtering is literal and local, covers SCs and users, and leaves source history untouched',()=>{
  const prefs=normalizeDisplay({blockedKeywords:[' AD ','AD','[x]'],blockedUsers:[{uid:1,name:'a'},{uid:1,name:'a'}],entryHints:false})
  expect(prefs.blockedUsers).toHaveLength(1)
  const source:any[]=[{kind:'danmaku',uid:1,text:'ok'},{kind:'danmaku',uid:2,text:'an ad'},{kind:'superchat',uid:2,text:'[x]'},{kind:'gift',uid:3},{kind:'system',text:'AD'}]
  expect(source.filter(displayFilter(prefs).event)).toHaveLength(2)
  expect(source).toHaveLength(5)
})

const variable=(input:number|bigint):number[]=>{let n=BigInt(input),out:number[]=[];do{let b=Number(n&127n);n>>=7n;if(n)b|=128;out.push(b)}while(n);return out}
const integer=(tag:number,value:number)=>[...variable(tag*8),...variable(value)]
const bytes=(tag:number,value:Uint8Array|number[])=>[...variable(tag*8+2),...variable(value.length),...value]
const str=(tag:number,value:string)=>bytes(tag,Buffer.from(value))
test('entry/follow interactions decode legacy, entry effects and current protobuf, without decrypting masked users',()=>{
  const now=Date.now()
  expect(parseInteraction(456,'INTERACT_WORD',{uid:1,uname:'观众',msg_type:2,timestamp:now},now)).toMatchObject({uid:1,name:'观众',action:'follow'})
  expect(parseInteraction(456,'ENTRY_EFFECT',{uid:1,copy_writing:'<%观众%> 来了',privilege_type:3},now)).toMatchObject({name:'观众',guardLevel:3,action:'enter'})
  const user=[...integer(1,22),...bytes(2,str(1,'新版观众'))]
  const packet=[...integer(1,22),...str(2,'旧字段名'),...integer(5,1),...integer(7,Math.floor(now/1000)),...bytes(22,user)]
  expect(parseInteraction(456,'INTERACT_WORD_V2',{pb:Buffer.from(packet).toString('base64')},now)).toMatchObject({uid:22,name:'新版观众',action:'enter'})
  const masked=[...packet,...integer(21,1)]
  expect(parseInteraction(456,'INTERACT_WORD_V2',{pb:Buffer.from(masked).toString('base64')},now)).toMatchObject({uid:0,name:'神秘观众'})
  for(const pb of ['!bad','',Buffer.from([10,200]).toString('base64'),'A'.repeat(65537)])expect(parseInteraction(456,'INTERACT_WORD_V2',{pb},now)).toBeUndefined()
  expect(parseInteraction(456,'INTERACT_WORD',{msg_type:3,uname:'分享'})).toBeUndefined()
})
test('avatar initials preserve the first complete character of a display name', () => {
  expect(avatarInitial('青禾')).toBe('青')
  expect(avatarInitial(' 🌙 月夜')).toBe('🌙')
  expect(avatarInitial('👩🏽‍💻 小吴')).toBe('👩🏽‍💻')
  expect(avatarInitial('🇳🇴 北海')).toBe('🇳🇴')
  expect(avatarInitial('E\u0301lodie')).toBe('E\u0301')
  expect(avatarInitial('')).toBe('')
  expect(avatarInitial('　 ')).toBe('')
})
test('only plain static Bilibili avatar URLs get a thumbnail suffix', () => {
  const avatar = 'https://i0.hdslb.com/bfs/face/member/noface.jpg'
  expect(biliThumbnail(avatar, 96)).toBe(avatar + '@96w_96h_1c.webp')
  for (const source of [avatar + '?signed=1', avatar + '@48w.jpg', avatar.replace('.jpg', '.gif'),
    avatar.replace('i0.hdslb.com', 'example.invalid'), avatar.replace('/face/', '/other/'), 'data:image/png;base64,abc']) {
    expect(biliThumbnail(source, 96)).toBe(source)
  }
  // Dynamics' pictures and video covers; without crop the copy keeps its shape.
  const picture = 'https://i0.hdslb.com/bfs/new_dyn/abc.png', cover = 'https://i1.hdslb.com/bfs/archive/def.jpg'
  expect(biliThumbnail(picture, 240)).toBe(picture + '@240w_240h_1c.webp')
  expect(biliThumbnail(cover, 640, false)).toBe(cover + '@640w.webp')
  expect(biliThumbnail('https://i0.hdslb.com/bfs/new_dyn/', 240)).toBe('https://i0.hdslb.com/bfs/new_dyn/')
})
