import type { BubbleImage, StyleAssets } from '@shared/types'
import { biliRequest } from './http'

const LIVE_API = 'https://api.live.bilibili.com'
const TTL_MS = 6 * 60 * 60 * 1000

// Static images the web chat uses for 榜1–3 (from the live room stylesheet). If they move, the UI falls back to text.
const RANK_ICONS: Record<number, string> = {
  1: 'https://i1.hdslb.com/bfs/static/blive/blfe-live-room/static/img/rank-icon-1.59191f3..svg',
  2: 'https://i1.hdslb.com/bfs/static/blive/blfe-live-room/static/img/rank-icon-2.93e1662..svg',
  3: 'https://i1.hdslb.com/bfs/static/blive/blfe-live-room/static/img/rank-icon-3.4cb50b9..svg',
}

// business_type 8 (舰队指挥官) bubbles use a layered layout on the web; they fall back to the plain bubble color.
const LAYERED_BUBBLE_TYPE = 8

type Raw = any

const https = (url: unknown): string | undefined =>
  typeof url === 'string' && /^(https?:)?\/\/[^/]*hdslb\.com\//.test(url) ? url.replace(/^(https?:)?\/\//, 'https://') : undefined

function bubbleImage(raw: Raw): BubbleImage | undefined {
  const url = https(raw?.url)
  const width = Number(raw?.width)
  const height = Number(raw?.height)
  return url && width > 0 && height > 0 ? { url, width, height } : undefined
}

export function parseWealthConfig(content: unknown): Pick<StyleAssets, 'wealthMedals' | 'bubbles'> {
  const config: Raw = typeof content === 'string' ? JSON.parse(content) : content
  const wealthMedals: StyleAssets['wealthMedals'] = {}
  for (const item of Array.isArray(config?.wealth_level_medal) ? config.wealth_level_medal : []) {
    const level = Number(item?.id)
    const url = https(item?.url)
    if (level > 0 && url) wealthMedals[level] = url
  }
  const bubbles: StyleAssets['bubbles'] = {}
  for (const item of Array.isArray(config?.danmu_bubble_bg) ? config.danmu_bubble_bg : []) {
    const id = Number(item?.id)
    if (!(id > 0) || Number(item?.business_type) === LAYERED_BUBBLE_TYPE) continue
    const light = bubbleImage(item?.web)
    const dark = bubbleImage(item?.pc_dark) ?? light
    if (light && dark) bubbles[id] = { light, dark, title: String(item?.title ?? '') }
  }
  return { wealthMedals, bubbles }
}

export function parseGuardIcons(data: unknown): StyleAssets['guardIcons'] {
  const icons: StyleAssets['guardIcons'] = {}
  const raw = (data as Raw)?.medal_icon?.guard_icon
  for (const level of [1, 2, 3]) {
    const url = https(raw?.[level])
    if (url) icons[level] = url
  }
  return icons
}

const empty = (): StyleAssets => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: { ...RANK_ICONS } })

/**
 * Official decoration assets (荣耀等级 badges, 大航海 bubbles and icons) shared by every room. Fetched lazily,
 * cached for a few hours, and never throws: a missing part just means the UI draws its own fallback.
 */
export class StyleAssetsService {
  private cached: { value: StyleAssets; at: number } | undefined
  private pending: Promise<StyleAssets> | undefined

  get(): Promise<StyleAssets> {
    if (this.cached && Date.now() - this.cached.at < TTL_MS) return Promise.resolve(this.cached.value)
    this.pending ??= this.load().finally(() => { this.pending = undefined })
    return this.pending
  }

  private async load(): Promise<StyleAssets> {
    const value = empty()
    const [wealth, medal] = await Promise.allSettled([
      biliRequest<{ content: unknown }>(`${LIVE_API}/xlive/general-interface/v1/content/get?key=wealth&t=${Date.now()}`),
      biliRequest<unknown>(`${LIVE_API}/xlive/open-interface/v1/query_resource?module=medal_icon&t=${Date.now()}`),
    ])
    try {
      if (wealth.status === 'fulfilled' && wealth.value.code === 0) Object.assign(value, parseWealthConfig(wealth.value.data?.content))
      else console.warn('[assets] wealth config unavailable', wealth.status === 'rejected' ? wealth.reason : wealth.value.code)
    } catch (err) { console.warn('[assets] wealth config malformed', err) }
    if (medal.status === 'fulfilled' && medal.value.code === 0) value.guardIcons = parseGuardIcons(medal.value.data)
    else console.warn('[assets] medal icons unavailable', medal.status === 'rejected' ? medal.reason : medal.value.code)

    const complete = Object.keys(value.wealthMedals).length > 0 && Object.keys(value.guardIcons).length > 0
    // Keep a partial result only briefly so a transient failure is retried soon.
    this.cached = { value, at: complete ? Date.now() : Date.now() - TTL_MS + 5 * 60 * 1000 }
    return value
  }
}
