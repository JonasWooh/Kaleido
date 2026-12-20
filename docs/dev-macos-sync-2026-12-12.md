# macOS 同步记录（2026-12-12）

`macos-port` 上一次合入 Windows `main` 是 2026-11-27 的聊天列表修复（`5e3f8db`，当时版本 0.2.6）。此后 `main` 走到 1.2.4（`06cbd32`），多了 111 个提交。这次把它们全部合入，并把其中和系统有关的部分按 macOS 的做法处理。实机为 Apple Silicon、macOS 15.7.7，Bun 1.3.14、Electron 45.0.0。

移植本身的背景见 [macOS 移植记录](dev-macos-port-2026-11-27.md)，上一次合并见 [macOS 播放性能复测](dev-macos-performance-2026-11-27.md)。

## 合入了什么

| 范围 | `main` 上的变化 | 在 Mac 上 |
| --- | --- | --- |
| 应用身份 | 更名 Kaleido、新图标、数据目录改名并自动迁移 | 菜单栏和 Dock 用新名字；图标按 macOS 的图标网格重画；数据目录迁移同样生效；钥匙串条目随之改名，见下文 |
| 直播画面 | 只有 HLS 或 H.265 的房间可播；只有声音的 FLV 自动换 HLS；清晰度按画面高度命名；画面弹幕；播放诊断；流中断后自行恢复 | 共用实现。解码能力在运行时询问浏览器内核，不按系统写死 |
| 超分与补帧 | 超分菜单分两级、按住对比、逐级降档；补帧 ×2（实验） | 共用实现，走 WebGPU（Mac 上是 Metal） |
| 录像 | 手动或开播自动录像、画质与分段、等待开播、剩余空间检查、FLV 时长与关键帧索引 | 共用实现；默认存到 `~/Movies/Kaleido`；录像期间不让 Mac 因无人操作而睡眠，见下文 |
| 记录与存储 | 磁盘占用、缓存上限与清理、记录文件夹可改、保留期限、压缩记录文件、断盘时暂存并回并 | 共用实现。选文件夹的对话框带「新建文件夹」 |
| 弹幕与互动 | 直播发现、房间条关闭与排序、常用语、高能时刻、高亮提醒、搜索定位、进房显示最近弹幕、抽奖弹幕过滤 | 共用实现；界面上的按键名按平台显示 |
| 付款 | 每个账号先同意风险才启用礼物和 SC、礼物款式、SC 自定义金额、充电表情、SC 倒计时按 B 站时钟 | 共用实现 |
| 更新 | 检查新版本；只改了应用自身代码的版本在应用内下载更新（签名的代码包） | 指纹和清单按平台分开，见下文 |
| 诊断 | 主进程的警告和错误写进数据目录的 `logs` | 共用实现 |
| 不在前台时保持全速 | 让进程退出 Windows 的电源节流 | 只在 Windows 显示和生效，Mac 上没有这个开关 |
| 内部测试版 | `bun run package:internal` | 只打 Windows 包，没有移植 |

## 合并

`git merge origin/main` 有 17 个文件冲突、23 处，合并提交为 `598258d`，两边的历史都保留。

- **界面文案**（`App`、`JoinForm`、`MonitorWall`、`OverlayApp`、`SettingsDialog`、`onboarding.ts`）：`main` 重写了这些句子，移植分支在同一位置把按键名换成了按平台取值的 `keyLabel(...)`。一律取 `main` 的新句子，再把其中的 `Ctrl+L`、`Alt+W`、`Alt+D`、`Ctrl+R` 等换回 `keyLabel`。「使用说明」新增的「本地记录」「录像」两条没有按键名，原样保留。
- **`package.json`**：脚本、名称和 Windows 打包设置取 `main` 的，保留 `mac` 一节和 `package:mac`。测试入口跟随 `main` 改为 `node tests/run-tests.cjs`。
- **`src/main/index.ts`**：`main` 新增的诊断日志、启动入口信息和各项服务全部保留；Mac 的应用菜单、Dock 激活时恢复窗口继续生效。
- **测试夹具**（`tests/integration.cjs`、`player-integration.cjs`、`research/video-in-dom.cjs`、`e5.cjs`）：`main` 新加了 `KALEIDO_TEST_GPU`、把 E3 窗口放到桌面之外、E5 的诊断与画面弹幕步骤；Mac 保留桌面场景的 GPU、前台窗口和等待原生全屏事件。
- **文档**（`README.md`、`docs/focus.md`、`overlay.md`、`testing.md`）：取 `main` 的新内容，保留两个平台的按键和路径。

合并后只有一项逻辑测试失败，原因和合并无关，是文件系统的差别：`bun test` 让所有测试文件共用一个进程，`electron` 的替身模块导出哪些名字由先加载的那个文件决定。NTFS 按字母序先加载 `ipc-handler.test.ts`（带 `ipcMain`），APFS 上先加载的是 `player-dom.test.ts`（不带），后者之后再补不进这个名字。现在两个文件的替身列出同一组名字，顺序不再有影响。

后台集成场景里另有两处在 Mac 上才出现的失败，都在「菜单和面板放不放得下」（`fit`）这一项，都是度量的差别，界面本身没有问题。

- **下拉框的箭头宽度。** 检查认定下拉框的内容区有 20 px 是箭头，这是 Windows 主题下的数。Mac 主题留得更少，于是按自身内容定宽的「保留期限」下拉框被算成差 4 px。现在这个宽度改为实测：在原下拉框旁放一个样式相同、只有一个已知选项、不限宽度的副本，它的内容区减去文字宽度就是箭头占的部分（[fit.cjs](../tests/support/fit.cjs)）。
- **480 px 窗口里的表情面板。** 480 px 比应用允许的最窄窗口（720）还窄，直播间那一栏本身就比窗口宽，挂在栏里的表情面板自然也超出，在 Mac 上超出 3 px。原来的检查对同样处境的付款按钮已经跳过；现在表情面板在「所在的栏本身超出窗口」时只检查面板内部，不再计「超出窗口」这一条。栏有没有超出取决于各系统窗口边框占掉的几个像素。

## Mac 上的不同做法

### 1. 应用内更新：指纹和清单按平台分开

Windows 的做法是：安装包里留一个很小的启动入口，发布时把应用自身的代码打成一个签名的代码包，已安装的版本下载后由启动入口换上。能不能换，看「底层指纹」（Electron 版本、启动入口的源文件、打包设置、图标）是否相同。

直接搬到 Mac 会有两个问题。

- **指纹把两个平台绑在一起。** 原来的指纹读整个 `package.json` 的 `build`。这个分支的 `build` 多了 `mac` 一节，算出来是 `3c213149da800dd9`，而已发布的 1.2.4 清单里是 `1fbf3672e33a8194`。也就是说，这个分支一旦并回 `main`，所有 Windows 用户都要重新下载安装一次，原因只是仓库里多了 Mac 的打包设置。
- **Mac 会收到只为 Windows 做的代码包。** 代码包本身是 JavaScript 和资源，不分系统，但 `main` 上发布的包里没有 Mac 的菜单、按键和窗口处理。指纹若相同，Mac 就会把它换上，等于退回到没移植的状态。

现在的做法：

（2026-12-13 起，下面第 2、3、4 条和「现状和边界」由 [Mac 发布线](dev-macos-release-line-2026-12-13.md) 取代：这个分支不并回 `main`，Mac 不读 Windows 的发布，每条发布线有自己的代码包和清单，`release-code.mjs` 一次只为一个平台签名。第 1 条和最后一条仍然有效。）

- **每个平台一个指纹**（[runtime-id.mts](../scripts/runtime-id.mts)）。Windows 的指纹不读 `mac`、`dmg` 两节，四个字段和顺序与原来完全一样，在这个分支上算出来仍是 `1fbf3672e33a8194`，和已发布的 1.2.4 一致。Mac 的指纹不读 `win`、`nsis`、`portable`，改读 `build/icon.icns` 和 `build/entitlements.mac.plist`，并写明平台，所以两个指纹不会相同。改 Mac 的打包设置不影响 Windows 用户，反过来也一样。
- **一个代码包，每个平台一份签名清单。** 清单很小（几百字节），内容是版本、指纹和代码包的大小与 SHA-256。Windows 继续读 `Kaleido-<版本>-update.json`，Mac 读 `Kaleido-<版本>-update-mac.json`（[update-check.ts](../src/main/update-check.ts) 的 `platformManifestName`）。两份清单指向同一个 `Kaleido-<版本>-code.asar.gz`。
- **没有 Mac 清单的发布，在 Mac 上只是一个链接。** `main` 现有的发布都只有 Windows 清单，Mac 不会去读它，也就不会换上那些代码包。这一点由清单是否存在决定，不靠指纹碰巧不同。
- **指纹的输入都是仓库里的文件**，所以任何一台机器都能算出两个平台的指纹。发布者在 Windows 上用 `bun scripts/release-code.mjs --platforms=win32,darwin` 就能为同一个代码包签出两份清单，不需要把签名私钥放到第二台机器上。不带这个选项时只写 Windows 清单，和原来一样。
- **启动入口没有改动。** `boot.ts`、`code-bundle.ts`、`user-data.ts`、`update-key.ts` 四个文件属于指纹，改一个字 Windows 指纹就变。Mac 需要的差别全部放在它们之外（构建时写入哪个指纹、检查时读哪份清单、发布脚本）。

现状和边界（2026-12-13 起由 [Mac 发布线](dev-macos-release-line-2026-12-13.md) 取代：Mac 不再等并回 `main`，改从这个分支用 `mac-v<版本>` 单独发布，一个发布只带 Mac 自己的代码包和清单）：

- Mac 的应用内更新要等发布从含有 Mac 代码的分支构建、并带上 Mac 清单之后才会生效，也就是这个分支并回 `main` 之后。在那之前，Mac 上「检查更新」能看到新版本，给出发布页链接，并说明这个版本不能在这台 Mac 上直接更新。
- 带 `darwin` 的清单是发布者对「这个代码包在 Mac 上能用」的保证，所以它不是默认值。发布前应在 Mac 上跑过 `bun run test:all`。
- `bun run package:code:mac` 可以在 Mac 上从本机构建取代码包并签 Mac 清单，需要签名私钥在这台机器上。本机没有私钥，这条路径只走到了「找不到私钥」的报错，见「验证」。
- 更新的下载、校验、试运行和回退逻辑没有改动，Mac 走同一份代码。打包后的 Mac 应用里实际下载并切换一次，还没有做过。

### 2. 录像期间不让 Mac 睡眠

录像不需要打开画面，也没有声音，这正是 macOS 会收起来的那种应用：没人操作时，电脑几分钟后睡眠（用电池时更快），直播流的连接随之中断；窗口隐藏又不出声的应用，在那之前还会被 App Nap 放慢。播放带声音的画面本身会让系统保持唤醒，只录像不会。

[recording-awake.ts](../src/main/recording-awake.ts) 在至少有一个录像正在保存时，通过 Electron 的 `powerSaveBlocker`（`prevent-app-suspension`）持有系统的防空闲睡眠声明，最后一个录像结束就释放。按 Apple 对 App Nap 的说明，持有电源声明的应用不会被收起；这一点这里没有单独测量。

- 屏幕仍可熄灭；合上屏幕或手动睡眠仍会中断录像。
- 只是在等待开播的房间不持有声明。等待可能持续几天，要不要为此保持唤醒应由系统的电源设置决定。「设置 → 直播画面 → 录像」在 Mac 上有一行说明。
- 只在 macOS 生效。Windows 上的行为和原来一样。同样的问题在 Windows 上也可能存在（只录像、不播放时电脑进入睡眠），这里没有改，留给 Windows 一侧判断。

### 3. 图标按 macOS 的图标网格绘制

新图标是一块几乎铺满画布的粉色圆角方块（512 的画布上宽 488）。Windows 的图标这样画是对的。macOS 系统自带的图标是 1024 画布上宽 824 的圆角方块，四周留空；铺满画布的图标在 Dock 和访达里会比旁边的大一圈。

[render.cjs](../build/logo/render.cjs) 加了 `--icns`（`bun run icons:mac`）：同一个标志按 824∶1024 的比例居中绘制，直接写出 `.icns`（16 到 1024 像素共 10 个条目），不依赖只有 Mac 才有的 `iconutil`，所以在 Windows 上也能重新生成。生成后用系统的 `iconutil` 读回，10 个尺寸齐全。

`bun run icons` 的行为没有变，仍然不写 `.icns`：`build/icon.ico` 属于 Windows 指纹，换一台机器重新栅格化可能有细微差别，所以 Mac 上只生成自己的那个文件。改了 `logo.cjs` 之后两条命令都要跑。

### 4. 菜单栏

应用菜单改名为 Kaleido，并加了「关于 Kaleido」和「检查更新…」，都打开「设置 → 关于」。Mac 用户习惯在应用菜单里找这两项；系统自带的「关于」面板只会显示 Electron 的版权信息。两项都不带快捷键，检查更新仍然只在用户点按钮时向 GitHub 查询。有引导或设置写入进行中时，这个请求和 `⌘,` 一样不生效。

### 5. 数据目录和登录

- 第一次启动会把 `~/Library/Application Support/laplace-chat-local` 整体改名为 `Kaleido`，和 Windows 上的做法一样（同一个卷上的一次改名，记录、账本和设置都不动）。
- **登录需要重新扫码一次。** Windows 的加密密钥在数据目录里，跟着目录一起走。macOS 的密钥在钥匙串里，条目名由应用名决定：原来是「LapChat Nexus Safe Storage」，更名后应用去找「Kaleido Safe Storage」，找不到就新建。旧的 `session.bin` 解不开，应用会提示「本地登录信息无法读取，请重新登录」，原文件不删除，其余数据不受影响。
- 没有做自动迁移。把旧密钥搬过去需要读出钥匙串里的密码（系统会弹出授权），或者让另一个进程用旧名字解密后把明文交回来，两种做法都要为一次性的迁移长期保留一段处理密钥的代码。Mac 版此前只有本机测试包，受影响的只有装过旧版的机器。旧条目可以在「钥匙串访问」里手动删除。

### 6. 其余和系统有关的地方

- **不在前台时保持全速**：这是针对 Windows 11 把后台进程放到能效核的做法，实现是调用 PowerShell 设置进程属性。Mac 上没有这个开关，主进程一侧也不执行。Mac 上对应的机制是 App Nap，目前只在录像时处理（见第 2 点）；播放时窗口隐藏的长时间表现仍是[移植记录](dev-macos-port-2026-11-27.md#待验证)里的待验证项。
- **关于页**：Mac 上说明安装包未公证、首次打开要在「系统设置 → 隐私与安全性」里选「仍要打开」；Windows 上的文字不变。（合入 1.2.7 时改短；更新的文字从那时起两边相同。）
- **重新加载界面时的全屏**（2026-12-19）：`main` 在页面被替换时退出窗口全屏，因为新页面回到房间栏，那里没有退出入口。Mac 的窗口还能用绿色按钮（或系统的全屏快捷键）进入全屏，出口一直在，重载时不该把它退掉。主进程记下「这次全屏是不是页面要的」（`window:fullscreen` 请求进入时记上，窗口离开全屏时清掉），页面被替换时只退出页面要的那一种。`tests/app-lifecycle.test.ts` 检查两种情况；没有在真实窗口里进系统全屏试过。
- **H.265**：`MediaSource.isTypeSupported` 在运行时回答，Mac 上由系统的 VideoToolbox 解码，不需要像 Windows 那样另装扩展。实机播放 H.265 房间还没有验证。

## 需要在 Windows 复测的共享入口

（2026-12-13 起这个分支不并回 `main`，见 [Mac 发布线](dev-macos-release-line-2026-12-13.md)，下表不再是一份待办。其中仍然要守住的只有 Windows 指纹不变，由 `tests/runtime-id.test.ts` 检查；`release-code.mjs` 那一行说的 `--platforms` 选项已经换成一次一个平台的 `--platform`。）

这次为 Mac 改动的共享文件如下。并回 `main` 之前在 Windows 上跑 `bun run test:all`，并核对指纹。

| 文件 | 复测内容 |
| --- | --- |
| `scripts/runtime-id.mts`、`electron.vite.config.ts` | `bun -e "import { runtimeId } from './scripts/runtime-id.mts'; console.log(runtimeId(process.cwd()))"` 仍输出 `1fbf3672e33a8194`（和最近一个发布的清单一致） |
| `scripts/release-code.mjs` | 不带选项时只生成 `Kaleido-<版本>-update.json`，内容和原来一样；`--platforms=win32,darwin` 多生成一份 Mac 清单 |
| `src/main/update-check.ts`、`update-install.ts`、`index.ts` | Windows 仍读 `-update.json`，检查、下载和重启后切换照常 |
| `src/main/app-menu.ts`、`index.ts` | Windows 仍然没有菜单 |
| `src/main/recording-awake.ts`、`index.ts` | Windows 上不调用 `powerSaveBlocker`，录像照常 |
| `src/renderer/src/SettingsAbout.tsx`、`RecorderSettings.tsx`、`App.tsx` | Windows 上的文字不变，没有多出 Mac 的说明 |
| `build/logo/render.cjs` | `bun run icons` 输出的四个文件和原来一样，不写 `.icns` |
| `tests/player-dom.test.ts`、合并过的测试夹具 | `bun run test` 通过；后台与桌面场景照常 |
| `tests/support/fit.cjs`、`tests/text-fit-integration.cjs`、`tests/integration/egg.cjs` | `bun run test:integration -- --suite=fit,egg` 通过。下拉框箭头宽度在 Windows 上实测应接近原来写死的 20 px；若偏大，原先勉强放得下的下拉框会被报出来 |

没有改动的：`src/main/boot.ts`、`code-bundle.ts`、`user-data.ts`、`update-key.ts`、`build/icon.ico`，以及 `package.json` 里 `win`、`nsis`、`portable` 三节。

## 验证

本机证据在 `test-results/macos-port/sync-2026-12-12/`（不进仓库）。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `bun run test:all` | 通过，250.17 秒：类型检查、664 项逻辑测试、19 个后台集成场景（含这次随 `main` 新增的 `hls`、`nopicture`、`stall`、`retry`、`fit`、`egg`、`payment`） | `test-all.log`、`latest.json`、`integration.json` |
| `hls`、`nopicture` | fMP4 HLS 在页面里解码出画面；只有声音的 FLV 被拒一次后同画质改走 HLS，没有 HLS 时只出声并说明 | `test-all.log` |
| `bun run build` | 通过。写进启动入口的指纹是 Mac 的 `77ec3cb26e3761e3` | `production-build.log` |
| Windows 指纹 | 这个分支上算出 `1fbf3672e33a8194`，与从 GitHub 下载的 `v1.2.4` 清单里的 `runtime` 相同；拆分前同一命令算出的是 `3c213149da800dd9` | 命令见上表 |
| 发布脚本 | 在临时副本里用一次性密钥跑通：默认只写 Windows 清单；`--platforms=win32,darwin` 写出两份，各带自己平台的指纹，都指向同一个代码包，并通过应用自己的验签和 SHA-256 核对；`--platforms=linux` 被拒绝 | `release-code-e2e.log` |
| `bun run package:code:mac` | 构建出未签名的 Mac 应用、找到并读出其中的代码包，在「找不到签名私钥」处停下，符合预期（私钥不在这台机器上） | `package-code-mac.log` |
| 录像时保持唤醒 | 无窗口的 Electron 探针调用同一个模块：开始录像前没有声明，录像中 `pmset -g assertions` 列出本进程的 `NoIdleSleepAssertion`，结束后消失 | `recording-awake-assertions.json` |
| 图标 | `bun run icons:mac` 写出的 `.icns` 被系统的 `iconutil` 读回 10 个尺寸（16 到 1024 像素） | 见上文第 3 点 |
| `bun run test:desktop` | 第二次通过，36.92 秒：主窗口桌面检查 8.44 秒（三次最小化恢复、原生与文档全屏、草稿与连接保留），E6 27.46 秒。第一次在 `tests/integration/desktop.cjs` 的「native desktop window focused」处超时：夹具先前已取得焦点，到这一步时焦点不在测试窗口上，而这一步只调用 `win.focus()`，别的应用在前台时拿不回焦点。原因是使用者当时正在用这台电脑：测试没有等使用者准备好就启动，夺走了前台，使用者继续操作时焦点回到了别的应用。没有改代码，原样重跑通过 | `test-desktop.log`、`desktop-latest.json`、`test-desktop-run1-focus-timeout.log` |

合并后第一次 `test:all` 的失败（`ipc-handler` 逻辑测试、`egg` 里关于页的文字、`fit` 的两处度量）都已按前文处理，修正前的输出留在 `test-all-before-fit-fix.log`。

没有做的：

- 没有生成新的 DMG 和 ZIP。`dist/` 里现有的仍是 0.2.6 的旧包。
- 没有用开发模式启动过应用：那会把本机真实的 `laplace-chat-local` 改名并让登录失效，应由使用者自己决定何时进行。

## 待验证

- 打包后的 Mac 应用：从 DMG 安装后启动、数据目录迁移、应用内更新的下载和切换。
- 真实直播：H.265 和只有 HLS 的房间、超分与补帧在 Metal 上的帧时间、长时间录像、合盖与睡眠前后的录像文件。
- `powerSaveBlocker` 的效果：用 `pmset -g assertions` 确认录像期间有 Kaleido 的声明、结束后消失。
- 桌面场景只能在没有人使用这台电脑时跑：它会夺走前台约 40 秒，期间使用者的操作会让它在聚焦处超时（见验证表）。启动前要等使用者明确说可以开始，重跑也一样。
- [移植记录](dev-macos-port-2026-11-27.md#待验证)里原有的待验证项仍然有效。

## 本地执行

```sh
bun install --frozen-lockfile
bun run dev                 # 第一次启动会把 laplace-chat-local 改名为 Kaleido，并需要重新登录
bun run typecheck
bun run test
bun run test:all
caffeinate -di bun run test:desktop   # 会在前台显示窗口
bun run icons:mac           # 改了 logo.cjs 之后
bun run package:mac         # dist/Kaleido-<版本>-mac-<架构>.dmg 和 .zip
```
