import type { ComponentPropsWithoutRef } from 'react'

/** Request a small square copy only for plain still images on Bilibili's image CDN. */
export function biliThumbnail(source: string, pixels: number): string {
  if (!/^https:\/\/[a-z0-9.-]+\.hdslb\.com\/bfs\/(?:face|live)\/[^@?#]+\.(?:jpe?g|png)$/i.test(source)) return source
  return `${source}@${pixels}w_${pixels}h_1c.webp`
}

export function ThumbnailImage({ src, pixels, onError, decoding = 'async', ...props }: ComponentPropsWithoutRef<'img'> & {
  src: string; pixels: number
}) {
  const thumbnail = biliThumbnail(src, pixels)
  return <img {...props} src={thumbnail} decoding={decoding} onError={event => {
    if (thumbnail !== src && event.currentTarget.getAttribute('src') === thumbnail) {
      event.currentTarget.src = src
      return
    }
    onError?.(event)
  }} />
}
