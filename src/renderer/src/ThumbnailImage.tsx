import type { ComponentPropsWithoutRef } from 'react'

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })

/** A name can start with a flag, a joined emoji or a letter with a combining accent. */
export const avatarInitial = (name: string): string => graphemes.segment(name.trimStart()).containing(0)?.segment ?? ''

const GIFT_STILL_SOURCE = /^https:\/\/[a-z0-9.-]+\.hdslb\.com\/bfs\/live\/[a-f0-9]{40}\.(?:jpe?g|png)$/i

/**
 * Request a smaller copy only for plain still images on Bilibili's image CDN: avatars and covers (face, live) and the
 * dynamics' pictures and video covers (new_dyn, archive — the directories seen in the B0 samples). `crop` asks for a
 * square; without it the copy keeps the picture's shape at that width.
 */
export function biliThumbnail(source: string, pixels: number, crop = true): string {
  if (!/^https:\/\/[a-z0-9.-]+\.hdslb\.com\/bfs\/(?:face|live|new_dyn|archive)\/[^@?#]+\.(?:jpe?g|png)$/i.test(source)) return source
  return crop ? `${source}@${pixels}w_${pixels}h_1c.webp` : `${source}@${pixels}w.webp`
}

export function ThumbnailImage({ src, pixels, crop = true, onError, decoding = 'async', ...props }: ComponentPropsWithoutRef<'img'> & {
  src: string; pixels: number; crop?: boolean
}) {
  const thumbnail = biliThumbnail(src, pixels, crop)
  return <img {...props} src={thumbnail} decoding={decoding} onError={event => {
    if (thumbnail !== src && event.currentTarget.getAttribute('src') === thumbnail) {
      event.currentTarget.src = src
      return
    }
    onError?.(event)
  }} />
}

/** Use the current artwork URL as the image identity, including for changes to an existing gift. */
export function GiftImage({ src, still, pixels, decoding = 'async', ...props }: ComponentPropsWithoutRef<'img'> & {
  src: string; still?: boolean; pixels: number
}) {
  if (still && GIFT_STILL_SOURCE.test(src)) {
    return <ThumbnailImage key={src} {...props} src={src} pixels={pixels} crop={false} decoding={decoding} />
  }
  return <img key={src} {...props} src={src} decoding={decoding} />
}
