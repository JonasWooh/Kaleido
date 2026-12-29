# Kaleido 1.4.1（Mac）

2026-12-29 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.1) · [上一版 Mac 1.4.0](release-mac-1.4.0.md)

**新弹幕到来时，屏幕上的消息一起平滑上移。连续上翻长弹幕时，正在读的那一行更稳了。**

**从 Mac 1.3.4 至 1.4.0 的正式版升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

## 下载 Mac 版

需要 macOS 13 或更高版本。在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.1/Kaleido-1.4.1-mac-x64.zip) |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.4.0 以来的变化

- 跟随最新消息时，连续到达的弹幕从当前画面接着上移。只移动可见区域和上沿附近的消息组。
- 某一栏最近一秒收到超过 10 条消息，或一批收到超过 8 条可见消息时，该栏直接显示新消息，其他房间照常。开启系统「减少动态效果」后也会跳过上移。
- 上翻时立即停止动效，保留阅读位置。修复普通分栏和聚焦模式下连续翻过多组换行弹幕时，列表可能突然跳过多行的问题。
- 修复鼠标停在用户名上、弹幕从指针下滑过时偶尔出现重复提示的问题。

## 应用内更新

本版基于 `main` 的 [Windows 1.4.1](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.1)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.4.0 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。
