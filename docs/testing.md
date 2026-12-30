# 本地测试

**只改文档和文档图片，校对内容和链接即可。日常代码改动只跑一次 `bun run test:changed`。** 推送钩子会核对结果。以下命令按需选用，无需从上到下逐条运行。

```sh
bun run test:changed  # 日常开发，自动选择检查
bun run test:changed -- --plan  # 查看检查清单和触发文件，不运行、不改报告
bun run test          # 全部类型检查 + 逻辑测试，无窗口
bun run test:all      # 类型检查 + 全部逻辑测试 + 全部后台集成
bun run dev          # 开发模式手动体验
```

`rooms` 还检查底部空隙和滚动条上的滚轮方向、边界和修饰键。`interaction` 验证 SC 详情的内部点击、直接切换、重复点击和外部收起。

## 按改动检查

`test:changed` 从当前分支与 `origin/main` 的共同祖先算起，包含暂存、未暂存和未跟踪的文件。多类改动合并检查，同一测试文件和场景各跑一次。检查和预览共用[运行脚本](../tests/run-tests.cjs)、[检查范围](../tests/support/changes.cjs)和[集成场景](../tests/support/suites.cjs)。

| 改动 | 自动检查 |
| --- | --- |
| 无改动，或只改 `README.md`、`AGENTS.md`、`docs/` 下的 Markdown 和文档图片 | 跳过，保留上一次检查报告 |
| `package.json` 只改版本号，可同时改文档 | `bun run release version` 核对 README 徽章、当前版本和发行记录 |
| 只改 `tests/*.test.ts` | 运行改到的测试文件，删除测试文件时跑完整快速检查 |
| 后台场景、已知的专用辅助脚本或测试样本 | 只跑用到它的场景和逻辑测试。例如动态 JSON 样本跑 `dynamics.test.ts`，`wall-send-integration.cjs` 跑 `player` |
| 界面 CSS | 样式、配色、界面文字共 5 个测试文件，另跑两组悬停检查。看图层专用的 `viewer.css` 由 `dynamics` 检查悬停 |
| `src/renderer/src/` 下的普通 TS 或 TSX | 只检查 `tsconfig.web.json` 的类型，跑渲染层相关逻辑、样式、文字、IPC 检查和对应场景 |
| 主进程、preload、共享代码、类型声明、依赖、公共测试工具、删除代码或未识别的路径 | 完整快速检查，按文件加跑相关场景 |

完整快速检查包括三个 TypeScript 项目和所有逻辑测试。渲染层改动用 [Bun 扫描测试依赖](../tests/support/renderer-tests.cjs)，选择直接或间接导入改动文件的测试。扫描失败时回到完整快速检查。直接读源码的样式、文字、配色和 IPC 测试固定保留。新增通过文件读取或动态拼接路径检查界面的测试时，记得在[检查范围](../tests/support/changes.cjs)里登记。逻辑测试按文件分给 4 个进程，集成场景按顺序运行。发布前的 `test:all` 始终完整执行。

常规组件跑 `fit` 和 `hover`。新手引导、关注卡片分别跑能打开它们的 `shell`、`egg`。动态详情、回复表情和看图层跑 `dynamics`，其中包含四套配色的悬停检查。聚焦分隔条跑 `hover` 和 `interaction`，后者会拖动和重置分隔条。播放器控制条跑 `hoverplayer` 和 `seek`，进度条单独跑 `seek`。FLV、HLS 回看分别由相关录制和播放逻辑触发，共用路径跑两组。

主进程入口、preload、`shared/ipc.ts`、设置和数据 IPC 跑 `startup`（只有它走真实入口，其他场景的 IPC 由 [app.cjs](../tests/support/app.cjs) 接）。`shared/ipcAccess.ts`（置顶窗能用哪些接口）另跑 `rooms`、`player`、`hoverplayer`、`overlay`、`shift`：这些场景用真实 preload 打开主界面和置顶窗。集成构建编译的主进程模块（`suites.cjs` 的 `INTEGRATION_MODULES`）按用到它的场景选：归档、账本、过滤 Worker 跑 `storage`，账本另跑 `payment`，独轮车和过滤跑 `chat`，置顶窗跑 `rooms`、`player`、`overlay`，小窗跑 `player`。渲染层的 `.ts` 按功能选：消息列表跑 `history`，房间与直播列表跑 `rooms`，监控室和聚焦跑 `player`，导入导出跑 `preferences`。`src/` 下没被任何规则选中的文件至少跑 `startup`（2026-12-17 起；原来主进程核心、preload 和渲染层 `.ts` 改了不跑任何场景）。`tests/changed-suites.test.ts` 检查每个已跟踪的 `src/` 文件都有场景。

每个场景在集成进程里有自己的时限（`suites.cjs` 的 `limitFor`：设计巡检 240 秒，`player` 120 秒，回看各场景 90 秒（倍速另加暂停与追赶用时），其他 45 秒）。`run-tests.cjs` 给整个集成进程的时限是各场景时限之和乘重复次数，再加 30 秒启动；超时时连同子进程一起结束，并写明停在哪个场景。

`bun install` 会启用[推送钩子](../.githooks/pre-push)（已设其他钩子目录时不动）。已有分支只比较远端原提交与本次推送的提交。新分支或本机缺少远端原提交时，从与 `origin/main` 的共同祖先算起。纯文档推送直接跳过。工作区另有代码改动时，钩子用临时目录检查实际推送的提交，共用本机已装的依赖，日志保存在 `test-results/checks/push-<提交号>/`。

手动运行有任务时始终重新检查。若最近一份 `test-results/checks/latest.json` 是 30 分钟内通过的 `test:changed`，且比较基线、代码内容、检查计划、运行时和依赖清单一致，推送时可复用结果。检查后补文档，无论是否提交，都不会让相同的代码重测。版本号检查依赖 README 和发行记录，必须重新核对。推送包含 `package.json` 且工作区另有文档改动时仍隔离检查。设置了 `KALEIDO_*` 参数时不复用。

后台集成只生成 `test-results/integration/` 测试构建，不生成生产版本或安装包。使用临时资料、隐藏窗口、模拟 B 站接口和本地真实解码视频；禁止显示窗口、抢焦点和访问真实账号。真实入口另起一个隔离 Electron 子进程，检查启动接线、IPC 注册、重载及退出落盘；这不等同于在真实桌面验证第二个实例的激活行为。

## 离屏检查

临时测量和截图用 `node tests/support/page-probe.cjs test-results/cases.json test-results/results.json`，两份文件放在已有目录里。Node 等待隐藏的 Electron 子进程退出，标准输出和错误直接写入 `results.json.log`，每次使用独立的临时资料目录。直接从 PowerShell 启动 Electron 时，终端可能先退出，脚本再写日志会触发 `EPIPE` 弹窗。

输入是本地测试用例数组，按顺序返回页面表达式的值或异常信息。可选的 `hover` 强制匹配元素进入悬停状态，`zoom` 指定缩放倍数，`capture` 是结果目录下的 PNG 文件名。有用例失败时命令返回非零状态。示例输入如下。

```json
[{"html":"<button>进入直播间</button>","code":"document.querySelector('button').offsetWidth","hover":"button","zoom":1.25,"capture":"button.png"}]
```

## 多房间恢复与播放保护

| 场景 | 验收方式 |
| --- | --- |
| `startup` | 在真实主进程和本地接口中断开查房请求，重载后读回更早的记录。联网校正标题和开播状态，核对连接数、预约、模拟订单和 SC 去重。 |
| `interaction` | 分别让一个房间栏和聚焦直播导航渲染失败。核对另一栏仍能接收和模拟发送，重试不重新进房，草稿保留。 |
| `player` | 进入监控室前从小窗打开单画面确认，进入后检查小窗和聚焦菜单的鼠标、键盘操作及各路声音。退出后重新选择。 |
| `preferences` | 用快捷键从监控室打开设置，导入含单画面的偏好文件。取消勾选「播放偏好」后其他分组仍可导入。 |

### 日常观看回归

- `interaction` 检查房内搜索、设置定位与未保存草稿。`rooms` 检查关闭动画尚未结束时立即重开，确认不会打开更早关闭的房间，`player` 检查分栏高度隔离、长按独听、小窗失焦后的收听恢复、静音恢复和模拟 Mac 系统暂停及播放器原生暂停。`seek` 在两小时录像上核对粗调、微调和取消。
- Mac 实机另验拔插耳机、蓝牙摘戴和手动切换输出。直播应保持拉流，手动暂停后不应自启。开启「直播响应系统暂停键」再试系统播放和暂停。动效用正常和减少动态效果两种设置，快速反向开关菜单，检查切页、弹窗、抽屉和进出聚焦时的衔接。

## 定向检查与稳定性复测

```sh
bun run test:integration -- --suite=chat,player
bun run test:integration -- --suite=chat,player --repeat=20
bun run test:all -- --suite=shell # 类型/逻辑检查加指定场景；不等于默认全部后台场景
```

一次命令只编译一次、启动一次后台 Electron 和 Vite。重复运行时，每个场景使用新的资料文件和清空后的测试浏览器存储；UI 场景不依赖前一个场景的房间、设置或弹幕。失败立即停止，**不重跑整个场景，也不重试发送或付款**。

| 场景 | 核心检查 |
| --- | --- |
| `storage` | Electron SQLite 历史、账本、Worker、加密失败策略与存取 |
| `startup` | 实际主进程入口、登录前引导、IPC、设置持久化、更新通知的版本、静音和点击回调、重载和退出。测试拦截系统通知，不在桌面弹出 |
| `egg` | 关注卡片、磁盘占用和设置里的更新操作。模拟从 1.3.9 发现 1.3.12，检查旧提醒记录、离线缓存、全屏、推迟后重载、后续新版和下载待重启 |
| `shell` | React 加载前骨架、图标体积、登录后引导、懒加载失败恢复 |
| `chat` | 独轮车与过滤 Worker、延迟配置下打开表情、横向滚轮、发送回显、旧回显隔离、发送历史与反馈消隐；输入区折叠、选区/草稿、逐房间记忆、快捷键、同排把手和窄栏命中 |
| `history` | 阅读锚点（列表顶部「加载更早记录」）、关闭归档时从内存分页、冻结窗口、未读、迟到历史页、「本地记录工具 → 管理」清空且保留实时消息、搜索与分页隔离；回到最新（逐帧滑动不被途中的新消息吸到底、滑动中向上滚轮停住、减少动态效果时直接跳）、[弹幕上移](../tests/timeline-visibility-integration.cjs)只移动邻近组、跨批连续且不撑高滚动范围，刷屏、主题揭开和减少动态效果时跳过上移，入场和连击动画跨批播放；本地记录的标记（[history-marks-integration.cjs](../tests/history-marks-integration.cjs)：分界的文字、每一场和零点处的分隔线、左侧竖线、列表顶部「正在看本地记录」的提示随滚动更新且不占位置、回到最新后消失；`KALEIDO_UI_SHOTS` 下存 `history-reading`、`history-gaps`、`history-gaps-other-theme`、`history-boundary`） |
| `follow` | 跟随与暂停，全部用真实鼠标和键盘输入（[scroll-follow-integration.cjs](../tests/scroll-follow-integration.cjs)）：关闭浏览器滚动锚定后从聚焦栏底部上翻 18 像素，再连续上翻 12 次，每次 400 像素，逐次核对跨过多组换行弹幕时的位移。短列表历史为空时上滑不留下冻结；在列表里点一下让抽屉收起不暂停；停在冻结窗口末尾继续滚轮或按 End 恢复；没挪动列表的上滑自动交还；晚到的图片撑高最后一行仍贴底；首块整块移出（紧跟点击或向下滚轮）不暂停；在底部持续往下滚同时来消息不暂停；按住滚动条超过 2 秒再慢慢拖到底恢复；跟随时被脚本上移（代表浏览器自己挪动列表）放回最新；点「回到最新」后持续来消息，0.38 秒起每帧都在最新一条且按钮不再出现；125% 缩放、画面高度随栏宽变化时用鼠标慢慢拖栏宽（确认出现过 1 个物理像素的位移）不暂停。位移分类、末尾判定和滑动步长另有 `tests/follow-scroll.test.ts` |
| `fit` | 菜单和面板放得下（[text-fit-integration.cjs](../tests/text-fit-integration.cjs)，检查器 [support/fit.cjs](../tests/support/fit.cjs)）：125% 缩放（`setZoomFactor(1.25)` 模拟）下 1050、720、480 px 三种窗口，打开工具菜单、本地记录工具每个页签（长房间名、长热词、六位数金额、确认清空）、顶栏及其播放模式和布局菜单（480 px 低于应用最小宽度，顶栏不查）、消费账本、设置每个分类（宽、窄两种排法）、弹幕右键菜单、表情面板、礼物与 SC 面板、直播列表；断言没有元素内容比自己宽、没有文字被会裁切的祖先切掉或伸出窗口、下拉框选中项和输入框提示放得下、开关与图标不压标签，「…」截断须有完整文字提示（表情包分组条是横向滚动，除外）。量之前把入场动画直接结束。`KALEIDO_FIT_SHOTS=<文件夹>` 另存每个状态的窗口截图，`KALEIDO_FIT_THEME=dark` 换深色 |
| `hover` | 鼠标悬停时的样子（[integration/hover.cjs](../tests/integration/hover.cjs)，检查器 [support/hover.cjs](../tests/support/hover.cjs)）：主界面、输入区的常用语、表情、预约弹幕和独轮车、礼物与 SC 面板、预约列表、右键菜单、用户资料、本场排行、顶栏的工具、布局（含重命名和删除确认）和播放模式菜单、保存布局后的通知、设置每一页、本地记录工具每个页签、账本、直播列表三种模式、粉丝牌、动态、监控室、聚焦模式，各在深色和三套浅色配色下量一遍。每个能点的东西先量平时的样子，再用调试接口给它们加上 `:hover`（`CSS.forcePseudoState`，不动鼠标）量一次；断言平时和悬停后文字和图标对它自己底色的对比度都不低于 3:1、带颜色的底色不变灰、淡色的选中底不变灰、底色不融进背景、实心的底色不变成透明的。平时的下限是 2026-12-19 加的：此前只判断「悬停后比平时差」，平时就看不清的一直通过。对比度把各层的透明度算在内（2026-12-20 起）；禁用的控件也量，下限 1.5:1。确实要留的例外写在检查器的 `FAINT_AT_REST`（深色配色主按钮的白字）、`DATA_COLOURED`（粉丝牌等级，颜色来自 B 站）和 `FAINT_PIECES`（金额前故意半透明的「¥」）里，各带理由；新出现的问题要修控件或先问用户，不往里加。消息行量五种：别人的、自己的、自己带浅色和深色自定义气泡的、带气泡色的；列表里另有三档大航海、房管、上舰卡片和一条时间快用完的 SC。聚焦模式里还用真实的鼠标移动核对左缘感应条不盖住它下方的控件。一个界面上一个能量的都没有也算失败。同一趟里还量两样和悬停无关的东西，因为只有这里把每个界面都打开了：按钮、输入框、下拉框、页签和标签的实际高度是 22、26、30、36、48 之一，图标画出来的线不超过 1.5 px，看得见的文字算出来的字重只有 400 和 600（[界面刻度](ui-scale.md)）。`KALEIDO_HOVER_SHOTS=<文件夹>` 另存每个界面在每套配色下所有按钮都处在悬停状态的截图，`KALEIDO_HOVER_NOTES=1` 列出悬停时没有任何变化的控件（多数是已经选中的页签）。`KALEIDO_SURFACE_PROBE=<文件>` 借这趟巡回做一次性的排查：文件导出一个函数，在每个界面上带着它的选择器在页面里运行并返回若干行文字，结束时去重打印，不做断言 |
| `hoverplayer` | 压在画面上的控件悬停时的样子（[integration/hover-player.cjs](../tests/integration/hover-player.cjs)，同一个检查器）：真实解码的画面下，房间栏里、聚焦模式里和监控室里的控制条（含控制条里的发弹幕输入框；房间 201 带一分钟录像，所以有「后退 10 秒」；`KALEIDO_UI_SHOTS` 下存 `hover-player-shift-back.png`），监控室格子上的按钮，以及格子的发弹幕卡片。它们在哪套配色下都是白色压在深色遮罩上。控制条打开的「更多」菜单和音量面板各量一次：它们跟主题取色，控制条的白色图标和画面上的品牌强调色不能漏进去。「更多」里展开的播放诊断、手动停下的画面（提示和「播放」）也各量一次（2026-12-19 起；这两处的按钮只在这些状态下出现，高度此前没量过） |
| `overlay` | 新版画面下带画面的置顶弹幕窗（[integration/overlay.cjs](../tests/integration/overlay.cjs)）：上限设为 1 路、201 在播时给 202 开栏内画面和带画面的置顶窗，检查置顶窗写明「已播放 1 路…」并有「播放」而不是「画面加载中…」，主进程的状态带原因，栏位也写原因和「播放」而不是「正在置顶弹幕窗播放」；仍在上限时点置顶窗的「播放」，主界面重试一次后照样被拒；暂停 201 后再点，画面在置顶窗播放、原因消失、栏位回到「正在置顶弹幕窗播放」。改 `player-view.ts`、`player-dom.ts`、`overlay.ts`、`PlayerSurfaceRemote.tsx`、`PlayerSurfaceInDom.tsx`、`DomPlayers.tsx`、`playerRegistry.ts` 时加跑 |
| `rooms` | 布局释放缓存、合并、高亮与屏蔽撤销、礼物提示（含每个房间自己的开关）、单个房间的保存开关（只有图标、点亮与熄灭、不影响总开关、工具小圆点）、贡献值缺失、抽奖提示、本场排行折叠面板收起、置顶窗即时清屏及原生缩放；房间切换条 10% 边界与光圈结束不重播入场 |
| `recent` | 最近提醒空态、长昵称、离线汇总、下播、窄窗、四套配色、单条动态详情与键盘返回、打开房间。 |
| `dynamics` | 收藏动态：关闭时的说明卡与开启、顶栏动态按钮的未读角标与 `Alt+D` 开关、标签数字与滑动底色、单行正文不出现「展开」、提示条在开播提醒角落及「查看」打开标签、列表顶部停留 1.5 秒标记已读且分隔线不动、按人与按类型筛选、按人补读请求、新卡片只播一次入场且重开不重播、加载更早、作者直播时进入直播间并关闭抽屉、直播推荐封面（含转发的）是按钮且在应用里开栏、暂停提示、收藏铃铛开关与设置 → 提醒保存；点赞立即生效且只发一次、评论页打开时下层不可操作、置顶与表情、展开回复、切换最新、评论点赞、回复与发评论、表情面板（插入到光标处、锁定不可选、颜文字、最近使用、`Esc` 只关面板、新评论里的表情显示成图片、UP 的充电表情按作者 UID 请求并排在第二组、锁定的提示解锁条件、打开面板不带刷新参数而点刷新时表情包和充电表情都带、充电到期后「最近使用」里的同一个充电表情锁着、UP 不再列出后不在「最近使用」里显示）、正文表情显示成图片、屏幕上的卡片请求刷新计数、打开标签时补查和「正在检查…」、评论图片的看图层（打开即适应窗口、滚轮只在图片上缩放、放大后拖动移动且拖动结束不关闭、比例按钮复原、翻页、点图片外关闭且不退出评论页）、看图层和评论页的按钮在四套配色下悬停时仍看得清（检查器见 `hover`）、`Esc` 返回并归还焦点。主进程为本地夹具，不访问 B 站 |
| `interaction` | 持续来消息时的提示气泡与右键菜单、发送全程消息列表高度不变、+1 不重写消息行、Esc 关闭顺序与模态对话框、设置有未保存的修改时 Esc 和点遮罩原位询问（有无最近点击两种 Esc 都覆盖）、聚焦模式的 Alt+数字、用链接重开已开房间、调宽后新开房间不位移、SC 金额条的合成层动画、休眠栏按序补齐、顶栏打字和别的房间的状态推送不渲染其他房间栏、窗口不可见时合并通知（音量滑块跟手 2026-12-18 起在 `player` 里用真实画面测） |
| `payment` | 报价不付款、模拟订单只提交一次、付款时阻止关房、输入区折叠不影响提交和结果面板、账本、预约取消、官方购买跳转 |
| `preferences` | 导出排除敏感资料、预览/取消、导入前备份、恢复、损坏记录处理 |
| `sleep` | 两路真实解码、一个等待格，一路独立录像。检查设置、取消、改时、跨窗口冲突、最后一分钟渐弱、到点静音和停止后手动恢复。默认直接推进主进程的检查时刻，另加 `KALEIDO_SLEEP_WALL_CLOCK=1` 实等一分钟，逐秒取音量。 |
| `motion` | 点名运行。在四路本地视频上启用实际过渡，测试快速开合、进出聚焦、导航和监控室切换。另测静止、选择收听和仅改静音属性。设置 `KALEIDO_UI_SHOTS` 输出时序、控件命中位置、按采集时刻编号的录屏帧和窄窗截图。先计时再单独录制。Mac 用 `bun tests/research/video-in-dom.cjs e3 --local --unseen --streams=4 --scenario=motion` 在透明窗口的生产构建上只做计时对照，数据见 E3 的 `motion` 字段。 |
| `favorites` | 100 个收藏，125% 窄窗和聚焦导航，拖动、边缘滚动、Esc、键盘首尾、重载、跨窗口冲突和整理过程的状态请求次数。 |
| `wall` | 5 个开播房间、3 个名额、两路实际写入的录像。选择第 5 个房间替换第 3 个，核对起播失败恢复、再次选择、声音、连接、录像连续性及短格菜单。 |
| `player` | 画面在界面里（[integration/player.cjs](../tests/integration/player.cjs)，2026-12-18 起；原来测旧版画面）。开始前先存上已删除的「使用旧版画面」开关再加载一次，检查开关被清掉、页面照样托管画面。每项看房间唯一的 `<video>`（`.player-source`）是同一个元素、在该显示它的位置（栏、聚焦舞台、监控室格子，或小窗和置顶窗显示时的停放处），连接和 lease 不变，画面在屏幕上且在动（夹具每帧换颜色，画面中心隔 300 毫秒截两次）。关窗被取消时会话保留、刷新重连且音量保留、栏内全屏（舞台是全屏元素，其余页面隐藏）、超分与补帧、模态框停下超分并在关闭后恢复、音量滑块跟手、退出聚焦时的帧是视频的形状并落在栏内画面矩形上、抽屉和设置框下画面照常播放、小窗打开失败（提示 5 秒后消失）和收回失败、小窗里镜像静音而源在停放处继续出声、置顶窗画面（在弹幕页下面、铺满窗口、底色透明度与画面不透明、位置预览/保存/取消；[overlay-video-integration.cjs](../tests/overlay-video-integration.cjs)）、未收听的房间元素静音、播放上限（拒绝时页面里没有播放器）、关房释放会话和 lease、`play()` 卡住时超时恢复；监控室交接/播放上限/每个播放格子显示自己的活画面/细栏打开抽屉/深色下拉列表/声音/键盘/进入聚焦、等分宫格与一大多小的拖动换位和换主画面、`Shift+方向键`、重新排列、名字与控制条随鼠标出现并在静止后淡出、收听按钮是带文字的耳机而音量是喇叭（[wall-order-integration.cjs](../tests/wall-order-integration.cjs)）、进出监控室的过渡（各栏的部分如何命名、画面帧落在画面矩形上、无残留、画面回到各自格子并可见、中途掉头不闪出另一边、减少动画只淡化、退出途中各栏保持休眠且房间切换条不重新展开、落定后各栏分帧补上、只有屏幕上的栏对应的房间单独移动、在画面上按 Alt+W 也能进出；[wall-morph-integration.cjs](../tests/wall-morph-integration.cjs)）、监控室自己的房间列表（移除不动房间栏、只在墙上播放的画面停止、抽屉添加为仅监控室、改动跨进出保留、离开 2 分钟后断开并在进入时重连（测试时钟）、只留最近 200 条、重置、加入房间栏；[wall-list-integration.cjs](../tests/wall-list-integration.cjs)）、监控室格子里发弹幕（窗口顶部空白处停留可展开细栏，指向房间名或按钮、按下鼠标、失焦或经过时不弹；宽的播放格子控制条里的输入框：宽度固定、控制条不变高、鼠标到了才挂载、控制条空余不够时换成按钮、门槛附近不来回换；按钮在控制条里音量后面，没有播放器的格子在左下角，卡片开在按钮上方；`T`／`Alt+N`／`Esc`、输入或等待配置时墙的快捷键不生效，不能发送时仍可用快捷键切换格子、输入中换形态时键盘和字跟过去、发到自己的房间和回显、表情面板不被裁掉且 `Esc` 先关它、草稿和房间栏共用、关掉卡片后键盘回到墙、卡片关掉后发送失败的提示、静止后随控制条淡出；[wall-send-integration.cjs](../tests/wall-send-integration.cjs)）、排序、音量与音频模式（方向键只移动焦点、选单画面先原位确认且切换后焦点回到选中的模式、监控室里单画面不可选）、多路限制、启动失败恢复；拖动的栏盖在邻栏上面且各房间画面留在自己的栏（[reorder-integration.cjs](../tests/reorder-integration.cjs)）、输入区折叠保留播放；监控室自由排布的铺满、拖缝逐帧跟随与单次保存、改窗口大小后画面仍在各自格子、拖格子交换与墙边停靠、`Esc` 取消、键盘调缝与换位（[wall-free-integration.cjs](../tests/wall-free-integration.cjs)） |
| `round` | 本地 MP4 / Range、换片、音频、暂停取消重连、轮播转直播，始终是同一个 `<video>`（画面在界面里） |
| `hls` | [只有 HLS 的直播间](../tests/integration/hls.cjs)使用本地 fMP4 流，1 秒分段、约 4 秒一个关键帧、`#EXT-BILI-AUX` 标 K/N、两条线路。真实 `StreamProxy` 和 hls.js 验证起播、持续解码、缓冲目标、会话复用、仅听声音和暂停释放。模拟在播但流列表为空，检查暂停取消重试、等待期间不访问 CDN、快速重试后自动恢复出帧且不误报媒体错误。 |
| `nopicture` | 只有声音的 FLV（[integration/nopicture.cjs](../tests/integration/nopicture.cjs)，仿照 24904525 的原画：头部标志 4、没有视频标签）：201 同清晰度还有 HLS，检查 FLV 只被请求一次、画面经 HLS 解码并持续出帧、清晰度不变、没有错误提示、诊断里有「没有画面」、暂停再播直接走 HLS、仅听声音仍用 FLV 而回到画面时不再试 FLV；202 只有这条 FLV，检查拒绝一次后播放声音、画面区写明只有声音、声音在走、另一个房间不受影响。`KALEIDO_UI_SHOTS` 下存一张 `sound-only-stream.png` |
| `stall` | 对端不再发数据也不断开（[integration/recovery.cjs](../tests/integration/recovery.cjs)）：真实播放器经真实 `StreamProxy` 播本地 FLV，上游保持连接但停止发送；检查约 8 秒后放弃这条连接、只重连一次、期间显示正在连接而不是错误、画面继续走、旧连接被关闭；之后像「刷新」那样清掉地址并重开画面，取流说直播间已加密，画面显示「直播间已加密」、4 秒内不再取流也不再连接（按类型不重试） |
| `retry` | 对端拒绝连接（同一个文件）：上游断开并对之后的请求一律返回 503；检查三次快速重试后显示带「稍后自动重试」的错误和「重试」按钮，上游恢复并收到联网事件后几秒内自己恢复播放，其间没有多余请求 |
| `shift` | [FLV 回看](../tests/integration/shift.cjs)。本地录制、跨文件播放、暂停后定位、下播和换场、监控室标记，以及两路同时出声时的媒体键交接、系统暂停键停止拉流和播放键连同声音恢复（暂停键之后从控制条播放又暂停过的，播放键不再恢复）。 |
| `shiftlive` | [回到最新](../tests/integration/shiftlive.cjs)从录像连接起播。每条连接的时间戳从约 2 毫秒起，播放器自己的连接晚 1.5 秒应答：点下 0.8 秒内出画面（不经录像要等满 1.5 秒），换到自己的连接时画面里读出的帧号逐帧连续、不停顿，之后停录不影响画面。自己的连接晚 3 秒、点下 0.5 秒后停录时，画面停一阵后接上，不重连。`KALEIDO_SHIFTLIVE_DUMP=<文件>` 另存逐帧记录 |
| `shiftspeed` | [回看倍速](../tests/integration/shiftspeed.cjs)。用 FLV 检查暂停点、倍速切换、进度条、自动和手动回直播。`shiftspeedhls` 用 HLS 做同一组检查，按需单独运行。 |
| `shifthls` | [HLS 回看](../tests/integration/shifthls.cjs)。验证 fMP4 时间戳、连续分段、录制中悬停预览、停录后播完回直播、双向跨格式播放时不跳过首文件。 |
| `shift-preview` | 按需运行的[缩略图对照](../tests/research/shift-preview.cjs)。同画面比较 FLV 与 HLS 的文件读取、出图时间、连续拖动和反向命中，再测换场和文件截短。 |
| `seek` | [进度条](../tests/integration/seek.cjs)。模拟两小时录像、断口、按住和取消、缩略图缓存、延迟响应、窄栏和矮画面；「后退 10 秒」从直播点按、暂停时连按两次、340 px 下只剩箭头。 |
| `mac-audio` | 仅在 Mac 点名运行。至少两个可用输出，按系统设备名与浏览器音频输出匹配，依次切换双路本地无声视频的内建、蓝牙及 USB 输出，检查静音、手动暂停、原生暂停恢复、播放进度与连接数。不改系统默认设备，不记录设备名或标识。不能代替真实耳机插拔与系统路由切换听测。 |
| `tour` | 不在默认场景里，只在点名时运行：设计巡检（[integration/tour.cjs](../tests/integration/tour.cjs)）。`KALEIDO_UI_SHOTS=<文件夹>` 下把主界面、输入区的常用语和表情、预约弹幕与预约 SC 的四种触发方式、独轮车、礼物与 SC、预约列表、右键菜单、用户资料、本场排行、SC 历史、顶栏各菜单、设置每一页（长页分段）、本地记录工具、账本、直播列表三种模式、粉丝牌、动态、四栏和 340 px 最窄栏各存一张 `tour-<名字>.png`，并在 `tour.txt` 里列出每张图上值得看一眼的地方：同一行的控件中线相差超过 1.5 px、按钮文字折成两行、文字被裁掉却没有省略号、顶栏超出窗口、常用语列表盖住自己的按钮。清单是提示不是结论（输入框和它下沿的按钮也会被列出），场景本身不对图片做断言。`KALEIDO_TOUR_THEME=light` 换浅色 |

逻辑测试负责组合、边界、协议解析和竞态枚举；集成检查保留真实 React → preload → 服务和解码路径。颜色或排版检查使用实际 DOM/CSS 断言，常规成功流程不再写无断言截图。必要的透明像素检查统一等待绘制帧；仅对 `UnknownVizError` 最多尝试五次并记录重试，其他错误、空图片及持续失败立即报错。

点击辅助方法在同一 renderer 任务中检查控件可用并点击一次。原生点击先等待布局稳定，再等待真实点击事件；焦点测试先移走旧焦点，防止未处理输入也碰巧通过。反馈和冷却使用聊天场景专用的受控长计时器，保留短动画计时器；明确推进时间验证 2.4 秒确认与 8 秒问题提示，不再在每次回归中实等。

浮窗服务的测试发布回调只通知主界面，浮窗内 UI 和视频视图的更新由正式 `OverlayService` 转发；禁止用“向全部 WebContents 广播”的夹具替代这条路径。拖动画面检查真实像素和同一视频/连接，不把按钮或样式值改变当成播放层已更新。消息开关分别验证列表与飞过模式即时移除，以及在途消息不会重新出现。

## 输出与专项

**控件不被盖住**（[support/cover.cjs](../tests/support/cover.cjs)，2026-12-20）：每个看得见的控件取中心和四个内缩的角，点到的必须是它自己、它里面的元素或它的标签；另查被不接指针的元素画在上面的（看不见却点得中）和被不能滚动的容器或窗口边切掉的。跳过被用户主动打开的浮层遮住的控件、正在移动的控件和禁用的控件。`hover`、`hoverplayer`、`dynamics` 的悬停巡回在每个界面上默认都查。其余场景默认不查：`KALEIDO_COVER=on` 时每个场景每次等待成立、每次点击之前都查，结果在场景结束时一起判；`KALEIDO_COVER=report` 只列不判，`KALEIDO_COVER_LOG=<文件>` 另存每个场景的发现和耗时。没有默认全开，是因为现有界面会报出一批原本如此的情况（通知盖住右下角的按钮等，见[当时的遮挡清单](roadmap-history.md#全场景的清单kaleido_coverreport没有修)），要先逐条定。检查自己的测试在 `tests/test-support.test.ts`，用隐藏的离屏窗口跑真实排版。

悬停检查失败的行会写出原因，例如「is 1.7:1 at rest (div.focus-stage at opacity 0.33)」：哪个元素在什么透明度下把对比度拉低的。巡回在每套配色量之前会把短的进场动画走完，否则隐藏窗口里的时钟几乎不走，会量到动画途中的透明度。

最新结果在 `test-results/checks/latest.json`，后台各场景结果在 `integration.json`，原始输出按阶段写入同目录的 `.log`。失败包含场景名、轮次、堆栈及隔离窗口状态。报告和日志覆盖上次结果，不积累应用包。

实时弹幕窗口对照使用同一个生产模式测试构建，交替测每栏 1000、500、300 条下的节点数、批次更新耗时和退出聚焦后的补齐耗时。运行 `bun tests/research/live-window-ab.cjs`，结果写入 `test-results/live-window/report.json`。窗口离屏，使用模拟消息和软件渲染。

保留时间的基准用 `bun tests/research/run-retention-benchmark.cjs [条数]`（默认 100 万条、40 个房间、均匀分布在 180 天里）：按应用自己的方式写入合成记录，设 90 天期限，量删除一半记录期间翻页、保存和搜索各等多久，再量搜索索引的整理和「压缩记录文件」。结果写入 `test-results/performance-retention/`。加 `--file=<history.sqlite> [--keep=天数]` 改用一份真实记录：先复制到临时目录，原文件只读，只打印条数、大小和耗时，不打印内容。同目录的 `run-totals-benchmark.cjs` 量的是已保存直播间列表的汇总。

同一个脚本加 `--rooms` 改测按房间的期限（一个房间永久保留、一个 30 天、其余 90 天），结果写入 `retention-benchmark-<条数>-rooms.json`。

录像的逻辑测试是 `bun test tests/recorder.test.ts`（合成的 FLV 和分片 MP4、假的直播流与播放列表、临时目录里的真实文件，不发网络请求）。真实直播间上的测量用 `bun tests/research/recording-probe.cjs [--seconds=20] [--rooms=房间号,…] [--hls-only] [--manager-only]`：自己从直播列表里挑当前开播的房间（或用 `--rooms` 指定），量录 1、4、8 路时主进程的 CPU、事件循环延迟和内存，对比原样拷贝与整理后的文件、两种写盘方式，读回每个文件的结构，并在隐藏的离屏页面里实际播放（FLV 用应用自己的解析库，MP4 由浏览器直接播）。`--hls-only` 只测同一批房间的 HLS 地址，`--manager-only` 只跑完整流程（自动列表发现开播、手动开始、全部停止）。它只发 GET 请求（直播列表、播放地址、房间状态和直播流本身），会用本机已保存的登录信息取原画；录下的文件在临时目录里，结束后删除。结果写入 `test-results/recording/report.json`。

服务器近期消息的只读探针是 `bun tests/research/recent-messages-probe.cjs [房间号 …]`：对比登录与未登录时「近期弹幕」接口返回的条数、字段和时间跨度，只打印数量和字段名，不打印昵称和内容，结果写入 `test-results/recent-messages/report.json`。这两个探针读登录信息的办法是把数据目录里的 `Local State`（解密钥匙，本身受当前 Windows 用户保护）复制到临时配置里，不往真实数据目录写任何东西。 另有两个同样只读的探针：`bun tests/research/recent-id-probe.cjs [房间号]` 核对实时推送与列表里同一条弹幕的 id 是否一致；`bun tests/research/recent-join-probe.cjs [房间号]` 用应用自己的房间管理器进房并重连一次，检查近期弹幕是否排在最前、有没有重复。两者都以观众身份连接，不发送任何消息，只打印数量。

运行 `bun tests/research/render-cost-ab.cjs` 可对比输入区渲染、SC 倒计时、历史搜索和收藏刷新（播放器页的样式体积随旧版画面在 2026-12-18 删除）。该脚本从 Git 读取 `91cfc9e` 对应源码，各场景使用本地夹具；结果写入 `test-results/performance-followup/render-cost.json`。

收藏动态的解析与状态机可单独运行 `bun test tests/dynamics.test.ts tests/dynamics-monitor.test.ts`，评论解析和点赞／发评论的守卫是 `bun test tests/replies.test.ts`（假网关，不发网络请求）。不需要登录的结构取证用 `bun tests/research/dynamics-anon-probe.ts <空间 uid> <动态 id> [房间号 ...]`：新取 `buvid3`、只发 GET，只打印字段名、类型、数量和图片域名。解析测试读取 `tests/fixtures/dynamics/` 中 B0 保存的五份脱敏样本；状态机测试注入假的网关、时钟和存储，不发网络请求。重新取证用 `bun tests/research/dynamics-probe.cjs`：它会打开隔离的临时登录窗口，需要用户本人扫码，只发只读 GET（关注流两页、增量、两类作者的空间动态、关系字段），结束后删除临时登录资料。报告写入 `test-results/dynamics-probe/report.json`，上一份改名保留；脱敏样本写入同目录的 `samples/`，不会覆盖 `tests/fixtures/dynamics/`，需要时人工挑选复制。

监控室纯布局测试可单独运行 `bun test tests/wall-layout.test.ts tests/wall-tiles.test.ts`，后者是自由排布的分割树。A0 的多路真实直播测量（`tests/research/multi-stream-probe.cjs`）读的是每个房间自己的原生画面页，随旧版画面在 2026-12-18 删除后不能再跑；多路真实直播负载改用下面的 E3。同样不能再跑的还有 `run-player-research.cjs` 的 `enhancement` 和 `client-revision`（超分和补帧由 `player` 场景和 E8 覆盖，帧耗时由 E3、E7 覆盖）；它的 `navigation`、`round`、`round-local` 已改为读主界面里的画面。

画面在界面里（方案 B，2026-11-27 起默认，2026-12-18 删掉旧版画面后是唯一的方式）。`player`、`round`、`desktop` 和其他播放器场景的测试主进程接受页面的托管声明；离屏绘制、从不显示的窗口告诉页面「看得见」（否则页面暂停动画、把画面报成看不见）；小窗也离屏绘制、不显示。`player` 场景开始时先存一个旧版画面的开关再加载一次，检查启动时把它清掉、照样由页面播放。桩主进程的场景（[app.cjs](../tests/support/app.cjs)）同样让页面声明托管，只是什么都不播放，并拒绝页面开窗。子窗口清单 E6 随 `bun run test:desktop` 一起跑（可见窗口）。

「画面在界面里」的实验 E1–E9 用同一个入口：`bun tests/research/video-in-dom.cjs <e1…e9>`。它在隔离的临时配置里打开**可见**窗口、开启硬件加速，测试构建带探针（`window.__playerProbe`），结果写入 `test-results/video-in-dom/<实验>/`；开跑前固定的阈值在 [thresholds.json](../tests/research/video-in-dom/thresholds.json)。

`tests/research/` 下在 Electron 里跑的脚本都把配置放进 `%TEMP%` 里的临时目录（`kaleido-<脚本名>-…`）。Chromium 在进程结束前一直占着配置里的文件，脚本在进程内删不掉自己的目录（2026-12-02 发现 `%TEMP%` 里积了 350 多个、4.4 GB）。现在统一由 [temp-dir.cjs](../tests/support/temp-dir.cjs) 的 `removeAfterExit` 处理：它另起一个不显示窗口的小进程，等脚本的进程结束后再删目录，超时、崩溃或被强制结束的运行同样会被清理。新写的研究脚本建临时目录时也用它包一层。`bun run test:changed` 等后台集成的临时目录在结束时由同文件的 `removeNow` 删除：先重试几次，仍被占用就交给 `removeAfterExit`，不会用清理失败的报错盖掉超时等原本的失败原因；集成报告写了一半读不出来时同样不影响清理（2026-12-17）。逻辑测试建的临时目录在各自文件结束时删除（`text-plan.test.ts` 曾每跑一次留下两个 `kaleido-dictionary-*`）。

- 本地流、全自动：`e1`（连续性，20 轮，每轮经过栏、聚焦、监控室、小窗和置顶窗画面）、`e2`（镜像延迟，采样 2 分钟；默认测小窗，`--target=overlay` 测置顶窗画面）、`e5`（流程覆盖；加 `--file` 改用 `file://` 加载的生产构建）、`e8`（画质增强）、`e9`（界面崩溃后的清理与恢复，自动跑「恢复播放器」开和关两次；崩溃时小窗和置顶窗画面都开着）。`--name=…` 给结果文件换名，免得覆盖之前的结果。
- 本地流：`e7`（动画期间的界面帧间隔，并保存过渡截图）。
- `e6` 只覆盖子窗口清单里脚本能核对的部分（带画面置顶窗、小窗、重载与关闭时的清理），其余列在结果的 `manual` 里，需要人工。
- 旧版画面（A）在 2026-12-18 删除后，E3、E4、E7 只跑新版画面（B），`--mode=a` 直接报错退出；之前的 A-B-B-A 对比结果留在 `test-results/video-in-dom/` 和实验记录里，[summary.cjs](../tests/research/video-in-dom/summary.cjs) 只能用来重读这些旧结果。
- 真实直播：`e3`（多路负载，4 路和 6 路）、`e4`（最小化 15 分钟、隐藏 5 分钟）。这两项默认用 `file://` 加载的生产构建（开发版 React 在高消息量下慢几倍，会测到它自己）。先设 `$env:KALEIDO_PROBE_ROOMS='房间号1,…,房间号6'`（当前开播；只做匿名 GET 只读拉流），再运行；E3 每种路数一轮，E4 一轮。`e4 --schedule=short` 先跑一轮短排程（每种收听方式最小化 5 分钟、隐藏 2 分钟），再按计划时长跑风险最大的「小窗源静音」（最小化 15 分钟、隐藏 5 分钟）。E3 至少要 6 个房间，E4 只用前 4 个；每轮开始前会检查列出的房间都在播，所以只列用得到的。加 `--local` 用本地流演练同一流程，结果文件带 `rehearsal-` 前缀，不计入验收。
- E3 另有几个研究界面帧率用的选项（2026-11-27，结果见 [界面帧率瓶颈调查](ui-frame-rate-2026-11-27.md)）：
  - `--rate=` 和 `--burst=`：持续段和突发段每栏每秒的消息数（默认 80 和 500）。
  - `--throttle=N`：用 DevTools 的 CPU 降速把界面主线程放慢 N 倍，近似较慢的电脑。只降主线程，GPU、合成线程和主进程照常，所以只是近似。
  - `--variant=no-anim,no-cv`：用注入样式关掉入场动画，或让消息行不用 `content-visibility`。
- macOS 上 E3 另有几个选项（2026-12-18，结果见 [Mac 专项性能优化](dev-macos-performance-2026-12-18.md)）：
  - `--unseen`：测试窗口全透明、不接收鼠标和焦点、保持在其他窗口之上，屏幕上什么也看不到，可以在用户使用电脑时运行。macOS 会把窗口移回显示器范围内，所以没有 Windows 那样的「桌面之外」。页面处于未聚焦状态；系统把窗口合成到屏幕的开销测不到。
  - `--layers=1`：采样结束后录 3 秒合成器跟踪，报告每帧交给 CoreAnimation 的图层数，以及 Chromium 自己画的图块数。每次采样另外记录应用各进程的显卡用时（`report.gpuWork`，读自显卡驱动，不需要管理员权限）。
  - `--view=wall` 或 `--view=focus`：同样的流量下改测监控室或聚焦视图。`--covered=1`：把 macOS「窗口完全不在屏幕上」的通知发给主窗口，测页面进入不可见状态后的开销。`--ancestry=1`：列出最大的画面到根节点一路上影响合成的样式。
  - `--variant=backdrop-blur`：加回 Mac 版去掉的两处背景模糊，作为对照。
  - `--trace=S`：在持续段和突发段各录 S 秒 Chromium trace，构建保留函数名，不再采样。用 `bun tests/research/video-in-dom/trace-summary.cjs test-results/video-in-dom/e3/<名字>.json` 汇总界面主线程的忙碌比例、按类别的自身耗时和最耗时的函数。
  - `--capture=1`：稳定后截一张测试窗口自己的页面（不截桌面），存为 `test-results/video-in-dom/e3/<名字>-capture.png`，用来看各栏的样子。
  - 每个采样另外记录每栏渲染的行数（`lists.rows`）、分成了几块（`lists.chunks`）、行是否按发出的顺序排列（`lists.ordered`）、最新一行落后最新发出消息的条数（`lists.behind`），以及距上次键鼠输入的秒数（`userIdle`）。
- E3 研究低帧用的输出和选项（2026-12-01，结果见 [低帧调查](low-frames-2026-12-01.md)）：
  - 每段负载（持续、突发、突发后）都会打印一行 `E3 lows`，并写进报告的 `windows.<段>.lows`：平均帧数、1% low 和 0.1% low（最慢的 1% 和 0.1% 的帧折算成的帧数）、帧间隔 p99 和最大值、每秒超过 25ms 的卡顿次数；另有每秒的长任务数和时长（`longTasks`）、主进程事件循环的延迟（`mainLoop`，测试里它自己的采样会带来约 17ms 的延迟，只用来发现异常）。
  - `--build=<名字>` 把这次的页面构建单独存一份（`test-results/video-in-dom/renderer-<名字>`），`--reuse-build` 直接用已有的那份而不看现在的源码。两者配合可以让改动前后的两个版本轮流跑。
  - `--pace=N` 把「每帧通知各栏」的预算固定为 N 毫秒（0 表示像 2026-12-01 之前那样一次全部通知），`--pace-share=K` 改自适应预算占一帧开销的比例（应用里是 0.5）。只在测试构建里有效。
  - `--row-limit=N` 构建时把每栏渲染的行数改成 N，不动源码（要配一个自己的 `--build` 名字）。
  - `--variant=` 新增 `no-body-has`、`no-has`（从页面里删掉对应的样式规则，看 `:has()` 的代价）、`no-actions`（行尾的复制和 +1 不参与样式和排版）、`no-float`（礼物提示不浮动）。
  - `--trace=S --trace-style=1`：trace 改录每条选择器的匹配耗时和样式失效的原因（不录 JS 采样，两者一起录会互相影响）。`bun tests/research/video-in-dom/trace-hitches.cjs test-results/video-in-dom/e3/<名字>.json` 列出界面主线程上最长的任务各由什么组成。
  - `--qos=none` 不让实验进程退出电源节流，`--qos=app` 改用应用自己的做法（[full-speed.ts](../src/main/full-speed.ts)）。
  - E3 的窗口放在所有显示器的右边之外再显示，不出现在桌面上，也不挡任何窗口（2026-12-01 起；帧数与放在桌面上时一致）。加 `--on-desktop` 改回在其他窗口后面打开。运行器从 Electron 里启动的辅助进程都带 `windowsHide`，不会弹出命令行窗口。
- 另一个不开窗口的探针：`bun tests/research/room-decode-cost.ts` 量一条弹幕在主进程里解压、解析各要多久（合成数据包）。
- 视频字节经主进程转发的开销：`bun tests/research/stream-path-ab.cjs --variants=base:node,work:node --rounds=4`（2026-12-18，审查 #32）。`base` 是 HEAD 的流代码，`work` 是工作区，`:net` 改用 `net.fetch`；每轮一个新进程，A B 交替。本地 HTTPS CDN 跑在 Bun 里，默认 8 路 1080p、每路 8 Mb/s，加 `--record` 多录一路。窗口在所有显示器右边之外，不出现在桌面上。记主进程主线程的 CPU 时间（Bun FFI 读 `GetThreadTimes`）、事件循环延迟、各进程 CPU、各路字节数和画面帧，以及距上次键鼠输入的秒数。`--profile` 录主线程的 JS 剖析，`--count-chunks` 数每秒的数据块。结果在 `test-results/stream-path-ab/`。
- 其余实验期间窗口会最小化、隐藏和出现在桌面上。主测试窗口出现时不抢焦点、不置顶，可以被别的窗口盖住：运行器关掉了 Chromium 的遮挡检测（`--disable-features=CalculateNativeWinOcclusion`），盖住的窗口照常绘制，所以实验时可以继续用电脑，只是这期间的数据会更嘈杂（报告记 `placement`，E3 每次采样记 `userIdle`，即距上次键鼠输入的秒数）。窗口不在前台、又静音时，Windows 会把实验进程当后台工作降速（这台大小核 CPU 上界面少约三成帧），所以 Windows 上运行器会用 [high-qos.ts](../tests/research/video-in-dom/high-qos.ts)（Bun FFI）让实验的各个进程退出电源节流；只作用于这些进程，不改系统设置。加 `--on-top` 改回旧做法：主测试窗口全程置顶（2026-11-27 前的做法，会挡住其他窗口）。不要改 `src/renderer`（开发服务器会热更新测试中的页面）。帧数不动时脚本会先看窗口有没有在绘制，没有就报「本轮作废」。本机另开的应用实例（含自己开的 `bun run dev`）播放直播时会占一点 GPU 和网络，不必为此停跑。2026-11-27 那次真实 E3、E4 期间就开着一个，平均只占整机 CPU 约 2%，核查后按可忽略处理（实验记录 E3 的「干扰」）。换到配置较弱的机器上，最好先关掉。
- macOS 不使用 `CalculateNativeWinOcclusion` 开关和电源节流辅助进程（两者都是 Windows 的机制），也不把窗口移出桌面。`test:desktop` 里桌面场景的测试窗口加载后主动取得焦点，E 系列实验的测试窗口保持在普通窗口上方，两者都按实际工作区摆放 E3 的主窗口，报告的 `placement` 记为 `foreground or on top`。测试期间避免遮挡 Mac 测试窗口，也避免编辑正在由开发服务器加载的渲染端源码。
- 主进程一侧（托管声明、只放行小窗和置顶窗画面页的开窗规则、页面重载／崩溃时收回）有单元测试 `bun test tests/player-dom.test.ts`，声明之前、页面走了之后和别的窗口都不能安放画面在 `tests/player-view-commands.test.ts`；置顶窗画面页的放置和关闭在 `tests/overlay.test.ts`。两者随 `bun run test` 一起跑，不开窗口。
- 实验在无人操作的电脑上跑时，屏幕熄灭或锁定会让所有窗口停止出帧。E6 在置顶窗音量一步失败时，会记下当时的系统空闲／锁定状态，便于区分。

桌面操作单独运行，不重复整套后台播放器流程：

```sh
bun run test:desktop  # 会显示窗口、最小化/恢复三次并进入全屏；之后跑 E6（小窗、置顶窗画面、重载和关闭时的清理），约 1 分钟
```

macOS 的桌面检查等待原生最小化、恢复和全屏空间过渡完成。方案 B 的小窗和置顶窗额外检查跨 Space 属性。AppKit 会把可调大小、支持全屏的无边框小窗报告为可缩放，E6 只在 Windows 断言 `isMaximizable() === false`，两个平台都检查比例、原生全屏与 Esc 退出。真实鼠标穿透和第三方全屏窗口上的位置需要人工核对。结果见 [macOS 移植记录](dev-macos-port-2026-11-27.md)。

压力运行也是按需专项，不进任何常规命令，只在想看高负载下有没有意外时手动跑：

```powershell
bun tests/research/stress.cjs          # 约 22 分钟：15 秒突发、5 分钟持续、15 分钟长跑
bun tests/research/stress.cjs --quick  # 约 2 分钟，只用来确认脚本本身能跑
```

它不做通过/失败判断，只观察并标出值得看的地方，结果写到 `test-results/stress/<时间>/report.json`。几点说明：

- **接入的是真实部分**：界面（生产模式的测试构建，不是应用包）、preload、带 SQLite Worker 的本地记录、置顶窗及其转发、本场排行。
- **没有接入的**：B 站连接与数据包解析（消息从 `RoomManager` 交出的位置进入）、视频解码、真实显卡合成。
- **流量**：弹幕、表情、礼物连击、SC、上舰、系统消息和进场提示混合，按固定种子生成，可重复。持续和长跑阶段同时轮流执行聚焦、右键菜单、发送、+1、上滚阅读、抽屉、唤醒滚出的栏、调栏宽、设置、排序、表情框、换主题、关闭再打开房间。
- **看什么**：新消息从发出到显示的时间、界面线程应答时间、各操作耗时与失败、回收后的内存和节点数是否持续上涨、行是否乱序或重复、存档条数与发出条数是否一致、控制台错误。
- **“界面线程繁忙度”要拆开看**：采样里的 `script`、`layout`、`style` 是客户端自己的工作；`busy` 减去这三项是绘制和交付画面，在隐藏的软件渲染窗口里占大头，不能代表真实桌面。
- 2026-11-20 跑过一次，记录在 [压力运行记录](stress-run-2026-11-20.md)。
- 常用参数：`--rooms=8`、`--rate=150`（每房间每秒条数）、`--sustain=600`、`--soak=3600`、`--plain`（默认显示偏好）、`--dev`（开发版 React，慢两到三倍，高负载下会被自身的调试开销压垮）。

GPU 增强、性能研究、真实公开源验证仍是按需专项，不属于常规回归。它们的网络、显卡和桌面边界见 [播放器专项说明](video-enhancement-validation-2026-11-06.md)。不把本地模拟结果当作真实直播的时延、功耗或长期稳定性结论。

如果本机 Electron 目录存在 ACL 限制，可用 `KALEIDO_TEST_ELECTRON` 指向可运行的独立 Electron；保持 Chromium 沙箱开启。

场景实现和边界断言是覆盖范围的依据；旧审计、发行和性能记录中的测试数量/耗时是对应日期的样本。2026-11-11 为 0.2.6 打包执行的完整 Windows 检查（功能基线 `9130654`）为 340 项逻辑测试和 10 个后台场景通过；另从 ZIP 解压目录验证实际程序启动和设置重开。日志位于本机忽略提交的 `test-results/`；其他平台需重新运行并记录结果，包体验证范围见 [0.2.6 记录](release-0.2.6.md)。

画面增强的探针是 `bun tests/research/enhancement-probe.cjs [--seconds=5]`：用应用自己的增强代码在这台电脑的显卡上跑各种原画尺寸、显示尺寸、模式和强度的组合，记录实际做了什么、每帧耗时，以及慢帧、连续慢帧、显卡设备丢失时的回退。窗口不显示，不访问网络，结果写入 `test-results/enhancement/report.json`。

界面场景默认关闭显卡加速，超分和补帧在其中只走「回到原画」的路径。要让 `player` 场景里只在它们真的运行时才执行的断言（控制条文字、按住对比原画）跑起来，设 `KALEIDO_TEST_GPU=1` 再跑 `bun run test:integration -- --suite=player`；窗口仍然不显示。结果取决于本机显卡，所以不是默认。

补帧的探针是 `bun tests/research/interpolation-probe.cjs [--seconds=5]`：先跑仿直播画面（噪点、软边、平坦区域上的小细节、不动的字幕），量中间帧是否闪烁：清晰度与真实帧之比、是否在前后两帧的「路」上，以及和各档超分串联时的耗时、输出帧率和是否降档（`--scenes` 只跑这一部分，再加 `--light` 则不读回画面，只看帧率和耗时）；再用应用自己的补帧代码在这台电脑的显卡上跑，一个带花纹的方块按已知速度移动，记录输出帧率、每对帧耗时，以及中间帧里方块的位置（应在前后两帧正中）和大小（应与真实帧一样），以此区分「按运动补帧」和「两帧叠加」。也测超出搜索范围的运动、整幅平移和显示器刷新率不够时的拒绝。窗口不显示，不访问网络，结果写入 `test-results/interpolation/report.json`，并存两张中间帧的局部截图。

`tests/research/rife-probe.cjs` 量一个 RIFE 的 ONNX 模型在本机 WebGPU 上算一对帧要多久。它需要的推理库（`bun add -d onnxruntime-web`，测完再移除）和模型文件都不在仓库里，文件头写了怎么准备；结果写入 `test-results/interpolation/rife-report.json`。

### 监控室小格起播

`bun run test:integration -- --suite=wall-quality` 在离屏窗口检查保存和取消、原有声源、主画面、手选画质、独立录像、单档流、接管声音和手动升档。可设 `KALEIDO_UI_SHOTS` 截取设置页及切换前后的画面。

性能对照用本地 FFmpeg 的 libx264 和 AAC 生成两档 25 帧仿直播源。Mac 在同一设备、同一屏幕运行以下命令，将 `--streams` 分别设为 4、6，`--quality` 分别设为 `original`、`small`。交错正反顺序，每组重复四次。计时前生成素材，计时后抽查画面、切换主位和手动切画质。窗口全透明，不接收键鼠。

```sh
bun tests/research/video-in-dom.cjs e3 --local --unseen --streams=4 --scenario=wall-quality --quality=original --seconds=32 --settle=5 --timeout=2
```

每次日志的 `Wall` 行含各房间起播请求、按实际送出字节计算的带宽、首帧、解码像素率、帧间隔统计、掉帧、停顿、抽样黑帧和切换耗时。脚本同时核对各阶段连接数。像素率反映解码工作量，不能据此推算硬解利用率或续航。

### 多路弱网起播

`bun run test:integration -- --suite=weak-start` 使用本地 HTTP 上游、真实 FLV 解码和离屏监控室，不访问外网。先打开一次健康流，单列首次加载播放器的开销。每轮重新进房、点击监控室并等各自画面提交且可见，检查稳态每房一条连接。退出关闭后，代理连接、视频节点和上游请求都应归零。

- `KALEIDO_WEAK_ROOMS` 选 1–6 路，默认 6。`KALEIDO_WEAK_ROUNDS` 选 1–50 轮，默认 1，逐轮反转顺序。`KALEIDO_UI_SHOTS` 设为单独的输出目录，保留 `cold.jsonl`、`samples.jsonl`，同一目录会追加数据。
- `KALEIDO_WEAK_CASES` 用英文逗号选场景，默认全选。`healthy` 正常、`headers` 首路迟迟不回、`body` 只回响应头、`third` 到第三条才快、`expired` 所有签名到期、`denied` 只有第一条拒绝、`offline` 下播、`shared` 备用线路争用同一上游、`cancel` 起播中关房。`cached` 等短缓存里的签名过期，`repeat` 连续两次过期，`mixed` 保持正在收听的原连接，其他房间同时遇到前述不同故障。
- 主进程按请求记录每条线路的发起、响应、首包送出和关闭时刻。备用峰值为各房间同时活动请求数各自减一再求和的最大值。渲染进程另用点击到视频帧回调的预期显示时间已到且播放器可见的时间衡量首帧，不跨进程相减。对照先看健康线路，再看退化场景。样本少于 30 次整墙起播时不报告整墙 P95。

### 百万条记录与连续播放

`KALEIDO_IDLE_SECONDS=43200 bun run test:integration -- --suite=idle-watch` 实等 12 小时。只跑 `idle-watch` 时默认一分钟。预热后不打开房间，每十分钟采样堆、DOM、监听器、进程和定时器，最后重开房间检查能否交互与关闭。设置 `KALEIDO_UI_SHOTS` 指定独立结果目录，采样保存在 `samples.jsonl`。测试进程主动请求回收，读数用于比较保留的对象。

`archive-watch` 是自选的[离屏长测](../tests/research/archive-watch.cjs)。在临时目录生成本地视频和 SQLite 库，模拟持续写入。每组搜索逐页核对记录序号，再关闭面板检查内存。末尾核对数据库逐房计数、视频元素与活动连接归零、WAL 清空。只在测试进程采样前请求垃圾回收，实际程序没有定时回收。

```sh
KALEIDO_WATCH_ROOMS=1 KALEIDO_WATCH_SEED=1000000 KALEIDO_WATCH_RATE=8 KALEIDO_WATCH_PAGES=100 KALEIDO_WATCH_SECONDS=35 KALEIDO_WATCH_INTERVAL=15 bun run test:integration -- --suite=archive-watch
```

`RATE` 是每房每秒条数，`PAGES` 是每轮页数，`SECONDS` 是建库后的时长，`INTERVAL` 是两轮开始时间的间隔。并行录像用 `KALEIDO_WATCH_RECORDINGS=2`，不得超过房间数。把 `KALEIDO_UI_SHOTS` 指向每次试验独立目录，保存截图和 `samples.jsonl`。未指定时只写 `test-results/archive-watch` 下的采样日志。测量从发起查询或翻页到结果挂载后两个显示帧，另记数据库保存和查询的往返时间。多路离屏环境、真实显卡和公网直播各自记录。
