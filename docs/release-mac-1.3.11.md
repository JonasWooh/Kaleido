# Kaleido 1.3.11（Mac）

2026-12-24 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.11) · [上一版 Mac 1.3.10](release-mac-1.3.10.md)

**下拉框文字和箭头之间留出了更多空间。播放器变窄时，仍能从「更多」调整延迟和清晰度。**

**已安装 Mac 1.3.4、1.3.5、1.3.6、1.3.9 或 1.3.10**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。无需重新安装。

## 下载 Mac 版

需要 macOS 13 或更高版本。可在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-x64.zip) |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 Mac 1.3.10 以来的变化

### 播放器

- 调整「低延迟」和清晰度等下拉框的左右留白，箭头与边框之间留出间距。字号和高度保持原样。
- 播放栏根据按钮和最长选项的实际宽度安排控件。空间不足时先收起缓冲秒数，再依次把延迟模式、清晰度移入「更多」。拉宽后，选项回到播放栏，保留之前的选择。
- 窄窗和置顶小窗里的播放按钮保留点击区域。回看时仍可直接回到直播。

### 表单与筛选

- 统一录像、设置、监控室、消费账本和记录工具等位置的下拉箭头间距。
- 主播名、直播场次和分区等长选项用省略号收尾，鼠标悬停可查看完整文字。粉丝牌列表选择直播间时，房间号排在名字前面，方便区分同名主播。

## 应用内更新

本版基于 `main` 的 [Windows 1.3.11](release-1.3.11.md)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.10 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。
