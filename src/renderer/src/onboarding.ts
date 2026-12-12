import { shortcutLabel } from '../../shared/keys'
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
export const guideSteps = (platform: string): TourStep[] => [
  { target: '.join-form', title: '打开直播间', body: `输入房间号或粘贴链接即可打开，可以同时开多个。按 ${shortcutLabel('join', platform)} 快速定位到这里。` },
  { target: '.follow-trigger', title: '直播列表', body: '你的收藏和 B 站关注都在这里，点一下就能打开。旁边的按钮可以查看收藏主播的动态。' },
  { target: '.account > button.primary', title: '扫码登录', body: `${LOGIN_SAFETY}登录后才能发弹幕、送礼物和看到完整昵称。`, loggedOutOnly: true },
  { target: '.layout-chip', title: '布局方案', body: '把一组直播间存成方案，之后可以一键切换。' },
  { target: '.tools-trigger', title: '工具', body: '消费账本、记录搜索与统计、粉丝牌，以及所有房间的本地记录开关（单个房间在栏头的数据库图标）。' },
  { target: '[aria-label="打开设置"]', title: '设置', body: '外观、屏蔽、提醒等设置都在这里。这份引导随时可以在“使用说明”里再看。' },
]

/** Reference only: appearing in the middle of watching a room would get in the way. */
export const roomGuide = (platform: string): GuideItem[] => [
  { title: '直播间按钮', body: '标题右侧依次是聚焦、画面、置顶弹幕窗、重新连接和关闭。在置顶窗里点“调整画面”可以拖动位置，点“保存位置”确认，按 Esc 取消。' },
  { title: '监控室', body: `按 ${shortcutLabel('wall', platform)} 或点顶栏的“监控室”，把已打开的房间排成画面墙。进入后开播的房间自动播放。单击格子切换声音，双击进入聚焦；按住格子拖到另一格上交换位置，一大多小里拖到大画面就换成主画面。鼠标在画面上移动时显示主播名字和播放控制，停下一会儿自动隐藏。鼠标移到顶部可以打开直播列表添加房间、换布局、只看开播或全部静音。监控室有自己的房间列表：格子右上角的 × 只把它从墙上拿掉，房间栏不变；在墙上新加的房间标着「仅监控室」，不会出现在房间栏，需要时点「加入房间栏」。「按房间栏重置」还原。按 Esc 退出。` },
  { title: '自由排布', body: '监控室的布局选“自由排布”后，格子铺满整面墙。拖动格子之间的缝调整大小，双击缝均分；按住格子拖到另一格中央交换位置，拖到边上停靠在那一侧。' },
  { title: '聚焦时切换直播间', body: `聚焦时按 ${shortcutLabel('join', platform)} 打开直播导航。单击房间预览弹幕，双击切换过去；输入文字可以筛选，输入房间号后回车打开新房间。` },
  { title: '弹幕列表', body: `登录后进直播间会先显示最近的几条弹幕（最多 10 条），断线重连时补上断线期间的。右键弹幕可以复制、+1、屏蔽或高亮。房间多到放不下时，顶部会出现切换条，也可以按 ${shortcutLabel('nextRoom', platform)} 切换。高亮的弹幕（关键词、标记的用户、提到你的名字）在置顶弹幕窗和画面弹幕里同样高亮；在 设置 → 屏蔽与高亮 里可以打开“不在眼前时提醒”，别的房间出现高亮弹幕时右下角提示一下。` },
  { title: '发送弹幕', body: `回车发送，Shift+回车换行，↑ 调出最近发送。输入框上方的「常用语」按钮打开常用语和最近发送：点最近发送旁的星标存为常用语，常用语在每个直播间都能用，点一下填进输入框。输入区中间的把手可以收起输入区，草稿和任务都会保留。${shortcutLabel('composer', platform)} 定位到对应房间的输入框。` },
  { title: '本地记录', body: '打开房间标题栏的记录开关后，这个房间的弹幕保存在本机。工具里的“搜索与统计”可以搜记录、看单场统计；统计里的“高能时刻”列出一场直播里弹幕最密的几段，点一下在弹幕栏里看当时的记录。在弹幕栏里看一条旧记录时，向上、向下滚动都会继续读。设置 → 记录与缓存 里可以设保留时间，也可以给单个直播间单独设期限或永久保留。' },
  { title: '录像', body: '点房间标题栏的摄像机按钮会打开一个小面板：选好这一次的画质和分段、确认保存位置，点“开始录像”才开始，把这个直播间的画面和声音原样存成视频文件；不打开画面也能录。录的时候再点这个按钮，可以看到正在存的文件并停止。设置 → 直播画面 → 录像 里是默认的保存位置、画质和分段，还可以把直播间加入“开播自动录像”：应用开着时一开播就开始录，下播自动结束。文件按“主播_房间号”分文件夹存放；直播流中断后重新连上会另起一个文件。退出应用时录像随之停止。' },
  { title: '礼物和 SC', body: '在房间底部，登录后可用。每个账号第一次使用前，按钮是灰色带锁的，点一下会说明风险，勾选同意后才启用；随时可以在 设置 → 弹幕与礼物 里关闭。启用后每笔付款前仍会再次确认。发 SC 时除了固定档位，还可以在「其他金额」里填整十的电池数量。' },
  { title: '收藏动态', body: `点“直播列表”旁的动态按钮（${shortcutLabel('dynamics', platform)}）查看收藏主播的动态，监控室的顶栏也有入口。默认关闭，开启后用当前账号定时查询，只包括你在 B 站关注了的主播。卡片下方可以点赞、看评论和发评论（输入框左边的笑脸选表情），只在你点按钮时发出；动态和评论里的图片点开看大图，直播推荐的封面点一下就在这里打开直播间。点头像只看一个人；在“我的收藏”里点铃铛可以关闭某个主播的提醒。` },
]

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
