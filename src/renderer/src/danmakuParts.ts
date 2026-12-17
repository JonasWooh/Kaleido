import type { InlineEmot } from '@shared/types'

/** A piece of a danmaku's text: words, or an inline emoticon drawn `width` em wide (fixed, so a line measures the same before its images load). */
export type DanmakuPart = { text: string } | { url: string; label: string; width: number }

const TOKEN = /(\[[^\]\r\n]{1,40}\])/g

/**
 * The text with its `[token]` emoticons as images, for the pictures' danmaku and the overlay. Only https images: the
 * rest stay words. Widths follow the image's shape, between 1 and 3 em.
 */
export function danmakuParts(text: string, emots: Readonly<Record<string, InlineEmot>> | undefined): DanmakuPart[] {
  if (!emots) return text ? [{ text }] : []
  const parts: DanmakuPart[] = []
  for (const part of text.split(TOKEN)) {
    if (!part) continue
    const emote = Object.hasOwn(emots, part) ? emots[part] : undefined
    const last = parts.at(-1)
    if (emote && /^https:\/\//i.test(emote.url)) parts.push({ url: emote.url, label: part, width: emoteWidth(emote) })
    else if (last && 'text' in last) last.text += part
    else parts.push({ text: part })
  }
  return parts
}

function emoteWidth(emote: Pick<InlineEmot, 'width' | 'height'>): number {
  const ratio = emote.width / Math.max(1, emote.height)
  return Number.isFinite(ratio) && ratio > 0 ? Math.max(1, Math.min(3, 1.15 * ratio)) : 1.15
}
