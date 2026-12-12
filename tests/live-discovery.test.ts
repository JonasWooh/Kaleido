import { expect, test } from 'bun:test'
import { LiveDiscoveryService, liveSearchUrl, parseLiveDiscovery } from '../src/main/bili/live-discovery'
import type { LiveDiscoveryQuery } from '../src/shared/liveDiscovery'
import { nextScrollingLane, scrollingFlight } from '../src/renderer/src/scrollingLanes'

const search = (keyword: string, mode = 'all' as 'all' | 'anchor' | 'room', page = 1): LiveDiscoveryQuery => ({ kind: 'search', keyword, mode, page })
const row = { roomid: 123, short_id: '7', uname: '示例', title: '<em class="keyword">直播</em> &amp; 回放', live_status: 0, face: '//i0.hdslb.com/bfs/face/a.jpg' }
const preview = { numResults: 2, page: 1, result: { live_user: [row], live_room: [row] }, pageinfo: { live_user: { numPages: 30 }, live_room: { numPages: 2 } } }

test('the combined result is a preview and the anchor endpoint uses its own page count', () => {
  const response = parseLiveDiscovery(search('示例'), preview)
  expect(response).toMatchObject({ kind: 'preview', anchors: [{ roomId: 123, shortId: 7, liveStatus: 0, title: '直播 & 回放', picture: 'https://i0.hdslb.com/bfs/face/a.jpg' }] })
  expect(parseLiveDiscovery(search('示例', 'anchor', 5), { page: 5, numPages: 5, result: [row] })).toMatchObject({
    kind: 'page', page: { page: 5, hasMore: false },
  })
  expect(parseLiveDiscovery(search('示例', 'room'), preview)).toMatchObject({ kind: 'page', page: { page: 1, hasMore: true } })
  expect(() => parseLiveDiscovery(search('示例', 'room'), { page: 1, numResults: 2, result: 'invalid' })).toThrow('格式变化')
})

test('only typed room IDs, official pictures and known sorts reach discovery cards', () => {
  const parsed = parseLiveDiscovery({ kind: 'area', parentId: 9, areaId: 744, page: 1 }, {
    list: [{ ...row, live_status: undefined, face: 'https://lookalike.hdslb.com.invalid/a' }, row, { ...row, roomid: '1e7' }], count: 31,
  })
  expect(parsed).toMatchObject({ kind: 'page', page: { hasMore: true, cards: [{ roomId: 123, liveStatus: 1, picture: undefined }] } })
  expect(parseLiveDiscovery({ kind: 'areas' }, { data: [{ id: 9, name: '虚拟主播', list: [{ id: '744', name: '虚拟Singer' }] }] }))
    .toEqual({ kind: 'areas', areas: [{ id: 9, name: '虚拟主播', children: [{ id: 744, name: '虚拟Singer' }] }] })
  const url = new URL(liveSearchUrl(' live&site=external '))
  expect(url.hostname).toBe('search.bilibili.com')
  expect([...url.searchParams.entries()]).toEqual([['keyword', 'live&site=external']])
})

test('the area endpoint uses the total room count and stops after the last page', () => {
  const query = { kind: 'area' as const, parentId: 9, areaId: 744, page: 1 }
  const first = { count: 31, list: Array.from({ length: 30 }, (_, i) => ({ ...row, roomid: i + 1 })) }
  expect(parseLiveDiscovery(query, first)).toMatchObject({ kind: 'page', page: { page: 1, hasMore: true } })
  expect(parseLiveDiscovery({ ...query, page: 2 }, { count: '31', list: [row] })).toMatchObject({ kind: 'page', page: { page: 2, hasMore: false } })
  expect(parseLiveDiscovery({ ...query, page: 3 }, { count: 31, list: [] })).toEqual({ kind: 'page', page: { page: 3, cards: [], hasMore: false } })
})

test('cancelled views keep shared work alive; abandoned queries do not consume a slot or refill the cache', async () => {
  const reads: { signal: AbortSignal; complete: (data: unknown) => void }[] = []
  const service = new LiveDiscoveryService((_query, signal) => new Promise(resolve => reads.push({ signal, complete: resolve })))
  const left = service.read('left', 1, search('shared'))
  const right = service.read('right', 1, search('shared'))
  expect(reads).toHaveLength(1)
  service.cancel('left', 1)
  expect(reads[0].signal.aborted).toBe(false)
  const obsolete = service.read('left', 2, search('obsolete')).catch(error => error)
  const current = service.read('left', 3, search('latest'))
  expect(reads).toHaveLength(3)
  expect(reads[1].signal.aborted).toBe(true)
  reads.forEach(read => read.complete(preview))
  expect(await obsolete).toBeInstanceOf(DOMException)
  expect(await left).toEqual(await right)
  expect(await current).toMatchObject({ kind: 'preview' })
  await service.read('left', 4, search('latest'))
  expect(reads).toHaveLength(3)
  const again = service.read('left', 5, search('obsolete'))
  expect(reads).toHaveLength(4)
  reads[3].complete(preview)
  await again
})

test('changing accounts aborts old discovery and prevents old results from being cached', async () => {
  const reads: { signal: AbortSignal; complete: (data: unknown) => void }[] = []
  const service = new LiveDiscoveryService((_query, signal) => new Promise(resolve => reads.push({ signal, complete: resolve })))
  const before = service.read('pane', 1, search('same')).catch(error => error)
  service.reset()
  const after = service.read('pane', 2, search('same'))
  expect(reads[0].signal.aborted).toBe(true)
  reads[0].complete(preview)
  expect(await before).toBeInstanceOf(DOMException)
  reads[1].complete({ numResults: 0, result: {} })
  expect(await after).toEqual({ kind: 'preview', anchors: [], rooms: [] })
})

test('a scrolling track opens only after its previous line plus its gap enters the viewport', () => {
  const first = scrollingFlight(0, 600, 76, 50, 100)
  expect(nextScrollingLane([first], 2, 600, 900, 24)).toBe(1)
  expect(nextScrollingLane([first], 3, 600, 900, 24, 2)).toBe(2)
  expect(nextScrollingLane([first], 2, 600, 900, 24, 2)).toBe(-1)
  expect(nextScrollingLane([first], 1, 600, 1000, 24)).toBe(-1)
  expect(nextScrollingLane([first], 1, 600, 1050, 24)).toBe(0)
})
