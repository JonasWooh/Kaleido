/** Append into one bounded array. Both the previous React snapshot and incoming batch stay intact. */
export function appendLimited<T>(previous: T[], incoming: T[], limit: number): T[] {
  if (incoming.length >= limit) return incoming.slice(incoming.length - limit)
  if (previous.length + incoming.length <= limit) return previous.concat(incoming)
  const keep = limit - incoming.length
  const result = new Array<T>(limit)
  for (let i = 0; i < keep; i++) result[i] = previous[previous.length - keep + i]
  for (let i = 0; i < incoming.length; i++) result[keep + i] = incoming[i]
  return result
}
