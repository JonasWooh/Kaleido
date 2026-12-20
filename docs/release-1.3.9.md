# Kaleido 1.3.9

2026-12-20 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.9) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.9) · [上一版 1.3.8](release-1.3.8.md)

**Kaleido 1.3.9 可以在原弹幕的「+1」按钮上查看发送进度和结果，也可以直接按住画面拖动播放器小窗。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.9/Kaleido-1.3.9-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.9/Kaleido-1.3.9-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.9/Kaleido-1.3.9-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.9/Kaleido-1.3.9-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.8**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.9 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.8 以来的变化

### 弹幕与表情

- 点击「+1」后，原按钮会显示等待、成功或异常图标。把鼠标停在按钮上可以查看具体提示。
- 复制弹幕时，结果提示保持单行。复制大表情时改用通知显示结果，表情和时间保持原位。
- 修复相邻的彩色气泡和图片气泡之间偶尔出现双倍间距的问题。
- 聚焦模式下，一批新消息到达后，从最新一条向上翻阅时不再突然跳过多行。

### 播放器小窗

- 按住画面就能拖动小窗。轻微移动不会打断双击全屏，拖动播放控件也不会带着窗口移动。
- Windows 显示缩放为 125% 或 150% 时，连续拖动画面不会让小窗越变越大。
- 小窗缩到最小时，仍能打开「更多」菜单和选择清晰度。

### 窄窗排版

- 删除本地记录时，房间列表里的日期和时间可以换行。
- 直播表情面板的宽度会随窗口收窄。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.8 相同。
- 更新保存在数据目录的 `updates/1.3.9/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。
