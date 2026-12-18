/**
 * What belongs to the signed-in account and has to start over when the account changes: a QR login, a logout, a
 * session that expired, or a stored login confirmed late. One list, so no path forgets a part.
 */
export interface AccountScopeParts {
  lottery: { sessionChanged(): void }
  playerView: { reset(): void }
  playback: { reset(): void }
  streams: { reset(): void }
  autoSend: { reset(): void }
  reservations: { reset(): void }
  revenue: { reset(): void }
  community: { reset(): void }
  discovery: { reset(): void }
  dynamics: { accountChanged(): void }
  interactions: { accountChanged(): void }
  sender: { reset(): void }
  /** Last: the rooms reconnect under the new identity, with everything above already cleared. */
  rooms: { restartAll(): void }
}

export interface AccountResetOptions {
  /**
   * Leave the pictures playing: the players, their playback policy and the stream addresses they were prepared with
   * hold nothing of the account. For a change nobody asked for (a login confirmed late, a session found expired); the
   * cached addresses expire within a minute anyway.
   */
  keepPictures?: boolean
}

/**
 * Every part is reset even when one before it throws: a part left with the previous account's state is worse than a
 * logged error.
 */
export function accountReset(parts: AccountScopeParts, log: (message: string, error: unknown) => void = console.error): (options?: AccountResetOptions) => void {
  const steps: [string, () => void, picture?: true][] = [
    ['lottery', () => parts.lottery.sessionChanged()],
    ['playerView', () => parts.playerView.reset(), true],
    ['playback', () => parts.playback.reset(), true],
    ['streams', () => parts.streams.reset(), true],
    ['autoSend', () => parts.autoSend.reset()],
    ['reservations', () => parts.reservations.reset()],
    ['revenue', () => parts.revenue.reset()],
    ['community', () => parts.community.reset()],
    ['discovery', () => parts.discovery.reset()],
    ['dynamics', () => parts.dynamics.accountChanged()],
    ['interactions', () => parts.interactions.accountChanged()],
    ['sender', () => parts.sender.reset()],
    ['rooms', () => parts.rooms.restartAll()],
  ]
  return ({ keepPictures = false } = {}) => {
    for (const [name, run, picture] of steps) {
      if (picture && keepPictures) continue
      try { run() } catch (error) { log(`[account] ${name} reset failed`, error) }
    }
  }
}
