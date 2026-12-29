import { expect, test } from 'bun:test'
import { normalizeFavorites, moveFavorite, saveOrder, showFavorites, validFavorites } from '../src/shared/favorites'
import { preferenceFile, mergePreferences } from '../src/shared/preferences'

const rooms = [1,2,3,4,5].map(roomId => ({ roomId, name: '收藏' + roomId }))
const rank = (items: { roomId: number }[]) => items.map(r => r.roomId)
test('old favorites keep live priority, pins stay on top, manual slots are not moved on status updates', () => {
  expect(normalizeFavorites(rooms)).toEqual(rooms)
  const rows = rooms.map((r,i) => ({...r, liveStatus: [0,0,1,0,2][i]}))
  expect(rank(showFavorites(rows, rooms))).toEqual([3,5,1,2,4])
  const pinned = rooms.map(r => ({ ...r, pinned: r.roomId === 4 }))
  expect(rank(showFavorites(rows, pinned))).toEqual([4,3,5,1,2])
  const manual = saveOrder(pinned,true)
  const saved = normalizeFavorites([...manual].reverse())
  expect(rank(saved)).toEqual([4,1,2,3,5])
  const current = saved.map(r => ({ ...r, liveStatus: r.roomId === 5 ? 1 : 0 }))
  expect(rank(showFavorites(current, saved))).toEqual([4,1,2,3,5])
  expect(rank(showFavorites(current, saveOrder(saved,false)))).toEqual([4,5,1,2,3])
})
test('reordering never changes a pin or a reminder, even at a group boundary', () => {
  const rows = rooms.map((r,i) => ({ ...r, pinned: i < 2, appOnly: true, live: false, dynamics: false }))
  expect(moveFavorite(rows,1,99)).toBe(rows)
  expect(moveFavorite(rows,2,-1)).toBe(rows)
  expect(moveFavorite(rows,3,NaN)).toBe(rows)
  expect(rank(moveFavorite(rows,0,4))).toEqual([2,1,3,4,5])
  const ordered = saveOrder(moveFavorite(rows,4,0),true)
  expect(rank(ordered)).toEqual([1,2,5,3,4])
  const fresh = normalizeFavorites([...ordered.filter(r=>r.roomId!==3), {roomId:9,name:'新'}])
  expect(fresh.map(r=>r.position)).toEqual([0,1,2,3,4])
  expect(fresh[2]).toEqual({roomId:5,name:'收藏5',position:2,appOnly:true,live:false,dynamics:false})
  expect(normalizeFavorites(fresh)).toEqual(fresh)
  expect(rank(rows)).toEqual([1,2,3,4,5])
})
test('the settings transfer keeps the chosen sort and rejects malformed ranks', () => {
  for (const bad of [{pinned:1},{position:100},{position:-1},{position:'1'},{position:0.5},{position:NaN}]) {
    expect(validFavorites([{...rooms[0],...bad}])).toBe(false)
    expect(()=>preferenceFile({favorites:[{...rooms[0],...bad} as never]})).toThrow('收藏')
  }
  const current=preferenceFile({favorites:saveOrder([rooms[1],rooms[0]],true)})
  const incoming=preferenceFile({favorites:saveOrder([{...rooms[4],pinned:true}, rooms[3], rooms[2]],true)})
  const merged=mergePreferences(current,incoming,['favorites'],'merge')
  expect(rank(merged.groups.favorites!)).toEqual([5,2,1,4,3])
  expect(merged.groups.favorites!.map(r=>r.position)).toEqual([0,1,2,3,4])
  expect(mergePreferences(current,incoming,['favorites'],'replace').groups.favorites).toEqual(incoming.groups.favorites)
})
