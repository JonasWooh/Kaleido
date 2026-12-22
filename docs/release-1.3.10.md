# Kaleido 1.3.10

2026-12-22 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.10) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.10) · [上一版 1.3.9](release-1.3.9.md)

**Kaleido 1.3.10 支持在聚焦模式下拖动分隔线，调整弹幕栏宽度和输入框高度。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.10/Kaleido-1.3.10-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.10/Kaleido-1.3.10-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.10/Kaleido-1.3.10-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.10/Kaleido-1.3.10-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.9**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.10 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.9 以来的变化

### 聚焦模式

- 左右拖动画面与弹幕之间的分隔线，调整弹幕栏宽度。上下拖动输入区上边缘，调整输入框高度。双击任一分隔线，单独恢复该项默认值。
- 输入框默认从 40 像素增高到 96 像素。上方写弹幕，下方选表情、看字数和发送。拖到低于 88 像素时，自动切回单行布局。
- 调整高度时，靠近 64、96、144 和 192 像素会轻微吸附。用 Tab 选中分隔线后，也可按方向键微调，按 Home 恢复默认。
- 所有直播间共用聚焦布局。缩小窗口时自动限制尺寸，放大后恢复之前的选择。普通模式的栏宽和输入框保持原样。

### 弹幕阅读

- 翻阅历史时调整弹幕栏宽度，尽量让正在看的消息留在原位。
- 减少密集弹幕后第一次向上滚动时跳过多行的情况。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.9 相同。
- 更新保存在数据目录的 `updates/1.3.10/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。
