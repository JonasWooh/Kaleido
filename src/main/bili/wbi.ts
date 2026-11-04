import { createHash } from 'node:crypto'
import { biliRequest } from './http'

// Fixed permutation used by the Bilibili web client to derive the mixin key from img_key + sub_key.
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38,
  41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
]

const KEY_TTL_MS = 60 * 60 * 1000

let epoch = 0
let pending: Promise<string> | undefined
let cached: { mixinKey: string; fetchedAt: number } | undefined

interface NavWbi {
  wbi_img: { img_url: string; sub_url: string }
}

const fileStem = (url: string): string => url.slice(url.lastIndexOf('/') + 1).split('.')[0]

async function getMixinKey(): Promise<string> {
  if (pending) return pending
  const generation = epoch
  const task = readMixinKey(generation).finally(() => { if (pending === task) pending = undefined })
  pending = task
  return task
}

async function readMixinKey(generation: number): Promise<string> {
  if (cached && Date.now() - cached.fetchedAt < KEY_TTL_MS) return cached.mixinKey
  // nav answers with code -101 when logged out but still includes wbi_img, so don't require code 0.
  const res = await biliRequest<NavWbi>('https://api.bilibili.com/x/web-interface/nav', {
    referer: 'https://www.bilibili.com/',
  })
  const wbi = res.data?.wbi_img
  if (!wbi) throw new Error('无法获取 wbi 签名密钥')
  const raw = fileStem(wbi.img_url) + fileStem(wbi.sub_url)
  const mixinKey = MIXIN_KEY_ENC_TAB.map((i) => raw[i])
    .join('')
    .slice(0, 32)
  if (generation !== epoch) return getMixinKey()
  cached = { mixinKey, fetchedAt: Date.now() }
  return mixinKey
}

export function invalidateWbiKey(): void {
  epoch++; pending = undefined; cached = undefined
}

/** Returns a query string with `wts` and `w_rid` appended. */
export async function signWbi(params: Record<string, string | number>): Promise<string> {
  const mixinKey = await getMixinKey()
  const all: Record<string, string> = { ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) }
  all.wts = String(Math.round(Date.now() / 1000))
  const query = Object.keys(all)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(all[k].replace(/[!'()*]/g, ''))}`)
    .join('&')
  const wRid = createHash('md5')
    .update(query + mixinKey)
    .digest('hex')
  return `${query}&w_rid=${wRid}`
}
