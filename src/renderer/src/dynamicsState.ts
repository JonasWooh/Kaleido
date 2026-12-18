import { samePlain, type DynamicsState } from '../../shared/dynamics'

/** The previous list when every entry is the same object at the same place, otherwise `next` (whose entries may be reused ones). */
function keep<T>(previous: T[], next: T[], key: (value: T) => string | number): T[] {
  const before = new Map(previous.map(value => [key(value), value]))
  let same = previous.length === next.length
  const kept = next.map((value, index) => {
    const old = before.get(key(value))
    const result = old !== undefined && samePlain(old, value) ? old : value
    if (result !== previous[index]) same = false
    return result
  })
  return same ? previous : kept
}

/**
 * Every pushed state is a fresh copy (IPC clones it), up to 300 items. Items, authors and read marks equal to what is
 * already shown keep their old objects, so the memoized cards, the filtered list and the comments page skip them; only
 * what changed renders again. A whole push with nothing new for the list keeps the old `items` array itself.
 */
export function keepRendered(previous: DynamicsState | undefined, next: DynamicsState): DynamicsState {
  if (!previous) return next
  return {
    ...next,
    items: keep(previous.items, next.items, item => item.id),
    authors: keep(previous.authors, next.authors, author => author.uid),
    authorRead: samePlain(previous.authorRead, next.authorRead) ? previous.authorRead : next.authorRead,
  }
}
