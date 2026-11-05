/** Research adapter: keeps production StreamProxy unchanged while testing media-ready selection. */
export async function withFlvPrefix(response: Response, signal?: AbortSignal, timeoutMs: number | null = 2500): Promise<Response> {
  if (!response.ok || !response.body) return response
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let total = 0, required = 9
  const deadline = new AbortController()
  const timer = timeoutMs === null ? undefined : setTimeout(() => deadline.abort(new Error('FLV prefix timeout')), timeoutMs)
  const abort = () => deadline.abort(signal?.reason ?? new DOMException('Stopped', 'AbortError'))
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true })
  let onAbort: (() => void) | undefined
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => { void reader.cancel().catch(() => {}); reject(deadline.signal.reason) }
    if (deadline.signal.aborted) onAbort(); else deadline.signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    while (total < required) {
      const next = await Promise.race([reader.read(), interrupted])
      if (next.done) throw Error('Truncated FLV prefix')
      chunks.push(next.value); total += next.value.length
      if (total < 9) continue
      const prefix = new Uint8Array(Math.min(total, 65540))
      let offset = 0
      for (const chunk of chunks) { const take = Math.min(chunk.length, prefix.length - offset); if (take <= 0) break; prefix.set(chunk.subarray(0, take), offset); offset += take }
      if (prefix[0] !== 70 || prefix[1] !== 76 || prefix[2] !== 86 || prefix[3] !== 1 || (prefix[4] & ~5) !== 0 || !(prefix[4] & 5)) throw Error('Invalid FLV header')
      const dataOffset = new DataView(prefix.buffer).getUint32(5)
      if (dataOffset < 9 || dataOffset > 65536) throw Error('Invalid FLV DataOffset')
      required = dataOffset + 4
      if (total >= required && new DataView(prefix.buffer).getUint32(dataOffset) !== 0) throw Error('Invalid initial PreviousTagSize')
    }
    if (deadline.signal.aborted) throw deadline.signal.reason
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const chunk of chunks) controller.enqueue(chunk) },
      async pull(controller) {
        try { const next = await reader.read(); if (next.done) controller.close(); else controller.enqueue(next.value) }
        catch (error) { controller.error(error) }
      },
      cancel(reason) { return reader.cancel(reason) },
    }), { status: response.status, headers: response.headers })
  } catch (error) { await reader.cancel().catch(() => {}); throw error }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); if (onAbort) deadline.signal.removeEventListener('abort', onAbort) }
}

export function prefixFetch(upstream: (url: string, init: RequestInit) => Promise<Response>, timeoutMs: number | null = 2500) {
  return async (url: string, init: RequestInit) => withFlvPrefix(await upstream(url, init), init.signal ?? undefined, timeoutMs)
}
