# 画面回到界面：开发前核查记录（2026-11-26）

> 本文记录迁移前的核查条件。实验结论见[实施与实验记录](dev-video-in-dom-2026-11-27.md)，当前窗口和播放方式见[直播画面](player.md)。

本记录对应[开发计划](plan-video-in-dom-2026-11-26.md)。实现范围、实验步骤和判定以计划第 5–9 节为准。这里保留实测条件、原始观察和现有代码的约束，供实现和复核时查用。

## 核查范围

- 对照了播放器展示、播放授权、流代理、小窗和置顶窗的现有实现，以及四个轻量探针和保存的结果。四个入口脚本均通过 `node --check`。
- 使用仓库的 Electron 45.0.0，在 Windows 上做了两项隔离验证。窗口宿主验证用与应用相同的 `BaseWindow + WebContentsView` 组合，轮播验证用应用的 CSP、`laplace-stream:` 协议配置和本地 MP4 fixture。
- 本文的实测是架构验证。生产窗口行为、真实直播负载和 E1–E9 的完整验收待原型完成后执行。

## 轮播与镜像恢复

### 已复现的 MP4 跨域问题

按现有 `playRound` 的方式直接赋值 `src` 时，`file://` 页面能播放 `laplace-stream:` 上的 MP4。调用 `captureStream()` 时 Chromium 抛出 `SecurityError: Cannot capture from element with cross-origin data`。同一测试中，在赋值 `src` 前设置 `video.crossOrigin = 'anonymous'`，源画面尺寸仍为 320×180，返回一个可用视频轨，子窗实际出帧。

复核步骤如下。

1. 用 `file://` 加载应用同样的 CSP，在创建网页前注册应用同样的 `laplace-stream:` 方案。协议处理器返回本地 H.264/AAC MP4，带 `Content-Type: video/mp4`、`Access-Control-Allow-Origin: *` 和正确的 `Range` / `206` 响应。MP4 可用 fixture 的 `generateMp4` 构造。
2. 对两个独立视频元素分别使用默认加载和 `crossOrigin = 'anonymous'`，属性要在设置 `src` 前赋值。两者都等源开始播放，再捕获到同源子窗的静音视频。
3. 记录播放是否成功、捕获异常、视频轨状态和镜像帧增量。将这条路径纳入 E5，保留应用原有的网页安全设置。

[轮播加载方式](../src/renderer/src/roundPlayback.ts) · [协议注册](../src/main/index.ts) · [代理响应与 Range](../src/main/stream-proxy.ts) · [应用 CSP](../src/renderer/index.html) · [本地 MP4 生成器](../tests/flv-fixture.cjs)

### 切源时的镜像轨

`loadstart` 和 `emptied` 表示换源开始，视频轨可能稍后才就绪。重试、换清晰度、轮播换片以及进出仅听声音都能改变可用轨。轮播的仅听声音路径会切到独立的 `<audio>`。在 E5 里观测旧轨结束、新轨出现和镜像收到新源首帧。从源端第一张可用新帧起算镜像恢复时间，另记整个操作到源首帧的耗时。回收旧轨监听和子窗引用，避免迟到事件覆盖新镜像。

[LivePlayer 的轮播与 FLV 分支](../src/renderer/src/LivePlayer.tsx) · [媒体元素捕获规范](https://www.w3.org/TR/mediacapture-fromelement/)

## 源播放器与播放授权

- React 在 portal 容器改变时会重建其中的内容。每房间给 `LivePlayer` 一个固定的容器，旧展示槽位卸载前在连接的节点间同步移交。现有 DOM 探针只移动原生节点，E1 要走栏、聚焦、监控室和小窗的实际 React 路径。
- 当前 `player:claim` 通过发送方的原生视频视图反查房间。流代理的 `canPlay` 回调又同时要求房间被视图服务标记为请求播放、lease 有效。B 必须显式接上主进程的房间授权、播放上限和收听仲裁。布局优先级由注册表实现，每个房间的源授权仍由主进程管理。
- 主进程当前先静音旧来源再打开新来源。B 的源聚合到一个网页，须保留单收听语义；测试要覆盖切换时的短暂叠音。退出监控室时也要保留已有行为，关闭只在监控室临时拉起的房间，其他已打开的房间继续播放。

[React portal](https://react.dev/reference/react-dom/createPortal) · [认领与流权限](../src/main/player-runtime.ts) · [播放策略和视图仲裁](../src/main/player-view.ts) · [现有播放器集成用例](../tests/player-integration.cjs)

## 连续性与暂停

现有应用暂停会撤销播放意图，随后 `LivePlayer` 拆流并释放 lease。活跃迁移单独断言源元素、播放实例、lease 和累计请求无变化，且帧数持续推进。暂停场景则确认迁移后仍暂停，且不会自动重连。恢复按钮触发的新起播单独记账。现有监控室目前没有直接打开小窗的按钮，自动用例通过现有入口退出监控室，再从栏内打开小窗。

[LivePlayer 清理](../src/renderer/src/LivePlayer.tsx) · [主进程暂停](../src/main/player-view.ts) · [小窗入口](../src/renderer/src/PlayerChrome.tsx) · [10-31 审计的连续性要求](audit-2026-10-31.md)

## 镜像延迟的测量

- 实测子窗与宿主同进程，`performance.timeOrigin` 仍不同。一次宿主补测中两者相差约 134 ms，已经大于 E2 的 p95 门槛。两侧分别用视频所属窗口的 `performance.timeOrigin + expectedDisplayTime` 记时。
- 现有 fixture 每 4 秒重播同一组图像，FLV 时间戳继续增长。按周期和帧号配对，或者让整段编号唯一。保留未配对率与最长缺口，避免丢帧或读码失败后只剩下延迟较短的样本。
- `requestVideoFrameCallback` 给出预期显示时间。现有 fixture 的 AAC 为静音，E2 的 45/90 ms 用于控制镜像画面额外延迟。若要确认实际音画同步，用同步闪光和音频脉冲测小窗显示与音频输出。

[高精度时钟](https://www.w3.org/TR/hr-time/) · [视频帧回调](https://wicg.github.io/video-rvfc/) · [FLV fixture](../tests/flv-fixture.cjs) · [ITU-R BT.1359-1](https://www.itu.int/rec/R-REC-BT.1359-1-199811-I/en)

## 负载和后台播放

- `stress.cjs` 现有运行方式是离屏压力测试。E3 复用其确定性消息生成和应答测量，把同一批消息注入可见的多路视频窗口。在持续和突发阶段分别统计结果，记录固定画质档、房间和可见布局。遇上上游中断或换档时保留原始证据，按计划重跑对应配对。
- 关闭 `backgroundThrottling` 后，最小化或隐藏时 `document.visibilityState` 可持续为 `visible`。现有动效代码还参考焦点和页面可见性。B 需要由原生显示和隐藏状态触发后台降载，同时给播放控制与镜像保留必要的定时任务。以最小化、隐藏、恢复、显示四条路径复核。
- 默认节流的子窗探针只测了未静音源。该探针按参数中的名义毫秒数计算帧率，隐藏时得到过 31.3 fps（fixture 为 25 fps）。E4 按单调时钟实际经过时间换算帧率，并测最长无新帧时间。加入正在收听其他房间、小窗源静音的情况。

[压力脚本](../tests/research/stress.cjs) · [多路探针](../tests/research/multi-stream-probe.cjs) · [子窗探针](../tests/research/video-architecture/child-window-probe.cjs) · [现有动效暂停逻辑](../src/renderer/src/idleMotion.ts) · [Electron 页面可见性](https://www.electronjs.org/docs/latest/api/browser-window#page-visibility)

## 子窗口与恢复

补测中，应用使用的 `BaseWindow + WebContentsView` 组合能打开同源 `about:blank`，父页面能读写子窗文档，二者的 OS 进程 ID 相同。没有显式配置原生 `parent` 时，`getParentWindow()` 为空。主界面 `webContents.reload()` 完成后，子窗仍存在。因此，重载后清理子窗是要实现和验收的应用行为。

- 主窗口当前对打开请求一律拒绝，并将 HTTPS 外链交给系统浏览器。仅为登记的应用小窗开放对应请求，限制子窗导航。复用 portal 时，全屏和快捷键要按正确的窗口、文档及焦点处理。点击和键盘探针只验证了简单按钮和输入框。
- B 与主进程在启动时同步本轮模式。原型下旧的 `showVideo` 配置可保留存盘，窗口与小窗仲裁使用当前生效值。原型 E6 测小窗、纯弹幕置顶窗与回退，带画面置顶窗迁移后补全清单。
- 目前界面崩溃回调只处理部分业务任务，播放 lease 的清理监听的是加载开始和销毁事件。E9 需要明确主动恢复入口及旧窗、lease、代理和上游连接的回收方式，并覆盖恢复播放器设置开关。现有 `layered-window` 也承担 Ctrl+R 保护、焦点、菜单、尺寸和恢复重绘，删除原生视频层时逐项确认这些窗口行为已迁移。

[主窗口打开规则](../src/main/app-window.ts) · [窗口与焦点恢复](../src/main/layered-window.ts) · [崩溃处理](../src/main/app-lifecycle.ts) · [播放器恢复设置](../src/renderer/src/playerOpen.ts) · [Electron 子窗口](https://www.electronjs.org/docs/latest/api/window-open/)

## 增强与退路

- E7 要验收可见黑帧、画面错位和错误遮挡。使用实时画面跑聚焦过渡是后续可以优化的项目，正常过渡仍须达标。
- E8 现有 WebGPU 增强的回退由初始化失败、GPU 丢失、执行报错或超时触发。输出持续低于源帧率的 95% 可能仍显示为增强已开启。将正常吞吐和故障回退分别测试，只有实现并验证了低吞吐判定后，才能用自动回退处理该类退化。
- 退路 C 同时受两个约束。`PlaybackCoordinator` 的新认领覆盖同房间旧 lease，`StreamProxy` 还会中止同房间旧连接。交接要同时支持短暂重叠和失败时保留旧播放器，完成后回到单源。现有审计要求连续解码，选择 C 需明确接受例外，并单独验证黑屏、回跳和音频间隙。本地 GOP 缓存首帧数据无法给出这些指标。

[增强回退](../src/renderer/src/videoEnhancement.ts) · [每房间 lease](../src/main/playback.ts) · [同房请求仲裁](../src/main/stream-proxy.ts) · [审计要求](audit-2026-10-31.md) · [计划判定](plan-video-in-dom-2026-11-26.md#8-判定)

## 已有探针的证据边界

四个脚本的运行方式在文件开头，输出通常在本机忽略目录 `test-results/video-architecture/`。这里抄录影响决策的结果，后续核查可直接重跑脚本。

| 探针 | 保存结果与适用范围 |
|---|---|
| [同页移动](../tests/research/video-architecture/dom-move-probe.cjs) | 已保存结果中，同文档同步 `appendChild` 与 `moveBefore` 的最大帧间隔为 45 ms 和 44 ms，媒体事件为零。先移除再插回触发暂停，后续没有新帧。短时主线程负载只覆盖 4 路本地流。 |
| [PiP 与镜像](../tests/research/video-architecture/pip-capture-probe.cjs) | `requestWindow()` 返回对象，但 Electron 窗口数未增加。移动源后媒体错误码为 4。三路镜像前后 GPU CPU 均为 0.6，渲染进程均为 0.4，单位是探针记录的原始 CPU 百分比。本轮短采样未测出差异。 |
| [Windows 子窗及节流](../tests/research/video-architecture/child-window-probe.cjs) | `file://` 与 `about:blank` 同源、同进程。脚本设置了置顶和穿透，测试数据记录了置顶状态和隐藏态继续出帧。游戏窗口上的覆盖、实际鼠标穿透、多屏和 DPI 要按 E6 复核。 |
| [React portal](../tests/research/video-architecture/portal-probe.cjs) | 捕获到一次实点和键盘输入 `hi`。应用的真实控件、快捷键、输入法与跨文档全屏仍待 E6。 |
