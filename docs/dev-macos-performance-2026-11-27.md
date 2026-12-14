# macOS 播放性能复测（2026-11-27）

实机为 Apple Silicon、macOS 15.7.7、Retina 2×、约 120 Hz。运行时为 Electron 45.0.0、Chromium 156.0.8078.48、Bun 1.3.14。视频实验使用隔离资料目录、本地 720p25 H.264 和模拟弹幕。

## 合入的更新

`macos-port` 以 `d6a05ca` 为起点，把 Windows `main` 的 `f8ae1a3` 合入 `d94da35`，保留两边的提交历史。共用渲染器采用每栏最新 200 行、每 25 个消息序号一块的渲染方式，以及窄栏输入区修复。代码和行为的来龙去脉见 [Windows 分块渲染记录](ui-frame-rate-2026-11-27.md#分块渲染)。

| 文件 | 下次合并和 Windows 回归时核对 |
| --- | --- |
| `src/renderer/src/MessageRows.tsx`、`chatWindow.ts`、`useRoomTimeline.ts`、`styles/messages.css`、`src/shared/messageMemory.ts` | 保留 `main` 的分块、阅读锚点和有界历史窗口。回归实时滚动、历史翻页、块间距和最新一行的位置。 |
| `src/renderer/src/RoomColumn.tsx`、`DanmakuInput.tsx`、`styles/composer.css` | 保留分块序号接线及窄栏输入区布局。`RoomColumn` 的快捷键提示继续按平台显示。回归窄栏的单行输入控件。 |
| `tests/player-integration.cjs`、`tests/research/video-in-dom.cjs`、`tests/research/video-in-dom/e3.cjs` | 本次唯一的文本冲突在测试窗口显示逻辑。Windows 保留后台窗口、遮挡检测开关和独立的 QoS 辅助进程。macOS 保留 A 的前台激活、B 的测试窗口层级，并将 E3 窗口约束在实际工作区。回归 Windows 的默认后台运行和 `--on-top`。 |
| `tests/research/video-in-dom/e5.cjs`、`tests/integration/desktop.cjs` | E5 在 macOS 等待原生全屏进出事件，仍检查 DOM 全屏、画面尺寸和同一上游连接。桌面场景给 macOS 原生事件等待加上超时诊断。Windows 继续运行已有的全屏和退出检查。 |

这次共享应用代码的更新来自 `main`。Mac 自己的改动集中在测试平台分支；播放依赖、方案 B 默认值和 E1–E9 判据沿用移植基线。合并后的 Mac 桌面与后台检查均已通过，Windows 复测项目仍按[移植记录](dev-macos-port-2026-11-27.md#需要在-windows-复测的共享入口)执行。（2026-12-13 起这个分支不并回 `main`，见 [Mac 发布线](dev-macos-release-line-2026-12-13.md)。）

## 实验结果与取舍

- **六路 E3**。合并前 B 的两轮突发段出现 11 次、14 次等待，界面帧间隔 p95 为 101.3、133.2 ms。合并后使用 1512×944 点的实际工作区，同样每栏持续 80 条/秒、突发 500 条/秒，两轮都是零等待、零丢帧，最低缓冲 0.7 秒，p95 为 66.6、66.4 ms。每栏渲染约 200 行，所有样本的行顺序正确。窗口尺寸和构建同时变化，数字用于比较两次工作基线。原始文件在 `test-results/video-in-dom/e3/` 的 `rehearsal-run-{6-b-6,7-b-6}.json` 和 `merged-mac-b6-{1,2}.json`。
- **Worker MSE**。在合并前的独立构建上，六路按主线程、Worker、Worker、主线程运行。主线程组分别等待 24 次、12 次，Worker 组均为零。E5 在等到原生全屏事件后走完 31 项，但 Worker 最终错误断言失败，采到 21 次未捕获异常。`mpegts.js` 1.8.2 的源码仍在 Worker 回报结束前解除元素绑定。分块渲染后的现有播放路径已通过两轮本地突发负载，保留 `enableWorkerForMSE: false`。若真实直播再出现同类等待，可先确认 Worker 停止追加、完成销毁后才解除绑定，再测切清晰度、轮播、小窗镜像和重连。证据为 `e3/desktop-mse-*.json`、`e5/desktop-e5-native-{0,1}.json`。
- **六栏截图**。只用 `webContents.capturePage()`。六路画面和单行输入区均完整。持续模拟弹幕期间有空白或部分空白的列表截图，DOM 同期测得栏内有 6–8 个可见行。暂停模拟消息一秒后，六栏文字都画出，列表末端均留 12 点底部内边距，临时关闭 `content-visibility` 的静止对照也一样。持续高流量时的画面呈现仍待桌面观察。原始截图和几何记录为 `e3/merged-mac-b6-layout-capture.png`、`e3/merged-mac-b6-paint.json`、`test-results/macos-differential/mac-chat-at-rest.png`。
- **Metal E8**。生产测试构建中两种模式均通过，稳态各提交 750 帧，源各解码 750 帧，三种故障处理和之后重新启用均通过。复测启动用时 65、124 ms，前一轮动漫超分用时约 2.8 秒，单次启动数据不足以确定预热收益。证据为 `e8/merged-mac-e8.json` 和 `e8/mac-diagnostic.json`。
- **后台与动画**。合并前 E4 已完成四轮短程本地对照，B 的工作集约少 44%。另一次 B 的静音源长轮最小化 5 分钟、隐藏 2 分钟都保持 25 fps，最长帧间隔 60 ms。测试插电并防止空闲睡眠。合并前 E7 的 B 聚焦进入和打开对话框未过原 p95 判据，Retina 60 Hz 与 ProMotion 的对照待测。证据为 `e4/rehearsal-summary.json`、`e4/rehearsal-mac-long.json`、`e7/summary.json`。

## 验证与复现

`bun run test:all` 通过类型检查、423 项逻辑测试及 12 个后台集成场景。原生桌面场景首轮触发 45 秒总时限，在加入原生事件诊断后用 `caffeinate -di bun run test:desktop` 复测通过，耗时 35.85 秒，含 E6 的 14 项。生产加载的 E5 通过 31 项。原始文件位于 `test-results/macos-differential/` 的 `merged-all.log`、`merged-desktop.log`、`merged-desktop-retest.log`、`merged-e5.log` 和 `merged-e8.log`。场景结束后另有夹具关闭阶段的 IPC 和临时目录清理日志。

开发模式用隔离配置启动，首次引导、主窗口和设置均可打开。单次采样中，Electron 进程启动后 1.355 秒出现内容首帧，1.452 秒主界面就绪。见 `test-results/macos-differential/merged-dev.log`。

```sh
bun install --frozen-lockfile
bun run dev
bun run test:all
caffeinate -di bun run test:desktop
bun tests/research/video-in-dom.cjs e5 --file --name=mac-fullscreen
bun tests/research/video-in-dom.cjs e3 --local --mode=b --streams=6 --settle=15 --seconds=60 --name=mac-six-streams
bun tests/research/video-in-dom.cjs e8 --file --name=mac-metal
```

真实直播 E3/E4 仍需 `LAPLACE_PROBE_ROOMS`。电池功耗、App Nap、混合缩放的多显示器和第三方全屏 Space 仍待实机验证。
