# Kaleido 1.3.12

2026-12-27 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.12) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.12) · [上一版 1.3.11](release-1.3.11.md)

**选中主播后，「加载更早的动态」会接着读这位主播的历史。大图两侧的箭头按下时也会留在原位。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.12/Kaleido-1.3.12-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.12/Kaleido-1.3.12-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.12/Kaleido-1.3.12-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.12/Kaleido-1.3.12-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.3.11 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.3.11 以来的变化

### 加载更早的动态

- 全部主播和每位主播分别记录翻页位置。切换到另一位主播或返回全部时，可以从各自上次读到的地方继续。
- 「又加载了几条」只统计当前列表能看到的新增动态。只看视频时，新读到的文字会留给「图文」和「全部」查看。切换筛选会清除上次加载的提示。
- 当前筛选下暂时没有卡片时，只要还有下一页就能继续加载。每次最多读取 5 页，本机仍保留最近 300 条。

### 查看大图

- 修复动态和评论大图左右箭头按下时向下跳动、松开后没有翻页的问题。整个圆形按钮保持原位，按下时只有内部箭头缩小。仍可按 ← 和 → 翻图。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.3.11 相同。应用内更新保存在数据目录的 `updates/1.3.12/` 下，实际运行版本见「设置 → 关于」。
