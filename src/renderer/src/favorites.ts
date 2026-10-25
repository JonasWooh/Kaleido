import type { FavoriteRoom } from '@shared/community'
const KEY='favoriteRooms.v1'
export function normalizeFavorites(value: unknown): FavoriteRoom[] {
  if(!Array.isArray(value))return[]
  return [...new Map(value.filter(v=>v && Number.isSafeInteger(v.roomId) && v.roomId>0)
    .map(v=>[v.roomId,{roomId:v.roomId,name:typeof v.name==='string'?v.name.trim().slice(0,80):''}])).values()].slice(0,100)
}
export function readFavorites(): FavoriteRoom[] {
  try{return normalizeFavorites(JSON.parse(localStorage.getItem(KEY)??'[]'))}catch{return[]}
}
export function saveFavorites(value: FavoriteRoom[]): void { localStorage.setItem(KEY,JSON.stringify(normalizeFavorites(value))) }
