# Kaleido 1.5.0

2026-12-30 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.5.0) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.5.0) · [上一版 1.4.3](release-1.4.3.md)

**没开整场录像，也能留下刚才的一分钟。打开直播间的摄像机菜单，先选「临时回看」的保留时长。想留下一段画面时，点「保存刚才一分钟」。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.5.0/Kaleido-1.5.0-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.5.0/Kaleido-1.5.0-win-x64-Setup.exe) | 117.81 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.5.0/Kaleido-1.5.0-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.5.0/Kaleido-1.5.0-win-x64.zip) | 148.36 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.4.3 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.4.3 以来的变化

- **收藏与提醒**　置顶常看的直播间，拖动或用键盘排序。按主播设置开播和动态提醒，也可只在应用内提示。从「最近提醒」直接打开直播间或动态。
- **声音与定时**　可以自选全局静音快捷键。恢复收听时，只恢复仍在播放的直播和本地录像。设置睡眠定时后，可让最后一分钟的音量逐渐降低，到点静音或停止播放，录像继续。
- **监控室**　达到播放上限时，点「换一路」指定要暂停的房间。想换回来，在原格子里选择刚换进来的房间。按住画面临时放大，松开恢复布局。联动直播可以分别延后较快的视角。
- **弹幕与记录**　按提到我、高亮用户和关键词找回原句及上下文。在原房间手动回复，保留草稿，关房时清除回复目标。改进大库搜索，导出时可以看进度或取消。
- **临时回看**　可以保留最近 30 秒至 5 分钟。缓存不足一分钟时，保存按钮显示实际时长。普通录像成功写入音视频后才清除缓存，连接时取消或首次写入失败仍可保存片段。
- **回看与录像**　HLS 回看支持缩略图预览。暂停后可用 1.25 倍或 1.5 倍速追上直播。按主播、日期、标题和房间号查找本地录像，连续播放分段。按同一磁盘上各路录像的实际写入速度估算剩余时长。
- **播放与布局**　改进直播地址过期和只剩声音时的播放恢复，调整高倍缩放下的菜单、通知和输入区，减少相互遮挡。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.4.3 相同。应用内更新保存在数据目录的 `updates/1.5.0/` 下。实际运行版本见「设置 → 关于」。
- 应用内更新包 `Kaleido-1.5.0-code.asar.gz` 共 2,501,246 字节（2.39 MiB）。
- 签名清单 `Kaleido-1.5.0-update.json` 共 416 字节。

## SHA-256

~~~text
f337f1ee8a071f7b7ac6fe654b439b6684e1ddee79c8b293f5aaa408e50b3888  Kaleido-1.5.0-code.asar.gz
170bdb89589dbd6abd736a2c8f8a4d598753707f0daf6bae7158b31dc77915e1  Kaleido-1.5.0-update.json
56d71b7b3022625b959e5a3345f89d7756c4db85db7870b26d5d4f4f86a9db2f  Kaleido-1.5.0-win-x64.zip
cdfe2b5f423166666ca717a9ff9e7633288e044d216d25ac7f770ab0d77ba68b  Kaleido-1.5.0-win-x64-Setup.exe
~~~

## 检查与边界

- [Windows 实机验证](verification-windows.md)通过类型检查、1,297 项逻辑、分批完成的 42 组默认场景和 5 组专项。临时回看、本地录像等场景在原项目盘上曾超时，另一块盘的同一份源码复测通过。高磁盘负载下的稳定性仍待长测。
- 发布前核对 Windows 运行时和更新签名公钥。版本提交 [9f7eb8b](https://github.com/JonasWooh/Kaleido/tree/v1.5.0) 只改版本号和文档，版本检查通过。Windows x64 工作区干净，执行 `bun run package`、`bun run release sums 1.5.0` 和 `bun run release smoke` 通过。离屏启动后页面加载、记录与风险词后台进程、退出保存均正常。
- 安装程序和主程序均标记为 1.5.0，主程序为 x64。免安装 ZIP 完整性检查通过。安装程序内嵌的 7z、免安装 ZIP 和应用内更新分别解压后，三份程序归档逐字节一致，包含许可证和录像检索进程。归档共 8,359,644 字节，SHA-256 为 `5eff69527a73f4509758755334ada8c63a8ea1e32feb1770915d9a005a8363e6`。
- [GitHub 最新发布](https://github.com/JonasWooh/Kaleido/releases/tag/v1.5.0) 指向 `9f7eb8b`，五个附件均与本地校验值一致。Windows 发布机重新下载并核对 GitHub 已发布的文件后，用仓库的 `verifiedFiles` 和 `mirrorRelease` 同步 [CNB](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.5.0)。[国内下载页](https://cnb.cool/JonasWooh/Kaleido) 已更新到 `a6419b6`。
- `bun run release verify 1.5.0` 通过。两端各四份文件符合校验清单，CNB 的 `latest.json` 与签名清单相同。1.4.3 同指纹安装均可获取 1.5.0，不同指纹只显示发布页，已是 1.5.0 时不重复提示。更新签名、压缩包及解压归档两层 SHA-256 和启动选择均通过。复查 Mac 更新时仍命中 `mac-v1.5.0`。
- 在 Windows 上用 1.4.3 已验签的程序归档、本机 Electron 和独立资料目录，分别从 GitHub 与 CNB 下载更新。两次都由旧启动入口加载了 1.5.0 页面，后台进程和退出保存正常，活动版本为 1.5.0，试运行标记已清除。
- 上述验证没有运行安装向导或更新用户实际安装的客户端。未验证不同显卡的硬件加速、真实直播间长时间播放或系统休眠后的恢复。
