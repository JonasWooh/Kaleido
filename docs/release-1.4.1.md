# Kaleido 1.4.1

2026-12-29 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.1) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.4.1) · [上一版 1.4.0](release-1.4.0.md)

**新弹幕到来时，屏幕上的消息一起平滑上移。连续上翻长弹幕时，正在读的那一行更稳了。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.1/Kaleido-1.4.1-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.1/Kaleido-1.4.1-win-x64-Setup.exe) | 117.77 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.1/Kaleido-1.4.1-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.1/Kaleido-1.4.1-win-x64.zip) | 148.31 MiB |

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

- 应用内更新包 `Kaleido-1.4.1-code.asar.gz` 共 2,444,927 字节。
- 签名清单 `Kaleido-1.4.1-update.json` 共 416 字节。

## SHA-256

~~~text
6b01da07feddbe40fa51f2ebf72c988b0164212a4908e23db0d69b4db818e1a8  Kaleido-1.4.1-code.asar.gz
8d9ac94320d5bed264086f1d0e3c3dec9fcf161d85a18bc8dcefcc57051e69d3  Kaleido-1.4.1-update.json
439e1f43dce1f1518ba29bd11ff323cd803be4d104a38392c393302e68d82685  Kaleido-1.4.1-win-x64.zip
a97825ff20de3d627ec5e44e49254a41ef1dd7646901049e03753aca8fbb0171  Kaleido-1.4.1-win-x64-Setup.exe
~~~

## 检查与边界

- 在 Windows 上对 `5179cc8` 运行 `bun run release check`。类型检查、1,211 项逻辑测试和 26 组后台集成测试全部通过，用时 563.37 秒。版本提交 `b5c4a87` 只更新版本号与文档。
- 先前两次检查在「减少动态效果」处失败。逐项检查显示，主题切换时 1 毫秒的换色过渡被误判为弹幕移动。改为检测位移关键帧后，历史阅读单组和全量复测通过。连续上翻回归使用 200 条长短混排的弹幕，先滚动 18 像素，再连续 12 次每次上翻 400 像素，每一步累计误差都小于 2 像素。
- 在干净的版本提交上运行 `bun run package`、`bun run release sums 1.4.1` 和 `bun run release smoke`。安装包构建记录、ZIP 内的程序归档、成品页面、两个后台进程和退出保存均通过检查。后台环境没有可用的 WebGPU，仅验证画面增强不可用时的回退。未实际运行安装向导、验证物理触控板手势、长时间真实直播或前台桌面交互。
- GitHub 标签 [v1.4.1](https://github.com/JonasWooh/Kaleido/tree/v1.4.1) 指向 `b5c4a87`，发布 Mac 版后仍为 Latest。`bun run release mirror 1.4.1` 同步并核对了 CNB 镜像。国内下载页更新至 `a07ec33`，推送时旧 Git 凭据过期，本次使用已登录的 CNB CLI 凭据助手完成推送。
- `bun run release verify 1.4.1` 通过。GitHub 与 CNB 各四个文件符合校验清单。签名和压缩前后两层 SHA-256 均相符，解压后程序归档为 8,178,405 字节。1.4.0 可获取应用内更新，其他运行时只看到发布页，1.4.1 不重复提示。
- 另用本机 Electron、1.4.0 已签名的程序归档和独立数据目录模拟已安装版本，分别从 GitHub 和 CNB 下载并启动 1.4.1。两个来源均成功加载新版本页面，两个后台进程运行正常，退出保存成功，试运行标记已清除。没有覆盖实际安装或用户资料。
