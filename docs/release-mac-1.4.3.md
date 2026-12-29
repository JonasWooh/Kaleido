# Kaleido 1.4.3（Mac）

2026-12-29 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.3) · [上一版 Mac 1.4.2](release-mac-1.4.2.md)

**直播导航开合更顺，弹幕时间更清楚，鼠标和键盘都更容易选中目标。**

**从 Mac 1.3.4 至 1.4.2 的正式版升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

## 下载 Mac 版

需要 macOS 13 或更高版本。在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-x64.zip) |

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
