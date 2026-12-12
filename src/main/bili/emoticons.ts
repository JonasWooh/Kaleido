import type { EmoticonPack, LiveEmoticon } from '@shared/types'

type Raw = Record<string, any>
const object = (value: unknown): Raw => value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : {}
const imageUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value)
    if (['http:', 'https:'].includes(url.protocol) && (url.hostname === 'hdslb.com' || url.hostname.endsWith('.hdslb.com'))) {
      url.protocol = 'https:'
      return url.href
    }
  } catch { /* Ignore malformed assets. */ }
}

const CHARGE_EMOTE_NAME = /^[^[\]\p{Cc}]{1,40}$/u

/**
 * 主播的充电表情。The web's GetEmoticons leaves this pack out, so it is built from the charge rights of the anchor.
 * An emoticon is usable only when a tier that contains it says `locked: false` for this account; anything else stays locked.
 */
export function parseChargeEmoticonPack(data: unknown, anchorUid: number): EmoticonPack | undefined {
  const root = object(data), up = object(root.up)
  // A response about another UP must never become this room's pack.
  if (!Number.isSafeInteger(anchorUid) || anchorUid < 1 || Number(up.up_mid) !== anchorUid) return
  const tierNames = new Map<number, string>()
  for (const value of (Array.isArray(up.tabs) ? up.tabs : []).slice(0, 20)) {
    const tab = object(value)
    if (typeof tab.level_name === 'string' && tab.level_name.length <= 20) tierNames.set(Number(tab.level_type), tab.level_name)
  }
  const byId = new Map<string, LiveEmoticon>()
  // The order of tiers differs between a logged-in and an anonymous answer.
  const tiers = (Array.isArray(root.rights) ? root.rights : []).slice(0, 20).map(object).sort((a, b) => (Number(a.level_type) || 0) - (Number(b.level_type) || 0))
  for (const tier of tiers) {
    const tierName = tierNames.get(Number(tier.level_type))
    const unlockText = tierName && tierName !== '为TA充电' ? `需要开通「${tierName}」` : '需要为主播充电'
    for (const entry of (Array.isArray(tier.right_list) ? tier.right_list : []).slice(0, 50)) {
      const right = object(entry)
      if (right.right_type !== 'emote') continue
      const allowed = right.locked === false
      for (const raw of (Array.isArray(right.list) ? right.list : []).slice(0, 500)) {
        const item = object(raw), image = imageUrl(item.icon), name = typeof item.name === 'string' ? item.name : ''
        if (!image || !CHARGE_EMOTE_NAME.test(name)) continue
        const id = `upower_[UPOWER_${anchorUid}_${name}]`
        const prior = byId.get(id)
        // Tiers repeat the emoticons of the tiers below them: the lowest one names the cheapest way to unlock.
        if (prior) { if (allowed && !prior.allowed) { prior.allowed = true; delete prior.unlockText } }
        else byId.set(id, { id, name, image, kind: 'standalone', allowed, ...(!allowed ? { unlockText } : {}), width: 162, height: 162 })
      }
    }
  }
  const emoticons = [...byId.values()]
  if (emoticons.length) return { id: `upower:${anchorUid}`, name: '充电表情', cover: emoticons[0].image, emoticons, recentIds: [] }
}

/** Keep all server-supplied packs, including account decoration packs. Never invent ownership. */
export function parseEmoticonPacks(data: unknown): EmoticonPack[] {
  const packs = object(data).data
  if (!Array.isArray(packs)) throw new Error('B 站返回的表情列表格式不正确')
  return packs.slice(0, 200).map((value, index) => {
    const pack = object(value)
    const inline = Number(pack.pkg_type) === 3
    const parse = (value: unknown): LiveEmoticon | undefined => {
      const raw = object(value)
      const image = imageUrl(raw.url)
      const text = typeof raw.descript === 'string' ? raw.descript : ''
      const id = typeof raw.emoticon_unique === 'string' && raw.emoticon_unique ? raw.emoticon_unique : inline ? `inline:${text}` : ''
      if (!image || !id || id.length > 256 || (inline && (!text || text.length > 100))) return
      const allowed = inline || Number(raw.perm) === 1
      const guard = ({ 1: '总督', 2: '提督', 3: '舰长' } as Record<number, string>)[Number(raw.identity)]
      const unlockText = typeof raw.unlock_show_text === 'string' && raw.unlock_show_text
        ? raw.unlock_show_text : Number(raw.identity) === 4
          ? `需要粉丝团${Number(raw.unlock_need_level) > 1 ? `等级 ${Number(raw.unlock_need_level)}` : '资格'}`
          : guard ? `需要${guard}资格` : '此账号尚未解锁'
      return { id, name: String(raw.emoji || raw.descript || '表情'), image, kind: inline ? 'inline' : 'standalone',
        ...(inline ? { text } : {}), allowed, ...(!allowed ? { unlockText } : {}),
        width: Math.max(1, Math.min(1000, Number(raw.width) || 60)), height: Math.max(1, Math.min(1000, Number(raw.height) || 60)) }
    }
    const emoticons = (Array.isArray(pack.emoticons) ? pack.emoticons : []).slice(0, 2000).map(parse).filter((e): e is LiveEmoticon => !!e)
    const byId = new Map(emoticons.map((e) => [e.id, e]))
    const recentIds: string[] = []
    for (const item of (Array.isArray(pack.recently_used_emoticons) ? pack.recently_used_emoticons : []).slice(0, 12)) {
      const recent = parse(item)
      if (!recent) continue
      if (!byId.has(recent.id)) byId.set(recent.id, recent)
      if (!recentIds.includes(recent.id)) recentIds.push(recent.id)
    }
    return { id: `${pack.pkg_id ?? index}:${pack.pkg_type ?? 0}`, name: String(pack.pkg_name || '表情包'),
      cover: imageUrl(pack.current_cover) ?? imageUrl(pack.cover), emoticons: [...byId.values()], recentIds }
  })
}
