import { STORAGE_KEYS } from '../../shared/storageKeys'
import { anchoredPosition, type PanelPosition } from './panelPosition'

export interface GuideItem { title: string; body: string }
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
export const LOGIN_SAFETY = '这是 B 站官方的扫码登录：二维码由 B 站登录接口生成，在哔哩哔哩手机客户端上确认即可，不需要输入密码。登录凭证加密保存在本机，只用于访问 B 站；本软件没有自己的服务器，不会上传给开发者或其他第三方。'

/** The only guide that appears by itself, once, on first launch. Settings → 使用说明 shows the same text. */
export const TOUR_STEPS: readonly TourStep[] = [
  { target: '.join-form', title: '打开直播间', body: '输入房间号或粘贴直播间链接，再点“添加直播间”。可以同时打开多个，Ctrl+L 能快速定位到这里。' },
  { target: '.follow-trigger', title: '直播列表', body: '查看你的收藏和 B 站关注，可以直接从这里打开直播间。' },
  { target: '.account > button.primary', title: '扫码登录', body: `${LOGIN_SAFETY}登录后才能发弹幕、送礼物和看到完整昵称。`, loggedOutOnly: true },
  { target: '.layout-chip', title: '布局方案', body: '把一组直播间存成方案，之后可以一键切换。' },
  { target: '.tools-trigger', title: '工具', body: '消费账本、本地记录的搜索与统计、粉丝牌和本地记录开关都在这里。' },
  { target: '[aria-label="打开设置"]', title: '设置', body: '外观、屏蔽与高亮、提醒等都在这里。这份引导和直播间的用法可以随时在“使用说明”里查看。' },
]

/** Reference only: appearing in the middle of watching a room would get in the way. */
export const ROOM_GUIDE: readonly GuideItem[] = [
  { title: '直播间按钮', body: '房间标题右侧依次是聚焦、显示或收起画面、置顶弹幕窗、重新连接和关闭。置顶窗开启画面后，点“调整画面”直接拖动，再点“保存位置”；取消或按 Esc 恢复原位置。关闭弹幕、SC 或礼物开关会立即清除对应消息。' },
  { title: '监控室', body: '打开多个直播间后，按 Alt+W 或顶栏的“监控室”进入画面墙。监控室只排列已打开的房间，按播放上限自动开播；格子里单击选择声音，双击进入聚焦。顶部细栏可切换宫格、一大多小、只看开播中、静音或调整播放上限。按 Esc 或 Alt+W 退出。' },
  { title: '聚焦时切换直播间', body: '聚焦模式下按 Ctrl+L 或点左上角的图标打开直播导航。单击一个已打开的房间只预览它的弹幕，主画面不变；双击它、点行尾的“聚焦”或底部按钮才切换过去。输入框里打字可以筛选，输入房间号或链接回车则打开新房间；什么都不输入时回车切换到正在预览的房间。' },
  { title: '弹幕列表', body: '在弹幕上右键，可以复制、+1、屏蔽或高亮。任一直播间的弹幕区有至少 10% 移出可视范围时，顶部会出现房间切换条；点击即可定位，也可用 Ctrl+Tab 切换。' },
  { title: '发送弹幕', body: '回车发送，Shift+回车换行，↑ 调出最近发送。独轮车和预约同一行中央的把手可收起整个输入区，保留草稿和运行任务；每个房间独立记忆。Alt+1…9 会展开并定位相应输入框。' },
  { title: '礼物和 SC', body: '在房间底部的“赠送礼物”和“发送 SC”，登录后可用，付款前都要确认。' },
  { title: '收藏动态', body: '“直播列表”的“动态”标签显示收藏主播在 B 站发的动态。默认关闭，开启后应用用你的登录信息每隔一两分钟读取一次关注动态，只留下收藏主播的内容，只读，不会点赞、评论或转发。只覆盖已在 B 站关注的主播；第一次读取不提醒，之后的新动态合并成一条提示。点头像只看一个人，“我的收藏”行尾的铃铛可关闭某个收藏的提醒；提醒类型、间隔和系统通知在设置 → 提醒。' },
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

const CARD_MARGIN = 16

/** Next to the target like any panel, and always fully inside the window. */
export function tourCardPlace(target: { left: number; right: number; top: number; bottom: number }, cardWidth: number, viewport: { width: number; height: number }): PanelPosition {
  const place = anchoredPosition(target, cardWidth, viewport.height)
  return { ...place, x: Math.max(CARD_MARGIN, Math.min(place.x, viewport.width - cardWidth - CARD_MARGIN)) }
}
