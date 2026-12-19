# Kaleido 1.3.4（Mac）

2026-12-19 从 `macos-port` 上的版本提交 `97719be` 发布第一个 Mac 版，见 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.4)。标签 `mac-v1.3.4`，不占 GitHub 的「最新发布」。代码基于 `main` 的 [1.3.4](release-1.3.4.md)。之前没有 Mac 发布。

**Kaleido 第一次发布 Mac 版：Apple 芯片和 Intel 各有 DMG 和 ZIP，装过一次后在应用内更新。**

**直接下载 Mac 版**

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.4/Kaleido-1.3.4-mac-arm64.dmg)（116.19 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.4/Kaleido-1.3.4-mac-arm64.zip)（112.52 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.4/Kaleido-1.3.4-mac-x64.dmg)（123.25 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.4/Kaleido-1.3.4-mac-x64.zip)（119.57 MiB） |

- **首次使用**　打开 DMG，把 Kaleido 拖进「应用程序」；或解压 ZIP 后运行 `Kaleido.app`。需要 macOS 13 及以上。
- **首次打开**　安装包是 ad-hoc 签名、未公证，要到「系统设置 → 隐私与安全性」选「仍要打开」。
- **以后的更新**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。Mac 只向 GitHub 检查更新。
- **用过更名前的版本（LapChat Nexus）**　数据自动搬过来，要重新扫码登录一次。

## 和 Windows 1.3.4 的不同

功能和 Windows 版相同，除了两项：

- 没有「不在前台时保持全速」：它只针对 Windows 的电源节流。
- 没有国内镜像：镜像只存 Windows 的发布。

Mac 上的做法：

- 菜单栏有「关于 Kaleido」和「检查更新」，快捷键用 `⌘` 和 `⌥`，界面里的按键名跟着显示。
- 录像时不让 Mac 睡眠。
- 图标按 macOS 的图标网格画。
- 登录信息用当前用户的钥匙串加密。
- 数据在 `~/Library/Application Support/Kaleido/`，录像在「影片」下的 `Kaleido` 文件夹。

## 针对 Mac 的性能调整

- **画面交给系统图层**　去掉两处常驻的背景模糊后，Chromium 不再自己重画整个窗口。4 路 1280×720 画面、多栏视图、2 倍缩放的外接屏上，应用的显卡用时从约 50 毫秒／秒降到 12 至 15 毫秒／秒，帧率和丢帧没有变化。
- **主窗口完全被盖住时进入不可见状态**　被别的窗口整个盖住、在另一个桌面空间、`⌘H` 隐藏、显示器睡眠或锁屏时，页面进入和最小化一样的状态。4 路画面、每栏每秒 40 条弹幕时，显卡用时从约 30 毫秒／秒降到约 20 毫秒／秒；测量时是把系统的通知发给窗口，窗口没有真的被盖住。

方法和原始数字见 [Mac 专项性能优化](dev-macos-performance-2026-12-18.md)。

## 产物与运行

- Apple 芯片：`Kaleido-1.3.4-mac-arm64.dmg`（121,830,938 字节）和 `Kaleido-1.3.4-mac-arm64.zip`（117,981,166 字节）。
- Intel：`Kaleido-1.3.4-mac-x64.dmg`（129,236,545 字节）和 `Kaleido-1.3.4-mac-x64.zip`（125,376,349 字节）。
- 应用内更新使用 `Kaleido-1.3.4-code.asar.gz`（2.31 MiB，2,417,801 字节）和签名清单 `Kaleido-1.3.4-update-mac.json`（416 字节）。四份完整包与应用内更新包含同一份程序。
- Mac 的底层指纹为 `77ec3cb26e3761e3`。以后的 Mac 发布只要指纹相同，这一版就能在应用内更新到它。
- 安装包是 ad-hoc 签名、带 hardened runtime、未公证，最低 macOS 13.0。

## SHA-256

~~~text
06db899f13245efb51676a2f3fc411e1811292bbf7680fdcf9afb9d94659f081  Kaleido-1.3.4-code.asar.gz
4df195e5d60ffa01e0197a858f09f3dc3068fb4990c77c779e31c5f73715c330  Kaleido-1.3.4-update-mac.json
859010e9ab542f1c8c60d4ed4e82acfc97435f5e5953be090492c050e5fe6c70  Kaleido-1.3.4-mac-arm64.dmg
25326076ae22665bb4367d9b1d07e5cf9f9df2ba536f69b10e7a143ea8480861  Kaleido-1.3.4-mac-arm64.zip
bf31939b4aa01af18e64cb4f8fec0f958f46a1bc59a5a2e8670a14dabd9f8175  Kaleido-1.3.4-mac-x64.dmg
2e996fed29acc5e84c16ada1fed14c57e302e08d26152981cdf77aa8c3a45b5e  Kaleido-1.3.4-mac-x64.zip
~~~

## 检查与边界

- `bun run test:all` 在 `3aacf0e`（版本提交之前的最后一个代码提交，版本提交只改 README 和发行记录）上通过，在 Mac 上运行：类型检查、1158 项逻辑测试和全部 26 个后台集成场景，合计 460.11 秒。付款使用模拟账号和订单。
- 这次运行里，测试用的 Electron 不使用真实的音频输出设备（`--disable-audio-output`，经 `KALEIDO_TEST_ELECTRON` 传入）。当时系统默认输出是蓝牙音箱，`player` 场景在「刷新连接后栏里的画面在动」处连续 4 次失败，读到的两帧相同；不接真实设备时同一场景通过。蓝牙输出下刷新连接后画面是否会短暂停住，没有在真实应用里看过。
- Mac 指纹是 `77ec3cb26e3761e3`，在这台 Mac 上算出，`bun install --frozen-lockfile` 前后相同，和 [Mac 发布线](dev-macos-release-line-2026-12-13.md) 里在 Windows 上算出的相同。发布后钉进了 `tests/runtime-id.test.ts`（`RELEASED_MAC_RUNTIME`）。
- 这次签名、打包和发布都在同一台 Mac 上做。签名私钥由用户拷到这台 Mac，放在仓库外，和 `src/main/update-key.ts` 的公钥配对（只核对，未打印）。Mac 和 Windows 用同一把私钥，两条发布线靠标签、清单名和指纹分开。
- `bun run release version --mac` 通过。`bun run release check --mac --no-tests` 在版本提交上通过：工作区干净、已推送，还没有 Mac 发布，要发完整包。这台 Mac 上重写历史前留下的本地标签 `v0.2.5` 和远端不同，拉取标签被拒绝；旧标签另存为 `backup/v0.2.5-pre-rewrite` 后与远端对齐。
- `bun run package:mac` 在版本提交 `97719be` 上打出四份完整包。两个架构的应用都通过 `codesign --verify --deep --strict`，版本为 1.3.4；包里的 `app.asar` 两个架构相同（SHA-256 `dab8bc6e…`），里面写的是这个指纹。
- `bun run package:code:mac` 生成代码包和清单。清单用源码里的公钥验证通过；代码包解开后的档案和完整包里的 `app.asar` 逐字节相同。
- `bun run release smoke --mac` 通过两次，一次用完整包里的 `app.asar`，一次用代码包：用同版本 Electron 和临时数据目录启动，页面在内容安全策略下加载，两个后台进程可用，退出时保存设置。
- `bun run release sums 1.3.4 --mac`：四份完整包都在 `dist/mac/`。按它给出的命令发布，带 `--latest=false`，标签 `mac-v1.3.4` 指向 `97719be`。
- `bun run release verify 1.3.4 --mac` 通过：`releases/latest` 仍是 Windows 的 `v1.3.5`，Windows 版看到的也是它；上传的六个文件与校验文件和 `dist/mac/` 一致。比这一版旧、指纹相同的安装得到「可在应用内更新」（2,417,801 字节），指纹不同的只得到发布页，已是 1.3.4 的查不到新版本。按 0.0.0 下载用时 0.93 秒，签名和两层 SHA-256 通过，启动时选中 1.3.4（档案 8,094,880 字节）。
- **没有从 DMG 安装，也没有在真实桌面上打开过打包后的应用。** 首次打开时系统的拦截提示没有看过。
- `bun run test:desktop`（会显示窗口）没有运行。切换桌面空间、锁屏后回来的表现没有人工看过。测试环境没有可用的 WebGPU 显卡，超分和补帧只验证了不可用时回退到原画。
- 打包后的 Mac 应用在应用内实际更新一次，要等下一个 Mac 版本发布才能做。
