import type { FavoriteRoom } from '@shared/community'
import type { AppSettings } from '@shared/types'
import { createContext, useEffect, useState } from 'react'
import { normalizeFavorites } from '../../shared/favorites'
import { STORAGE_KEYS } from '../../shared/storageKeys'
export { normalizeFavorites } from '../../shared/favorites'
export const ReminderSettings = createContext<Pick<AppSettings, 'liveReminders' | 'dynamicReminders'> | undefined>(undefined)
const KEY=STORAGE_KEYS.favorites
const CHANGED='favorite-rooms-changed'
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
