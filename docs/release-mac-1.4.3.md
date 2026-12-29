# Kaleido 1.4.3（Mac）

2026-12-29 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.3) · [上一版 Mac 1.4.2](release-mac-1.4.2.md)

**直播导航开合更顺，弹幕时间更清楚，鼠标和键盘都更容易选中目标。**

**从 Mac 1.3.4 至 1.4.2 的正式版升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

## 下载 Mac 版

需要 macOS 13 或更高版本。在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-arm64.dmg)（116.22 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-arm64.zip)（112.54 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-x64.dmg)（123.29 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-x64.zip)（119.60 MiB） |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.4.2 以来的变化

- 右键菜单里的选项一起出现。打开后按 ↑ 可以直接选到最后一项，键盘焦点和鼠标悬停位置各自可见。
- 多行提示会根据窗口里的空间选择显示在按钮上方或下方。长文件名和路径可以换行。
- 聚焦模式下，直播导航收起到一半再打开会从当前位置继续。按 `⌘L` 直接进入输入框，按 `Esc` 立即收起。
- 普通弹幕末尾的时间更清楚，字号和行距保持不变。进房时仍然逐条显示弹幕。
- 榜单昵称显示不全时，悬停或用 Tab 键聚焦即可查看全名。「本机累计」保留金额明细。
- 缺少头像时，昵称开头的表情和组合字符可以完整显示。
- 播放器的「更多」和画面增强菜单从按钮旁展开，子菜单跟随当前选项调整方向。
- 画面弹幕的字号、不透明度和显示区域滑块更容易拖动。每条滑块上下各增加 4 像素的拖动范围，设置面板高度不变。

## 应用内更新

本版基于 `main` 的 [Windows 1.4.3](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.3)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.4.2 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。

- 应用内更新包 `Kaleido-1.4.3-code.asar.gz` 共 2,447,514 字节。
- 签名清单 `Kaleido-1.4.3-update-mac.json` 共 416 字节。

## SHA-256

~~~text
cd45de0705b5804d29a842168445d2e639b3f71b64e587a8e898612eacf617bf  Kaleido-1.4.3-code.asar.gz
0bd3b654f56fbfe6197638cf7ceb12362b81235aa5280c249819e9c755518727  Kaleido-1.4.3-update-mac.json
c39bd37beeba5c44764023e3e4bd2a357d605b0ee49cdf3f9a42de15b16b2dcf  Kaleido-1.4.3-mac-arm64.dmg
fb223b4d6c32ca15a523ceab9e9b78c5ecfd17101f3f5a786b63a1d873dbdaf1  Kaleido-1.4.3-mac-arm64.zip
9b926180eb3458f3fdbcf815d4a875349c5c05c0a325481f480f1a90b8f0cbe2  Kaleido-1.4.3-mac-x64.dmg
a0dfd0a0f222be35c5e97f3bb63e0deb4868e2c96e173d7e1bfc55569718be7b  Kaleido-1.4.3-mac-x64.zip
~~~

## 检查与边界

- 在 `9c7d0b2` 上，Apple 芯片 Mac Studio 的 `bun run test:all` 用时 545.78 秒。类型检查、1,219 项逻辑测试和 26 组后台场景通过，跳过 4 项 Windows 专用测试。Windows 签名机在同一提交执行 `bun run release check --mac`，1,223 项逻辑测试和 26 组后台场景通过，用时 578.95 秒。版本提交 `9442d96` 只改版本号和文档。
- 两台机器的 Mac 运行时指纹均为 `77ec3cb26e3761e3`。在 Mac Studio 按锁文件安装依赖并执行 `bun run package:mac`。两份 DMG 校验和只读挂载通过，四份应用均通过严格签名、架构、版本和最低系统版本 13.0 检查。两份 ZIP 的程序归档均在 Apple 芯片版 Electron 上通过启动、后台进程和退出保存检查。未在 Intel 真机运行。
- 签名机执行 `bun run package:code:mac` 和 `bun run release smoke --mac` 通过。四份完整包和程序归档传输前后的 SHA-256 一致。用 `scripts/release-code.mjs` 在本机签发实机归档后，复测启动和 `bun run release sums 1.4.3 --mac` 通过。更新包解压后共 8,181,559 字节，与四份完整包中的归档逐字节相同，SHA-256 为 `72cd4e3eff19c31af270fd895aa0e5673afa675d1754685948a854912bb265c0`。
- Mac 实机四种配色共检查 2,808 个悬停状态。后台环境没有可用的 WebGPU，只验证了画面增强不可用时能回退。未测试长时间真实直播或前台桌面交互。
- GitHub 标签 [mac-v1.4.3](https://github.com/JonasWooh/Kaleido/tree/mac-v1.4.3) 指向 `9442d96`。`bun run release verify 1.4.3 --mac` 回读六个文件，校验清单、签名和两层 SHA-256 均通过。Mac 1.4.2 可在应用内更新，其他运行时只看到发布页，1.4.3 不重复提示。另核对了两端全部 12 个附件的大小和 SHA-256。Windows 的 `v1.4.3` 保持 Latest。
- 在 Mac Studio 上用本机 Electron、1.4.2 已验签的归档和隔离资料目录模拟升级。从 GitHub 下载后，旧入口成功加载 1.4.3，两个后台进程和退出保存正常，试运行标记已清除。未安装 DMG，未从「应用程序」中的客户端实际执行更新。
