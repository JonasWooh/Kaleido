# Kaleido 1.3.2

2026-12-15 从 `main` 发布 Windows x64 正式版，提供 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.2) 和 [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.2)。上一版为 [1.3.1](release-1.3.1.md)。

**Kaleido 1.3.2 让录像时的「回到最新」不再等待加载，并以 GPL-3.0 开源。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 |
| --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.2/Kaleido-1.3.2-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.2/Kaleido-1.3.2-win-x64-Setup.exe) |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.2/Kaleido-1.3.2-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.2/Kaleido-1.3.2-win-x64.zip) |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。两种方式都直接打开 1.3.2。
- **已安装 1.2.0 至 1.3.1**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已经更新到 1.3.2 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用上表的安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.1 以来的变化

### 录像和回到最新

- 录像进行时点「回到最新」，直接用录像连接里已有的最近几秒起播，不再重新查地址、连服务器。本地测试中约 30 毫秒出画面，原来约 1.5 秒。
- 起播后，画面会在一个关键帧处换回自己的连接，前后帧连续。之后停止录像不影响画面。
- 只在这个房间的画面打开时，才在内存里保留这几秒。录像本身和录下的文件不受影响。
- 「更多 → 播放诊断」的近期状态会显示「从录像连接起播」「已换到自己的连接」「继续用录像连接」。

### 开源

- 源码以 [GPL-3.0](https://github.com/JonasWooh/Kaleido/blob/main/LICENSE) 发布：可以自由使用、修改和再分发；分发修改后的版本时，须同样公开完整源码。安装包内附 `LICENSE`。
- 源码地址：<https://github.com/JonasWooh/Kaleido>
