# Kaleido 1.4.2（Mac）

2026-12-29 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.2) · [上一版 Mac 1.4.1](release-mac-1.4.1.md)

**修复「进入直播间」等按钮悬停时图标和文字贴着圆角边缘的问题。**

**从 Mac 1.3.4 至 1.4.1 的正式版升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

## 下载 Mac 版

需要 macOS 13 或更高版本。在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.2/Kaleido-1.4.2-mac-arm64.dmg)（116.22 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.2/Kaleido-1.4.2-mac-arm64.zip)（112.54 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.2/Kaleido-1.4.2-mac-x64.dmg)（123.29 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.2/Kaleido-1.4.2-mac-x64.zip)（119.60 MiB） |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.4.1 以来的变化

- 调整动态卡片「进入直播间」和「展开／收起」的高亮范围，保留图标和文字两侧的留白。旁边的「在 B 站打开」位置不变。
- 修复直播间榜单中的可点击昵称、通知中的「撤销」「重试」等按钮高亮贴边的问题。

## 应用内更新

本版基于 `main` 的 [Windows 1.4.2](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.2)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.4.1 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。

- 应用内更新包 `Kaleido-1.4.2-code.asar.gz` 共 2,447,586 字节。
- 签名清单 `Kaleido-1.4.2-update-mac.json` 共 416 字节。

## SHA-256

~~~text
14b9b2038b058a6f50a292961abb47c7020f245943c7081b43aeeacb2a1c7dcc  Kaleido-1.4.2-code.asar.gz
bc8ad9abe29eef23c39590d207e70ce0ddee09e7401d438de9206d7298fc968c  Kaleido-1.4.2-update-mac.json
3d535c49dc9c643bc0d6c77932dcfa76285aebda535c25983ee075a87866d22d  Kaleido-1.4.2-mac-arm64.dmg
9d857a5eb80c272510321a4b4c1595ba2610d1278534b84485561ed98876db14  Kaleido-1.4.2-mac-arm64.zip
86ec70627737596787a247452b0156aa5b01d245e1121973199faba35844e33a  Kaleido-1.4.2-mac-x64.dmg
5f7fb858e0efd081d45d0bd68632fd83d160f10372adf8b0759a23ff4b23842b  Kaleido-1.4.2-mac-x64.zip
~~~

## 检查与边界

- Apple 芯片 Mac Studio 在 `09ab769` 执行 `bun run release check --mac`，类型检查、1,218 项逻辑测试和 26 组后台场景全部通过，用时 543.73 秒。`8cdce47` 仅同步了回看测试的单次取样修正，实机再次执行指纹检查并通过 `shift` 复测（64.18 秒）。版本提交 `f8a5478` 只更新版本号和两端文档。
- 在 Mac Studio 按锁文件安装依赖并运行 `bun run package:mac`，两份 DMG 通过校验与只读挂载，四份应用均通过严格签名、架构、版本号和最低系统版本 13.0 检查。两份 ZIP 中的程序归档均在 Apple 芯片版 Electron 上通过启动、后台进程和退出保存检查。未在 Intel 真机上运行。
- 签名机的 `bun run package:code:mac` 和 `bun run release smoke --mac` 通过。核实两台机器的运行时指纹与四份完整包传输前后的 SHA-256 一致。在本机用 `scripts/release-code.mjs` 签发实机归档，重新通过启动检查和 `bun run release sums 1.4.2 --mac`。解压后 8,180,853 字节，与四份完整包内的归档逐字节相同，SHA-256 为 `78cecca39cf4c1370023e6cdce3870e0c277d13cef9a04934d0ed556a975c8b7`。
- 四种配色下共检查 2,784 个悬停状态。用成品归档的样式在 Mac 实机离屏样本中检查深浅主题和 100%、125%、150% 三档缩放，「进入直播间」左右各留 6 CSS 像素，高度 26 CSS 像素。后台环境没有可用的 WebGPU，仅检查了增强不可用时回退。未测试长时间真实直播或前台桌面交互。
- GitHub 标签 [mac-v1.4.2](https://github.com/JonasWooh/Kaleido/tree/mac-v1.4.2) 指向 `f8a5478`。`bun run release verify 1.4.2 --mac` 回读六个文件，校验清单、签名和两层 SHA-256 均通过。1.4.1 可在应用内更新，其他运行时只看到发布页，1.4.2 不重复提示。Windows 的 `v1.4.2` 保持 Latest。
- 在 Mac Studio 上用本机 Electron、1.4.1 已验签的归档和隔离资料目录模拟升级。旧入口从 GitHub 下载并加载 1.4.2，两个后台进程和退出保存正常，试运行标记已清除。未安装 DMG，未从「应用程序」里的客户端实际执行更新。
