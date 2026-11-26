import { type ReactNode, useState } from 'react'

type Emote = string | { url: string; large?: boolean }
const escape = (code: string): string => code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Text with its emote codes (`[doge]`) drawn as pictures; a picture that fails to load leaves its code as text.
 * Nothing else in the text becomes markup. Large emotes (a creator's own) get `is-large`.
 */
export function EmoteText({ text, emotes, className }: { text: string; emotes?: Record<string, Emote>; className: string }) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const codes = Object.keys(emotes ?? {}).filter(code => !failed.has(code))
  if (!emotes || !codes.length) return <>{text}</>
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(new RegExp(codes.sort((a, b) => b.length - a.length).map(escape).join('|'), 'g'))) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    const code = match[0], emote = emotes[code], url = typeof emote === 'string' ? emote : emote.url
    const large = typeof emote !== 'string' && emote.large
    parts.push(<img key={match.index} className={`${className}${large ? ' is-large' : ''}`} src={url} alt={code} title={code} draggable={false} loading="lazy"
      onError={() => setFailed(current => new Set(current).add(code))}/>)
    last = match.index + code.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <>{parts}</>
}
