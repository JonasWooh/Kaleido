# Kaleido 1.3.4 修复提交与前端样式审查

> 历史审查。优先 17 行、其余 73 个编号及第三轮复核的去向见[处理结果](#3-已处理和没做的)。下文复核时引用的旧路线图见[实施档案](roadmap-history.md)。

2026-12-18 · 代码基线 `3af6708`（1.3.4），审查期间工作区里是后来随 1.3.5 发布的悬停按钮修复 · 上一次审查见 [分模块审查](audit-2026-12-17-modules.md)（基线 `b627774`）。

起因：用户在 1.3.4 里发现自己的弹幕上悬停按钮看不清、底板空一半。原因是 12-17 的一次修复（`df2f06a`）把按钮改成浮在自己的底板上，一条按气泡取色的旧规则和一个旧的占位宽度没有跟着改。上一次审查之后的 30 个修复提交和「删除旧版画面」是一天内写完的，没有人独立看过，所以这次看两件事：

1. 这些提交本身有没有带进新问题（10 个单元，按提交分组）。
2. 全部样式里还有没有同类问题（9 个单元：三种角度各扫弹幕栏、画面、面板三块；另有 1 个单元查自动检查看不到的地方，1 个单元用项目自己的离屏截图逐张看）。

方式是静态读码，每个单元的发现再由另一个代理逐条回到代码里反驳。原始发现 124 条，复核确认 122 条、驳回 1 条、1 条已有决定；其中 23 条是不同单元报了同一个问题，合并后剩 **99 项：高 1、中 28、低 70**。复核把 10 条从中降到低，升级的 0 条。

读这份报告要知道的三点：

- **大多数界面问题是按样式规则推出来的，没有截图。** 只有截图巡检单元（#120–#124）看过真实画面；其余的位置、像素和对比度数字是从 CSS 和配色变量算的。修之前先在界面里看一眼。
- **复核几乎没有驳回（124 条里 1 条）。** 上一次审查也是这样。复核者读的是同一份代码，容易被审查者的描述带着走，所以「确认」的含义是「按代码看成立」，不是「在界面里复现过」。写这份报告时另外回到代码核对了 #98、#50，并实际复现了 #123。
- **查漏那一轮没有跑成。** 设计里最后有一个代理对照改动清单找没人看过的地方，再补查；它在会话用量上限处失败了。各单元自己说没看到的地方见第 4 节。

## 1. 总体结论

1. **没有发现会导致错误付款、重复发送或丢账本的问题。** 付款与发送三个提交里的两条都偏向「不付款」。唯一的高危不在付款上：原位确认的「确认」按钮正好出现在触发按钮的位置，又不挡双击，双击「保存」「删除」「清空」会直接确认永久删除（#98）。付款核对页早就挡过同样的手势，这几处没有。
2. **今天这类问题不是孤例：一种底色上的颜色用到了另一种底色上，共二十多项。** 分三种：
   - 画面上的控件总在黑底上，却跟着主题取色，或者反过来，给黑底定的颜色漏进了跟主题的弹出层。浅色三套配色下，小窗标题栏的按钮、黑色占位上的「播放」、监控室里表情面板的图标、画面上弹出菜单的选中项都看不清（#55、#56、#57、#59、#71、#72、#58）。
   - 金色和大航海色在浅色配色下没有「当文字用」的深一档，房管标、连击数、舰长名、排行第 1 名、「天选时刻」只有 1.6–3:1（#34、#81、#82、#35、#39、#36）。
   - 高亮落在自己有底色的东西上就看不见：SC 卡片、带 B 站气泡的弹幕（#32、#33）。
3. **悬停规则的权重压过状态规则，状态在指针下面消失。** 选中的礼物和 SC 档位（#85）、拖动中和当前可见的房间条芯片（#37）、账本「待核实」卡片（#106）、上舰卡片和高亮行（#112）。roadmap 在 12-12 约定过「已选中的悬停时不变」，只修了页签。
4. **`df2f06a` 还带进了第二个回退，另有几处旧尺寸没跟上布局。** 关掉「显示消息时间」后，悬停底板以一个高度为 0 的盒子居中，上下偏半个底板，压到相邻的行（#50）。「回到最新」按钮离栏底的 118 px 是输入区还矮时定的，现在压在输入区上（#42）。SC 历史的「排序」行在换成通用开关时丢了样式（#41）。
5. **删除旧版画面后，为原生视图写的规则还在起作用。** 小窗标题栏被一条旧规则固定为常显，并给它留出 32 px，画面被压低；`player.css` 里按「悬停才出现」写的那几条成了死规则（#88）。监控室小格子全屏后，控件仍按格子宽度隐藏，这个假设也来自原生视图（#60）。另有一批匹配不到元素或总被覆盖的规则、过时的注释（#21、#23、#46、#66、#68、#69、#94、#95、#96）。
6. **主进程这边，修复只做了一半的有四处。** 登录文件启动时被占用就当成没登录，随后游客 Cookie 把原登录覆盖掉；同一次提交给词典和设置加了重试，登录文件漏了（#6）。预约 SC 在付款前读取期间遇上退出确认框会作废，文档写的是回到等待，对应的测试用的替身测不出来（#13）。风控时点「刷新」，栏标题里的主播名被清空（#2）。记录盘没连上时，缩短保留时间的确认按临时库计数（#8）。
7. **悬停检查报「两千多个状态可读」，却拦不住今天的问题，原因找到了。** 它只判断「悬停后比悬停前差」，平时就看不清的永远通过（#115）；它只悬停别人的一条弹幕，从不进入自己的行、自定义气泡、高亮、未登录、多房间等状态（#116）；配色测试不覆盖当文字用的金色和大航海色（#119）；高亮的断言只查类名（#118）。这四条补上，第 2、3 点里的多数问题以后会被自动拦住。

## 2. 优先处理清单

按「影响 × 成本」排。都只改应用自己的代码，指纹不变，可以应用内更新。成本：S 是一两处改动，M 是要动几个文件或补场景。

| 序 | 编号 | 级别 | 问题 | 成本 |
| ---: | --- | --- | --- | --- |
| 1 | #98 | 高 | 原位确认不挡双击：双击「保存」「删除」「清空」直接永久删除记录或账本 | S |
| 2 | #50 | 中 | 关掉「显示消息时间」后，悬停按钮底板压到上一行（`df2f06a` 带进来的） | S |
| 3 | #6 | 中 | 登录文件启动时被占用，登录被游客 Cookie 覆盖，要重新扫码 | S |
| 4 | #13 | 中 | 预约 SC 付款前读取时打开退出确认框，预约作废而不是回到等待 | S |
| 5 | #32、#33 | 中 | 高亮在 SC 卡片和带气泡的弹幕上看不见 | S |
| 6 | #34、#81、#82、#35、#39 | 中 | 浅色配色下金色、大航海色当文字用看不清 | M |
| 7 | #55、#56、#57、#71、#72、#59 | 中 | 浅色主题下，黑底上的控件和画面上的弹出层取错了颜色 | S×6 |
| 8 | #88 | 中 | 小窗标题栏一直显示并压低画面（原生视图时代的规则） | S |
| 9 | #74 | 中 | 监控室格子右上角三样东西叠在一起，点抽奖详情会点到「移出监控室／关闭直播间」 | S |
| 10 | #73 | 中 | 聚焦模式左缘的感应条悬停后盖住暂停键和底部第一个按钮 | S |
| 11 | #85 | 中 | 选中的礼物和 SC 档位在指针下面看起来没选中（付款界面） | S |
| 12 | #49 | 中 | 右键菜单在弹出前量尺寸，贴近窗口下沿或右沿时被切掉 | S |
| 13 | #42、#41 | 中 | 「回到最新」压在输入区上；SC 历史「排序」行丢了样式 | M、S |
| 14 | #60、#121 | 中 | 监控室小格子全屏后控件仍隐藏；矮格子的状态说明溢出 | S、M |
| 15 | #2、#8 | 中 | 刷新时主播名被清空；保留时间确认的条数按临时库算 | S、S |
| 16 | #99、#100 | 中 | 直播列表和评论页里的错误提示出现在看不到的地方 | S、S |
| 17 | #115–#119 | 低 | 悬停检查和配色测试的盲区，补上后能自动拦住第 5–7、11 行这类问题 | S–M |

其余低级别的 60 多项见第 5 节，多数是一处样式或一段注释。

## 3. 已处理和没做的

- **#123 已修**：1.3.5 里新加的「自定义气泡不改按钮颜色」断言，读的是颜色过渡途中的值。带截图（`KALEIDO_UI_SHOTS`）跑 chat 场景时列表多滚一段，复制按钮会从指针下面经过，断言就失败；不带截图时通过，所以发布检查没有碰到。改为等按钮的过渡结束再读。改之前带截图复现了失败，改之后两种跑法都通过。
- **优先清单 17 行已全部处理（2026-12-19）**，做法、取舍和验证见 [审查优先清单 17 行](roadmap-history.md#审查优先清单-17-行-2026-12-19)。和报告里的建议不同的几处：
  - #35 SC 胶囊的金额没有只换成深色字：深色字在 ¥30、¥2000 的卡片底色上只有 2.9、2.5:1。改成和卡片头同一套颜色（价位浅色加深色字，耗尽后是头部浅色），两层上都不低于 4.8:1。
  - #99 直播列表里按卡片出的错（打开、收藏、提醒）改用通知，不放在列表上方：列表可以很长，固定的位置总有看不到的时候。编辑框的错在编辑框里，读取失败在列表上方。
  - #117 只加了「淡色选中底悬停变灰」这条规则；底色仍只沿祖先元素算，兄弟元素和伪元素画的底（SC 胶囊的填充层、页签滑块）没有算进去。
  - #116 加了自己的行、自定义气泡、气泡色、三档大航海、房管、上舰卡片、快用完的 SC、画面上的更多菜单和音量面板；房间切换条、聚焦预览、未登录、画面出错这几种状态还没有进巡回。
- **补检查时另外查出并修掉的**：上舰卡片里的名字高 21.69 px（不在高度刻度上）；音量面板的静音按钮高 28 px，按下态在指针下面变灰；检查器把浅色配色下画面上的白色图标按栏的白底算成 1:1（它自己的错，已改成遇到画面就停）。
- **查出来没有改、等用户决定的**：深色配色下主按钮是白字配粉色（`#ff6699`），2.8:1，低于检查的 3:1 下限；B 站自己的按钮也是这样。浅色三套用的是近黑的字。改法是把深色配色的 `--accent-fg` 换成 `#230d16`（约 6.6:1），所有主按钮的字会从白变深。
- **优先清单以外的发现也已处理（2026-12-19）**，共 73 个编号（1 条中级 #83，其余低级），分五批修，做法、取舍和验证见 [审查剩余项](roadmap-history.md#审查剩余项-2026-12-19)。没有照建议做或没修的：
  - #9 和 #28 复核时已驳回，没有动：#9 的状态到不了；#28（「重看引导」不问就关设置）是 roadmap 里写过的取舍，按钮下方写着会丢弃未保存的修改。
  - #52 里「正在看本地记录」提示盖住第一行悬停按钮这一点没修：行用了 `content-visibility`，按钮底板提不到提示上面，让提示接收鼠标又会让滚轮在那里失效。抽奖胶囊盖住的那几处已修（胶囊移到「本场排行」那一行）。
  - #4 只修到 761–980 px：760 px 以下加上「登录状态未确认」顶栏会超出窗口，仍只有图标，重试按钮的无障碍名称改为「重新检查登录状态」。
  - #18 发送途中改过正文时保留回复对象，没有照建议去掉：去掉会让它悄悄变成顶层评论。
  - #80 用控制条下方留白让开缩放手柄，没有用右侧留白；置顶窗压到 240 px 宽时控制条本身放不下，是改前就有的，没修。
  - #113 十一处控件高度已改到刻度上，悬停巡回加了「播放诊断展开」「画面手动停下」；聚焦导航预览卡、录像面板、设置里的录像列表、未登录评论区、动态卡操作行仍没有进巡回。
  - #20 的端到端检查拦不住这条（去掉修复仍通过），只靠单元测试把关。
- **修的时候另外查出并修掉的**：动态角标读了一个从未定义的 `--topbar-solid`；布局菜单的工具按钮实际是 28×30；`fit` 场景查出 #4 的第一版在 720 px、125% 缩放下让顶栏超出窗口。
- **独立复核（2026-12-19 至 20）**：上面两批修完后，六个只读的子代理按范围复核了 122 个编号（不含已驳回的 #9、#28），加上离屏场景里的实测。97 个确认修好；17 个只修了一部分（#13；#32、#33、#109；#4、#52；#60、#120、#121；#66；#85、#99、#101；#116–#119）；8 个的修法带进了新问题（#43、#92、#102 的胶囊新位置；#64、#88 的小窗铺满；#73、#74；#108），另有 #50 的修法带进一行空白。带进的问题和残留已在第三轮修掉，做法见 [第三轮复核](roadmap-history.md#复核后的修复和控件不被盖住检查-2026-12-20)。逐条的去向：
  - #13 付款读取期间退出确认框开了又关的窗口已补上。#52 的残留（本地记录提示下的按钮）和 #4 的残留（760 px 以下看不到登录状态）已修，上面两条「没修」不再成立。
  - #32、#33、#109 描边改用金色的文字档，SC 另加卡片外一圈；SC 正文里命中的词仍不标。
  - #99 原发现点名的粉丝牌佩戴失败提示这次才改（上一轮漏了）。
  - #120 复核后不成立：三个按钮实际高 30 px。
  - #116–#119 的盲区补了大半：透明度、渐变色标、盖满整框的伪元素、禁用控件、只在父元素悬停时出现的控件。仍看不到兄弟元素画的底、祖先上的 `filter`、图片底。
  - 复核时把「被拦下的导航是否触发清理」从可能查成了确认（Electron 先报开始导航、再问能不能导航），1.3.6 及更早都有，已修。
- **第三轮没有改、等用户决定的**：禁用按钮的对比度下限（现在 1.5:1）；金额前半透明的「¥」；小窗标题栏在拖动区上淡出。深色主按钮的白字仍同上。
- **没做的**：查漏那一轮（复核起到了同样的作用）；`tests/integration/player.cjs` 等大场景脚本没有逐行看；Windows 对比度主题只在模拟下断言过（设置左栏和分段），真机没看；多显示器和真实直播下的样子都没有核对；所有发现都没有在用户自己的窗口里看过。

## 4. 各单元看了什么

| 单元 | 发现 | 看了什么、没看什么 |
| --- | ---: | --- |
| 账号状态与 B 站连接 | 5 | 逐个看了 ac2cd55、c6319f0、5c08f58 改到的 src，并对照 HEAD 读了这些代码：auth.ts、account-scope.ts、index.ts 里的 auth.listen、authStatus 和 roomJoin/roomRefresh、rooms.ts 全文、http.ts、room.ts、community.roomInfo、roomFill.ts、useRooms 里的 refresh/fill reducer、App.tsx 的账号区、OverlayApp、风险词典 store/planner/worker、biliImage 的各个调用方、app-shell.css 和 messages.css 里账号区的样式。auth-changes.test.ts 通读了，也和 roadmap 的取舍、验证段对过。rooms.test、room-fill.test、bili-http.test 的具体断言没有逐条细查，也没有跑任何测试。 |
| 主进程外壳、IPC 来源校验、三条高危 | 2 | 逐个看了 c9acbd9、6f532ea、0bf93e2、eac977b 的 src 和测试改动，并在 HEAD 上对照读了以下代码：dismissStack 及其调用方、overlay.ts 的 resize 和保存、录像 service/recorder 里短号更正的 canonical/unanswered、session-end/BufferedArchive.saveNow/ArchiveClient.appendNow/worker、start-failure、atomic-file、风险词典和 cookies 的读写、settings.ts 的 FIELDS 表和 .bad 备份、app-lifecycle（bringForward、reopenAfterQuit、sessionEnding）、revealWindow、diagnostics 的页面日志、full-speed 的启动参数、updateDownload/SettingsAbout、ipc-handler/ipcAccess/preload（2e536a0 删掉旧版画面后的状态），也查了 roadmap 和审查记录里写过的取舍。没有运行任何测试，也没有实测 Windows 关机注销和真实的杀毒占用。 |
| 本地记录 | 4 | 我读了 e16262e 和 9817d75 两个提交的全部源码和测试改动。对照 HEAD 逐个看了：buffered-archive.ts（trySave、holds、held/release、boundaryWithin）、archive.ts（search、expiredCount、stopReads）、archive-worker.ts、archive-client.ts、archive-errors.ts、background-steps.ts、storage.ts（recordsToStage、stageRecords、prepareRecords）、index.ts 里记录位置、入队、room:join 和 settings 这几处，以及 data-ipc.ts、useRoomTimeline.ts、HistoryToolsPanel.tsx、SettingsDialog.tsx、HistoryManager.tsx、StorageUsage.tsx，还对照了 roadmap、reading.md 里的取舍记录。没有运行任何测试，也没核对 app-lifecycle 退出超时和 session-end 的完整时序。 |
| 录像与取流代理 | 1 | 逐个读了 4982878、79b64c3、f9ff876 的 src 和测试改动，并在 HEAD 上对照读了 recorder.ts（run、book、stale、watched、liveCheck、checkAuto、observe）、service.ts（start 满额预约、liveStateOf、auto、preview、writableFolder）、RecordVideoButton.tsx、RecorderSettings.tsx、recorderRoom.ts、stream.ts 的错误分类、stream-proxy.ts（info 返回 StreamStop、旧地址先用、同一请求内再查、HLS 会话中途换地址）、live-stitch.ts（积压按码率、自己的连接还在连时最多等 5 秒）、player-gates.ts、LivePlayer.tsx 的 stop 分支、streamRetry.ts 和 live-tap.ts。也对照了 roadmap、recording.md、player.md 里的取舍，还抽查了 recorder.test.ts、stream.test.ts、recorder-room.test.ts 和 player-integration.cjs 里随修复加的用例。没有跑任何测试。HLS 刷新与 hls.js 超时之间的时序、积压上限遇到关键帧间隔超过 11 秒的流时会不会误判，只做了推理，没有实测。 |
| 付款、预约、发送可靠性 | 2 | 逐个看了 038220e、8d5b218、e1d6548 三个提交的源码和测试改动，并在 HEAD 上读了相关代码：sc-reservations.ts 全文、countdown-visibility.ts、index.ts 里预约、付款和发送相关的 IPC 与通知、app-lifecycle.ts 的退出确认流程、revenue.ts 的 prepare/quote/confirm、danmaku.ts 的发送器、ScReservationCenter、RevenueDialog（返回修改、余额变化）、DanmakuReservation、RiskDictionaryEditor 和 riskDictionaryDraft、DanmakuInput、RoomColumn 里的 +1、sendEcho、MessageMenu、MessageActions、AutoSendCenter。对照了 roadmap 里对应三节的取舍、reservations.md、revenue.md 和 features.md。凡是已记为有意取舍的（预约弹幕提交后一律记「结果待核实」、+1 只认页面知道的发送间隔、读报价期间关房被拦等）都没有列入。没有运行任何测试；预约 SC 的 Electron 集成场景和真实网络下的行为没有验证。 |
| 收藏动态与评论 | 4 | 我逐个看了 c1d8da4 和 25f3098 改到的源码和测试，并在 HEAD 上对照读了这些文件：dynamics-monitor.ts（失败状态、refresh 冷却、replaceKnown、计数读取不再清退避）、dynamics-store.ts（延迟写盘和 flush 的调用方）、dynamic-interactions.ts（换号后的写请求）、replies.ts（分页判断）、DynamicDetail.tsx、DynamicsFeed.tsx、useDynamics.ts、dynamicsState.ts、replyDrafts.ts、replyThreads.ts、focusTrap.ts、CommunityOverlay.tsx、ImageViewer.tsx 和 CommunityPanel.tsx。动笔前查过 roadmap 和 community.md 里记下的取舍，已记录的不算问题。没有运行任何测试，也没有在真实界面里看效果；detail 接口和关注流解析出来的条目形状是否一致，没有取证。 |
| 播放器与删除旧版画面 | 5 | 逐个读了 72eccc1、d40e97b、2e536a0 三个提交的源码和测试 diff，又在 HEAD 上读了相关代码：player-view.ts、player-dom.ts、popout.ts、player-runtime.ts、ipc-handler.ts、ipcAccess.ts、playerRegistry.ts、PlayerSurfaceInDom/Remote、DomPlayers、mediaKeys.ts、LivePlayer 的媒体键和上报部分、PlaybackMenu、playerPresentation、playerPreferences、PlayerSeek 的节奏部分、playback.ts、mount/playerMode、integrations.css，以及 player-view-commands.test.ts、media-keys.test.ts、integration/overlay.cjs。也对照了 roadmap 里这几节已写明的取舍：小窗菜单在监控室里仍能选单画面、声明失败时显示「播放器已关闭」、置顶窗白名单仍保留 attach，这几条都按已决定处理，没有报。没覆盖到的：tests/integration/player.cjs 等大场景脚本没逐行审，frameInterpolation 降档只看了错误处理那一段，研究脚本没看。 |
| 监控室、聚焦、置顶窗与小窗 | 2 | 逐个读了 ccd0a35、bb42e80、131a327 在 src 和 tests 里的改动，并按 HEAD 回看了相关代码：windowFullscreenState/windowFullscreen、App.tsx 里监控室的确认和全屏释放、MonitorWall 的名额分配和空墙、wallAdmission、LiveDirectory 和 favoriteLookups、CommunityService.roomStates、TitleTooltip 和 titleHold、ErrorBoundary 和两个 loader、FocusNavigation，以及 overlay.ts（让出画面、连接状态、崩溃重载）、popout.ts、OverlayApp、latestThrottle、childWindow 的 mirrorStyles、useOverlayState、PictureDanmaku、danmakuParts、DomPlayers 和 PlayerSurfaceInDom。每个话题都对照了 roadmap 里的取舍、未验证项和审查记录；记录为有意不做的（错误边界只包两处、读失败时显示旧状态、只在本次让出画面等）没有算作问题。没有运行任何测试，也没有在真实桌面上核对 Electron 进出全屏的事件，以及 HTML 全屏和窗口全屏叠加时的行为。 |
| 主界面外壳、通知与设置框、消息栏 | 3 | 逐个看了 f8160a6、131a5cd、13130fc、df2f06a 的 src 和测试改动，并在 HEAD（含今天未提交的工作区）上读了相关代码：messages.css、player.css、motion-settings.css、ChatItem、MessageActions、FocusNavigation、RoomMessages、DanmakuInput、sendEcho、SuperChatBoard、dismissStack、shortcuts、Modal、SettingsDialog、ConfirmActions、toasts/toastLimits、useRooms、main/index.ts 的 roomJoin、roomLeave、roomReconcile、room-reconcile.ts、auth.ts 的 pollQr、LoginDialog、JoinForm、LayoutMenu、useRoomColumnResize、automaticUpdates。对账器的各种竞态（刷新发生在 resolve 前后、claimed 与 orphaned 的先后）、扫码 unreachable、通知分组限额、设置框 Esc 的两条路径，我都推演过，没有发现实际问题。没有运行任何测试或界面场景，所以下面的视觉问题是按 CSS 规则推出来的，没有截图核实。也没有逐项去查 OnboardingTour 和 MonitorWall 内部的 Esc 处理。 |
| 样式与检查的两次修复 | 3 | 逐条读了 36f3430 和 d073882 的全部源码和测试 diff，然后在 HEAD 上核对：tokens.css、accessibility.css（减少动态效果和 forced-colors 两段）、各 CSS 改成 -text/-fill 的声明及其所在底色（录像面板、监控室发送、画面占位、聚焦预览、置顶窗）、Segmented.tsx 与开关样式的优先级和加载顺序、装饰素材重取（assets.ts、styleAssetsLoader.ts、styleAssets.tsx、IPC/preload）及其测试替身、置顶窗飞过入轨（OverlayApp.tsx、scrollingLanes.ts）、新消息分隔线的移除路径、启动壳和错误页的变量、提示气泡、run-tests/suites 的时限和场景选择、文案改动有没有被代码按字符串匹配。没有跑任何测试或场景，Windows 对比度主题的实际显示和截图也都没有核对。 |
| 前端 · 颜色与所在底色不匹配 · 弹幕栏与主界面 | 8 | 逐行读完了 messages.css、gifts-superchat.css、composer.css、activity.css、rooms.css、app-shell.css、base.css、layouts.css，还有 tokens.css、accessibility.css、overlay.css，以及 community.css 和 player.css 里与弹幕栏相关的规则（高亮、排行、聚焦预览）。组件看了 ChatItem、MessageActions 的 diff、RoomStrip、RoomComposer、SuperChatBoard 以及 RoomColumn、DanmakuInput、App 的类名。四套配色（深色、嫩绿、粉白、丁香紫）的对比度用脚本按 token 算过，审查报告和 roadmap 里对应的题目都查过，没有记录。只读代码没有实际渲染：bubble 素材的 fill 盖住 inset 阴影、拖动时 :hover 留在被捕获的芯片上，这两点是按 CSS 规范和 Chromium 行为推断的。player.css 里画面上的控件、监控室、置顶窗的其余部分不在本次范围，没有细看。 |
| 前端 · 旧布局留下的样式 · 弹幕栏与主界面 | 9 | 我完整读了 messages.css、composer.css、gifts-superchat.css、activity.css、rooms.css、app-shell.css、base.css、layouts.css、accessibility.css，以及 motion-settings.css、community.css、player.css 里和弹幕栏相关的段落。组件读了 ChatItem、MessageActions、RoomMessages、MessageRows、RoomColumn 的渲染部分、DanmakuInput 的渲染部分、FocusNavigation 预览、SuperChatBoard、AutoSendControl。class 名两个方向都用脚本对过：这 8 个样式文件里出现的 class 是否有 TSX/TS 在用，上述组件里写的 class 是否有样式。查了 2e536a0、df2f06a、911785d、6957bc5 留下的东西，每条都对照了 roadmap 和审查报告里的相关记录。所有结论都是读代码和算尺寸得出的，没有启动应用，所以「回到最新」按钮压住输入区、角标盖住提示这两处的像素数值是按 CSS 算出来的，没有截图核对。 |
| 前端 · 条件渲染变体下的浮层与悬停 · 弹幕栏与主界面 | 6 | 完整读了 messages.css、composer.css、gifts-superchat.css、activity.css、rooms.css、app-shell.css、base.css、layouts.css、accessibility.css，community.css 里弹幕栏用到的浮层部分（进场提示、礼物提示、抽奖），以及 player.css 中聚焦预览那几行。组件读了 ChatItem、MessageActions（含今天未提交的改动）、MessageRows、RoomMessages、RoomColumn、RoomComposer、RevenueButtons、DanmakuInput 的定位逻辑、MessageMenu、ContextMenu、PopMenu、LotteryBadges，还有 App.tsx 的顶栏和房间渲染部分。对照了审查报告 3.10/3.13 和 roadmap 里本地记录提示的取舍，并用已有截图核对了输入区的实际高度（约 133px）。没有运行任何场景，所以几何结论都是从 CSS 推算的。没细看 TitleTooltip、EmoticonPicker 内部、SuperChatBoard、聚焦导航和监控室。 |
| 前端 · 颜色与所在底色不匹配 · 播放器、监控室、聚焦、置顶窗 | 5 | 我完整读了 player.css、wall.css、overlay.css、viewer.css，以及 tokens.css、accessibility.css、base.css 里按钮和焦点框的规则、integrations.css。也读了 PlayerChrome、PlayerVolume、PlaybackMenu、PictureDanmaku、PlayerDiagnostics、MonitorWall（tile 和顶栏部分）、PopoutApp、ListenButton、OverlayApp（渲染部分）、FocusNavigation 和 FocusStage 的 className，以及 DanmakuInput、EmoticonPicker 的 DOM 嵌套，并对照 composer.css 里相关的规则。每个候选都按深色和浅色绿、粉、紫四套配色算了前景和实际底色的对比度，再到 audit-2026-12-17 和 roadmap 里查过，没有记成有意取舍的。下面这些都只是从代码推出来的，没有截图核对，也没有跑任何测试。LiveDirectory、activity.css 里的直播目录和 LotteryBadges 的详情卡只粗看了一眼。 |
| 前端 · 旧布局留下的样式 · 播放器、监控室、聚焦、置顶窗 | 10 | 从头到尾读完了 player.css、wall.css、overlay.css、viewer.css，以及 integrations.css 里和画面有关的部分（1–72 行）。逐个读了 PlayerChrome、PlayerVolume、PlayerSurfaceInDom、PopoutApp、PlaybackMenu、FocusStage、FocusNavigation、OverlayApp、OverlayVideoEditor、EnhancementMenu、PictureDanmaku 的 JSX，MonitorWall 读了格子和顶栏部分，PlayerSeek、App.tsx、RecordVideoButton 只读了相关片段。把这四个样式文件里的类名提取出来，在 src/renderer/src 的 TS/TSX 里逐个 grep 过；按模板字符串拼出来的 phase-/variant-/kind-/mode-/is-${phase} 都对上了，没有完全匹配不到的类名。看了 2e536a0 的样式改动、6fd564f（今天的悬停按钮修复，已经提交），并用 git log -S 查了几条规则最早出现在哪次提交。报告前查过 audit-2026-12-17-modules.md 和 roadmap/focus.md，下面这些都没有记成有意的取舍。录像面板（record-panel）只核对了类名还在用，没有细看。全程没有改文件，也没有跑测试、启动应用或截图，结论都来自静态读代码，标为 PLAUSIBLE 的需要在真实窗口里确认。 |
| 前端 · 条件渲染变体下的浮层与悬停 · 播放器、监控室、聚焦、置顶窗 | 11 | 完整读了 player.css、wall.css、overlay.css、viewer.css，以及 integrations.css 和 community.css 里与画面、置顶窗有关的部分；组件读了 PlayerChrome、PlayerVolume、PlaybackMenu、PlayerSeek、EnhancementMenu、PictureDanmaku、FocusNavigation、FocusStage、MonitorWall（格子与墙栏）、OverlayApp、PlayerSurfaceInDom/Remote、PopoutApp、ListenButton，还读了 TitleTooltip、MessageActions 中相关的逻辑，并逐条在 audit-2026-12-17-modules.md 和 roadmap.md 里查过有没有记录。没有运行任何场景，也没有截图，层叠和颜色的结论都是按选择器优先级和 token 值推算的。ImageViewer 只核对了提示条，LiveDirectory 和 PlayerDiagnostics 的其余内容没有逐行看。 |
| 前端 · 颜色与所在底色不匹配 · 面板与对话框 | 7 | 我完整读了 tokens.css、accessibility.css、community.css、dynamics.css、revenue.css、ledger.css、integrations.css、dialogs.css、motion-settings.css、onboarding.css，也读了 base.css、activity.css、gifts-superchat.css 和 composer.css 里设置、独轮车、礼物和 SC 相关的部分。对照看了 SettingsDialog、SettingsAbout、DynamicCard、LiveDirectory、LiveDiscovery、LotteryBadges、SessionRankPanel、RevenueDialog、LedgerPanel、superChats.ts 和 palette.test.ts。疑点都按深色、嫩绿、粉白、丁香紫四套配色的 token 算了对比度，再查过 roadmap 和审计文档，排除了记录在案的决定：深色下主按钮白字配粉底、SC 档位色和粉丝牌颜色跟随 B 站。没看 overlay.css、player.css 和 messages.css 的整体：它们不在本单元，只在描述里顺带指出同类问题。没有运行任何场景，也没有截图核对。 |
| 前端 · 旧布局留下的样式 · 面板与对话框 | 10 | 逐行读完了本区域 10 个样式文件（community、dynamics、revenue、ledger、integrations、dialogs、motion-settings、onboarding、accessibility、tokens），以及 CommunityOverlay/CommunityPanel、LiveDirectory、LiveDiscovery（渲染部分）、DynamicsFeed（类名）、DynamicCard/DynamicActions、DynamicDetail（渲染部分）、SettingsDialog（主体与底栏）、AutoSendCenter、LedgerPanel、RevenueDialog（礼物/SC 部分）、FloatingPanel、Modal、OnboardingTour、FollowEgg、onboarding.ts、UserCardDialog、GiftTicker、EntryHint、LotteryBadges、PopoutApp。对可疑类名在 src/renderer/src 的 TSX/TS 里逐个 git grep（拼接类名如 `${kind}-panel`、`side-${side}`、`placement-`、`kind-`、`status-` 都核对过）；用 git log -S/-L 查了 2e536a0、8f8c249、eb064aa、ed4f741、0701c03 和 12-17 的几条修复提交。只跑了只读的 git 命令，没跑测试。没逐行读 activity.css、player.css、messages.css 和 SettingsAbout/HistoryManager/RecorderSettings 内部。强制颜色那条和抽奖重叠那条没有实机验证。 |
| 前端 · 条件渲染变体下的浮层与悬停 · 面板与对话框 | 11 | 通读了 community.css、dynamics.css、revenue.css、ledger.css、integrations.css、dialogs.css、motion-settings.css、onboarding.css、accessibility.css、tokens.css 全文，以及 activity.css 里直播列表和设置相关的段落；对照读了 LiveDirectory、LiveDiscovery、CommunityPanel/CommunityOverlay、DynamicsFeed/DynamicDetail/DynamicCard/DynamicActions、RevenuePanel/RevenueDialog（礼物、SC 部分）、LedgerPanel、SettingsDialog、HistoryManager、HistoryToolsPanel（清理页）、AutoSendCenter、ScReservationCenter、SessionRankPanel、UserCardDialog、LotteryBadges、EntryHint、GiftTicker、FloatingPanel、OnboardingTour、FollowEgg、ConfirmActions，并用 tests/support/hover.cjs 的判定规则核对了悬停巡检为什么测不到这些问题。审查只靠读代码和推算，没有运行界面，也没有跑测试；gifts-superchat.css、messages.css 和 player.css 不在本单元范围，只查过和今天那处修复直接相关的地方。抽奖详情弹层贴近窗口底边时会不会被截掉，算下来只差几个像素，拿不准，没有列入。 |
| 前端 · 自动检查看不到的地方 | 11 | 读了 tests/support/hover.cjs、tests/integration/hover.cjs、hover-player.cjs、style-rules/scale/surface/assets、ui-text-rules、palette.test.ts 开头、docs/testing.md，以及 messages.css、gifts-superchat.css、community.css（高亮、粉丝牌）、activity.css（房间切换条）、player.css（聚焦预览、控制条弹层）、overlay.css、tokens.css、base.css、accessibility.css、ChatItem.tsx、FocusNavigation.tsx、RoomStrip.tsx、DynamicDetail.tsx 的相关部分和 HEAD 修复 6fd564f；报告前在审查报告和 roadmap 里查过每个主题。没有运行任何场景。控件高度是按 CSS 算出来的，不是实测值。置顶弹幕窗、小窗、Windows 高对比主题和监控室自由排布只看了样式，没有逐条核对。 |
| 前端 · 真实截图巡检 | 5 | 依次单独跑了这些场景，截图都存在 scratchpad 下：tour 深色和浅色各一遍（各 59 张）、chat（14 张）、history（11 张）、payment（6 张）、rooms（17 张）、egg（5 张）、player（10 张）、hoverplayer+nopicture（2 张，同一次命令里先后跑完）。183 张图每张都用 Read 看过，可疑的地方再放大裁切核对。chat 设了 KALEIDO_UI_SHOTS 时在 chat.cjs:382 失败，不设时通过（见第 4 条）。其他场景都通过，没有卡住。没有逐个审读 1.3.0 以后每个提交的代码，只顺着截图里的问题去查对应的 CSS/TSX，并核对了 roadmap 和审计记录。比如深色主按钮白字 2.8:1、礼物款式卡片不随款式改名、礼物提示浮层压在弹幕上，这些都记录为有意的取舍，没有报。场景运行会改写 test-results/checks/latest.json 和 integration.log（测试自己的输出目录），仓库里的文件没有动。 |

## 5. 全部发现

编号是审查时的原始编号。同一个问题被几个单元各报一次的，正文留在一条里，其余写「同 #N」。每条的严重程度是复核后的；和审查者报的不一样时写在括号里。

### 账号状态与 B 站连接

#### #1　连接稳定后手动「刷新」，风控次数不清零，下一次 -352 直接等到 8 分钟

低，审查者报的是中 · 缺陷 · 成本 S · `src/main/rooms.ts:118` · 来自 `5c08f58`

- **问题**：5c08f58 把清零从收到欢迎包挪到了断开时的 settle()，满 10 秒才清。手动 restart(0, true) 只清 attempt、保留 refusals，然后直接 teardown()，teardown 只把 welcomedAt 归零，不调 settle()。结果：一条早就稳定连着的连接，只要一直没断过，此前积下的 refusals 就一直留着。roadmap 写的是「风控次数只在连接稳定满 10 秒或换登录时清零」，实现和它对不上。
- **怎么遇到**：房间先被拒两次（refusals=2，等了 2 分钟、4 分钟），之后连上，稳定看了一小时。画面卡住，用户点「刷新」：teardown 不做 settle，refusals 还是 2。新连接取凭证时碰上一次 -352，等待按 reconnectDelay(2) 算成约 8 分钟（「触发风控 [-352]，8 分钟后重试」），按设计应从 2 分钟起。
- **建议**：在 restart() 里 teardown 之前先调用 this.settle()（或在 teardown 开头做稳定判定），让已稳定的连接在手动刷新时也清零两种次数；在 rooms.test 补一条用例：稳定 10 秒以上后手动刷新，再被拒时等待回到 2 分钟。
- **复核**：rooms.ts:118-123 手动 restart(0,true) 只清 attempt，跳过 refusals 清零，随后 teardown()（136-145）只把 welcomedAt 置 0，不调 settle()。settle()（329-332）只在 close 回调（219）和看门狗（191）里调。所以一条连上后一直没断的连接，手动刷新时永远不会按「稳定满 10 秒」清零。我逐步推了一遍：被拒两次后 refusals=2，连上后稳定一小时，点刷新，refusals 仍是 2；再碰到 -352 时 scheduleRetry 用 reconnectDelay(2,true)=min(480000,120000*4)，约 8 分钟（reconnect.ts:13）。roadmap.md:2386 写的是「风控次数只在连接稳定满 10 秒或换登录时清零」，2384 也说断开时满 10 秒才清零，手动刷新也是断开，代码和文档对不上。rooms.test.ts:605 只测了「风控等待结束后网络失败再刷新」，没测「已稳定后刷新」。触发要先在本场被拒过、刷新时又正好被拒，后果是等得更久，所以定为 low。

#### #2　风控时点「刷新」，退回 room_init 且批量补名也失败，栏标题里的主播名被清空

中 · 缺陷 · 成本 S · `src/renderer/src/useRooms.ts:86`

- **问题**：c6319f0 的 adopt() 和 fillRoomView() 都只补缺、不拿空值盖掉已有的主播名，但「刷新」这条路径没有这样处理。roomRefresh 返回的 info 来自 resolveRoom(..., {base:true})：退回 room_init 时，如果批量查房在 10 分钟拒绝暂停中、4 秒超时或没返回这间，anchorName 就是 ''。liveMonitor.refresh 只修正 title、titleUnavailable 和 liveStatus，不修正 anchorName。渲染端 reducer 用 {...r.info, ...info} 把 '' 写进栏的 info，主进程 index.ts:804 的 rooms.patchInfo 也把空名写进连接持有的对象。
- **怎么遇到**：已打开、带主播名的房间进入风控等待（getRoomBaseInfo 同时被拒，处在暂停中），用户点「刷新」：栏标题从主播名变成「直播间 12345」。之后从主进程打开的小窗和置顶弹幕窗（index.ts:843/850 读 rooms.info().anchorName）标题也是「直播间 12345」。名字要等下次刷新成功或重开栏才回来。
- **建议**：refresh reducer 和主进程 patchInfo 都按 adopt 的规则合并：新读 anchorName 为空时沿用旧值（anchorFace 同理）。也可以在 roomRefresh 里 patchInfo 之前，用 rooms.info() 的旧名补上空名。
- **复核**：room.ts:83-95：备用分支里，批量查房处于暂停（room-base.ts:16 直接 throw refusal）、4 秒超时或没有这间时，anchorName 为 ''，且结果不带 anchorFace 键。live-monitor.ts:130 的 refresh 返回 {...info, title, titleUnavailable, liveStatus}，anchorName 仍是 ''（accept 在 136 行沿用旧名，但只写进自己的快照，不进返回值）。之后有两处把空名写进去：index.ts:804 的 rooms.patchInfo（rooms.ts:397 是 Object.assign），把 '' 写进连接持有的 info；渲染端 useRooms.ts:86 的 {...r.info, ...info}，把栏的 anchorName 盖成 ''。结果 RoomColumn.tsx:249 的栏标题变成「直播间 N」；index.ts:843/850 的小窗和置顶窗、player-view.ts:66/249 的画面标题读 rooms.info().anchorName，也一样变成「直播间 N」；RevenuePanel 的赠送对象改显示「主播 UID …」。join 走 adopt（rooms.ts:378），后台补读走 fillRoomView（roomFill.ts:27），这两条都只补缺，唯独刷新没有。roadmap.md:2098 只写了打开时批量也失败「就和原来一样空着」，没提已有名字的房间刷新后会丢名。roadmap.md:2394 说用户正是在风控等待时点刷新，所以这不是罕见路径。

#### #3　动态轮询遇到 -101 后，只要复查没确认失效，就一直停在「需要登录」

低 · 缺陷 · 成本 M · `src/main/dynamics-monitor.ts:402` · 来自 `ac2cd55`

- **问题**：ac2cd55 让动态遇到 -101 时调 auth.recheck()。可 loginRequired=true 一旦设上，只有 accountChanged() 或关掉再打开动态提醒才会清，schedule() 在 loginRequired 时直接 return。nav 说仍已登录时（roadmap 2083 行提到了这种情况），或者 recheck 因为 30 秒内刚查过而直接跳过时，都不会有账号变化，动态就永远不再轮询，也不会再复查。
- **怎么遇到**：顶栏显示已登录，动态接口某次回了 -101，而 nav 正常（或 nav 在 20 秒前刚成功过，recheck 被节流跳过）。之后动态面板一直显示需要登录、不再刷新；顶栏仍是已登录，也没有任何入口能让它恢复，只能重启或手动开关动态提醒。
- **建议**：给 loginRequired 一个出口：recheck 查完仍是同一账号时通知动态清掉 loginRequired、按退避重新排一次；或者 loginRequired 时按较长间隔（比如 5 分钟）再试一次，不要永久停掉。

#### #4　窗口 ≤980px 时「登录状态未确认」被隐藏，顶栏只剩一个不知道在重试什么的「重试」

低 · 界面显示 · 成本 S · `src/renderer/src/styles/messages.css:171` · 来自 `ac2cd55`

- **问题**：ac2cd55 新增的未确认状态复用了 .account-hint 来写「登录状态未确认」。messages.css 在 max-width: 980px 下把 .account-hint 整个 display:none，这条规则原本是给匿名提示「未登录时部分用户名会打码」用的。于是 761–980px 时顶栏右侧只有「↻ 重试」和一个扫码图标，≤760px 时只剩两个图标，看不出是登录状态没查到。
- **怎么遇到**：125% 缩放、窗口宽 900px 时，启动时断网：账号区没有头像、没有说明，只有一个「重试」胶囊按钮。用户看不出要重试的是登录检查，只有悬停才能看到 title「重新检查登录状态」。
- **建议**：窄窗口下给未确认状态单独留一个短标识：比如未确认的 hint 换一个类名不受 980px 规则影响，或者把「重试」的可见文字改成能说明对象的最短写法（如「登录重试」），并在 fit 场景里对 900px 做一次断言。

#### #5　B 站 HTTP 5xx 时，canonical 把房间判成「没有找到直播间」

低 · 缺陷 · 成本 S · `src/main/index.ts:293` · 另见 #7

- **问题**：canonical 的注释写的是「B 站回答了、房间不存在」才报不存在。但 http.ts 的 statusError 把 HTTP 503/502 也做成了 BiliApiError(code=5xx)，它不在 RISK_CODES 里，于是命中 `error instanceof BiliApiError && !RISK_CODES.has(...)`，被说成「没有找到直播间」。同一提交里 auth.ts 的 transientPollError 已经把 5xx 当作暂时不可用，两处判断不一致。
- **怎么遇到**：在设置里把一个短号加进自动录像列表（recorderAuto，on=true、fromNext=false）时，B 站的 getInfoByRoom 和 room_init 都回 HTTP 503：界面报「没有找到直播间」，房间没加进列表，可房间其实存在。
- **建议**：canonical 只在 B 站业务码表示房间不存在时报不存在（code 为负数、不是 HTTP 状态码，也不是风控码）。HTTP 4xx/5xx 和网络错误一律返回 undefined。

### 主进程外壳、IPC 来源校验、三条高危

#### #6　登录文件启动时读取被占用就当作没有登录，随后游客 Cookie 覆盖掉原登录

中 · 缺陷 · 成本 S · `src/main/bili/cookies.ts:40`

- **问题**：6f532ea 针对「被杀毒或索引占用」把 session.bin 的写入改成 atomicWrite 并加了重试，风险词典和 settings.json 的启动读取也加了 retryWhileHeld，被占用时还会保住原文件；同类的 CookieJar.load 却漏了：readFile 的任何错误（EBUSY/EPERM/EACCES）都直接走「No stored session yet」返回，也不设 preserveUnreadableSession。接着 ensureBuvid（auth.ts:168）或任一带 Set-Cookie 的请求（http.ts:112，此时 SESSDATA 为 undefined，判断成立）会调 jar.save()，用只含游客 buvid 的会话把 session.bin 原子替换掉。
- **怎么遇到**：启动时杀毒软件或索引器正好独占打开 session.bin → readFile 报 EBUSY → 界面显示未登录 → 连房间前 ensureBuvid 取到 buvid3 后 save() → session.bin 被写成游客会话。之后重启也还是未登录，用户只能重新扫码，而且界面上没有任何「登录文件读不到」的提示。
- **建议**：load 里像词典那样用 retryWhileHeld 读取；重试后仍不是 ENOENT 的错误，按「无法读取」处理：设 preserveUnreadableSession = true，并报告 mode:'error'（「本地登录信息无法读取（原文件已保留）」），这样游客 Cookie 就不会盖掉原文件。补一个只读或占用 150 ms 的用例。
- **复核**：cookies.ts:40-44 的 readFile 被 catch 住后一律 return，不看错误码，也不设 preserveUnreadableSession、不调 report，状态停在 mode:'unknown'。随后 auth.ts:151-168 的 ensureBuvid 因为没有 buvid3 去取设备 Cookie 并 void jar.save()（rooms.ts:160 和 index.ts:732 在连房间时调用）；save() 在 cookies.ts:107 只在 preserveUnreadableSession 为真时拦，此时为假，于是 atomicWrite 把只含 buvid 的会话写进 session.bin。我在 scratchpad 写了一个 bun 测试（没动仓库），用另一个 PowerShell 进程以 FileShare.None 独占 session.bin 600 ms：readFile 报 EBUSY，load 之后 SESSDATA 是 undefined、状态是 unknown、没有任何通知；释放后 set('buvid3') 再 save，重新 load 读到 SESSDATA undefined，buvid3=guest，原登录被覆盖。同一次提交 6f532ea 给 risk-dictionary.ts:19 和 settings.ts:77 的启动读取都加了 retryWhileHeld，登录文件的读取没有加。roadmap 2116-2131 和 architecture.md 第 45 行只写了登录文件改用原子写、词典启动读取会重试，没有说登录读取有意不重试；审计第 105 行同类问题（写入）定为「中」。触发要碰上独占锁，概率低，但后果是登录悄悄丢掉、必须重新扫码，所以定为 medium。

- **#7**　加入自动录像时 B 站临时出错会被报成「没有找到直播间」并拒绝加入（`src/main/index.ts:293`）　同 #5。

### 本地记录

#### #8　记录盘未连接时，缩短保留时间的确认按临时库计数，显示的「现有 N 条」远少于实际会删的

中 · 缺陷 · 成本 S · `src/main/data-ipc.ts:76` · 来自 `e16262e`

- **问题**：history:expired-count 直接用 archiveClient 当前打开的库来数。记录目录不可用时，这个库是 history-offline.sqlite（临时库），数出来只有本次运行收到的几条，或者是 0。可是保留期限保存在 settings.json 里，是全局生效的：下次启动连上记录盘后，sessionReady 会调用 setRetention，真正的库照样按新期限删除。同一提交里，管理页清空在临时库时会改写成「仅删除临时记录」，这条兄弟路径却没有处理。
- **怎么遇到**：记录放在移动硬盘上，有 100 万条超过 30 天。某次没插硬盘就启动，应用改用临时库。在设置里把保留时间从「全部保留」改成 30 天，点「保存」，确认条显示「早于 30 天的记录会被删除，无法恢复（现有 0 条）」。用户以为不会删什么，点了「确认保存」。下次插上硬盘启动后，约 30 秒内开始分批删掉这 100 万条，无法恢复。
- **建议**：在 handler 里判断 temporary()：是临时库时不给条数（返回 null 或直接抛错，界面就只写天数），或者在确认文字里写明「记录盘未连接，无法统计」。在 history 场景里补一条临时库下的断言。
- **复核**：index.ts:152/161：记录目录不可用时 records.file = userData/history-offline.sqlite，ArchiveClient 就开这个库；data-ipc.ts:76-80 的 history:expired-count 直接调 archiveClient.expiredCount，没有看 temporary()（同文件第 61 行 rooms 有看）。archive-client.ts:79：临时库还不存在时直接答 0。保存时 index.ts:664 的 setRetention 只作用于临时库，但 historyKeepDays 写进了 settings.json；下次连上记录盘启动，index.ts:178 sessionReady 会用同一期限调 setRetention，真正的库按新期限分批删除。SettingsDialog.tsx:451 照样显示「（现有 0 条）」或只算临时库的条数。roadmap.md:2143-2144 只给管理页清空加了临时库的说法（「仅删除临时记录」），2144 只记录了「从没保存过记录时答 0」，没有提临时库；audit 里也没有把这一点记成取舍。场景能走通。

#### #9　缩短期限的确认条出现后，再改出无效项时「确认保存」点了没反应，也没有提示

复核驳回 · 界面交互 · 成本 S · `src/renderer/src/SettingsDialog.tsx:182` · 来自 `e16262e`

- **问题**：点「保存」后底部换成保留期限的确认条，侧栏仍然可以切换分类、修改其他输入。如果这时把某一项改成无效值，「确认保存」会调用 save(true)，但函数开头的 `if (busy || !valid) return` 直接返回。确认条那一分支不显示「请先修改左侧标记的项目」，所以按钮看着可以点，点了什么也不发生。
- **怎么遇到**：在「记录与缓存」把保留时间改成 30 天，点「保存」，出现确认条。切到「提醒」，把轮询秒数清空（无效）。点「确认保存」：没保存、没报错，确认条原样留着，只有侧栏多了一个小红点。
- **建议**：确认条分支在 !valid 时也显示「请先修改左侧标记的项目」并禁用「确认保存」；或者在 valid 变为 false 时 stopAsking()，退回普通的保存按钮。
- **复核**：ConfirmActions.tsx:14：确认组的 onBlur 在焦点移出组外、对话框仍打开时调用 onCancel（这里是 stopAsking）；第 21 行的「取消」带 autoFocus，所以确认条一出来焦点就在组里。在 SettingsDialog 里，valid 只取决于用户输入的 state（第 126-146 行），没有任何 effect 或异步回调会改这些值。要把某项改成无效，就得点侧栏分类按钮或聚焦某个输入框，这一步焦点离开确认组，确认条立即收起，回到普通的「保存」按钮，第 454 行的「请先修改左侧标记的项目」也会照常出现。保留时间下拉框的 onChange 也先 stopAsking（第 415 行）。所以「确认条还在、项目已无效、点确认保存没反应」这个状态到不了。

#### #10　有待执行的换位置时，启动会把目标和源文件夹各同步探测两遍，网络盘不可达时卡顿时间翻倍

低 · 性能 · 成本 S · `src/main/index.ts:150` · 来自 `9817d75`

- **问题**：9817d75 在 prepareRecords 之前加了 recordsToStage(userData)。它对 from 和 to 各同步做一次 usable()（mkdirSync 加 accessSync）。返回 undefined 时，紧接着同步执行的 prepareRecords 又对同样的文件夹做一遍 reachable()/usable()。index.ts 第 142 行的注释说明，慢盘或已断开的网络共享会在这里挡住启动，现在要挡两次。返回有搬移时，stageRecords 里还会再探测第三次。
- **怎么遇到**：把记录位置改到 \\NAS\share\kaleido，重启前 NAS 关机。下次启动时，recordsToStage 里的 mkdirSync 先等一轮 SMB 超时（几十秒），返回 undefined；prepareRecords 的 usable(to) 再等一轮。窗口出来前的空白时间比改动前多一倍，日志里的 took X ms to check 也会翻倍。
- **建议**：让 recordsToStage 只读位置文件、做 existsSync 判断，不调用 usable()（可写性交给后面的 prepareRecords 或 stageRecords 的复制去暴露）；或者把第一次探测的结果传给 prepareRecords 复用。

#### #11　history:expired-count 的按房间分支没有任何调用方

低 · 无效代码 · 成本 S · `src/main/data-ipc.ts:79` · 来自 `e16262e`

- **问题**：IPC、preload、BiliApi 类型（types.ts:611 注释写着「of one room」）、ArchiveClient 和 ArchiveStore.expiredCount 都支持传 roomId，还专门写了房间号校验。但渲染层唯一的调用在 SettingsDialog，从不传 roomId。roadmap 也写明「设置里每个房间的期限确认没有加条数」。这条分支看起来像是每房间确认在用，实际上是没有调用方的死代码，后续维护时容易被误以为已经接上。
- **怎么遇到**：维护者看到类型注释，以为 HistoryManager 的每房间期限确认已经显示条数，改每房间确认逻辑时就不会补这块；或者以为可以放心改这个分支的语义，实际上它从没被调用、也没有界面测试覆盖。
- **建议**：要么在 HistoryManager 的 keep 确认里接上 expiredCount(days, roomId) 并显示条数；要么删掉 roomId 参数和相关校验，类型注释只描述全局用法。

### 录像与取流代理

#### #12　录像遇到加密或锁定的直播间会整场重连，占着名额，还每 15 秒查一次房

低，审查者报的是中 · 缺陷 · 成本 S · `src/main/recorder/recorder.ts:521`

- **问题**：f9ff876 给加密、锁定的直播间加了 StreamUnplayableError('restricted')，播放器收到后不再重试。79b64c3 的放弃计数却只认 UnsupportedStreamError 和 NoStreamAddressError：restricted 会把 unsupported 清零，接着走到 live === undefined && !unsupported 这一支，去批量查房。查到 liveStatus 1，就按断流重连处理，一直重试到下播。roadmap 2186 行只写了录像对 unsupported 和没有地址这两种会停，restricted 没有对应的取舍记录。也就是说，播放器这条路修了，录像这条同类的路漏了。
- **怎么遇到**：把一个加了密码的直播间放进自动录像列表，或者在它的面板里点「开始录像」。它开播后，取流每次都抛「直播间已加密」：录像一直停在「连接中（直播间已加密）」，整场直播都占着 8 个名额中的一个。每轮重连（退避最长 15 秒）都会多发一次批量查房，正是 4982878 想少用的那个共用接口，查多了会被拒，一拒就是 10 分钟，动态、开播提醒、其他房间的开播检测会一起停摆。手动开始的这一路也不会变成出错，用户只能自己去停。
- **建议**：在 run() 的 catch 里把 error instanceof StreamUnplayableError && error.reason === 'restricted' 归进 unsupported 计数，或者直接设 session.failure = problem 并结束（加密和锁定重试也不会变）。同时不要再为它发批量查房。recorder.test.ts 补一项：取流一直抛 restricted 时，手动和自动列表两条路都会停下，并且 rooms 的调用次数不随重试增加。
- **复核**：逐步追了一遍。bili/stream.ts:150-151 在 liveStatus 1 且 encrypted 或 is_locked、又没有流时抛 StreamUnplayableError('restricted')；录像用的 playInfo 就是 index.ts:287 的 getPlayInfo，走同一个 parsePlayInfo。recorder.ts:519-523 的 catch 只认 UnsupportedStreamError 和 NoStreamAddressError，restricted 会把 unsupported 置 0，offline 为 false（不是 StreamOfflineError）。到 566-567 行，live 为 undefined、!unsupported 成立，于是调用 deps.rooms([roomId])，也就是 room-base.ts 的 readRoomBatch，不带缓存，每次都发 getRoomBaseInfo。查到 liveStatus 1 时 live 为 true，不会进 573 行的结束分支，走到 585-589 行：attempt++，phase 为 connecting/reconnecting，message 为「直播间已加密」，按 BACKOFF_MS 等最多 15 秒后再来，一直到下播。整个过程 session 都在 sessions 里，占着 MAX_RECORDINGS 的一个名额。手动开始的一路不会设 failure；下播后 StreamOfflineError 让它 waits=true，下一场再重复一遍。自动列表的一路下播后进冷却，下一场也一样。readRoomBatch 碰到 RISK_CODES 会把所有共用这个接口的功能停 10 分钟（room-base.ts:21-23），这一点属实；但「查多了必然被拒」没有实证，算推测。roadmap.md:2186/2194 的取舍只写了录像对 unsupported 和没有地址的处理；2438 只写了播放器对加密、锁定不重试，没有提录像怎么办，所以不算已决定。降为 low 的理由：一是这是已有行为，不是回归。git show f9ff876 能看到，加密房原来抛的是普通 Error('没有取到直播流，请稍后重试')，录像本来就这样重试，f9ff876 只是漏了给录像补上同类处理。二是只有带密码的直播间（或在播且被锁定的）才会遇到，很少见。三是 roadmap.md:2444 记着「真实加密、锁定直播间的取流回复」没有实测过。

### 付款、预约、发送可靠性

#### #13　付款前读取期间打开退出确认框，预约 SC 直接作废为「未发送」，没有按文档回到等待

中 · 修复带来的回退 · 成本 S · `src/main/sc-reservations.ts:691` · 来自 `038220e`

- **问题**：038220e 的本意是：退出确认框打开时（包括付款前最后读取期间），SC 倒计时停下，回答「取消」后重新计满 10 秒（revenue.md:77、reservations.md:38/63 都这样写）。实现只在 ScReservationService 自己的 waitForPayment 和 beginSubmission 里认 paused。但 confirmLeaving（app-lifecycle.ts:82-83）会同时调用 revenue.pause()，而 RevenueService 的 quote()（revenue.ts:138/149）、confirm()（:162）以及 POST 前的回调（:206）都会先走 unlocked()，paused 时抛出普通 Error「确认已失效，未发送」，执行不到 beginSubmission。pay() 的 catch 这时看到 phase 仍是 'checking'，于是 finish(task, 'failed', '未发送：确认已失效，未发送')。也就是说，只要确认框在这一两秒的报价或核对读取期间打开，预约就会作废，不会回到等待，提示文字里「未发送」还说了两遍。测试 'visibility, consent and exit are checked at the last possible moment' 的 exit 分支能通过，是因为夹具里的 pay 替身只做了 `await preparing; beforeSubmit()`，没有模拟 RevenueService 的 pause 检查，所以这个测试本身就不会失败。
- **怎么遇到**：预约 SC 的 10 秒倒计时结束，进入 pay()，正在 revenue.prepare 读房间、余额和档位（1–2 秒）。这时用户点了窗口关闭，或从托盘选退出。因为有进行中的预约，弹出原生确认框，reservations 和 revenue 同时被暂停。quote() 在 unlocked() 处抛出「确认已失效，未发送」，预约变成 failed，界面提示「未发送：确认已失效，未发送」。用户在确认框里点「取消」想留下，但预约已经没了，不会重新倒计时。这个方向不会多付款，但用户明确选择保留的预约丢了，表现也和文档、设置页的说明不符。
- **建议**：在 pay() 的 catch 里，如果 `!task.submitted && this.current(task) && this.paused && task.state.action === 'superchat'`，就改为 awaitCountdown(task, EXIT_PAUSE)，不再 finish。更稳的做法是让 RevenueService 在 paused 时抛一个带类型的错误（例如 PaymentPausedError），pay() 按类型分支。同时补一个测试：用真实的 RevenueService 加 payThroughRevenue，在 prepare 中途 pause()，断言任务回到 countdown（message 为「等待退出确认」），resume 后重新计满 10 秒，只付一次。
- **复核**：逐步追踪：app-lifecycle.ts:82-83 的 confirmLeaving 同步调用 reservations.pause() 和 revenue.pause()，两者一起暂停、一起由 resume() 解除（:66）。sc-reservations.ts pay() 只在第一次 roomInfo 读完后（:676 waitForPayment）认 paused；之后进入 payThroughRevenue（:79-101）→ revenue.prepare → quote()，在 bili/revenue.ts:138/149 调 unlocked()，:73 在 paused 时抛普通 Error('确认已失效，未发送')；进入 confirm 后 :162 也查，POST 回调里 :206 的 unlocked 排在 :216 beforeSubmit 之前。所以生产环境里 beginSubmission 的 paused 分支（sc-reservations.ts:703-707）走不到，SC 永远先被 RevenueService 拒绝。pay() 的 catch：不是 ReservationPaymentBusy，phase 仍是 'checking' 不是 'countdown'（:691），于是 :693 finish(failed, '未发送：确认已失效，未发送')，「未发送」说了两遍，用户点「取消」后 resume() 时任务已结束。index.ts:388 直接用 payThroughRevenue(revenue)，中间没有包装。跑了 bun test tests/revenue.test.ts -t "native exit prompt"（1 pass）：revenue.test.ts:82-86 证明 pause 后 confirm 以含「失效」的普通错误拒绝。sc-reservations.test.ts:44 的 pay 替身只做 `await preparing; beforeSubmit()`，没有 revenue 的 pause 检查，所以 :780 测试的 exit 分支在真实路径坏掉时也能通过。文档说的正好相反：revenue.md:77、reservations.md:38/63 都写了；roadmap.md:383 明确写「付款前最后读取期间打开退出确认框，也回到等待，回答「取消」后重新计满 10 秒」。revenue.pause() 从 2776158 起就有，早于 038220e，所以这次修复在真实路径上从来没生效。审查文档 :176 只记了原来的「倒计时中打开对话框会作废」并标为已修，不是有意保留的取舍。结果方向是不付款，但用户选择保留的预约丢了，和文档承诺不符，定为中。

#### #14　+1 排队或核对回显期间，右键菜单和键盘的「+1」没有置灰，点了没有任何反应

低 · 界面交互 · 成本 S · `src/renderer/src/MessageMenu.tsx:35` · 来自 `e1d6548`

- **问题**：e1d6548 让 +1 在发送间隔内排一条、unconfirmed 时一直锁到回显核对结束，期间用 `.event-list[data-repeating]` 把悬停的 +1 置灰。但置灰只靠 CSS（opacity 加 pointer-events:none），而且只作用于悬停按钮。右键菜单的「+1 发送一次」没有收到 repeating，仍然可以点。悬停按钮没有 disabled，键盘 Tab 到它按 Enter 也能触发。这两种触发都会进入 RoomColumn.repeat，在 `if (repeatLock.current ...) return` 处直接返回，不排队，也没有任何提示。features.md:51 和 release-1.3.3.md 写的是「（包括右键菜单的「+1 发送一次」）……期间 +1 置灰」，和实际不符。
- **怎么遇到**：在复读潮里对弹幕 A 点悬停 +1，正好在 1.5 秒间隔内，这条进入排队；或者 A 的发送没收到回执，进入最长约 6 秒的回显核对。这期间对弹幕 B 右键选「+1 发送一次」，或用键盘聚焦 B 行的 +1 按 Enter。菜单项看起来可用，点完菜单关闭，B 没有发出，也没有任何提示。用户会以为已经 +1 过了。
- **建议**：给 MessageMenu 传入 repeating，repeating 为真时把「+1 发送一次」设为 disabled。MessageActions 的 +1 按钮在 repeating 时也加 disabled（或 aria-disabled 加提示），不能只靠 CSS 的 pointer-events。另一种做法是在 repeat() 被锁拒绝时给一条「上一条 +1 还在发送」的提示。

### 收藏动态与评论

#### #15　评论草稿只按动态 id 保存、不分账号，换号后会带出上一个账号写的评论和回复对象

低，审查者报的是中 · 缺陷 · 成本 S · `src/renderer/src/replyDrafts.ts:17` · 来自 `c1d8da4`

- **问题**：replyDrafts 的 drafts 和 sending 两个表都只用动态 id 作键，存在模块内存里。换号时 CommunityPanel 按 uid 重新挂载，但这两个表不会清空，新挂载的 DynamicDetail 用 readDraft(initial.id) 读回上一个账号的正文和 answer（回复谁）。同一个仓库里弹幕草稿（drafts.ts 的 keyOf(uid, roomId)）和发送历史都按账号分开存，release-1.2.7 也写明「切换账号看不到别的账号的草稿」，这里和它不一致。
- **怎么遇到**：账号 A 打开动态 X，点某条评论的「回复」，写到一半按 Esc 离开；或者正赶上发送前换号，被「登录账号已变化」拒绝，草稿留着。然后切到账号 B（或者退出后用别的号登录），打开同一条动态 X：输入框里是 A 写的话，上面还显示「回复 @某某」，B 只要点一下「发布」，就会用 B 的身份发出 A 的内容。
- **建议**：草稿和发送标记都改用 `${uid}:${dynamicId}` 作键（DynamicDetail 已经拿得到 uid），做法和 drafts.ts 一样。或者在账号变化时清空 drafts 和 sending。再补一条单元测试：换了 uid 后读不到原来的草稿。
- **复核**：replyDrafts.ts:13-17 的 drafts/sending 都只用动态 id 作键，模块级 Map，全仓库没有任何地方按账号清空（grep dropDraft 只有测试在用；account.ts、main/account-scope.ts 都不碰它）。App.tsx:825 的 CommunityPanel 按 uid 作 key 重新挂载，但模块内存不随之清空；DynamicDetail.tsx:128-129 挂载时 readDraft(initial.id) 直接读回 text 和 answer。换号是同一渲染进程内退出再扫码（无 reload），dynamic-interactions.ts:193-194 发送前 check() 拒绝时走 endSending(false)，草稿保留。对照 drafts.ts:11 keyOf(uid, roomId) 和 roadmap.md:1989「切换账号看不到别的账号的草稿」，评论草稿没有沿用；roadmap.md:354 只写了「本窗口内存、最多 50 条」，没有写跨账号共享是取舍。条件：B 的关注流里也得有这条动态（缓存换号清空后要重新出现）。严重度定低：内容和「回复 @某某」都显示在输入框里，B 要自己点「发布」才会发出，不会自动发送。

#### #16　在没展开的评论下回复后点「更多回复」，第 1 页会把自己刚发的回复替换掉，直到翻到最后一页才再出现

低 · 修复带来的回退 · 成本 S · `src/renderer/src/DynamicDetail.tsx:247` · 来自 `25f3098`

- **问题**：threadWithReply 给没读过的线程设 page 0、hasMore 为真，「更多回复」于是调用 openThread(reply, 1)。openThread 处理 page === 1 时把 before 设成 []，整份 items 换成第 1 页的结果。x/v2/reply/reply 默认按时间从旧到新排，刚发的回复在最后一页，所以点完「更多回复」后，用户刚看到的那条自己的回复从线程里消失了，要一直往后翻才能再看到。roadmap 只写了「第 1 页替换掉预览」，没提到自己的回复也会被替换掉。
- **怎么遇到**：一条评论有 50 条回复，预览显示 3 条，还没展开。在它下面回复「好」，线程显示「预览 3 条 + 好」和「更多回复」。点「更多回复」后只剩最早的 10 条，「好」不见了，要再点 4 次「更多回复」才回来。用户会以为回复没发出去，再发一次。
- **建议**：在 threadWithReply 里给自己发的回复做标记，比如另存一份 own ids。openThread 读 page 1、并且原来 page 为 0 时，把第 1 页里没有的自己的回复接在后面保留，等后续某一页带回同一个 id 时再去重。

#### #17　标签开着时一律不弹新动态提示，但评论页盖住列表、或者列表已经往下滚时，新卡片根本看不见

低 · 界面交互 · 成本 S · `src/renderer/src/useDynamics.ts:52` · 来自 `25f3098`

- **问题**：现在只要 watching（DynamicsFeed 挂着）、页面可见、窗口有焦点，提示条就不弹。理由是「新卡片带入场动画出现，未读点已经说明」。但评论页 .dynamic-detail 是 absolute inset:0、z-index 3，整块盖在抽屉上（dynamics.css:126），连标签上的未读数也一起盖住了；列表已经往下滚、或者按人或按类型筛掉了新卡片时，入场动画也不在视野里。系统通知默认是关的，这几种情况下新动态没有任何醒目的提示。
- **怎么遇到**：打开动态标签，点开某条动态在评论页里读评论，这时一位收藏主播发了新视频。本轮的 notice 被 return 吞掉：评论页挡着列表和标签数字，系统通知也默认关闭，用户只能等回到列表才发现，有可能一直错过。
- **建议**：让 DynamicsFeed 把「列表顶部是否在视野内、并且评论页没开」报给 useDynamics，比如一个模块级的 visibleTop 标记，用的就是标记已读时用的那个 IntersectionObserver，只有满足时才不弹。评论页开着、列表滚开了或者被筛选挡住时照常弹提示条。

#### #18　评论发送途中继续输入的字，发布成功后会被清空（重开的评论页也一样）

低 · 缺陷 · 成本 S · `src/renderer/src/DynamicDetail.tsx:134` · 来自 `c1d8da4`

- **问题**：发送期间输入框不锁，只有「发布」不可点。原来那个页面在成功后无条件执行 setText('')（第 288 行）；c1d8da4 新加的 onSendEnd 回调对重开的页面同样无条件 setText('')，endSending(true) 也会把 drafts 里这一条整条删掉。发送开始后用户新打的字因此丢失。弹幕输入区在 2026-11-17 修过同一类问题（「慢发送回执误清新草稿」，按编辑版本判断要不要清），评论这里没有沿用那个做法。
- **怎么遇到**：网络慢时发出评论「第一句」，等回执的时候接着打「第二句还没写完」；或者先按 Esc 离开再重开，评论页显示发送中，再接着改。回执成功后输入框变空，「第二句还没写完」没了，草稿里也找不回来。
- **建议**：startSending 时记下当时发出的文本或者一个编辑版本号。成功后只在当前文本仍然等于发出的那段时才清空输入框和草稿，否则保留新内容，只去掉回复对象（answer）。

### 播放器与删除旧版画面

#### #19　置顶窗被上限拒绝时，原因文字直接压在桌面上，浅色背景下看不清；锁定后「播放」点不到

低，审查者报的是中 · 界面显示 · 成本 S · `src/renderer/src/PlayerSurfaceRemote.tsx:41` · 来自 `72eccc1`

- **问题**：72eccc1 让置顶窗在被播放上限拒绝时一直显示「已播放 N 路，请先暂停其他画面或调高上限」和「播放」。这段文字沿用 .player-surface 的 #ccc，但 .overlay-video .player-surface 是透明底，下面只有置顶窗画面页的底色（默认是 25% 的黑）。置顶窗自己的弹幕行和空状态都加了 text-shadow，这段没有。另外 .overlay.is-locked 只藏了控制条和 hit-area，没藏这个按钮：锁定时窗口点击穿透，按钮却照样显示。原来的「画面加载中…」也是这样画的，但它很快就消失；现在这段文字会一直留到用户处理。
- **怎么遇到**：设置上限为 1，已有一路在播。把置顶窗开在另一房间并打开画面，底色保持默认 0.25，窗口放在白色网页或浅色桌面上：#ccc 叠在约 rgb(191,191,191) 上，对比度约 1.1:1，读不出原因。锁定置顶窗后「播放」还在，点下去却落到后面的程序上。
- **建议**：给 .overlay-video .player-placeholder 加和 .overlay-empty 一样的 text-shadow，或者垫一块半透明深色底；锁定时隐藏其中的按钮（.overlay.is-locked .player-placeholder button），只留原因文字。
- **复核**：PlayerSurfaceRemote.tsx:37 的原因文字放在 .player-placeholder 里，颜色来自 integrations.css:7 `.player-surface{color:#ccc}`，placeholder（integrations.css:44、player.css:395）和 community.css:277 `.overlay-video .player-surface{background:transparent}` 都没有改颜色或加阴影；community.css:275 `.overlay.has-video{background:transparent}`，所以文字下面只有画面页的 `.player-surface.overlay-picture{background:rgb(0 0 0 / var(--player-backdrop))}`（integrations.css:68），底色默认值 shared/overlay.ts:65 是 0.25。被拒时画面页处于 idle 状态，只剩这层底色。白色背景上合成后约为 rgb(191,191,191)，#ccc 的相对亮度 0.604，191 灰是 0.521，对比度 (0.654)/(0.571)≈1.15:1。overlay.css:1 写明置顶窗的文字靠描边保证在任何背景上可读，.overlay-line(:37) 和 .overlay-empty(:74) 都有 text-shadow，这段没有。锁定：overlay.ts:228 `setIgnoreMouseEvents(locked,{forward:true})` 让点击穿透，community.css:282 只隐藏 .live-player-bar 和 .player-hit-area，placeholder 里的「播放」锁定后照样显示却点不到。roadmap:551 和审查文档 277 行只记录了显示原因加「播放」的做法，没有把可读性或锁定当成取舍记下。触发要同时满足：到了上限、开着置顶窗画面、背景是浅色，所以算低。

#### #20　被拒房间的最后一处位置消失时主进程收不到 detach，refused 和位置残留，对应单测靠直接调 detach 才通过

低 · 检查盲区 · 成本 S · `src/renderer/src/playerRegistry.ts:183` · 来自 `72eccc1`

- **问题**：一路画面被上限拒绝后，acceptView（收到带 error 的状态）和 flush 的出错分支都会把 room.told 设回 undefined。之后最后一处位置被拆掉时，report() 走到 `if (told) detach(...)`，因为 told 是 undefined，不发 detach。主进程那边，this.surfaces 里这条位置一直留着，dropRefusals 不会执行，refused 里的原因也一直在，state(roomId).error 也一直有值，直到关房或页面重载。单测「the reason goes with the last surface that showed the refused room」是直接调 service.detach 的，真实页面在这种情况下根本不会发这个调用，所以测试按构造必然通过，覆盖不到实际链路。
- **怎么遇到**：房间 202 只在置顶窗里开着画面，栏里没开播放器。上限已满，画面被拒，置顶窗显示原因。用户直接关掉置顶窗，或关掉它的「画面」，期间页面没有再上报过位置：主进程的 refused[202] 和 dom-202 这条位置都留着。之后有空位时再给置顶窗打开 202 的画面，PlayerSurfaceRemote 先用 viewState 读到旧的「已播放 1 路…」和「播放」，等主界面安放成功才换掉。
- **建议**：report() 在 surfaces 清空时，只要这个房间曾经发过 attach 就发 detach，比如用单独的 attached 标记代替 told 判断；或者 acceptView 清 told 时保留「主进程已知这个位置」的状态。单测改为经由注册表的 report 路径驱动，不要直接调 detach。

#### #21　command() 里「播放页只许发 play/pause」的分支删旧版后已不可达，单测用不可能出现的配置在测它

低 · 无效代码 · 成本 S · `src/main/player-view.ts:98` · 来自 `2e536a0`

- **问题**：2e536a0 之后，托管播放的只能是主窗口（declare 只接受主窗口），而主窗口一定在 uiWindows() 里，trusted 恒为 true。`!trusted && hosts(...)` 这条分支永远走不到，注释「The page that plays the room may pass on the system's 播放 and 暂停 keys, and nothing else」写的是一条实际不存在的限制：主界面什么命令都能发。单测「the room's own player passes on ... and nothing else」用 setup({ pageTrusted: false }) 把主界面从 uiWindows 里拿掉，测的是现在不可能出现的配置。媒体键真正走的路径（受信任的主界面发 play resume）在这个用例里没被覆盖。
- **怎么遇到**：维护者读注释和单测，会以为媒体键命令受「只能 play/pause」的约束，于是在主界面上依赖这条约束做别的事，比如放宽其他检查。实际上主界面发 volume、shift 等都照样生效。单测在 pageTrusted:false 下通过，不能说明真实配置下的行为。
- **建议**：删掉 non-trusted 分支和 hosts 在这里的用法，改写注释；把单测改成 pageTrusted 为 true（真实配置），只保留「resume 不重启正在播的房间」「resume 带回声音」这些断言。

#### #22　单画面模式：暂停键之后从栏里播放了别的房间，再按系统播放键会把它停掉换回原房间

低 · 缺陷 · 成本 S · `src/renderer/src/LivePlayer.tsx:711` · 来自 `72eccc1`

- **问题**：播放键只看被暂停的房间自己「之后有没有被别的方式播放」（plays 计数和 phase）。另一房间开始播放时，只有在它出声的情况下才会清掉 held（claimMediaKeys 里的 keys.held = []）。单画面模式下，A 被暂停键停下后 listening 为空，这时播放 B，policy.open 判定 B 不出声，B 不会认领按键，held 仍是 [A]。再按播放键，A 以 resume 方式 open：单画面会清空 playing，于是 B 被停掉，A 带声音回来。
- **怎么遇到**：模式设为单画面，A 在播且出声。按键盘或系统的暂停键，A 停下。在 B 的栏里点「播放」，B 开始播放（静音）。再按系统播放键：B 被停掉、显示已暂停，A 恢复播放并出声，用户刚选的画面被换掉了。
- **建议**：resume 的闭包里再加一个条件：要求整页当前没有别的房间在播，或者主进程在 command 里对 resume 判断「单画面下已有其他房间在播就不恢复」；也可以在任意房间进入 playing 时清空 held，不只在出声的房间认领按键时清。

#### #23　删旧版后几处注释和 roadmap 仍描述旧结构

低 · 文档与代码不符 · 成本 S · `src/main/ipc-handler.ts:28` · 来自 `2e536a0`

- **问题**：ipc-handler.ts 的 ipcRefusal 注释仍写「the overlay, the picture window and the legacy picture page only what they use」，但现在只有置顶窗一页有清单，小窗是主界面的子文档。player.css:293 的注释仍写小窗是 `#popout` 页。docs/roadmap.md「多画面播放与声音」节的设计第 542 行写「每个房间有独立的播放归属和原生视图」，这是现行设计描述，不是历史记录；同节「主要代码」第 563 行还列着已删除的 playerHoles.ts。
- **怎么遇到**：维护者按 ipc-handler 的注释去找小窗或 #player 页的白名单，找不到。读 roadmap 的设计要点，会以为现在每房间仍有原生视图；按「主要代码」去打开 playerHoles.ts，文件不存在。
- **建议**：更新 ipc-handler.ts 注释，改成只有置顶窗有清单、其余非主窗口页面一律拒绝；player.css:293 改成主界面打开的小窗子窗口；roadmap 542 行改为「主界面里的同一个 <video>」，563 行去掉 playerHoles.ts、playerLayout.ts 按现状描述。

### 监控室、聚焦、置顶窗与小窗

#### #24　置顶窗的连接状态标签压在第一条轨道或最上面一行消息上

低 · 界面显示 · 成本 S · `src/renderer/src/styles/overlay.css:816` · 来自 `131a327`

- **问题**：131a327 新加的 .overlay-conn 绝对定位在 .overlay-lines 左上角（top 6px、left 10px、z-index 1、高 22px），没有给消息让出位置。飞过模式下第 0 条轨道从 top:0 开始，高 2.5em；列表模式下消息贴底排列，排满后最上面一行就在 y≈6px。所以断线、重连期间，标签会盖住这些弹幕的开头（用户名）。锁定时顶部居中的 .overlay-hint（top 10px，宽度最多到 100% - 20px）在窄窗口里也会和它重叠。
- **怎么遇到**：置顶窗设为飞过模式，字号 16，房间进入「重连中」。第 0 条轨道上的弹幕飞到左边缘时，最后约 60px 从标签下面穿过，看不清。或者列表模式下消息排满窗口，最上面一条的用户名被「重连中」挡住。或者在最小宽度下断线时按锁定，提示「已锁定，鼠标穿透。Ctrl+Alt+L 解锁」和左上角的「重连中」叠在一起。
- **建议**：给标签单独留位置：比如在 .overlay-lines 外面放一行不占轨道的状态条；或者显示标签时给 .overlay-lines 加上相应的 padding-top，并在计算轨道数时扣掉这段高度；锁定提示出现时把标签往下挪。

#### #25　聚焦或监控室开着窗口全屏时重载页面，窗口停在全屏，房间栏里没有退出入口

低 · 缺陷 · 成本 S · `src/renderer/src/App.tsx:518`

- **问题**：ccd0a35 把「谁打开谁退出」记在页面内存里的 owner，只在离开聚焦（App 的 effect）和监控室卸载时释放。按 Ctrl+R 重载（layered-window 的 reloadWindow），或界面崩溃后点「重新加载界面」，页面会直接换掉，这两处释放都不会执行；主进程在页面替换时（did-start-navigation 或 onPageReplaced）也不处理全屏。新页面不恢复聚焦，打开后是房间栏，窗口却还是全屏，owner 也丢了。房间栏没有「窗口全屏」按钮，应用也没有 F11 或 Esc 退出窗口全屏。改动前同样会这样，但这次的修复本来就是要保证离开聚焦或监控室时一并退出全屏，页面重载这条路没有覆盖到。
- **怎么遇到**：进入聚焦，点「窗口全屏」，再按 Ctrl+R 并确认重载（或界面崩溃后选「重新加载界面」）。新页面是房间栏，窗口仍铺满屏幕、挡住任务栏，屏幕上找不到退出全屏的按钮。用户只能再进一次聚焦或监控室去点「退出窗口全屏」。
- **建议**：主进程在主窗口页面替换时（app-lifecycle 的 did-start-navigation，或 render-process-gone 后重载前）调一次 mainWindow.setFullScreen(false)。也可以把 owner 记到主进程里，页面替换时按 owner 退出全屏。

### 主界面外壳、通知与设置框、消息栏

- **#26**　关掉「显示消息时间」后，悬停按钮底板错位半行，会压到上一行或下一行（`src/renderer/src/styles/messages.css:74`）　同 #50。

#### #27　聚焦模式的弹幕预览漏了两项消息栏修复：被删 SC 不标记，点「回到最新」后焦点掉到页面

低 · 缺陷 · 成本 S · `src/renderer/src/FocusNavigation.tsx:66` · 来自 `13130fc`

- **问题**：13130fc 只在 RoomMessages 上做了这两项修复：一是给 MessageRows 传 deleted={deletedSuperChats}，让被删的 SC 卡片变淡、划线并标「已删除」；二是「回到最新」按下后把焦点交给列表。聚焦模式的弹幕预览也用 MessageRows 渲染同一个房间最近 100 条（其中包括 SC），但没有传 deleted，所以预览里被删的 SC 仍是正常卡片，和右侧主栏、SC 历史对不上。预览自己的「回到最新」按钮（第 70 行）点完后 setReading(false) 会把它卸掉，焦点掉回 body，正是那次修复要解决的情况。
- **怎么遇到**：进入聚焦模式，打开房间导航预览另一个房间。该房间一条 SC 被房管删除：主栏里这张卡片标为「已删除」，预览里同一张卡片仍是普通样式。在预览里往上滚，用键盘 Tab 到「回到最新」再按 Enter：按钮消失，焦点落到页面 body，之后按 Tab 要从页面开头重新走。
- **建议**：在 FocusNavigation 里用 deletedSuperChatIds(snapshot.superChats) 算出 deleted 集合传给 MessageRows。「回到最新」点击时，如果按钮持有焦点，就把焦点交给列表：给 ul 加 tabIndex={-1}，再调 list.current.focus({ preventScroll: true })。

#### #28　设置框里点「重看引导」直接关闭，未保存的修改不问就丢

已有决定 · 缺陷 · 成本 S · `src/renderer/src/SettingsDialog.tsx:441` · 来自 `131a5cd`

- **问题**：131a5cd 让 Esc 和点遮罩在有未保存修改时先原位询问「有未保存的修改」。注释说「取消」不问，因为按钮本身说明了它做什么。但「使用说明」页的「重看引导」走的是 modal.current?.close(onReplayGuide)，直接关闭，不经过 canClose。按钮文字没有说会丢弃修改，用户在其他分页改过的内容会被悄悄扔掉。同一个对话框里三条离开路径的行为不一致。
- **怎么遇到**：打开设置，在「屏蔽与高亮」里加几个屏蔽词（不保存），切到「使用说明」点「重看引导」：设置框直接关闭，引导开始，刚加的屏蔽词没有了，也没有任何提示。同样的修改按 Esc 时会先问。
- **建议**：onReplay 先比较草稿（复用 canClose 的判断）：有改动就显示同一个「有未保存的修改 · 继续编辑／放弃修改」确认，放弃后再执行 close(onReplayGuide)；没改动才直接关闭。
- **复核**：roadmap.md:2262 已有明确取舍：「「取消」不询问：按钮本身写的就是放弃；「重新查看引导」和导入设置也照旧，说明里已写会丢弃未保存的修改。」代码与此一致：SettingsGuide.tsx:18-19 按钮正下方的提示写着「会关闭设置并丢弃未保存的修改」，onboarding.md:63 也写了「重看会关闭设置，未保存的修改不保留」。所以原文「按钮文字没有说会丢弃修改」不对。SettingsDialog.tsx:441 直接调 modal.current?.close(onReplayGuide)，不经过 canClose（Modal.tsx:62-68），这是有意的，和导入设置（:443，SettingsTransfer.tsx:93 有同样的提示）的做法一致。

### 样式与检查的两次修复

#### #29　对比度主题下，鼠标停在已选中的分段上时，选中字变成应用正文色压在系统 Highlight 底上

低，审查者报的是中 · 界面显示 · 成本 S · `src/renderer/src/styles/composer.css:191` · 来自 `d073882`

- **问题**：d073882 在 accessibility.css 的 forced-colors 段里给选中的分段写了 `.segmented button[aria-pressed='true'] { forced-color-adjust: none; color: HighlightText }`，优先级是 (0,2,1)。composer.css:191 的 `.segmented button:hover:not(:disabled) { color: var(--text) }` 优先级是 (0,3,1)，比它高，所以悬停时仍然生效。这个按钮已经设了 forced-color-adjust: none，系统不会再强制改色，于是选中块上的字变成 --text（深色主题 #ececef，浅色主题 #1b2214），压在系统 Highlight 底上。roadmap 写的是「同等权重下压过各组件自己的写法」，但这里权重并不相等。
- **怎么遇到**：Windows 开启 Aquatic、Dusk 或 Night sky 对比度主题（Highlight 是浅青或浅紫），应用主题跟随系统，因此是深色。在直播列表的模式切换或独轮车的分段控件里点一个选项，指针停在原处：选中块上的近白字压在浅色 Highlight 上，大约 1.3–1.5:1，基本看不清。点完不移开指针是最常见的情况。浅色应用主题配 Desert（Highlight #903909）时，深字压深橙底，也一样看不清。
- **建议**：在 forced-colors 段里把悬停也算进去，比如 `.segmented button[aria-pressed='true']:is(:hover, :focus-visible):not(:disabled) { color: HighlightText; }`，或者把选中规则改成 `:is(:hover, :not(:hover))` 来抬高优先级。再在 style-surface.test.ts 里加一条断言：选中规则的优先级不低于 hover 规则。
- **复核**：优先级核对：composer.css:191 `.segmented button:hover:not(:disabled)` 是 (0,3,1)（:not(:disabled) 计一个伪类），accessibility.css:22 `.segmented button[aria-pressed='true']` 是 (0,2,1)，加载顺序靠后也赢不了更高的优先级。悬停在选中项上时 color 取 var(--text)。forced-color-adjust: none 仍由 :22 设在按钮上，hover 规则没有覆盖它，所以系统不会再强制改色。accessibility.css 的 forced-colors 段也没有重设 --text，深色主题下就是 tokens.css:43 的 #ececef。按钮来自 Segmented.tsx:23（aria-pressed={option.value === value}），滑块 `.segmented > i` 在 :21 填 Highlight。用 bun 算对比度（Highlight 按 Windows 11 对比度主题取值）：#ececef 在 Aquatic #8ee3f0 上 1.24:1，Dusk #a6d8ff 上 1.28:1，Night sky #d6b4fd 上 1.51:1；浅色 --text #1b2214 在 Desert #903909 上 2.16:1。main.tsx:11 和 theme.ts:35 默认跟随 prefers-color-scheme。roadmap.md:2548 写的是「同等权重下压过各组件自己的写法」，但这里权重不相等，代码和记录矛盾。roadmap.md:2564 把对比度主题的实际样子列为未验证，并没有把它当作已接受的取舍。降为 low：只在 Windows 对比度主题下出现，而且只在指针停在选中项上时出现，移开就恢复。introduced_by d073882 正确。

#### #30　录像「等待开播」提示仍用 --warn 混出来的颜色，浅色下在淡黄底上约 4.1–4.4:1

低 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:489` · 来自 `36f3430`

- **问题**：36f3430 把警告文字统一改成 --warn-text，声明在三套浅色配色下、各自的淡底上都不低于 4.5:1。但录像的 `--record-pending: color-mix(in srgb, var(--warn) 70%, var(--text))` 没跟着改，它仍是填充档 --warn 混正文色。它被用作文字色，落在 --warn-soft 淡底上：录像面板的 `.record-panel-note.is-warn`（面板底 --surface-3，浅色下是白）和房间标题栏的 `.video-record-toggle.is-waiting` 都是这样。按 tokens 算，绿色配色约 4.37:1，粉色约 4.1–4.4:1。palette.test.ts 只查字面的 `color: var(--warn)`，这种经自定义属性间接混色的写法查不到。
- **怎么遇到**：浅色粉色配色下，主播没开播时点「开播后录像」，房间标题栏出现「等待开播」芯片，录像面板里出现淡黄底的提醒行。11–12px 的字和淡黄底对比约 4.1–4.4:1，低于这次修复自己定的 4.5:1 线。
- **建议**：把 --record-pending 改成基于 --warn-text 混色，或直接用 --warn-text；同时在 palette.test.ts 的「warning words」组里把 --record-pending 也算进 4.5:1 检查。

#### #31　收起状态的输入栏摘要用了不存在的 --warning 变量，警告反馈显示成普通灰字

低 · 过时样式 · 成本 S · `src/renderer/src/styles/composer.css:18` · 另见 #38、#47

- **问题**：`.composer-summary.warn { color: var(--warning, var(--text-2)); }`，但 tokens.css 和 accessibility.css 都没有定义 --warning，所以永远退回 --text-2。36f3430 改了紧挨着的 `.composer-summary.error`（改成 --danger-text），这一行没动。展开状态的 `.send-feedback.warn` 用的是 --warn-text，同一条反馈收起和展开时颜色不一致。「填充档不能当文字」的测试也查不到这种拼错的变量名。
- **怎么遇到**：输入栏收起时发一条弹幕，没看到回显（NO_ECHO / UNCONFIRMED，tone 为 'warn'）：底栏摘要里的「未看到回显」类警告是普通灰字，和「草稿已保留」这类普通状态看起来一样。展开输入栏后，同一条反馈却是警告色。
- **建议**：改成 `.composer-summary.warn { color: var(--warn-text); }`。如果 ok 态也要区分，补一条 `.composer-summary.ok { color: var(--ok-text); }`。再在 palette.test.ts 加一条：CSS 里的 var(--x) 都必须在 tokens 里有定义，或者带有意写的回退值。

### 前端 · 颜色与所在底色不匹配 · 弹幕栏与主界面

#### #32　弹幕栏里命中高亮的 SC 卡片完全看不出高亮

中 · 缺陷 · 成本 S · `src/renderer/src/styles/community.css:230` · 另见 #109

- **问题**：`.ev-highlight` 的高亮靠 li 自己的金色底和 2px inset 阴影显示。SC 卡片 li 的 padding 为 0，内容被 `.sc-head`（--sc-header）和 `.sc-body`（--sc-body）两块不透明底色完全盖住，li 自己的底色和 inset 阴影都画在子元素下面。SuperChatCard 也不用 Marked 标出命中的词。roadmap「提到我」一节写的是 SC 用已有的高亮底色显示，代码的实际效果与此相反。
- **怎么遇到**：任意配色，开着「提到我」（默认开）或设了高亮关键词。有人发了一条正文带自己昵称或关键词的 SC，弹幕栏里这张卡片加上了 ev-highlight 类，看起来却和普通 SC 一模一样。开了高亮提醒时点「查看」跳过去，也找不到哪张被高亮。rooms.cjs 只检查了弹幕行的类和 text-mark，没有覆盖 SC。
- **建议**：给 SC 卡片单独写高亮样式，画在卡片外面或盖在子元素上面，例如 `.ev-sc.ev-highlight { box-shadow: 0 0 0 2px var(--gold); }`（和置顶窗的 `.overlay-sc.is-highlight` 一致），并在 rooms 场景里断言它的计算样式。
- **复核**：ChatItem.tsx:238 给 SC 的 li 加 ev-highlight，MessageRows.tsx:98 传入 matcher.event(...)，shared/display.ts:69 的匹配器包含 superchat。community.css:230 的高亮只有 li 自己的 background 和 inset box-shadow。gifts-superchat.css:35-45 的 .ev-sc 设了 padding:0 和 overflow:hidden；它在 styles.css 里排在 messages.css 之后，同为 0,1,0，所以盖过 .ev 的 4px 10px；motion-settings.css:112 的紧凑规则也排除了 .ev-sc。内容区被不透明的 .sc-head（--sc-header，:54-61）和 .sc-body（--sc-body，:179）整块铺满。li 自己的底色和 inset 阴影都在背景层，画在子块背景下面，看不见。sc-body 直接输出 {event.text}（:257），没有用 Marked 标词。docs/reading.md:82 写「命中的弹幕和 SC 加浅色底」，roadmap.md:1183 写「用已有的高亮底色显示」，和实际效果相反。审计文档和 roadmap 都没有把这当作取舍记录。rooms.cjs:576 只断言了弹幕行。

#### #33　带 B 站气泡的弹幕行命中高亮后，金色底和左侧金条都被气泡规则盖掉

中 · 缺陷 · 成本 S · `src/renderer/src/styles/messages.css:206`

- **问题**：`.ev-highlight`（community.css:230，权重 0,1,0）只有一个类。`.ev-danmaku.has-color-bubble`（0,2,0）同时设了 background 和 box-shadow，把高亮的底色和金条都换掉。`.ev-danmaku.has-bubble`（0,2,0）把底色换成透明或素材的 fallback，素材用 border-image 带 fill 画在 inset 阴影上面，金条也被盖住。
- **怎么遇到**：把一位常开舰长气泡的用户加进「标记的用户」。他发的弹幕行带 has-bubble 或 has-color-bubble，也加上了 ev-highlight，但只能看到原来的气泡，没有金色底也没有金条。按用户高亮时没有命中词，也就没有 text-mark，这一行和没高亮的完全一样。
- **建议**：提高高亮规则对气泡行的权重，并改成画在气泡外面，例如 `.ev-danmaku.ev-highlight:is(.has-bubble, .has-color-bubble) { outline: 2px solid color-mix(in srgb, var(--gold) 70%, transparent); outline-offset: -2px; }`，或用 ::before 画一条在 border-image 之上的金条。
- **复核**：.ev-highlight（community.css:230）权重是 0,1,0。.ev-danmaku.has-color-bubble（messages.css:206-209）是 0,2,0，同时设了 background 和 box-shadow，两样都盖掉，这条没有疑问。.ev-danmaku.has-bubble（:203，浅色下 :204 是 0,3,0）把 background 换成 transparent 或 fallback，金色底没了。它的 border-image-slice 带 fill（ChatItem.tsx:68），按 CSS Backgrounds 的绘制顺序，border-image 画在 inset 阴影上面，金条被素材盖住，素材半透明的地方会透出一点。按用户高亮时不会有 text-mark（ChatItem.tsx:166 的 words 只对命中的词生效），这一行看起来和没高亮一样。useBubble（:58-83）对带 bubble 数据的舰长弹幕走的就是这两个类。docs 里没有和气泡相关的高亮取舍。

#### #34　浅色三套配色没有为金色和大航海色设文字用的深一档，房管标、连击数、舰长名、上舰卡片只有 1.6–3:1

中 · 界面显示 · 成本 M · `src/renderer/src/styles/tokens.css:20` · 另见 #110

- **问题**：`--gold`、`--guard-1/2/3` 只在 :root 定义，浅色块（101–197 行）里没有覆盖，而 `--gift-*` 都有浅色值并且有 palette 测试。它们在浅色下直接用作白底上的文字色：`.tag-admin`（messages.css:195）、`.ev-danmaku.guard-N .uname`（198–200）、`.ev-gift.is-combo .gift-count`（gifts-superchat.css:9）、`.guard-text b`（199）、`.rank-place.place-1`（community.css:223）。只有 `.price-pill` 单独覆盖成 #b86e00，也只有 3.4–3.7:1。
- **怎么遇到**：浅色主题，三套配色结果相同，Windows 默认就是浅色。算出来的对比度：「房管」标签 #ffb027 叠在 22% 金色底上 1.60:1；礼物连击「×12」在白底上 1.83:1，在高价礼物的金底上 1.70:1；总督、提督、舰长的昵称分别是 2.08、2.95、2.57:1（B 站没给 uname_color 时）；上舰卡片里的「舰长」等字 1.87–2.58:1；本场排行第 1 名的名次 1.83:1。
- **建议**：在 `:root[data-theme='light']` 里加文字用的深一档（例如 `--gold-text`、`--guard-1-text` 等，或直接给这几个 token 设浅色值），把上面这些 color 改用它，底色仍用原来的亮色；再在 tests/palette.test.ts 里像 gift 价位色那样检查它们在 surface-1/2 和自己的淡底上 ≥4.5:1。
- **复核**：tokens.css 只在 :root 定义 --gold、--guard-1/2/3（:20、25-27）；浅色块（:101-197）覆盖了 --gift-*，没有覆盖这几个，accessibility.css 也没有。三套浅色的 surface-1 都是 #ffffff（房间栏底，rooms.css:49）。脚本算出：.tag-admin 金字在 22% 金底上 1.60:1（悬停时 1.49）；连击数 1.83:1，在 tier-high 的金底上 1.70:1；guard-1/2/3 的昵称 2.08、2.95、2.57:1；.guard-text b 在 14% 淡底上 1.87、2.58、2.27:1；.rank-place.place-1 1.83:1。.price-pill 单独覆盖成 #b86e00（gifts-superchat.css:32），也只有 3.61、3.40:1。roadmap.md:1803 记的取舍是保留这些色相，没有说接受看不清；审计文档第 56、312 行只处理了 ok/warn/danger 三种文字色，palette.test.ts 也只检查 --gift-*。

#### #35　SC 金额条剩余时间过半后，白色金额压在很浅的卡片头颜色上，约 1.1:1

中 · 界面显示 · 成本 S · `src/renderer/src/styles/gifts-superchat.css:141`

- **问题**：`.sc-chip` 的文字固定为 #fff，底层是 `--chip-rest`（即 colors.header，B 站的 background_color，是 #edf5ff、#fff1c5 这类很浅的颜色），上面一层 `--chip-fill`（body 色）按剩余时间从右往左收缩。金额居中，剩余时间不到一半时金额就落在浅色的 header 上，只靠一道 35% 的黑色 text-shadow。Yen 符号还有 0.5 的透明度。¥100 和 ¥500 的 body 色上，白字也只有 1.9 和 2.5:1。
- **怎么遇到**：任意配色。一条 ¥30 的 SC 挂了 30 秒以后（共 60 秒），SC 栏里「¥30」是白字压在 #edf5ff 上，对比度 1.10:1，几乎看不见；¥100 的从一开始就是白字压在 #e2b52b 上（1.93:1），过半以后变成压在 #fff1c5 上（1.13:1）。
- **建议**：金额改用深色字（例如 rgb(24 25 28 / 85%)，与卡片头文字一致）并去掉 text-shadow，或者让文字颜色随下面的颜色变化（例如用 mix-blend-mode，或给金额垫一块不透明的小底）。至少保证在 header 色上 ≥4.5:1。
- **复核**：SuperChatBoard.tsx:146 设 --chip-fill=body、--chip-rest=header。gifts-superchat.css:141 把文字写死成 #fff，只加了一道 35% 的 text-shadow。:157 的 ::before 以左边为原点按剩余时间 scaleX 收缩，右侧露出浅色 header，居中的金额在剩余时间过半后逐渐全部落在 header 上。算出来白字在各档 header 上：¥30 1.10、¥50 1.06、¥100 1.13、¥500 1.17、¥1000 1.18、¥2000 1.31；在 body 上：¥100 1.93、¥500 2.47、¥1000 3.82。styles 里没有别的规则改 .sc-chip 的颜色，docs 里也没有相关取舍。

#### #36　自定义的我的气泡是浅色时，自己弹幕上的「房管」标签看不清

低 · 界面显示 · 成本 S · `src/renderer/src/styles/messages.css:195`

- **问题**：和今天修的按钮是同一类问题。自定义气泡只把 .text、.sep、.uname、.ev-time 改成 --self-bubble-fg，`.tag-admin` 仍是 `color: var(--gold)`，底色是 22% 的金色叠在透明上，也就是直接叠在用户选的气泡颜色上。
- **怎么遇到**：深色主题。设置 → 外观里把我的气泡设成浅色（如 #ffe0ec、#ffffff、#fff3b0），并且当前账号是这个房间的房管。自己发的弹幕行首「房管」的对比度只有 1.32–1.60:1。默认的 #264a60 上是 3.6:1。
- **建议**：在自定义气泡的规则里加 `.ev-danmaku.self .tag-admin { background: color-mix(in srgb, var(--self-bubble-fg) 14%, transparent); color: var(--self-bubble-fg); }`，或给标签一块不透明的底（如 --surface-3），不再继承容器的颜色。

#### #37　房间条芯片的通用悬停规则比「拖动中」「当前可见」两个状态权重高：拖起的芯片变成半透明，可见态悬停时消失

低 · 界面交互 · 成本 S · `src/renderer/src/styles/activity.css:38` · 另见 #111

- **问题**：`.room-chip:hover:not(:disabled)`（0,3,0）同时设了 background: --surface-hover、color: --text 和 border-color。`.room-chip.is-dragging`（0,2,0，第 240 行）要的不透明 --surface-3 底，和 `.room-chip.is-visible`（0,2,0，第 39 行）的 accent-soft/accent，都被它盖掉。拖动时芯片跟着指针走，又持有 pointer capture，一直处于 :hover。
- **怎么遇到**：打开三个以上的房间，让房间条出现，按住一个芯片拖动。被拖起的芯片本应是带阴影的不透明 --surface-3 小片，实际底色只有 4.5% 的白（浅色下 5–7%）。它压在旁边正在滑开的芯片上时，下面芯片的名字从它的文字后面透出来，两层字叠在一起。另外，把鼠标移到一个当前可见（is-visible）的芯片上，它的强调色底立刻消失，和不可见的芯片一样（与 12-12 修过的选中页签悬停丢失是同一类）。
- **建议**：把状态规则写在悬停之后并提到同等权重，例如 `.room-chip.is-dragging, .room-chip.is-dragging:hover:not(:disabled) { background: var(--surface-3); color: var(--text); }`，`.room-chip.is-visible:hover:not(:disabled) { background: var(--accent-soft-strong); color: var(--accent); }`。

- **#38**　输入区收起时「警告」摘要用的是不存在的 --warning，显示成普通灰字（`src/renderer/src/styles/composer.css:18`）　同 #31。

#### #39　SC 卡片头上的金额色压在浅色头部上，¥100/¥500 档只有约 1.9–2.3:1

低 · 界面显示 · 成本 S · `src/renderer/src/styles/gifts-superchat.css:66`

- **问题**：`.sc-price` 用 B 站的 background_price_color（或同值的档位 fallback），只加了 `saturate(1.3) brightness(0.85)` 压暗。¥100 的 #eccf75 压暗后在 #fff1c5 上约 1.9:1，¥500 的 #e8b172 在 #ffead2 上约 2.3:1，¥1000 约 2.8:1。roadmap 记录的取舍是保留 SC 档位色这个色相，没有说接受金额读不清。
- **怎么遇到**：任意配色。弹幕栏或 SC 详情里一张 ¥100 的 SC，卡片头上最重要的「100」是淡黄字压在浅黄底上，16px 粗体，对比度约 1.9:1。
- **建议**：保留色相，把压暗加大到能读的程度（例如 brightness(0.55–0.6)，或用 color-mix 混入 #18191c 30–40%），让各档在自己的 header 上 ≥3:1，最好 ≥4.5:1。

### 前端 · 旧布局留下的样式 · 弹幕栏与主界面

- **#40**　关掉「显示消息时间」后，悬停的复制/+1 底板错位半行，压到上一行（`src/renderer/src/styles/messages.css:74`）　同 #50。

#### #41　SC 历史的「排序」行丢了样式：贴左、贴边、字和开关挤在一起

中 · 过时样式 · 成本 S · `src/renderer/src/SuperChatBoard.tsx:173` · 来自 `911785d`

- **问题**：911785d 把 SC 历史排序改用通用的 Segmented 时，删掉了 .sc-sort-row 那条规则（flex、靠右、gap 6px、padding 6px 10px 0、--text-3、11px），连同旧的 .sc-sort 规则一起。TSX 里还保留着 <div className="sc-sort-row"><span>排序</span><Segmented …/></div>，现在没有任何样式匹配它（全部样式里 grep 不到 .sc-sort-row）。JSX 跨行的空白会被丢掉，「排序」和开关之间也就没有空隙。gifts-superchat.css:177 的注释「One sliding thumb, so switching the order moves together with the cards.」是那批旧规则留下的，下面紧跟的却是一条无关的 .sc-head .ev-avatar 规则。
- **怎么遇到**：某直播间有 2 条以上已结束的 SC，点 SC 栏的「历史」展开：「排序」用正文的 14px 和正文颜色，紧贴历史面板左边缘（下面的卡片缩进约 10px），后面直接粘着「按金额/按时间」开关，开关顶着上方的虚线，看起来像没排版。
- **建议**：补回 .sc-sort-row { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 6px 10px 0; color: var(--text-3); font-size: 11px; }，并删掉 gifts-superchat.css:177 的孤儿注释。
- **复核**：`git show 911785d` 删掉了 gifts-superchat.css 中的 `.sc-sort-row{...justify-content:flex-end;gap:6px;padding:6px 10px 0;color:var(--text-3);font-size:11px}`。SuperChatBoard.tsx:173 还在输出 `<div className="sc-sort-row">`，在 src、tests 里 grep 不到任何 .sc-sort-row 规则。.segmented（composer.css:188）是 inline-grid，所以「排序」和开关在同一行，靠左，中间没有空隙（JSX 换行处的空白会被丢掉）。文字沿用 base.css:10 的 14px 和正文色。.sc-history-panel（:174）没有内边距，下面的列表有 padding 0 8px，卡片 margin 2px。gifts-superchat.css:177 的注释「One sliding thumb…」下面紧跟的是 .sc-head .ev-avatar 规则，成了孤儿注释。rooms.cjs:766-769 只点了按钮，没有检查样式。审计文档和 roadmap 里都没有记录。

#### #42　「回到最新」按钮的 bottom: 118px 是旧输入区高度，现在压在输入区顶部

中 · 过时样式 · 成本 M · `src/renderer/src/styles/gifts-superchat.css:228` · 来自 `bcbff1e` · 另见 #51

- **问题**：.jump-latest 以 .room-column 为参照绝对定位，bottom: 118px 从 bcbff1e 起就没变过。之后输入区加了独轮车工具栏、折叠把手和送礼/SC 按钮行。按现在的样式算，展开的输入区至少 133px（上边框 1 + 上内边距 10 + 工具栏 26 + 间距 6 + 输入行 40 + 8 + 送礼按钮 30 + 下内边距 12），按钮占离栏底 118–148px，有 15px 落在输入区里，和居中的折叠把手（离栏底约 97–123px）重叠约 5px。输入区多一行（Shift+Enter、窄栏换行），或出现 .send-feedback 提示时还会更高，按钮就整个盖在工具栏中间。输入区收起时只剩约 29px，按钮又悬在列表底部上方约 90px。没有测试检查它和输入区的相对位置。
- **怎么遇到**：往上翻弹幕，出现「N 条新消息」按钮，这时在输入框里按 Shift+Enter 打第二行，或者刚发送失败、下面有红色提示：按钮盖住「独轮车 / 常用语」这一行中间和折叠把手，点把手上沿会点到「回到最新」。
- **建议**：不再写死离栏底的距离。可以把按钮放进只包住列表的定位容器，用 bottom: 12px 之类相对列表底部定位；也可以用 ResizeObserver 把输入区高度写进 --composer-h，再写 bottom: calc(var(--composer-h) + 12px)。room-timeline 场景加一项：按钮的下边不低于输入区的上边。
- **复核**：`git log -S` 显示 bottom:118px 来自 bcbff1e。当时的输入区 = 1+10+40(send-row)+8+30+12 ≈ 101px，按钮离它约 17px。现在 .jump-latest 是 .room-column 的子元素（RoomMessages.tsx:106 返回 fragment；rooms.css:41 有 position:relative）。展开的输入区 = 边框 1 + 内边距 10（composer.css:23）+ 工具栏 26 + 间距 6（:55）+ send-row 40（:134）+ 8 + 30（:178-179）+ 内边距 12 = 133px。按钮占离栏底 118–148px，其中 15px 落在输入区里。折叠把手的 seam 是绝对定位，inset 9px（:6），高 28px，把手 26px 居中，所以把手在 97–123px，和按钮重叠 5px，横向也都居中。按钮 z-index 2，盖在 seam 的 z-index 1 上面。草稿换成两行（textarea 行高 22px）或出现 .send-feedback 问题条（DanmakuInput.tsx:424）时，输入区变高，把手上移，被按钮盖住大部分。tests 里没有检查按钮位置的项目，docs 里也没有记录。

#### #43　「正在看本地记录」提示和抽奖角标都在列表右上角，角标盖住提示的日期

低 · 界面显示 · 成本 S · `src/renderer/src/styles/messages.css:159` · 来自 `f7c643c`

- **问题**：.history-reading > span 在列表顶部 top:8px、right:14px，所在层 z-index 2。f7c643c 加它时只照顾了「加载更早记录」那一行（is-low）。同一位置早就有 .entry-hint-anchor（z-index 4），里面的 .lottery-badges.placement-chat 在 top:3px、right:8px。community.css:175 给礼物提示让过角标，history-reading 却没让。
- **怎么遇到**：没开画面的直播间正在天选或红包倒计时，右上角有抽奖角标。往上翻到本地记录：「正在看本地记录 · 12月5日 周六 21:00」右端被角标盖住，正好挡住它要说的日期和时间。
- **建议**：仿照 community.css:175 写 .room-column:has(.lottery-badges) .history-reading > span { top: 角标下方 }。或者两者都在时把提示移到列表左上角。

#### #44　加载骨架盖住了列表顶部的「正在加载…」，与 reading.md 的说法相反

低 · 文档与代码不符 · 成本 S · `src/renderer/src/styles/messages.css:85` · 来自 `6957bc5`

- **问题**：.history-skeleton 是 6eb5f46（11-17）做的：绝对定位、top:0、不透明的 --surface-1 底、z-index 1，那时「加载更早」还在折叠栏里。6957bc5（11-26）把 .history-more 挪进列表做第一行（y 8–38px）后，两者同时出现：骨架从列表内容顶部开始，大约 76px 高，正好盖住这一行。RoomMessages.tsx:99 切成「正在加载…」的文字从来看不到。docs/reading.md:37 和 roadmap 700 行却写着「加载时这一行原地变成「正在加载…」」。
- **怎么遇到**：弹幕少到不能滚动时点「加载更早记录」，或者滚到顶触发分页：那一行立刻被三条闪光条盖住，看不到「正在加载…」，点过的按钮也像消失了一样。
- **建议**：.history-more 在屏幕上时让骨架从它下面开始，例如 .history-more + .history-skeleton { top: 38px }，或者把 .history-skeleton 的 top 设成 var(--history-more-h)。也可以去掉「正在加载…」这段文字，并相应改掉 reading.md 和 roadmap 的说法。

#### #45　消息行尾的注释仍描述按钮占位，与现在的浮动底板不符

低 · 文档与代码不符 · 成本 S · `src/renderer/src/ChatItem.tsx:134` · 来自 `df2f06a` · 另见 #54、#114

- **问题**：ChatItem.tsx:133-135 的 ActionsPlace 注释写着「Empty otherwise, at the buttons' width, so the row's text wraps the same either way」。df2f06a 之后它是绝对定位、不占宽度的空元素，今天的改动又去掉了 min-width，这个注释没跟着改（MessageActions.tsx 的注释改了）。messages.css:51「Time and actions participate in layout, after the message's final text line」也是旧布局的说法，现在只有时间占位。messages.css:97「Local records and rankings share one row and one panel below it」在 6957bc5 后不成立，折叠栏只剩「本场排行」。
- **怎么遇到**：维护者照注释以为空的 .message-actions 必须保持按钮宽度，再加回 min-width 一类的占位，等于把今天修掉的问题重新引进来。或者照 97 行的说法去找不存在的本地记录折叠项。
- **建议**：三处注释改成现在的样子：ActionsPlace 是不占宽度、浮在时间左侧的空位；行尾只有时间占位；折叠栏只放本场排行。

#### #46　弹幕栏样式里有几条永远不生效的规则

低 · 无效代码 · 成本 S · `src/renderer/src/styles/messages.css:108` · 来自 `6957bc5`

- **问题**：在 src/renderer/src 的 TSX/TS 里 grep，下面这些都确认没有任何元素匹配，或者总是被覆盖。(1) .room-fold-flag（messages.css:108）：唯一的使用者「未保存」标记在 6957bc5 删掉了。(2) .history-setting（messages.css:164）以及 community.css:308、310 的 .history-setting、.history-setting-label：任何组件都不再输出这些 class。(3) messages.css:170 在 980px 以下给 .topbar 写 gap: 10px，但 community.css:303 在 1000px 以下写 gap: 8px，而 community.css 在 styles.css 里排在 messages.css 之后。980px 以下一定也在 1000px 以下，所以 10px 永远被覆盖，「越窄间距越大」的意图也和覆盖它的规则相反。
- **怎么遇到**：读样式的人以为弹幕栏还有「未保存」标记和「本地记录设置」按钮，或者以为 980px 时顶栏间距是 10px。调整窄窗顶栏时改了 messages.css 的 gap，界面没有任何变化。
- **建议**：删掉 .room-fold-flag、.history-setting 和 .history-setting-label 这几条规则。messages.css 980px 段里的 .topbar gap 去掉，或者把顶栏的这几级断点都集中到 app-shell.css 和 community.css 中的一处。

- **#47**　收起输入区后，警告摘要引用了不存在的 --warning 变量（`src/renderer/src/styles/composer.css:18`）　同 #31。

#### #48　聚焦预览里匿名弹幕的操作位被 display:none 藏住，键盘无法到达

低 · 界面交互 · 成本 S · `src/renderer/src/styles/player.css:276` · 来自 `25be0e0` · 另见 #78

- **问题**：25be0e0（12-01）让发送者不是按钮的行（uid ≤ 0）把空的 .message-actions 设成 tabIndex=0，作为这一行唯一能聚焦的地方（ChatItem.tsx:137）。但聚焦预览里更早就有 .focus-chat-preview .ev-danmaku .message-end { display:none }，只在 :hover 或 :focus-within 时显示。display:none 的元素不能获得焦点，于是这些行用键盘根本进不去，:focus-within 也不会触发。弹幕栏里没有这个问题。
- **怎么遇到**：未登录（直播间连接按匿名处理，弹幕 uid 为 0）时打开聚焦导航的弹幕预览，用 Tab 键：跳过所有匿名弹幕行，复制按钮只能靠鼠标悬停才用得上。
- **建议**：默认状态下不要用 display:none 隐藏 .message-end，改成 opacity:0，或者只隐藏其中的 .ev-time，让 .message-actions 在不可见时也留在 Tab 顺序里。也可以在预览里给匿名行另设一个可聚焦的点。

### 前端 · 条件渲染变体下的浮层与悬停 · 弹幕栏与主界面

#### #49　右键菜单在弹出之前就量尺寸，量到的是 0，靠近窗口下沿或右沿时不会翻转，会被窗口切掉

中 · 界面交互 · 成本 S · `src/renderer/src/MessageMenu.tsx:50`

- **问题**：MessageMenu 和 ContextMenu 在 showPopover() 之前调用 getBoundingClientRect()。此时 .pop-menu 还没打开，处于 display:none，宽高都是 0，所以「放不下就往上/往左开」的判断永远不成立，菜单总是从指针处往右下展开。.pop-menu 也没有 max-height，代码注释里说的「窗口很矮时菜单自己滚动」实际上不会发生。PopMenu.tsx 是打开以后再量的，所以没有这个问题。现有测试都在列表上半部分（clientY≈300 或第一行）打开菜单，覆盖不到这种情况。
- **怎么遇到**：已登录，右键一栏里最新的一条他人弹幕（列表最底下一行，离窗口下沿约 150px）。菜单有 6 项（复制内容、+1、复制昵称、查看资料、高亮此人、屏蔽此人），约 207px 高，仍然向下展开，「高亮此人」「屏蔽此人」落在窗口外，看不见也点不到。窗口越矮、选中文字后多出一项时越明显。从直播列表、聚焦导航、房间条右键打开的 ContextMenu，在窗口底部或最右边的条目上同样会被切掉。
- **建议**：像 PopMenu 一样，先 showPopover()（保持 visibility:hidden），再量尺寸、算位置，然后去掉 hidden。同时给 .message-menu 设 max-height: calc(100vh - 16px)，注释里说的自滚动才会真正生效。ContextMenu.tsx 第 11 行一并改。补一条测试：在最底下一行右键，断言菜单完整落在窗口内。
- **复核**：MessageMenu.tsx:49-54 先 getBoundingClientRect() 再 showPopover()。motion-settings.css:118 的 .pop-menu 有 display:none，浏览器对未打开的 [popover] 也是 display:none，所以量到 0×0，51-52 行的翻转条件只在指针离窗口边缘不到 8px 时成立。.pop-menu 和 .message-menu（134 行，只有 width:180px）都没有 max-height，overflow-y:auto 起不了作用，61 行注释说的『窗口很矮时菜单自己滚动』不会发生。ContextMenu.tsx:10-15 写法相同，App.tsx:838 的房间条、直播列表、聚焦导航右键都走它。PopMenu.tsx:31 是先确认 :popover-open 再量。这段代码从 475228d 起就这样。现有测试都在上半部打开：text-fit-integration.cjs:158 在第一行 r.y+8，rooms.cjs:577 在 clientY 300，覆盖不到。估算：他人弹幕 6 项，6×32 + 5×1 间距 + 8 内边距 + 2 边框 ≈ 207px；最底一行约在窗口下沿上方 160px（输入区约 133px 加列表底部内边距 12px），菜单伸出约 47px。『屏蔽此人』整项看不见，『高亮此人』被切掉一截，选中文字时多一项，伸出更多。docs 里没有记录为取舍。

#### #50　关掉「显示消息时间」后，悬停按钮底板偏移半个底板高，压到上一行（表情行则压到下一行）

中 · 界面显示 · 成本 S · `src/renderer/src/styles/messages.css:74` · 另见 #26、#40

- **问题**：.message-actions 是相对 .message-end 绝对定位的：top:50% 加 translateY(-50%)，right:100%。平时 .message-end 里有 22px 高的时间，底板正好和时间同一行、居中。关掉消息时间后（motion-settings.css:114 把 .ev-time 设成 display:none），.message-end 只剩一个绝对定位的子元素，变成 0×0 的浮动，位于最后一行行框的顶边。于是 22px 高的底板以这条顶边为中心，向上凸出 11px。表情行的 .message-end 是 align-self:flex-end，0 高时在行底，底板就向下凸出 11px。今天的修复和 chat.cjs 只检查了显示时间的情况，没有任何测试打开过 showMessageTime=false。
- **怎么遇到**：设置 → 弹幕与礼物，关闭「显示消息时间」，然后把指针移到一条单行弹幕上。复制/+1 底板的上半截越过本行 4px 内边距和 2px 行间距，盖住上一行文字的下沿约 5px。开紧凑模式（行内边距 1px、外边距 0）时盖住约 10px。如果这一行是某个非末尾分块的第一行，分块的 content-visibility 带有绘制裁剪，底板上半截直接被裁掉。表情行则向下压到下一行。
- **建议**：让底板不依赖时间的高度。例如给 .message-end 加 min-height:22px（和 .ev-time 的 line-height 一致）；或者在 .hide-message-time 下给 .message-end 一个和行高相同的高度。在 chat.cjs 里加一项：showMessageTime=false 时，底板的上下边落在本行盒子之内。
- **复核**：messages.css:64：.message-end 是 float:right，带 position:relative。74 行 .message-actions 用 top:50% 加 translateY(-50%)，按 .message-end 的高度居中。motion-settings.css:114 的 .hide-message-time .event-list .ev-time{display:none} 由 RoomColumn.tsx:274 挂上。时间隐藏后 .message-end 只剩一个绝对定位的子元素，自身高度为 0。浮动落在末行行框的顶边（末行放不下时落在末行下沿），22px 的底板（77 行按钮 min-height 22）以这条边为中心，整体偏移 11px。普通密度下，行 padding 4px、行间 margin 2px，底板盖进上一行约 5px。紧凑模式下（motion-settings.css:112，padding 1px、margin 0）盖进约 10px，压到上一行文字。表情行（69 行 align-self:flex-end）的 .message-end 高 0、贴在行底，底板向下凸出 11px。非末尾分块是 content-visibility:auto（38、40 行），带绘制裁剪；分块首行 margin-top 为 0（47 行），底板上半约 7px 被裁掉。roadmap.md:2595 的取舍只说横向盖住末行约 50px；2597 行的验证只覆盖显示时间的情况。tests 里 showMessageTime=false 只在 app-shell.test.ts 的归一化中出现，没有悬停检查。12-17 把按钮改成绝对定位之后才出现：之前按钮在流内，会撑起 .message-end 的高度。

- **#51**　「回到最新」按钮固定在离栏底 118px 处，输入区展开（约 133px）时一半压在输入区上，盖住收起把手（`src/renderer/src/styles/gifts-superchat.css:228`）　同 #42。

#### #52　抽奖胶囊（以及「正在看本地记录」提示）浮在列表右上角，第一行的悬停按钮被盖住，点 +1 会点到「在 B 站打开」

低 · 界面交互 · 成本 M · `src/renderer/src/styles/community.css:178`

- **问题**：栏里没开画面时，.lottery-badges.placement-chat 的位置是 top:3px、right:8px，所在锚点层级是 z-index 4，胶囊本身 pointer-events:auto，宽约 90px，多个抽奖时纵向叠加。列表第一行的时间和悬停底板也在右上角：时间离右边约 16–64px，底板约 68–114px，竖直约 12–34px。胶囊盖住了时间和底板右半（整个 +1 和复制按钮的一部分），点击会落在胶囊的倒计时按钮上，调用 openRoomPage 打开浏览器。roadmap 里「正在看本地记录」的取舍只说它盖住第一行的时间。实际上它（z-index 2，pointer-events:none，宽约 200px）也盖住了第一行的悬停底板，按钮在提示下面看不见，但点下去仍然生效。
- **怎么遇到**：直播间有天选或红包，栏里没开画面。把指针移到列表最上面那一行，想点 +1：+1 被深色胶囊挡住，点到的是倒计时按钮，系统浏览器打开了 B 站直播间。另一种情况：翻到本地记录时，指针移到第一行，复制和 +1 出现在「正在看本地记录 · …」胶囊底下，看不见，却能被点中。
- **建议**：列表顶部给这些角标留出位置。例如右上角有浮层时，给 .event-list 加相应的 padding-top 或 scroll-padding；或者把抽奖胶囊挪到左上角或 SC 栏那一行。至少让第一行的底板在被盖住时改到时间下方或左侧显示。

#### #53　只开一个房间且栏宽不到约 400px 时，头像前空出 10px

低 · 界面显示 · 成本 S · `src/renderer/src/styles/rooms.css:76`

- **问题**：只有一个房间时，拖动把手收成 width:0，再用 margin-right:-12px 抵掉 flex 布局里 12px 的 gap，头像贴边。但栏窄到容器查询生效时（rooms.css:205，header 内容宽 ≤372px），.room-identity 改成 grid，列间距 10px。grid 的轨道宽度不会因为负外边距变成负数，所以 grip 轨道是 0，后面的 10px 列间距仍然在，头像比宽栏时右移 10px，和下面 .room-meta 那一行的左边不齐。
- **怎么遇到**：只开一个直播间，拖窄栏宽到约 400px 以下（或其他栏都关掉，只留一栏窄的）。栏头的头像前面空出一截，名字和直播标题整体右移，和下面「连接中 / 礼物提示」那一行没有对齐。再开第二个房间，把手展开，空隙又被把手填上。
- **建议**：在容器查询里补一条：.room-identity .drag-grip[data-alone] { display:none }，或者让它跨到 face 的区域；也可以在 data-alone 时把 grid-template 的第一列去掉。

- **#54**　ChatItem 里 ActionsPlace 的注释还说空占位「和按钮一样宽、保证文字换行不变」，与现状相反（`src/renderer/src/ChatItem.tsx:134`）　同 #45。

### 前端 · 颜色与所在底色不匹配 · 播放器、监控室、聚焦、置顶窗

#### #55　画面上把 --accent 换成品牌色，这个覆盖漏进了跟随主题的浅色弹出菜单，选中项和提示看不清

中 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:128` · 来自 `781d7ebd` · 另见 #70

- **问题**：.live-player-stage 把 --accent 设成 var(--brand)，--accent-soft 设成品牌色 26%，原意是让画面上深色底上的控件更亮。可是更多菜单（.player-more-panel）、音量面板（.player-volume-panel）和超分菜单（.enhancement-menu）都是控制条的 DOM 子元素，自定义属性会照常继承下去。这三个 popover 虽然画在顶层，底色却是主题的 --surface-2、--surface-3 或 --surface-1，第 409–410 行的注释也写明菜单应该跟随主题。结果浅色主题下，菜单里所有用 var(--accent) 的地方都成了浅品牌色配浅底：第 378 行「恢复画面」的选中态、第 371 行静音按钮的按下态（没静音时它就是按下态，也就是面板平时的样子）、第 432 行密度选中的「中」、第 469 行诊断里的「正在切换…」和提示文字、第 472 行复制诊断的悬停态、第 101 行超分菜单的勾，还有这些菜单里 :focus-visible 的焦点框。
- **怎么遇到**：浅色绿：#a3d977 字落在 --surface-1 #fff 上约 1.65:1，落在 accent-soft 叠 --surface-2 的底上约 1.4:1。浅色紫约 2.0–2.3:1，浅色粉约 2.4–3.1:1，都低于 4.5:1，图标也低于 3:1。复现：浅色主题下打开任意画面的「更多」菜单，点「仅听声音」，再打开菜单，「恢复画面」这一行几乎看不见。打开音量面板，静音按钮的图标也很难看出来。深色主题下 --accent 本来就等于 --brand，不受影响。
- **建议**：只把品牌色给画在画面上的控件，不要放在整个 stage 上。比如把覆盖改到 .live-player-bar > *、.live-player-overlay 这一级；或者在 .player-more-panel、.player-volume-panel、.enhancement-menu 上把 --accent 和 --accent-soft 还原成根上的主题值。主题值可以先在 :root 存一份 --theme-accent，再在菜单里写 --accent: var(--theme-accent)。
- **复核**：player.css:128 在 .live-player-stage 上把 --accent 设成 var(--brand)、--accent-soft 设成品牌色 26%。PlayerChrome.tsx:136-209 中，更多菜单 .player-more-panel 在 .live-player-bar 里，PlayerVolume.tsx:56 的音量面板、EnhancementMenu.tsx:96 的超分菜单也都在 stage 的 DOM 内。popover 进了顶层，但自定义属性仍按 DOM 继承。player.css:371（特异度 0,3,0，排在第 34 行之后，后者胜出）让静音按钮取 var(--accent)。PlayerVolume.tsx:59 的 aria-pressed={!volume.muted}，所以没静音时就是按下态。第 378、432、469、472、101 行，以及 base.css:39 的焦点框，都取到品牌色。浅色主题的 --accent 是深色（tokens.css:125/163/189），深色主题的 --accent 等于 --brand（#ff6699），所以只有浅色受影响。用 bun 算出的对比度：品牌色落在 #fff 上，绿 1.65、紫 2.31、粉 3.01；落在 accent-soft 叠 --surface-2 上，绿 1.36、紫 1.75、粉 2.10。这和 docs/player.md:91「颜色跟随应用主题，不沿用控制条的白字深底」以及 player.css:409-410 的注释相矛盾。roadmap 和 audit 都没有把它记成取舍。hover-player.cjs 只量控制条，不打开这几个面板，所以测试没覆盖到。

#### #56　监控室控制条里的发弹幕框：表情面板和常用语列表的图标按钮被染成白色，浅色主题下看不见

中 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:31` · 来自 `0048ec1` · 另见 #120

- **问题**：tile 够宽时，WallSend 会通过 createPortal 放进 .player-bar-slot，也就在 .live-player-bar 里面。DanmakuInput 的 .sent-history-picker 和 EmoticonPicker（包括 .emoticon-float）都是表单的 DOM 子元素，所以也算在控制条里。`.live-player-bar .icon-btn { color: #fff }` 的特异度是 (0,2,0)，会命中常用语列表的关闭按钮，以及表情面板头部的刷新和关闭按钮；composer.css 没有更具体的规则把它们改回来。而 wall.css 第 125–126 行把这两个面板设成了跟随主题，浅色下底色是 --surface-3 #fff。wall.css 第 90 行的注释只防住了 .send-row 里的按钮，没管这两个面板。同一面板里，`.sent-history-picker [role='option']:hover`、`[aria-selected='true']`、`.quick-phrase-pin[aria-pressed='true']` 用的 var(--accent) 也被 stage 换成了品牌色。
- **怎么遇到**：浅色主题，监控室里一个足够宽、发弹幕框直接显示在控制条里的 tile：点表情按钮，面板右上角的刷新和关闭图标是白配白，约 1:1，完全看不见。在框里按 ↑ 打开常用语列表，关闭按钮同样看不见；悬停或用方向键选中的一行文字变成浅绿 #a3d977 配极浅的绿底，约 1.45:1。粉约 2.3:1，紫约 1.9:1。
- **建议**：把 .live-player-bar 的白色规则限定在控制条自己的按钮上，比如 `.live-player-bar > .icon-btn` 和 `.live-player-bar > .player-volume-control > .icon-btn`。或者在 composer.css 里给 :is(.sent-history-picker, .emoticon-picker) .icon-btn 写回 color: var(--text-2)，再按上一条的办法把 --accent 还原成主题值。
- **复核**：MonitorWall.tsx:267-270 用 createPortal 把 inline 的 WallSend 放进 barSlot。barSlot 是 PlayerChrome.tsx:144 的 .player-bar-slot，位于 .live-player-bar 和 .live-player-stage 之内。DanmakuInput.tsx:396 的 .sent-history-picker 和 :418 的 .emoticon-float 都是表单的直接子元素，不在 .send-row 里。它们的 .icon-btn 有：常用语列表的关闭按钮（:397），表情面板头部的刷新和关闭按钮（EmoticonPicker.tsx:92/96）。这些按钮被 player.css:31 的 `.live-player-bar .icon-btn{color:#fff}`（0,2,0）命中，composer.css 和 wall.css 里都没有更具体的规则改回来：wall.css:91 只限 .send-row，wall.css:125 只给面板容器设 color。base.css:94 的悬停色写在 :where 里，没有特异度，所以图标一直是白色。面板底色是 --surface-3，浅色下是 #fff，白配白约 1:1。composer.css:37/43 的选中行和置顶星标取 var(--accent)，被 stage 换成品牌色，落在品牌色 26% 叠白的底上，算得绿 1.45、紫 1.90、粉 2.26。卡片模式下（MonitorWall.tsx:272，不在控制条里）没有这个问题。hover-player.cjs 测了控制条里的输入框，但没打开这两个面板。

#### #57　浅色主题下，小窗顶部 32 px 是浅色页面底，白色标题、主题灰图标和关闭按钮都看不清

中 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:294` · 来自 `2e536a0d`

- **问题**：`html.popout-root, html.popout-root body { background: #000 }` 是 (0,1,2)。integrations.css 第 16–19 行的 `html:not(.overlay-page) body { background: transparent }` 特异度相同但排在后面，所以前者被覆盖；随后又由 body::before 铺上 var(--bg)。integrations.css 第 10 行让 .player-surface 从 top: 32px 开始，所以小窗顶部 32 px 露出的是 --bg，浅色主题下就是 #f6faf0、#fcf5f8 或 #f9f7ff。2e536a0d 删掉了一条「未生效的小窗底色规则」，可它本来要做的事并没有别的规则接手。.popout-bar 只是一层 70%→0 的黑色渐变，标题和关闭按钮写死白色。ListenButton 和 PlaybackMenu 的触发按钮是 .icon-btn，颜色用主题的 --text-2，悬停时变成 --text（浅色下接近黑色），收听中用浅色主题的深色 --accent，紧凑模式里的 .sound-bars 衬底是 --surface-1。
- **怎么遇到**：浅色绿主题下打开「小窗播放」：图标中线一带的底色大约是 #919191（--bg 上叠约 41% 的黑），13 px 白色标题约 3.2:1，下半部分只有约 2.3:1。--text-2 #56604c 的耳机和播放模式图标约 2.1:1。关闭按钮的白色 X 落在 12% 白底上约 2.7:1。就算这条底色是黑的，图标悬停时变成 #1b2214，在黑底上也只有约 1.3:1。深色主题没有这个问题。
- **建议**：给小窗的页面底单独写一条特异度够高的规则，比如 `html.popout-root body::before { background: #000 }` 要排在 integrations.css 之后，或者写成 `html.popout-root:not(.overlay-page) body::before`。另外仿照 .live-player-bar，给 .popout-bar 里的 .icon-btn 写死白色和白色悬停，并给 .sound-bars 用深色衬底，或在 .popout-bar 上设 --accent: var(--brand)。
- **复核**：styles.css:19/25 里 integrations.css 排在 player.css 之后。player.css:294 的 `html.popout-root body`（0,1,2）和 integrations.css:16 的 `html:not(.overlay-page) body`（0,1,2）特异度相同，后者胜出，背景变成透明。integrations.css:18 的 body::before 再铺上 var(--bg)。childWindow.ts:67-76 让小窗跟随 data-theme 和 data-palette，所以浅色主题下这一条是浅色。integrations.css:10 让画面从 top:32px 开始，顶部带只有 .popout-bar 那层 70%→0 的黑色渐变（栏高约 50px）。算得：白色标题在中线约 3.05:1，偏下约 2.27:1；--text-2 的耳机和播放模式图标（ListenButton.tsx:11、PlaybackMenu.tsx:75 都是 .icon-btn）约 2.2:1。需要修正两点。第一，这不是 2e536a0d 引入的：被删的 `html.popout-root body::before` 以前就输给特异度更高的 `html:not(.player-page):not(.overlay-page) body::before`，一直没生效，所以这是早就有的问题。第二，roadmap.md:2634 明确记录了「那条死规则必须一起删，否则小窗底色会变黑」，也就是有意保留 --bg。所以修复不该是把底色改黑，而应该让标题栏的字和图标适配这条底色，或者重新决定。那条记录只涉及底色，没有把标题和图标的可读性记成可以接受，所以仍算缺陷。reviewer 说的「悬停变 #1b2214 在黑底上 1.3:1」只是假设：在现在这条灰色带上，悬停反而更清楚。

#### #58　监控室顶栏、置顶窗工具条和小窗标题栏的默认焦点框用浅色主题的深色 --accent，在黑底上几乎看不到

低 · 界面显示 · 成本 S · `src/renderer/src/styles/wall.css:152`

- **问题**：base.css:39 的全局 :focus-visible 用的是 color-mix(var(--accent) 70%, transparent)。.live-player-stage 里面因为 --accent 被换成了品牌色，焦点框是亮的；可监控室的 .wall-bar、.wall-tile-state 和 .wall-empty-actions 里的按钮，置顶窗的 .overlay-tools 按钮，以及小窗的 .popout-bar，都在 stage 外面，而它们在所有配色下底色都是固定的深色。在这些地方，浅色主题的 --accent（#3f7a1a、#c8215f、#6a3fd4）会画出一个深色的焦点框。只有 .wall-tile-action、.wall-tile.is-selected 和 .wall-gutter 自己写了白色焦点。
- **怎么遇到**：浅色主题，进监控室后按 Tab 走过顶栏的「退出」「直播列表」「布局」下拉框和「全部静音」：焦点框在黑底上的对比度，绿约 2.4:1、紫约 2.1:1、粉约 2.3:1，都低于非文本元素要求的 3:1，键盘用户很难看出焦点在哪。置顶窗工具条（rgb(20 21 26/88%) 底）情况相同。深色主题下约 4:1，没有问题。
- **建议**：给这些固定深色的区域统一写一条 `:focus-visible { outline-color: #fff }`（参照 .wall-tile-action 的写法），作用范围是 .wall-bar、.wall-tile-state、.wall-empty-actions、.overlay-bar 和 .popout-bar 下的元素。不要在 .monitor-wall 上直接改 --accent，否则会漏进跟随主题的播放模式面板和表情面板。

#### #59　音量面板里静音按钮禁用时，被控制条的禁用白色规则盖过，浅色主题下看不见

低 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:33` · 来自 `781d7ebd` · 另见 #63

- **问题**：`.live-player-bar .icon-btn:disabled { color: rgb(255 255 255 / 35%) }` 的特异度是 (0,3,0)，高于面板里的 `.player-volume-panel .icon-btn { color: var(--text-2) }`（(0,2,0)）。音量面板是控制条的 DOM 子元素，所以静音按钮在 disabled 且没有按下的时候（PlayerVolume.tsx:59，条件是 !playing && volume.muted），会拿到 35% 的白色，再乘上 button:disabled 的 0.45 透明度，落在浅色的 --surface-2 上。
- **怎么遇到**：浅色主题下，先把某个房间静音，再暂停这个画面，或者画面还在加载、播放还没算开始。这时打开控制条的音量面板，右侧静音按钮的位置是一块空白：白色 35% × 0.45 叠在 #f2f7e6 上，约 1.05:1，用户以为这里没有按钮。深色主题下是灰色的禁用样子，正常。
- **建议**：在面板规则里补一条 `.player-volume-panel .icon-btn:disabled { color: var(--text-2) }`，或者给它更高的特异度。也可以把控制条的白色规则限定成 `.live-player-bar > .icon-btn`，不再波及子元素里的 popover。

### 前端 · 旧布局留下的样式 · 播放器、监控室、聚焦、置顶窗

#### #60　监控室小格子全屏后，大部分控件仍按格子宽度隐藏

中 · 界面交互 · 成本 S · `src/renderer/src/styles/wall.css:234` · 另见 #75

- **问题**：`.live-player` 本身就是 inline-size 容器（player.css:4）。全屏的是 `.live-player-stage`，它外面的 `.live-player` 仍是格子原来的宽度，所以 `@container (max-width: 360px)` 在全屏时还是按格子宽度判断：播放/暂停、音量、延迟、回到最新、清晰度、进入聚焦都被藏起来。player.css:434 只把「更多」按钮放了回来，说明当初假设全屏后栏也会变宽。这个假设来自原生视图时代，那时画面页在全屏时整页铺满。
- **怎么遇到**：自由排布或多格时，把一个宽度不超过 360px 的格子点「全屏」。全屏后控制栏里只剩收听、发弹幕、退出全屏和更多，没法暂停、调音量、换清晰度。栏目画面在窄栏（≤430/380/340px）全屏时同理：缓冲秒数、回看按钮的文字、小窗播放按钮也被藏掉，音量弹层变成竖条。
- **建议**：把这些容器查询限定为非全屏，例如改写成 `.wall-tile .live-player-stage:not(:fullscreen) .player-secondary` 等；或者全屏时由 PlayerChrome 给 `.live-player` 加个类，取消 container-type。改完后删掉 player.css:434 这条单独补的规则。
- **复核**：PlayerChrome.tsx:114-117：全屏的是 .live-player-stage，外层 .live-player（player.css:4，container-type:inline-size）不进顶层，宽度仍是格子宽。我在 scratchpad 里用无头 Chrome 159 做了对照：300px 的 inline-size 容器里放一个 showModal 的 dialog（同样进顶层，宽 838px），@container (max-width:360px) 仍然命中（display:none）；把容器改成 500px 就不命中。说明顶层元素按 DOM 祖先容器查询。所以 ≤360px 的格子全屏后，wall.css:234-241 照样藏掉播放/暂停（wall-play-control）、进入聚焦、音量、缓冲、两个 select、回到最新。只有 player.css:434 把「更多」放回来（51a393d 加的，说明作者知道全屏时查询仍生效，但只补了这一个）。docs/player.md:28 写的「窄于 360 像素只留出声和全屏」说的是窄格子本身，没有写全屏的情况，两份审查文档里也没有记录。栏目画面同理：.live-player 是栏宽（room-slot 最小 340），全屏时 ≤430/380/340 的规则照样生效；PlayerVolume.tsx:38 的 ResizeObserver 量的也是 .live-player，音量弹层仍是竖条。

- **#61**　聚焦模式左缘的透明条一直延伸到窗口底部，盖住播放键（`src/renderer/src/styles/player.css:199`）　同 #73。

- **#62**　小窗顶栏的收听键和播放模式键跟主题取色，浅色主题下落在黑底上几乎看不见（`src/renderer/src/styles/player.css:298`）　同 #72。

- **#63**　音量弹层里禁用的静音键沿用控制栏的白色，浅色主题下看不见（`src/renderer/src/styles/player.css:33`）　同 #59。

- **#64**　小窗顶栏一直显示，但只给它留了 32px，实际约 50px，压住画面顶部（`src/renderer/src/styles/integrations.css:10`）　同 #88。

- **#65**　监控室格子右上角：「缓冲中」标签和移出/加入按钮重叠，名字标签的宽度没给按钮留位置（`src/renderer/src/styles/wall.css:50`）　同 #74。

#### #66　播放器的卡片样式（外边距、边框、圆角、黑底）总被覆盖，只剩加载占位还用它，和真实画面对不上

低 · 过时样式 · 成本 S · `src/renderer/src/styles/player.css:4`

- **问题**：`.live-player { margin: 0 12px 4px }` 和 `.live-player-stage { border:1px solid; border-radius; background:#000 }` 是画面还嵌在栏里当卡片时的写法。现在 PlayerChrome 只在 `.player-surface` 里渲染，integrations.css:24/26 的 `.player-surface .live-player { margin:0 }`、`.player-surface .live-player-stage { border:0; border-radius:0; background:transparent }` 每次都会覆盖它们（栏目里的高度规则在两处重复）。唯一还吃到旧样式的是 RoomColumn.tsx:342 的 Suspense 占位 `<div className="live-player-stage">`：它不在 `.live-player` 里面，拿不到行内设置的 --player-h，所以是默认 200px，还带 1px 边框和圆角。
- **怎么遇到**：用户把画面高度拖到 400px 后重启。第一次打开画面、画面代码块还在加载时，栏里先出现一个 200px 高、带圆角边框的黑块，随后换成 400px 高、没有边框的画面，聊天列表跟着跳一下。以后改 player.css:4–6 也不会有任何效果，容易误导维护者。
- **建议**：删掉 player.css:4–6 里被覆盖的 margin、border、border-radius、background，高度只在一处定义；Suspense 占位改成 `<div className="player-surface">` 包一层 `.live-player-stage`，或者直接给它和真实画面相同的类名和 --player-h。

#### #67　画面在小窗或置顶窗播放时，栏里占位框固定 200px，不跟用户拖的画面高度

低 · 界面显示 · 成本 M · `src/renderer/src/styles/integrations.css:22`

- **问题**：`.player-surface:not(.is-active) { min-height: 200px; }` 是 0701c03（原生视图时代）的规则。现在非活动的栏内 surface 只放一个绝对定位的 `.player-placeholder`（「正在小窗播放 / 收回到这里」或「画面未播放 / 播放」），本身没有内容，高度就等于这个固定 200px。--player-h 只写在 `.live-player` 上，这里拿不到；56.25cqw 的上限也不起作用。
- **怎么遇到**：把栏内画面拖到 360px 高，点「小窗播放」：栏里的画面区缩成 200px，下面的弹幕列表上移 160px；点「收回到这里」又弹回 360px。反过来，窄栏（宽 300px，真实画面上限约 169px）里，占位框反而比画面高。
- **建议**：把 --player-h 放到 `.player-surface`（或 RoomColumn 的画面容器）上，非活动 surface 的高度改用和 `.live-player-stage` 相同的 `min(var(--player-h, 200px), 56.25cqw, 70vh)`。

#### #68　几条永远不生效的声明：音量条宽度、监控室的超分规则、监控室播放模式键的宽度、聚焦画面黑底

低 · 无效代码 · 成本 S · `src/renderer/src/styles/player.css:77`

- **问题**：grep 并按特异度核对过，下面这些在任何状态下都不生效：(1) player.css:77 `.live-player-volume { width:64px; min-width:40px }`，是滑条还在栏里时的写法；现在滑条只在 `.player-volume-panel` 里，player.css:367/373 总会覆盖它。(2) wall.css:239 `.wall-tile .enhancement-control`：`canEnhancePlayer`（src/shared/player.ts:31）只对 focus 和栏目全屏返回 true，监控室从不渲染 enhancement-control。(3) wall.css:157 `.wall-bar .playback-menu-trigger` 里的 `width:34px; padding:4px`：监控室用的是 compact，`.playback-menu.is-compact .playback-menu-trigger`（(0,3,0)）总会把它覆盖成 30px 宽、0 内边距。(4) player.css:131 `.focus-player { background:#000 }`：integrations.css:20 的 `.focus-player { background: transparent }` 在后面加载，总会覆盖它。(5) wall.css:26–28 和 integrations.css:41–42 重复，后者特异度更高。
- **怎么遇到**：维护时改这几处（比如想加宽监控室的播放模式键、给聚焦画面换底色、调音量条宽度）不会有任何效果，容易误以为别处有 bug。目前没有用户能看到的错误。
- **建议**：删掉 (1)(2)(4) 和 (3) 里被覆盖的 width/padding；(5) 只保留一处。

#### #69　注释描述的布局已经不存在：「原生视频」、空位「按按钮宽度」、「音量任何宽度都在」

低 · 文档与代码不符 · 成本 S · `src/renderer/src/styles/player.css:197`

- **问题**：(1) player.css:197「Nonmodal navigation paints above the native video…」：原生视图在 2e536a0 已经删除，导航现在盖在页面里的 <video> 上面。(2) ChatItem.tsx:133–134 说每行的 `.message-actions`「Empty otherwise, at the buttons' width, so the row's text wraps the same either way」：df2f06a 之后它是绝对定位、不占行宽，6fd564f 又删掉了 min-width，空的时候宽度是 0；聚焦预览（player.css:276–280）也依赖这个元素。今天的提交改了 MessageActions.tsx 和 messages.css 的同类注释，这一处漏了。(3) player.css:309「Volume stays available at every width」，而 wall.css:237 在不超过 360px 的格子里把 `.player-volume-control` 藏掉了。
- **怎么遇到**：维护者按 ChatItem 的注释以为空位还在占宽，可能又加回 min-width，重现今天修掉的问题；按 player.css:309 以为音量控件总在，就会漏看监控室窄格子（以及全屏时）没有音量。
- **建议**：改写这三处注释：197 去掉 native；ChatItem 写成「空的时候不占位置，按钮浮在时间左侧」；309 写明监控室窄格子例外，或者直接改 wall.css 让音量保留。

### 前端 · 条件渲染变体下的浮层与悬停 · 播放器、监控室、聚焦、置顶窗

- **#70**　浅色主题下，画面里的弹出菜单沿用了给深色画面用的 --accent，选中、悬停和焦点的颜色几乎看不见（`src/renderer/src/styles/player.css:128`）　同 #55。

#### #71　浅色主题下，黑色画面占位上的「收回到这里」「播放」按钮是深色字，看不见

中 · 界面显示 · 成本 S · `src/renderer/src/styles/integrations.css:44`

- **问题**：画面在小窗或置顶窗播放时，栏、聚焦和监控室格子里会显示 .player-placeholder：「正在小窗播放」加「收回到这里」按钮。此时这块 surface 不是 is-active，背景固定为 #050505，各主题都一样。占位里的按钮没有任何覆盖，沿用 base.css 的 button { color: var(--text); background: var(--control) }，浅色主题下就是 #1b2214 的字画在近黑的底上，对比度约 1.2:1。「画面未播放 + 播放」的占位以及置顶窗里同样的占位，用的是同一套样式。player.css:396 只为其中的 .error 写了固定浅红，按钮漏了。
- **怎么遇到**：浅色主题下，在某个栏里点「小窗播放」。栏里原画面的位置变黑，只能看到「正在小窗播放」，右边的「收回到这里」按钮几乎看不见。进监控室看同一房间的格子，结果一样。
- **建议**：补一条 .player-placeholder button 规则，照 .live-player-overlay button 和 .wall-tile-state button 的写法：白字、白色半透明描边和底，悬停时提亮。
- **复核**：PlayerSurfaceInDom.tsx:64-69：小窗或置顶窗正在播放时，以及画面未播放时，都渲染 .player-placeholder，里面是一个普通 <button>。integrations.css:7 给 .player-surface 定了 #050505，未激活时这块底不透明。base.css:51-52 的 button 取 background: var(--control)、color: var(--text)；浅色 --text 是 #1b2214，对 #050505 约 1.25:1。src/ 里 grep 不到任何 .player-placeholder button 或 .player-surface button 规则，只有 player.css:397 给 .error 写了固定浅红。.monitor-wall 的 color:#fff 不会传给按钮，因为按钮自己设了 color。roadmap.md:2313 记录过黑底上 .error 的处理，按钮那里没有提。

#### #72　浅色主题下，小窗标题栏的收听和播放模式按钮在黑底上是暗色，悬停后变成近黑，看不见

中 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:298` · 另见 #62

- **问题**：小窗（#popout）的标题栏 .popout-bar 是黑色渐变，常显（integrations.css:11）。栏里的 ListenButton 和 compact 的 PlaybackMenu 触发按钮都是 .icon-btn，颜色取主题的 --text-2，浅色主题下 #56604c 画在黑底上，约 3.2:1；悬停时 .icon-btn:where(:hover) 把颜色改成 --text（#1b2214），几乎和背景一样黑。收听按钮在房间没播放时是 disabled，再乘 0.45 的不透明度，就完全看不见了。墙栏有 .wall-bar .playback-menu-trigger { color:#fff }，控制条有 .live-player-bar .icon-btn { color:#fff }，唯独标题栏没写；只有 .popout-close 固定成了白色。
- **怎么遇到**：浅色主题下打开小窗，把鼠标移到标题栏的耳机或播放模式按钮上：图标从暗灰变成近黑，看起来像按钮消失了。
- **建议**：给 .popout-bar .icon-btn 写上白字和悬停底色 rgb(255 255 255 / 16%)，与 .live-player-bar 的写法一致；选中状态用品牌色。compact 触发按钮角上那个 surface-1 的小声浪底，也一并改成深色。
- **复核**：PopoutApp.tsx:18：ListenButton 是 icon-btn listen-toggle，PlaybackMenu compact 触发按钮是 icon-btn playback-menu-trigger（PlaybackMenu.tsx:75）。childWindow.ts:68-76 让小窗跟随 data-theme 和 data-palette。.popout-bar 的 color:#fff 被 base.css:87 .icon-btn 的 color: var(--text-2) 覆盖。浅色 #56604c 对纯黑约 3.2:1；标题栏渐变只有 70% 到 0 的黑，压在亮画面上实际更低（按估算的背景约 2.2:1）。base.css:94 .icon-btn:where(:hover) 把颜色换成 --text #1b2214，在黑底上约 1.3:1。房间没在播放时按钮 disabled，再乘 0.45 透明度（base.css:63）。styles 里只有 .popout-close 固定成白色（player.css:303），.popout-bar .icon-btn 没有任何规则。compact 声浪的底色用 --surface-1（player.css:320），浅色下是白色小方块。

#### #73　聚焦模式左缘的导航感应条悬停后扩到 34px，而且一直延伸到窗口底部，会盖住画面的暂停键和底部第一个按钮

中 · 界面交互 · 成本 S · `src/renderer/src/styles/player.css:201` · 来自 `781d7ebd` · 另见 #61

- **问题**：.focus-navigation-edge 是 fixed 定位，top:76px、bottom:0、z-index:9，平时 8px 宽，:hover 时变成 34px 宽，而且整条都能接收点击，导航按钮却只在顶部 28px 那一小段。聚焦舞台从 x=0 开始，画面控制条的暂停/播放键在 x=6–34，回看条从 x=8 开始，底部操作行的第一个按钮从 x=14 开始。指针一旦进入左边 8px，整条就扩到 34px，把这些控件全部盖住，点击落在感应条上，什么都不会发生。墙栏以前出过同样的问题（roadmap 1967 行），已经改成只在最上沿弹出；这里没有对应处理。
- **怎么遇到**：窗口最大化、处于聚焦模式时，把鼠标甩到屏幕左边，再往下移到画面左下角点暂停：点不到，要先把鼠标移到 x>34 再移回来。点回看条最左端（最早的位置），或点底部第一个付款按钮的左半边，也一样没反应。
- **建议**：感应条只保留顶部一段，比如高度改成触发按钮高度加一点余量，不要 bottom:0。或者让条本身 pointer-events:none，只在条内的触发按钮上接收指针，用 :has(:hover) 决定是否展开。
- **复核**：player.css:199-203：.focus-navigation-edge 用 fixed 定位，left:0、top:76px、bottom:0、z-index:9，自身接收指针（没有 pointer-events:none），:hover 时宽度从 8px 变成 34px。可点的触发按钮只在顶部 28px。App.tsx:815 的这个 div 上只有 onPointerEnter 和 onFocus，没有点击处理。聚焦时 .rooms 的 padding 为 0（player.css:106），舞台从 x=0 开始。控制条 padding 是 6px（player.css:26），暂停键在 x 6–34；回看条 left:8px（第 39 行）；底部操作行 padding 14px（第 134 行），第一个是 RevenueButtons（FocusStage.tsx:66）。指针从左缘 8px 进入后，只要不越过 x=34，:hover 一直成立，点击落在这个空 div 上。docs 里没有相应的取舍记录；roadmap.md:1967 记的是墙细栏的同类问题，处理方式不同。

#### #74　监控室格子右上角，抽奖图标、「缓冲中」和悬停出现的移除按钮叠在同一位置，想点抽奖详情会点到「移出监控室 / 关闭直播间」

中 · 界面交互 · 成本 S · `src/renderer/src/styles/wall.css:55` · 来自 `874765ec` · 另见 #65

- **问题**：.wall-tile-actions 在格子的 top:8px、right:8px，z-index 为 4。PlayerChrome 在画面里放了 LotteryBadges（community.css:177，同样是 top:8px、right:8px，可以点），它所在的 .player-surface 的 z-index 只有 1。.wall-tile .live-player-buffering 也被挪到了 top:8px、right:8px。抽奖胶囊只有悬停时才能去点，而悬停正好会让移除按钮浮出来：最右边 26px 的 X 正好压在胶囊最右边 26px 的 ⓘ 详情按钮上，「加入房间栏」又压住倒计时按钮的一部分。
- **怎么遇到**：监控室里有一个开着天选或红包的直播格子，把鼠标移到右上角抽奖图标的 ⓘ 上点击：实际点到的是「从监控室移除」；如果是只在监控室打开的房间，则是「关闭直播间」，房间直接被关掉。格子起播缓冲时，「缓冲中」也被抽奖胶囊和按钮盖住。
- **建议**：在墙格里把 .lottery-badges 放到按钮下面（比如 top:40px，与 shift-tag 同排），或者放到左上角名字标签的下方。「缓冲中」也避开按钮所在的那一角。
- **复核**：community.css:177/181/184：.lottery-badges 在 top:8px、right:8px，⓪ 详情按钮宽 26px、在胶囊最右端，胶囊高 26px（第 182 行 min-height）。抽奖胶囊在 PlayerChrome.tsx:134 的 stage 里，而 .wall-tile .player-surface 是 z-index:1 的层叠上下文（wall.css:25）。.wall-tile-actions 同样在 top:8px、right:8px，z-index:4（wall.css:55），最右边的 X 也是 26×26（第 58 行），和 ⓘ 完全重合。按钮只在 data-awake 加 :hover 时出现（第 57 行），IDLE_MS=2500（MonitorWall.tsx:61）；移到 ⓘ 上马上点击时，墙处于醒着的状态，按钮在最上层。点到的 X 走 onRemove（MonitorWall.tsx:263-265）；对只在监控室打开的房间，App.tsx:274 直接 leave(roomId) 关闭房间，没有确认。wall.css:50 把「缓冲中」也放在同一角。roadmap 和审计里都没有相关记录。

- **#75**　窄于 360px 的监控室格子进入画面全屏后，控制条仍按窄格子显示：没有暂停、音量、清晰度，「更多」里的编码下拉也不见了（`src/renderer/src/styles/wall.css:234`）　同 #60。

#### #76　栏里开着「仅听声音」时画面高 72px，此时暂停或出错，提示字被裁掉一半，「播放 / 重试」按钮被控制条压住

低 · 界面显示 · 成本 S · `src/renderer/src/styles/player.css:8` · 来自 `781d7ebd`

- **问题**：audio-only 时 stage 固定 72px（内高 70）。.live-player-overlay 的上下 padding 是 8px 和 40px，内容区只剩约 22px，但 paused、yielded、error、popped 状态都会放一行字（约 20px）、10px 间隔和一个 28px 高的按钮，合计约 58px。flex 居中溢出后，文字上半截超出 stage 被 overflow:hidden 裁掉，按钮在 y≈20–48，下半截落在常显的控制条里（y≈34–70），而控制条排在后面、画在上层。只有「仅播放声音」这种只有一行字的状态才放得下。
- **怎么遇到**：在栏里的「更多」中点「仅听声音」，再按暂停（或者在单画面模式下切到别的房间，变成「播放已暂停」）：只能看到「已暂停」的下半截字，「播放」按钮下半截被控制条压住，点下半截没有反应。
- **建议**：audio-only 时让提示和按钮横排在一行（flex-direction:row），并把 padding-bottom 改成控制条实际高度 36px；或者在 audio-only 下只显示文字，不显示重复的播放按钮，控制条上已经有一个。

#### #77　开启减少动态效果后，看图的操作提示一直不消失，与 roadmap 的说法相反

低 · 文档与代码不符 · 成本 S · `src/renderer/src/styles/viewer.css:56` · 来自 `c58671e0`

- **问题**：.image-viewer-hint 靠第二段动画 image-viewer-out（延迟 3.2s，forwards）淡出，没有计时器把它卸载（ImageViewer.tsx:282 在 ready 期间一直渲染）。viewer.css 自己的减少动态效果块里给它写了 animation:none，淡出动画也就没了，提示一直以不透明的状态盖在图片底部。roadmap.md:2314 写的是「看图提示……减少动态效果下延迟不变，不受影响」，这只在全局 1ms 规则下成立，被这一行推翻了。
- **怎么遇到**：在系统里关掉动画效果，打开任意一张动态配图：底部的「滚轮缩放 · 拖动查看 · 双击放大 · 点空白处关闭」一直留着，翻页、缩放后也不会消失，挡住图片的下沿。
- **建议**：减少动态效果下改成 animation: image-viewer-out 1ms 3.2s forwards（只去掉淡入），或者 animation:none 再加 opacity:0 并配一个 3.2 秒的定时器卸载；同时修正 roadmap 那一句。

- **#78**　聚焦预览里，没有 UID 的弹幕行用键盘进不去，未登录时整张预览都无法用键盘复制（`src/renderer/src/styles/player.css:276`）　同 #48。

#### #79　监控室格子的名字很长时，名字标签末尾的「仅监控室」和出声图标被悬停按钮盖住

低 · 界面显示 · 成本 S · `src/renderer/src/styles/wall.css:37`

- **问题**：.wall-tile-tag 的 max-width 是 calc(100% - 16px)，没有给右上角的 .wall-tile-actions（一个或两个 26px 的按钮，z-index 4）留出位置。名字很长时，标签会一直伸到右边。名字本身会省略，但它后面的 .wall-tile-sound、「轮播中」和 .wall-tile-only 是 flex:none，会排在标签最右端。悬停时，按钮正好浮在这几个标记上面，而这时标签本身也在显示。
- **怎么遇到**：把一个主播名很长、只在监控室打开的房间放进窄格子，鼠标移上去：「仅监控室」标记和正在出声的耳机图标被「加入房间栏 / 关闭直播间」按钮挡住。
- **建议**：悬停时（或一直）把 max-width 设成 calc(100% - 16px - 按钮组宽度 - 间距)，按钮组宽度可以用 :has(.wall-tile-action + .wall-tile-action) 判断有几个按钮。

#### #80　置顶窗带画面时，右下角的缩放手柄压住了画面控制条「更多」按钮的一角

低 · 界面交互 · 成本 S · `src/renderer/src/styles/overlay.css:77` · 来自 `781d7ebd`

- **问题**：置顶窗解锁并开启画面时，.overlay-grip 是 16×16，right:0、bottom:0，z-index 1，盖在画面层（z-index 0）之上。画面控制条的右下角正好是 overlay 变体最后一个按钮「更多」（right 6px、bottom 4px、28×28），两者重叠约 10×12px，点在这块上会开始拖动缩放窗口，而不是打开菜单。
- **怎么遇到**：打开带画面的置顶窗（未锁定），点「更多」按钮的右下部分：窗口跟着鼠标变大或变小，菜单没有打开。
- **建议**：overlay 带画面时给控制条加右侧和底部留白（例如 .overlay.has-video:not(.is-locked) .live-player-bar { padding-right: 18px }），或者把缩放手柄缩小、移到控制条之外。

### 前端 · 颜色与所在底色不匹配 · 面板与对话框

#### #81　浅色配色下本场排行第 1 名的名次用金色，几乎看不见

中 · 缺陷 · 成本 S · `src/renderer/src/styles/community.css:223` · 来自 `781d7ebd`

- **问题**：.rank-place.place-1 写的是 color: var(--gold)，而 --gold (#ffb027) 只在 :root 里定义，三套浅色配色都没有覆盖。11px、600 字重的「1」画在白色或浅色底上，对比度只有约 1.8:1。gifts-superchat.css 里的 .price-pill 已经为浅色单独写了 #b86e00，说明知道金色在浅色下不能做文字，这里漏了。同类写法还有 messages.css:195 的 .tag-admin 和 gifts-superchat.css:9 的连击数量，不在本单元。
- **怎么遇到**：粉白（默认浅色）或嫩绿配色下，展开房间头的本场排行，或打开本地记录工具里的消费排行（floating-panel，底色 --surface-3 为 #fff）：第 1 名的名次是 #ffb027 压在 #fff 上，约 1.83:1；自己排第一时压在 --accent-soft 上，同样看不清。
- **建议**：在 tokens.css 的浅色块里加一个金色文字档（如 --gold-text: #8b5700 或沿用 #b86e00），深色下等于 --gold；place-1、tag-admin、连击数量都改用它，并在 palette.test.ts 的文字对比度检查里加上这一档。
- **复核**：community.css:223 `.rank-place.place-1 { color: var(--gold) }`；tokens.css:20 只在 :root 定义 --gold:#ffb027，三套浅色块（101-197 行）都没有覆盖，accessibility.css 也没有。名次由 SessionRankPanel.tsx:16 和 HistoryToolsPanel.tsx:193 输出 `rank-place place-${rank}`，房间栏底色 rooms.css .room-column 为 --surface-1（浅色 #fff），本地记录工具 .floating-panel 为 --surface-3（浅色 #fff）。用 bun 按 WCAG 公式算：#ffb027 对 #fff 为 1.83:1，粉白下自己那一行（accent-soft 14% 叠白）为 1.59:1。gifts-superchat.css:32 已为浅色把 .price-pill 改成 #b86e00，说明同类问题已知。roadmap 1803 行「金色…留着」只是降噪时保留色相，1894 行「排行名次」是保留强调色用法，都不是对浅色对比度的取舍；审计第 14 条只补了 ok/warn/danger 的 -text 档，没有金色。palette.test.ts 不检查 --gold。默认粉白配色下展开本场排行即可看到。

#### #82　浅色下抽奖详情里「天选时刻」标签只有 2.5:1，倒计时 3.3:1

中 · 缺陷 · 成本 S · `src/renderer/src/styles/community.css:199` · 来自 `ed4f7416`

- **问题**：.lottery-details 把 --lottery 设成 --gold。头部的小字是 color-mix(--lottery 60%, --text-2)，倒计时（第 206 行）是 color-mix(--lottery 65%, --text)。浅色配色下 --gold 还是深色主题那个亮橙，和深色文字混出来仍然偏浅：小字压在金色 10% 的头部淡底上，倒计时压在 --surface-2 上，都低于 4.5:1。人气红包那一类混的是 --danger 填充档，小字约 4.1:1，同样踩线。
- **怎么遇到**：粉白配色下，直播间出现天选时刻，点抽奖胶囊上的 ⓘ 打开详情：头部 11px、600 字重的「天选时刻」约为 rgb(192,142,62) 压在 rgb(253,235,225) 上，约 2.5:1；「剩余时间」后面 16px 的倒计时约 rgb(177,124,36) 压在 #fdf1f6 上，约 3.3:1。
- **建议**：浅色下 --lottery 改用金色文字档（同上一条的 --gold-text），人气红包改用 --danger-text。或者在 [data-theme='light'] .lottery-details 里给 small 和 .lottery-countdown 直接写深一档的颜色。
- **复核**：community.css:193 `.lottery-details { --lottery: var(--gold) }`，199 行 header small = color-mix(--lottery 60%, --text-2)，196 行头部底 = --lottery 10% 叠在 .lottery-details 的 --surface-2 上，206 行倒计时 = color-mix(--lottery 65%, --text)。LotteryBadges.tsx:107/109 输出 <small>{kindName}</small> 和 dd.lottery-countdown。--gold 在浅色下未覆盖。bun 计算：粉白 small 2.53:1、倒计时 3.32:1；嫩绿 2.54/3.29；丁香紫 2.57/3.28；红包 kind-red（--danger #e5484d）small 4.11:1。倒计时 16px/600 不算 WCAG 大字，均低于 4.5:1。gifts-rank-lottery.md 和 roadmap 第 964 行只记了卡片结构，没有颜色取舍；审计文件无相关条目。

#### #83　深色下动态卡「直播推荐」标签白字压浅绿底，约 2.2:1

中 · 缺陷 · 成本 S · `src/renderer/src/styles/dynamics.css:92` · 来自 `343d445b`

- **问题**：.dynamic-video.is-live small 的底色是 color-mix(--room-live 85%, #000)，字色沿用 .dynamic-video small 的 #fff。深色主题的 --room-live 是浅绿 #a8dca3，混 15% 黑以后还是 rgb(143,187,139)，白字在上面约 2.18:1。浅色配色下 --room-live 是深绿，白字没问题，所以只坏在深色。
- **怎么遇到**：深色主题下，打开直播列表的「动态」页，有一条直播推荐动态：封面左上角 11px 的白色「直播推荐」压在浅绿色块上，几乎读不出。
- **建议**：这块色块不要跟主题取色：它画在封面上，和 .dynamic-video small 的时长标签一样，用固定的深色半透明底，比如 rgb(0 0 0 / 60%)，再配一个固定的绿点。或者固定用深绿（如 #2b6136）配白字。
- **复核**：dynamics.css:91 `.dynamic-video small { color: #fff }`，92 行 `.dynamic-video.is-live small { background: color-mix(in srgb, var(--room-live) 85%, #000) }`；DynamicCard.tsx:56-59 直播推荐封面输出 <small>直播推荐</small>。深色 --room-live #a8dca3（tokens.css:31）混 15% 黑 = rgb(143,187,139)，bun 计算白字对比 2.18:1；浅色 --room-live #2b6136 时为 8.99:1，所以只坏在深色。该规则自 343d445（2026-11-26）起，--room-live 深色值自 b219bf1 起未变。roadmap 第 350 行只记录封面改为应用内开房间，没有颜色取舍；roadmap 1900 行说明巡检里没有带内容的动态列表，hover 场景也没覆盖到。

#### #84　直播列表和直播发现的搜索框，输入的字和占位提示一样灰

低 · 界面显示 · 成本 S · `src/renderer/src/styles/community.css:40` · 来自 `781d7ebd`

- **问题**：.community-search 给整个框写了 color: var(--text-3)，本意是让放大镜图标变淡。里面的 input 没有自己的颜色，base.css 又写了 input { color: inherit }，于是输入的文字也继承成 --text-3，和 ::placeholder 完全同色。和今天修的问题是同一种：容器的颜色被一个本该有自己颜色的子元素继承了。player.css:216 的 .focus-navigation-join 和它的 input（第 219 行）是同一种写法，聚焦模式侧栏的「输入房间号」框也一样。
- **怎么遇到**：任意配色下，打开直播列表，在「搜索主播、标题或房间号」里输入「原神」，或在直播发现里输入关键词：输入的字和空框时的提示一样淡，看不出框里是已经输入的内容还是提示。
- **建议**：给 .community-search input 加上 color: var(--text)（.focus-navigation-join input 同样处理），图标仍然继承容器的 --text-3。

#### #85　选中的礼物和 SC 档位在指针还停着时失去选中样式

中 · 界面交互 · 成本 S · `src/renderer/src/styles/revenue.css:288` · 来自 `781d7ebd` · 另见 #101

- **问题**：.gift-card:hover:not(:disabled) 的权重是 (0,3,0)，高于 .gift-card[aria-pressed='true'] 的 (0,2,0)。悬停时它把底色换回 --surface-2、描边换成 --border-strong、阴影换成 shadow-md，强调色的底、描边和外圈都没了。第 122 行的 .sc-tier:hover 对 .sc-tier[aria-pressed='true'] 也一样。第 342 行的 .gift-variants button:hover 会盖掉选中款式的强调色描边。roadmap 2026-12-12 已经约定「已经选中的页签、选项悬停时不变」，页签修了，这几张卡片没有修。hover 场景只量对比度，量不出选中状态丢了。
- **怎么遇到**：打开送礼物面板，点一个礼物。点完指针还停在卡片上，卡片立刻变回灰色描边加普通底，和没选中的一样，直到指针移开才显示选中。SC 面板点一个档位，是同样的情况。
- **建议**：给悬停规则排除选中项：.gift-card:hover:not(:disabled, [aria-pressed='true'])、.sc-tier:hover:not(:disabled, [aria-pressed='true'])、.gift-variants button:hover:not(:disabled, [aria-pressed='true'])，或者给选中规则补上同等权重的 :hover 版本。
- **复核**：revenue.css:288 `.gift-card:hover:not(:disabled)` 权重 (0,3,0)，高于 291 行 `.gift-card[aria-pressed='true']` 的 (0,2,0)，悬停时 border-color/background/box-shadow 被换成 --border-strong/--surface-2/--shadow-md；290 行 img 1.08 也压过 292 行的 1.1。RevenueDialog.tsx:502 普通礼物卡带 aria-pressed={card === item}，点完指针仍在卡上。SC：122 行 `.sc-tier:hover:not(:disabled)` (0,3,0) 压过 123 行选中规则，只剩 126 行价格和小字的强调色。款式：342 行 `.gift-variants button:hover:not(:disabled)` (0,3,1) 压过 346 行 (0,2,0) 的描边，accent-soft 底色保留（base.css:61 只加 background-image）。roadmap 1830 行的取舍是「已经选中的页签、选项和开关悬停时不变」，1818 行把礼物/SC 页签悬停后失去选中样式记为 bug，并在 revenue.css:10 用 :not([aria-pressed='true']) 修了页签；卡片没修，代码和记录的意图相反，不是 already_decided。hover 场景只量对比度（roadmap 1826），量不出这种状态丢失。

#### #86　设置「关于」里下载进度条的轨道和对话框同色，看不见

低 · 界面显示 · 成本 S · `src/renderer/src/styles/activity.css:124` · 来自 `03c595d7`

- **问题**：.about-progress 和 ::-webkit-progress-bar 的底色都是 --surface-3，而进度条直接放在设置对话框（.modal，底色 --surface-3）上，中间没有别的底色。四套配色下轨道都和背景完全同色（深色 #25252b，浅色 #fff），只看得到已下载的那一段。
- **怎么遇到**：设置 → 关于 → 下载并更新：刚开始下载时只有一小段粉或绿的线，看不出整条有多长、还剩多少；下载过程中也只有一截长度在变的色条，没有轨道作参照。
- **建议**：轨道改用比对话框深一层或浅一层的底色，比如 --control-hover 或 --surface-2（浅色下 --surface-2 比白色深），两处同时改。

#### #87　跳转 B 站的礼物卡上「官方」小胶囊和卡片同色，注释说的提示看不出来

低 · 过时样式 · 成本 S · `src/renderer/src/styles/revenue.css:335` · 来自 `ed4f7416`

- **问题**：第 329–330 行的注释说虚线框加一枚小链接胶囊，在指针移上去之前就告诉用户点击会离开应用。可是 .gift-official 的底色是 --surface-2，卡片 .gift-card 的底色也是 --surface-2，平时胶囊没有底，只剩一行 --text-2 小字。只有悬停时，卡片变成 --accent-soft、胶囊变成 --surface-1，才看得出是胶囊，和注释说的「指针移上去之前」正好相反。
- **怎么遇到**：任意配色下，打开送礼物面板，看大航海或有自己流程的礼物卡：卡上「去 B 站」那行字和普通说明文字一样，看不出是一枚链接胶囊；要把指针移上去才出现胶囊外形。
- **建议**：平时给胶囊一个和卡片不同的底，比如 --control 或 --surface-1，悬停时再换成强调色；或者删掉胶囊外形，把注释改成和现状一致。

### 前端 · 旧布局留下的样式 · 面板与对话框

#### #88　小窗标题栏一直显示，画面被压低 32 px（原生画面时代的覆盖规则还在）

中 · 过时样式 · 成本 S · `src/renderer/src/styles/integrations.css:11` · 来自 `0701c03` · 另见 #64

- **问题**：integrations.css 最后加载，其中 `.popout-page .popout-bar { opacity: 1 }`（第 11 行）压过 player.css:298-301 的 `opacity: 0` 和悬停才显示的规则，标题栏因此一直显示；第 10 行 `.popout-page .player-surface { inset: 32px 0 0; height: calc(100% - 32px) }` 又给它预留了 32 px。这两条是 0701c03（2026-11-04）在原生画面时代写的：当时视频是页面下层的原生视图，标题栏要占住自己的一条。新版画面和标题栏都在同一页里，player.css 按悬停叠在画面上设计。docs/player.md:102 写「鼠标移上去会出现标题栏」，PopoutApp.tsx 的注释写「a title bar shown on hover」，两处都和实际表现相反。
- **怎么遇到**：打开任意房间的小窗（默认 16:9）：标题栏和关闭按钮一直显示；画面区只有窗口高度减 32 px，16:9 的画面左右出现黑边；标题栏下半段（padding-bottom 14 px 加 30 px 高的控件）还压着画面顶部。鼠标移开后标题栏也不会隐去。
- **建议**：删掉 integrations.css 第 10、11 行，让 player.surface 在小窗里铺满（`.player-surface.variant-popout` 已经是 100%），标题栏按 player.css 悬停淡入。player.cjs 里补一条小窗断言：舞台高度等于 innerHeight，鼠标不在窗内时 `.popout-bar` 的 opacity 为 0。
- **复核**：styles.css 第 25 行最后 @import integrations.css。integrations.css:11 `.popout-page .popout-bar{opacity:1}`（权重 0,2,0）压过 player.css:299 `.popout-bar{opacity:0}`（0,1,0），:301 的悬停淡入因此失效，标题栏一直显示。integrations.css:10 `.popout-page .player-surface{position:absolute;inset:32px 0 0;height:calc(100% - 32px)}` 与 :8 `.player-surface.variant-popout{height:100%}` 同为 0,2,0，但写在后面，所以生效。PopoutApp 渲染的就是 `.popout-page > header.popout-bar + PlayerSurface(variant=popout)`，PlayerSurfaceInDom.tsx:63 的类名是 `player-surface variant-popout is-in-dom`，规则全部命中。player-dom.ts:100 只调 setAspectRatio(16/9)，没有给 32 px 留额外尺寸，所以画面区是 W×(H−32)，镜像按 object-fit:contain 显示，左右出现黑边。标题栏高约 6+30（控件 min-height 30）+14=50 px，下面 18 px 压在画面上。这两行在 0701c03 原生画面时代写入，当时为原生视图让出一条位置；2e536a0 删旧版时没有清理（roadmap 2634 只删了 popout-root body::before）。player.css:293 的注释、PopoutApp.tsx:10 的注释、docs/player.md:102「鼠标移上去会出现标题栏」都和实际表现相反。e6.cjs:172 只比较了宽度，没有测高度。roadmap 和 audit 里没有把常显标题栏记为决定。

#### #89　窄窗口下「直播列表」只剩图标时，内边距规则被顶栏统一规则盖掉

低 · 过时样式 · 成本 S · `src/renderer/src/styles/community.css:304` · 来自 `eb064aa`

- **问题**：`@media (max-width: 1000px)` 里的 `.follow-trigger { padding: 0 10px }`（权重 0,1,0）配合 `.follow-trigger > span { display: none }`，把按钮收成只剩图标的窄按钮。eb064aa（2026-12-13）在 app-shell.css:50 加了 `.topbar :is(.follow-trigger, .wall-trigger, .account > .playback-menu-trigger, …) { padding-inline: 12px }`，`:is()` 取最高的参数权重，整条是 0,3,0，所以 10 px 那条再也不生效。同一媒体查询里 join-form 按钮的收窄规则权重相同、加载更晚，仍然生效，只有这一条失效。
- **怎么遇到**：窗口宽度 ≤1000 px 时，「直播列表」按钮只剩爱心图标，宽 42 px（左右各 12 加边框），比原意宽 4 px，也比紧挨着的 36 px「动态」按钮宽，两者并排看得出不齐。
- **建议**：在媒体查询里写 `.topbar .follow-trigger { padding-inline: 10px; }`，或者按其他只剩图标的按钮改成 `width: var(--bar-control); padding: 0`。改后 fit 场景量一下 1000 px 以下这个按钮的宽度。

#### #90　本场排行的刷新按钮只改了宽度，实际是 22×30，把页签行撑高

低 · 界面显示 · 成本 S · `src/renderer/src/styles/community.css:218` · 另见 #104

- **问题**：`.rank-refresh { margin-left: auto; width: 22px; min-height: 22px; }` 只覆盖了宽度和最小高度，`.icon-btn` 自带的 `height: 30px`（base.css）仍然生效，按钮实际是 22 宽 30 高。旁边的页签都是 22 px 高（`.rank-tabs button[role='tab'] { min-height: 22px }`），这一行被撑到 30 px。悬停巡回只检查高度是否在刻度上，30 在刻度上，所以没有报。
- **怎么遇到**：展开房间栏的「本场排行」，切到「在线榜」或「贡献榜」：刷新按钮悬停时的底色是 22×30 的竖长圆角块，页签行比「本地」页签（没有刷新按钮）高 8 px，切换页签时下面的列表上下跳 8 px。
- **建议**：改成 `width: 22px; height: 22px; min-height: 22px;`，和 `.reply-answering .icon-btn` 的写法一致。

#### #91　账本详情的「复制订单号」写了 24×24，实际 24×30

低 · 界面显示 · 成本 S · `src/renderer/src/styles/ledger.css:44`

- **问题**：`.ledger-detail dd .icon-btn { width: 24px; height: 24px; }` 没有同时覆盖 `.icon-btn` 的 `min-height: 30px`，高度仍是 30，按钮成了 24 宽 30 高，也让订单号那一行比 dl 里其他行高。d073882 修 toast 关闭按钮的 24 px 时同时改了 min-height，这里漏了。layouts.css:18 的 `.layout-tools .icon-btn { width: 28px; height: 28px }` 也是同样写法（28×30）。
- **怎么遇到**：账本里展开一笔有订单号的记录，把鼠标移到复制按钮上：悬停底色是竖长的 24×30 块；「订单号」这一行比上下几行高约 6 px。
- **建议**：按刻度改成 `width: 26px; height: 26px; min-height: 26px;`（26 是控件高度刻度上的一档）；layouts.css:18 同样补上 min-height。

#### #92　弹幕区的抽奖胶囊盖住进场/关注提示的右上角

低 · 界面显示 · 成本 S · `src/renderer/src/styles/community.css:175` · 另见 #102

- **问题**：没打开画面时，抽奖胶囊放在 `.entry-hint-anchor` 里（RoomColumn.tsx:363，`.lottery-badges.placement-chat`，top 3、right 8、z-index 3）。礼物提示为它让了位（`.entry-hint-anchor:has(.lottery-badges) .gift-ticker { right: 96px }`），同一个锚点里的 `.entry-hint`（top 8 或 26、right 12、最宽 340 px、z-index auto）没有让，被画在胶囊下面。roadmap 只把 6 秒文字提醒盖住礼物提示记为已知取舍，没有提到进场提示。
- **怎么遇到**：收起画面的房间里有天选或红包，有人进场或关注时：进场提示右上角约 90×21 px 被胶囊盖住，挡住右端的圆点和较长昵称的后半段；同时有两种抽奖时胶囊竖着叠两层，挡住的范围更大。窄栏里提示宽度是 100% − 24 px，昵称更容易被挡。
- **建议**：加 `.entry-hint-anchor:has(.lottery-badges) .entry-hint { right: 96px; width: min(340px, calc(100% - 108px)); }`，或者有胶囊时把提示放到胶囊下方（`top` 取胶囊列的高度）。在 rooms 或 chat 场景里用夹具同时放一个抽奖和一条进场提示，检查两者不相交。

#### #93　三处滑块底板仍按 3 px 内边距和间距计算，注释也写着 3 px

低 · 过时样式 · 成本 S · `src/renderer/src/styles/community.css:342` · 来自 `8f8c249`

- **问题**：8f8c249（刻度统一）把 `.discovery-tabs`、`.dynamic-filters`（dynamics.css:39）的 padding 和 gap 从 3 px 改成 4 px，`.community-tabs`（community.css:25）的 gap 从 3 改成 4，但绝对定位的滑块没有跟着改：discovery 是 `top/bottom/left: 3px; width: calc((100% - 9px) / 2); translateX(100% + 3px)`，dynamic-filters 是 `top/bottom/left: 3px; width: calc((100% - 15px) / 4); translateX(100% + 3px)`，community-tabs 的宽度和步长按 3 px 间距算。注释（community.css:29、341，dynamics.css:43）仍写「3px padding / gaps」，与代码不符。Segmented（composer.css:189）也是同样情况。
- **怎么遇到**：「发现」页的 搜索/分区、动态页的 全部/视频/图文/转发：选中块比按钮上、下和外侧各大 1 px，离轨道边 3 px，而轨道的内边距是 4 px，圆角也因此不同心；键盘聚焦时焦点框和选中块错开 1 px。直播列表的三个页签越往右滑块越偏，第三个页签处偏左约 0.7 px。
- **建议**：把滑块改成按 4 px 计算：discovery 用 `top/bottom/left: 4px; width: calc((100% - 12px) / 2); translateX(calc(100% + 4px))`；dynamic-filters 用 `top/bottom/left: 4px; width: calc((100% - 20px) / 4); translateX(calc(var(--at) * (100% + 4px)))`；community-tabs 用 `width: calc((100% - 16px) / 3); translateX(calc(var(--at) * (100% + 4px)))`。同时更正注释。style-scale 测试可以把 top/left/inset 也纳入刻度检查。

#### #94　大航海卡片的悬停规则一直被「去 B 站操作」卡片规则整条覆盖

低 · 无效代码 · 成本 S · `src/renderer/src/styles/revenue.css:326` · 来自 `ed4f741`

- **问题**：RevenueDialog.tsx:497-501 里大航海卡片一定同时带 `gift-guard` 和 `gift-handoff`（official = guard || special）。`.gift-card.gift-guard:hover:not(:disabled) img { filter: grayscale(0.35); opacity: 0.85 }` 和 `.gift-card.gift-handoff:hover:not(:disabled) img { filter: grayscale(0.2); opacity: 0.95 }` 权重都是 0,4,1，后者更晚，所以前者永远不生效；第 325 行 `.gift-card.gift-guard img` 的 transition 也和第 332 行完全重复。这些是 2026-11-05 的大航海样式，ed4f741（12-01）加了通用的 handoff 卡片后被取代，但没有删。
- **怎么遇到**：维护时调大航海卡片的悬停灰度（第 326 行），界面上没有任何变化，容易误以为改动没生效或者改错了文件。
- **建议**：删掉 revenue.css 第 325、326 行。大航海卡片如果要和别的 handoff 卡片不同，改成 `.gift-card.gift-handoff.gift-guard:hover…`，让它的权重高过通用规则。

#### #95　community.css 里一批匹配不到元素或永远被覆盖的规则（旧屏蔽面板、旧顶栏按钮）

低 · 无效代码 · 成本 S · `src/renderer/src/styles/community.css:126`

- **问题**：在 src/renderer/src 的 TSX/TS（含拼接类名）里 grep 的结果：`.community-foot-link`（81-82 行）从来没被任何组件使用；`.display-setting-actions`（126-127 行）在 475228d（11-05）就从 TSX 里删了；`.history-setting-label` 和 `.history-setting`（308、310 行，以及 messages.css:164）也一样。另外几条永远被覆盖：`.display-setting-section { margin-top: 20px }`（111 行）只用在 `settings-group display-setting-section` 上，被之后加载的 `.settings-group { margin: 0 0 16px }`（motion-settings.css:52）覆盖；`.community-tabs { margin: 0 20px 8px }`（25 行）只出现在页签标题里，总被 `.community-heading.has-tabs .community-tabs { margin: 0 }` 覆盖；`.room-meta .display-filter-trigger { margin-left: 0 }`（7 行）抵消的东西不存在，自动外边距只给 `.chip-toggle`，而这个按钮不是 chip-toggle。UserCardDialog.tsx:33 的「个人空间」链接仍带 `className="primary"`，但 `.primary` 只对 `button.primary` 生效，roadmap 1891 也已把它改成普通按钮。
- **怎么遇到**：调整「屏蔽与高亮」设置页的分组间距时改 `.display-setting-section` 的 margin-top，没有效果；只看 class 名会以为「个人空间」是主按钮，或以为顶栏还有「本地记录」按钮要兼顾窄屏。
- **建议**：删除 81-82、126-127、308、310 行和 messages.css:164；删除第 111 行的 margin-top 和第 25 行的 margin（或把页签只在标题里的情况写成基础样式）；删除第 7 行；去掉 UserCardDialog 链接上的 `primary`。

#### #96　全屏透明底色规则是原生画面时代的遗留，永远被 #000 覆盖，注释也过时

低 · 无效代码 · 成本 S · `src/renderer/src/styles/integrations.css:31` · 来自 `2e536a0`

- **问题**：2e536a0 删掉原生画面后，页面里的画面都是 PlayerSurfaceInDom（带 `is-in-dom`），置顶窗的 PlayerSurfaceRemote 不会全屏（PlayerChrome.tsx:191 对 overlay 不显示全屏按钮）。所以第 31-32 行 `.player-surface .live-player-stage:fullscreen { background: transparent }` 和 `::backdrop { background: transparent }` 总被第 72 行 `.player-surface.is-in-dom …:fullscreen/::backdrop { background: #000 }` 覆盖。第 33 行注释「underlying page paint must not cover the video」说的是原生视图在页面下层时的层级，现在不存在了。第 7 行 `.player-surface { display: grid; place-items: center; min-height: 96px }` 也被第 21-22 行的 `display: block` 和 `min-height: 200px` 覆盖。
- **怎么遇到**：以后排查全屏黑底或透明问题时，会先去改第 31-32 行的透明底色，改了不生效；注释还会让人以为全屏时页面需要镂空。
- **建议**：删掉第 31-32 行的 `background: transparent`（保留 width/height），把第 72 行的 #000 合并进去，去掉已经多余的 `.is-in-dom` 限定，改写第 33 行注释（隐藏 #root 现在只是为了不画被盖住的页面）；第 7 行和第 21-22 行合并成一条。

#### #97　Windows 对比度主题下，设置左栏和本场排行看不出当前选中哪一项

低 · 界面显示 · 成本 S · `src/renderer/src/styles/accessibility.css:24` · 来自 `d073882`

- **问题**：d073882 的 forced-colors 补丁只处理了开关、`.segmented > i` 和 `[aria-pressed='true']`。设置左栏的选中状态靠 `.settings-nav-marker`（motion-settings.css:38，背景是 14% 不透明度的 accent-soft，加 inset box-shadow）和 `aria-selected`。强制颜色模式下 box-shadow 被去掉，背景换成系统色并保留低不透明度，字色换成系统字色，只剩 font-weight 600 能区分。本场排行的页签（community.css:217，`aria-selected` + accent-soft）也是这样。这两处用的都是 `aria-selected`，不在 `[aria-pressed]` 的描边规则覆盖范围里。
- **怎么遇到**：打开 Windows 对比度主题后进入设置：左侧哪一个分类是当前页，只能靠略粗的字分辨；本场排行的 本地/在线/贡献 页签也一样。
- **建议**：在 forced-colors 块里加 `.settings-nav-marker { forced-color-adjust: none; background: Highlight; box-shadow: none; }`，并把 `.settings-nav [role='tab'][aria-selected='true']` 设为 `forced-color-adjust: none; color: HighlightText`；或者把描边规则扩展到 `[role='tab'][aria-selected='true']`。tests/style-surface.test.ts 同步加检查。实机效果仍需用户确认。

### 前端 · 条件渲染变体下的浮层与悬停 · 面板与对话框

#### #98　原位确认没挡双击：双击「删除/清空/保存」会直接确认永久删除

高 · 缺陷 · 成本 S · `src/renderer/src/ConfirmActions.tsx:22` · 来自 `eb187dc`

- **问题**：多处原位确认把触发按钮换成「取消｜确认×」。触发按钮靠右，确认按钮排在最后，也靠右，正好出现在指针下面。ConfirmActions 的确认按钮不看 event.detail，也没有刚出现时的防误触时间。所以双击的第二下会落在确认按钮上，直接执行。受影响的地方：设置 → 记录与缓存缩短保留时间后点「保存」，会换成「确认保存」（SettingsDialog.tsx:452），确认后永久删除旧记录；「已保存的直播间」点「删除」，会换成「确认删除」（HistoryManager.tsx:58）；本地记录工具的清理页点「清空」，会换成「确认清空」（HistoryToolsPanel.tsx:251）；账本点「清空账本」，会换成「确认清空」（LedgerPanel.tsx:252）；收藏卡片的垃圾桶和已点亮的星标，有一部分和「确认移除」重叠（LiveDirectory.tsx:319）。付款核对页已经用 reviewAfter 和 event.detail 挡过同样的情况（RevenueDialog.tsx:571-573），这几处没有。
- **怎么遇到**：记录保留时间从「全部保留」改成「最近 7 天」，习惯性双击「保存」。第一下换出「确认保存」（36 px 高、靠右，覆盖原「保存」的位置），第二下点中它，save(true) 永久删除 7 天前的全部记录，用户没机会看那句提示。账本双击「清空账本」、本地记录双击「清空」或「删除」，结果相同。
- **建议**：在 ConfirmActions 的确认按钮上忽略 event.detail>1 的点击，并且在出现后约 400 ms 内不响应指针点击（照 RevenueDialog 的 reviewAfter 写）；或者把「取消」放在触发按钮原来的位置。加一个集成用例：双击触发按钮后，数据还在。
- **复核**：ConfirmActions.tsx:21-22：确认按钮 onClick={onConfirm}，不看 event.detail，也没有出现后的防误触时间；autoFocus 只挡重复的 Enter。React 19 在点击事件结束前就提交了 DOM，第二下 mousedown/mouseup 都落在新的确认按钮上。Chromium 的 click_count 按时间和距离计，所以 click 带 detail=2 照常触发。几处的位置都核对了：设置框 .modal-actions 是 justify-content:flex-end（motion-settings.css:59），「确认保存」在最右，高 36px（:63），盖住原「保存」的位置，点下去 save(true) 写入更短的保留期限，旧记录被删；HistoryManager 里 .archive-room > button 约 62px 宽，「确认删除」约 68px，靠右（activity.css:188-196），点下去 clear(roomId) 删掉该房间全部记录；HistoryToolsPanel 的「清空」→「确认清空」同理（messages.css:120-125）；账本 .ledger-actions 是 space-between，560px 面板放得下一行（ledger.css:2,59），「确认清空」在最右；收藏移除的列式按钮（activity.css:219-222）和垃圾桶只有部分重叠。同一种手势在 RevenueDialog.tsx:571-573（reviewAfter + detail>1）、LiveDirectory.tsx:331、LotteryBadges.tsx:61 都已经挡过，roadmap 和审查记录里没有把双击确认列为接受的取舍。

#### #99　直播列表的错误提示在长列表的最末尾，看不到

中 · 界面交互 · 成本 S · `src/renderer/src/LiveDirectory.tsx:354`

- **问题**：添加或编辑收藏失败（如「该直播间已收藏」「最多收藏 100 个直播间」、房间不存在），收藏或 B 站关注的星标、铃铛操作失败，从卡片打开房间失败（「xx 打开失败」），这些错误都写进同一个 error，渲染在全部卡片和「加载更多未开播」之后、底栏之前。编辑表单在列表顶部，被点的卡片通常也在上半部分，提示却在几千像素以下。同面板的「发现」页把错误和提示放在结果上方（LiveDiscovery.tsx:230）；粉丝牌页佩戴失败的提示也在列表末尾（CommunityPanel.tsx:124），问题相同。
- **怎么遇到**：收藏了 30 个直播间，点「添加收藏」，输入一个已收藏的房间号，点保存。按钮从「查询中…」变回「保存」，表单不变，「该直播间已收藏」出现在第 30 张卡片下面，屏幕上什么也看不到。点第一张卡片打开房间失败，卡片恢复成「打开」，失败原因同样在列表底部。
- **建议**：编辑器的错误显示在 favorite-editor 表单里。打开、收藏、铃铛的错误放到模式行下方、列表上方（和「发现」页一致），或者显示在出错的卡片旁边。
- **复核**：LiveDirectory.tsx:354 的 {error && <div className="community-error">} 排在 following-list、「加载更多未开播」(352) 之后，DirectoryFooter 之前。写进这个 error 的有 save() 抛出的「该直播间已收藏」「最多收藏 100 个」(236-237, run→setError 230)、addFromFollowing (257)、toggleDynamics (345)，以及 openCard 失败 (107)。onAddRoom→App.addFollowedRoom→useRooms.join (509) 失败时不弹 toast；没有 placeholder 时 pending 被删 (506)，别处没有任何提示。.community-error 也不是 sticky (community.css:90)。所以列表比视口长时，错误在屏幕外。CommunityPanel.tsx:124 的粉丝牌错误同样排在列表和说明之后。docs 里没有相关取舍。

#### #100　评论页里「进入直播间」失败时，错误被评论页盖住

中 · 界面交互 · 成本 S · `src/renderer/src/DynamicsFeed.tsx:240`

- **问题**：DynamicDetail 的 onOpenRoom 就是动态列表的 openRoom。打开失败时 setError 写进列表自己的 error，渲染在列表最底部（第 330 行）。评论页是覆盖整个抽屉的不透明层，列表这时被设成 inert，被它完全盖住。即使返回列表，提示也在可能长达 300 条动态的末尾。
- **怎么遇到**：在「动态」里打开某条动态的评论，主播正在直播，点卡片上的「进入直播间」或直播推荐封面，打开房间失败（网络错误、房间被封）。评论页没有任何反应，抽屉也不关闭，失败原因被写在评论页下面看不到的列表底部。
- **建议**：openRoom 失败时用 toast 提示，或者把错误传进 DynamicDetail，在评论页里显示；列表里的错误也移到状态行附近。
- **复核**：DynamicsFeed.tsx:239-241：openRoom 失败时 setError 写进列表自己的 error，显示在 330 行列表末尾。DynamicDetail 通过 createPortal 挂进 .community-panel (280-283)，样式是 position:absolute; inset:0; z-index:3; background:surface-1 (dynamics.css:126)，不透明；面板里其余子元素被设为 inert (119-124)。DynamicDetail 只把 onOpenRoom 传给 DynamicCard（「进入直播间」DynamicCard.tsx:118，直播封面 :56），自己的 error 只管评论 (DynamicDetail.tsx:125,368)。App.openRoom→join 失败不弹 toast。所以评论页里打开失败时，界面上什么都看不到。

- **#101**　选中的礼物卡片和 SC 档位在指针下面看起来没选中（`src/renderer/src/styles/revenue.css:288`）　同 #85。

- **#102**　没开画面时，抽奖角标压在进场提示上（`src/renderer/src/styles/community.css:174`）　同 #92。

#### #103　选中的第一个主播头像，左侧外圈被切掉

低 · 界面显示 · 成本 S · `src/renderer/src/styles/dynamics.css:30`

- **问题**：.dynamic-authors 设了 overflow-x: auto，四边都会裁剪，左右内边距只有 2px。选中头像的外圈是 box-shadow 0 0 0 2px surface-1、0 0 0 4px accent，向外伸出 4px；键盘焦点框（2px 粗、偏移 2px）也伸出 4px。上边距 4px 刚好够，左右各被裁掉 2px，正好是强调色那一圈。
- **怎么遇到**：在「动态」页点第一个主播头像，只看他的动态。选中圈的左侧缺了强调色那 2px，看起来是一个开口的 C 形；滚到最右边选中最后一个头像时，右侧缺一截；用 Tab 聚焦第一个头像时，焦点框左边也被切掉。
- **建议**：把 .dynamic-authors 的左右内边距加到 4px 以上（比如 padding: 4px 4px 10px，必要时配合负 margin 保持对齐）。

- **#104**　排行榜刷新按钮实际 22×30，切到「本机累计」时页签上下跳 4px（`src/renderer/src/styles/community.css:218`）　同 #90。

#### #105　聚焦导航里的直播列表一打开就被判为「已固定」

低 · 缺陷 · 成本 S · `src/renderer/src/LiveDirectory.tsx:38`

- **问题**：在 .focus-navigation-directory（padding 12px）里，模式行的 margin-top 是 -14px，sticky 的 top 是 -13px，静止时它的上沿就在滚动区内边框以上 1 到 2px。判断条件 rect.top < 滚动区上沿 在没滚动时就成立。于是 pinned 一直为真：静止时就带着「固定后」的分隔线和阴影；每次换页签都会把 hold 设成整个滚动区的高度，加载期间末尾多出一屏空白，还会跑一遍固定时才需要的位置修正。抽屉里因为上面还有标题行，没有这个问题。
- **怎么遇到**：聚焦模式下按 Ctrl+L 打开直播导航，切到「直播列表」。没滚动，「我的收藏 / B 站关注 / 发现」一行下面就有固定时才有的阴影线。切到「B 站关注」时，加载过程中列表下面多出一整屏可以滚动的空白。
- **建议**：判断时扣掉静止时本来就有的偏移，比如和该行在 scrollTop=0 时的位置比较，或者改成 scroller.scrollTop > 0 && rect.top <= 上沿；也可以让聚焦导航的 margin-top 和内边距对齐（-12px）。

#### #106　账本「待核实」卡片悬停时警示底色消失；选中卡片悬停时强调色描边消失

低 · 界面显示 · 成本 S · `src/renderer/src/styles/ledger.css:8` · 来自 `a5eb33d`

- **问题**：button.ledger-card:hover:not(:disabled) 的权重是 (0,3,1)，高于 .ledger-card-unknown 的 (0,1,0)。悬停时 warn-soft 底色和警示描边被换成中性灰（text 5% 混 surface-2），只剩文字还是警示色；这和 roadmap 说的「在自己的底色上加深」相反。同一条规则也会把选中卡片（本月 / 待核实）的强调色描边换成 border-strong。
- **怎么遇到**：账本里有待核实的付款，鼠标移到「待核实」卡片上，黄色底变成灰色，看起来像普通的统计卡片。点下去筛选后指针还停在上面，选中的强调色描边也不显示。
- **建议**：悬停规则排除 .ledger-card-unknown 和 [aria-pressed='true']，或者改成在原底色上叠 --surface-hover（background-image），不替换 background。

#### #107　「赠送对象」胶囊的提醒光圈被标题副行裁掉

低 · 界面显示 · 成本 S · `src/renderer/src/styles/dialogs.css:108`

- **问题**：RevenuePanel 把 .revenue-target.is-payee 放进浮动面板标题的 <p> 里，那个 <p> 设了 overflow: hidden（还有 nowrap 和 ellipsis）。胶囊打开时播放 payee-ring，box-shadow 从 0 扩到 8px，是专门用来提醒「钱给谁」的（revenue.css:1-5）。胶囊贴着 <p> 的左边，上下也只多出几 px，所以光圈的左、上、下都被裁掉，只在右侧完整显示。
- **怎么遇到**：点「礼物」或「SC」打开付款面板，标题下的「赠送对象 主播名 房间号」胶囊闪一圈光：左边看不到，上下被切成直边，只有右边是圆的，看起来像渲染出错。
- **建议**：给副行留出光圈的空间（比如 is-payee 时 <p> 改成 overflow: visible 并加 padding、margin 8px），或者把光圈改成胶囊内部的 inset 阴影或底色闪动。

#### #108　发现页收藏后提示插在结果上方，整列结果在指针下往下移

低 · 界面交互 · 成本 S · `src/renderer/src/LiveDiscovery.tsx:232`

- **问题**：点星标收藏要先查一次房间（异步），返回后 setNotice，把「已收藏 xx」插在结果列表上方，整列卡片下移约 48px（提示高度约 38px 加 10px 间距）。打开房间失败的错误也插在同一位置。这时指针往往正移向下一张卡片的星标或卡片本身。
- **怎么遇到**：在「发现」搜索结果里连续收藏：点第一张卡片的星标，约 300 ms 后提示出现，列表下移。本来对准第二张卡片星标的点击落到了别的卡片上，可能直接打开了一个不想打开的直播间。
- **建议**：用不占位置的方式显示提示（toast，或者在固定高度的状态行里显示），或者预留固定高度，提示出现时不推动列表。

### 前端 · 自动检查看不到的地方

- **#109**　高亮对 SC 卡片和带气泡的弹幕不可见（`src/renderer/src/styles/community.css:230`）　同 #32。

- **#110**　浅色配色下金色和大航海色作文字只有 1.8–2.9:1（`src/renderer/src/styles/tokens.css:20`）　同 #34。

- **#111**　房间切换条：拖动中的芯片变透明，「可见」的芯片悬停时失去标记（`src/renderer/src/styles/activity.css:38`）　同 #37。

#### #112　上舰卡片和高亮行在悬停时失去自己的色调

低 · 界面显示 · 成本 S · `src/renderer/src/styles/messages.css:48`

- **问题**：.ev:hover { background: var(--surface-hover) } 是 (0,2,0)，比 .ev-guard（gifts-superchat.css:182，大航海色 14% 的底）和 .ev-highlight（金色 12% 的底）都高。付费礼物、颜色气泡、SC 和自己的弹幕都有同级或更高级的规则，保住了颜色或者在悬停时加深，唯独这两种行被换成了灰色。
- **怎么遇到**：把鼠标移到一张「开通了 舰长」卡片上，蓝、紫、橙的底色变成和普通行一样的淡灰；移到一条高亮弹幕上，金色底也没了，只剩竖线。这就是悬停检查对控件判定的「带颜色的底变灰」，只是这些行不是控件，检查量不到。
- **建议**：给 .ev-guard 和 .ev-highlight 写自己的 :hover，在原色上加深一档（例如 color-mix 18%），或者把 .ev:hover 改成 :where(.ev):hover，让任何有底色的行都比它优先。

#### #113　巡回没打开的界面里藏着不在刻度上的控件高度

低 · 过时样式 · 成本 M · `src/renderer/src/styles/player.css:270`

- **问题**：按 CSS 算出的高度，都不在 22/26/30/36/48 里：聚焦导航预览卡的「切换聚焦」（.focus-navigation-action button）约 28.6 px（min-height 28 加上 4+4 内边距、18.6 行高和 2 px 边框）；画面未播放时遮罩上的按钮（.live-player-overlay button，player.css:19）28 px；音量弹层的图标按钮（player.css:369）28 px；诊断区的按钮和下拉框（player.css:466/468/471）约 28 px；录像面板「上次录像」的按钮（player.css:547）24 px；房间切换条芯片（activity.css:37）24 px；未登录时评论区的「登录查看全部」（dynamics.css:185）24 px。这些界面只在以下状态出现：开了多个房间、预览了另一个房间、画面没在播、弹层打开、未登录。悬停巡回一个都没进去，所以 OFF_HEIGHT 从来没量到。
- **怎么遇到**：在聚焦模式打开导航并预览另一个已打开的房间，「切换聚焦」比旁边的 26/30 控件高出半档；画面出错时「重试」是 28 px；未登录看动态评论，按钮是 24 px。docs/ui-scale.md 说悬停场景「量每个界面上控件的实际高度」，实际上这些都没量。
- **建议**：按 ui-scale.md 改成 26 或 30 的 min-height（例如 28 改 26、24 改 22 或 26）。同时把这些状态加进悬停巡回（见测试缺口那几条），让 OFF_HEIGHT 以后能拦住。

- **#114**　ChatItem 注释仍说空位和按钮一样宽（`src/renderer/src/ChatItem.tsx:134`）　同 #45。

#### #115　悬停检查只判断「比平时差」，平时就看不清的永远通过

低，审查者报的是中 · 检查盲区 · 成本 S · `tests/support/hover.cjs:157`

- **问题**：第一条规则要求 after.ink < READABLE 且 after.ink < before.ink - 0.2。平时就低于 3:1、悬停时不再变差的文字和图标一律不报。今天的问题即使场景设了浅色自定义气泡也拦不住：复制按钮平时（行已悬停、按钮未悬停）就是深色字落在深色底板上，按钮悬停时颜色规则特异度更低、颜色不变，ink 没有下降。同样，hover 场景里 t2 是舰长，浅色配色下名字只有 2.58:1，悬停时变成强调色反而更清楚，所以通过。
- **怎么遇到**：任何「静止状态就不可读」的控件，比如深底上的深色图标、浅色配色里的大航海名字，都会在四套配色下被计入「2061 hover states keep a readable label」。
- **建议**：在 mark 阶段对平时的 ink 也设一个下限，例如 before.ink < 3 且控件不是 disabled、也不是 aria-pressed=false 或开关关闭时报错。确实要淡的状态写进白名单并注明理由。成本只是在 hoverProblems 的 forEach 里多一条判断。
- **复核**：tests/support/hover.cjs:157 的第一条规则要求 after.ink < 3 且 after.ink < before.ink - 0.2；:155-156 的注释明确说平时就淡的状态不归这个检查管。这只是代码里的说明，roadmap 和审计文档里没有当作取舍记下来；审计 308 行反倒把「静止状态的对比度」列为测量覆盖不到的缺口。拿 6fd564f 之前的旧代码推一遍：自定义气泡下按钮的颜色规则特异度 (0,5,1)，高于 .message-actions button:hover 的 (0,2,1)，悬停时深色字保持不变，ink 没有下降，所以不会报（这个问题只出现在深色主题，浅色的 --surface-3 是 #fff）。t2 是 guard-3，悬停时 .uname.user-link:hover:not(:disabled)（community.css:9，(0,4,0)）把名字变成强调色，更清楚了，所以也通过。这是测试覆盖缺口，只影响维护，降为 low。

#### #116　悬停巡回从不进入的状态：自己的行、自定义气泡、气泡图、高亮、多房间、未登录、非播放状态

低，审查者报的是中 · 检查盲区 · 成本 M · `tests/integration/hover.cjs:36`

- **问题**：整趟巡回只开了一个房间（456），已登录，深浅各一种密度和字号，只悬停了 t1（别人的弹幕）。没覆盖的状态有：自己的弹幕行悬停（t3 在列表里，但从没悬停，所以只有复制的那块底板没量过），自定义气泡色，has-bubble 气泡图和 has-color-bubble 行，高亮行（含 SC），上舰卡片，紧凑密度和隐藏时间，房间切换条（需要多个栏被挤出），聚焦导航里预览另一个房间（预览卡、切换聚焦按钮、预览行上悬停出现的复制和时间），未登录（顶栏登录、评论区的登录提示），画面加载、出错、暂停时的遮罩按钮，控制条打开的更多、音量、超分弹层，小窗和置顶弹幕窗。只在父元素悬停时出现的控件（.drag-grip、.focus-navigation-trigger、.quick-phrase-pin、.following-card .when-hover、非选中的 .focus-room-go）因为 opacity 为 0，被 seen() 直接跳过。
- **怎么遇到**：上面几条 ui-visual 和 stale-style 问题（高亮不可见、浅色大航海名字、拖动芯片透明、28 px 按钮）都出在这些状态里，悬停检查和高度检查照样全部通过。
- **建议**：成本最低的做法：在 hover.cjs 里给 t3 设 --self-bubble-bg 为 #b5e61d、加 data-custom-self-bubble 后悬停 t3，再 check('own row')；事件里加一条 bubble.color 和一条 guard 事件，把 t2 设成高亮 UID；join 第二、三个房间并把窗口宽度缩到出现切换条，再 check('room strip')；聚焦模式里点 [data-preview-room] 后 check('focus preview')；用 reveal 参数加上 .drag-grip、.quick-phrase-pin 等。hover-player 给 201 加一个 phase-error，并打开更多和音量弹层各量一次。
- **复核**：tests/integration/hover.cjs:26-124：只 join(456)，用测试账号登录；:36 只悬停 t1；事件里没有 bubble、guard 事件和高亮规则，也没有自定义气泡色；聚焦导航只进「直播列表」页（:118），没有预览别的房间；巡回中也没有退出登录。hover-player.cjs 只量 phase-playing，没打开更多和音量弹层。support/hover.cjs:54 的 seen() 和 :104 的 OFF_HEIGHT 都带 opacityProperty:true，会跳过 opacity 为 0 的控件：rooms.css:73 .drag-grip、composer.css:40 .quick-phrase-pin、player.css:202 .focus-navigation-trigger、:254 .focus-room-go、community.css:69 .when-hover。主巡回没传 reveal。roadmap 1918 只记了「进场提示、录制面板、有内容的动态列表」没覆盖，报告列出的其他状态都没有记录。属于测试缺口，定为 low。

#### #117　悬停判定的阈值和底色计算漏掉淡色选中态和非祖先的底

低 · 检查盲区 · 成本 M · `tests/support/hover.cjs:160`

- **问题**：「带颜色的底变灰」要求 chroma >= 60，「实心的底变透明」要求平时 alpha >= 0.9。可是 accent-soft 这类淡色选中态在深色下 chroma 约 21、alpha 0.14，四条规则都不会触发，例如 .room-chip.is-visible、.player-volume-panel .icon-btn[aria-pressed] 悬停变灰。另外 backdrop() 只沿祖先累加 background-color，忽略了 background-image（包括 button:hover 的着色）、border-image 气泡图，以及作为兄弟元素或伪元素画出的底：.segmented > i 的滑块、.sc-chip::before、.settings-nav-marker。这些控件的文字是拿错误的底来算对比度的。
- **怎么遇到**：一个选中的页签或芯片悬停后变成和未选中的一样，检查不报；分段控件选中项的文字落在滑块上看不清，检查却拿容器底色算，结果通过。
- **建议**：多加一条规则：平时的底和外围底色不同（shows >= 1.05）而且带色相（chroma >= 15），悬停后变成无色相（chroma < 8），就报「选中态在悬停时消失」。底色计算改用 document.elementsFromPoint 取文字中心点下方第一个不透明的盒子，或者至少把 position:absolute 的兄弟元素和 ::before 也算进去。

#### #118　高亮的集成断言只查类名，高亮看不见也能通过

低 · 检查盲区 · 成本 S · `tests/integration/rooms.cjs:576`

- **问题**：只等 [data-event-id=hl].ev-highlight .text-mark 出现。类名和 mark 元素在 SC、气泡行上都会生成，但这些行上什么也看不见（见第一条），这个断言不会失败。
- **怎么遇到**：高亮对带颜色气泡的弹幕和 SC 完全没有视觉效果，rooms 场景照样通过。
- **建议**：加一条命中 SC 和一条带 bubble.color 的高亮弹幕，用 elementFromPoint 取行左缘 1 px 处的像素颜色，或者读它的 computed box-shadow/outline，断言能看到金色标记，而不只是类名存在。

#### #119　配色测试没有覆盖用作文字的金色和大航海色

低 · 检查盲区 · 成本 S · `tests/palette.test.ts:45`

- **问题**：readable() 只检查 --text/--text-2/--text-3/--accent 在四层底色上的对比度，礼物色单独有一条测试。--gold、--guard-1/2/3 在样式里直接作文字色（房管标签、连击数、名次、舰长名字），却没有任何对比度检查，所以浅色配色下 1.8–2.9:1 没被发现。
- **怎么遇到**：以后再新增一个直接用 var(--gold) 或 var(--guard-N) 作文字的地方，在浅色配色里照样看不清，逻辑测试也不会报。
- **建议**：在 palette.test.ts 里对深色和三套浅色，检查 --gold、--guard-1/2/3（或者新增的 -text 档）在 --surface-1 和 --surface-2 上不低于 4.5:1（小号粗体至少 3:1），写法参照现有的礼物色测试。

### 前端 · 真实截图巡检

- **#120**　监控室控制条里的表情面板和最近发送列表：浅色配色下关闭和刷新按钮白图标落在白底板上，完全看不见（`src/renderer/src/styles/player.css:31`）　同 #56。

#### #121　监控室矮格子的状态说明溢出格子，被房间名标签盖住（「已播放 3 路…」「轮播中」）

中 · 界面显示 · 成本 M · `src/renderer/src/styles/wall.css:30`

- **问题**：.wall-tile-state 用 inset:0、padding:16px 的 flex 列居中，内容有粗体 16px 的标题、一行说明和 30px 高的按钮。大画面布局下面那排格子只有约 110px 高，内容超出格子，居中排版就同时向上下两头溢出。最上面一行被裁掉一半，又被 z-index:3、top:8px 的 .wall-tile-tag 盖住。轮播格子还把「轮播中」写了两遍：标签里一次（MonitorWall.tsx:256），中间状态里又一次（MonitorWall.tsx:247），在矮格子里两处叠在一起。
- **怎么遇到**：监控室选 1 大 5 小的布局，播放上限 3 路，小格子里分别有未开播、轮播、超出上限的房间。截图 wall-send-card.png 等里，206 格子的「已播放 3 路，请先暂停其他画面或调高上限」第一行被格子上沿裁掉，又和「测试主播 206」标签重叠。205 格子中间的「轮播中」被「测试主播 205 轮播中」标签压住。
- **建议**：给 .wall-tile 加 container-type:size，矮格子里（比如高度小于 140px）：状态区 padding-top 让出标签的高度、说明 span 隐藏、strong 降到 13px 并限制两行、justify-content 改成 safe center。同时去掉其中一处「轮播中」，只留标签里的或中间的。
- **复核**：默认窗口 1280×820（app-window.ts:18-19）下，6 个房间选一大多小，wallLayout.ts:167-216 会选底排方案，小格子约 254×143。超出上限的格子（MonitorWall.tsx:248-252）里有：16px 粗体标题，行高 1.55（base.css:10），在 222px 的内容宽度里折成两行约 50px；说明 13px 约 20px；按钮 30px；两处间距 16px；上下内边距 32px（wall.css:30-33）。合计约 148px，比 143px 高。居中排版后标题顶端约在 y≈14。.wall-tile-tag 在 top:8px，高约 27px，z-index 3，横向覆盖 x 8~100（wall.css:37-38）；标题第一行约在 x 39~215，所以「已播放 3 路」前几个字被房间名标签盖住。格子更矮时溢出更多：9 个房间、1080p 时小格子约 235×132，最小可到 90px 高（wallTiles.ts:28）。justify-content 没有用 safe，内容向上下两头溢出，被 .wall-tile 的 overflow:hidden 裁掉。「轮播中」确实写了两遍（MonitorWall.tsx:247 和 :256），但两处只在格子高度约 130px 以下才重叠，默认尺寸下不重叠。审计文档和 roadmap 里都没有这一条。

#### #122　带锁表情的「需要舰长」说明被禁用按钮的整体透明度冲淡，浅色下几乎看不见

低 · 界面显示 · 成本 S · `src/renderer/src/styles/composer.css:125`

- **问题**：EmoticonPicker.tsx:79 给未解锁的表情加了 disabled，于是吃到 base.css:63 的 `button:disabled { opacity:0.45 }`。图片本身已经有 opacity:0.4，叠起来只剩 0.18。用来说明为什么不能点的 .emoticon-lock 文字（--text-2 压 --surface-2）也被降到 45%。别处带锁的选项（.gift-card.gift-locked:disabled、.sc-tier-blocked:disabled、.gift-variants button:disabled）都把 opacity 写回了 1，好让原因看得清，这里漏了。动态评论的表情网格（dynamics.css:206）用的是同一个元素，也一样。
- **怎么遇到**：浅色配色下打开输入框的表情面板或独轮车的「选择表情」，切到有充电专属表情的那一组。截图 tour-composer-emoticons.png 和 auto-send-picker.png 里，锁住的表情只剩一块近白的方块，「需要舰长」是很淡的灰字压在近白底上，看不清要什么条件才能解锁。
- **建议**：加 `.emoticon-item.locked:disabled { opacity: 1; cursor: not-allowed; }`，变灰只留给图片（保留现有的 img opacity:0.4 和 grayscale）。cooling 或 busy 造成的临时禁用照旧用全局透明度。

#### #123　HEAD 新加的「自定义气泡不改按钮颜色」断言读的是颜色过渡途中的值，带截图运行 chat 场景时必然失败

低 · 检查盲区 · 成本 S · `tests/integration/chat.cjs:382` · 来自 `6fd564f`

- **问题**：copyColour() 只等了 ui.frames() 就读 getComputedStyle(...).color。按钮继承了 base.css:54 的 `transition: color var(--dur-fast)`，这时颜色可能还在从 --text（悬停）往 --text-2 过渡。读到的两次值都不是任何一个令牌色，所以这条断言比较的是两个随时间变化的值，能不能通过取决于时机。
- **怎么遇到**：`KALEIDO_UI_SHOTS=<文件夹> bun run test:integration -- --suite=chat` 失败：AssertionError 'a custom bubble colour leaves the buttons on their plate as they were'，actual rgb(78,71,76)，expected rgb(42,36,40)。两个值都在粉白 --text #1f1a1d 和 --text-2 #625a60 的连线上，是过渡中途的颜色。不设 KALEIDO_UI_SHOTS 时同一场景通过。
- **建议**：读颜色前先把指针移到按钮以外的地方，然后等 `document.querySelector(btn).getAnimations().length === 0` 再读。或者直接和解析后的 --text-2 比较（在同一节点上用 getComputedStyle 读一次 `color: var(--text-2)`），不要拿两次随时间变化的读数互相比。
- **处理**：已修：读颜色前等按钮的过渡结束；改之前带截图跑 chat 场景失败（读到 rgb(78, 71, 76)），改之后带和不带截图都通过。

#### #124　设置「弹幕字号」下面的预览框在浅色配色下没有底色，和对话框融成一片

低 · 界面显示 · 成本 S · `src/renderer/src/styles/motion-settings.css:100`

- **问题**：.chat-preview 的底色是 var(--surface-1)，描边 transparent。深色下 surface-1 #16161a 比对话框的 surface-3 #25252b 深，看得出一块。浅色三套配色里 surface-1 和 surface-3 都是 #ffffff，预览框完全消失，两行示例弹幕和时间像是散落在设置正文里的普通文字。按 docs/ui-surface.md，面板里的卡片应该用 --surface-2。
- **怎么遇到**：浅色配色下打开 设置 → 弹幕与礼物 →「阅读」。截图 tour-light/tour-settings-chat.png 里「观众甲：这是一条弹幕的样子 / 观众乙：…」没有任何底色或边界。深色截图里同一位置是一块深色框。
- **建议**：改用 `background: var(--surface-2)`。如果想让它模拟房间栏的底色，就用 --surface-1 再加 1px --border 描边。改完跑样式底色检查。

