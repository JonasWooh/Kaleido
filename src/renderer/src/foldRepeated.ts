import type { ChatEvent } from '@shared/types'
import type { DisplayPreferences } from '@shared/community'

export interface MessageRow { event: ChatEvent; count: number; endTs: number }
/** Consecutive, exact matches only. Each segment is anchored to its first message, never extended by arrivals. */
export function foldRepeated(events: ChatEvent[], preferences: DisplayPreferences): MessageRow[] {
  const rows: MessageRow[]=[]
  let run: ChatEvent[]=[]
  let runEmots=''
  const flush=() => {
    if(!run.length)return
    if(run.length>=preferences.mergeMinCount) rows.push({event:run[0],count:run.length,endTs:run.at(-1)!.ts})
    else for(const event of run)rows.push({event,count:1,endTs:event.ts})
    run=[]
  }
  for(const event of events){
    if(!preferences.mergeRepeated || event.kind!=='danmaku'){flush();rows.push({event,count:1,endTs:event.ts});continue}
    const first=run[0]
    const emots=event.emots?JSON.stringify(Object.entries(event.emots).sort(([a],[b])=>a.localeCompare(b))):''
    if(first && (first.kind!=='danmaku' || event.text!==first.text || event.emoteUrl!==first.emoteUrl || emots!==runEmots || event.roomId!==first.roomId || event.ts<first.ts || event.ts-first.ts>=preferences.mergeWindowSeconds*1000))flush()
    if(!run.length)runEmots=emots
    run.push(event)
  }
  flush()
  return rows
}
