# Kaleido 1.3.2 分模块审查

> 历史审查。先看[修复进度](#7-修复进度2026-12-17)。高、中危项均已处理，另有部分改动和延后决定。问题表中的代码链接指向审查基线，保留原行号。

2026-12-17 · 基线 `b627774` · 共 15 个模块。审查方式是静态读码，再做对抗式复核。原始发现 184 条，其中高 3 条、中 46 条、低 135 条；跨模块合并重复项后剩 175 项。复核没有驳回任何一条，但有 31 条被调了严重程度。三条高危在汇总后又逐条回到代码确认，其中置顶窗一条做了实测。复核人另补 1 条，见录像模块。

## 1. 总体结论

1. **核心路径扎实，没有发现会导致错误付款或丢失账本的问题。** 以下几处都经得起推敲：付款在三处校验付款锁和版本，账本先写「提交中」再发 POST，代码包有签名和 trial 回退，SQLite 放在 Worker 里，房间连接用 generation 隔离旧连接。大部分降级项本身都选了安全的方向，即「不付款」或「不发送」。
2. **三条高危都属于「测试替身或输入形式把问题掩盖了」。**
   - 弹层开着时按 Alt+W，`while (dismissTop())` 会死循环，整个渲染进程卡死。
   - 用拖动角调整置顶窗大小后，新尺寸不会保存。单元测试里替身窗口手动发出 `resized`，所以测不出来。
   - 自动录像列表接受短号，但匹配时用的是真实号，短号房间会静默、永久漏录。
   三条的修复成本都是 S 或 M，建议最先处理。
3. **最大的共性缺口是同一件事有多份状态，彼此不同步。**
   - 登录状态没有变化通道。启动检查失败后不再重试；运行中失效，界面和其他服务都不知道；置顶窗只读一次昵称；扫码换号时不检查是否有付款在进行。
   - 复用连接时，房间信息被旧对象覆盖。
   - 页面刷新后，界面和主进程的房间集合不对账。
   - 窗口全屏由聚焦舞台和监控室各记一份。
   - 监控室的播放名额，主进程和界面各算一套。
   建议做一个 `auth:changed` 广播加统一的 `resetAccountScope()`，可以一次覆盖五六处症状。
4. **故障时的降级做得不够，而且大多没有提示。**
   - 磁盘写失败会连带读路径和记录开关一起失败。
   - 批量查房进入 10 分钟冷却后，录像的下播判断、开播检测和预约都会悄悄失效。
   - 动态检查失败不在界面上显示。
   - 网络错误原样显示成英文。
   - 「是否重试」「是否已送达」要靠匹配中文错误文字来判断。
5. **交互上最该补的是「不可逆」和「可能已送达」这两类。**
   - 退出登录、缩短记录保留期限、在工具面板里清空记录、覆盖布局，确认方式各不相同。
   - 通知最多只留 3 条，会把需要用户点按钮的确认挤掉。
   - 「可能已送达」之后，输入框、+1 和独轮车顶栏都能一键重发。
   - 预约 SC 的通知文案和实际结果正好相反。
6. **门禁和文档有漂移。**
   - `test:changed` 不会因为主进程入口、preload 或渲染层 `.ts` 的改动而选中任何 Electron 场景。
   - 旧版画面已经过了计划的删除期限，主 player 场景测的仍是旧版。
   - 对比度测试只覆盖浅色主题的正文色。
   - 有十多处文档写的行为和代码不一致，见第 5 节。

## 2. 优先处理清单

按「影响 × 成本」排序。所有项都不涉及 BOOT_SOURCES，用代码包更新即可下发。

| # | 问题 | 位置 | 为什么重要 | 建议 | 工作量 | BOOT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 弹层未关时按 Alt+W，渲染进程死循环 | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L215)、[dismissStack.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/dismissStack.ts#L17) | 整个窗口冻结，只能结束进程。表情框开着时打字后按 Alt+W 就会触发 | 新增 `dismissAll()`：复制一份栈，逐个调用一次 close。LayoutMenu 在重命名状态下需要强制关闭。补一个「打开表情框后按 Alt+W」的集成测试 | S | 否 |
| 2 | 用拖动角调整置顶窗大小后不保存 | [overlay.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/overlay.ts#L225) | 常见的「先摆位置、再调大小、再锁定」顺序必然丢尺寸，而且表现时好时坏 | `resize()` 之后读 `getBounds()`，写入 `this.bounds` 并 `scheduleSave()`。补测试：不发 moved，直接 dispose，检查存盘的宽高 | S | 否 |
| 3 | 短号房间永远不会自动录像 | [RecorderSettings.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RecorderSettings.tsx#L15)、[service.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/service.ts#L113) | 漏录是静默且永久的，而大主播多半有短号 | 加入列表时解析成真实房间号并存下主播名；改用 `parseRoomInput`；把已存的短号迁移一次 | M | 否 |
| 4 | 录像判断下播、开播检测都只靠批量查房 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L429)、[recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L567) | 冷却期间：已下播的录像一直「重连中」，占着名额；开播检测静默失效，列表仍写「等待开播」 | 给「未开播」定义可识别的错误类型，直接按下播处理；快照里带上最近一次查房的结果，设置页显示一句状态 | S+M | 否 |
| 5 | 重开被预约占用的房间时，新信息被旧对象覆盖 | [rooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/rooms.ts#L340) | SC 板缺少关栏期间的 SC，「加载更早」的边界也错了 | 改成新值写入 `conn.info`。补用例：watch → join → leave → 用新 info 再 join | S | 否 |
| 6 | 没有登录状态通道 | [auth.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/auth.ts#L48)、[App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L376) | 启动时一次失败，整场按匿名运行；运行中失效后顶栏和动态页说法矛盾；置顶窗昵称过期；扫码换号不检查付款 | 失败后退避重试；身份变化时触发事件，广播 `auth:changed`，并统一走 `resetAccountScope()` | M | 否 |
| 7 | 写盘失败连带读路径和开关失败，溢出提示刷屏 | [buffered-archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/buffered-archive.ts#L112)、[buffered-archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/buffered-archive.ts#L65) | 磁盘满时关不掉保存，搜索和翻页全部失败；每 100ms 弹一次「已丢弃 N 条」，数字还误导人 | 读路径上 sync 失败只上报、不中断；溢出数按失败期累计，每 10 秒更新一次；把原因映射成一句话 | S | 否 |
| 8 | 「可能已送达」之后的重发风险 | [DanmakuInput.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DanmakuInput.tsx#L249)、[AutoSendCenter.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/AutoSendCenter.tsx#L55)、[auto-send.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/auto-send.ts#L156) | 原文被放回输入框，独轮车顶栏可以一键继续，同一条容易发两遍，可能刷屏或触发风控 | 用结构化标记区分是否已提交；继续等回显再决定；补调 `markSent`；顶栏显示暂停原因，有错误时改为「转到房间」 | S | 否 |
| 9 | +1 不认 1.5 秒发送间隔 | [MessageActions.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MessageActions.tsx#L19) | 复读潮里连点必报「发送太快了」 | 读 `useSendCooldown`，冷却中禁用按钮或等到间隔再发 | S | 否 |
| 10 | 预约 SC 倒计时的通知和结果相反 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L349)、[countdown-visibility.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/countdown-visibility.ts#L23) | 挂在后台等开播是这个功能最主要的用法。通知说「点击回到应用可取消」，可回到应用后预约照样作废 | 从横幅第一次可见时才开始 10 秒倒计时，对话框打开期间停表；修改通知和设置页规则的文字 | M | 否 |
| 11 | 监控室播放名额分配 | [MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L362)、[MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L960) | 照提示「先暂停其他画面」无效；主位可能拿不到名额；墙内选「单画面」后格子静默停住 | 已暂停的格子视为主动让出名额；按屏幕显示顺序分配；墙内禁用单画面；抽成纯函数加测试 | M | 否 |
| 12 | 系统媒体键的播放/暂停绕过应用状态 | [mediaKeys.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/mediaKeys.ts#L14) | 媒体键很常用。按下后画面停了，界面仍显示播放中，后台继续拉流 | 注册 play/pause，走和控制条相同的路径 | S | 否 |
| 13 | `test:changed` 的场景映射有缺口 | [suites.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/support/suites.cjs#L24) | 改了 index/preload/ipc/archive/ledger，push 时不跑任何 Electron 场景 | 补齐规则；没匹配到规则的 `src/` 文件至少跑 startup；在测试里断言这一点 | S | 否 |
| 14 | 浅色主题的语义色文字和徽标对比度不足 | [tokens.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/tokens.css#L119)、[dynamics.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/dynamics.css#L12) | Windows 默认是浅色主题，付款警告只有约 2.7:1；嫩绿配色下的动态徽标只有 1.65:1 | 新增 `--warn/ok/danger-text` 文字色，并纳入 palette 测试；徽标改用 `--accent-fg` | M | 否 |
| 15 | 不可逆操作的确认不一致，通知上限会挤掉确认 | [SettingsDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/SettingsDialog.tsx#L158)、[App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L632)、[HistoryToolsPanel.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/HistoryToolsPanel.tsx#L221)、[toasts.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/toasts.tsx#L12) | 项目偏好要求「删了找不回」的操作必须说清楚 | 保留期限、退出登录、清空记录都用原位 `ConfirmActions` 并写明条数或影响；通知按种类分别限额，优先保留错误和带按钮的 | S–M | 否 |

**第二梯队**：
- Windows 关机或注销时的收尾，监听 `session-end`（[app-lifecycle.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/app-lifecycle.ts#L138)）。
- 网络错误转成中文（[http.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/http.ts#L65)）。
- 付款结果页加「返回修改」（[RevenueDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RevenueDialog.tsx#L572)）。
- 动态抽屉的全量推送（[dynamics-push.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/dynamics-push.ts#L12)）。
- 收藏页每 60 秒逐个查房间（[LiveDirectory.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LiveDirectory.tsx#L147)）。
- 聚焦模式切房间时退出全屏（[FocusStage.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/FocusStage.tsx#L33)）。

**涉及 BOOT_SOURCES 的两项**，攒到下一次本来就要换运行时的版本一起做：
- code-bundle 状态文件补 fsync（[code-bundle.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/code-bundle.ts#L113)）。
- 设置 Electron fuses（[package.json](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/package.json#L29)）。改 build 段会改变 runtime id，迫使所有安装重装。

## 3. 分模块结果

表头说明：严重度和复核结论都是复核之后的结果，「原高」「原中」表示复核时降了级。与其他模块重复的条目，只在一个模块里展开写，其他地方注明「同 X」。

### 3.1 主进程：启动、窗口、IPC、设置与应用内更新

**现状：** 整体质量高，防御意识强。boot.ts 只依赖 Node 内置模块。代码包用 Ed25519 签名加两次 SHA-256 校验，有 trial→confirm→回退流程。下载有停滞超时、大小上限，失败时换源重试同一版本。付款、账本、登录相关的 IPC 都限定只接受主窗口调用。设置、导出和备份都走 atomicWrite。关闭、刷新、退出共用一套确认流程，最多等 15 秒落盘。缺口集中在三种极端生命周期（启动抛错、Windows 关机、退出中再次启动），以及诊断日志收不到渲染进程的问题。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 健壮性 | 启动装配时抛错，会留下没有窗口的进程，单实例锁挡住再次启动，也挡住代码包回退 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L113) | 装配过程包进 try/catch，失败时 `showErrorBox` 后 `app.exit(1)`；second-instance 在无窗口且不在退出流程时直接退出 | 确认；原文举的 TDZ 例子不成立，目前没有已知的抛错点 |
| 中 | 运行逻辑 | Windows 关机或注销不触发 before-quit，缓冲中的记录、录像收尾和动态缓存会丢 | [app-lifecycle.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/app-lifecycle.ts#L138) | 监听 `query-session-end`、`session-end` 和 powerMonitor 的 `suspend`，尽力 sync、stopAll、flush | 确认 |
| 低 | 可维护性 | 诊断日志不记录界面崩溃原因、子进程退出码和渲染进程报错 | [app-lifecycle.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/app-lifecycle.ts#L115)、[diagnostics.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/diagnostics.ts#L80) | 记录 details；对 `console-message` 的 error 级别限频收集；记录 `unresponsive` | 确认（原中） |
| 低 | 交互 | 关窗后的保存期间再打开应用，没有任何反应 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L97) | 退出流程中收到 second-instance 时记一个标志，保存完成后 `relaunch()` | 确认 |
| 低 | 可维护性 | `checkUpdates` 代码里默认开；roadmap 写的是默认关、提示 12 秒（实际 6 秒）；也和「联网功能默认关」的偏好冲突 | [settings.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/shared/settings.ts#L5)、[原路线图](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/docs/roadmap.md#L1196) | 先和用户确认当前意图，再改代码或改 roadmap 1196、1654 两处——用户 2026-12-18 定为保持默认开，roadmap 已改正 | 确认 |
| 低 | 交互 | 下载失败的信息只在关于页组件里；自动检查关闭时，手动检查的结果重开关于页就丢；下载中会出现进度条配「还没有检查过」 | [SettingsAbout.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/SettingsAbout.tsx#L61)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L557) | `status()` 带上正在下载的版本、进度和最后一次错误；`'cached'` 只读本地文件，不受开关限制；下载完成时用 toast 提示 | 部分成立（下载成功的结果其实看得到） |
| 低 | 交互 | 关闭或退出的确认框弹出前不还原最小化的窗口，等待期间预约和付款一直暂停 | [app-lifecycle.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/app-lifecycle.ts#L66) | 弹框前 restore、show、focus | 可能 |
| 低 | 性能 | 窗口要等所有服务同步装配完才创建；记录放在离线网络盘时，同步的 mkdir/access 可能卡住启动 | [storage.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/storage.ts#L59) | 先显示窗口；可达性检查改成异步并加超时 | 可能 |
| 低 | 健壮性 | 代码包状态文件写入没有 fsync，损坏后启动会删掉所有已下载的代码包 | [code-bundle.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/code-bundle.ts#L113) | 先 fsync 再 rename；解析失败时跳过清理。**触及 BOOT_SOURCES** | 确认 |
| 低 | 健壮性 | 通用 IPC 不校验来源，置顶窗、小窗页面也能发弹幕、清记录、改设置、重启 | [preload/index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/preload/index.ts#L242)、[ipc-handler.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/ipc-handler.ts#L21) | `viewApi` 改成白名单；不可逆的通道限定只接受主窗口 | 确认（与跨模块合并） |
| 低 | 健壮性 | 「不在前台时保持全速」用 PowerShell `-ExecutionPolicy Bypass -EncodedCommand`，容易被安全软件误报 | [full-speed.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/full-speed.ts#L53) | 改成 `-File` 加一个可读的脚本；注意 PID 现在是经 stdin 传入的 | 可能 |
| 低 | 运行逻辑 | settings.json 解析失败时静默改用默认值，下次保存会覆盖原文件，本地记录可能被悄悄关掉 | [settings.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/settings.ts#L26) | 解析失败时把原文件改名为 `.bad` 备份并写日志，在设置里显示一行状态 | 确认 |
| 低 | 交互 | 上次最大化关闭的窗口，启动时先按普通尺寸出现，再跳成最大化 | [app-window.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/app-window.ts#L36) | reveal 时直接 `maximize()`，不再挂 `once('show')` | 可能 |
| 低 | 可维护性 | 设置项定义分散在四处；historyKeepDays 等 5 项既不在搬运白名单里，也不在「不包含」清单里 | [preferences.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/shared/preferences.ts#L63)、[settings-transfer.md](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/docs/settings-transfer.md#L13) | 收成一张 `{ key, valid, transferable }` 表，其余几处都从它生成 | 确认 |

### 3.2 主进程：B 站接口、登录、房间连接与事件分发

**现状：** 连接的 generation、看门狗、带随机量的退避、按分钟计的风控退避、三类事件按 id 去重、扫码用独立的临时 CookieJar、Cookie 只在系统加密可用时落盘、protobuf 解码有上限，这些都做得到位。问题集中在异常路径：登录检查失败不再重试、复用连接时信息被覆盖、网络错误原样显示、Cookie 和风险词典写盘不原子。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 运行逻辑 | 启动时登录检查失败后整次运行不再重试，房间以匿名身份连接，界面显示未登录 | [auth.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/auth.ts#L47) | 失败结果不缓存，按 5、15、60 秒退避重试；确认登录后执行 `restartAll` 并推送登录变化 | 确认（原高） |
| 中 | 运行逻辑 | 房间被预约占用连接时重开这一栏，新读到的 historyBefore 和 SC 列表被旧对象覆盖（已用临时测试证实） | [rooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/rooms.ts#L337) | 改为把新值写入 `conn.info`，再回填 connectionState；补用例 | 确认 |
| 中 | 交互 | 网络错误原样显示成 fetch failed、TimeoutError、HTTP 412；风控提示和重试秒数拼在一起，「重试」出现两次 | [http.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/http.ts#L65)、[rooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/rooms.ts#L276) | 在 http.ts 统一转成简短中文；-352 的补充说明不和重试时间拼接 | 确认 |
| 中 | 健壮性 | Cookie 和风险词典写盘没用 atomicWrite：换号时 rename 遇到 EPERM 会删掉旧登录；词典损坏后静默改用默认值并覆盖 | [cookies.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/cookies.ts#L111)、[risk-dictionary.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/risk-dictionary.ts#L8) | 改用 atomicWrite（需要支持 Buffer）；解析失败时先备份 | 确认 |
| 中 | 运行逻辑 | getInfoByRoom 回退到 room_init 后，主播名、标题和 SC 列表不会自动补齐 | [room.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/room.ts#L68) | 回退分支补调 getRoomBaseInfo；连接成功后延迟补读一次完整信息 | 确认；catch 会接住所有错误，触发面比原描述更大 |
| 低 | 运行逻辑 | LIVE 推送重复时，每次都插入「直播开始了」，可能切出很短的场次 | [parse.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/parse.ts#L358) | 已经在直播时，丢掉 LIVE 产生的系统事件 | 确认（原中） |
| 低 | 运行逻辑 | 一收到 welcome 就把重连计数清零，「连上就被断开」时会大约每秒重连一次 | [rooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/rooms.ts#L156) | 连接稳定满 10 秒或收到第一个心跳回复后再清零 | 可能 |
| 低 | 交互 | 重试提示的秒数不倒数；手动刷新会重置风控退避 | [rooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/rooms.ts#L276) | status 带上 retryAt，由界面倒数；被拒绝后 2 分钟内刷新时保留退避 | 确认 |
| 低 | 健壮性 | buvid 读取失败会让整个打开房间失败 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L663) | 改为尽力而为，失败时继续 join | 确认 |
| 低 | 健壮性 | 运行中登录失效不会被察觉；refresh_token 存了但从来没用 | [http.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/http.ts#L81) | 在 biliData 统一识别 -101 → 核实 → 重置 → 推送，见 3.15 | 确认（与跨模块合并） |
| 低 | 可维护性 | 图片地址清洗有 7 份实现，主机规则互不一致 | [image.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/image.ts#L2) | 统一用 `biliImage`，加一个共享单测 | 确认 |
| 低 | 性能 | 每次风险规划都克隆并重新序列化整个词典，Worker 的缓存永远命中不了 | [risk-dictionary.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/risk-dictionary.ts#L12) | 按 revision 缓存，只在词典变化时才发给 Worker | 确认 |

### 3.3 主进程：本地记录（SQLite 归档）、历史查询、账本

**现状：** SQLite 全部放在 Worker 里；统计和导出用只读快照分段执行；导出先写独占的临时文件再改名；FTS 查询只用带引号的短语拼成；删除分步整理；用 room_totals 触发器代替全表 GROUP BY；离线暂存库合并时有结构校验和回滚；账本在 POST 之前同步写入。已知的取舍（A1 保持 FULL 同步、C3 翻页前先等写盘、账本在主线程）都和代码一致。问题集中在写盘持续失败时的降级，以及两个记录管理入口的交互差异。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 健壮性 | 写盘持续失败时，读路径、记录开关、搜索和导出全部失败，用户关不掉保存 | [buffered-archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/buffered-archive.ts#L112)、[data-ipc.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/data-ipc.ts#L66) | 读路径上 sync 失败只上报、不中断；切换开关时同样处理；补单测 | 确认（原高）；外置盘拔出时读也会失败，「删记录腾空间」的理由不成立 |
| 中 | 交互 | 队列到上限后，约每 100ms 报一次「已丢弃 N 条」，N 只是这一批的条数 | [buffered-archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/buffered-archive.ts#L65)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L130) | 按失败期累计丢弃数，每 10 秒最多更新一次；原因映射成「磁盘已满」「记录文件夹不可用」 | 确认 |
| 中 | 交互 | 按直播间筛选搜索时，可能同时显示「未找到」和「加载更多」 | [archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/archive.ts#L196)、[HistoryToolsPanel.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/HistoryToolsPanel.tsx#L110) | 房间过滤放进 SQL 的 JOIN；结果为空且还有更多时自动续查几轮 | 确认 |
| 中 | 交互 | 在工具面板里清空记录，不显示「无法恢复」和条数，和设置里同一功能的确认文字不一致 | [HistoryToolsPanel.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/HistoryToolsPanel.tsx#L221)、[HistoryManager.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/HistoryManager.tsx#L49) | 可见的确认文字和 HistoryManager 保持一致；中期合并成一个组件 | 确认 |
| 低 | 交互 | 跨盘迁移记录时在窗口出现前同步复制，没有任何反馈；同盘迁移也整份复制，和 roadmap 写的「同盘用改名」不符 | [storage.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/storage.ts#L79) | 先显示窗口再异步复制；同盘改用 rename | 确认（原中）；与 3.15 合并 |
| 低 | 健壮性 | 后台补索引或补统计出错一次就永久停止 | [archive-worker.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/archive-worker.ts#L15) | backfill 和 tidy 在 catch 后按退避重新排期 | 确认；prune 本来就会重试 |
| 低 | 运行逻辑 | 记录开关切换期间到达的消息被丢掉，和 reading.md:52 的「不漏存」不符；单房间切换也一样 | [buffered-archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/buffered-archive.ts#L44) | 暂停期间先放进旁路缓冲，切换完成后按新设置过滤再入队 | 确认 |
| 低 | 交互 | 导出和压缩没有进度，也不能取消；退出时导出超过 15 秒会弹「消息可能丢失」，还会留下 `.part` 文件 | [archive-worker.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/archive-worker.ts#L100) | 导出支持中止；退出时区分「未落盘」和「导出被中止」；压缩时显示进行中 | 确认 |
| 低 | 性能 | 24/7 的房间单场永不切场，聚合状态无上限，每次读统计要克隆两次 | [history.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/shared/history.ts#L169) | 给单场设最长时长；发言人数改用近似计数 | 确认 |

### 3.4 主进程：直播流代理、拼接、时移回看与播放运行时

**现状：** 签名地址只留在主进程；HLS 分段按路径编号；用 owner、sourceEpochs 和 lookups 去重挡住晚到的旧结果；线路竞速的计时器在所有出口都清理了；常驻的数据结构都有上限。live-stitch、stream、live-tap、stream-readiness 四组共 124 个测试全部通过。各条发现都是改进机会，没有严重缺陷。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 低 | 运行逻辑 | HLS 会话里的签名地址整场不更新，过期时要停几秒再重连 | [stream-proxy.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/stream-proxy.ts#L426) | 所有线路都失败时在会话内补查一次地址，或按 expires 提前更换 | 可能（原中）；这是 player.md:368 写明的设计 |
| 低 | 运行逻辑 | 录像连接在「自己的连接」建立期间结束时，5 秒上限不起作用 | [live-stitch.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/live-stitch.ts#L445) | connecting 分支也启动截止计时；补用例 | 确认（原中） |
| 低 | 运行逻辑 | 是否重试靠「未开播／不支持」这几个字判断；加密、锁定的房间提示「请稍后重试」 | [stream.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/stream.ts#L107)、[LivePlayer.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LivePlayer.tsx#L583) | 错误带上结构化的类型；加密、锁定各给一句不重试的说明 | 可能（原中） |
| 低 | 性能 | 地址只缓存 60 秒，暂停一分钟以上再继续，要多等 0.3–0.5 秒 | [stream-proxy.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/stream-proxy.ts#L633) | 先用旧地址竞速，同时在后台查新地址；注意直播状态和轮播信息也来自这份缓存 | 可能（原中） |
| 低 | 可维护性 | player-runtime.ts 的 IPC 校验没有测试，集成测试用的是手抄的一份 | [player-runtime.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/player-runtime.ts#L54)、[player-integration.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/player-integration.cjs#L173) | 依赖注入后直接测它，删掉手抄的副本 | 确认（原中） |
| 低 | 运行逻辑 | 准备起播之后录像连接失效时，会用可能已过期的旧地址起播 | [stream-proxy.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/stream-proxy.ts#L360) | 优先取缓存里同一路流的新地址 | 确认 |
| 低 | 性能 | 视频字节在主进程里经 undici 和两层 JS 流转发 | [stream-proxy.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/stream-proxy.ts#L741) | 先去掉一层流，再试 `net.fetch`，按 A/B 交替测事件循环延迟 | 确认；性能审查 C1 已记录 |
| 低 | 性能 | 录像连接阶段播放器不读时，每路最多积压 64 MB | [live-stitch.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/live-stitch.ts#L275) | 录像阶段按时长设一个较小的上限 | 可能 |
| 低 | 可维护性 | 有几条生产环境走不到的分支（unboundDecoders、`requirePrepared: false`） | [stream-proxy.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/stream-proxy.ts#L35) | 删掉这些分支；把 HLS 会话拆到单独文件 | 确认 |

旧版画面超期、主场景仍测旧版这一条，见 3.11。

### 3.5 主进程：录像

**现状：** 写盘做得很扎实：只写完整数据块，短写时补写，失败时截回完整前缀；有背压，每个连接一个看门狗。审计 C01–C04 的修复都能在代码里对上。FLV 和 fMP4 的时间戳处理、回看按场次 ID 绑定，设计合理。问题集中在输入和可见性上，不在写盘本身。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 高 | 运行逻辑 | 自动录像列表接受短号，但查房和开播推送都按真实号匹配，短号房间永远不会自动录 | [RecorderSettings.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RecorderSettings.tsx#L15)、[service.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/service.ts#L113)、[room.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/room.ts#L110) | 加入时解析成真实号并存下主播名，房间不存在时直接报错；迁移已有的短号；补测试 | 确认 |
| 中 | 运行逻辑 | 判断下播只靠批量查房。冷却或断网时，已下播的录像一直「重连中」并占名额；未开播时手动开始也进不了等待 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L429)、[stream.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/stream.ts#L111) | 「未开播」用可识别的错误类型，直接按下播处理；补测试 | 复核新增 |
| 中 | 交互 | 未打开房间的开播检测在冷却或断网时静默失效，列表仍显示「等待开播」 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L567) | 快照里带上最近一次查房的结果，设置页写一句状态 | 确认 |
| 中 | 交互 | 自动录像列表只显示房间号，分不清「未开播」和「本场已停止」 | [RecorderSettings.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RecorderSettings.tsx#L20) | 保留查房拿到的主播名和直播状态，说明文字分三种情况 | 确认 |
| 低 | 健壮性 | 更改保存位置时的可写检查在 Windows 上不看 ACL | [service.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/service.ts#L131) | 在文件夹里实际创建一个临时文件，写完再删 | 确认（原中）；只会漏过「已存在且没有写权限」的目录 |
| 低 | 运行逻辑 | HLS 缺一个分段就另起文件，新文件开头可能不是关键帧；文档只写了「跳过」 | [capture.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/capture.ts#L353) | 跳到关键帧分段再开新文件，或补文档 | 可能；代码是有意取舍，文档不符 |
| 低 | 交互 | 同时录满 8 路时，不能预约下一场 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L246) | 未开播时放开按钮，直接进入等待 | 确认 |
| 低 | 交互 | 剩余空间不足 1 GB 时仍能点开始，预约要到开播时才失败 | [RecordVideoButton.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RecordVideoButton.tsx#L229) | 已开播时禁用按钮；预约时写明后果 | 确认 |
| 低 | 运行逻辑 | 录像文件夹名依赖开始时的一次查房，失败时落到「房间_<id>」；自动开始时还重复查了一次 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L393) | begin 接收已知的主播名，查不到时用上次记住的名字 | 确认 |
| 低 | 运行逻辑 | 遇到不支持的流格式时整场每 15 秒重试一次，文档说会直接报错 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L429)、[recording.md](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/docs/recording.md#L48) | stream.ts 用可区分的错误类型 | 确认 |
| 低 | 性能 | 录像时每秒一次推送，让所有房间栏的录像按钮和常驻的面板重渲染 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/recorder.ts#L90) | 按房间缓存派生状态；面板打开时才渲染 | 确认 |
| 低 | 运行逻辑 | 手动停止、房间又没打开时，回看索引不会过期 | [recorder.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/recorder.ts#L366) | 不再增长的索引单独计一个期限 | 确认 |
| 低 | 运行逻辑 | 只有声音的 FLV 不按设置分段 | [flv.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/flv.ts#L211) | 在音频标签边界上也按时长分段 | 确认 |
| 低 | 交互 | 面板里「开播自动录像」开关要先等一次查房，网络慢时最长禁用 15 秒；冷却时判断还会失效 | [service.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/recorder/service.ts#L113) | 随请求带上界面已知的直播状态 | 确认 |

### 3.6 付款（SC、礼物）、付款锁、预约、独轮车

**现状：** 安全设计扎实。主进程是唯一权威；报价在第一次 await 之前就同步消费；60 秒过期；付款 POST 只发一次、绝不重试；账本先写再发；渲染层传不进价格和收件 UID。PaymentConsentStore 的「关闭时先锁内存、开启时写盘成功才生效」逻辑严谨。审计 2026-12-15 和 1.3.0 B01 的修复都属实。不足都在用户看得到的交互上。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 交互 | 窗口最小化时，预约 SC 倒计时的通知写「约 10 秒后付款；点击回到应用可取消」，可回到应用后照样作废；退出确认框打开超过 1.5 秒也会作废 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L349)、[countdown-visibility.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/countdown-visibility.ts#L23) | 横幅第一次可见时才开始 10 秒倒计时；对话框打开期间停表；修改通知和规则文字；窗口在后台时也用系统通知告知结果 | 确认（原高）；结果是「不付款」，属安全方向 |
| 中 | 交互 | 结果页只有「关闭」，订单在发出前被拦下后不能返回修改，SC 留言要重新输入 | [RevenueDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RevenueDialog.tsx#L572)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L732) | 回执加 `notSent` 字段，显示「返回修改」并保留输入 | 确认 |
| 中 | 交互 | 顶栏独轮车中心的「继续」绕过了错误说明，可能一键重发已送达的那条 | [AutoSendCenter.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/AutoSendCenter.tsx#L55) | 列表显示暂停原因；有错误时把「继续」改成「转到房间」 | 确认 |
| 中 | 运行逻辑 | 独轮车失败时一律写「本条可能已送达，继续会重发」，B 站明确拒绝时也这么写；结果不确定时同一句说两遍 | [auto-send.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/auto-send.ts#L156) | 在 beforePost 里记下是否已提交，按两种情况分别写文案 | 确认 |
| 中 | 运行逻辑 | 预约弹幕的长度检查用的是不可靠的接口上限 80，禁言也不检查，文档却说检查了 | [DanmakuReservation.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DanmakuReservation.tsx#L34)、[reservations.md](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/docs/reservations.md#L35) | 改用独轮车里记住的字数；按实际行为修改 reservations.md | 确认 |
| 低 | 运行逻辑 | 预约 SC 付款时会清掉同一房间手动核对页的报价 | [revenue.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/revenue.ts#L126) | 按来源（手动或预约）分别清理 | 确认 |
| 低 | 运行逻辑 | 预约付款核对期间关闭该房间，付款会失败 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L697) | 处于核对阶段且已开始倒计时的预约，也拦截关房 | 确认 |
| 低 | 交互 | 直接付款时余额和界面显示不一致，会无说明地跳到核对页 | [RevenueDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RevenueDialog.tsx#L270) | 显示「余额已变化，请核对」 | 确认 |
| 低 | 性能 | 监控室已轮询到的开播快照没有交给预约服务，和代码注释不符 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L390) | 在 publish 里调用 `reservations.observe` | 确认；收益只是检测更早 |
| 低 | 性能 | 风险词典编辑器：外部更新会覆盖未保存的草稿；词表很大时每次按键都整表拆分、拼接 | [RiskDictionaryEditor.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RiskDictionaryEditor.tsx#L9) | 有草稿时提示是否重新载入；大列表改用非受控文本框 | 确认 |
| 低 | 交互 | SC「预约」按钮的提示漏写了两种触发方式 | [RevenueDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RevenueDialog.tsx#L556) | 改成「按条件或定时自动发这条 SC」 | 确认 |
| 低 | 可维护性 | revenue.md 的 800ms 预读、reservations.md 的禁言检查，写的和代码不一致 | [revenue.md](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/docs/revenue.md#L123) | 按实际行为修改 | 确认 |

### 3.7 收藏动态、评论互动、社区

**现状：** 主进程的防护到位：generation 加账号校验，风控退避按 10/20/40/60 分钟递增，翻页失败不会把检查点推过没存下的数据，dynamics.json 原子写并合并写入。写操作克制，写之前再次核对账号和 CSRF。审计 1.3.0 的 D02–D05 都已修复；B03 的写后处理和修复说明不一致，见下表。主要问题是重绘开销、失败时界面不提示、草稿容易丢。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 性能 | 动态抽屉打开时，每次推送都是完整的 300 条，对象引用全部换新，卡片和评论行的 memo 全部失效；刷新计数期间约每秒整页重渲染一次 | [dynamics-push.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/dynamics-push.ts#L12)、[DynamicCard.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DynamicCard.tsx#L84) | 按 id 复用旧对象，或由主进程带 revision；缓存 EmoteText 的正则 | 确认 |
| 中 | 交互 | 后台和手动检查的普通失败都不显示，首次使用的用户会一直看到骨架 | [dynamics-monitor.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/dynamics-monitor.ts#L361) | 状态加 `failedAt` 和 `error`；「立即检查」失败时 reject；冷却中把按钮置灰 | 确认 |
| 中 | 交互 | 评论草稿在按 Esc、点返回或点遮罩时直接丢失 | [DynamicDetail.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DynamicDetail.tsx#L250) | 按评论对象存草稿；或者输入框有内容时第一次 Esc 只让输入框失焦 | 确认 |
| 低 | 运行逻辑 | 计数刷新成功会把关注流的退避等级清零 | [dynamics-monitor.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/dynamics-monitor.ts#L473) | 计数刷新单独记失败次数，不调用 `succeeded()` | 确认（原中）；请求频率和一同暂停是已记录的设计 |
| 低 | 交互 | 评论页打开时，焦点循环把 inert 元素算进去；看图层不约束焦点 | [CommunityOverlay.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/CommunityOverlay.tsx#L29) | 过滤掉 `[inert]`；看图层复用同一套循环 | 确认 |
| 低 | 运行逻辑 | 在没展开的评论下回复后，其余回复没有入口 | [DynamicDetail.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DynamicDetail.tsx#L224) | 按回复数计算 hasMore，从第 1 页读起 | 确认 |
| 低 | 运行逻辑 | 评论或点赞已成功发出后才发现换了账号，界面提示「没有成功」，可能导致重复发帖 | [dynamic-interactions.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/dynamic-interactions.ts#L192) | 写成功后返回 accountChanged，不再抛失败 | 确认；与 B03 修复说明不一致 |
| 低 | 交互 | 正在看动态标签时，新动态仍弹出角落提示 | [useDynamics.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/useDynamics.ts#L48) | 标签可见且正在看时不弹 | 确认 |
| 低 | 性能 | 每读一条计数就整份原子写一次 dynamics.json | [dynamics-monitor.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/dynamics-monitor.ts#L474) | 只有计数变化时延长合并时间 | 确认 |
| 低 | 交互 | 说明卡写死「每 2 分钟检查一次」 | [DynamicsFeed.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DynamicsFeed.tsx#L235) | 按实际间隔显示，或去掉数字 | 确认 |
| 低 | 运行逻辑 | 评论分页用「本页满 20 条」判断还有没有下一页 | [replies.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/replies.ts#L71) | 以「已读条数小于总数且本页非空」作为继续条件 | 可能 |

### 3.8 置顶弹幕窗、小窗、子窗口

**现状：** 职责清楚：只转发本房间的消息，过滤器只编译一次，SC 撤回照常转发，置顶窗设置合并写入，新版画面的收养和收回路径都考虑到了，付款 IPC 拿不到。PictureDanmaku 的命令式 DOM 和按帧合批做得好。主要问题是尺寸不保存、飞过模式截断、拖动时的 IPC 频率。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 高 | 运行逻辑 | 用拖动角调整大小后，新尺寸不保存：`setBounds` 不触发 `resized`，测试替身又手动发了这个事件 | [overlay.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/overlay.ts#L225)、[overlay.test.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/overlay.test.ts#L326) | resize 之后写入 bounds 并保存；补测试 | 确认；2026-12-17 在本机用 Electron 45 屏幕外窗口实测：`setBounds` 只触发 `resize`，不触发 `resized` |
| 中 | 运行逻辑 | 飞过模式按 60 条截断时，会删掉仍在屏幕中间飞的旧弹幕 | [OverlayApp.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/OverlayApp.tsx#L157) | 满了就丢弃新行，参考 PictureDanmaku 的做法 | 确认 |
| 低 | 交互 | 打开小窗会把置顶窗的「画面」开关永久关掉并存盘，和 player.md:116 的优先级说法相反 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L746) | 让出只在本次生效，或者改文档 | 确认（原中） |
| 低 | 性能 | 拖动画面位置或拖角调大小时，按 360Hz 发 IPC 并广播完整状态 | [OverlayApp.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/OverlayApp.tsx#L223)、[overlay.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/overlay.ts#L217) | 限到约 60Hz；屏蔽名单等只在变化时附带；OverlayControl 只订阅需要的字段 | 可能（原中） |
| 低 | 性能 | 子窗口的样式镜像每次都整表删除再克隆，过渡时会整表重新解析 | [childWindow.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/childWindow.ts#L9) | 改成增量同步，跳过过渡专用样式 | 可能（原中） |
| 低 | 交互 | 置顶窗看不出连接已断开 | [overlay.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/overlay.ts#L247) | 带入连接状态，在角落显示「重连中」 | 确认（原中） |
| 低 | 健壮性 | 置顶窗页面崩溃后没有处理，会留下一个透明的置顶窗口 | [overlay-window.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/overlay-window.ts#L47) | 监听 `render-process-gone`，重新加载或关闭 | 确认 |
| 低 | 交互 | 快捷键注册失败时，锁定按钮的提示仍写「Ctrl+Alt+L 解锁」 | [OverlayApp.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/OverlayApp.tsx#L257) | 按快捷键是否注册成功分两种写法 | 确认 |
| 低 | 运行逻辑 | 「提到我」的昵称只在打开时读一次，登录或换号后不更新 | [OverlayApp.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/OverlayApp.tsx#L82) | 订阅登录变化，见 3.15 | 确认（与跨模块合并） |
| 低 | 交互 | 弹幕里的内嵌表情显示成「[xxx]」文字 | [OverlayApp.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/OverlayApp.tsx#L45) | 把画面弹幕的表情拆分逻辑抽成共享函数 | 确认 |
| 低 | 交互 | 开启「减少动态效果」后，画面弹幕开关是开的，但什么都不显示 | [PictureDanmaku.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/PictureDanmaku.tsx#L195) | 开关显示为禁用，或旁边加一行说明 | 确认（只缺提示，停用本身是设计） |
| 低 | 健壮性 | 小窗位置用普通的异步 writeFile 写入，退出时可能两次重叠写 | [popout.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/popout.ts#L156) | 复用 atomicWrite；dispose 去重 | 确认 |

### 3.9 渲染层：应用外壳、房间状态、栏布局、设置、引导、基础组件

**现状：** 工程质量很高：消息放在外部 store，按帧预算逐栏通知；栏从休眠恢复时每帧唤醒一栏；积压的行分批挂载；生命周期细节周到。问题集中在一处死循环和多处交互一致性。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 高 | 运行逻辑 | 弹层没关时按 Alt+W，`while (dismissTop())` 死循环，窗口卡死 | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L215)、[dismissStack.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/dismissStack.ts#L17) | `dismissAll()` 复制一份栈逐个关闭；LayoutMenu 在重命名状态下需要强制关闭；补集成测试 | 确认（抽查属实：close 都是 setState，effect 清理不会在同步循环里执行） |
| 中 | 交互 | 通知全局只留 3 条，错误提示和「仍然关闭」这类确认会被提醒挤掉 | [toasts.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/toasts.tsx#L12) | 按种类分别限额，优先保留错误和带按钮的 | 确认 |
| 中 | 交互 | 设置框按 Esc 或点遮罩，会直接丢掉未保存的修改 | [Modal.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/Modal.tsx#L70)、[SettingsDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/SettingsDialog.tsx#L183) | 有草稿时原位显示「放弃修改／继续编辑」 | 确认；部分项立即生效、部分要点保存是已记录的设计 |
| 中 | 交互 | 缩短记录保留期限后点「保存」就永久删除，没有单独确认，也不显示条数 | [SettingsDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/SettingsDialog.tsx#L158) | 期限变严时原位确认，写出会删多少条 | 确认 |
| 中 | 交互 | 退出登录一键执行，会取消预约、停掉独轮车和所有画面 | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L632)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L640) | 有这些任务在进行时原位确认 | 确认 |
| 低 | 健壮性 | 启动时恢复房间失败后，只能逐栏手动重试 | [useRooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/useRooms.ts#L631) | 网络恢复或按退避自动重试；提供「全部重试」 | 确认（原中） |
| 低 | 交互 | 直播列表卡片上的关闭按钮漏了独轮车询问；interaction.md:8 和 auto-send.md:15 的说法互相矛盾 | [LiveDirectory.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LiveDirectory.tsx#L302) | 补上询问，统一两份文档 | 确认（复核时改述） |
| 低 | 交互 | 在监控室里点「重新查看引导」，引导一闪就结束 | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L718) | 先离开监控室，再打开引导 | 确认 |
| 低 | 交互 | 顶栏输入框要等上一个房间返回才能再加下一个 | [JoinForm.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/JoinForm.tsx#L34) | 提交后立即清空并恢复可用，由占位栏显示「正在打开」 | 确认 |
| 低 | 健壮性 | 扫码登录轮询遇到一次网络抖动就终止，必须换新码重扫 | [LoginDialog.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LoginDialog.tsx#L50) | 网络类错误重试 2–3 次；先确认主进程的 polling 标志会复位 | 确认 |
| 低 | 交互 | 进入监控室时用 `window.confirm`，是全应用唯一一处原生对话框，会阻塞渲染主线程，样式也不一致（合并监控室和样式模块的同一条） | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L210) | 改成应用内的原位确认 | 确认；「需要先确认」是已记录的设计，只是对话框的形式有问题 |
| 低 | 交互 | 「用当前布局覆盖」一点就覆盖，没有确认也不能撤销 | [LayoutMenu.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LayoutMenu.tsx#L132) | 成功提示里带「撤销」 | 确认 |
| 低 | 运行逻辑 | 单击一下栏宽拖条，就会让顶栏的方案名消失 | [useRoomColumnResize.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/useRoomColumnResize.ts#L62) | 指针没移动时不写入宽度；同步 layouts.md | 确认 |
| 低 | 运行逻辑 | 任何显示偏好的变化都会重置高亮提醒的 30 秒冷却 | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L285) | 把冷却记录放进 ref | 确认 |
| 低 | 交互 | 自动检查到新版本时，如果窗口隐藏或在监控室里，这次提醒就丢了，要等 24 小时 | [automaticUpdates.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/automaticUpdates.ts#L34) | 记为待提醒，窗口可见或退出监控室后补发 | 确认 |
| 低 | 可维护性 | App.tsx 承担过多编排，监控室列表逻辑没有单测 | [App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L195) | 抽成 `useWallList` 纯 hook 并加测试；`splice(indexOf)` 可能取到 -1，是修死循环时要注意的地方 | 可能 |

### 3.10 渲染层：消息时间线、聊天列表、发送输入、礼物与 SC 展示

**现状：** 质量很高：跟随判断只看用户自己的操作，并抽成了纯函数；分页有 generation 和锁；消息每 25 行一块缓存；悬停按钮整栏只挂一份；D01 和 E2 已修复。改进空间集中在发送交互的边界情况。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 交互 | +1（悬停按钮和右键菜单）不认 1.5 秒发送间隔，连点必定报「发送太快了」 | [MessageActions.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MessageActions.tsx#L19)、[RoomColumn.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RoomColumn.tsx#L188) | 读取发送冷却，冷却中禁用按钮或等到间隔再发 | 确认 |
| 中 | 运行逻辑 | 「可能已送达」时不核对回显，原文放回输入框，容易重发；界面也没有冷却圈 | [DanmakuInput.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DanmakuInput.tsx#L249) | 主进程给出结构化标记；继续等回显；补调 `markSent` | 确认；B04 在渲染层的验收没有落实 |
| 低 | 运行逻辑 | SC 被删后，消息列表里的卡片照常显示，和 SC 板、置顶窗不一致 | [ChatItem.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/ChatItem.tsx#L284) | 传入 deleted，用已有的 is-deleted 样式 | 确认（原中） |
| 低 | 运行逻辑 | 「清空本房记录」的回调闭包过期，可能显示「99+ 条新消息」 | [useRoomTimeline.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/useRoomTimeline.ts#L444) | 经 ref 调用最新的 resetHistory | 确认 |
| 低 | 可维护性 | useRoomTimeline 里留着整套没人调用的清空逻辑 | [useRoomTimeline.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/useRoomTimeline.ts#L104) | 删除 | 确认 |
| 低 | 运行逻辑 | 回显匹配接受任何 UID 0 的同文弹幕 | [sendEcho.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/sendEcho.ts#L12) | UID 0 时再比对昵称，对不上就只说「已发送」 | 可能 |
| 低 | 交互 | 读取发送配置期间，输入框整个禁用，不能先打字 | [DanmakuInput.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/DanmakuInput.tsx#L331) | 把「能编辑」和「能发送」分开 | 确认 |
| 低 | 运行逻辑 | 「最近发送」按房间存、不区分账号 | [sentHistory.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/sentHistory.ts#L4) | 键改成 `uid:roomId` | 确认 |
| 低 | 交互 | SC 详情不能用 Esc 关闭；金额条按钮的 role 写法让读屏软件认不出按钮 | [SuperChatBoard.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/SuperChatBoard.tsx#L86) | 接入 useDismissable；改用 aria-expanded | 确认 |
| 低 | 运行逻辑 | 右键连击礼物行「复制内容」，复制到的是第一次赠送的数量 | [MessageMenu.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MessageMenu.tsx#L12) | 改用累计数量 | 确认 |
| 低 | 健壮性 | 行内表情和整张表情图加载失败时露出破图标 | [ChatItem.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/ChatItem.tsx#L101) | 失败时退回文字 | 确认 |
| 低 | 交互 | 点「回到最新」后焦点掉到页面上，键盘没法接着滚这一栏 | [RoomMessages.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/RoomMessages.tsx#L103) | 把焦点移到列表 | 确认 |
| 低 | 交互 | 自己的弹幕悬停时能 +1，右键菜单却不给 | [MessageActions.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MessageActions.tsx#L19) | 按 interaction.md:34 的规则，悬停时也不提供 | 确认 |

### 3.11 渲染层：播放器界面、画面注册与迁移、延迟控制、插帧与画质增强

**现状：** 画面注册表用 moveBefore 迁移，栏、聚焦、监控室之间切换不重建解码器；captureStream 镜像有看门狗；连接 effect 用 owner 和 lease 隔离旧尝试；延迟控制和重试规则都是可测的纯函数；没有发现资源泄漏。问题在边缘交互和状态一致性。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 运行逻辑 | 系统媒体键的播放/暂停绕过应用状态：画面停了，界面仍显示播放中，后台继续拉流 | [mediaKeys.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/mediaKeys.ts#L14)、[LivePlayer.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LivePlayer.tsx#L668) | 注册 play/pause，走和控制条相同的路径；补集成用例 | 确认 |
| 中 | 交互 | 播放模式单选组按 ↓/→，会从默认项绕回「单画面」，立即停掉其他画面，切回也不恢复 | [PlaybackMenu.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/PlaybackMenu.tsx#L53) | 方向键只移动焦点，或者不从末项绕回；切到单画面时原位确认 | 确认 |
| 中 | 交互 | 新版画面下，置顶窗开画面时遇到播放上限，一直显示「画面加载中…」 | [PlayerSurfaceRemote.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/PlayerSurfaceRemote.tsx#L30)、[playerRegistry.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/playerRegistry.ts#L193) | 把错误带进状态，显示原因并提供重试 | 确认 |
| 中 | 可维护性 | 旧版画面已过计划的删除期限；主 player、round、desktop 场景仍测旧版，默认的方案 B 缺少迁移、上限、音量隔离的常规回归（合并 3.4 的同一条） | [player-integration.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/player-integration.cjs#L178)、[原路线图](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/docs/roadmap.md#L149) | 主场景参数化，加跑 `inDom: true`；排期删除方案 A | 确认；是否算超期有争议 |
| 低 | 性能 | 新版画面固定按 clear 上报，文档写的「被遮蔽时释放超分和补帧资源」不会发生 | [playerRegistry.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/playerRegistry.ts#L179) | 订阅遮蔽状态，或改 player.md:144、187 | 确认 |
| 低 | 可维护性 | LivePlayer 的连接 effect 约 280 行，五种数据源交织在一起 | [LivePlayer.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LivePlayer.tsx#L319) | 按来源拆成几个启动函数；错误映射抽成纯函数加测试 | 可能；原文举的例子不成立 |
| 低 | 交互 | 小窗和收回操作的错误横幅一直不消失 | [PlayerChrome.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/PlayerChrome.tsx#L143) | 5 秒后清除，或改用 toast | 确认 |
| 低 | 交互 | 「所有直播间共用」的画面高度和延迟模式只写存储，不同步到其他已打开的画面 | [PlayerChrome.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/PlayerChrome.tsx#L64)、[LivePlayer.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LivePlayer.tsx#L182) | 先定语义：全局就用共享 store，按房间就改存储键 | 确认 |
| 低 | 健壮性 | 慢速重试用完后不再监听网络恢复 | [LivePlayer.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LivePlayer.tsx#L385) | 保留一次性的 online 监听 | 确认；是对有意设计的改进 |
| 低 | 性能 | 方案 B 里播放器状态绕主进程回到同一页，每路约每秒 2 次全量广播 | [player-view.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/player-view.ts#L101) | 先直接写注册表，发给主进程的只发变化字段 | 可能 |
| 低 | 性能 | 回看暂停时，进度条的 rAF 循环一直在跑 | [PlayerSeek.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/PlayerSeek.tsx#L240) | 没有悬停时降到 500ms 一次 | 确认 |
| 低 | 可维护性 | 超分和补帧两套 WebGPU 生命周期代码大量重复；补帧遇到显存错误时不先给超分降档 | [frameInterpolation.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/frameInterpolation.ts#L354) | 抽一个共用的小运行时；先降档再放弃 | 确认 |

### 3.12 渲染层：监控室、聚焦模式、直播目录与发现

**现状：** 布局用纯函数计算并有测试；拖缝直接写 DOM；WallTile 用逐字段比较的 memo；发弹幕卡片的生命周期周到；过渡动画的等待有上限；发现服务的校验和取消都扎实；TitleTooltip 的 R01 修复和代码一致。问题集中在「谁说了算」：播放名额和窗口全屏。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 运行逻辑 | 暂停一路后，空出的名额又被暂停的格子占回去；超限格子照提示操作也播不起来 | [MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L362)、[playback.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/playback.ts#L42) | 已暂停视为主动让出名额；抽成 wallAdmission 纯函数加测试 | 确认（原高） |
| 中 | 交互 | 聚焦中切换房间会退出窗口全屏；监控室和聚焦舞台各记一份全屏状态 | [FocusStage.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/FocusStage.tsx#L33)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L740) | 主进程推送全屏状态，作为单一来源；「谁打开谁退出」按整段聚焦或整段监控室来记 | 确认（原高） |
| 中 | 性能 | 直播列表的收藏页每 60 秒逐个查一次房间信息，切换一个铃铛也会整页重查 | [LiveDirectory.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LiveDirectory.tsx#L147) | 复用开播提醒的批量查询结果，只补查缺的；effect 依赖改成房间号签名 | 确认 |
| 中 | 交互 | 监控室里的播放菜单能选「单画面」，选了以后格子静默停住，还会互相抢占 | [MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L960) | 墙内禁用单画面 | 确认 |
| 低 | 运行逻辑 | 主位和拖动后的顺序不参与名额分配 | [MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L366) | 按屏幕显示顺序分配 | 确认（原中） |
| 低 | 交互 | 开着「只看开播中」又没有房间开播时，空状态里没有恢复入口 | [MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L1038) | 加「显示全部」按钮 | 确认 |
| 低 | 运行逻辑 | TitleTooltip 松开时，会把已经被 React 移除的 title 写回去 | [TitleTooltip.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/TitleTooltip.tsx#L88) | 不要无条件写回 | 确认 |
| 低 | 性能 | 聚焦导航切到「直播列表」页时也每秒读未读数，整页列表跟着重渲染 | [FocusNavigation.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/FocusNavigation.tsx#L136) | 只在「已打开」页读；contexts 用 useMemo | 确认 |
| 低 | 健壮性 | 收藏页一次刷新失败，就清空卡片上已知的标题、头像和状态 | [LiveDirectory.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/LiveDirectory.tsx#L132) | 失败时保留旧值 | 确认 |
| 低 | 性能 | promoteRoom 依赖 visibleRooms，每次播放状态变化都让全部格子重渲染 | [MonitorWall.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/MonitorWall.tsx#L536) | 改成从 `latest.current` 读 | 确认 |
| 低 | 健壮性 | 监控室和聚焦舞台外面没有错误边界，一次渲染异常整窗白屏 | [wallLoader.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/wallLoader.tsx#L11) | 包上错误边界，出错时提供「返回分栏」 | 确认 |

### 3.13 样式系统、动效、无障碍与界面文字

**现状：** 工程化程度高：一套 token 管四套配色，三项样式测试守着刻度规范；界面文字用 AST 收集了约 3300 条并检查；减少动态效果、窗口失焦暂停、退场时长和 CSS 都对得上。相关的 5 个测试共 43 项全部通过。缺口在测量覆盖不到的地方：静止状态的对比度、深色主题、减少动态效果的边角情况。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 交互 | 浅色主题下警告、成功、危险色的文字对比度只有 2.7–3.5:1，付款确认里的警告首当其冲 | [tokens.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/tokens.css#L119)、[revenue.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/revenue.css#L43) | 新增 `*-text` 文字色，保证 ≥4.5:1，并纳入 palette 测试 | 确认（原高） |
| 中 | 交互 | 动态未读徽标写死白字，嫩绿配色下只有 1.65:1；深色下危险色配白字只有 2.99:1 | [dynamics.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/dynamics.css#L12)、[revenue.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/revenue.css#L96) | 改用 `--accent-fg`；加一条静态检查 | 确认 |
| 中 | 交互 | 开启减少动态效果后，「以下是新消息」分隔线立即消失，空占 4 秒后整列上跳 | [accessibility.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/accessibility.css#L5)、[messages.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/messages.css#L127) | 对 `.new-divider` 设 `animation: none` | 确认 |
| 中 | 运行逻辑 | 官方装饰素材只请求一次，主进程「部分结果 5 分钟后重试」的设计在渲染端失效 | [styleAssets.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styleAssets.tsx#L12) | 结果不完整时定时或在网络恢复后重新获取 | 确认 |
| 低 | 可维护性 | 深色主题没有纳入对比度测试，`--text-3` 在对话框底色上只有 4.43:1 | [palette.test.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/palette.test.ts#L52) | 加深色检查，微调 `--text-3` | 确认 |
| 低 | 交互 | Windows 高对比度模式下，开关和分段控件的状态看不见 | [motion-settings.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/motion-settings.css#L127) | 加 `forced-colors` 媒体查询 | 可能 |
| 低 | 可维护性 | 几处控件高度不在规定刻度上，运行时检查又走不到这些界面 | [app-shell.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/app-shell.css#L94) | 改成刻度值；悬停巡检补上对应步骤 | 确认 |
| 低 | 可维护性 | 「列表项和提示不加句号」的规则没有自动化，已有违例；「稍后再试」「稍后重试」混用 | [ui-text-rules.test.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/ui-text-rules.test.ts#L16) | 加规则检查，一次改完 | 可能；「设置 →」那部分是误读 |
| 低 | 可维护性 | ui-text-known.json 的 93 条全是遗留豁免，新条目也能冒称遗留来绕过检查 | [ui-text-known.json](../tests/ui-text-known.json) | 先改掉 45 条用词类问题；加「只减不增」的计数检查 | 确认 |
| 低 | 交互 | 悬停提示气泡写死成带绿调的深色底 | [activity.css](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/styles/activity.css#L3) | 改用变量 | 确认；绿调肉眼几乎看不出 |
| 低 | 健壮性 | 启动错误页和设置恢复页写死深色；启动脚本里的存储键是复制来的字面量 | [index.html](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/index.html#L32)、[main.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/main.tsx#L11) | 用启动壳已有的变量；引用 `STORAGE_KEYS` | 确认 |
| 低 | 健壮性 | CSP 缺少 `base-uri` | [index.html](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/index.html#L8) | 补上 `base-uri 'none'`（object-src 和导航已有防护） | 可能 |
| 低 | 可维护性 | 已提交的 ui-text-notes.json（约 900 KB）和当前界面文字脱节 | [ui-text-notes.json](../scripts/ui-text-notes.json) | 加 `--prune` 清理过期条目，或者不再提交 | 可能 |

### 3.14 构建、测试、发布与工具链

**现状：** 设计严谨：`test:changed` 有可预览的计划；pre-push 用私有索引在临时目录里检查，不动工作区；复用钥匙覆盖面全；runtime id 由脚本计算并有测试钉住；发布链路校验签名、指纹、digest，并回读 CNB；私钥不打印，公私钥配对有核对。typecheck 已实际运行。问题有三类：场景映射的缺口、发布产物是否同源没有核对、稳健性细节。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 运行逻辑 | `test:changed` 和 pre-push 的场景映射漏掉主进程核心、preload 和渲染层 `.ts`，改这些文件不跑任何 Electron 场景 | [suites.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/support/suites.cjs#L24) | 补齐规则；没匹配到的 `src/` 文件兜底跑 startup；在测试里断言 | 确认 |
| 中 | 健壮性 | 集成测试外层超时按每场景 45 秒算，shift 系列内层上限是 90 秒，实测已经 55 秒 | [run-tests.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/run-tests.cjs#L92)、[integration.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/integration.cjs#L84) | 内外层共用 `limitFor`；超时时写出卡在哪个场景 | 确认 |
| 低 | 健壮性 | `release sums` 不核对四个产物是否同源、工作区是否干净；`package:code` 用正式私钥按正式版本名覆盖 dist | [release.mts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/scripts/release.mts#L83)、[release-code.mjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/scripts/release-code.mjs#L51) | sums 检查 git 状态并比对 app.asar 的哈希；`package:code` 改为输出到 `dist/local-test/` | 确认（原中） |
| 低 | 健壮性 | 生产构建和打包产物没有自动冒烟 | [build-integration.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/build-integration.ts#L3) | 加 `release smoke`，加载 asar 里的 boot.js 跑一遍 | 确认（原中）；automation-and-runtime.md:30 记录过这一取舍 |
| 低 | 运行逻辑 | `release check` 把「读不到上一版清单」当成「指纹变了、所有安装要重装」 | [release.mts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/scripts/release.mts#L58) | 把下载失败、验签失败、确实没有代码包三种情况分开；补上 `--repo` | 确认（原中） |
| 低 | 健壮性 | 签名私钥以明文 PKCS#8 PEM 存放 | [update-key.mjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/scripts/update-key.mjs#L19) | 用 DPAPI 或口令加密。公钥不变，所以 runtime id 也不变 | 确认（原中） |
| 低 | 健壮性 | 集成测试的临时目录清理不可靠；text-plan 测试每跑一次漏两个目录（%TEMP% 里已有 604 个） | [text-plan.test.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/text-plan.test.ts#L36)、[run-tests.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/run-tests.cjs#L93) | rmSync 加重试；在 afterAll 里清理 | 确认 |
| 低 | 健壮性 | runtime id 取的是 electron 包的版本号，不是实际打进安装包的二进制版本 | [runtime-id.mts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/scripts/runtime-id.mts#L22) | 比对 `dist/version`，不一致就报错 | 确认 |
| 低 | 健壮性 | 打包配置没有设置 Electron fuses | [package.json](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/package.json#L29) | 加 `electronFuses`。**改 build 段会改变 runtime id，迫使重装**，应和下次换运行时合并做 | 确认 |
| 低 | 可维护性 | 发布脚本和全部测试文件不在类型检查范围内 | [tsconfig.node.json](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tsconfig.node.json#L16) | 新建 `tsconfig.tools.json` 并加入 typecheck | 确认 |
| 低 | 可维护性 | 主进程产物压缩且不生成 sourcemap，日志里的堆栈难以对应到源码 | [electron.vite.config.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/electron.vite.config.ts#L13) | 生成 hidden sourcemap，按版本归档，不打进包 | 确认 |
| 低 | 交互 | pre-push 遇到本地没有的远端旧提交时，直接抛出 Node 堆栈 | [pre-push.cjs](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/tests/pre-push.cjs#L28) | 先用 `git cat-file -e` 检查，提示先 `git fetch` | 确认 |

### 3.15 跨模块：长时间多房间运行、启动链路、进程间耦合

**现状：** 长时间运行的骨架扎实：100ms 合批、各类集合都有上限、记录队列有提前写和硬上限、界面按帧预算逐栏通知、轮询都有退避和共享冷却、退出流程顺序固定。A7、S04 以及合批与自身回显的已修复项，抽查都与代码一致。缺口是跨服务的状态同步。

| 严重度 | 维度 | 问题 | 位置 | 建议 | 复核 |
| --- | --- | --- | --- | --- | --- |
| 中 | 运行逻辑 | 重开被预约占用的房间，信息被旧对象覆盖 | 同 3.2 | — | 合并 |
| 中 | 运行逻辑 | 运行中登录失效不会通知界面和其他服务：动态页说「已失效」，顶栏仍显示已登录 | [auth.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/bili/auth.ts#L96)、[App.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/App.tsx#L376) | AuthService 发出身份变化事件，广播 `auth:changed`，走 `resetAccountScope()`；置顶窗也订阅 | 确认（合并 3.2 的 -101 一条） |
| 中 | 健壮性 | 启动时登录检查失败后不重试 | 同 3.2 | 另建议区分「未登录」和「登录状态未确认」两种显示 | 合并 |
| 低 | 运行逻辑 | 页面刷新或崩溃恢复后，界面和主进程的房间集合不对账；恢复失败后点「移除此项」的房间在主进程里继续连接、写记录 | [useRooms.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/useRooms.ts#L644)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L781) | 移除时调用 `rooms.leave`；页面就绪后上报房间集合做对账 | 确认（原中） |
| 低 | 性能 | 迁移记录位置后的下次启动，在窗口出现前同步复制数据库 | 同 3.3 | — | 合并 |
| 低 | 健壮性 | 置顶窗、小窗、旧版播放器页拿到了全部写接口 | 同 3.1 | — | 合并 |
| 低 | 运行逻辑 | 扫码换号时不检查付款是否在进行，退出登录却会检查 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L619) | 加上和退出登录相同的检查 | 确认 |
| 低 | 交互 | 置顶窗昵称只读一次 | 同 3.8 | — | 合并 |
| 低 | 性能 | 打开房间要等记录 Worker 整个队列处理完，而且没有超时 | [buffered-archive.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/buffered-archive.ts#L113)、[index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L663) | 只同步本房间；2 秒超时后先打开房间 | 确认 |
| 低 | 可维护性 | 账号切换的重置清单在 index.ts 里写了两遍，另外还有两份，没有测试对照 | [index.ts](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/main/index.ts#L625) | 抽出 `resetAccountScope()`，加替身测试 | 确认；architecture.md 已列为耦合点 |
| 低 | 性能 | 主界面启动时，画面宿主模块要等 App 模块加载完才开始加载 | [mount.tsx](https://github.com/JonasWooh/Kaleido/blob/b62777442ab5146a72dacb32c48677c1bcf19c10/src/renderer/src/mount.tsx#L51) | 和 App 并行 import；playerProbe 在正式构建里裁掉 | 确认 |

## 4. 跨模块主题

### 性能

- **引用全换导致 memo 失效。** 推送过来的是新对象，接收方没有按键复用，于是整组重渲染。涉及：动态的 300 条全量推送、置顶窗 OverlayState、每秒的录像快照、播放器 UI 广播、`promoteRoom` 的依赖、FocusNavigation 的 contexts。可以做一个共用的「按 id 复用旧对象加 revision」小工具，一次解决几处。
- **高刷屏下按显示器刷新率驱动的工作没有限频。** 置顶窗拖动时 360Hz 发 IPC 和 setBounds；回看暂停时进度条的 rAF 一直在跑。这和「1% low」的测量目标相冲突。
- **请求和写盘量偏大。** 收藏页每 60 秒逐个签名查询；计数刷新每 0.7 秒一次，并且每次都整份写 dynamics.json；录像开始时重复查房；风险词典每次都克隆。批量查房共用 10 分钟冷却，任何一处触发风控都会波及录像、预约和开播检测。
- **启动关键路径上有可省的串行步骤。** `prepareRecords` 的同步 I/O 和跨盘复制、mount 时的两段串行 import。
- **已知未改：** 视频字节经过主进程转发（性能审查 C1）。

### 运行逻辑

- **同一事实多份状态，没有单一来源。** 包括：登录（主进程、界面、置顶窗）、窗口全屏（聚焦、监控室）、播放名额（主进程按 playing，界面按房间栏顺序）、房间集合（刷新后）、「共用」的画面高度和延迟、设置项的四处定义、账号重置清单。
- **用中文字符串判断错误类型。** 「未开播／不支持」决定播放器是否重试，「可能已送达」决定是否重发，未知流格式的处理也一样。建议统一用结构化的 `kind` 或错误类，改文案时就不会悄悄改掉行为。
- **对象覆盖方向写反。** `Object.assign(info, conn.info)` 让旧值覆盖新值。
- **只依赖批量查房这一个来源。** 录像下播、自动录像、开播检测都只看它，冷却期间全部静默失效。其实 playInfo 已经知道「未开播」，可以作为第二来源。
- **文档和代码漂移较多。** 见第 5 节。

### 交互设计

- **失败不提示。** 动态检查失败、录像开播检测失效、置顶窗断线、装饰素材缺失、更新提醒丢失、下载失败只存在组件状态里。
- **不可逆或破坏性操作的确认不一致。** 缩短保留期限、退出登录、在工具面板里清空、覆盖布局、单画面模式都没有确认；而删除布局、付款锁、单房间清空有确认。通知最多 3 条，又会挤掉「仍然关闭」这类确认。
- **「可能已送达」之后的路径。** 输入框会把原文放回去，+1 不认冷却，独轮车顶栏能一键继续，独轮车失败文案不分是否真的提交过。
- **用户的输入容易丢。** 评论草稿、设置框草稿、付款结果页（不能返回修改）、风险词典编辑器（外部更新会覆盖）。
- **提示和实际行为不符。** 预约 SC 的通知、预约弹幕的长度上限、「每 2 分钟」说明卡、预约按钮提示漏写触发方式、快捷键注册失败时的解锁提示、置顶窗上限超出时显示「画面加载中」。
- **键盘和读屏。** 评论页焦点循环算进了 inert 元素，SC 详情不能用 Esc 关，「回到最新」后焦点丢失，单选组方向键直接改模式，高对比度模式下控件状态不可见，浅色主题语义色对比度不足。

### 健壮性

- **写盘。** 仓库已有 atomicWrite，但 cookies、风险词典、小窗位置、code-bundle 状态文件没有用。settings.json 和风险词典解析失败时都会静默改用默认值，下次保存就覆盖原文件。
- **极端生命周期。** 启动装配抛错、Windows 关机或注销、退出保存期间再次启动、置顶窗页面崩溃、渲染层没有错误边界。
- **失败一次就永久停止。** 补索引和补统计、启动时的登录检查、恢复房间、播放器慢速重试用完之后。
- **防御面。** 子窗口的 API 是黑名单不是白名单，CSP 缺 `base-uri`，没有设 fuses，私钥明文，全速开关用的 PowerShell 写法容易被安全软件误报。都属于纵深防御，目前没有已知的利用路径。
- **可诊断性。** 渲染进程的报错不进日志，主进程没有 sourcemap。用户发来的 main.log 很难对应到源码。

### 可维护性与测试

- 测试替身掩盖了真实行为：resized 事件、手抄的 player-runtime handler。
- 门禁的映射有缺口，外层超时预算偏紧。
- 旧版画面已超期；LivePlayer 的大 effect；超分和补帧两套重复的 WebGPU 生命周期。
- 生产构建没有自动冒烟，发布产物是否同源没有核对。

## 5. 已知问题核对

### 已修复，且当前代码与文档说法一致

- 审计 A04：更新自动检查不带 Cookie、24 小时节流、单源成功后 15 分钟复查。
- 性能审查 A8：置顶窗过滤器只编译一次。client-review S01：overlay.json 改为写临时文件再改名（小窗没有跟进，见 3.8）。
- 审计 2026-10-31 的两条 P2：SC 撤回不受类型开关影响，照常转发到置顶窗。
- audit-1.3.0：C01–C04（录像短写、停止、关闭时的竞态）；D01（跨块的礼物连击）；D02–D05（动态提醒、识别主播遇限流停止、账号核对、统计时间表裁剪）；B01（titleUnavailable）；BufferedArchive 的 clear 和 absorb。
- 性能审查 E2：SC 历史卡片不再每秒重渲染。
- client-review R01：TitleTooltip 改为只在指针下的内容真正滚动时处理。
- 性能审查 A7（单一 `room:events` 桥）、S04（窗口隐藏时合并推送）、合批与自身回显立即发出。
- 仍作为有意取舍保留、代码与文档一致的：归档 `synchronous=FULL`（A1）、翻页前先等写盘（C3）、账本写在主线程、风控等待按房间各自计时。

### 仍然存在，或文档与代码已不一致

每条后面是 2026-12-18 核对时的状态。

- **audit-1.3.0 A02** 只修了扫码换号，「登录检查失败后不再重试」这一点仍然存在（3.2）。——2026-12-17 已修（`ac2cd55`）：已保存的登录检查失败时记为未确认，按 5、15、60 秒、之后每 5 分钟重试。
- **audit-1.3.0 B03** 的修复说明是「已经发出的请求只处理实际结果」，但动态的评论和点赞在写成功后仍会因账号变化抛出失败（3.7）。——2026-12-17 已修（`25f3098`）：发出且成功后换号算成功。
- **audit-1.3.0 B04** 主进程侧已修；验收要求的「首次回显晚于错误提示」在渲染层没有落实（3.10）。——2026-12-17 已修（`e1d6548`）：发送前开始听回显，未收到回执时等回显再决定放不放回原文。
- **audit-1.3.0 D03** 只记录了录像与其他功能共用 10 分钟冷却，没有记录冷却期间录像无法判断下播、界面也不提示（3.5）。——2026-12-17 已修（`4982878`）：下播先看取流接口的回答，设置里写「开播检测暂停至 HH:MM」，recording.md 已写明。
- **性能审查 C1**（视频字节经主进程转发）仍未改。——2026-12-18 实测后定为不改（`8c7c430`，见第 7 节 #32）。
- **实体媒体键** 仍待实测。另外新发现播放/暂停键的状态会脱节（3.11）。——状态脱节 2026-12-17 已修（`72eccc1`）；实体键和 Windows 媒体浮窗仍未实测（player.md 写明）。
- **旧版画面** 按 roadmap.md:149、160 应「保留一个版本周期后删除」，至今未删，常规场景仍测旧版。——2026-12-18 已删，场景全部改测新版（`2e536a0`）。
- **生产构建不在默认检查流程中**（automation-and-runtime.md:30），发布记录里仍多次写「未启动打包后的程序」。——仍不在默认检查里；2026-12-17 加了打包后手动跑的 `bun run release smoke`（`43f2052`），1.3.3 打包后第一次运行通过（见 [release-1.3.3.md](release-1.3.3.md)）。
- **文档写的行为与代码不符：**
  - roadmap.md:1196、1654 写自动检查更新默认关、提示 12 秒；代码是默认开、6 秒。——用户 2026-12-18 定为保持默认开，roadmap 同日改正。
  - roadmap.md:1065 写同盘迁移用改名；代码一律复制。——文档已改正（`9817d75`）。
  - reading.md:52 写「切换期间不会多存或漏存」；实际会丢消息。——2026-12-17 已修，切换期间的消息先放一边，文档同步改正（`9817d75`）。
  - recording.md:48 写未知流格式会直接报错；实际一直重试。recording.md:70 写丢段时「跳过」；实际会另起文件。recording.md:163 写「旧索引最多保留 2 小时」；手动停止且房间未打开时不成立。——2026-12-17 已修（`79b64c3`）：未知格式连续满 1 分钟才停下；丢段另起文件已写明；无人告知下播的从停止起 2 小时后丢弃。
  - player.md:144、187 写被遮蔽时释放增强资源；新版画面下不会发生。player.md:116 的置顶窗、小窗优先级说法与行为相反。——2026-12-17 已修，文档同步改正：新版画面被强模态盖住时停超分补帧（`d40e97b`）；置顶窗和小窗之间后开的拿到画面，点「小窗播放」时置顶窗只在这次打开期间让出（`131a327`）。
  - reservations.md:35、60 写设置时检查禁言和账号上限；实际只检查登录。revenue.md:123 写 800ms 后预读数据；实际只预加载代码。——文档已改正（`038220e`、`8d5b218`）。
  - interaction.md:8（关闭都不询问）和 auto-send.md:15（从列表关闭会提示）互相矛盾；直播列表卡片的关闭按钮实际也漏了询问。——2026-12-17 已修，卡片关闭按钮也先提示，两处文档一致（`f8160a6`）。
  - layouts.md:7 写的「当前方案」判断条件比代码宽松。——文档已改正（`f8160a6`）。
  - onboarding.md:28 没写在监控室里重看引导的情况。——2026-12-17 已修，重看时先离开监控室，文档已写明（`f8160a6`）。
  - overlay.md:23 只写了支持单个表情图，没说明内嵌表情会显示成文字。——2026-12-17 已修，文字里的表情画成图片（`131a327`）。
  - settings-transfer.md 的「不包含」清单漏了 5 个新设置项。——文档已改正（`0bf93e2`）。
  - community.md:85 只写了「下一轮照常重试」，没说明界面不显示失败。——2026-12-17 已修，状态行写「检查失败 hh:mm：原因」（`c1d8da4`）。

## 6. 未覆盖与限制

本次是静态读码加复核，**没有运行应用，也没有实测性能**。实际执行过的只有：
- live-stitch、stream、live-tap、stream-readiness 四组 124 个测试，全部通过。
- 样式相关 5 个测试共 43 项，全部通过。
- typecheck。
- 两个临时测试：证实了房间信息被覆盖、写盘失败连带读路径失败。
- 汇总后补做一次屏幕外 Electron 实测：`setBounds` 不触发 `resized`，置顶窗尺寸不保存一条成立。
- 统计 %TEMP% 里残留的临时目录。

以下各项需要实测才能定性或定量：

- **Windows 窗口行为：**
  - 最大化窗口启动时是否闪一帧普通尺寸。
  - 最小化状态下关闭确认框是否可见。
  - 关机或注销时 before-quit 是否触发，以及丢失的量。
- **网络和 B 站行为：**
  - HLS 签名地址的有效期。
  - 重复 LIVE 推送的频率。
  - 「收到 welcome 后立即被断开」是否真的出现。
  - 加密、锁定房间的 play info 返回什么。
  - 登录态下评论分页中间页是否会不满一页。
- **性能，需按 A/B 交替测，并核对 userIdle：**
  - 动态抽屉整页重渲染的帧影响。
  - 置顶窗 360Hz 拖动时的 IPC 和合成开销。
  - 子窗口样式镜像是否闪烁。
  - 方案 B 播放器 UI 广播的开销随路数增长的情况。
  - 回看暂停时 rAF 的功耗。
  - 60 秒地址缓存对起播首帧的影响。
  - FTS 搜索把房间过滤放进 SQL 后的提速。
  - 主进程视频转发对事件循环 p95/p99 的影响。——2026-12-18 用本地推流测过（`8c7c430`）；真实直播间未测。
- **存储：**
  - 跨盘迁移 GB 级记录的实际耗时。
  - 离线 SMB 路径同步 I/O 的阻塞时长。
  - 磁盘满时 SQLite 读路径的实际表现。
- **系统集成：**
  - 媒体键暂停是否会暂停同页的所有 `<video>`。
  - 全速开关的 PowerShell 写法是否被 Defender ASR 或第三方安全软件拦截。
  - 高对比度主题下控件的实际显示效果。
- **对比度：** 数值是按 token 计算的，没有在真实渲染的截图上测量。
- **打包产物：** fuses、hidden sourcemap 和打包冒烟都需要在完整安装包上验证。其中 fuses 会改变 runtime id，需要先征得用户同意。——1.3.3 打包时已核对源码映射不进包，打包冒烟第一次运行通过；fuses 仍未做（见第 7 节 #124）。
## 7. 修复进度（2026-12-17）

三批共处理 178 条：高危 3 条、中危 46 条全部修复；低危 135 条里 129 条进了第三批，1 条已定不改（#3），5 条暂缓（其中 3 条 2026-12-18 已处理，见下）。每个包都经过「研判修复 → 独立复核 → 处理复核意见、`bun run test:changed` 全部通过 → 提交」。每条做了什么、取舍和没验证到的，写在 [设计记录](roadmap-history.md) 2026-12-17 的各节里。

### 高危（3 条，`c9acbd9`）

Alt+W 死循环、置顶窗拖角尺寸不保存、短号房间不自动录像，都已修复并加测试。

### 中危（46 条，12 个提交）

| 范围 | 提交 |
| --- | --- |
| 账号状态统一 | `ac2cd55` |
| 房间连接 | `c6319f0` |
| 主进程收尾 | `6f532ea` |
| 本地记录 | `e16262e` |
| 录像 | `4982878` |
| 付款与预约 | `038220e` |
| 发送可靠性 | `e1d6548` |
| 收藏动态 | `c1d8da4` |
| 通知与设置框 | `131a5cd` |
| 播放器 | `72eccc1` |
| 监控室与聚焦 | `ccd0a35` |
| 样式与检查 | `36f3430` |

### 低危（129 条，15 个提交）

| 范围 | 提交 | 修复 | 部分 | 已由前面修好 | 不改 |
| --- | --- | --- | --- | --- | --- |
| 主进程外壳 | `0bf93e2` | 8 | | | 1 |
| IPC 来源校验与 CSP | `eac977b` | 3 | | | |
| B 站连接 | `5c08f58` | 6 | | | 1 |
| 本地记录与账本 | `9817d75` | 6 | 1 | | |
| 取流与代理 | `f9ff876` | 7 | 1 | | |
| 录像 | `79b64c3` | 9 | 1 | | |
| 付款与自动化 | `8d5b218` | 6 | 1 | | |
| 收藏动态与评论 | `25f3098` | 7 | 1 | | |
| 置顶窗与小窗 | `131a327` | 9 | | 2 | |
| 主界面外壳 | `f8160a6` | 11 | 1 | 2 | |
| 监控室与聚焦 | `bb42e80` | 9 | | 1 | |
| 消息栏 | `13130fc` | 11 | | | |
| 播放器 | `d40e97b` | 6 | 2 | | |
| 样式与文字 | `d073882` | 7 | 1 | | |
| 工具链 | `43f2052` | 6 | 2 | | |
| 合计 | | 111 | 11 | 5 | 2 |

**不改的 2 条**

- #6 启动时记录文件夹在离线网络盘上会卡住：改成异步要重排约 700 行启动装配，或用超时把慢醒的盘误判成离线、把记录分到另一个文件。只加了一条：准备记录超过 1 秒写日志。
- #17 refresh_token 续期：要走 B 站网页端没有公开文档的多步写操作，任何一步对不上都可能把正在用的登录作废。运行中失效已由 `ac2cd55` 察觉并提示，重新扫码即可。

**部分处理的 11 条**（做了的和没做的原因都在 roadmap）

- #23 导出：退出不再等导出、不再误报「消息可能丢失」；进度和取消没做（要新 IPC 和按请求中止）。
- #34 取流代理里只给测试用的分支：删掉生产走不到的那条；另两条单元测试和对照实验要用，留着并写明。
- #36 HLS 缺段开新文件：行为保留（回看和重定时依赖它），文档改成实际做法。
- #51 文档与代码不一致：revenue.md 已改，reservations.md 那半条中危批次已改。
- #52 计数刷新：间隔放慢、不再清掉退避；风控时仍暂停整个动态监控（B 站风控按账号和 IP 算）。
- #80 App.tsx 编排过多：栈的 -1 隐患已修，监控室列表规则拆成纯函数加单测；不拆 App.tsx。
- #93 LivePlayer 连接逻辑：失败处理拆成纯函数加单测，修了 lease 被收回时的重复清理；五种数据源不拆。
- #99 超分和补帧重复代码：补帧加超分出错时先降超分已修；不合并两条 WebGPU 管线。
- #113 文字豁免：50 条措辞豁免改掉 49 条；43 条字数豁免要逐条和你商量改法；加了只减不增的计数检查。
- #119 打包冒烟：新增 `bun run release smoke`，1.3.3 打包后第一次运行通过；仍不在默认检查里。
- #125 类型检查：发布脚本已纳入；测试文件要等装 `@types/bun`。

**已由前面修好的 5 条**：#66、#132（置顶窗换号，`ac2cd55`）、#100（监控室名额顺序，`ccd0a35`）、#131、#134（换号检查与统一重置，`ac2cd55`）。

**已定的 1 条**：#3 自动检查更新默认开，用户 2026-12-18 决定保持；roadmap 已改为默认开。

### 暂缓后处理的 3 条（2026-12-18）

| 条目 | 结果 | 提交 |
| --- | --- | --- |
| #30 删除旧版画面 | 已删。player、round、desktop 等场景先改测新版画面，再删原生视图、#player 和 #popout 页、「使用旧版画面」开关；之前选了旧版的安装启动时清掉开关，直接用新版 | `2e536a0` |
| #121 签名私钥明文存放 | 已定不做。做过 DPAPI 加密工具，用户同日决定撤回：私钥不在同步目录，单有私钥推不了更新，加密反而给换电脑和 Mac 发布线签名添麻烦。保留离线备份即可 | `fb60a83`，已撤回 |
| #32 视频经主进程转发 | 先量后定，不改。8 路 8 Mb/s 加录像时主线程占一个核的 10–14%，两层包装合计不到 0.6%；合并一层和换 `net.fetch` 都没有可测的收益，`net.fetch` 第 7 路起播失败 | `8c7c430` |

### 先不动的 2 条

| 条目 | 原因 |
| --- | --- |
| #7 更新状态文件不 fsync | 改 `boot.ts`，会让所有安装都要重装；等下次换 Electron 时一起做 |
| #124 Electron fuses | 同上，改运行时 |

### 之后另修

- 弹幕气泡行尾（审查之外，用户反馈）：时间只占自己的宽度，悬停按钮浮在时间左侧，表情包时间在右下。
