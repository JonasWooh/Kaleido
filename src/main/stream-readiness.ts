/**
 * How far a stream is read to see whether it holds a picture. A stream with one sends its video configuration among
 * the very first tags, so this is far more than is needed: some four seconds of sound and nothing else. The time limit
 * only keeps a stream that trickles (sound alone is some 20 KB a second) from holding the start back; what it means
 * depends on the header (see `withFlvPrefix`).
 */
const PICTURE_SCAN_BYTES = 64 * 1024
const PICTURE_SCAN_MS = 1500
/** A stream found to hold no picture is believed for this long, then looked at again: the streamer may have started over. */
export const PICTURELESS_MS = 10 * 60_000

const pictures = new WeakMap<Response, boolean>()
/**
 * Whether the FLV behind a response of `withFlvPrefix` carries a picture. `false` when its first tags hold no video:
 * all of `PICTURE_SCAN_BYTES` of them, or, where the header announces sound alone, as many as came within
 * `PICTURE_SCAN_MS`. `undefined` for a response that did not come from there, or was not looked at.
 *
 * Seen 2026-12-08 on room 24904525: Bilibili's 原画 FLV of that room is sound only (header flags 4, not one video tag in
 * 30 s) while its 原画 HLS and every lower FLV have the picture. A player that waits for the video track never starts.
 */
export const flvHasPicture = (response: Response): boolean | undefined => pictures.get(response)

/** A video tag among the complete tags in `bytes`, which starts at the FLV header. Undefined: what follows is not tags. */
function videoTagIn(bytes: Uint8Array, firstTag: number): boolean | undefined {
  for (let at = firstTag; at + 11 <= bytes.length;) {
    const type = bytes[at] & 0x1f
    if (type === 9) return true
    if (type !== 8 && type !== 18) return undefined
    at += 11 + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) + 4
  }
  return false
}

/**
 * Validate only the FLV container prefix, then replay every byte to the existing player. With `lookForPicture` the
 * stream is read on until its first video tag, which a stream with a picture sends at once, so nothing is waited for;
 * without one it is read to a limit to settle whether there is a picture at all (`flvHasPicture`). A caller that plays
 * the sound either way does not ask, and is not held back.
 *
 * The header's flags are a claim, and senders write them wrong both ways. So a video tag always counts as a picture,
 * and so much sound without one never does, whatever the header says. Only when the time runs out first is the header
 * believed: announcing sound alone it is sound alone, announcing a picture the picture is taken to be on its way.
 */
export async function withFlvPrefix(response: Response, signal: AbortSignal, lookForPicture = false): Promise<Response> {
  if (!response.ok || !response.body) return response
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let prefix = new Uint8Array(9), filled = 0
  let rejectStopped!: (reason: unknown) => void
  const stopped = new Promise<never>((_resolve, reject) => { rejectStopped = reject })
  // Nothing may be waiting on `stopped` when it is rejected (the scan below can leave by its time limit).
  stopped.catch(() => {})
  const onStop = (): void => {
    void reader.cancel().catch(() => {})
    rejectStopped(signal.reason ?? new DOMException('Stopped', 'AbortError'))
  }
  if (signal.aborted) onStop()
  else signal.addEventListener('abort', onStop, { once: true })
  let scanTimer: ReturnType<typeof setTimeout> | undefined
  try {
    // No per-host body deadline: keep a slow valid host until another is ready. `StreamProxy.race` bounds the whole request.
    while (filled < prefix.length) {
      const next = await Promise.race([reader.read(), stopped])
      if (next.done) throw new Error('Truncated FLV prefix')
      chunks.push(next.value)
      let offset = 0
      while (offset < next.value.length && filled < prefix.length) {
        const take = Math.min(next.value.length - offset, prefix.length - filled)
        prefix.set(next.value.subarray(offset, offset + take), filled)
        offset += take
        filled += take
        if (filled === 9 && prefix.length === 9) {
          if (prefix[0] !== 70 || prefix[1] !== 76 || prefix[2] !== 86 || prefix[3] !== 1 ||
            (prefix[4] & ~5) !== 0 || !(prefix[4] & 5)) throw new Error('Invalid FLV header')
          const dataOffset = new DataView(prefix.buffer).getUint32(5)
          if (dataOffset < 9 || dataOffset > 65_536) throw new Error('Invalid FLV DataOffset')
          const extended = new Uint8Array(dataOffset + 4)
          extended.set(prefix)
          prefix = extended
        }
      }
    }
    if (new DataView(prefix.buffer).getUint32(prefix.length - 4) !== 0) throw new Error('Invalid initial PreviousTagSize')
    if (signal.aborted) throw signal.reason

    const claimed = (prefix[4] & 1) === 1
    let picture = true
    /** A read the scan stopped waiting for: its bytes still belong to the stream. */
    let unread: ReturnType<typeof reader.read> | undefined
    let ended = false
    if (lookForPicture) {
      const late = new Promise<'late'>(resolve => { scanTimer = setTimeout(() => resolve('late'), PICTURE_SCAN_MS) })
      const seen = (): boolean | undefined => {
        const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
        let at = 0
        for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length }
        return videoTagIn(bytes, prefix.length)
      }
      let found = seen(), cut = false
      while (found === false && chunks.reduce((sum, chunk) => sum + chunk.length, 0) < PICTURE_SCAN_BYTES) {
        unread ??= reader.read()
        const next = await Promise.race([unread, stopped, late])
        if (next === 'late') { cut = true; break }
        unread = undefined
        if (next.done) { cut = true; ended = true; break }
        chunks.push(next.value)
        found = seen()
      }
      // Not tags at all: nothing can be said, and the stream is passed on as before.
      picture = found !== false || (cut && claimed)
    }
    if (signal.aborted) throw signal.reason
    const ready = new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const chunk of chunks) controller.enqueue(chunk); if (ended) controller.close() },
      async pull(controller) {
        try {
          const next = await (unread ?? reader.read())
          unread = undefined
          if (next.done) controller.close()
          else controller.enqueue(next.value)
        } catch (error) { controller.error(error) }
      },
      cancel(reason) { return reader.cancel(reason) },
    }), { status: response.status, headers: response.headers })
    if (lookForPicture) pictures.set(ready, picture)
    return ready
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally { clearTimeout(scanTimer); signal.removeEventListener('abort', onStop) }
}
