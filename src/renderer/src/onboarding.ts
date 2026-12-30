import { platformKeys } from '../../shared/keys'
import { STORAGE_KEYS } from '../../shared/storageKeys'
import { anchoredPosition, type PanelPosition } from './panelPosition'

export interface GuideItem { title: string; body: string }
/** A subject of the reference page: one thing to know per point, so nobody has to read a paragraph to find theirs. */
export interface GuideTopic { title: string; points: readonly string[] }
export interface TourStep extends GuideItem {
  /** What the spotlight lights up. A step whose target is not visible is passed over. */
  target: string
  loggedOutOnly?: boolean
}

/**
 * Checked against the code: QR login only talks to passport.bilibili.com, the session is kept with `safeStorage`
 * (never as plain text), the cookie is only attached to Bilibili API requests and the app has no server of its own.
 * Change this text only if that stops being true.
 */
export const LOGIN_SAFETY = 'B 站官方扫码登录，无需输入密码，凭证仅加密保存在本机，不上传给开发者或第三方。'

/**
 * The only guide that appears by itself, once, on first launch. Settings → 使用说明 shows the same text.
 * Written to docs/ui-text-style.md: a step is at most 40 characters and a point of the reference page 24, each says the
 * one thing the control does not show, as a phrase rather than a sentence. The sign-in step runs longer because what
 * happens to the credentials is stated in full.
 */
export const TOUR_STEPS: readonly TourStep[] = [
  { target: '.join-form', title: '打开直播间', body: '输入房间号或粘贴直播间链接，按 Enter 打开。' },
  { target: '.follow-trigger', title: '直播列表', body: '在「发现」搜主播，或从收藏和 B 站关注里选择。' },
  { target: '.account > button.primary', title: '扫码登录', body: `登录后可发弹幕、送礼物并查看完整昵称。${LOGIN_SAFETY}`, loggedOutOnly: true },
  { target: '[aria-label="打开设置"]', title: '设置', body: '搜功能名就能看到操作方法，也可在「使用说明」里重看引导。' },
]

export const BASIC_GUIDE: readonly GuideItem[] = [
  ...TOUR_STEPS,
  { title: '布局方案', body: '将打开的直播间保存为方案，方便一键切换。' },
  { title: '工具', body: '查看重要消息、最近提醒、本地录像和弹幕记录。' },
]

/** Reference only: appearing in the middle of watching a room would get in the way. At most five points a subject. */
export const ROOM_GUIDE: readonly GuideTopic[] = [
  { title: '直播间按钮', points: [
    '双击标题栏或 Alt+F 聚焦，Esc 退出',
    '置顶弹幕窗浮在游戏和其他窗口上面',
    '置顶弹幕窗里点「调整画面」拖动位置',
    'Alt+R 重新连接',
  ] },
  { title: '播放与声音', points: [
    '顶栏「播放」可切换画面和声音模式',
    '「播放」里的睡眠定时可静音或停止播放',
    '同时播放两路直播画面后，可点「延迟校准」',
    '「工具」里的「静音与快捷键」设置全局静音',
  ] },
  { title: '监控室', points: [
    'Alt+W 进入，Esc 退出',
    '单击切换声音，双击聚焦，长按临时放大',
    '拖动格子交换位置，播满后可点「换一路」',
    '鼠标移到顶部：添加直播间、换布局、全部静音',
    '点 × 只移出监控室，房间栏不变',
  ] },
  { title: '自由排布', points: [
    '监控室布局选「自由排布」',
    '拖动画面分隔线调大小，双击均分',
    '拖到另一格中央交换，拖到边上停靠',
  ] },
  { title: '聚焦时切换直播间', points: [
    'Ctrl+L 打开直播导航',
    '单击预览弹幕，双击切换',
    '输入文字筛选，输入房间号按 Enter 打开',
  ] },
  { title: '弹幕列表', points: [
    '右键弹幕可复制、+1、屏蔽或高亮',
    '登录后，右键其他观众的弹幕可选「回复弹幕」',
    'Ctrl+Tab 切换直播间',
    '登录后进直播间先显示最近几条弹幕',
    '高亮在置顶弹幕窗和画面弹幕中同步生效',
  ] },
  { title: '发送弹幕', points: [
    'Enter 发送，Shift+Enter 换行',
    '↑ 调出最近发送',
    '点最近发送旁的星标，存为常用语',
    '点输入区顶部把手可收起，草稿和任务都会保留',
    'Alt+1…9 跳到对应直播间的输入框',
  ] },
  { title: '本地记录', points: [
    '点「存弹幕」保存本房间消息，窄栏显示数据库图标',
    '「工具」里的「搜索与统计」：搜记录、看单场统计',
    '「高能时刻」列出弹幕最密的几段，点开回看',
    '在「设置 → 记录与缓存」里设保留时间',
  ] },
  { title: '录像', points: [
    '点「录像」选择画质，再点「开始录像」',
    '不打开画面也能录制',
    '在「录像」面板开启「开播自动录像」',
    '从「工具」打开「本地录像」，按主播查找',
    '退出应用时录像停止',
  ] },
  { title: '回看', points: [
    '点直播间的「回看」开启临时回看，关房后清除',
    '录制或缓存满 10 秒后，向左拖进度条',
    '悬停预览缩略图，回看时可选倍速追赶',
    '再点「回看」可保存刚才一分钟',
    '监控室和置顶弹幕窗里没有进度条',
  ] },
  { title: '礼物和 SC', points: [
    '在直播间底部，登录后可用',
    '每个账号首次使用前，要先同意风险说明',
    '付款前默认核对订单，大额付款默认要输入金额',
    '在「设置 → 弹幕与礼物」里调整付款功能',
    'SC「其他金额」填整十的电池数',
  ] },
  { title: '收藏与提醒', points: [
    '打开「直播列表」，选「我的收藏」',
    '点「置顶与排序」可拖动排序或置顶',
    '点主播旁的「提醒」设置开播与动态提醒',
    '在「工具」里查看「最近提醒」和「重要消息」',
  ] },
  { title: '收藏动态', points: [
    'Alt+D 或「直播列表」旁的按钮打开',
    '默认关闭，开启后定时检查关注主播动态',
    '只含已在 B 站关注的收藏主播',
    '点头像只看单个主播，在「我的收藏」点「提醒」关闭',
  ] },
]

/**
 * The guide as this platform shows it. The texts above are `main`'s word for word and name the Windows keys, which is
 * what their length limits are checked on; a Mac shows its own names in their place (shared/keys.ts).
 */
export const guideSteps = (platform: string): TourStep[] => TOUR_STEPS.map(step => ({ ...step, body: platformKeys(step.body, platform) }))
/** Settings → 使用说明「基础功能」: the tour's steps and what follows them. */
export const basicGuide = (platform: string): GuideItem[] => BASIC_GUIDE.map(item => ({ ...item, body: platformKeys(item.body, platform) }))
export const roomGuide = (platform: string): GuideTopic[] => ROOM_GUIDE.map(topic => ({ title: topic.title, points: topic.points.map(point => platformKeys(point, platform)) }))

export const tourSteps = (loggedIn: boolean, platform: string): TourStep[] => guideSteps(platform).filter(step => !loggedIn || !step.loggedOutOnly)

/** Any of these means the app has been used before this guide existed, so an upgrade does not interrupt anyone. */
const EXISTING_USER_KEYS = [STORAGE_KEYS.display, STORAGE_KEYS.legacyDisplay, STORAGE_KEYS.favorites, STORAGE_KEYS.layouts]

/** Without working storage the answer could never be remembered, so the guide stays away instead of repeating. */
export function isFirstLaunch(store?: Pick<Storage, 'getItem'>): boolean {
  try {
    const read = store ?? localStorage
    return read.getItem(STORAGE_KEYS.onboarding) === null && EXISTING_USER_KEYS.every(key => read.getItem(key) === null)
  } catch { return false }
}

export function markTourSeen(store?: Pick<Storage, 'setItem'>): void {
  try { (store ?? localStorage).setItem(STORAGE_KEYS.onboarding, '1') } catch { /* Optional preference storage may be unavailable. */ }
}

/** The follow card (FollowEgg.tsx) shows once per install. Without working storage it stays away, like the guide. */
export function followEggSeen(store?: Pick<Storage, 'getItem'>): boolean {
  try { return (store ?? localStorage).getItem(STORAGE_KEYS.followEgg) !== null } catch { return true }
}

export function markFollowEggSeen(store?: Pick<Storage, 'setItem'>): void {
  try { (store ?? localStorage).setItem(STORAGE_KEYS.followEgg, '1') } catch { /* Optional preference storage may be unavailable. */ }
}

const CARD_MARGIN = 16

/** Next to the target like any panel, and always fully inside the window. */
export function tourCardPlace(target: { left: number; right: number; top: number; bottom: number }, cardWidth: number, viewport: { width: number; height: number }): PanelPosition {
  const place = anchoredPosition(target, cardWidth, viewport.height)
  return { ...place, x: Math.max(CARD_MARGIN, Math.min(place.x, viewport.width - cardWidth - CARD_MARGIN)) }
}
