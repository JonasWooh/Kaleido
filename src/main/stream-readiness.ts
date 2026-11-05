/** Validate only the FLV container prefix, then replay every byte to the existing player. */
export async function withFlvPrefix(response: Response, signal: AbortSignal): Promise<Response> {
  if (!response.ok || !response.body) return response
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let prefix = new Uint8Array(9), filled = 0
  let rejectStopped!: (reason: unknown) => void
  const stopped = new Promise<never>((_resolve, reject) => { rejectStopped = reject })
  const onStop = (): void => {
    void reader.cancel().catch(() => {})
    rejectStopped(signal.reason ?? new DOMException('Stopped', 'AbortError'))
  }
  if (signal.aborted) onStop()
  else signal.addEventListener('abort', onStop, { once: true })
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
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const chunk of chunks) controller.enqueue(chunk) },
      async pull(controller) {
        try {
          const next = await reader.read()
          if (next.done) controller.close()
          else controller.enqueue(next.value)
        } catch (error) { controller.error(error) }
      },
      cancel(reason) { return reader.cancel(reason) },
    }), { status: response.status, headers: response.headers })
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally { signal.removeEventListener('abort', onStop) }
}
