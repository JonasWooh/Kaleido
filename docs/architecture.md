# 代码分区与工作逻辑

整理日期：2026-11-20，已包含当天复查后的修复。这份文件回答两件事：**每个功能由哪些文件负责**，以及**它们怎样协作**。修改某个功能前先看对应分区，就能知道会牵动哪些文件。各功能的使用说明和取舍仍在各自的文档里（见 [文档导航](index.md)），这里只讲代码。

本次复查的发现和优化办法在 [客户端复查 2026-11-20](client-review-2026-11-20.md)。

## 一、四个进程，一条通道

```
┌────────────── 主进程 src/main ──────────────┐
│ B 站接口 · 登录 · 房间连接 · SQLite · 付款    │
│ 原生窗口 · 流代理 · 各类定时任务              │
└───────▲──────────────▲──────────────▲────────┘
        │ window.api（src/preload/index.ts，通道名在 src/shared/ipc.ts）
┌───────┴──────┐ ┌─────┴───────┐ ┌────┴─────────────┐
│ 主界面        │ │ 播放器宿主   │ │ 置顶弹幕窗 / 小窗 │
│ index.html    │ │ #player      │ │ #overlay / #popout│
│ App.tsx       │ │ 每个房间一个 │ │ 各一个            │
└──────────────┘ └─────────────┘ └──────────────────┘
```

- 同一份渲染层代码按地址 hash 分成四种页面：[main.tsx](../src/renderer/src/main.tsx) 只做分流和首屏骨架，[mount.tsx](../src/renderer/src/mount.tsx) 再按 hash 加载 `App`、`PlayerHostApp`、`OverlayApp` 或 `PopoutApp`。播放器宿主（`#player`）和小窗页面（`#popout`）只在旧版画面下使用；新版画面里小窗由主界面直接画。
- 渲染层不直接碰网络、文件和数据库，全部经 `window.api` 调主进程。主进程的每个处理函数由 [ipc-handler.ts](../src/main/ipc-handler.ts) 统一包装：先等登录数据读完，再返回 `{ ok, data }` 或 `{ ok: false, error }`。
- **视频默认就在主界面里**（2026-11-27 起，方案 B）。每个打开画面的房间是主界面里的一个 `<video>`，在栏、聚焦、监控室之间移动的是同一个元素；小窗和置顶窗显示它的镜像。旧版画面（方案 A）作为回退保留一个版本周期：设置 → 直播画面 → 使用旧版画面后，每个房间又是一个独立的 `WebContentsView`（播放器宿主页面），叠在主界面视图的下面，主界面挖洞让画面透出来。两种方式都只通过 `PlayerSurface` 使用，详见第四节。

## 二、主进程分区

装配入口是 [index.ts](../src/main/index.ts)：创建所有服务、注册 IPC、把服务之间的事件接起来。它本身几乎没有业务逻辑，但**所有跨服务的联动都写在这里**（例如房间状态变化要同时通知开播提醒、预约、独轮车、播放器、小窗、置顶窗、贡献榜）。

| 分区 | 文件 | 职责与工作方式 |
| --- | --- | --- |
| 启动与窗口 | [startup.ts](../src/main/startup.ts)、[app-window.ts](../src/main/app-window.ts)、[layered-window.ts](../src/main/layered-window.ts)、[window-state.ts](../src/main/window-state.ts) | 创建“分层窗口”：一个原生窗口里放界面视图，视频视图插在它下面。记住窗口位置和最大化状态；`Ctrl+R` 刷新和 `F12` 也在这里拦截。 |
| 退出与刷新 | [app-lifecycle.ts](../src/main/app-lifecycle.ts)、[exit-guard.ts](../src/main/exit-guard.ts) | 有预约或付款在进行时用系统对话框确认；关闭、刷新、崩溃和退出按固定顺序停止任务，最后等本地记录落盘（最多 15 秒）。 |
| 账号 | [bili/auth.ts](../src/main/bili/auth.ts)、[bili/cookies.ts](../src/main/bili/cookies.ts)、[bili/http.ts](../src/main/bili/http.ts)、[bili/wbi.ts](../src/main/bili/wbi.ts) | 扫码登录、登录状态、Cookie 加密落盘、统一请求头和 wbi 签名。登录或退出后，`index.ts` 重置播放器、独轮车、预约、付款缓存并重连所有房间。 |
| 房间连接 | [rooms.ts](../src/main/rooms.ts)、[bili/room.ts](../src/main/bili/room.ts)、[bili/parse.ts](../src/main/bili/parse.ts)、[bili/gifts.ts](../src/main/bili/gifts.ts)、[bili/interactions.ts](../src/main/bili/interactions.ts) | 每个房间一条 WebSocket（`RoomConnection`），带看门狗和退避重连。原始命令经 `parseCommand` 变成统一事件。`RoomManager` 每 100ms 把所有房间的事件合成一批推给界面；自己账号的弹幕回显不等这 100ms，立即合批发出。 |
| 发送 | [bili/danmaku.ts](../src/main/bili/danmaku.ts)、[bili/emoticons.ts](../src/main/bili/emoticons.ts) | 手动弹幕、+1、表情共用一个发送器和每房间 1.5 秒间隔。发送前复核房间仍然打开。 |
| 独轮车 | [auto-send.ts](../src/main/auto-send.ts)、[risk-planner.ts](../src/main/risk-planner.ts)、[risk-worker.ts](../src/main/risk-worker.ts)、[risk-dictionary.ts](../src/main/risk-dictionary.ts)，规则在 [shared/autoSend.ts](../src/shared/autoSend.ts)、[shared/textPlan.ts](../src/shared/textPlan.ts)、[shared/riskMatcher.ts](../src/shared/riskMatcher.ts) | 定时重复文字、表情或拆分长文。风险词过滤和分段在 Worker 线程规划；发送走上面的同一个发送器。条件动作（主播发言、改标题、开播）由 `index.ts` 把房间事件转给它。 |
| 付款 | [bili/revenue.ts](../src/main/bili/revenue.ts)、[bili/revenue-api.ts](../src/main/bili/revenue-api.ts)、[ledger.ts](../src/main/ledger.ts)、[ledger-db.ts](../src/main/ledger-db.ts)，金额换算在 [shared/money.ts](../src/shared/money.ts)、[shared/ledger.ts](../src/shared/ledger.ts) | 先报价（`prepare`）再确认（`confirm`），订单只提交一次，付款前同步写入账本。账本是独立的 SQLite 文件。 |
| 预约 | [sc-reservations.ts](../src/main/sc-reservations.ts)，规则在 [shared/scReservation.ts](../src/shared/scReservation.ts)、[shared/superChatEligibility.ts](../src/shared/superChatEligibility.ts) | 预约弹幕和预约 SC。有自己的房间连接引用，关闭房间栏不会取消。SC 走与手动相同的付款路径，付款前有可取消的倒计时。不跨重启、不重试。 |
| 本地记录 | [buffered-archive.ts](../src/main/buffered-archive.ts)、[archive-client.ts](../src/main/archive-client.ts)、[archive-worker.ts](../src/main/archive-worker.ts)、[archive.ts](../src/main/archive.ts)，查询类型在 [shared/history.ts](../src/shared/history.ts) | 三层：`BufferedArchive` 是内存队列，按设置的间隔（默认 30 秒）成批写入；`ArchiveClient` 把请求转给 Worker；`ArchiveStore` 在 Worker 里操作 SQLite。读历史前先把队列写完，保证先写后读。 |
| 设置与搬运 | [settings.ts](../src/main/settings.ts)、[preferences-files.ts](../src/main/preferences-files.ts)、[atomic-file.ts](../src/main/atomic-file.ts)、[data-ipc.ts](../src/main/data-ipc.ts) | `settings.json` 的读写和校验；设置导出、导入和导入前备份。`data-ipc.ts` 集中注册设置搬运、历史、账本这三组 IPC。 |
| 播放 | [player-runtime.ts](../src/main/player-runtime.ts)、[player-view.ts](../src/main/player-view.ts)、[playback.ts](../src/main/playback.ts)、[stream-proxy.ts](../src/main/stream-proxy.ts)、[stream-readiness.ts](../src/main/stream-readiness.ts)、[bili/stream.ts](../src/main/bili/stream.ts) | 见第四节。 |
| 置顶弹幕窗与小窗 | [overlay.ts](../src/main/overlay.ts)、[overlay-window.ts](../src/main/overlay-window.ts)、[popout.ts](../src/main/popout.ts) | 两个置顶窗口的创建、位置记忆、锁定（鼠标穿透）和全局快捷键。`overlay.forward` 把所选房间的事件按显示规则过滤后转给置顶窗。 |
| 直播工具 | [bili/community.ts](../src/main/bili/community.ts)、[live-monitor.ts](../src/main/live-monitor.ts)、[session-rank.ts](../src/main/session-rank.ts)、[lottery.ts](../src/main/lottery.ts)、[bili/lottery.ts](../src/main/bili/lottery.ts)、[bili/assets.ts](../src/main/bili/assets.ts) | 关注列表、用户卡片、粉丝牌、官方榜单（按账号缓存）；收藏房间的开播轮询和提醒；本机累计贡献；抽奖和红包提示；粉丝牌、气泡等装饰素材。 |
| 收藏动态 | [bili/dynamics.ts](../src/main/bili/dynamics.ts)、[dynamics-monitor.ts](../src/main/dynamics-monitor.ts)、[dynamics-store.ts](../src/main/dynamics-store.ts)，类型与文案在 [shared/dynamics.ts](../src/shared/dynamics.ts) | 关注动态流的解析与只读请求；收藏房间批量识别主播；按间隔轮询、基线、退避、未读和提示；`dynamics.json` 缓存（与账号绑定）。收藏列表沿用 `live:watch`，两个监控各取所需。 |
| 动态点赞与评论 | [bili/replies.ts](../src/main/bili/replies.ts)、[dynamic-interactions.ts](../src/main/dynamic-interactions.ts) | 评论列表、回复与动态详情的解析；点赞、评论点赞、发评论只经 `DynamicInteractions`：校验输入、要求登录与 CSRF、防重复、换账号丢弃结果，成功的点赞写回动态缓存。没有定时调用。 |

### 一条弹幕在主进程里的路径

```
WebSocket 消息
  → RoomConnection：parseCommand → 去重（SC、礼物）
  → RoomManager.queue：同时交给独轮车、预约、本机贡献榜观察
  → 每 100ms flush（自己的回显立即 flush）
      ├─ BufferedArchive.enqueue   （开启本地记录时）
      ├─ 主界面 IPC room:events
      └─ OverlayService.forward    （置顶窗打开且是这个房间时）
```

## 三、主界面分区

### 3.1 外壳：[App.tsx](../src/renderer/src/App.tsx)

`App` 是主界面的总装配：顶栏、房间行、各种对话框，以及登录状态、设置、显示偏好、聚焦房间这些全局状态。它是渲染层**耦合最集中**的地方，下面这些文件都由它直接驱动：

| 功能 | 文件 |
| --- | --- |
| 打开、关闭、排序、恢复房间 | [useRooms.ts](../src/renderer/src/useRooms.ts)；房间号和链接的解析在 [shared/roomInput.ts](../src/shared/roomInput.ts)，主进程共用 |
| 顶栏的房间号输入框 | [JoinForm.tsx](../src/renderer/src/JoinForm.tsx)：输入的文字留在这个组件里，打字不经过 `App` |
| 栏宽记忆 | [useColumnWidths.ts](../src/renderer/src/useColumnWidths.ts) |
| 拖动和键盘排序 | [useColumnReorder.ts](../src/renderer/src/useColumnReorder.ts)、[useFlip.ts](../src/renderer/src/useFlip.ts) |
| 快捷键 | [shortcuts.ts](../src/renderer/src/shortcuts.ts) |
| 房间切换条和定位光圈 | [RoomStrip.tsx](../src/renderer/src/RoomStrip.tsx)、[spotlight.ts](../src/renderer/src/spotlight.ts) |
| 主题和配色 | [theme.ts](../src/renderer/src/theme.ts) |
| 显示偏好（屏蔽、高亮、字号等） | [displayPreferences.ts](../src/renderer/src/displayPreferences.ts)，规则在 [shared/display.ts](../src/shared/display.ts) |
| 布局方案 | [LayoutMenu.tsx](../src/renderer/src/LayoutMenu.tsx)、[layouts.ts](../src/renderer/src/layouts.ts)，匹配规则在 [shared/layouts.ts](../src/shared/layouts.ts) |
| 开播提醒 | [useLiveMonitor.ts](../src/renderer/src/useLiveMonitor.ts) |
| 收藏动态 | [useDynamics.ts](../src/renderer/src/useDynamics.ts)；「直播列表」抽屉的「动态」标签是 [DynamicsFeed.tsx](../src/renderer/src/DynamicsFeed.tsx)（按需加载）和 [DynamicCard.tsx](../src/renderer/src/DynamicCard.tsx)；点赞与评论按钮在 [DynamicActions.tsx](../src/renderer/src/DynamicActions.tsx)，评论页 [DynamicDetail.tsx](../src/renderer/src/DynamicDetail.tsx) 以传送门盖在抽屉上，动态列表留在下面；评论表情面板是 [ReplyEmotePicker.tsx](../src/renderer/src/ReplyEmotePicker.tsx)（窗口内共用一份表情包）；正文和评论里的表情图片由 [EmoteText.tsx](../src/renderer/src/EmoteText.tsx) 绘制；看大图是 App 里只挂一次的 [ImageViewer.tsx](../src/renderer/src/ImageViewer.tsx)，任何地方调用 `showImages` 打开；屏幕上的卡片通过 `dynamics:stats` 让主进程刷新计数 |
| 通知、提示气泡 | [toasts.tsx](../src/renderer/src/toasts.tsx)、[TitleTooltip.tsx](../src/renderer/src/TitleTooltip.tsx) |
| 首次引导 | [OnboardingTour.tsx](../src/renderer/src/OnboardingTour.tsx)、[onboarding.ts](../src/renderer/src/onboarding.ts) |

**房间数据有两份，用途不同**，这是最容易混淆的一点：

- `useRooms` 里的 `useReducer` 保存**房间列表和摘要状态**（名字、标题、直播和连接状态、提示文字），消息数组始终是空的。它变化时 `App` 重新渲染；`RoomColumn` 用 `memo` 隔离其他栏。
- 模块级的 `liveRooms` Map 保存每个房间的消息和完整状态。弹幕、观看人数和心跳计数通过按房间订阅更新（`useRoomSnapshot`、`useRoomProjection`）。休眠栏仅接收自己的状态更新；聚焦导航直接订阅各房间的观看人数。

### 3.2 一个房间栏：[RoomColumn.tsx](../src/renderer/src/RoomColumn.tsx)

一栏从上到下由这些部分组成，各自的文件如下：

| 部分 | 文件 | 工作方式 |
| --- | --- | --- |
| 栏头 | `RoomColumn.tsx` 本身，[ListenButton.tsx](../src/renderer/src/ListenButton.tsx)、[OverlayControl.tsx](../src/renderer/src/OverlayControl.tsx) | 聚焦、画面开关、置顶窗、重连、关闭；双击空白处切换聚焦。 |
| 画面 | [RoomPlayer.tsx](../src/renderer/src/RoomPlayer.tsx) → [PlayerSurface.tsx](../src/renderer/src/PlayerSurface.tsx) 或 [FocusStage.tsx](../src/renderer/src/FocusStage.tsx) | 见第四节。 |
| SC 条 | [SuperChatBoard.tsx](../src/renderer/src/SuperChatBoard.tsx)、[superChats.ts](../src/renderer/src/superChats.ts) | 金额条按剩余时间排空；到期后移入本场历史。只在下一条 SC 到期时唤醒 React。 |
| 折叠抽屉 | `RoomColumn.tsx`、[SessionRankPanel.tsx](../src/renderer/src/SessionRankPanel.tsx) | “本地记录”和“本场排行”共用一行，同时只开一个。 |
| 浮动提示 | [GiftTicker.tsx](../src/renderer/src/GiftTicker.tsx)、[giftTickerLines.ts](../src/renderer/src/giftTickerLines.ts)、[EntryHint.tsx](../src/renderer/src/EntryHint.tsx)、[LotteryBadges.tsx](../src/renderer/src/LotteryBadges.tsx) | 他人礼物、进场和关注、抽奖。礼物与进场提示通过共享订阅接收各房间的批次。 |
| 消息列表 | [useRoomTimeline.ts](../src/renderer/src/useRoomTimeline.ts)、[chatWindow.ts](../src/renderer/src/chatWindow.ts)、[MessageRows.tsx](../src/renderer/src/MessageRows.tsx)、[foldRepeated.ts](../src/renderer/src/foldRepeated.ts)、[ChatItem.tsx](../src/renderer/src/ChatItem.tsx)、[Badges.tsx](../src/renderer/src/Badges.tsx)、[styleAssets.tsx](../src/renderer/src/styleAssets.tsx) | 见下文。 |
| 右键菜单 | [MessageMenu.tsx](../src/renderer/src/MessageMenu.tsx) | 复制、+1、资料、高亮、屏蔽。 |
| 输入区 | [RoomComposer.tsx](../src/renderer/src/RoomComposer.tsx)、[composerFocus.ts](../src/renderer/src/composerFocus.ts)、[DanmakuInput.tsx](../src/renderer/src/DanmakuInput.tsx)、[EmoticonPicker.tsx](../src/renderer/src/EmoticonPicker.tsx)、[sendEcho.ts](../src/renderer/src/sendEcho.ts)、[sendCooldown.ts](../src/renderer/src/sendCooldown.ts)、[sentHistory.ts](../src/renderer/src/sentHistory.ts) | 折叠只改布局，不销毁草稿和任务。发送后监听自己的回显，6 秒没有收到就提示。 |
| 独轮车入口 | [AutoSendControl.tsx](../src/renderer/src/AutoSendControl.tsx)、[RiskDictionaryEditor.tsx](../src/renderer/src/RiskDictionaryEditor.tsx)；顶栏汇总在 [AutoSendCenter.tsx](../src/renderer/src/AutoSendCenter.tsx) | 状态由主进程推送，按 `revision` 丢弃过期的。 |
| 预约入口 | [DanmakuReservation.tsx](../src/renderer/src/DanmakuReservation.tsx)、[ReservationTrigger.tsx](../src/renderer/src/ReservationTrigger.tsx)、[ScReservationSetup.tsx](../src/renderer/src/ScReservationSetup.tsx)、[scReservations.ts](../src/renderer/src/scReservations.ts)；顶栏汇总在 [ScReservationCenter.tsx](../src/renderer/src/ScReservationCenter.tsx) | 同上，列表由主进程推送。 |
| 礼物和 SC | [RevenuePanel.tsx](../src/renderer/src/RevenuePanel.tsx)（外壳）、[RevenueDialog.tsx](../src/renderer/src/RevenueDialog.tsx)（内容，按需加载）、[revenueCatalog.ts](../src/renderer/src/revenueCatalog.ts)、[paymentGuard.ts](../src/renderer/src/paymentGuard.ts) | 鼠标移到按钮上就预取目录和代码块。付款进行中禁止关闭这一栏。 |
| 栏宽手柄 | [useRoomColumnResize.ts](../src/renderer/src/useRoomColumnResize.ts) | 拖动时每帧直接写样式，松手才提交给 React。 |

### 3.3 消息列表的工作逻辑

1. **取数**：`useRoomSnapshot` 订阅这个房间的消息。栏被横向滚出窗口（[useColumnVisibility.ts](../src/renderer/src/useColumnVisibility.ts)）或被聚焦模式隐藏时暂停订阅，这期间只有它自己房间的状态变化（标题、开播、观看人数）会让它渲染。整个窗口不可见（最小化、被完全遮住）时，`useRooms` 把各栏的通知合并成每秒一次。回到视野后补齐：积压多时由 [useStagedRows.ts](../src/renderer/src/useStagedRows.ts) 先挂载最新的约两屏，其余在随后几帧补上。
2. **两种窗口**：跟随最新时取内存里最近 200 条（`LIVE_RENDER_LIMIT`；2026-11-27 从 500 降下来，每帧都要为挂着的每一行做事，依据见 [界面帧率瓶颈调查](ui-frame-rate-2026-11-27.md)）；一旦向上滚，冻结成“阅读窗口”，新消息只增加未读数。阅读窗口向上翻页时先取内存里更早的，再向主进程要磁盘记录，页面最多保留 2000 条。
3. **过滤与合并**：屏蔽规则在 `useRoomTimeline` 里应用；重复弹幕合并和礼物连击在 `foldRepeated` 里计算。
4. **渲染**：`MessageRows` 缓存每一行已经生成的 React 元素，没变的行直接复用。每行有 `content-visibility: auto`，屏幕外的行不排版。
5. **滚动**：`useRoomTimeline` 自己判断是用户滚动还是布局变化引起的滚动（靠 `userScrollUntil` 时间戳），以决定跟随还是冻结。翻页前记下锚点行，渲染后把它放回原位。

### 3.4 面板与对话框的四种基础件

| 基础件 | 文件 | 用在哪里 | 特点 |
| --- | --- | --- | --- |
| 模态对话框 | [Modal.tsx](../src/renderer/src/Modal.tsx) | 设置、登录、独轮车、账本、搜索与统计 | 原生 `<dialog>`，打开时把视频隐藏（`conceal`）。 |
| 浮动面板 | [FloatingPanel.tsx](../src/renderer/src/FloatingPanel.tsx)、[panelPosition.ts](../src/renderer/src/panelPosition.ts) | 礼物、SC、预约 | 非模态，可拖动，按房间记位置。 |
| 抽屉 | [CommunityOverlay.tsx](../src/renderer/src/CommunityOverlay.tsx) | 直播列表、粉丝牌、用户卡片 | 打开时把视频模糊（`blur`）。 |
| 弹出菜单 | [PopMenu.tsx](../src/renderer/src/PopMenu.tsx) | 工具菜单、置顶窗选项 | 原生 popover，在顶层显示。 |

另外有三个**自己实现开合**的弹出层：布局方案（`LayoutMenu`）、预约中心（`ScReservationCenter`）、独轮车中心（`AutoSendCenter`）。它们用 `document` 上的 `pointerdown` 判断点外面关闭，不属于上面任何一种基础件。表情框（`EmoticonPicker`）也是自己管开合。

这四个弹出层共用两个小工具：

- [dismissStack.ts](../src/renderer/src/dismissStack.ts)：打开时登记，Esc 按下时由 `App` 的 `closeTop` 从最上面的一个关起，不要求焦点在它里面。
- [usePresence.ts](../src/renderer/src/usePresence.ts)：关闭后多挂载一小段时间播放退场。SC 详情与历史、“回到最新”按钮也用它。

Esc 的完整顺序在 [shortcuts.ts](../src/renderer/src/shortcuts.ts) 和 `App.tsx` 的 `closeTop` 里：原生 popover 和模态对话框各自处理自己的 Esc，全局处理让出；其余依次是用户卡片、抽屉、上面这四个弹出层、浮动面板、直播导航、退出聚焦。

对话框内容：[SettingsDialog.tsx](../src/renderer/src/SettingsDialog.tsx)（含 [SettingsAbout.tsx](../src/renderer/src/SettingsAbout.tsx)、[SettingsGuide.tsx](../src/renderer/src/SettingsGuide.tsx)、[SettingsTransfer.tsx](../src/renderer/src/SettingsTransfer.tsx)、[preferencesTransfer.ts](../src/renderer/src/preferencesTransfer.ts)）、[LoginDialog.tsx](../src/renderer/src/LoginDialog.tsx)、[LedgerPanel.tsx](../src/renderer/src/LedgerPanel.tsx) 与 [useLedger.ts](../src/renderer/src/useLedger.ts)、[HistoryToolsPanel.tsx](../src/renderer/src/HistoryToolsPanel.tsx) 与 [HistoryManager.tsx](../src/renderer/src/HistoryManager.tsx)、[CommunityPanel.tsx](../src/renderer/src/CommunityPanel.tsx) 与 [LiveDirectory.tsx](../src/renderer/src/LiveDirectory.tsx)、[UserCardDialog.tsx](../src/renderer/src/UserCardDialog.tsx)。

### 3.5 聚焦模式

聚焦不是另一个页面：被聚焦的那一栏的 `room-slot` 铺满窗口，左边插入 [FocusStage.tsx](../src/renderer/src/FocusStage.tsx)（房间条、画面、操作行），右边仍是原来的那一栏，所以草稿、滚动位置和播放都不会重建。其他栏保持连接但隐藏并暂停订阅。左侧的直播导航是 [FocusNavigation.tsx](../src/renderer/src/FocusNavigation.tsx)，可以预览其他房间最近 100 条弹幕。

进出聚焦的动画在 [focusMorph.ts](../src/renderer/src/focusMorph.ts)：状态切换包在一次 View Transition 里，弹幕栏、头像和名字、画面是命名分组，从原位移到新位置。画面是原生图层，由主进程取的一帧（`PlayerViewService.still`）代替它移动。画面和聚焦舞台的代码经 [roomPlayerLoader.tsx](../src/renderer/src/roomPlayerLoader.tsx) 加载，已加载时直接渲染，不经过 `React.lazy` 的占位。

## 四、播放：一个画面涉及的全部代码

`PlayerSurface` 是栏、聚焦、监控室、小窗、置顶窗五处唯一使用的组件。页面启动时定下本次的画面方式（[playerMode.ts](../src/renderer/src/playerMode.ts)），之后 `PlayerSurface` 一直用同一种实现。两种实现共用 `PlayerChrome`、`LivePlayer`、播放策略和流代理。设计和实验见[实施与实验记录](dev-video-in-dom-2026-11-27.md)。

### 新版画面（方案 B，默认）

```
主界面（index.html）                                                   主进程
PlayerSurface ─登记─▶ playerRegistry ─player:attach（每房间一个位置）─▶ PlayerViewService（页面托管）
                       │ 每房间一个容器，LivePlayer 用 portal 渲染在里面          player-dom.ts：模式、开窗、收回
                       ├─ 栏 / 聚焦 / 监控室：把容器移进槽位（同一个 <video>）
                       ├─ 小窗：主界面打开的 about:blank 子窗口，里面是镜像
                       └─ 置顶窗：主界面打开的页面，主进程包成视图垫在弹幕页下面，里面是镜像
PlayerChrome ─player:command─▶ 主进程 ─转发─▶ 主界面里的 LivePlayer ─player:ui-report─▶ 主进程 ─▶ 各窗口
                                                          StreamProxy ◀── laplace-stream:// ── mpegts.js
```

| 环节 | 文件 | 工作方式 |
| --- | --- | --- |
| 模式与回退 | [playerMode.ts](../src/renderer/src/playerMode.ts)、[player-dom.ts](../src/main/player-dom.ts) | 启动时读 `localStorage['player.inDom.v1']`，`'off'`（设置 → 直播画面 → 使用旧版画面）走旧版，其他情况走新版；主进程确认后两边同一模式，直到下次加载。页面重载、崩溃或关闭时，主进程收回小窗、置顶窗画面页、会话和 lease，并记下小窗的房间，交给下一个页面重新打开。 |
| 注册表 | [playerRegistry.ts](../src/renderer/src/playerRegistry.ts)、[PlayerSurfaceInDom.tsx](../src/renderer/src/PlayerSurfaceInDom.tsx)、[DomPlayers.tsx](../src/renderer/src/DomPlayers.tsx) | 每个房间一个固定容器。按「置顶窗 > 小窗 > 聚焦 > 监控室 > 栏」在有布局的位置里挑一个，在同一任务里把容器移进它的槽位（`moveBefore`），视频不重建；没有可用位置时停在 1 像素的停泊位。 |
| 镜像 | [playerMirror.ts](../src/renderer/src/playerMirror.ts) | 小窗和置顶窗里是 `captureStream()` 的静音镜像，按视频轨切换，带看门狗；声音只从源元素出。 |
| 子页面 | [childWindow.ts](../src/renderer/src/childWindow.ts)、[popoutWindow.ts](../src/renderer/src/popoutWindow.ts)、[overlayPictureWindow.ts](../src/renderer/src/overlayPictureWindow.ts)、[overlay.ts](../src/main/overlay.ts)、[popout.ts](../src/main/popout.ts) | 主界面打开 `about:blank`，复制自己的样式和主题再画进去。主进程只放行这两种请求：小窗是子窗口；置顶窗的画面页不建窗口，由 `OverlayService.adoptPicture` 放进置顶窗最底层。 |
| 置顶窗控件 | [PlayerSurfaceRemote.tsx](../src/renderer/src/PlayerSurfaceRemote.tsx) | 置顶窗自己的页面盖在画面上，只画控件：读主进程广播的状态，发命令。 |
| 可见性 | [playerMode.ts](../src/renderer/src/playerMode.ts) | 主界面不节流（小窗要在主窗口最小化时继续播），窗口最小化、隐藏由主进程告知，`pageHidden()` 代替 `document.hidden`。 |
| 过渡 | [focusMorph.ts](../src/renderer/src/focusMorph.ts)、[wallMorph.ts](../src/renderer/src/wallMorph.ts) | 静帧直接从页面里的 `<video>` 画到 canvas，过渡期间两端的活画面盖 99% 的黑色遮罩。 |

### 旧版画面（方案 A，回退一个版本周期）

```
主界面                                主进程                         播放器宿主（#player）
PlayerSurface ──量位置──▶ playerLayout ──player:attach──▶ PlayerViewService ──创建/移动──▶ WebContentsView
PlayerChrome  ──命令────────────────player:command──────▶        │                         PlayerHostApp
     ▲                                                           │                         LivePlayer
     └────────────player:ui-changed◀──────player:ui-report───────┴────────────────────────────┘
                                                      StreamProxy ◀── laplace-stream:// ── mpegts.js
```

| 环节 | 文件 | 工作方式 |
| --- | --- | --- |
| 是否打开画面 | [playerOpen.ts](../src/renderer/src/playerOpen.ts) | 每个房间一个开关，存在本机。打开画面才会开始拉流。 |
| 占位与量位置 | [PlayerSurface.tsx](../src/renderer/src/PlayerSurface.tsx)、[playerLayout.ts](../src/renderer/src/playerLayout.ts) | `PlayerSurface` 是主界面里的一个空框。`playerLayout` 是全局的帧调度器：只在窗口缩放、相关元素滚动或动画时重新量这个框的位置，位置变了才发 `player:attach`。 |
| 挖洞 | [playerHoles.ts](../src/renderer/src/playerHoles.ts) | 把所有画面的矩形合成一个裁切路径写到背景上，让下面的视频露出来。拖动一栏时，相邻栏也要为被拖动的画面让位。 |
| 遮挡策略 | [playerPresentation.ts](../src/renderer/src/playerPresentation.ts) | 模态对话框打开时隐藏画面，抽屉打开时模糊画面。因为视频在界面下面，不这样处理对话框的阴影和遮罩会穿帮。 |
| 控制条 | [PlayerChrome.tsx](../src/renderer/src/PlayerChrome.tsx)、[PlayerVolume.tsx](../src/renderer/src/PlayerVolume.tsx)、[usePlayerTransfer.ts](../src/renderer/src/usePlayerTransfer.ts)、[useDraftValue.ts](../src/renderer/src/useDraftValue.ts) | 画面上的按钮在主界面里，它们只发命令；显示的状态（音量、缓冲、清晰度）是播放器宿主报回来的。滑块在拖动期间用 `useDraftValue` 先显示手上的值，不等这一圈回报。 |
| 视图管理 | [player-view.ts](../src/main/player-view.ts) | 每个房间一个解码视图，在栏内、聚焦、小窗、置顶窗之间移动而不重建。多个位置同时存在时按“置顶窗 > 小窗 > 聚焦 > 栏内”选一个。 |
| 播放和收听策略 | [playback.ts](../src/main/playback.ts)、[PlaybackMenu.tsx](../src/renderer/src/PlaybackMenu.tsx)、[usePlayback.ts](../src/renderer/src/usePlayback.ts) | 单路、多路单声、多路混音三种模式，以及同时播放上限。切换声音时主进程先静音旧的再放开新的。 |
| 解码 | [PlayerHostApp.tsx](../src/renderer/src/PlayerHostApp.tsx)、[LivePlayer.tsx](../src/renderer/src/LivePlayer.tsx)、[latencyController.ts](../src/renderer/src/latencyController.ts)、[playbackStart.ts](../src/renderer/src/playbackStart.ts)、[roundPlayback.ts](../src/renderer/src/roundPlayback.ts) | 直播用 mpegts.js，轮播用原生 MP4。延迟控制每 250ms 调整播放速度或跳到最新。断流后按 1、3、10 秒自动重连三次。 |
| 画面增强 | [videoEnhancement.ts](../src/renderer/src/videoEnhancement.ts)、[enhancementPolicy.ts](../src/renderer/src/enhancementPolicy.ts) | 只在聚焦或全屏时可用，WebGPU 处理后画到 canvas 上。 |
| 流代理 | [stream-proxy.ts](../src/main/stream-proxy.ts)、[stream-readiness.ts](../src/main/stream-readiness.ts)、[bili/stream.ts](../src/main/bili/stream.ts) | 播放器请求 `laplace-stream://`，主进程带着正确的请求头去取 CDN 并原样转发，页面不接触签名地址。 |
| 小窗和置顶窗里的画面 | [PopoutApp.tsx](../src/renderer/src/PopoutApp.tsx)、[OverlayApp.tsx](../src/renderer/src/OverlayApp.tsx)、[OverlayVideoEditor.tsx](../src/renderer/src/OverlayVideoEditor.tsx)、[usePopoutState.ts](../src/renderer/src/usePopoutState.ts)、[useOverlayState.ts](../src/renderer/src/useOverlayState.ts) | 这两个窗口里也放一个 `PlayerSurface`，主进程把同一个解码视图移过去。 |

## 五、样式与动效

入口是 [styles.css](../src/renderer/src/styles.css)，按顺序导入 [styles/](../src/renderer/src/styles) 下的文件，顺序决定覆盖关系。

| 文件 | 内容 |
| --- | --- |
| `tokens.css` | 颜色、圆角、阴影、时长和缓动曲线等变量；三套浅色配色。 |
| `base.css`、`app-shell.css` | 基础元素、顶栏、通知。 |
| `rooms.css`、`messages.css`、`gifts-superchat.css`、`composer.css` | 房间栏、消息、礼物和 SC、输入区。 |
| `player.css`、`overlay.css`、`integrations.css` | 画面与聚焦、置顶窗、原生视频透明区域等末尾覆写。 |
| `community.css`、`revenue.css`、`ledger.css`、`dialogs.css`、`layouts.css`、`onboarding.css` | 各面板和对话框。 |
| `motion-settings.css`、`activity.css` | 公共关键帧、设置页，以及较晚加入的动效（提示气泡、定位光圈、切换条等）。 |
| `accessibility.css` | 窗口失焦时暂停循环动画（配合 [idleMotion.ts](../src/renderer/src/idleMotion.ts)）、减少动态效果。 |

动效有三种写法，改动时要找对地方：

1. **纯 CSS**：`@keyframes`、`@starting-style` 入场和 popover 的 `allow-discrete` 退场。
2. **脚本驱动的位移**（FLIP）：[useFlip.ts](../src/renderer/src/useFlip.ts) 用于房间栏和 SC 金额条换位；拖动排序在 [useColumnReorder.ts](../src/renderer/src/useColumnReorder.ts)。凡是会移动画面的动画都要通知 `playerLayout`，否则视频不跟着走。
3. **带退场延时的卸载**：`Modal`、`FloatingPanel`、通知、关闭房间栏都是先加退场样式，等固定毫秒数再卸载。CSS 里的时长和脚本里的常量必须一起改（例如 `COLUMN_EXIT_MS`、`EXIT_MS`、`FOLD_CLOSE_MS`）。

## 六、测试对应关系

| 入口 | 文件 | 覆盖 |
| --- | --- | --- |
| `bun run test` | `tests/*.test.ts` | 纯逻辑：解析、时间线窗口、布局匹配、独轮车、预约、账本、播放策略等。 |
| `bun run test:integration` | [tests/integration.cjs](../tests/integration.cjs)、`tests/integration/*.cjs`、[tests/support/app.cjs](../tests/support/app.cjs) | 隐藏窗口里的真实界面，主进程服务用本地夹具替换 B 站接口。 |
| 同上（`player`、`round`） | [tests/player-integration.cjs](../tests/player-integration.cjs) | 真实视频解码、挖洞像素、跨窗口移动。 |
| `bun run test:desktop` | [tests/integration/desktop.cjs](../tests/integration/desktop.cjs) | 会显示窗口的桌面操作，需要手动运行。 |

场景分工和运行方式见 [本地测试](testing.md)。

## 七、耦合点：改这里要多看一眼

这些地方一个文件承担了多个分区的衔接，改动最容易波及别处：

1. **`main/index.ts` 的房间状态回调**。一次状态变化要通知八个服务，新增服务时容易漏掉其中一处（开房间、关房间、登录、退出各有一份清单）。
2. **`App.tsx`**。持有十多个全局状态，房间摘要变化和对话框开关会让它重新渲染。`RoomColumn` 用 `memo` 挡住这些渲染，前提是传给它的每个属性在两次渲染之间保持不变：回调都以房间号为参数、用 `useCallback` 或 ref 固定（`closeRoomById`、`changeFocus`、`startReorder`、`reorderByKey`），聚焦工具栏那段元素用 `useMemo`。**给 `RoomColumn` 加新属性时，内联写一个箭头函数或对象就会让所有栏重新跟着 `App` 渲染**；`interaction` 场景里有一条断言会因此失败。
3. **`RoomColumn.tsx`**。一栏的所有部分都在这一个组件里装配，每批消息到达都会整体重新渲染一次，再靠各子组件自己的 `memo` 挡住。
4. **`room:events` 在主界面只过桥一次**。[roomEvents.ts](../src/renderer/src/roomEvents.ts) 把批次分发给消息存储、礼物提示、进场提示和发送回显。各订阅者按自己的显示或匹配规则处理，发送回显使用原始事件。置顶窗由主进程单独转发。
5. **视频位置依赖全局监听**。`playerLayout` 在 `window` 上捕获滚动、动画、样式变化来判断画面是否移动。任何新的会移动布局的动画都必须是它能观察到的，或者主动调用 `schedulePlayerLayout`。
6. **滚动事件的全局捕获**。提示气泡、弹出菜单、音量面板、发送历史都在 `window` 上捕获 `scroll`。消息列表自动跟随时会不断触发滚动事件，这些监听都会被叫到。所以这类监听只能用来重新定位，或者像提示气泡那样先确认滚动的容器包含自己所指的元素；不能一听到滚动就关闭自己（右键菜单曾经这样做，已改为只听用户的滚轮）。
7. **退场时长常量**。脚本里的毫秒数与 CSS 里的时长靠注释对应，没有单一来源（`COLUMN_EXIT_MS`、`EXIT_MS`、`FOLD_CLOSE_MS`、`POPOVER_EXIT_MS`、`SC_FOLD_EXIT_MS`、`JUMP_EXIT_MS`）。
8. **Esc 有三个处理者**。原生 popover、模态对话框、全局的 `closeTop`。新增弹出层时要么用原生 popover 或 `Modal`，要么登记到 `dismissStack`，否则 Esc 会越过它去关后面的东西。
