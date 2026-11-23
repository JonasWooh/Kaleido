# macOS 移植计划

整理日期：2026-11-23（同日按“自用、仅 arm64”修订），基线 `aeb6c14`（0.2.6 之后的 `main`）。调查机器：Apple Silicon（arm64）、macOS 15.7.7、Bun 1.3.14、Node 20.19.3，只装了 Command Line Tools，没有 Xcode，钥匙串里没有代码签名证书。

这份文件回答三件事：项目现在离“能在 Mac 上用”还差什么，每一步具体改哪些文件、怎样验收，以及范围上已经定下的取舍。

## 一、项目是什么

LapChat Nexus 是一个本地运行的哔哩哔哩直播弹幕客户端，Electron 45 + Vite 8 + React 19 + TypeScript 7，用 Bun 管理依赖和脚本。主要能力：

- 扫码登录，同时打开多个直播间，实时显示弹幕、礼物、SC、大航海；断线重连，启动时恢复房间。
- 发送弹幕和表情、独轮车（定时重复或拆分长文）、预约弹幕和预约 SC、赠送礼物、消费账本。
- 栏内播放直播画面（HTTP-FLV / H.264，mpegts.js），主进程用 `laplace-stream://` 转发视频流；聚焦模式、小窗播放、WebGPU 画面增强。
- 置顶弹幕窗：透明、始终置顶、可锁定为鼠标穿透。
- 本地历史记录和账本（两个 SQLite 文件）、搜索统计、设置搬运、开播提醒。

结构上有四类页面共用一份渲染层代码：主界面、每个房间一个的播放器宿主、置顶弹幕窗、小窗。视频不在主界面里，而是一个独立的 `WebContentsView` 垫在透明的界面视图下面，界面在对应位置挖洞。这是移植时最需要真机确认的部分。详见 [代码分区与工作逻辑](architecture.md)。

## 二、结论

**代码层面已经基本跨平台，缺的是 Mac 的桌面行为和发行配置。**

在这台 Mac 上直接跑现有检查，没有改任何代码：

| 检查 | 结果 |
| --- | --- |
| `bun install --frozen-lockfile` | 通过。`bun.lock` 已含 `darwin-arm64` 的 rolldown、lightningcss、TypeScript 原生包 |
| `bun node_modules/electron/install.js` | 通过，得到 arm64 的 `Electron.app` |
| `bun run test` | 通过：类型检查 + 341 项逻辑测试 |
| `bun run test:integration` | 通过：`storage`、`startup`、`shell`、`chat`、`history`、`rooms`、`interaction`、`payment`、`preferences`、`player`、`round` 全部场景，共 95 秒 |

集成检查用的是隐藏窗口和离屏渲染，所以它证明的是：SQLite、Worker、IPC、React 界面、流代理、真实 H.264 解码和“挖洞”逻辑在 macOS 的 Electron 里能工作。它**没有**证明真实桌面上的窗口行为，下面这些都还没人在 Mac 上看过：透明窗口合成、置顶层级、全屏空间、菜单和快捷键、Dock、钥匙串、通知、触控板滚动、Retina 下的画面对位。

没有运行 `bun run dev` 和 `bun run test:desktop`，因为它们会在你的桌面上弹出真实窗口；这是阶段 1 要做的第一件事。

### 不需要改的部分

| 方面 | 现状 |
| --- | --- |
| 原生模块 | 没有。SQLite 用的是 Node 自带的 `node:sqlite`，`npmRebuild: false` 在 Mac 上同样成立 |
| 文件路径 | 全部经 `app.getPath()` 和 `path.join()`，没有写死的盘符或反斜杠 |
| 数据目录 | `app.getPath('appData')/laplace-chat-local`，在 Mac 上自动落到 `~/Library/Application Support/laplace-chat-local` |
| 原子写文件 | `atomic-file.ts` 的重试只对 `EPERM`/`EBUSY`/`EACCES` 生效，在 Mac 上不会触发，也不碍事 |
| 换行符 | 仓库里全部是 LF |
| 滚动条 | `base.css` 自定义了 `::-webkit-scrollbar`，Mac 上不会变成不占宽度的悬浮滚动条，布局宽度与 Windows 一致 |
| 字体 | `--font-sans` 已经包含 `PingFang SC` |
| 刷新快捷键 | `layered-window.ts` 和 `player-view.ts` 已同时接受 `input.control` 和 `input.meta` |
| Windows 专属调用 | `setAppUserModelId` 已经用 `process.platform === 'win32'` 包住 |

### 必须改的部分（已在代码里确认）

| 编号 | 问题 | 位置 | 后果 |
| --- | --- | --- | --- |
| A | `Menu.setApplicationMenu(null)` | `src/main/index.ts:78` | Mac 上文本框的 ⌘C / ⌘V / ⌘X / ⌘A / ⌘Z 依赖“编辑”菜单里的角色项，没有菜单这些全部失效；⌘Q、⌘H、⌘M、⌘W 也没有入口 |
| B | 退出确认只挂在窗口的 `close` 事件上 | `src/main/app-lifecycle.ts:59-67`、`:83` | Mac 上 ⌘Q、Dock 的“退出”、关机和注销先触发 `before-quit`，这条路径直接取消预约、重置付款，**不会询问**。Windows 上没有这条路径，所以一直没暴露 |
| C | 快捷键只认 `ctrlKey` | `src/renderer/src/shortcuts.ts:44-61`、`PlayerHostApp.tsx:12` | ⌘L、⌘, 无效；界面里所有提示写的都是 Ctrl / Alt |
| D | 全局快捷键是 `CommandOrControl+Alt+L` | `src/shared/overlay.ts:56` | 在 Mac 上变成 ⌥⌘L，这是访达和 Safari 打开“下载”的快捷键；置顶窗打开期间会被我们抢走 |
| E | 主窗口全屏状态只由界面按钮自己记 | `FocusStage.tsx:29-37`、`index.ts:433` | Mac 上还能用绿色按钮、菜单、⌃⌘F 进出全屏，按钮图标和“退出聚焦时退出全屏”的判断会与实际不符 |
| F | 置顶窗只设了 `setAlwaysOnTop(true, 'screen-saver')` | `src/main/overlay-window.ts:34`、`:78` | Mac 上全屏应用各占一个空间，层级再高也不会跨空间出现；置顶窗盖不到全屏的游戏或播放器上 |
| G | 只有 `win` 的打包配置 | `package.json` | 没有 Mac 的目标、图标、签名方式；`build/icon.png` 只有 512×512 |
| H | 文档、提示和注释只写 Windows | `README.md`、`AGENTS.md`、`docs/testing.md` 等 | `%APPDATA%`、PowerShell、`.exe` |

### 需要真机确认、结果未知的部分

这些不能靠读代码下结论，阶段 1 逐项看：

1. 分层窗口在真实合成器下的表现：透明界面视图下面的视频是否对位，Retina（2 倍）下洞的边缘有没有缝或溢出。
2. 无边框窗口里 `-webkit-app-region: drag` 是否能拖动（置顶窗和小窗的标题条在 `WebContentsView` 里）。
3. `setIgnoreMouseEvents(true, { forward: true })` 锁定后，鼠标穿透和悬停是否都正常。
4. 以 `showInactive()` 出现的置顶窗和小窗，第一次点击是否只激活窗口而不触发按钮（Mac 的默认行为，对应选项是 `acceptFirstMouse`）。
5. 画面全屏（`requestFullscreen()`）和小窗全屏会进入 Mac 的全屏空间，过渡动画期间视频视图是否跟得上。
6. 钥匙串：首次保存登录时的提示、重新打包后的再次授权、拒绝授权后的表现。
7. 应用在后台或被遮挡时，预约和独轮车的定时是否被系统推迟（App Nap）。
8. 触控板的惯性滚动与 `useRoomTimeline` 里“用户滚动 1 秒窗口”的配合：会不会误判为向上阅读，或回到底部后不恢复跟随。
9. 通知权限、点击通知回到应用、勿扰模式下的表现。
10. `--font-num` 在 Mac 上会命中系统自带的 `DIN Alternate`（Windows 上是 `Segoe UI`），数字宽度不同，金额、倒计时、计数角标的排版要看一遍。
11. `skipTaskbar: true` 在 Electron 45 的类型声明里标注支持 darwin，实际效果要确认，尤其是不能把应用的 Dock 图标也藏掉。

## 三、范围和已定的取舍

2026-11-23 确认：这次移植只为在自己的 Mac（M1 Pro）上使用。

| 事项 | 决定 | 对计划的影响 |
| --- | --- | --- |
| 分发范围 | 只在本机使用，不发给别人，不上架 | 用临时签名（ad-hoc）。不做 Developer ID 签名、公证和 Gatekeeper 相关的处理 |
| 架构 | 只做 arm64 | 不做 x64 和通用包。`electronDist` 指向的本机 Electron 正好是 arm64，打包配置不用为架构分支 |
| 关掉主窗口后 | 退出应用，和 Windows 一致 | 现在的语义是“关窗口就结束独轮车、取消预约”；留在 Dock 会让后台任务在没有界面的情况下继续跑 |
| 快捷键 | 按阶段 3 的对照表 | 主修饰键换成 ⌘，布局切换和置顶窗锁定保留 ⌃，原因写在表里 |
| 标题栏 | 系统标准标题栏 | 不做隐藏标题栏、红绿灯嵌进顶栏的样式 |
| 最低系统版本 | macOS 13 | Electron 45 自带的 `Info.plist` 要求 13.0，不是我们能选的 |

明确不做的事：Developer ID 签名和公证、Intel 版和通用包、Mac App Store、自动更新。以后要发给别人时，这几项要另起计划，并且在对应的机器上重新验收。

自用带来的一个已知代价：临时签名每次重新打包都会变，钥匙串会在更新后第一次启动时再要一次登录密码（见阶段 6）。阶段 10 的最后有一个不花钱的缓解办法，可以试。

## 四、实施步骤

建议在新分支 `macos-port` 上做，每个阶段一次提交。每个阶段结束都要保证 Windows 行为不变：平台差异集中在少数几个文件里，用 `process.platform === 'darwin'` 明确分支，不写“试一下不行再退回”的逻辑。

阶段顺序的理由：先看真机（1），再修会丢数据或没法用的（2、3），然后是窗口体验（4、5），再是需要观察才能定方案的（6、7、8），最后是测试、打包和文档。

### 阶段 0：环境和基线（已完成）

```bash
bun install --frozen-lockfile
```

```bash
bun node_modules/electron/install.js
```

```bash
bun run test
```

```bash
bun run test:integration
```

结果见第二节。`node_modules/` 和 `test-results/` 都在 `.gitignore` 里，仓库没有改动。

### 阶段 1：开发模式真机冒烟（不改代码）

目的是把第二节“结果未知”的 11 项变成确定的结论，再动手。

```bash
bun run dev
```

按下面的顺序走一遍，每项记“正常 / 异常 + 现象”，结果追加到本文件末尾的记录表：

1. 启动：窗口出现前有没有白屏或灰屏；Dock 图标和菜单栏显示什么（预期是 Electron 的默认图标，菜单栏只有系统自带的应用菜单）。
2. 扫码登录。留意钥匙串提示的文字和出现时机。退出重进，确认登录还在。
3. 打开两个直播间，打开画面。看画面是否对齐栏里的空框，拖动栏宽、横向滚动、调整窗口大小时画面是否跟随。把窗口拖到另一块不同缩放的显示器上再看一次（如果有）。
4. 打开设置对话框（画面应隐藏）、直播列表抽屉（画面应模糊）。
5. 聚焦模式进出，看过渡动画里那一帧静止画面的位置和大小。
6. 最小化再恢复三次，⌘H 隐藏再从 Dock 点回来。看界面有没有灰屏、画面有没有丢。
7. 画面全屏、聚焦里的“窗口全屏”、绿色按钮全屏，各进出一次。
8. 打开置顶弹幕窗：能否拖动、能否用右下角手柄缩放、背景透明度是否正确、锁定后鼠标是否穿透、悬停是否还有反应。把另一个应用切到全屏，看置顶窗在不在。
9. 小窗播放：拖动、边缘缩放是否保持 16:9、全屏。
10. 在弹幕列表里用触控板快速上滑再甩回底部，重复几次，看是否正确冻结和恢复跟随；鼠标滚轮同样试一次。
11. 表情面板的分组栏：触控板左右滑和竖向滚轮各试一次。
12. 把应用放到后台，让开播提醒触发一次，看系统通知。

同时运行会显示窗口的桌面专项，它已经覆盖最小化恢复和全屏：

```bash
bun run test:desktop
```

**验收**：11 项都有结论。阶段 4、5、7、8 里标了“看阶段 1 结果”的地方据此定方案；如果第 1、2、3 项里有不能工作的，先停下来单独分析，因为那关系到分层窗口这个基础设计。

### 阶段 2：应用菜单和退出路径（问题 A、B）

这是唯一会让用户丢任务的问题，最先修。

**2.1 应用菜单**

新建 `src/main/app-menu.ts`，导出 `installAppMenu(actions)`。`index.ts:78` 改成：非 darwin 仍然 `Menu.setApplicationMenu(null)`，darwin 调用它。

菜单内容，标签全部写中文（和 `layered-window.ts` 里的右键菜单一致，不依赖系统语言）：

| 菜单 | 项目 | 实现 |
| --- | --- | --- |
| LapChat Nexus | 关于 | `role: 'about'` |
| | 设置… ⌘, | `click` 里向主窗口发一个新的 IPC `menu:command`，载荷 `'settings'` |
| | 隐藏、隐藏其他、全部显示 | `role: 'hide' / 'hideOthers' / 'unhide'` |
| | 退出 ⌘Q | `role: 'quit'`，走 2.2 修好的 `before-quit` |
| 编辑 | 撤销、重做、剪切、复制、粘贴、全选 | 对应 `role`。这一组就是让 ⌘C / ⌘V 生效的原因 |
| 显示 | 重新载入 ⌘R、强制重新载入 ⇧⌘R | `click` 调用现有的 `reloadWindow(win, ignoreCache)`，保留刷新确认 |
| | 进入全屏 ⌃⌘F | `role: 'togglefullscreen'` |
| | 开发者工具 ⌥⌘I | 仅 `!app.isPackaged` 时加入（Mac 键盘按 F12 要配合 Fn，不方便） |
| 窗口 | 最小化 ⌘M、缩放、关闭 ⌘W | `role: 'minimize' / 'zoom' / 'close'`。关闭会触发窗口的 `close` 事件，现有确认照常生效 |

一个组合键只能有一条处理路径。菜单接管 ⌘R 之后，`layered-window.ts:24` 的 `before-input-event` 分支在 darwin 上要去掉，否则一次按键可能刷新两次；⌘, 同理，渲染层在 Mac 上不再处理它（见阶段 3）。改完后实际按一次，确认只触发一次。

`menu:command` 需要在 `src/shared/ipc.ts` 加通道名，在 `src/preload/index.ts` 加订阅，在 `App.tsx` 里接到现有的 `openSettings`。

**2.2 退出确认**

`app-lifecycle.ts` 的 `before-quit` 处理函数开头加一步：如果 `exitConfirmed` 为假，且 `describeActiveWork(...)` 有内容，就 `event.preventDefault()`，调用 `confirmLeaving('退出应用', '仍然退出')`；用户确认后置 `exitConfirmed = true` 并再次 `app.quit()`，取消则什么都不做。

这样两个平台走同一段逻辑：Windows 上到达 `before-quit` 时要么没有进行中的任务，要么已经在 `close` 里确认过（`exitConfirmed` 为真），行为不变。`confirmLeaving` 现在把对话框挂在 `mainWindow` 上，窗口已销毁时要改用不带父窗口的 `dialog.showMessageBox(options)`。

关机或注销时系统也会走这条路径，对话框会让系统提示“应用阻止了关机”，这是 Mac 上有未保存工作时的标准表现。

**2.3 Dock 点击**

`index.ts` 里 `second-instance` 的处理（恢复最小化、显示、聚焦）提成一个函数 `revealMainWindow()`，同时挂到 `app.on('activate')`。在 Mac 上从访达或 Dock 再次打开应用时，系统直接激活已有实例，触发的是 `activate`，不是 `second-instance`。

**改动文件**：`src/main/app-menu.ts`（新）、`src/main/index.ts`、`src/main/app-lifecycle.ts`、`src/main/layered-window.ts`、`src/shared/ipc.ts`、`src/preload/index.ts`、`src/shared/types.ts`（`BiliApi` 类型）、`src/renderer/src/App.tsx`。

**验收**：

- 弹幕输入框里 ⌘C、⌘V、⌘X、⌘A、⌘Z 都能用。
- 建一个预约弹幕后按 ⌘Q：出现确认；选取消后预约还在；选“仍然退出”后应用退出。从 Dock 右键“退出”结果相同。
- 没有进行中任务时 ⌘Q 直接退出，本地记录正常落盘（重开后历史还在）。
- 建一个预约后按 ⌘R：只出现一次确认。
- 最小化后点 Dock 图标，窗口恢复。
- 逻辑测试：把“是否需要先确认”抽成纯函数，覆盖“已确认 / 有任务 / 无任务”三种输入。
- `bun run test:integration -- --suite=startup,payment` 通过。

### 阶段 3：快捷键和文案按平台显示（问题 C、D）

**3.1 让渲染层知道平台**

`src/preload/index.ts` 的 `api` 加一个只读字段 `platform: process.platform`（沙箱里的 preload 可以读 `process.platform`），`BiliApi` 类型同步。

新建 `src/shared/keys.ts`，放三样东西，主进程、渲染层和测试共用：

- `isMac(platform)`。
- `hasMod(event, platform)`：Mac 上要求 `metaKey` 且没有 `ctrlKey`，其他平台相反。
- `shortcutLabel(id, platform)`：按下表返回显示文字。

**3.2 对照表**

| 功能 | Windows | macOS | 说明 |
| --- | --- | --- | --- |
| 定位添加框 / 直播导航 | Ctrl+L | ⌘L | |
| 打开设置 | Ctrl+, | ⌘, | Mac 上由菜单处理（阶段 2） |
| 切换直播间 | Ctrl+Tab / Ctrl+Shift+Tab | ⌃Tab / ⌃⇧Tab | Mac 上切标签页同样是 ⌃Tab，不改 |
| 切换布局方案 | Ctrl+Shift+1…9 | ⌃⇧1…9 | 不能换成 ⌘⇧：⌘⇧3、⌘⇧4、⌘⇧5 是系统截图，按键到不了应用 |
| 定位第 N 个输入框 | Alt+1…9 | ⌥1…9 | 代码按 `event.code` 判断，本来就能用 |
| 重新连接 | Alt+R | ⌥R | 同上 |
| 聚焦 | Alt+F | ⌥F | 同上 |
| 锁定置顶窗（全局） | Ctrl+Alt+L | ⌃⌥L | `OVERLAY_SHORTCUT` 改成 `'Control+Alt+L'`。Windows 上与现在等价；Mac 上避开访达和 Safari 的 ⌥⌘L |
| 刷新窗口 | Ctrl+R / Ctrl+Shift+R | ⌘R / ⇧⌘R | Mac 上由菜单处理 |
| 关闭面板 | Esc | Esc | |

一个 Mac 特有的细节：Option 加字母或数字会输入特殊字符（⌥R 是 ®，⌥1 是 ¡）。现在的代码只在动作成功时 `preventDefault()`，比如没有第 5 个房间时按 ⌥5，文本框里会多出一个 ∞。在 Mac 上，凡是匹配到这几个组合就应当 `preventDefault()`，不管动作有没有对象。

**3.3 要改的地方**

- `shortcuts.ts`：`plainCtrl` 改用 `hasMod`；`SHORTCUTS` 列表改成按平台生成；Mac 上跳过 ⌘, 分支。
- `PlayerHostApp.tsx:12`：焦点在视频视图里时转发按键的条件，Mac 上要把 `metaKey` 加 `KeyL` 算进去。`shared/player.ts` 的 `PlayerShortcut` 已经带 `metaKey`，不用改类型。
- `src/shared/overlay.ts`：`OVERLAY_SHORTCUT` 和 `OVERLAY_SHORTCUT_LABEL`。
- 写死在界面里的提示，全部改用 `shortcutLabel`：`JoinForm.tsx:51`、`App.tsx:128`、`:351`、`:396`、`:410`、`LayoutMenu.tsx:100`、`:124`、`RoomColumn.tsx:260`、`:269`、`FocusStage.tsx:54`、`onboarding.ts:20`、`:31`。
- `onboarding.ts:32` 提到“右键”。Mac 上双指点按和 ⌃ 点按都会触发同一个 `contextmenu` 事件，文字不用改，实际点一次确认即可。

**验收**：

- 对照表每一行在 Mac 上实际按一次。
- 设置 → 快捷键、各按钮的悬停提示、首次引导里显示的都是 Mac 的写法。
- 逻辑测试：`shortcutLabel` 两个平台的输出；`hasMod` 的组合。
- 集成测试里用 `ctrlKey: true` 合成按键的地方改用同一个辅助函数（见阶段 9），`chat`、`rooms`、`interaction`、`preferences`、`player` 场景在 Mac 上重新通过。
- 在 Windows 上重跑 `bun run test:all`，确认没有变化。

### 阶段 4：主窗口（问题 E）

**4.1 全屏状态以主进程为准**

- `app-window.ts` 里监听主窗口的 `enter-full-screen` 和 `leave-full-screen`，向界面发 `window:fullscreen-changed`。
- 加一个查询通道返回当前 `isFullScreen()`，页面刷新后用它初始化。
- `FocusStage.tsx` 的 `fullscreen` 状态改为订阅这个推送，按钮只发命令。`fullscreenRef` 保留，但含义收窄为“这次全屏是不是这个按钮发起的”：只有它为真时，退出聚焦才顺带退出全屏。用户自己点绿色按钮进的全屏，退出聚焦时不应该被我们收回。

Mac 的全屏有大约半秒的过渡动画，`isFullScreen()` 在动画结束后才变。所以 `index.ts:433` 的处理函数不能再把传入的 `on` 原样返回当作结果，界面只认事件。Windows 上这两个事件同样会触发，逻辑通用。

**4.2 开发模式的 Dock 图标**

`app-window.ts:23` 给窗口传的 `icon` 在 Mac 上不起作用。darwin 且未打包时改调 `app.dock.setIcon(...)`，用阶段 10 生成的 Mac 图标。打包后图标来自应用包，不需要这一步。

**4.3 画面全屏**

`PlayerChrome.tsx:68` 用的是网页全屏接口，在 Mac 上会带着整个窗口进入全屏空间。看阶段 1 第 7 项的结果：`playerLayout.ts:135` 已经监听 `fullscreenchange` 和 `resize`，预期能跟上；如果过渡期间画面错位，要在这里补上对过渡结束的处理，而不是加延时。

**改动文件**：`src/main/app-window.ts`、`src/main/index.ts`、`src/shared/ipc.ts`、`src/preload/index.ts`、`src/shared/types.ts`、`src/renderer/src/FocusStage.tsx`。

**验收**：聚焦里的全屏按钮、绿色按钮、⌃⌘F 三种方式任意组合进出，按钮图标始终与实际一致；用绿色按钮进全屏后退出聚焦，窗口仍在全屏；`bun run test:desktop` 通过。

### 阶段 5：置顶弹幕窗和小窗（问题 F）

这两个窗口在 `src/main/overlay-window.ts`，行为由 `overlay.ts`、`popout.ts` 管。

**5.1 跨全屏空间显示**

目标是置顶窗能盖在全屏的应用上。Electron 提供两种机制，都只在 darwin 上生效，需要在真机上对比后选一个：

- 方案甲：创建后调用 `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`。不带 `skipTransformProcessType` 时，Electron 会临时切换进程类型，窗口和 Dock 图标会闪一下。
- 方案乙：创建窗口时加 `type: 'panel'`，窗口成为不抢焦点的浮动面板。

对比项：能否出现在全屏应用上；切换桌面空间时是否跟随；锁定和解锁是否正常；打开时主窗口和 Dock 图标有没有闪；`setFocusable(false)` 加 `blur()` 之后键盘焦点是否回到下面的应用。选定全部满足的那个，另一个不留在代码里。两种都不满足某一项时，把现象记下来再决定，不叠加两种机制碰运气。

小窗是否也要跨全屏空间，取决于你想不想在全屏应用上看小窗，默认与置顶窗一致。

**5.2 第一次点击**

两个窗口都是 `showInactive()` 出现的。如果阶段 1 第 4 项确认第一次点击只激活窗口，就在两个窗口的创建选项里加 `acceptFirstMouse: true`（darwin 专属选项，其他平台忽略）。

**5.3 其余确认项**

- 拖动：`overlay.css:13`、`player.css:212` 的 `-webkit-app-region: drag`。
- 缩放：置顶窗用页面自己的手柄经 IPC 调整，与平台无关；小窗是 `resizable: true` 的无边框窗口，Mac 上从边缘拖动，确认 `setAspectRatio(16 / 9)` 生效。
- 透明窗口：`hasShadow: false` 已设置，确认移动时没有残影。
- 小窗全屏：`fullscreenable: true` 加置顶层级，进全屏空间后的表现要看。如果不合适，对比 `simpleFullscreen: true`（不新建空间的全屏）。
- 可选：置顶窗加 `hiddenInMissionControl: true`，调度中心里不显示它。
- `overlay-window.ts:74` 和 `overlay.ts:223` 的注释讲的是 Windows 的现象，补一句说明在 Mac 上无害。

**验收**：阶段 1 的第 8、9 项全部正常；另一个应用全屏时置顶窗可见、可锁定、⌃⌥L 能解锁；`bun run test:integration -- --suite=player,rooms` 通过。

### 阶段 6：登录加密和数据

`bili/cookies.ts` 用的是 `safeStorage` 的异步接口，Mac 上背后是钥匙串，代码不用改。要确认和写进文档的是行为：

- 第一次保存登录时，系统在登录钥匙串里建一个条目（预期叫“LapChat Nexus Safe Storage”，因为 `index.ts:56` 在就绪前调了 `app.setName`；实际名称在“钥匙串访问”里核对）。
- 钥匙串按应用的签名识别访问者。临时签名的包每次重新打包签名都会变，所以**每次更新后第一次启动会要求输入登录密码**，点“始终允许”后不再问。开发模式的 Electron 和打包后的应用是两个不同的程序，共用同一个数据目录，互相切换时也会各问一次。自用可以接受；想减少询问，见阶段 10.4。
- 用户点“拒绝”时，现有逻辑会报“本地登录信息无法读取，请重新登录。原文件未删除”，随后保存走“仅本次运行保留”的分支。实际拒绝一次，确认界面提示与这段逻辑相符。

`cookies.ts:17` 的注释补上 Mac 用钥匙串。

**从 Windows 搬数据**（写进文档即可，不需要写代码）：

- 外观、规则、收藏、布局：用现有的“设置搬运”导出 JSON，在 Mac 上导入。
- `history.sqlite`、`ledger.sqlite`：两边都正常退出应用后，直接拷到 `~/Library/Application Support/laplace-chat-local/`。SQLite 文件跨平台通用。
- `session.bin`：不能搬。它是用 Windows 的 DPAPI 加密的，在 Mac 上解不开，重新扫码登录即可。

**验收**：登录、退出重进、拒绝钥匙串授权、从 Windows 导入一份设置，四种情况的表现都记下来。

### 阶段 7：后台运行和通知

**7.1 定时是否被推迟**

预约 SC 的倒计时、独轮车的间隔、开播轮询都依赖主进程的定时器。macOS 会对不可见的应用降低调度优先级（App Nap），是否影响到 Electron 主进程要量过才知道。

做法：建一个定时预约弹幕和一个间隔固定的独轮车，把应用分别置于“最小化”“被其他窗口完全盖住”“⌘H 隐藏”三种状态各 10 分钟以上，对比计划时间和实际发送时间；同时看 WebSocket 是否因为心跳被推迟而断线重连。

- 偏差在正常抖动之内：不改代码，把结论记下来。
- 有明显推迟：Electron 提供的对应机制是 `powerSaveBlocker.start('prevent-app-suspension')`。它的作用范围要明确：只在有进行中的预约或独轮车时持有，任务结束立即 `stop`；它同时会阻止系统因空闲而睡眠（屏幕仍可关闭），这一点要写进文档，因为插着电源挂预约的用户会受益，用电池的用户应当知道。接入后重做同一组测量，确认推迟消失。

盒盖睡眠期间任何应用都不运行，预约会错过，这不在移植范围内，文档里说明即可。

**7.2 通知**

`index.ts:219` 的 `Notification` 在 Mac 上可用；`timeoutType` 被忽略，没有影响。确认三件事：首次发通知时系统的授权提示；点击通知能否回到应用并打开对应房间；开发模式下通知显示的应用名是“Electron”，打包后才是“LapChat Nexus”。临时签名的包能否正常发通知也要在阶段 10 打包后看一次。

**验收**：一张测量表（状态 × 计划时间 × 实际时间）和一句结论；通知三项正常。

### 阶段 8：画面和界面细节

按阶段 1 的结果处理，没有异常的项目只记录结论。

| 项目 | 看什么 | 有问题时去哪里 |
| --- | --- | --- |
| Retina 对位 | 洞和视频边缘是否有一像素的缝 | `playerHoles.ts`、`player-view.ts:216-219` 的取整 |
| 多显示器 | 窗口跨不同缩放的屏幕拖动后画面是否对位 | `playerLayout.ts` |
| 触控板滚动 | 惯性滚动是否被当成用户滚动、回到底部能否恢复跟随 | `useRoomTimeline.ts:260-290` |
| 数字字体 | 金额、倒计时、角标的宽度 | `tokens.css:6`。要保持与 Windows 一致的话，去掉 `DIN Alternate` 或者统一打包一份数字字体，二选一 |
| 文字粗细 | `-webkit-font-smoothing: antialiased` 只在 Mac 上生效，浅色主题下小字是否偏细 | `base.css:14` |
| 多路播放 | 3 路、6 路时的 CPU 和温度；H.264 是否走硬件解码 | 开发模式下临时开一个窗口加载 `chrome://gpu`，看 Video Acceleration 一栏 |
| 画面增强 | “轻量增强”和“动漫超分”在 Metal 上能否运行、帧率 | `videoEnhancement.ts` |
| 轮播 | 单段 MP4 的播放和换片 | `roundPlayback.ts` |

**验收**：表格每一行都有结论；有改动的项补对应的测试或在 `docs/player.md` 里记下 Mac 的差异。

### 阶段 9：测试

- `tests/support/ui.cjs` 加一个按平台生成修饰键的辅助函数，替换这些写死 `ctrlKey: true` 的地方：`tests/integration/interaction.cjs:177`、`rooms.cjs:11`、`:29`、`preferences.cjs:45`、`tests/player-integration.cjs:271`、`tests/research/stress.cjs:334`。`composer-integration.cjs:67` 用的是 `alt`，不用改。
- 新增逻辑测试：`shared/keys.ts`、退出确认的判断函数、菜单模板的构造（把模板生成写成不依赖 Electron 的纯函数，只在安装时才调用 `Menu.buildFromTemplate`）。
- `tests/integration/desktop.cjs` 增加阶段 4 的全屏状态断言。
- 集成测试运行期间 Dock 上会出现一个 Electron 图标。如果觉得打扰，可以在 `tests/integration.cjs` 开头对 darwin 调用 `app.dock.hide()`，这只影响测试进程。
- `docs/testing.md` 里的代码块标的是 `powershell`，命令本身两个平台通用，改成 `bash`；补一段 Mac 上的基线结果。

**验收**：Mac 上 `bun run test:all` 通过；Windows 上 `bun run test:all` 通过，测试数量只增不减。

### 阶段 10：打包（问题 G）

**10.1 图标**

Mac 的应用图标是 1024×1024 的画布，圆角方块占中间 824×824，四周留白，系统不会像 Windows 那样把图铺满。现有 `build/icon.svg` 是 512 画布、方块 480，直接放大会比其他应用的图标大一圈。

- 新建 `build/icon-mac.svg`：`viewBox="0 0 1024 1024"`，方块 `x=100 y=100 width=824 height=824 rx=185`，里面的字母按 824 / 480 等比放大并平移，渐变不变。
- 渲染成 `build/icon-mac.png`（1024×1024）。本机没有 `rsvg-convert`，已装 Homebrew，可以先装再转：

```bash
brew install librsvg
```

```bash
rsvg-convert -w 1024 -h 1024 build/icon-mac.svg -o build/icon-mac.png
```

- electron-builder 能从 1024 的 PNG 自己生成 `.icns`，不需要手工做图标集。

**10.2 `package.json`**

脚本增加一条，`package` 仍然指向 Windows，避免影响现有流程和 `AGENTS.md` 的约定：

```json
"package:mac": "bun run build && electron-builder --mac --arm64"
```

`build` 里增加 `mac`（`dmg` 用默认设置即可）：

```json
"mac": {
  "target": [
    { "target": "dmg", "arch": ["arm64"] }
  ],
  "artifactName": "LapChatNexus-${version}-mac-${arch}.${ext}",
  "icon": "build/icon-mac.png",
  "category": "public.app-category.social-networking",
  "identity": "-",
  "hardenedRuntime": false,
  "minimumSystemVersion": "13.0",
  "electronLanguages": ["zh_CN", "en"]
}
```

几项的依据（都对照了已安装的 electron-builder 26.18 的配置说明）：

- `identity: "-"`：临时签名。这一版 electron-builder 找不到证书时会**跳过签名，没有自动退到临时签名**，而 Apple Silicon 不运行完全没有签名的程序，所以必须显式写。
- `hardenedRuntime: false`：默认是 `true`。临时签名加强化运行时会因为库校验拒绝加载 Electron 自带的框架，应用打不开。
- `electronLanguages`：只保留简体中文和英文的系统资源，系统自带的对话框按钮显示中文，包也小一些。
- `appId` 保持 `local.laplace-chat.desktop`。它在 Mac 上就是应用的包标识，通知授权和钥匙串都认它，以后改会让用户重新授权。
- `electronDist` 不动。它指向 `node_modules/electron/dist`，在这台机器上正好是 arm64。

**10.3 打包和检查**

```bash
bun run package:mac
```

产物预期在 `dist/mac-arm64/LapChat Nexus.app` 和 `dist/LapChatNexus-<版本>-mac-arm64.dmg`。自用的话，把 `.app` 直接拖进“应用程序”就行，`.dmg` 留作这个版本的存档。逐项检查：

```bash
codesign --verify --deep --strict --verbose=2 "dist/mac-arm64/LapChat Nexus.app"
```

```bash
codesign -dv --verbose=4 "dist/mac-arm64/LapChat Nexus.app"
```

- 第一条应当没有报错，第二条应当显示 `Signature=adhoc`、包标识是 `local.laplace-chat.desktop`。
- 双击 `.app` 能启动；挂载 `.dmg`、拖进“应用程序”后也能启动。
- 图标在 Dock、访达、⌘Tab 里的大小与其他应用一致。
- 重新走一遍阶段 2 到阶段 7 的验收。打包版和开发版在这些地方不同：钥匙串条目和授权、通知显示的应用名、Dock 图标、Worker 文件从 asar 里加载、`laplace-stream://` 协议。
- 确认包里只有编译输出：`out/`、`third-party/` 两个目录和 `package.json`。

本机构建的包没有下载隔离标记，临时签名就能直接运行，不会被 Gatekeeper 拦下。

**10.4 可选：用自签名证书固定签名**

临时签名每次打包都不一样，这是钥匙串每次更新都要重新授权的原因。不花钱的办法是让签名固定下来：

1. 打开“钥匙串访问 → 证书助理 → 创建证书”，名称自定（例如 `LapChat Local Signing`），身份类型选“自签名根证书”，证书类型选“代码签名”。
2. 把 `mac.identity` 从 `"-"` 换成这个证书的名称，`hardenedRuntime` 仍然是 `false`。
3. 连续打两次包，各启动一次。

预期第二次启动时钥匙串不再询问。这一条我没有验证过，有两处不确定：electron-builder 是否接受不是 Apple 签发的证书，以及钥匙串是否按这个证书认出同一个应用。两处都成立才采用；有一处不成立就保持 `"-"`，其他部分不受影响。

**验收**：上面的检查全部通过，结果写进一份新的发行记录（仿照 `docs/release-0.2.6.md`）。

### 阶段 11：文档（问题 H）

| 文件 | 改什么 |
| --- | --- |
| `README.md` | “运行”一节加 Mac 的命令和 `package:mac`；“平台与发行状态”改成实际验收结果；数据路径同时写 `%APPDATA%\laplace-chat-local` 和 `~/Library/Application Support/laplace-chat-local`；快捷键一条按平台列出 |
| `AGENTS.md` | 打包交付要求补上 Mac：何时执行 `bun run package:mac`、交付哪些文件 |
| `docs/index.md` | 末尾那句“macOS 尚未验收”换成当前状态，加上本计划和 Mac 说明的链接 |
| `docs/testing.md` | 代码块语言、Mac 基线、桌面专项在 Mac 上的注意事项 |
| `docs/overlay.md`、`docs/player.md`、`docs/focus.md` | 各自补 Mac 的差异：跨全屏空间、全屏空间、⌃⌥L |
| `docs/interaction.md` | 退出确认现在也覆盖 ⌘Q、Dock 退出和关机 |
| 新增 `docs/macos.md` | 在 Mac 上怎么打包和安装、钥匙串提示、通知授权、从 Windows 搬数据、与 Windows 版的已知差异；写明只验收过 Apple Silicon、只供本机使用 |
| 新增发行记录 | Mac 首个包的检查范围和结果 |

代码注释里凡是只说“on Windows”的地方（`layered-window.ts:58`、`:65`、`atomic-file.ts:5`、`overlay.ts:223`、`overlay-window.ts:74`、`app-window.ts:22`、`cookies.ts:17`），保留原意，补上 Mac 上的情况。

## 五、总验收清单

全部阶段完成后，在打包版上从头走一遍。每项都要在真实桌面上做，后台测试通过不能代替。

- [ ] 安装、首次启动、首次引导
- [ ] 扫码登录，重启后保持登录
- [ ] 同时打开 3 个直播间，弹幕、礼物、SC 正常显示
- [ ] 发送弹幕、表情、+1；中文输入法选词时回车不发送
- [ ] ⌘C / ⌘V / ⌘X / ⌘A / ⌘Z 在所有文本框里可用
- [ ] 阶段 3 对照表里的每个快捷键
- [ ] 3 路画面同时播放，切换声音、清晰度
- [ ] 聚焦模式、窗口全屏、画面全屏，以及它们的任意组合
- [ ] 小窗：拖动、缩放、全屏、关闭后画面回到栏内
- [ ] 置顶弹幕窗：拖动、缩放、锁定、解锁、带画面、盖在全屏应用上
- [ ] 画面增强两种模式
- [ ] 独轮车启动、暂停、停止；应用在后台时间隔不变
- [ ] 预约弹幕定时触发；应用在后台时准时
- [ ] 礼物和 SC 走到核对页（不必真的付款），账本悬浮窗能打开
- [ ] 有预约时 ⌘Q、⌘W、⌘R、Dock 退出都会先确认
- [ ] 开启本地记录，重启后能向上翻到历史；搜索、导出
- [ ] 设置导出、导入
- [ ] 开播提醒的系统通知，点击能回到应用
- [ ] 深色、浅色、跟随系统；系统切换外观时应用跟随
- [ ] 最小化、隐藏、切换桌面空间后回来，界面和画面完好
- [ ] 外接显示器插拔后，主窗口、小窗、置顶窗的位置合理
- [ ] 连续运行 2 小时以上，内存没有持续上涨

## 六、风险

| 风险 | 可能性 | 影响 | 对策 |
| --- | --- | --- | --- |
| 分层窗口在真实合成器下有平台差异（透明、层序、拖动区） | 中 | 高，这是画面功能的基础 | 阶段 1 最先确认，有问题先停下来分析，不带着问题往后做 |
| 置顶窗没有一种机制能同时满足跨全屏空间和不闪烁 | 中 | 中 | 阶段 5 两种方案对比；都有缺陷时把取舍交给你决定 |
| 临时签名导致每次更新都要重新授权钥匙串 | 确定 | 低，自用可以接受 | 文档写明；阶段 10.4 的自签名证书可以试 |
| 后台定时被系统推迟 | 未知 | 高，直接影响预约 SC | 阶段 7 先测量再决定 |
| Electron 45、Vite 8、TypeScript 7 都是新的大版本，Mac 上的问题可能来自上游 | 低 | 中 | 遇到无法解释的现象先查对应版本的发行说明和已知问题，不在应用层绕过 |
| 两个平台的改动互相影响 | 低 | 中 | 每个阶段结束都在 Windows 上重跑 `bun run test:all` |

## 七、真机记录

阶段 1、5、7、8 的观察结果记在这里，一行一项。

| 日期 | 阶段 | 项目 | 结果 | 现象或数据 |
| --- | --- | --- | --- | --- |
| 2026-11-23 | 0 | `bun run test` | 通过 | 类型检查 + 341 项逻辑测试 |
| 2026-11-23 | 0 | `bun run test:integration` | 通过 | 全部后台场景，95 秒 |

### 2026-11-23 移植实测

| 阶段 | 项目 | 本机结果 |
| --- | --- | --- |
| 1 | 开发启动 | 临时资料目录可启动；骨架 1.02 秒、窗口显示 1.04 秒、主界面就绪 1.49 秒。 |
| 1、4 | 原生全屏 | 移植前桌面专项在退出网页全屏时达到 45 秒超时。桌面专项改用真实可见的解码视图，等待 Cocoa 原生进出事件。三次最小化恢复、网页及窗口全屏通过；聚焦内外的全屏归属单独验证。 |
| 2、3 | 原生菜单、退出 | Mac 使用中文角色菜单；⌘, 与 ⌘R 各自只有一个入口。增加真实 Electron 退出事件的隔离回归，覆盖取消、重复退出、保留预约、确认后落盘。独轮车、支付和实际扣费分别使用本地测试数据。 |
| 5 | 另一应用的全屏空间 | 使用独立 Electron 进程建立全屏空间，从 WindowServer 获取正在显示的窗口顺序。普通置顶窗的 `isVisibleOnAllWorkspaces()` 返回真，实际列表没有它；`panel` 在全屏窗口上方。正式置顶窗和小窗改用 `panel` 后，锁定和解锁期间均在上方，Dock 图标保留。 |
| 6 | 访客进房 | 更新 ad-hoc 包后首次进房停在“连接中”。原生采样显示钥匙串读取等待，访客设备标识却已在内存中。改为异步排队加密保存；拒绝读取旧登录时，访客 Cookie 不覆盖旧文件。真实账号扫码与重启需本人操作。 |
| 7 | 后台定时、通知 | 在本机按三种窗口状态测量真实调度服务，只记录计划和模拟投递时间。结果与通知授权边界见发行记录。 |
| 8 | 画面 | 内屏 1512×982、2 倍缩放。三路和六路本地 720p H.264 均用 VideoToolbox 解码；两种增强在 Apple Metal 3 输出非黑画面。外接屏、实际触控板和系统弹窗另列。 |
| 10 | 打包 | 当前 Documents 目录的文件提供程序会附加 FinderInfo，直接在其中签名失败。临时目录签名、制成 DMG 再复制解决；挂载、安装、严格校验和 ASAR 内容检查通过。 |

数据、复测命令、尚需真机操作的项目见 [Mac 发行记录](release-0.2.6-macos.md)。
