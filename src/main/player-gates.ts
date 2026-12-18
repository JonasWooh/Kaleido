import type { WebContents } from 'electron'
import type { PlayerCommand, StreamDiagnostics } from '../shared/player'

/**
 * What the player IPC lets through, apart from Electron (player-runtime.ts wires it): unit tests run these as they are,
 * and the player scenarios (tests/player-integration.cjs) use the same checks instead of a copy of their own.
 */

const CODECS: readonly unknown[] = ['auto', 'avc', 'hevc', 'av1']
const HOST = /^[a-z0-9.-]{1,253}$/i

/** `player:info`'s options: an owner, and only a known codec and a host name to keep off. */
export function validAttempt(options: unknown): boolean {
  if (!options || typeof options !== 'object') return false
  const { owner, codec, avoidHost } = options as Record<string, unknown>
  return typeof owner === 'string' && owner.length > 0 && (codec === undefined || CODECS.includes(codec)) &&
    (avoidHost === undefined || typeof avoidHost === 'string' && HOST.test(avoidHost))
}

export interface SwitchGate {
  /** The command came from a window of the app (the diagnostics panel), not a player's own page. */
  fromWindow: boolean
  diagnostics: (roomId: number) => StreamDiagnostics | undefined
  /** The room is meant to play and `source` holds its lease. */
  canPlay: (roomId: number, source: string) => boolean
  switchHost: (roomId: number, source: string) => string | undefined
  /** Rooms with a 换线路 or 换编码 under way, by the player it was asked of; cleared when that player's lease goes. */
  inFlight: Map<number, string>
}

/**
 * 换线路 and 换编码 from the diagnostics panel: only for the player now playing, once it has shown its first picture, and
 * one at a time. Returns the command to pass on (换线路 with the host to keep off), or undefined when there is nothing to
 * do; throws what the panel shows. Every other command passes as it is.
 */
export function gateSwitch(command: PlayerCommand, gate: SwitchGate): PlayerCommand | undefined {
  if (command?.action !== 'switch-line' && command?.action !== 'codec') return command
  const { roomId, source } = command
  const diagnostic = gate.diagnostics(roomId)
  if (!gate.fromWindow || !diagnostic?.firstFrame || diagnostic.source !== source || !gate.canPlay(roomId, source) || gate.inFlight.get(roomId) === source)
    throw new Error('播放状态已变化，请刷新诊断后再试')
  let next: PlayerCommand = command
  if (command.action === 'switch-line') {
    const host = gate.switchHost(roomId, source)
    if (!host) throw new Error('当前没有可切换的备用线路')
    next = { ...command, host }
  } else if (diagnostic.codec === command.value) {
    return undefined
  } else if (command.value !== 'auto' && !diagnostic.codecs.includes(command.value)) {
    throw new Error('当前清晰度没有该编码')
  }
  gate.inFlight.set(roomId, source)
  return next
}

/** When the leases change: a 换线路 or 换编码 asked of a player that no longer holds one is no longer under way. */
export function dropSwitches(inFlight: Map<number, string>, owners: readonly string[]): void {
  for (const [roomId, source] of inFlight) if (!owners.includes(source)) inFlight.delete(roomId)
}

/**
 * A page that claims a playback lease gives up every lease it holds when it goes away, loads anew or crashes: a crashed
 * page neither loads nor is destroyed, and its leases would outlive every player it had. Watched once per page.
 */
export function watchPlayerPage(pages: Set<number>, page: Pick<WebContents, 'id' | 'once' | 'on'>, release: (id: number) => void): void {
  const id = page.id
  if (pages.has(id)) return
  pages.add(id)
  page.once('destroyed', () => { release(id); pages.delete(id) })
  page.on('did-start-loading', () => release(id))
  page.on('render-process-gone', () => release(id))
}
