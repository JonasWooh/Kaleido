import { CHARGE_EMOTE_CODE, type ReplyEmote, type ReplyEmoteCatalog, type ReplyEmotePack } from '../../shared/dynamics'

/** A 充电表情 belongs to one UP's comment areas: anywhere else Bilibili would show its code as text. */
export const usableUnder = (emote: ReplyEmote, upUid: number | undefined): boolean => {
  const owner = CHARGE_EMOTE_CODE.exec(emote.code)?.[1]
  return !owner || Number(owner) === upUid
}

/**
 * 最近使用 as the panel can offer it now. The list is kept per machine as codes and pictures only, so each entry is
 * looked up in the packs read for this account and UP (the account's first, then this UP's 充电表情) and shown as
 * that entry: what is locked in its own group is locked here too. An entry no read pack lists is left out, also
 * while the packs are still on their way or the account's panel could not be read: it may be a lapsed 充电, a lapsed
 * 大会员 or 装扮 pack, or another account's, and inserting it would post a locked code or plain text. It stays stored
 * and comes back once a pack lists it again.
 */
export function resolveRecent(recent: readonly ReplyEmote[], packs: readonly (ReplyEmotePack | null | undefined)[], upUid: number | undefined): ReplyEmote[] {
  const known = new Map<string, ReplyEmote>()
  for (const pack of packs) for (const emote of pack?.emotes ?? []) if (!known.has(emote.code)) known.set(emote.code, emote)
  return recent.flatMap(entry => {
    const emote = known.get(entry.code)
    return emote && usableUnder(emote, upUid) ? [emote] : []
  })
}

export interface ReplyEmoteReader {
  emotes(refresh?: boolean): Promise<ReplyEmoteCatalog>
  chargeEmotes(up: number, refresh?: boolean): Promise<ReplyEmotePack | null>
}

/**
 * What the window has read for the panel, for one account at a time: every comment page opens it at once after the
 * first read. Asked for with another uid, everything kept for the last account is dropped first, and an answer that
 * comes back for it afterwards is refused: the new account never sees, keeps or picks the old one's packs.
 */
export class ReplyEmoteStore {
  private account = 0
  private pending?: Promise<ReplyEmoteCatalog>
  catalog?: ReplyEmoteCatalog
  /** 充电表情 per UP (null: the UP has none), as last read; only shown while a newer answer is on its way. */
  readonly charge = new Map<number, ReplyEmotePack | null>()

  constructor(private readonly read: ReplyEmoteReader) {}

  use(uid: number): void {
    if (uid === this.account) return
    this.account = uid; this.catalog = undefined; this.pending = undefined; this.charge.clear()
  }

  /** `refresh` asks the main process to read past its cache too; one read at a time either way. */
  loadCatalog(refresh = false): Promise<ReplyEmoteCatalog> {
    if (this.catalog && !refresh) return Promise.resolve(this.catalog)
    if (!this.pending) {
      const uid = this.account
      const pending: Promise<ReplyEmoteCatalog> = this.read.emotes(refresh)
        .then(value => { this.same(uid); this.catalog = value; return value })
        .finally(() => { if (this.pending === pending) this.pending = undefined })
      this.pending = pending
    }
    return this.pending
  }

  async loadCharge(up: number, refresh = false): Promise<ReplyEmotePack | null> {
    const uid = this.account
    const pack = await this.read.chargeEmotes(up, refresh)
    this.same(uid)
    this.charge.set(up, pack)
    return pack
  }

  private same(uid: number): void {
    if (uid !== this.account) throw new Error('登录账号已变化，请重新打开')
  }
}
