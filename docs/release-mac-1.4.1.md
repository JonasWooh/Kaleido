# Kaleido 1.4.1（Mac）

2026-12-29 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.1) · [上一版 Mac 1.4.0](release-mac-1.4.0.md)

**新弹幕到来时，屏幕上的消息一起平滑上移。连续上翻长弹幕时，正在读的那一行更稳了。**

**从 Mac 1.3.4 至 1.4.0 的正式版升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

## 下载 Mac 版

需要 macOS 13 或更高版本。在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-arm64.dmg)（116.22 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-arm64.zip)（112.54 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-x64.dmg)（123.29 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-x64.zip)（119.60 MiB） |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.4.0 以来的变化

- 跟随最新消息时，连续到达的弹幕从当前画面接着上移。只移动可见区域和上沿附近的消息组。
- 某一栏最近一秒收到超过 10 条消息，或一批收到超过 8 条可见消息时，该栏直接显示新消息，其他房间照常。开启系统「减少动态效果」后也会跳过上移。
- 上翻时立即停止动效，保留阅读位置。修复普通分栏和聚焦模式下连续翻过多组换行弹幕时，列表可能突然跳过多行的问题。
- 修复鼠标停在用户名上、弹幕从指针下滑过时偶尔出现重复提示的问题。

## 应用内更新

本版基于 `main` 的 [Windows 1.4.1](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.1)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.4.0 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。

- 应用内更新包 `Kaleido-1.4.1-code.asar.gz` 共 2,447,520 字节。
- 签名清单 `Kaleido-1.4.1-update-mac.json` 共 416 字节。

## SHA-256

~~~text
d43ac616e243b4b3327814bfac6a9f74861b8887935ff50332c1a380a83a8475  Kaleido-1.4.1-code.asar.gz
baa2b0f3f74cae5cd6afb961f97de695d6ece79e3d295d333128f9aae7ad66eb  Kaleido-1.4.1-update-mac.json
05eb38a64a4a100b5d001ad810196e05f9f44b6476dcee6db3417da1bd982b17  Kaleido-1.4.1-mac-arm64.dmg
d82dd3ac89ca566b6c88329db2d9fb1bf7d25bf907f0b453deb602a2ef565aa4  Kaleido-1.4.1-mac-arm64.zip
12dd8034609060151b3bfa673441d886f4588df869fdd5b497e9450b81ef574f  Kaleido-1.4.1-mac-x64.dmg
c54e4a7f989260340b67915e0bb1467af1ed19060c5d8f400c5d0a5c1440c574  Kaleido-1.4.1-mac-x64.zip
~~~

## 检查与边界

- Apple 芯片 Mac Studio 在 `87c24b8` 按锁文件安装依赖后运行 `bun run release check --mac`。类型检查、1,217 项逻辑测试和 26 组后台集成测试全部通过，耗时 547.26 秒。随后同步到 `0c1f0a5`，唯一变化是将历史阅读测试中的上移判断限定到位移关键帧，排除换色过渡。实机复跑该组通过，用时 25.88 秒。版本提交 `a2de01c` 相对该提交仅变更版本号和两端文档。
- 上翻回归使用 200 条长短混排的弹幕，先上翻 18 像素，再连续 12 次每次 400 像素，每步累计误差都小于 2 像素。测试使用模拟输入。没有验证物理触控板手势、长时间真实直播和前台桌面交互。后台环境没有可用的 WebGPU，仅检查了画面增强不可用时的回退。
- 在 Mac Studio 运行 `bun run package:mac`。两个 DMG 均通过校验并只读挂载。四份应用都通过严格签名、架构、版本号和最低系统版本 13.0 检查。两份 ZIP 的程序归档分别在 Apple 芯片版 Electron 中通过启动、后台进程及退出保存检查，未在 Intel 真机运行。
- 本机执行 `bun run package:code:mac` 和 `bun run release smoke --mac` 通过。核对实机与签名机的运行时指纹一致，四个完整包传输前后 SHA-256 相同。最终用 `scripts/release-code.mjs` 在本机签发完整包内的程序归档，再次通过启动和 `bun run release sums 1.4.1 --mac` 检查。解压后 8,180,634 字节，与四个完整包内的归档逐字节一致，SHA-256 为 `658a456912bf8199a333cb0960ed76614cae01a6c46fab2409250c4fa1dfac5e`。
- GitHub 标签 [mac-v1.4.1](https://github.com/JonasWooh/Kaleido/tree/mac-v1.4.1) 指向 `a2de01c`。运行 `bun run release verify 1.4.1 --mac` 回读六份产物，校验清单、签名和两层 SHA-256 全部通过。Windows 的 `v1.4.1` 仍为 Latest。Mac 1.4.0 可在应用内更新，其他运行时只看到发布页，1.4.1 不重复提示。
- Mac Studio 上另用 1.4.0 的已签名程序归档、独立资料目录和本地 Electron 模拟已安装应用，从 GitHub 正式地址下载更新。旧入口成功加载 1.4.1，两个后台进程和退出保存正常，试运行标记已清除。未实际安装 DMG，未从「应用程序」中的客户端执行更新。
