// Rooms with a payment being submitted from this window. Bulk actions (switching layouts) must not close them.
const paying = new Map<number, number>()

export function beginPayment(roomId: number): () => void {
  paying.set(roomId, (paying.get(roomId) ?? 0) + 1)
  let done = false
  return () => {
    if (done) return
    done = true
    const left = (paying.get(roomId) ?? 1) - 1
    if (left > 0) paying.set(roomId, left)
    else paying.delete(roomId)
  }
}

export const isPaying = (roomId: number): boolean => paying.has(roomId)
