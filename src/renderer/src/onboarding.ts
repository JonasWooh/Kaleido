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
export const LOGIN_SAFETY = 'B 站官方的扫码登录，不需要输入密码。登录凭证加密保存在本机，只用于访问 B 站，不会上传给开发者或其他第三方。'

/**
 * The only guide that appears by itself, once, on first launch. Settings → 使用说明 shows the same text.
 * Written to docs/ui-text-style.md: a step is at most 40 characters and a point of the reference page 24, each says the
 * one thing the control does not show, as a phrase rather than a sentence. The sign-in step runs longer because what
 * happens to the credentials is stated in full.
 */
export const TOUR_STEPS: readonly TourStep[] = [
  { target: '.join-form', title: '打开直播间', body: '输入房间号或粘贴链接。能同时开多个，Ctrl+L 回到这里。' },
  { target: '.follow-trigger', title: '直播列表', body: '收藏和 B 站关注，点一下打开。旁边是收藏主播的动态。' },
  { target: '.account > button.primary', title: '扫码登录', body: `登录后才能发弹幕、送礼物、看到完整昵称。${LOGIN_SAFETY}`, loggedOutOnly: true },
  { target: '.layout-chip', title: '布局方案', body: '把打开的直播间存成一组，一键切换。' },
  { target: '.tools-trigger', title: '工具', body: '消费账本、搜索与统计、粉丝牌、本地记录总开关。' },
  { target: '[aria-label="打开设置"]', title: '设置', body: '外观、屏蔽、提醒都在这里。引导在「使用说明」里重看。' },
]

/** Reference only: appearing in the middle of watching a room would get in the way. At most five points a subject. */
export const ROOM_GUIDE: readonly GuideTopic[] = [
  { title: '直播间按钮', points: [
    '双击标题栏或 Alt+F 聚焦，Esc 退出',
    '置顶弹幕窗浮在游戏和其他窗口上面',
    '置顶弹幕窗里点「调整画面」拖动位置',
    'Alt+R 重新连接',
  ] },
  { title: '监控室', points: [
    'Alt+W 进入，Esc 退出',
    '单击切换声音，双击聚焦',
    '拖动格子交换位置',
    '鼠标移到顶部：添加直播间、换布局、全部静音',
    '× 只从墙上移除，房间栏不变',
  ] },
  { title: '自由排布', points: [
    '监控室布局选「自由排布」',
    '拖动格子间的缝调大小，双击均分',
    '拖到另一格中央交换，拖到边上停靠',
  ] },
  { title: '聚焦时切换直播间', points: [
    'Ctrl+L 打开直播导航',
    '单击预览弹幕，双击切换',
    '输入文字筛选，输入房间号按 Enter 打开',
  ] },
  { title: '弹幕列表', points: [
    '右键弹幕：复制、+1、屏蔽、高亮',
    'Ctrl+Tab 切换直播间',
    '登录后进直播间先显示最近几条弹幕',
    '高亮弹幕在置顶弹幕窗和画面弹幕里同样高亮',
  ] },
  { title: '发送弹幕', points: [
    'Enter 发送，Shift+Enter 换行',
    '↑ 调出最近发送',
    '点最近发送旁的星标，存为常用语',
    '输入区的把手收起输入区，草稿和任务保留',
    'Alt+1…9 跳到对应直播间的输入框',
  ] },
  { title: '本地记录', points: [
    '点标题栏的数据库图标，保存到本机',
    '「工具」里的「搜索与统计」：搜记录、看单场统计',
    '「高能时刻」列出弹幕最密的几段，点开回看',
    '设置 → 记录与缓存 里设保留时间',
  ] },
  { title: '录像', points: [
    '点标题栏的摄像机按钮开始或停止',
    '不打开画面也能录',
    '「开播自动录像」在 设置 → 直播画面 → 录像',
    '文件按「主播_房间号」分文件夹',
    '退出应用时录像停止',
  ] },
  { title: '礼物和 SC', points: [
    '在直播间底部，登录后可用',
    '每个账号首次使用前，要先同意风险说明',
    '每笔付款前都要确认',
    '在 设置 → 弹幕与礼物 里关闭',
    'SC「其他金额」填整十的电池数',
  ] },
  { title: '收藏动态', points: [
    'Alt+D 或「直播列表」旁的按钮打开',
    '默认关闭，开启后用当前账号定时查询',
    '只含已在 B 站关注的收藏主播',
    '点赞和评论只在点按钮时发出',
    '点头像只看一人，「我的收藏」里点铃铛关提醒',
  ] },
]

export const tourSteps = (loggedIn: boolean): TourStep[] => TOUR_STEPS.filter(step => !loggedIn || !step.loggedOutOnly)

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
