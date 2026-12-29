# Kaleido 1.4.1

2026-12-29 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.1) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.4.1) · [上一版 1.4.0](release-1.4.0.md)

**新弹幕到来时，屏幕上的消息一起平滑上移。连续上翻长弹幕时，正在读的那一行更稳了。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.1/Kaleido-1.4.1-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.1/Kaleido-1.4.1-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.1/Kaleido-1.4.1-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.1/Kaleido-1.4.1-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.4.0 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.4.0 以来的变化

- 跟随最新消息时，连续到达的弹幕从当前画面接着上移。只移动可见区域和上沿附近的消息组。
- 某一栏最近一秒收到超过 10 条消息，或一批收到超过 8 条可见消息时，该栏直接显示新消息，其他房间照常。开启系统「减少动态效果」后也会跳过上移。
- 上翻时立即停止动效，保留阅读位置。修复普通分栏和聚焦模式下连续翻过多组换行弹幕时，列表可能突然跳过多行的问题。
- 修复鼠标停在用户名上、弹幕从指针下滑过时偶尔出现重复提示的问题。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.4.0 相同。应用内更新保存在数据目录的 `updates/1.4.1/` 下，实际运行版本见「设置 → 关于」。
