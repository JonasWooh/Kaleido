# 代码分区与工作逻辑

整理日期：2026-11-20，已包含当天复查后的修复；2026-11-27 补入监控室（3.6 节）和此前没写到的文件。这份文件回答两件事：**每个功能由哪些文件负责**，以及**它们怎样协作**。修改某个功能前先看对应分区，就能知道会牵动哪些文件。各功能的使用说明和取舍仍在各自的文档里（见 [文档导航](index.md)），这里只讲代码。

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
- 渲染层不直接碰网络、文件和数据库，全部经 `window.api` 调主进程。它的类型 `BiliApi` 和各进程共用的数据类型（房间、消息事件、设置、付款等）都在 [shared/types.ts](../src/shared/types.ts)。主进程的每个处理函数由 [ipc-handler.ts](../src/main/ipc-handler.ts) 统一包装：先看是哪个页面调用的，再等登录数据读完，返回 `{ ok, data }` 或 `{ ok: false, error }`。
- **只有主界面能调用全部接口**（2026-12-17）。置顶窗、小窗和播放器宿主各自能用的接口列在 [shared/ipcAccess.ts](../src/shared/ipcAccess.ts)：preload 只交给它们这一份，主进程按创建窗口时登记的页面（`markIpcPage`）拒绝清单外的通道，没登记的页面和子框架什么都调不了。给这三个页面加功能时要把新用到的接口加进清单，`tests/ipc-handler.test.ts` 会从页面代码里找出漏掉的。需要读调用者的处理函数用 `handleWithEvent`，不直接用 `ipcMain.handle`。
- **视频默认就在主界面里**（2026-11-27 起，方案 B）。每个打开画面的房间是主界面里的一个 `<video>`，在栏、聚焦、监控室之间移动的是同一个元素；小窗和置顶窗显示它的镜像。旧版画面（方案 A）作为回退保留一个版本周期：设置 → 直播画面 → 使用旧版画面后，每个房间又是一个独立的 `WebContentsView`（播放器宿主页面），叠在主界面视图的下面，主界面挖洞让画面透出来。两种方式都只通过 `PlayerSurface` 使用，详见第四节。

## 二、主进程分区

装配入口是 [index.ts](../src/main/index.ts)：创建所有服务、注册 IPC、把服务之间的事件接起来。它本身几乎没有业务逻辑，但**所有跨服务的联动都写在这里**（例如房间状态变化要同时通知开播提醒、预约、独轮车、播放器、小窗、置顶窗、贡献榜）。

| 分区 | 文件 | 职责与工作方式 |
| --- | --- | --- |
| 启动入口与应用内更新 | [boot.ts](../src/main/boot.ts)、[code-bundle.ts](../src/main/code-bundle.ts)、[update-check.ts](../src/main/update-check.ts)、[update-install.ts](../src/main/update-install.ts)、[version.ts](../src/main/version.ts) | 应用从 `boot.ts` 启动（不是 `index.ts`）：选数据目录、拿单实例锁，然后决定运行哪份 `index.js`：数据目录 `updates/` 里校验通过的代码包，或安装包自带的。新代码包启动后没等到主界面就绪，下次启动自动回退。检查和下载在后两个文件里，属于可以被更新的代码。**`boot.ts` 和它引用的文件（列在 [runtime-id.mts](../scripts/runtime-id.mts) 的 `BOOT_SOURCES`）留在安装包里，改动它们会让下一次发布变成「必须重新下载安装」**，所以不要顺手往里加东西。读版本号用 `appVersion()`，不用 `app.getVersion()`（那是安装包的版本）。取舍见 [roadmap](roadmap.md) 文末「应用内增量更新」。 |
| Mac 的发布线（这个分支独有） | [update-check.ts](../src/main/update-check.ts) 的 `releaseLine`、[update-install.ts](../src/main/update-install.ts)、[release.mts](../scripts/release.mts) | Mac 只看 `mac-v<版本>` 标签的发布，Windows 只看 GitHub 的最新发布；下载只接受自己这条线的标签，清单的名字也分开。见 [Mac 发布线](dev-macos-release-line-2026-12-13.md) |
| 启动与窗口 | [startup.ts](../src/main/startup.ts)、[app-window.ts](../src/main/app-window.ts)、[layered-window.ts](../src/main/layered-window.ts)、[window-state.ts](../src/main/window-state.ts) | 创建“分层窗口”：一个原生窗口里放界面视图，视频视图插在它下面。记住窗口位置和最大化状态（上次最大化关闭的，Windows 上第一次显示就是最大化，不先画一帧普通尺寸，`revealWindow`）；`Ctrl+R` 刷新和 `F12` 也在这里拦截。 |
| 不在前台时保持全速 | [full-speed.ts](../src/main/full-speed.ts) | 只在 Windows 上起作用。应用既不是前台窗口又没有声音时，Windows 会把它的线程调到能效核、降低频率；每个进程可以声明不受此限制（`SetProcessInformation` 的 `ProcessPowerThrottling`），但 Electron 没有这个接口。启动 5 秒后以及有新进程出现后，用系统自带的 PowerShell 给还没处理过的进程设置一次，设置完即退出，不常驻。脚本以明文 `-Command` 传入，不编码、不加 `-ExecutionPolicy Bypass`（2026-12-17），进程号走标准输入。由设置 `backgroundFullSpeed` 控制（**默认关**，设置 → 直播画面 → 不在前台时保持全速）：2026-12-01 在本机没有复现降速，所以不默认启用，见 [低帧调查](low-frames-2026-12-01.md)。失败只记日志。 |
| 退出与刷新 | [app-lifecycle.ts](../src/main/app-lifecycle.ts)、[exit-guard.ts](../src/main/exit-guard.ts)、[session-end.ts](../src/main/session-end.ts)、[start-failure.ts](../src/main/start-failure.ts) | 有预约或付款在进行时用系统对话框确认，弹框前先把最小化或隐藏的主窗口还原或显示出来；关闭、刷新、崩溃和退出按固定顺序停止任务，最后等本地记录落盘（最多 15 秒）。这段时间里再次启动应用（新进程拿不到单实例锁就退出），`second-instance` 经 `reopenAfterQuit` 登记一次 `app.relaunch()`，保存完自动重新打开。Windows 关机、重启、注销不发 `before-quit`：`query-session-end` 和睡眠时先把等着的记录、动态缓存写一次，不停任何东西；`session-end` 时主线程阻塞等 Worker 把记录写完（最多 3 秒），再走普通退出，不弹框、不阻止关机。`index.ts` 在 `ready` 之后的装配抛错时记日志、弹「Kaleido 无法启动」并退出，不留下没有窗口、占着单实例锁的进程；没显示过窗口的新代码包下次启动照常回退。 |
| 账号 | [bili/auth.ts](../src/main/bili/auth.ts)、[bili/cookies.ts](../src/main/bili/cookies.ts)、[bili/http.ts](../src/main/bili/http.ts)、[bili/wbi.ts](../src/main/bili/wbi.ts) | 扫码登录、登录状态、Cookie 加密落盘、统一请求头和 wbi 签名。账号变化（扫码登录、退出、登录失效、启动时没查到的登录后来查到）都由 `AuthService` 通知一次：`index.ts` 用 [account-scope.ts](../src/main/account-scope.ts) 的同一张清单重置独轮车、预约、付款缓存等并重连所有房间（扫码登录和退出登录还停掉播放器；后台查到的变化不停画面），再向所有窗口推送 `auth:changed`。查不到时登录是「未确认」，后台按 5、15、60 秒、之后每 5 分钟重试。 |
| 房间连接 | [rooms.ts](../src/main/rooms.ts)、[bili/room.ts](../src/main/bili/room.ts)、[bili/parse.ts](../src/main/bili/parse.ts)、[bili/gifts.ts](../src/main/bili/gifts.ts)、[bili/interactions.ts](../src/main/bili/interactions.ts) | 每个房间一条 WebSocket（`RoomConnection`），带看门狗和退避重连。原始命令经 `parseCommand` 变成统一事件。`RoomManager` 每 100ms 把所有房间的事件合成一批推给界面；自己账号的弹幕回显不等这 100ms，立即合批发出。排查昵称缺失时，设环境变量 `KALEIDO_TRACE_SELF_DANMAKU=1`，[bili/identity-trace.ts](../src/main/bili/identity-trace.ts) 会记下自己弹幕回显的身份字段（最多 40 条，不记整包和登录数据），见 [按需诊断开关](identity-diagnostics.md)。 |
| 发送 | [bili/danmaku.ts](../src/main/bili/danmaku.ts)、[bili/emoticons.ts](../src/main/bili/emoticons.ts) | 手动弹幕、+1、表情共用一个发送器和每房间 1.5 秒间隔。发送前复核房间仍然打开。间隔和自定义字数上限在 [shared/danmaku.ts](../src/shared/danmaku.ts)，界面的发送冷却用同一个常量。已提交却没收到回答时抛 `UnconfirmedSendError`（同一文件；风控拒绝 HTTP 412/429 是确定的回答，照常抛原错误）：独轮车按它区分「可能已送达」和「未发送」；页面发起的发送经 IPC 改答 `{ unconfirmed: true }`（`unconfirmedAsResult`），由页面核对回显。 |
| 独轮车 | [auto-send.ts](../src/main/auto-send.ts)、[risk-planner.ts](../src/main/risk-planner.ts)、[risk-worker.ts](../src/main/risk-worker.ts)、[risk-dictionary.ts](../src/main/risk-dictionary.ts)，规则在 [shared/autoSend.ts](../src/shared/autoSend.ts)、[shared/textPlan.ts](../src/shared/textPlan.ts)、[shared/riskMatcher.ts](../src/shared/riskMatcher.ts) | 定时重复文字、表情或拆分长文。风险词过滤和分段在 Worker 线程规划；发送走上面的同一个发送器。条件动作（主播发言、改标题、开播）由 `index.ts` 把房间事件转给它。内置风险词库 [shared/risk-data/lexicons.ts](../src/shared/risk-data/lexicons.ts) 由 [scripts/update-risk-lexicons.mjs](../scripts/update-risk-lexicons.mjs) 生成，只在 Worker 里按需加载；来源和条数在 [risk-data/metadata.ts](../src/shared/risk-data/metadata.ts)，词典编辑器显示它们；出处和许可证在 `third-party/risk-lexicons/`。 |
| 付款 | [bili/revenue.ts](../src/main/bili/revenue.ts)、[bili/revenue-api.ts](../src/main/bili/revenue-api.ts)、[ledger.ts](../src/main/ledger.ts)、[ledger-db.ts](../src/main/ledger-db.ts)，金额换算在 [shared/money.ts](../src/shared/money.ts)、[shared/ledger.ts](../src/shared/ledger.ts) | 先报价（`prepare`）再确认（`confirm`），订单只提交一次，付款前同步写入账本。账本是独立的 SQLite 文件。 |
| 付款功能锁 | [payment-consent.ts](../src/main/payment-consent.ts)，文案和文件格式在 [shared/payments.ts](../src/shared/payments.ts) | 按账号记录是否启用付款及两项确认偏好（`payment-consent.json`，和设置分开）。付款服务和预约服务每次付款前同步检查；关闭先在内存生效，启用要等写盘成功。 |
| 预约 | [sc-reservations.ts](../src/main/sc-reservations.ts)，规则在 [shared/scReservation.ts](../src/shared/scReservation.ts)、[shared/superChatEligibility.ts](../src/shared/superChatEligibility.ts) | 预约弹幕和预约 SC。有自己的房间连接引用，关闭房间栏不会取消。SC 走与手动相同的付款路径，付款前有可取消的倒计时。不跨重启、不重试。 |
| 本地记录 | [buffered-archive.ts](../src/main/buffered-archive.ts)、[archive-client.ts](../src/main/archive-client.ts)、[archive-worker.ts](../src/main/archive-worker.ts)、[archive.ts](../src/main/archive.ts)，查询类型在 [shared/history.ts](../src/shared/history.ts) | 三层：`BufferedArchive` 是内存队列，按设置的间隔（默认 30 秒）成批写入；`ArchiveClient` 把请求转给 Worker；`ArchiveStore` 在 Worker 里操作 SQLite。读历史前先把队列写完，保证先写后读。只在监控室里打开的房间不写入，见 3.6 节。 |
| 设置与搬运 | [settings.ts](../src/main/settings.ts)、[preferences-files.ts](../src/main/preferences-files.ts)、[atomic-file.ts](../src/main/atomic-file.ts)、[data-ipc.ts](../src/main/data-ipc.ts) | `settings.json` 的读写和校验：每个设置项的校验和读取方式写在 `settings.ts` 的 `FIELDS` 一张表里，键表、读取和更新都从它生成；文件损坏时先复制成 `settings.json.bad` 再用默认值，原因经 `storage:problem` 显示。设置导出、导入和导入前备份。`atomicWrite` 先写临时文件并 fsync 再改名，改名遇到 EPERM/EBUSY/EACCES（杀毒、索引占用）重试约 1 秒；文字和字节都能写，可带新文件的权限。设置、付款开关、动态缓存、录像设置、登录文件 `session.bin`、风险词典都用它；同样的重试 `retryWhileHeld` 也用在风险词典启动时的读取。`data-ipc.ts` 集中注册设置搬运、历史、账本这三组 IPC。设置文件的格式、六个分组、校验和合并规则在 [shared/preferences.ts](../src/shared/preferences.ts)，主进程和设置页共用；任何一项无效或超出上限就整份拒收，不悄悄截断。 |
| 播放 | [player-runtime.ts](../src/main/player-runtime.ts)、[player-gates.ts](../src/main/player-gates.ts)、[player-view.ts](../src/main/player-view.ts)、[playback.ts](../src/main/playback.ts)、[stream-proxy.ts](../src/main/stream-proxy.ts)、[stream-readiness.ts](../src/main/stream-readiness.ts)、[hls-playlist.ts](../src/main/hls-playlist.ts)、[bili/stream.ts](../src/main/bili/stream.ts) | 见第四节。 |
| 录像 | [recorder/recorder.ts](../src/main/recorder/recorder.ts)、[recorder/capture.ts](../src/main/recorder/capture.ts)、[recorder/flv.ts](../src/main/recorder/flv.ts)、[recorder/fmp4.ts](../src/main/recorder/fmp4.ts)、[recorder/part.ts](../src/main/recorder/part.ts)、[recorder/service.ts](../src/main/recorder/service.ts)，类型与命名在 [shared/recorder.ts](../src/shared/recorder.ts) | 把直播流原样存成文件，与播放用的转发互不相干：自己读播放地址、自己连直播服务器。`recorder.ts` 管一个房间一场直播的会话（重连、下播结束）、开播自动录像的列表和磁盘检查；`capture.ts` 是一次 FLV 或 HLS 连接；`flv.ts`、`fmp4.ts` 只改时间字段；`part.ts` 攒到完整数据块再写盘。设置在数据目录的 `recorder.json`。房间连接推来的开播状态经 `observe` 让自动录像立刻开始。详见 [录像](recording.md)。 |
| 置顶弹幕窗与小窗 | [overlay.ts](../src/main/overlay.ts)、[overlay-window.ts](../src/main/overlay-window.ts)、[popout.ts](../src/main/popout.ts) | 两个置顶窗口的创建、位置记忆、锁定（鼠标穿透）和全局快捷键。`overlay.forward` 把所选房间的事件按显示规则过滤后转给置顶窗。置顶窗的偏好、默认值和范围，以及按消息类型过滤的 `overlayShowsEvent`，在 [shared/overlay.ts](../src/shared/overlay.ts)。 |
| 直播工具 | [bili/community.ts](../src/main/bili/community.ts)、[live-monitor.ts](../src/main/live-monitor.ts)、[session-rank.ts](../src/main/session-rank.ts)、[lottery.ts](../src/main/lottery.ts)、[bili/lottery.ts](../src/main/bili/lottery.ts)、[bili/assets.ts](../src/main/bili/assets.ts) | 关注列表、用户卡片、粉丝牌、官方榜单（按账号缓存）；收藏房间的开播轮询和提醒；本机累计贡献；抽奖和红包提示；粉丝牌、气泡等装饰素材。数据类型在 [shared/community.ts](../src/shared/community.ts)（关注、粉丝牌、用户卡片、榜单、本机贡献、收藏、进场与关注提示）、[shared/live.ts](../src/shared/live.ts)（开播提醒的设置和房间快照）和 [shared/lottery.ts](../src/shared/lottery.ts)（抽奖与倒计时格式）。 |
| 收藏动态 | [bili/dynamics.ts](../src/main/bili/dynamics.ts)、[dynamics-monitor.ts](../src/main/dynamics-monitor.ts)、[dynamics-store.ts](../src/main/dynamics-store.ts)，类型与文案在 [shared/dynamics.ts](../src/shared/dynamics.ts) | 关注动态流的解析与只读请求；收藏房间批量识别主播；按间隔轮询、基线、退避、未读和提示；`dynamics.json` 缓存（与账号绑定）。收藏列表沿用 `live:watch`，两个监控各取所需。 |
| 动态点赞与评论 | [bili/replies.ts](../src/main/bili/replies.ts)、[dynamic-interactions.ts](../src/main/dynamic-interactions.ts) | 评论列表、回复与动态详情的解析；点赞、评论点赞、发评论只经 `DynamicInteractions`：校验输入、要求登录与 CSRF、防重复、换账号丢弃结果，成功的点赞写回动态缓存。没有定时调用。 |

B 站给的图片地址都经 [shared/biliImage.ts](../src/shared/biliImage.ts) 的 `biliImage` 再交给界面或写进本地记录：弹幕推送（头像、舰长图标、表情、礼物图）、礼物 v2、天选和红包图标、财富勋章和气泡、表情面板、送礼面板（含背包）、找直播、查房的主播头像、登录账号头像、直播工具和收藏动态（头像、封面、动态和评论图片）。只放行 B 站图片 CDN（`*.hdslb.com`，和界面内容安全策略的 `img-src` 一致），一律改成 https，`//` 开头的按 https；别的主机、`javascript:`、相对路径、带端口或用户名、超过 2048 字的都不要，界面显示文字、首字或默认样式。2026-12-17 以前有 8 份各自的实现，弹幕推送、礼物、天选和送礼面板的那几份不看主机。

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
| 打开、关闭、排序、恢复房间 | [useRooms.ts](../src/renderer/src/useRooms.ts)；房间号和链接的解析在 [shared/roomInput.ts](../src/shared/roomInput.ts)，主进程共用；正在打开或打开失败的房间先由 [RoomPlaceholder.tsx](../src/renderer/src/RoomPlaceholder.tsx) 占住栏位（失败时可重试或移除，不止一个失败时可全部重试，联网时自动重试），房间到了一排也不跳。刷新窗口后，恢复完的房间列表报给主进程对账（[room-reconcile.ts](../src/main/room-reconcile.ts)），旧页面留下、新页面没要的房间（保存列表没写成功的、刷新后才打开完的）随即关闭 |
| 顶栏的房间号输入框 | [JoinForm.tsx](../src/renderer/src/JoinForm.tsx)：输入的文字留在这个组件里，打字不经过 `App` |
| 栏宽记忆 | [useColumnWidths.ts](../src/renderer/src/useColumnWidths.ts) |
| 拖动和键盘排序 | [useColumnReorder.ts](../src/renderer/src/useColumnReorder.ts)、[useFlip.ts](../src/renderer/src/useFlip.ts) |
| 快捷键 | [shortcuts.ts](../src/renderer/src/shortcuts.ts) |
| 房间切换条和定位光圈 | [RoomStrip.tsx](../src/renderer/src/RoomStrip.tsx)、[spotlight.ts](../src/renderer/src/spotlight.ts) |
| 主题和配色 | [theme.ts](../src/renderer/src/theme.ts)；三套浅色配色的名称和色样在 [shared/palette.ts](../src/shared/palette.ts)，色值本身在 `tokens.css` 的 `[data-palette]` 下 |
| 显示偏好（屏蔽、高亮、字号等） | [displayPreferences.ts](../src/renderer/src/displayPreferences.ts)，规则在 [shared/display.ts](../src/shared/display.ts)，类型 `DisplayPreferences` 和字号等范围在 [shared/community.ts](../src/shared/community.ts) |
| 布局方案 | [LayoutMenu.tsx](../src/renderer/src/LayoutMenu.tsx)、[layouts.ts](../src/renderer/src/layouts.ts)，匹配规则在 [shared/layouts.ts](../src/shared/layouts.ts) |
| 监控室 | [wallLoader.tsx](../src/renderer/src/wallLoader.tsx) 按需加载 [MonitorWall.tsx](../src/renderer/src/MonitorWall.tsx)，进出过渡在 [wallMorph.ts](../src/renderer/src/wallMorph.ts)；`App` 持有进出状态和墙自己的房间列表，见 3.6 节 |
| 开播提醒 | [useLiveMonitor.ts](../src/renderer/src/useLiveMonitor.ts) |
| 录像 | [recorder.ts](../src/renderer/src/recorder.ts)（主进程状态的一份副本，失败时提示一次）、房间标题栏的 [RecordVideoButton.tsx](../src/renderer/src/RecordVideoButton.tsx)、设置里的 [RecorderSettings.tsx](../src/renderer/src/RecorderSettings.tsx) |
| 收藏列表 | [favorites.ts](../src/renderer/src/favorites.ts)：存在本机 `localStorage`，同一窗口内用自定义事件、其他窗口靠 `storage` 事件同步；规整规则（去重、最多 100 个）在 [shared/favorites.ts](../src/shared/favorites.ts)，设置搬运也用它 |
| 收藏动态 | [useDynamics.ts](../src/renderer/src/useDynamics.ts)；「直播列表」抽屉的「动态」标签是 [DynamicsFeed.tsx](../src/renderer/src/DynamicsFeed.tsx)（按需加载）和 [DynamicCard.tsx](../src/renderer/src/DynamicCard.tsx)；点赞与评论按钮在 [DynamicActions.tsx](../src/renderer/src/DynamicActions.tsx)，评论页 [DynamicDetail.tsx](../src/renderer/src/DynamicDetail.tsx) 以传送门盖在抽屉上，动态列表留在下面；评论表情面板是 [ReplyEmotePicker.tsx](../src/renderer/src/ReplyEmotePicker.tsx)（窗口内共用一份表情包）；正文和评论里的表情图片由 [EmoteText.tsx](../src/renderer/src/EmoteText.tsx) 绘制；看大图是 App 里只挂一次的 [ImageViewer.tsx](../src/renderer/src/ImageViewer.tsx)，任何地方调用 `showImages` 打开；屏幕上的卡片通过 `dynamics:stats` 让主进程刷新计数 |
| 通知、提示气泡 | [toasts.tsx](../src/renderer/src/toasts.tsx)、[TitleTooltip.tsx](../src/renderer/src/TitleTooltip.tsx) |
| 首次引导 | [OnboardingTour.tsx](../src/renderer/src/OnboardingTour.tsx)、[onboarding.ts](../src/renderer/src/onboarding.ts) |

**房间数据有两份，用途不同**，这是最容易混淆的一点：

- `useRooms` 里的 `useReducer` 保存**房间列表和摘要状态**（名字、标题、直播和连接状态、提示文字），消息数组始终是空的。它变化时 `App` 重新渲染；`RoomColumn` 用 `memo` 隔离其他栏。
- 模块级的 `liveRooms` Map 保存每个房间的消息和完整状态。弹幕、观看人数和心跳计数通过按房间订阅更新（`useRoomSnapshot`、`useRoomProjection`）。休眠栏仅接收自己的状态更新；聚焦导航直接订阅各房间的观看人数。
- 一栏里订阅消息的只有 [RoomMessages.tsx](../src/renderer/src/RoomMessages.tsx)（SC 条、消息列表、「回到最新」）。`RoomColumn` 本身用 `useRoomSummary` 只订阅标题、状态和缓存上限，一批消息不会让栏头、画面和输入区重新渲染（2026-12-01）。
- **消息到了先进 store，再分帧通知各栏**（2026-12-01，`useRooms.ts` 的 `pacedRooms`）。主进程每 100ms 把所有房间的消息一起推来；以前收到就同步渲染所有可见栏，这一个任务期间出不了帧。现在每个动画帧按先后通知一部分栏，用掉预算就留到下一帧；预算是「一帧除了通知各栏以外的开销」的一半，限制在 4–16ms 之间，快电脑上就是 4ms，慢电脑上自动变大，避免拆得太碎。自己发的弹幕和状态变化不排队；窗口隐藏时仍是每秒合并通知一次；连续 250ms 没有动画帧就一次全部通知。依据和实测见 [低帧调查](low-frames-2026-12-01.md)。

### 3.2 一个房间栏：[RoomColumn.tsx](../src/renderer/src/RoomColumn.tsx)

一栏从上到下由这些部分组成，各自的文件如下：

| 部分 | 文件 | 工作方式 |
| --- | --- | --- |
| 栏头 | `RoomColumn.tsx` 本身，[ListenButton.tsx](../src/renderer/src/ListenButton.tsx)、[OverlayControl.tsx](../src/renderer/src/OverlayControl.tsx) | 聚焦、画面开关、置顶窗、重连、关闭；双击空白处切换聚焦。 |
| 画面 | [RoomPlayer.tsx](../src/renderer/src/RoomPlayer.tsx) → [PlayerSurface.tsx](../src/renderer/src/PlayerSurface.tsx) 或 [FocusStage.tsx](../src/renderer/src/FocusStage.tsx) | 见第四节。 |
| SC 条 | [SuperChatBoard.tsx](../src/renderer/src/SuperChatBoard.tsx)、[superChats.ts](../src/renderer/src/superChats.ts) | 金额条按剩余时间排空；到期后移入本场历史。只在下一条 SC 到期时唤醒 React。 |
| 折叠抽屉 | `RoomColumn.tsx`、[SessionRankPanel.tsx](../src/renderer/src/SessionRankPanel.tsx) | “本地记录”和“本场排行”共用一行，同时只开一个。 |
| 浮动提示 | [GiftTicker.tsx](../src/renderer/src/GiftTicker.tsx)、[giftTickerLines.ts](../src/renderer/src/giftTickerLines.ts)、[EntryHint.tsx](../src/renderer/src/EntryHint.tsx)、[LotteryBadges.tsx](../src/renderer/src/LotteryBadges.tsx) | 分配到左上角的礼物、进场和关注、抽奖。礼物提示和消息缓冲通过共享分流规则处理房间事件批次。 |
| 消息列表 | [RoomMessages.tsx](../src/renderer/src/RoomMessages.tsx)（一栏里唯一订阅消息的组件）、[useRoomTimeline.ts](../src/renderer/src/useRoomTimeline.ts)、[followScroll.ts](../src/renderer/src/followScroll.ts)、[chatWindow.ts](../src/renderer/src/chatWindow.ts)、[MessageRows.tsx](../src/renderer/src/MessageRows.tsx)、[foldRepeated.ts](../src/renderer/src/foldRepeated.ts)、[ChatItem.tsx](../src/renderer/src/ChatItem.tsx)、[Badges.tsx](../src/renderer/src/Badges.tsx)、[styleAssets.tsx](../src/renderer/src/styleAssets.tsx) | 见下文。 |
| 行尾的复制和 +1 | [MessageActions.tsx](../src/renderer/src/MessageActions.tsx) | 每个列表只有一套按钮，放进鼠标所在（或键盘焦点所在）那一行的 `.message-actions` 里；按钮绝对定位浮在时间左侧，行尾只为时间留位置，文字换行位置不因按钮出现而变（2026-12-01，原来每行各带一套；2026-12-17 起不再为按钮留空位）。聚焦模式的弹幕预览用同一个组件，只有复制。 |
| 右键菜单 | [MessageMenu.tsx](../src/renderer/src/MessageMenu.tsx) | 复制、+1、资料、高亮、屏蔽。 |
| 输入区 | [RoomComposer.tsx](../src/renderer/src/RoomComposer.tsx)、[composerFocus.ts](../src/renderer/src/composerFocus.ts)、[DanmakuInput.tsx](../src/renderer/src/DanmakuInput.tsx)、[EmoticonPicker.tsx](../src/renderer/src/EmoticonPicker.tsx)、[sendEcho.ts](../src/renderer/src/sendEcho.ts)、[sendCooldown.ts](../src/renderer/src/sendCooldown.ts)、[sentHistory.ts](../src/renderer/src/sentHistory.ts) | 折叠只改布局，不销毁草稿和任务。发送后监听自己的回显，6 秒没有收到就提示。 |
| 独轮车入口 | [AutoSendControl.tsx](../src/renderer/src/AutoSendControl.tsx)、[RiskDictionaryEditor.tsx](../src/renderer/src/RiskDictionaryEditor.tsx)；顶栏汇总在 [AutoSendCenter.tsx](../src/renderer/src/AutoSendCenter.tsx) | 状态由主进程推送，按 `revision` 丢弃过期的。 |
| 预约入口 | [DanmakuReservation.tsx](../src/renderer/src/DanmakuReservation.tsx)、[ReservationTrigger.tsx](../src/renderer/src/ReservationTrigger.tsx)、[ScReservationSetup.tsx](../src/renderer/src/ScReservationSetup.tsx)、[scReservations.ts](../src/renderer/src/scReservations.ts)；顶栏汇总在 [ScReservationCenter.tsx](../src/renderer/src/ScReservationCenter.tsx) | 同上，列表由主进程推送。 |
| 礼物和 SC | [RevenuePanel.tsx](../src/renderer/src/RevenuePanel.tsx)（外壳）、[RevenueDialog.tsx](../src/renderer/src/RevenueDialog.tsx)（内容，按需加载）、[RevenueButtons.tsx](../src/renderer/src/RevenueButtons.tsx)、[revenueCatalog.ts](../src/renderer/src/revenueCatalog.ts)、[paymentGuard.ts](../src/renderer/src/paymentGuard.ts) | 鼠标移到按钮上就预取目录和代码块（付款功能未启用时不预取）。付款进行中禁止关闭这一栏。 |
| 付款功能锁（界面） | [paymentLock.tsx](../src/renderer/src/paymentLock.tsx)、[PaymentSetting.tsx](../src/renderer/src/PaymentSetting.tsx) | 当前账号是否已启用付款、风险确认框、设置里的开关。只决定按钮显示和何时询问，真正的检查在主进程。 |
| 栏宽手柄 | [useRoomColumnResize.ts](../src/renderer/src/useRoomColumnResize.ts) | 拖动时每帧直接写样式，松手才提交给 React。 |

### 3.3 消息列表的工作逻辑

1. **取数**：`useRoomSnapshot` 订阅这个房间的消息。栏被横向滚出窗口（[useColumnVisibility.ts](../src/renderer/src/useColumnVisibility.ts)）或被聚焦模式隐藏时暂停订阅，这期间只有它自己房间的状态变化（标题、开播、观看人数）会让它渲染。整个窗口不可见（最小化、被完全遮住）时，`useRooms` 把各栏的通知合并成每秒一次。回到视野后补齐：积压多时由 [useStagedRows.ts](../src/renderer/src/useStagedRows.ts) 先挂载最新的约两屏，其余在随后几帧补上。
2. **两种窗口**：跟随最新时取内存里最近 200 条（`LIVE_RENDER_LIMIT`；2026-11-27 从 500 降下来，每帧都要为挂着的每一行做事，依据见 [界面帧率瓶颈调查](ui-frame-rate-2026-11-27.md)）；一旦向上滚，冻结成“阅读窗口”，新消息只增加未读数。阅读窗口向上翻页时先取内存里更早的，再向主进程要磁盘记录，页面最多保留 2000 条。这些上限，以及每个房间在内存里保留的条数（默认 5000，可设 100–50000），都在 [shared/messageMemory.ts](../src/shared/messageMemory.ts)；设置页按抽样估算这些消息占用的内存。
3. **过滤与合并**：屏蔽规则在 `useRoomTimeline` 里应用；重复弹幕合并和礼物连击在 `foldRepeated` 里计算。新消息的入场动画也在这里决定：只有跟随最新、一批不超过 8 条、并且这一栏最近一秒收到的消息不超过 10 条时才播（2026-12-01 加了后一条：热闹的栏里总有行在播动画，每一帧都要重算样式和重画，慢电脑上占掉三分之一以上的帧）。
4. **渲染**：`MessageRows` 缓存每一行已经生成的 React 元素，没变的行直接复用。房间栏里的行按 25 行一块（`EventChunk`，2026-11-27 起），块按每条消息在房间消息流里的序号分（`useRoomTimeline` 的 `ordinals`；冻结阅读时沿用冻结那一刻的序号，往上补的页接着往前编号），同一条消息永远在同一块里：一批消息只改首尾两块，中间的块 React 直接跳过。`content-visibility: auto` 加在块上，屏幕外的块整块不排版、不绘制；最后一块始终绘制，新消息进来时不会先按占位高度撑开。聚焦模式的弹幕预览不分块，仍逐行 `content-visibility`。依据和实测见 [界面帧率瓶颈调查](ui-frame-rate-2026-11-27.md#分块渲染)。
5. **滚动**：`useRoomTimeline` 决定跟随还是冻结，只看用户的输入（规则见 [跟随最新与暂停](reading.md#跟随最新与暂停)，位移的分类和末尾的判定在 `followScroll.ts`）。向上的滚轮和按键先停住列表（`holdForGesture`）；停在末尾时要等列表真的往上动了才算暂停，没动就约 0.25 秒后交还；冻结窗口末尾继续向下滚轮或按键直接恢复跟随。滚动事件和一个基准比较：列表或内容尺寸变了的算布局（抽屉、SC 面板、输入区、整块移出、图片加载），不改变状态；小于 2 像素的位移不算；跟随时往上的位移只有在按住指针或手指在列表上时才算用户的，其余一律放回最新。代码自己滚动列表都经过 `place()`，同时移动基准，不会被当成用户的位移。跟随时 `ResizeObserver` 同时看列表和其中每一块，尺寸一变就贴底。「回到最新」由 `startGlide` 逐帧滑向当时的末尾，320 毫秒到达。翻页前记下锚点行，渲染后把它放回原位。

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

Esc 的完整顺序在 [shortcuts.ts](../src/renderer/src/shortcuts.ts) 和 `App.tsx` 的 `closeTop` 里：原生 popover 和模态对话框各自处理自己的 Esc，全局处理让出；其余依次是用户卡片、抽屉、上面这四个弹出层、浮动面板、直播导航、退出聚焦、退出监控室。

对话框内容：[SettingsDialog.tsx](../src/renderer/src/SettingsDialog.tsx)（含 [SettingsAbout.tsx](../src/renderer/src/SettingsAbout.tsx)、[SettingsGuide.tsx](../src/renderer/src/SettingsGuide.tsx)、[SettingsTransfer.tsx](../src/renderer/src/SettingsTransfer.tsx)、[preferencesTransfer.ts](../src/renderer/src/preferencesTransfer.ts)）、[LoginDialog.tsx](../src/renderer/src/LoginDialog.tsx)、[LedgerPanel.tsx](../src/renderer/src/LedgerPanel.tsx) 与 [useLedger.ts](../src/renderer/src/useLedger.ts)、[HistoryToolsPanel.tsx](../src/renderer/src/HistoryToolsPanel.tsx) 与 [HistoryManager.tsx](../src/renderer/src/HistoryManager.tsx)、[CommunityPanel.tsx](../src/renderer/src/CommunityPanel.tsx) 与 [LiveDirectory.tsx](../src/renderer/src/LiveDirectory.tsx)、[UserCardDialog.tsx](../src/renderer/src/UserCardDialog.tsx)。

到处都在用的几个小件：

- [icons.ts](../src/renderer/src/icons.ts)：所有图标都从这里导入（别名 `@icons`）。它只转出用到的 lucide 图标，开发模式预打包的图标因此只有这些。
- [ThumbnailImage.tsx](../src/renderer/src/ThumbnailImage.tsx)：B 站图片 CDN 上的头像、封面和动态图片改取缩小的 webp，加载失败时退回原图。
- [useTransient.ts](../src/renderer/src/useTransient.ts)：过一会儿自己清掉的提示文字，默认 2.4 秒。
- [errorText.ts](../src/renderer/src/errorText.ts)：`errorMessage` 去掉 `Error:` 和 Electron 的 IPC 前缀，只留给人看的那句。
- [compactCount.ts](../src/renderer/src/compactCount.ts)：大数字写成「1.2万」「1.2亿」。

### 3.5 聚焦模式

聚焦不是另一个页面：被聚焦的那一栏的 `room-slot` 铺满窗口，左边插入 [FocusStage.tsx](../src/renderer/src/FocusStage.tsx)（房间条、画面、操作行），右边仍是原来的那一栏，所以草稿、滚动位置和播放都不会重建。其他栏保持连接但隐藏并暂停订阅。左侧的直播导航是 [FocusNavigation.tsx](../src/renderer/src/FocusNavigation.tsx)，可以预览其他房间最近 100 条弹幕。

进出聚焦的动画在 [focusMorph.ts](../src/renderer/src/focusMorph.ts)：状态切换包在一次 View Transition 里，弹幕栏、头像和名字、画面是命名分组，从原位移到新位置。画面是原生图层，由主进程取的一帧（`PlayerViewService.still`）代替它移动。画面和聚焦舞台的代码经 [roomPlayerLoader.tsx](../src/renderer/src/roomPlayerLoader.tsx) 加载，已加载时直接渲染，不经过 `React.lazy` 的占位。

### 3.6 监控室

监控室也不换页面：`App` 的 `view` 从 `'columns'` 换成 `'wall'`，在 `.rooms` 之后挂上 `MonitorWall`。房间栏照常挂载，只是隐藏在墙后面；`columnsAsleep` 让它们像聚焦时被隐藏的栏一样 `inactive`、暂停订阅，所以退出后草稿、阅读位置和面板状态都在。从墙上进入聚焦时墙只隐藏（`hidden`），退出聚焦回到墙上。用法见 [直播画面 · 监控室](player.md#监控室)，行为规格和实施记录见 [开发文档](dev-monitor-wall-and-dynamics-2026-11-25.md)。

| 部分 | 文件 | 工作方式 |
| --- | --- | --- |
| 进出 | `App.tsx` 的 `toggleWall`、`leaveWall`；`Alt+W` 在 [shortcuts.ts](../src/renderer/src/shortcuts.ts) | 单画面播放模式下先原位确认（顶栏按钮换成 `ConfirmActions`，聚焦模式下是带动作的提示条），确认后持久切到「多画面 · 单声音」；墙外包一层 `ErrorBoundary`，画出错时只换掉墙；关掉弹出层、抽屉和直播导航后再切换。房间栏和墙之间走 `wallMorph`；墙和聚焦之间用 [crossFade.ts](../src/renderer/src/crossFade.ts) 整窗淡入淡出，在聚焦房间之间切换也用它。`Esc` 在 `closeTop` 的最后一步退出监控室。 |
| 代码加载 | [wallLoader.tsx](../src/renderer/src/wallLoader.tsx) | 墙的代码单独成块，鼠标移到「监控室」按钮上或按钮得到焦点时就开始取。已经加载过就直接渲染，不经过 `React.lazy` 的占位：进场过渡在状态切换后立即截取新布局，占位会让墙晚出现几百毫秒。 |
| 墙和格子 | [MonitorWall.tsx](../src/renderer/src/MonitorWall.tsx) | 顶部细栏，加上每个房间一个 `WallTile`，格子里是 `PlayerSurface variant="wall"`（画面怎样移进格子见第四节）。按「同时播放上限」挑出能播的格子：进入前已在播的优先，其余按房间顺序补位。拖动换位、拖缝、键盘选择和换位都在这个文件里；拖缝时每帧直接写格子位置，并且写在 `playerLayout` 的同一帧里（`addLayoutMotion`），旧版画面的原生视图才能同帧跟上，松手才保存。名字和控件随鼠标出现，只改 `data-awake` 属性，不重新渲染格子。`WallTile` 的 `memo` 逐项比较属性，**给格子加属性时要一起加进比较函数**，否则这个属性变了格子也不重绘。 |
| 自动布局 | [shared/wallLayout.ts](../src/shared/wallLayout.ts) | 「等分宫格」和「一大多小」：按格子数和墙的尺寸算出整数像素、互不重叠的 16:9 矩形。一大多小在主画面右侧放一列或两列、或在底部放一行或两行，取主画面最大的一种。拖动换位后墙有自己的顺序，`orderWallRooms` 把它和房间栏的顺序合并：记住的房间在前，新房间接在后面。 |
| 自由排布 | [shared/wallTiles.ts](../src/shared/wallTiles.ts) | 一棵分割树，叶子是房间；格子铺满整面墙、互不重叠，每路画面都有自己的矩形。初次按露出画面最多的行列均分；新房间分走最大格子的一半，关掉的房间把空间让给相邻格子；拖到格子中央交换，靠边停靠；拖缝时每格最小 160×90，在 16:9 和均分处吸附。「只看开播中」隐藏的格子仍在树里：`wallView` 记下每个可见分割对应的存储分割，隐藏期间调的大小按比例写回。 |
| 偏好 | [wallPreferences.ts](../src/renderer/src/wallPreferences.ts)，键名在 [shared/storageKeys.ts](../src/shared/storageKeys.ts) | 布局类型、主画面、只看开播中、自由排布的树和自动布局的顺序，存在本机 `localStorage`（`wall.*.v1`）。读取时用上面两个文件的解析函数校验，格式不对的整份不用。切到别的布局时树保留，切回来还原。 |
| 进出过渡 | [wallMorph.ts](../src/renderer/src/wallMorph.ts)，样式是 `styles/wall.css` 里的 `html.wall-morphing` | 一次 View Transition，屏幕上的每一栏变成它的格子：正在播的画面截一帧飞进格子（`requestStill`，与 `focusMorph` 共用），没有画面的栏从栏头展开，名字飞到格子角上。只有屏幕上的栏对应的格子单独移动，其余格子随整窗淡入淡出，二十个格子不会截成六十张图。过渡中再按一次就原路返回。回程中房间栏保持休眠，落定后才补消息，`App` 经 `subscribeWallMorph` 得知。 |
| 格子里发弹幕 | [WallSend.tsx](../src/renderer/src/WallSend.tsx)，草稿在 [drafts.ts](../src/renderer/src/drafts.ts) | 每个格子自己的输入：有播放器、控制条里空得出地方的格子是播放控制条里的一个输入框（`PlayerChrome` 在音量后面留了一个位置 `barSlot`，格子用 portal 放进去，鼠标到了才挂载；空余按控制条的 `.live-player-spacer` 量）；其余格子在同一个位置放一个按钮（没有控制条的格子放在左下角），点开顶层的一张卡片（格子会裁掉超出的内容）。里面是房间栏用的同一个 `DanmakuInput`，草稿按账号和房间存在组件外，两处共用。格子在自己身上标出有没有输入框（`data-send="inline"`），`MonitorWall` 据此决定给输入框键盘还是打开卡片，并管哪张卡片开着、哪个格子在等键盘（`sendFocus`，墙拿回键盘时撤销）；输入框被移除时报告它有没有键盘（`onGone`），不是有意关掉的就在格子的另一种形态里重新打开并交还键盘。`Alt+1…9` 由 `App` 经 `composerFocus.ts` 的 `openWallSend` 以事件转给墙。 |
| 墙自己的房间列表 | [wallList.ts](../src/renderer/src/wallList.ts) 的规则（纯函数，[wall-list.test.ts](../tests/wall-list.test.ts)），`App.tsx` 的 `wallHidden`、`addToWall`、`removeFromWall`、`resetWall`、`focusFromWall`；[useRooms.ts](../src/renderer/src/useRooms.ts) 的 `wallRooms`、`joinWall`、`keepAsColumn`、`parkWallRooms`、`wakeWallRooms` | 见下文。 |
| 主进程 | [index.ts](../src/main/index.ts) 的 `wallOnlyRooms`，判断在 [shared/settings.ts](../src/shared/settings.ts) 的 `archivesRoom` | 主进程只知道哪些房间是仅监控室的：`room:join` 带上 `wallOnly` 时在连接开始前就标记，这些房间的消息一批也不写入本地记录；加入房间栏时由 `room:wall-only` 取消标记。墙的布局和房间列表都在渲染层。 |

**墙上的房间由三份数据拼成**，这是改监控室时最容易漏的一点：

- 房间栏的房间（`useRooms` 的 `rooms`），减去 `App` 里的 `wallHidden`。在墙上移除的房间栏房间只是不在墙上画，栏、连接和栏里的画面都不动；关掉的栏也从 `wallHidden` 里清掉。
- 加上 `useRooms` 的 `wallRooms`，即仅监控室的房间：有连接和画面，没有栏；不进保存的房间顺序，重启后不恢复；内存里只留最近 200 条消息（`WALL_ONLY_MESSAGE_LIMIT`）。加入房间栏（`keepAsColumn`）后排到最后，从此是普通房间。
- 离开监控室 2 分钟后（`App.tsx` 的 `WALL_ONLY_LINGER_MS`），仅监控室的房间被停放：断开连接，按最后的样子留在 `parked` 里，墙上照样列出。下次进入时 `wakeWallRooms` 用 [shared/concurrency.ts](../src/shared/concurrency.ts) 的 `settledMap` 最多同时重连 3 个，失败的格子显示「重新连接」。停放和唤醒排在同一个队列里，同一个房间不会一边断开一边连接。

墙打开时，抽屉里的「已打开」表示“在墙上”，抽屉的添加和关闭换成 `addToWall` 和 `removeFromWall`；从动态或开播提醒进入的房间也加到墙上（`openNotifiedRoom`）。聚焦需要房间栏，从墙上聚焦仅监控室的房间会先 `keepAsColumn`。

测试：纯布局在 [wall-layout.test.ts](../tests/wall-layout.test.ts) 和 [wall-tiles.test.ts](../tests/wall-tiles.test.ts)；界面部分由 `player` 场景（[player-integration.cjs](../tests/player-integration.cjs)）依次调用 [wall-order-integration.cjs](../tests/wall-order-integration.cjs)、[wall-free-integration.cjs](../tests/wall-free-integration.cjs)、[wall-morph-integration.cjs](../tests/wall-morph-integration.cjs)、[wall-list-integration.cjs](../tests/wall-list-integration.cjs)、[wall-send-integration.cjs](../tests/wall-send-integration.cjs)，各自覆盖什么见 [本地测试](testing.md)。

## 四、播放：一个画面涉及的全部代码

`PlayerSurface` 是栏、聚焦、监控室、小窗、置顶窗五处唯一使用的组件。页面启动时定下本次的画面方式（[playerMode.ts](../src/renderer/src/playerMode.ts)），之后 `PlayerSurface` 一直用同一种实现。两种实现共用 `PlayerChrome`、`LivePlayer`、播放策略和流代理。主进程和界面共用的协议名（`kaleido-stream`）、画面位置的种类、播放模式和上限、命令与状态类型都在 [shared/player.ts](../src/shared/player.ts)。设计和实验见[实施与实验记录](dev-video-in-dom-2026-11-27.md)。

### 新版画面（方案 B，默认）

```
主界面（index.html）                                                   主进程
PlayerSurface ─登记─▶ playerRegistry ─player:attach（每房间一个位置）─▶ PlayerViewService（页面托管）
                       │ 每房间一个容器，LivePlayer 用 portal 渲染在里面          player-dom.ts：模式、开窗、收回
                       ├─ 栏 / 聚焦 / 监控室：把容器移进槽位（同一个 <video>）
                       ├─ 小窗：主界面打开的 about:blank 子窗口，里面是镜像
                       └─ 置顶窗：主界面打开的页面，主进程包成视图垫在弹幕页下面，里面是镜像
PlayerChrome ─player:command─▶ 主进程 ─转发─▶ 主界面里的 LivePlayer ─player:ui-report─▶ 主进程 ─▶ 其他窗口（置顶窗）
                                                      └─ acceptPlayerUi ─▶ playerRegistry ─▶ 本页控制条
                                                          StreamProxy ◀── kaleido-stream:// ── mpegts.js
```

播放器状态（缓冲秒数等，每路最多约每秒两次）在本页直接交给注册表，只重绘该房间的控制条；主进程保存一份（命令校验、置顶窗控件、测试读取），只转给其他窗口，不再发回主界面（2026-12-17）。

| 环节 | 文件 | 工作方式 |
| --- | --- | --- |
| 模式与回退 | [playerMode.ts](../src/renderer/src/playerMode.ts)、[player-dom.ts](../src/main/player-dom.ts) | 启动时读 `localStorage['player.inDom.v1']`，`'off'`（设置 → 直播画面 → 使用旧版画面）走旧版，其他情况走新版；主进程确认后两边同一模式，直到下次加载。页面重载、崩溃或关闭时，主进程收回小窗、置顶窗画面页、会话和 lease，并记下小窗的房间，交给下一个页面重新打开。 |
| 注册表 | [playerRegistry.ts](../src/renderer/src/playerRegistry.ts)、[PlayerSurfaceInDom.tsx](../src/renderer/src/PlayerSurfaceInDom.tsx)、[DomPlayers.tsx](../src/renderer/src/DomPlayers.tsx) | 每个房间一个固定容器。按「置顶窗 > 小窗 > 聚焦 > 监控室 > 栏」在有布局的位置里挑一个，在同一任务里把容器移进它的槽位（`moveBefore`），视频不重建；没有可用位置时停在 1 像素的停泊位。 |
| 镜像 | [playerMirror.ts](../src/renderer/src/playerMirror.ts) | 小窗和置顶窗里是 `captureStream()` 的静音镜像，按视频轨切换，带看门狗；声音只从源元素出。 |
| 子页面 | [childWindow.ts](../src/renderer/src/childWindow.ts)、[popoutWindow.ts](../src/renderer/src/popoutWindow.ts)、[overlayPictureWindow.ts](../src/renderer/src/overlayPictureWindow.ts)、[overlay.ts](../src/main/overlay.ts)、[popout.ts](../src/main/popout.ts) | 主界面打开 `about:blank`，复制自己的样式和主题再画进去。主进程只放行这两种请求：小窗是子窗口；置顶窗的画面页不建窗口，由 `OverlayService.adoptPicture` 放进置顶窗最底层。 |
| 置顶窗控件 | [PlayerSurfaceRemote.tsx](../src/renderer/src/PlayerSurfaceRemote.tsx) | 置顶窗自己的页面盖在画面上，只画控件：读主进程广播的状态，发命令。 |
| 可见性 | [playerMode.ts](../src/renderer/src/playerMode.ts) | 主界面不节流（小窗要在主窗口最小化时继续播），窗口最小化、隐藏由主进程告知，`pageHidden()` 代替 `document.hidden`。 |
| 过渡 | [focusMorph.ts](../src/renderer/src/focusMorph.ts)、[wallMorph.ts](../src/renderer/src/wallMorph.ts) | 静帧直接从页面里的 `<video>` 画到 canvas，过渡期间两端的活画面盖 99% 的黑色遮罩。 |
| 测试探针 | [playerProbe.ts](../src/renderer/src/playerProbe.ts) | 只在 [tests/research/video-in-dom.cjs](../tests/research/video-in-dom.cjs) 打的测试构建里启用（`__PLAYER_PROBE__`）：让实验读每个房间的源元素、镜像、连接次数、租约和媒体事件。正式构建里不启用，也不改变播放。 |

### 旧版画面（方案 A，回退一个版本周期）

```
主界面                                主进程                         播放器宿主（#player）
PlayerSurface ──量位置──▶ playerLayout ──player:attach──▶ PlayerViewService ──创建/移动──▶ WebContentsView
PlayerChrome  ──命令────────────────player:command──────▶        │                         PlayerHostApp
     ▲                                                           │                         LivePlayer
     └────────────player:ui-changed◀──────player:ui-report───────┴────────────────────────────┘
                                                      StreamProxy ◀── kaleido-stream:// ── mpegts.js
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
| 解码 | [PlayerHostApp.tsx](../src/renderer/src/PlayerHostApp.tsx)、[LivePlayer.tsx](../src/renderer/src/LivePlayer.tsx)、[latencyController.ts](../src/renderer/src/latencyController.ts)、[playbackStart.ts](../src/renderer/src/playbackStart.ts)、[roundPlayback.ts](../src/renderer/src/roundPlayback.ts)、[hls-light.d.ts](../src/renderer/src/hls-light.d.ts) | FLV 直播用 mpegts.js，只有 HLS 的直播间用 hls.js（轻量 UMD 版，首次播放 HLS 时才加载），轮播用原生 MP4。H.265、AV1 只在这台电脑能解码时才选。延迟控制每 250ms 调整播放速度或跳到最新，HLS 的目标按分段长度放宽。断流后按 1、3、10 秒自动重连三次。 |
| 画面增强 | [videoEnhancement.ts](../src/renderer/src/videoEnhancement.ts)、[enhancementPolicy.ts](../src/renderer/src/enhancementPolicy.ts) | 只在聚焦或全屏时可用，WebGPU 处理后画到 canvas 上。 |
| 流代理 | [stream-proxy.ts](../src/main/stream-proxy.ts)、[stream-readiness.ts](../src/main/stream-readiness.ts)、[hls-playlist.ts](../src/main/hls-playlist.ts)、[bili/stream.ts](../src/main/bili/stream.ts) | 播放器请求 `kaleido-stream://`，主进程带着正确的请求头去取 CDN 并原样转发，页面不接触签名地址。HLS 的播放列表被改写成只含 `kaleido-stream://…/m/<编号>` 的地址，一个播放器的全部请求共用一个会话和一个播放名额。 |
| 小窗和置顶窗里的画面 | [PopoutApp.tsx](../src/renderer/src/PopoutApp.tsx)、[OverlayApp.tsx](../src/renderer/src/OverlayApp.tsx)、[OverlayVideoEditor.tsx](../src/renderer/src/OverlayVideoEditor.tsx)、[usePopoutState.ts](../src/renderer/src/usePopoutState.ts)、[useOverlayState.ts](../src/renderer/src/useOverlayState.ts) | 这两个窗口里也放一个 `PlayerSurface`，主进程把同一个解码视图移过去。 |

## 五、样式与动效

入口是 [styles.css](../src/renderer/src/styles.css)，按顺序导入 [styles/](../src/renderer/src/styles) 下的文件，顺序决定覆盖关系。

| 文件 | 内容 |
| --- | --- |
| `tokens.css` | 颜色、圆角、阴影、时长和缓动曲线等变量；三套浅色配色。启动页（`index.html`）在样式表加载前用自己的 `--shell-*`，取同样的页面和文字颜色（`tests/palette.test.ts` 对照），启动错误页的按钮用 `--shell-control`、`--shell-control-line`。 |
| `base.css`、`app-shell.css` | 基础元素、顶栏、通知。 |
| `rooms.css`、`messages.css`、`gifts-superchat.css`、`composer.css` | 房间栏、消息、礼物和 SC、输入区。 |
| `player.css`、`wall.css`、`overlay.css`、`integrations.css` | 画面与聚焦、监控室（墙总是深色；进出过渡是 `html.wall-morphing`）、置顶窗、原生视频透明区域等末尾覆写。 |
| `community.css`、`dynamics.css`、`revenue.css`、`ledger.css`、`dialogs.css`、`layouts.css`、`onboarding.css` | 各面板和对话框；`dynamics.css` 是直播列表抽屉的「动态」标签。 |
| `viewer.css` | 动态和评论里的看大图层，任何主题下都是深色。 |
| `motion-settings.css`、`activity.css` | 公共关键帧、设置页，以及较晚加入的动效（提示气泡、定位光圈、切换条等）。 |
| `accessibility.css` | 窗口失焦时暂停循环动画（配合 [idleMotion.ts](../src/renderer/src/idleMotion.ts)）、减少动态效果、Windows 对比度主题（`forced-colors`）下开关和选中状态的画法。 |

动效有五种写法，改动时要找对地方：

1. **纯 CSS**：`@keyframes`、`@starting-style` 入场和 popover 的 `allow-discrete` 退场。
2. **脚本驱动的位移**（FLIP）：[useFlip.ts](../src/renderer/src/useFlip.ts) 用于房间栏和 SC 金额条换位；拖动排序在 [useColumnReorder.ts](../src/renderer/src/useColumnReorder.ts)。凡是会移动画面的动画都要通知 `playerLayout`，否则视频不跟着走。
3. **带退场延时的卸载**：`Modal`、`FloatingPanel`、通知、关闭房间栏都是先加退场样式，等固定毫秒数再卸载。CSS 里的时长和脚本里的常量必须一起改（例如 `COLUMN_EXIT_MS`、`EXIT_MS`、`FOLD_CLOSE_MS`）。
4. **脚本里的一次性动画**（Web Animations）：[useSwapIn.ts](../src/renderer/src/useSwapIn.ts) 在原地换内容时补一个短入场（换标签页、换了筛选的列表），内容不重新挂载；涉及付款的控件传 0，不让它在指针下移动。系统开启减少动态效果时跳过。从直播列表打开房间不再有跨屏的动画：被点的卡片原地给出反馈：按下时略微收缩，箭头滑出换成转圈，连上后对勾描线画出、头像外扩散一道细环（`LiveDirectory.tsx`、`styles/community.css` 的 `enter-*` 动画，只用位移、缩放和透明度）。
5. **整窗的 View Transition**：进出聚焦（`focusMorph.ts`）、进出监控室（`wallMorph.ts`），以及只需整窗淡入淡出的切换（`crossFade.ts`），见 3.5、3.6 节。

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
9. **打开房间的入口要考虑监控室**。墙打开时，从抽屉、动态、开播提醒打开的房间都加到墙上，不在墙后面开一栏；聚焦则要先给仅监控室的房间一栏。新增打开房间的入口时照这两条处理，细节见 3.6 节。
10. **窗口快捷键有两份清单**。主窗口的按键在 `shortcuts.ts`；旧版画面里画面是独立页面，它拿到键盘时，主进程只把 [shared/player.ts](../src/shared/player.ts) 的 `PLAYER_SHORTCUT_CODES` 里的键转给主窗口（`PlayerViewService.shortcut`）。新加窗口快捷键要两处都加：`Alt+W` 曾经漏过，画面有焦点时按了没反应。
