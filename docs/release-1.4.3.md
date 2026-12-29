# Kaleido 1.4.3

2026-12-29 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.3) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.4.3) · [上一版 1.4.2](release-1.4.2.md)

**直播导航开合更顺，弹幕时间更清楚，鼠标和键盘都更容易选中目标。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.3/Kaleido-1.4.3-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.3/Kaleido-1.4.3-win-x64-Setup.exe) | 117.77 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.3/Kaleido-1.4.3-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.3/Kaleido-1.4.3-win-x64.zip) | 148.31 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.4.2 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.4.2 以来的变化

- 右键菜单里的选项一起出现。打开后按 ↑ 可以直接选到最后一项，键盘焦点和鼠标悬停位置各自可见。
- 多行提示会根据窗口里的空间选择显示在按钮上方或下方。长文件名和路径可以换行。
- 聚焦模式下，直播导航收起到一半再打开会从当前位置继续。按 `Ctrl+L` 直接进入输入框，按 `Esc` 立即收起。
- 普通弹幕末尾的时间更清楚，字号和行距保持不变。进房时仍然逐条显示弹幕。
- 榜单昵称显示不全时，悬停或用 Tab 键聚焦即可查看全名。「本机累计」保留金额明细。
- 缺少头像时，昵称开头的表情和组合字符可以完整显示。
- 播放器的「更多」和画面增强菜单从按钮旁展开，子菜单跟随当前选项调整方向。
- 画面弹幕的字号、不透明度和显示区域滑块更容易拖动。每条滑块上下各增加 4 像素的拖动范围，设置面板高度不变。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.4.2 相同。应用内更新保存在数据目录的 `updates/1.4.3/` 下，实际运行版本见「设置 → 关于」。

- 应用内更新包 `Kaleido-1.4.3-code.asar.gz` 共 2,445,350 字节。
- 签名清单 `Kaleido-1.4.3-update.json` 共 416 字节。

## SHA-256

~~~text
4679d846024ff74f1f358aec1fe20a6251846b9695d8d0a823edf3e8d9e6ef61  Kaleido-1.4.3-code.asar.gz
08fe1479e9fab7cdefe89785d1e210b20e71ecdb18f94517c75d7461899e3ecb  Kaleido-1.4.3-update.json
11a3ea4ddb508b642307fe72d627a2cbd65e12a6d506a7259201c5241a990aac  Kaleido-1.4.3-win-x64.zip
5db9cc4ea9ca1479d898465849ebdfd11cf651bfeacd5c0c3822750597575727  Kaleido-1.4.3-win-x64-Setup.exe
~~~

## 检查与边界

- Windows x64 在 `6260b5c` 执行 `bun run release check`，类型检查、1,213 项逻辑测试和 26 组后台场景全部通过，用时 564.55 秒。四种配色共检查 2,812 个悬停状态。版本提交 `82b0ff1` 只改版本号和文档，`bun run test:changed` 通过。
- 在版本提交执行 `bun run package`、`bun run release sums 1.4.3` 和 `bun run release smoke`。完整包构建记录和 ZIP 内的程序归档核对通过。离屏启动后，页面加载、两个后台进程和退出保存均正常。
- GitHub 标签 [v1.4.3](https://github.com/JonasWooh/Kaleido/tree/v1.4.3) 指向 `82b0ff1`。`bun run release mirror 1.4.3` 同步并回读了全部镜像文件，[国内下载页](https://cnb.cool/JonasWooh/Kaleido) 已更新至 `c80a3d6`。
- `bun run release verify 1.4.3` 通过。GitHub 和 CNB 各四份文件符合校验清单，更新签名和压缩前后两层 SHA-256 相符。解压后归档 8,179,411 字节，SHA-256 为 `38227e7a15fd18e541119689c37b7efb0fc22cee3dc7b52a8fc989c638c36075`。1.4.2 可在应用内更新，其他运行时只看到发布页，1.4.3 不重复提示。
- 在隔离资料目录用本机 Electron 和 1.4.2 已验签的程序归档模拟升级。分别从 GitHub 和 CNB 下载后，旧入口均能加载 1.4.3 页面，两个后台进程和退出保存正常，试运行标记已清除。未运行安装向导或改动实际安装。
- 后台环境没有可用的 WebGPU，只验证了画面增强不可用时能回退。未测试长时间真实直播或前台桌面交互。
