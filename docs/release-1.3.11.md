# Kaleido 1.3.11

2026-12-24 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.11) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.11) · [上一版 1.3.10](release-1.3.10.md)

**下拉框文字和箭头之间留出了更多空间。播放器变窄时，仍能从「更多」调整延迟和清晰度。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.11/Kaleido-1.3.11-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.11/Kaleido-1.3.11-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.11/Kaleido-1.3.11-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.11/Kaleido-1.3.11-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.10**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.11 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.10 以来的变化

### 播放器

- 调整「低延迟」和清晰度等下拉框的左右留白，箭头与边框之间留出间距。字号和高度保持原样。
- 播放栏根据按钮和最长选项的实际宽度安排控件。空间不足时先收起缓冲秒数，再依次把延迟模式、清晰度移入「更多」。拉宽后，选项回到播放栏，保留之前的选择。
- 窄窗和置顶小窗里的播放按钮保留点击区域。回看时仍可直接回到直播。
- 聚焦模式的音量按钮旁新增收听开关。窗口较窄时保留耳机图标，点击即可收听或静音。

### 表单与筛选

- 统一录像、设置、监控室、消费账本和记录工具等位置的下拉箭头间距。
- 主播名、直播场次和分区等长选项用省略号收尾，鼠标悬停可查看完整文字。粉丝牌列表选择直播间时，房间号排在名字前面，方便区分同名主播。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.10 相同。
- 更新保存在数据目录的 `updates/1.3.11/` 下。实际运行版本见「设置 → 关于」。
