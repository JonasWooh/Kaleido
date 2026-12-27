# Kaleido 1.3.12（Mac）

2026-12-27 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.12) · [上一版 Mac 1.3.11](release-mac-1.3.11.md)

**选中主播后，「加载更早的动态」会接着读这位主播的历史。大图两侧的箭头按下时也会留在原位。**

**已安装 Mac 1.3.4、1.3.5、1.3.6、1.3.9、1.3.10 或 1.3.11**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。无需重新安装。

## 下载 Mac 版

需要 macOS 13 或更高版本。可在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-x64.zip) |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.3.11 以来的变化

### 加载更早的动态

- 全部主播和每位主播分别记录翻页位置。切换到另一位主播或返回全部时，可以从各自上次读到的地方继续。
- 「又加载了几条」只统计当前列表能看到的新增动态。只看视频时，新读到的文字会留给「图文」和「全部」查看。切换筛选会清除上次加载的提示。
- 当前筛选下暂时没有卡片时，只要还有下一页就能继续加载。每次最多读取 5 页，本机仍保留最近 300 条。

### 查看大图

- 修复动态和评论大图左右箭头按下时向下跳动、松开后没有翻页的问题。整个圆形按钮保持原位，按下时只有内部箭头缩小。仍可按 ← 和 → 翻图。

## 应用内更新

本版基于 `main` 的 [Windows 1.3.12](release-1.3.12.md)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.11 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。
