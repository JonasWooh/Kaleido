# macOS 移植记录（2026-11-27）

源码从 `main` 的 `23eab40` 开始。实机为 Apple Silicon、macOS 15.7.7，内屏 1512×982 点、Retina 2×、约 120 Hz。Bun 1.3.14、Electron 45.0.0、Chromium 156.0.8078.48。依赖由锁文件安装，Electron 二进制用 `bun node_modules/electron/install.js` 安装。Windows 方案 B 数字来自 [原实验第 4 节](dev-video-in-dom-2026-11-27.md#4-结果)。Windows 原始样本未随仓库提供，其环境是 360 Hz、125% 缩放。

合入 Windows `main` 的分块渲染后，实机数据、合并冲突和回归入口见 [macOS 播放性能复测](dev-macos-performance-2026-11-27.md)。2026-12-12 合入 `main` 的 1.2.4（更名 Kaleido、录像、应用内更新等）见 [macOS 同步记录](dev-macos-sync-2026-12-12.md)；本文写于更名之前，文中的 LapChat Nexus、`laplace-chat-local` 和 `LapChatNexus-…` 文件名是当时的名称。2026-12-13 起 Mac 从这个分支单独发布，不并回 `main`，见 [Mac 发布线](dev-macos-release-line-2026-12-13.md)；文中「合并到 `main`」「在 Windows 复测后再合并」是当时的计划。

## 开发版和平台行为

- 隔离开发版可启动并显示首次引导、主窗口和设置。未修改基线的系统菜单为空。macOS 现在有应用菜单和编辑菜单，由 Electron 原生角色处理退出和编辑命令。有进行中的付款或预约时，系统退出走原有的确认和保存路径。关闭最后一个窗口仍会退出，Dock 激活会显示或恢复已有主窗口。
- macOS 用 `⌘L`、`⌘,` 和 `⌘R` 处理导航、设置与刷新。监控室、聚焦、重连及定位输入框使用 `⌥⌘`，让单独按 Option 仍可用于输入字符。收藏动态用 `⇧⌘D`，避开系统的 `⌥⌘D` Dock 快捷键。切房和布局保留 Control，全局浮窗快捷键是 `⌥⌘L`。按键标签来自本地 preload 提供的平台值。
- 辅助窗口请求跨 Space 显示，含原生全屏空间，保留 Dock 图标。小窗使用原生 panel。置顶弹幕窗保留普通透明窗口，控制页曾在 panel 试验中停止收到动画帧，普通窗口在应用激活后完成了控制测试。AppKit 会把可调大小且支持全屏的无边框小窗报告为可以缩放。Mac 验证原生全屏、窗口比例及跨 Space 属性，Windows 仍检查不可最大化。
- 方案 B 保持默认。置顶画面仍由 `createWindow` 接管 `about:blank` 并包成透明视图，小窗继续使用自己的文档全屏。0% 底色的画面余白通过应用页像素核对。方案 A 仍可从「设置 → 直播画面」切回。
- 默认资料目录为 `~/Library/Application Support/laplace-chat-local`，以「设置 → 关于」的 `app.getPath('userData')` 为准。系统钥匙串探针用虚构 Cookie 和刷新令牌写入 `session.bin`，另一个进程通过真实 `safeStorage` 恢复，文件中没有明文。探针没有登录 B 站。首次普通开发启动的 CLI 参数转发失败，进程曾打开默认资料目录，随后停止。后续验证显式隔离 `userData` 和 `sessionData`，开发探针阻断外部请求。

## 需要在 Windows 复测的共享入口

| 文件或范围 | 复测内容 |
| --- | --- |
| `src/main/index.ts`、`app-menu.ts`、`app-lifecycle.ts` | Windows 无菜单、第二实例恢复、退出与保存顺序 |
| `src/main/floating-window.ts`、`overlay-window.ts`、`player-dom.ts`、`layered-window.ts`、`player-view.ts` | A 和 B 小窗及置顶窗，含窗口比例、遮挡、锁定、透明像素、重载快捷键和销毁 |
| `src/preload/index.ts`、`src/shared/keys.ts`、`types.ts`、`overlay.ts`、`shortcuts.ts`、`PlayerHostApp.tsx` | Windows 原来的 Ctrl 和 Alt 快捷键，旧版播放器视图的转发，全局解锁 |
| `App`、`JoinForm`、`LayoutMenu`、`RoomColumn`、`FocusStage`、`MonitorWall`、`OverlayApp`、`DynamicDetail`、设置和引导 | 提示、使用说明和入口上的 Windows 按键名称 |
| `src/renderer/src/useRoomTimeline.ts`、`RoomColumn.tsx`、`RoomComposer.tsx`、`useRoomColumnResize.ts` | 跟随/暂停只由用户输入与滚动位移决定，布局尺寸变化不能误判；空历史、滚轮、按键、滚动条拖动和迟加载图片场景需在 Windows 重跑 `follow` 集成测试 |
| `tests/research/stress.cjs` | 压测里的设置快捷键在 Mac 用 Command、Windows 用 Ctrl；排行榜动作点实际存在的按钮。Windows 重跑压力场景并确认动作无失败 |
| `package.json`、测试夹具 | Windows ZIP/Setup 配置与 Bun 测试入口，隐藏场景和桌面专项 |

## Windows 聊天列表修复迁移（2026-11-27）

- Windows `main` 的 `c160aa0` 以 `f8ae1a3` 为父提交，正好是此分支已有的基线。合并 `origin/main` 后的合并提交为 `429d550`，原始 `c160aa0` 保留为父提交，macOS 移植历史也继续保留。
- 共享实现移除了 `userScrollUntil` 时间窗，依据列表输入、实际滚动位移及列表/行块尺寸区分用户滚动和布局变化。冻结窗口末尾继续向下滚轮或按键可恢复跟随，迟到图片和分块移出期间继续贴底。新增 `follow` 集成场景覆盖空历史、排行抽屉、末尾恢复、迟到图片、行块移出和滚动条拖动。具体规则见 [阅读记录](reading.md#跟随最新与暂停)。
- macOS Apple Silicon 上 `bun run typecheck` 通过，`bun run test` 的 423 项逻辑测试通过。首次在 Codex 命令沙盒内启动 Electron 时，AppKit 注册进程失败并返回 `SIGABRT`，未进入用例；沙盒外的 Electron 版本探针正常，之后的测试均在沙盒外完成。崩溃记录位于 `~/Library/Logs/DiagnosticReports/Electron-2026-11-27-205940.ips`。
- `bun run build` 通过，renderer 产物中 `lib` 分块为 3,449.34 kB，Vite 提示其超过 500 kB 建议值。本次未调整分块策略；构建输出在 `test-results/macos-port/follow-update-2026-11-27/production-build.log`。
- `bun run test:all` 通过，423 项逻辑测试和 13 个后台集成场景通过，总计 144.14 秒。报告与日志归档在 `test-results/macos-port/follow-update-2026-11-27/all/`。
- `bun run test:desktop` 最终整轮通过，总计 37.37 秒，主窗口桌面检查 8.4 秒、E6 14 项检查 27.02 秒。归档在 `test-results/macos-port/follow-update-2026-11-27/desktop/`。前两次重跑中，一次 E6 记录到单次播放暂停事件，另一次在进入 E6 前等待原生最小化事件超时；单独重跑 E6 和第三次完整桌面套件都通过，没有改动断言或 E6 阈值。
- 在同一台 Mac 上，用同一个 `follow` 用例验证两版。`935dee7` 首项失败，短列表的历史为空时，向上滚后弹出「回到最新」并留在暂停状态。更新版完整通过，耗时 17.35 秒。报告为 `test-results/macos-port/follow-update-2026-11-27/performance/follow-before.json` 和 `follow-integration.json`。

### macOS 性能复核

- 在同一台 Apple Silicon Mac 上，用相同的 Electron 45 和锁文件依赖比对 `935dee7` 与合并后的 `429d550`。两版本各跑三轮 `bun tests/research/stress.cjs --quick --gpu`。离屏窗口有五个本地房间，每间以 500 条/秒突发 5 秒、80 条/秒持续 30 秒、20 条/秒持续 30 秒。六轮动作全部成功，渲染器未报错。
- 离屏压力测试取三轮中位数。两版三个负载阶段的帧间隔 p95 均为 16.8 ms。持续阶段每秒 UI 线程忙碌时间为 0.30 → 0.31 秒，消息显示 p95 为 24 → 33 ms，空操作应答 p95 为 4 → 20 ms。两版都没有采到长任务。实验结束强制 GC 后的渲染器堆为 20.6 → 21.1 MB。重开房间后，旧版和更新版分别出现一次 729 ms 和 481 ms 的消息探针延迟。更新版另外有两次普通消息探针超过 250 ms。
- 两版各加测一轮 60 秒持续阶段，分别处理 24,065 和 24,109 条事件，执行 31 和 32 次动作，均成功。空操作应答 p95 为 4 → 5 ms，消息显示 p95 为 14 → 19 ms，每秒 UI 线程忙碌时间为 0.31 → 0.35 秒，帧间隔 p95 中位数为 16.8 → 16.7 ms，长任务均为零。更新版最高探针延迟为 257 ms。查阅四轮更新版日志，254–257 ms 的四次探针都紧跟在同一房间的菜单测试之后。该测试派发了不会移动列表的合成上滚事件，列表等待位移的 250 ms 与这些样本的延迟吻合。原始数据为 `before-60s.json` 和 `after-60s.json`。
- Retina 2× 屏上使用可见的 1512×944 点窗口，两版本各跑四轮方案 B，同样的六路 720p25 本地视频，每轮预热 15 秒、采样 60 秒。每间持续 80 条/秒，含 15 秒的 500 条/秒突发。持续阶段帧间隔 p95 的中位数为 34.50 → 34.55 ms，八轮持续和突发阶段的播放等待均为零。旧版四轮零丢帧，更新版首轮持续阶段各路丢帧 0.7%–1%，同轮有一次 534.4 ms 的界面帧间隔。之后三轮零丢帧，持续阶段最长帧间隔均不超过 35.3 ms。
- 压测脚本让设置动作按当前平台选择 Command 或 Ctrl，并按实际按钮选择器打开排行榜。两版使用同一份修正后的脚本。原始报告与汇总位于 `test-results/macos-port/follow-update-2026-11-27/performance/`。当前样本支持在这台 Mac 上保留滚动修复，六路播放中的一次丢帧仍未查明原因。真实直播 E3/E4、物理触控板的惯性滚动和 Intel Mac 仍待验证。

## 常规检查与界面

| 检查 | 实测 | 本机证据 |
| --- | --- | --- |
| `bun run typecheck` | 通过 | `test-results/macos-port/typecheck.log` |
| `bun run test` | 423 项逻辑测试通过 | `test-results/macos-port/quick-final.log` |
| `bun run test:all` | 423 项逻辑测试、12 个后台集成场景通过 | `test-results/macos-port/all-current/latest.json` 和 `integration.json` |
| `bun run test:desktop` | 36.86 秒。主窗三次最小化恢复，进入和退出原生及文档全屏，保留草稿、解码器与连接。继而跑完 14 项 E6 | `test-results/macos-port/desktop-regular.log` 和 `desktop-regular/` |
| 真实 `safeStorage` | 两个隔离进程写入、恢复同一份 131 字节的密文，含测试 Cookie 和刷新令牌 | `test-results/macos-port/keychain.log` |

开发探针记录的 Electron 进程相对首帧时间，基线为 1209 ms，接入菜单后的采样为 1422 ms。各有一次采样。查看了应用自身的首次引导和设置截图。方案 A 的开关及重载提示在 Retina 上完整可读，入口位于「设置 → 直播画面」。截图位于 `test-results/macos-port/` 及 `test-results/video-in-dom/e6/settings-picture-mode.png`。

后台测试依旧使用隐藏窗口和本地模拟接口。Mac 桌面测试使用前台应用身份、可见窗口和 GPU，等待原生过渡事件。栏内画面的文档全屏和原生窗口全屏分别验证。可见实验使用实际显示器工作区。E6 既核对 0% 背景的 CSS，也断言画面页采样留白 alpha 为 0。测试最后有 Chromium 的 AppKit 诊断和夹具清理时的异步 IPC／临时文件日志，保存在原始输出中。

## 本地画面实验

结果位于 `test-results/video-in-dom/`。时间单位为 ms。E2 的固定门槛为配对率至少 95%、平均不超过 45、p95 不超过 90。两端分别记录预计显示时间。未改 `thresholds.json`。

| 实验 | Mac | Windows 对照 | 证据 |
| --- | --- | --- | --- |
| E1 连续性 | 20 轮、182 步通过。同一源、实例、lease 和 1 次上游请求。原生 panel 复测 2126 帧、丢 1 帧，最长间隔 169 | 20 轮、182 步，2208 帧、丢 0，最长 147 | `e1/mac-panel.json`。早期运行在 `e1/result.json` |
| E2 小窗 | 复测通过。配对率 100%，平均 32.49、p95 34.5。早期一轮配对率 80.23%，平均 14.45、p95 41.3，镜像帧号有重复和跳号 | 四轮配对率 99.93%–100%，平均 15.7–36.4、p95 32.7–68.7 | `e2/mac-repeat.json`、`e2/result.json` 及对应 `*-samples.json` |
| E2 置顶窗 | 最终窗口通过。配对率 100%，平均 18.62、p95 24.9。早期一轮被热更新中断，另一次有暂停事件，单列保留 | 配对率 98.4%，平均 16.8、p95 41.1 | `e2/overlay.json`、`e2/overlay-samples.json`、`e2/overlay-interrupted.json`、`e2/panel-before-real-bounds.json` |
| E5 流程覆盖 | 开发加载 31 项通过，含 FLV、轮播 MP4、仅听声音、播放上限与栏内全屏 | 开发和生产加载各 31 项通过 | `e5/result.json`、`test-results/macos-port/e5-corrected.log` |
| E6 子窗口与方案 A | 自动 14 项通过。含 2× Retina、透明余白、页面归属、控制、重载、切回 A 的小窗和置顶画面。主窗最小化 10 秒期间置顶窗持续出帧 | 自动 14 项通过，最小化约 251 帧、最长 53 | `e6/result.json`、`e6/mac-activated.json`、`e6/overlay-picture.png`、`e6/picture-window.png` |
| E9 崩溃恢复 | 开关两轮通过。清理 43／42，界面 4956／488，小窗首帧 5510／1039。恢复开启时离 5 秒界面门槛只剩 44 ms | 清理 54–55，界面 318–324，小窗与置顶画面约 870–880 | `e9/result-restore-on.json`、`e9/result-restore-off.json` |
| E4 短时本地演练 | 收听本房间或其他房间时，最小化 40 秒、隐藏 20 秒。四段约 25 fps，最长帧间隔 50–51 | Windows 的真实直播 B 最长 43–49，测试流和时长不同 | `e4/rehearsal-mac.json`、`e4/rehearsal-mac-*-frames.json` |

## 待验证

- E3、E4 的真实直播需要用户提供 `LAPLACE_PROBE_ROOMS`。本次仅使用本地流，短时演练没有覆盖 App Nap 下的长时间行为。
- 跨屏和不同缩放率、盖在其他应用的原生全屏或游戏上、真实鼠标穿透和拖动、全局解锁、系统级编辑快捷键、输入法和崩溃恢复对话框待手测。系统菜单角色已检查，自动化发送的网页按键不能代替系统快捷键验证。
- 真实扫码登录及重启后账号状态、系统首次钥匙串授权、Intel 实机、Developer ID 签名和公证待验证。共享代码须在 Windows 回归后再合并到 `main`。

## 本地执行

```sh
bun --version
bun install --frozen-lockfile
bun node_modules/electron/install.js  # 如果没有 Electron 二进制
bun run dev
bun run typecheck
bun run test
bun run test:all
bun run test:desktop
bun run package:mac
```

Mac 本地包在系统临时目录构建、签名和封装，再复制 DMG 与 ZIP 到 `dist/`。包内使用项目图标 ICNS、Hardened Runtime、Electron 所需的 JIT 权限及本地 ad-hoc 签名需要的库校验权限。Dev ID、公证和 Release 不属于这次本地构建。

本次生成 `LapChatNexus-0.2.6-mac-{arm64,x64}.{dmg,zip}` 四个产物。两种 DMG 内的应用均通过 `codesign --verify --deep --strict`，可执行文件为对应的 Mach-O 架构。两个 ZIP 通过完整性检查，x64 ZIP 解包后的应用也通过严格签名检查。arm64 从只读挂载运行，在隔离资料目录加载 `file://` 构建并显示首次引导。x64 从 DMG 和解包目录分别用 Rosetta 启动，探针均未等到界面，Intel 实机启动待验。构建和 DMG 验证记录在 `test-results/macos-port/package-release-test.log` 和 `test-results/macos-port/verify-final-build.log`。
