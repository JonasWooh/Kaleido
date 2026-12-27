# Kaleido 1.4.0

2026-12-27 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.0) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.4.0) · [上一版 1.3.12](release-1.3.12.md)

**分栏画面高度按房间记忆。按住耳机只听一路，松手恢复。关错房间后按 Ctrl+Shift+T 就能重开。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.0/Kaleido-1.4.0-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.0/Kaleido-1.4.0-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.0/Kaleido-1.4.0-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.0/Kaleido-1.4.0-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.3.12 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.3.12 以来的变化

### 多房间观看

- 竖排分栏里拖动画面下沿、用键盘调高度或双击恢复默认，只改变当前房间。未单独调过的房间沿用原先的高度。
- 同时播放多路时，按住耳机约 0.32 秒可临时独听。松手、失焦或关闭小窗后恢复原来的收听组合。点一下仍可切换收听。
- 播放菜单和监控室支持全部静音，再恢复之前仍在播放的声源。进入监控室会取消尚未确认的单画面切换，保护正在播放的其他画面。

### 重开与查找

- 在分栏或聚焦页按 `Ctrl+Shift+T`，从最近关掉的房间开始重开，尽量回到原位置。即使关闭动画还没结束，也会等这一间关完再打开。只记本次运行、当前账号手动关闭的最近 20 间，已停止的任务不会跟着重启。
- 按 `Ctrl+F` 或在房间菜单点「查找弹幕」，按昵称或内容找当前房间已收到的弹幕和 SC。结果带上下文，用 Enter 和 Shift+Enter 切换，Esc 关闭。更早的消息可从本地记录搜索。
- 在「查找设置」中输入分类或选项名，按方向键选择，Enter 定位。切换分类时保留未保存的修改。

### 回看与日常操作

- 录到两分钟以上时，按住进度条选好大致时间，向上拖 32 像素即可左右微调，前后各最多一分钟。拖动时目标时间保持不动，松手跳转一次，Esc 取消。
- 调整菜单快速开合、弹窗和抽屉进出、画面切换及控制栏显隐的动画。
- 断网重载后可接回已连接的房间。单个房间或导航显示异常时，其他分栏仍能使用。
- 主窗口显示当前版本和新版本。「明天提醒」可推迟 24 小时，在后台首次发现新版时会发出静音通知。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.3.12 相同。应用内更新保存在数据目录的 `updates/1.4.0/` 下，实际运行版本见「设置 → 关于」。
