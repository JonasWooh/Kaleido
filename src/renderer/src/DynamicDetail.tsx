import { keyLabel } from './keyLabel'
import { MAX_REPLY_LENGTH, type DynamicItem, type ReplyEmote, type ReplyItem, type ReplySort, type ReplyTarget } from '@shared/dynamics'
import { ChevronLeft, LoaderCircle, MessageCircle, QrCode, SendHorizontal, Smile, ThumbsUp, X } from '@icons'
import { type CSSProperties, type KeyboardEvent, memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { compactCount } from './compactCount'
import { DynamicCard, relativeTime } from './DynamicCard'
import { EmoteText } from './EmoteText'
import { showImages } from './ImageViewer'
import { knownEmotes, ReplyEmotePicker } from './ReplyEmotePicker'
import { afterSent, endSending, isSending, keepDraft, onSendEnd, readDraft, type ReplyDraft, startSending } from './replyDrafts'
import { type Thread, threadReplies, threadWithPage, threadWithReply } from './replyThreads'
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'
import { errorMessage, toast } from './toasts'

const SORTS: { id: ReplySort; label: string }[] = [{ id: 'hot', label: '最热' }, { id: 'new', label: '最新' }]
/** The composer grows with its text up to this many lines, then scrolls. */
const COMPOSER_LINES = 6
/** Past this many characters the counter shows. */
const COUNT_FROM = MAX_REPLY_LENGTH - 200

interface Listing { items: ReplyItem[]; pinned: ReplyItem[]; total: number; page: number; hasMore: boolean }
interface Answer { root: string; parent: string; name: string }

/** Comment text with its emote codes drawn as pictures. */
function ReplyText({ text, emotes }: { text: string; emotes: ReplyItem['emotes'] }) {
  return <p className="reply-text"><EmoteText text={text} emotes={emotes} className="reply-emote"/></p>
}

const ReplyRow = memo(function ReplyRow({ reply, now, child = false, arriving, onLike, onAnswer, children }: {
  reply: ReplyItem
  now: number
  child?: boolean
  arriving: boolean
  onLike: (reply: ReplyItem) => void
  onAnswer: (reply: ReplyItem) => void
  children?: ReactNode
}) {
  return <li className={`reply${child ? ' is-child' : ''}${arriving ? ' is-arriving' : ''}`} data-reply-id={reply.id}>
    <span className="reply-face" aria-hidden>{reply.face ? <ThumbnailImage src={reply.face} pixels={child ? 48 : 64} alt="" loading="lazy" draggable={false}/> : avatarInitial(reply.name)}</span>
    <div className="reply-main">
      <div className="reply-name">
        <strong>{reply.name}</strong>
        {reply.level !== undefined && <i className="reply-level" data-level={reply.level}>Lv{reply.level}</i>}
        {reply.pinned && <i className="reply-pinned">置顶</i>}
      </div>
      <ReplyText text={reply.text} emotes={reply.emotes}/>
      {reply.pictures.length > 0 && <div className="reply-pictures">
        {reply.pictures.map((url, index) => <button type="button" key={`${index}:${url}`} aria-label={`查看第 ${index + 1} 张图片`} title="查看大图"
          onClick={event => showImages(reply.pictures, index, [...(event.currentTarget.parentElement?.children ?? [])])}>
          <ThumbnailImage src={url} pixels={160} alt="" loading="lazy" draggable={false}/>
        </button>)}
      </div>}
      <div className="reply-meta">
        <span>{relativeTime(reply.at, now)}</span>
        <button type="button" className="reply-like" aria-pressed={reply.liked} aria-label={`${reply.liked ? '取消点赞' : '点赞'}${reply.likes ? `，${reply.likes} 个赞` : ''}`} onClick={() => onLike(reply)}>
          <ThumbsUp size={14} aria-hidden/>{reply.likes > 0 && <span>{compactCount(reply.likes)}</span>}
        </button>
        <button type="button" className="reply-answer" onClick={() => onAnswer(reply)}>回复</button>
      </div>
      {children}
    </div>
  </li>
})

/**
 * A comment with the replies under it. Memoized on its own data, so typing in the composer, a pushed state or a like
 * on another comment does not render the whole list again.
 */
const ReplyEntry = memo(function ReplyEntry({ reply, thread, now, arriving, onLike, onAnswer, onOpenThread, onCloseThread }: {
  reply: ReplyItem
  thread?: Thread
  now: number
  arriving: ReadonlySet<string>
  onLike: (reply: ReplyItem) => void
  onAnswer: (reply: ReplyItem) => void
  onOpenThread: (reply: ReplyItem, page?: number) => void
  onCloseThread: (reply: ReplyItem) => void
}) {
  const children = thread?.open ? threadReplies(thread) : reply.preview
  const remaining = reply.replies - children.length
  return <ReplyRow reply={reply} now={now} arriving={arriving.has(reply.id)} onLike={onLike} onAnswer={onAnswer}>
    {(children.length > 0 || reply.replies > 0) && <div className="reply-thread">
      {children.length > 0 && <ul className="reply-children">
        {children.map(child => <ReplyRow key={child.id} reply={child} now={now} child arriving={arriving.has(child.id)} onLike={onLike} onAnswer={onAnswer}/>)}
      </ul>}
      {thread?.error && <p className="reply-thread-error" role="alert">{thread.error}</p>}
      {thread?.loading ? <span className="reply-thread-more" role="status"><LoaderCircle className="spin" size={12}/>加载中…</span>
        : thread?.open && thread.hasMore ? <button type="button" className="reply-thread-more" onClick={() => onOpenThread(reply, thread.page + 1)}>更多回复</button>
        : !thread?.open && remaining > 0 ? <button type="button" className="reply-thread-more" onClick={() => onOpenThread(reply)}>展开 {reply.replies} 条回复</button>
        : thread?.open && children.length > 3 ? <button type="button" className="reply-thread-more" onClick={() => onCloseThread(reply)}>收起</button> : null}
    </div>}
  </ReplyRow>
})

function ReplySkeleton() {
  return <ul className="reply-list reply-skeleton" role="status" aria-label="正在加载评论">
    {[0, 1, 2].map(index => <li key={index} className="reply" aria-hidden><span className="reply-face"/><div className="reply-main"><i/><i/><i className="is-short"/></div></li>)}
  </ul>
}

/**
 * One dynamic and its comments, over the 动态 tab. Reading needs nothing; liking and posting need the login and only
 * happen on a click (or Ctrl+Enter in the composer). Memoized: a pushed state that leaves this item as it was does not
 * render the page again. What is typed and not sent stays in replyDrafts when the page closes.
 */
export default memo(function DynamicDetail({ item: initial, cached, uid, now, liveRoomId, leaving, onBack, onClose, onOpenRoom, onLogin }: {
  item: DynamicItem
  /** The same item in the cache, when it is there: likes and counts follow it. */
  cached?: DynamicItem
  uid: number
  now: number
  liveRoomId?: number
  leaving: boolean
  onBack: () => void
  onClose: () => void
  onOpenRoom: (roomId: number) => void
  onLogin: () => void
}) {
  const [fresh, setFresh] = useState<DynamicItem>()
  const [detailError, setDetailError] = useState<string>()
  const item = cached ?? fresh ?? initial
  const target: ReplyTarget | undefined = item.reply ?? fresh?.reply
  const [sort, setSort] = useState<ReplySort>('hot')
  const [listing, setListing] = useState<Listing>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [threads, setThreads] = useState<Record<string, Thread>>({})
  const [arriving, setArriving] = useState<ReadonlySet<string>>(() => new Set())
  // Drafts are this account's: another account opening the same dynamic starts empty.
  const [text, setText] = useState(() => readDraft(uid, initial.id)?.text ?? '')
  const [answer, setAnswer] = useState<Answer | undefined>(() => readDraft(uid, initial.id)?.answer)
  const composing = useRef<ReplyDraft>({ text })
  composing.current = answer ? { text, answer } : { text }
  useEffect(() => { keepDraft(uid, initial.id, composing.current) }, [uid, initial.id, text, answer])
  const [emoteOpen, setEmoteOpen] = useState(false)
  // A published comment empties the composer, unless more was typed while it was being sent (that stays, with the
  // comment it answers).
  const settleSent = useCallback((sent: ReplyDraft) => {
    const next = afterSent(composing.current, sent)
    setText(next.text); setAnswer(next.answer)
    if (!next.text) setEmoteOpen(false)
  }, [])
  // A page opened again while its comment is still being sent shows it as sending until that ends.
  const [posting, setPosting] = useState(() => isSending(uid, initial.id))
  useEffect(() => onSendEnd(uid, initial.id, (sent, what) => {
    if (sent) settleSent(what)
    setPosting(false)
  }), [uid, initial.id, settleSent])
  const emoteToggle = useRef<HTMLButtonElement>(null)
  const alive = useRef(true)
  const request = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { back.current?.focus({ preventScroll: true }) }, [])

  // Fresh counts, this account's like and where the comments are, also for a card cached before they were kept.
  // Each detail page is keyed by id inside an account. Replay of its effects must not issue a second read.
  const requestedDetail = useRef<string>(undefined)
  useEffect(() => {
    if (requestedDetail.current === initial.id) return
    requestedDetail.current = initial.id
    window.api.dynamics.detail(initial.id).then(next => { if (alive.current) setFresh(next) })
      .catch(e => { if (alive.current) setDetailError(errorMessage(e)) })
  }, [initial.id])

  const load = useCallback(async (where: ReplyTarget, order: ReplySort, page: number) => {
    const id = ++request.current
    setLoading(true); setError(undefined)
    try {
      const result = await window.api.replies.list(where, order, page)
      if (!alive.current || id !== request.current) return
      setListing(current => page === 1 || !current ? result : {
        ...result, pinned: current.pinned,
        items: [...current.items, ...result.items.filter(next => !current.items.some(item => item.id === next.id) && !current.pinned.some(item => item.id === next.id))],
      })
    } catch (e) { if (alive.current && id === request.current) setError(errorMessage(e)) }
    finally { if (alive.current && id === request.current) setLoading(false) }
  }, [])

  const targetKey = target ? `${target.type}:${target.oid}` : ''
  const requestedListing = useRef<string>(undefined)
  useEffect(() => {
    const key = targetKey + ':' + sort
    if (!target || requestedListing.current === key) return
    requestedListing.current = key
    setListing(undefined); setThreads({})
    void load(target, sort, 1)
  }, [targetKey, sort])

  const listingRef = useRef(listing)
  listingRef.current = listing
  const loadingRef = useRef(loading)
  loadingRef.current = loading
  // The next page loads as the end of the list comes into view.
  useEffect(() => {
    const el = end.current, root = scroller.current
    if (!el || !root || !target || !listing?.hasMore) return
    const observer = new IntersectionObserver(([entry]) => {
      const current = listingRef.current
      if (entry.isIntersecting && current?.hasMore && !loadingRef.current) void load(target, sort, current.page + 1)
    }, { root, rootMargin: '0px 0px 240px 0px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [targetKey, sort, listing?.hasMore, listing?.page, load])

  // Lists, threads and comments that do not hold `id` keep their objects, so only the comment that changed renders again.
  const patchReply = useCallback((id: string, change: (reply: ReplyItem) => ReplyItem) => {
    const map = (list: ReplyItem[]): ReplyItem[] => {
      let changed = false
      const next = list.map(reply => {
        const result = reply.id === id ? change(reply) : reply.preview.some(child => child.id === id) ? { ...reply, preview: map(reply.preview) } : reply
        if (result !== reply) changed = true
        return result
      })
      return changed ? next : list
    }
    setListing(current => {
      if (!current) return current
      const items = map(current.items), pinned = map(current.pinned)
      return items === current.items && pinned === current.pinned ? current : { ...current, items, pinned }
    })
    setThreads(current => {
      let changed = false
      const next = Object.fromEntries(Object.entries(current).map(([root, thread]) => {
        const items = map(thread.items), own = thread.own && map(thread.own)
        if (items === thread.items && own === thread.own) return [root, thread]
        changed = true
        return [root, { ...thread, items, own }]
      }))
      return changed ? next : current
    })
  }, [])

  const busyLikes = useRef(new Set<string>())
  const likeReply = useCallback((reply: ReplyItem) => {
    if (!target) return
    if (!uid) { onLogin(); return }
    if (busyLikes.current.has(reply.id)) return
    busyLikes.current.add(reply.id)
    const next = !reply.liked
    const flip = (value: boolean) => (r: ReplyItem): ReplyItem => r.liked === value ? r : { ...r, liked: value, likes: Math.max(0, r.likes + (value ? 1 : -1)) }
    patchReply(reply.id, flip(next))
    window.api.replies.like(target, reply.id, next)
      .catch(e => { if (alive.current) patchReply(reply.id, flip(!next)); toast(`点赞没有成功：${errorMessage(e)}`) })
      .finally(() => busyLikes.current.delete(reply.id))
  }, [targetKey, uid, onLogin, patchReply])

  const answerReply = useCallback((reply: ReplyItem) => {
    if (!uid) { onLogin(); return }
    setAnswer({ root: reply.root ?? reply.id, parent: reply.id, name: reply.name })
    requestAnimationFrame(() => composer.current?.focus())
  }, [uid, onLogin])

  const openThread = useCallback(async (root: ReplyItem, page = 1): Promise<void> => {
    if (!target) return
    setThreads(current => {
      const thread = current[root.id]
      return { ...current, [root.id]: { items: thread?.items ?? [], ...(thread?.own ? { own: thread.own } : {}), page: thread?.page ?? 0, hasMore: thread?.hasMore ?? true,
        total: thread?.total ?? root.replies, open: true, loading: true } }
    })
    try {
      const result = await window.api.replies.children(target, root.id, page)
      if (!alive.current) return
      setThreads(current => ({ ...current, [root.id]: threadWithPage(current[root.id], page, result, root.replies) }))
    } catch (e) {
      if (alive.current) setThreads(current => ({ ...current, [root.id]: { ...current[root.id], loading: false, error: errorMessage(e) } }))
    }
  }, [targetKey])
  const closeThread = useCallback((root: ReplyItem): void => setThreads(current => ({ ...current, [root.id]: { ...current[root.id], open: false } })), [])
  const showThread = useCallback((root: ReplyItem, page?: number): void => { void openThread(root, page) }, [openThread])

  // The composer grows with its text.
  useLayoutEffect(() => {
    const el = composer.current
    if (!el) return
    el.style.height = 'auto'
    const line = parseFloat(getComputedStyle(el).lineHeight) || 20
    el.style.height = `${Math.min(el.scrollHeight, line * COMPOSER_LINES + 18)}px`
  }, [text, targetKey])

  const markArriving = (id: string): void => {
    setArriving(current => new Set(current).add(id))
    setTimeout(() => { if (alive.current) setArriving(current => { const next = new Set(current); next.delete(id); return next }) }, 1200)
  }

  async function post(): Promise<void> {
    const message = text.trim()
    if (!target || !message || posting) return
    if (!uid) { onLogin(); return }
    if (message.length > MAX_REPLY_LENGTH) { toast(`评论最多 ${MAX_REPLY_LENGTH} 字`); return }
    setPosting(true)
    const what = composing.current, replying = answer
    const account = uid, draftId = initial.id
    startSending(account, draftId, what)
    try {
      const sent = await window.api.replies.post(target, message, replying ? { root: replying.root, parent: replying.parent } : undefined)
      // Published, also when the page was closed while it was being sent: nothing to bring back next time.
      endSending(account, draftId, true)
      toast(replying ? '回复已发布' : '评论已发布', 'ok', { duration: 2400 })
      if (!alive.current) return
      // Bilibili may send the new comment back without its emote pictures; the panel already knows them.
      const created = sent && { ...sent, emotes: { ...knownEmotes(sent.text), ...sent.emotes } }
      settleSent(what)
      if (replying) {
        const root = listing?.items.find(reply => reply.id === replying.root) ?? listing?.pinned.find(reply => reply.id === replying.root)
        if (created) {
          setThreads(current => ({ ...current, [replying.root]: threadWithReply(current[replying.root], root, created) }))
          patchReply(replying.root, reply => ({ ...reply, replies: reply.replies + 1 }))
          markArriving(created.id)
        } else if (root) void openThread(root)
      } else if (created) {
        setListing(current => current ? { ...current, items: [created, ...current.items], total: current.total + 1 } : current)
        markArriving(created.id)
        scroller.current?.querySelector('.reply-head')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      } else if (sort !== 'new') setSort('new')
      else void load(target, 'new', 1)
    } catch (e) {
      endSending(account, draftId, false)
      toast(`发布没有成功：${errorMessage(e)}`)
    } finally { if (alive.current) setPosting(false) }
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void post() }
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault(); event.stopPropagation()
    if (emoteOpen) { closeEmotes(); return }
    if (answer) { setAnswer(undefined); return }
    onBack()
  }

  const closeEmotes = useCallback(() => setEmoteOpen(false), [])
  /** At the caret, replacing any selection; the composer keeps focus so several can be picked in a row. */
  const insertEmote = useCallback((emote: ReplyEmote) => {
    const el = composer.current
    if (!el) return
    const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? start
    const next = el.value.slice(0, start) + emote.code + el.value.slice(end)
    if (next.length > MAX_REPLY_LENGTH) { toast(`评论最多 ${MAX_REPLY_LENGTH} 字`); return }
    setText(next)
    const caret = start + emote.code.length
    requestAnimationFrame(() => { el.focus({ preventScroll: true }); el.setSelectionRange(caret, caret) })
  }, [])

  const focusComposer = useCallback(() => {
    if (!uid) { onLogin(); return }
    composer.current?.focus()
  }, [uid, onLogin])

  const shown = (listing?.items.length ?? 0) + (listing?.pinned.length ?? 0)
  const total = listing?.total ?? item.stat?.comment ?? 0
  const length = text.length

  const renderReply = (reply: ReplyItem) => <ReplyEntry key={reply.id} reply={reply} thread={threads[reply.id]} now={now} arriving={arriving}
    onLike={likeReply} onAnswer={answerReply} onOpenThread={showThread} onCloseThread={closeThread}/>

  return <section className="dynamic-detail" data-leaving={leaving || undefined} aria-label="动态详情" onKeyDown={onKeyDown}>
    <header className="dynamic-detail-bar">
      <button type="button" ref={back} className="dynamic-detail-back" onClick={onBack} title="返回列表（Esc）"><ChevronLeft size={16} aria-hidden/>返回</button>
      <strong>动态详情</strong>
      <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭" title="关闭面板"><X size={16}/></button>
    </header>
    <div className="dynamic-detail-scroll" ref={scroller}>
      <DynamicCard item={item} now={now} unread={false} arriving={false} liveRoomId={liveRoomId} full onOpenRoom={onOpenRoom} onComments={target ? focusComposer : undefined}/>
      <div className="reply-head">
        <h4>评论{total > 0 && <span>{compactCount(total)}</span>}</h4>
        {target && <nav className="reply-sorts" aria-label="评论排序" style={{ '--at': SORTS.findIndex(s => s.id === sort) } as CSSProperties}>
          <i className="reply-sorts-marker" aria-hidden/>
          {SORTS.map(option => <button type="button" key={option.id} aria-pressed={sort === option.id} onClick={() => setSort(option.id)}>{option.label}</button>)}
        </nav>}
      </div>
      {!target ? detailError ? <div className="community-error" role="alert"><p>评论读取失败：{detailError}</p></div>
        : fresh ? <p className="reply-empty" role="status">这条动态暂时无法查看评论</p> : <ReplySkeleton/>
        : !listing && loading ? <ReplySkeleton/>
        : <>
          {listing && shown > 0 && <ul className="reply-list">
            {listing.pinned.map(renderReply)}
            {listing.items.map(renderReply)}
          </ul>}
          {listing && shown === 0 && !loading && !error && <p className="reply-empty"><MessageCircle size={20} aria-hidden/>暂无评论{uid ? '，来说第一句吧' : ''}</p>}
          {error && <div className="community-error" role="alert"><p>{error}</p><button type="button" disabled={loading} onClick={() => void load(target, sort, listing ? listing.page + 1 : 1)}>重试</button></div>}
          {listing?.hasMore && <div ref={end} className="reply-end" aria-hidden/>}
          {listing && loading && <p className="reply-loading" role="status"><LoaderCircle className="spin" size={14}/>加载中…</p>}
          {listing && !listing.hasMore && shown > 0 && !loading && (!uid && total > shown
            ? <p className="reply-login-hint">未登录只能看到前几条评论。<button type="button" onClick={onLogin}>登录查看全部 {compactCount(total)} 条</button></p>
            : <p className="reply-done">没有更多评论了</p>)}
        </>}
    </div>
    {target && (uid ? <form className="reply-composer" onSubmit={event => { event.preventDefault(); void post() }}>
      <ReplyEmotePicker key={uid} open={emoteOpen} uid={uid} upUid={item.uid} toggle={emoteToggle} onPick={insertEmote} onClose={closeEmotes}/>
      {answer && <div className="reply-answering"><span>回复 <b>@{answer.name}</b></span>
        <button type="button" className="icon-btn" aria-label="取消回复" title="取消回复（Esc）" onClick={() => setAnswer(undefined)}><X size={14}/></button></div>}
      <div className="reply-input">
        <button type="button" ref={emoteToggle} className="icon-btn reply-emote-toggle" aria-label="表情" title="表情" aria-expanded={emoteOpen} disabled={!target}
          onClick={() => setEmoteOpen(current => !current)}><Smile size={18}/></button>
        <textarea ref={composer} value={text} rows={1} maxLength={MAX_REPLY_LENGTH + 200} disabled={!target}
          placeholder={answer ? `回复 @${answer.name}` : '发一条友善的评论'} aria-label={answer ? `回复 ${answer.name}` : '写评论'}
          onChange={event => setText(event.target.value)} onKeyDown={onComposerKey}/>
        <button type="submit" className="primary" disabled={!target || !text.trim() || posting || length > MAX_REPLY_LENGTH} title={`发布（${keyLabel('publish')}）`}>
          {posting ? <LoaderCircle className="spin" size={16} aria-hidden/> : <SendHorizontal size={16} aria-hidden/>}<span>发布</span>
        </button>
      </div>
      {length > COUNT_FROM && <small className={`reply-count${length > MAX_REPLY_LENGTH ? ' is-over' : ''}`}>{length} / {MAX_REPLY_LENGTH}</small>}
    </form> : <div className="reply-composer is-locked"><button type="button" className="primary" onClick={onLogin}><QrCode size={16} aria-hidden/>登录后发表评论</button></div>)}
  </section>
})
