import type { ChatEvent } from '@shared/types'

/**
 * What 「复制内容」 copies from a message. A gift combo row is its first send (foldRepeated.ts keeps that event), so the
 * count it shows, the combo's running total, is given separately; without it the first send's own count would be copied.
 */
export function eventText(event: ChatEvent, comboNum?: number): string {
  switch (event.kind) {
    case 'danmaku': case 'superchat': case 'system': return event.text
    case 'gift': return `${event.giftName} ×${comboNum ?? event.num}`
    default: return ''
  }
}
