import type { FavoriteRoom } from '@shared/community'
import { useEffect, useState } from 'react'
const KEY='favoriteRooms.v1'
const CHANGED='favorite-rooms-changed'
export function normalizeFavorites(value: unknown): FavoriteRoom[] {
  if(!Array.isArray(value))return[]
  return [...new Map(value.filter(v=>v && Number.isSafeInteger(v.roomId) && v.roomId>0)
    .map(v=>[v.roomId,{roomId:v.roomId,name:typeof v.name==='string'?v.name.trim().slice(0,80):''}])).values()].slice(0,100)
}
export function readFavorites(): FavoriteRoom[] {
  try{return normalizeFavorites(JSON.parse(localStorage.getItem(KEY)??'[]'))}catch{return[]}
}
export function saveFavorites(value: FavoriteRoom[]): void {
  localStorage.setItem(KEY,JSON.stringify(normalizeFavorites(value)))
  if(typeof window!=='undefined')window.dispatchEvent(new Event(CHANGED))
}
export function useFavorites(): FavoriteRoom[] {
  const [favorites,setFavorites]=useState(readFavorites)
  useEffect(()=>{
    const read=()=>{const next=readFavorites();setFavorites(current=>JSON.stringify(current)===JSON.stringify(next)?current:next)}
    const storage=(event:StorageEvent)=>{if(event.key===KEY || event.key===null)read()}
    window.addEventListener(CHANGED,read);window.addEventListener('storage',storage)
    read()
    return()=>{window.removeEventListener(CHANGED,read);window.removeEventListener('storage',storage)}
  },[])
  return favorites
}
