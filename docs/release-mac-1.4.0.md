# Kaleido 1.4.0（Mac）

2026-12-27 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.0) · [上一版 Mac 1.3.12](release-mac-1.3.12.md)

**分栏画面高度按房间记忆。按住耳机只听一路，松手恢复。关错房间后按 ⇧⌘T 就能重开。**

**从 Mac 1.3.4 至 1.3.12 的正式版升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

## 下载 Mac 版

需要 macOS 13 或更高版本。在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.0/Kaleido-1.4.0-mac-arm64.dmg)（116.21 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.0/Kaleido-1.4.0-mac-arm64.zip)（112.54 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.0/Kaleido-1.4.0-mac-x64.dmg)（123.29 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.0/Kaleido-1.4.0-mac-x64.zip)（119.59 MiB） |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.3.12 以来的变化

### 多房间观看

- 竖排分栏里拖动画面下沿、用键盘调高度或双击恢复默认，只改变当前房间。未单独调过的房间沿用原先的高度。
- 同时播放多路时，按住耳机约 0.32 秒可临时独听。松手、失焦或关闭小窗后恢复原来的收听组合。点一下仍可切换收听。
- 播放菜单和监控室支持全部静音，再恢复之前仍在播放的声源。进入监控室会取消尚未确认的单画面切换，保护正在播放的其他画面。
- 直播默认忽略系统暂停请求。切换音频设备时，如果系统直接暂停了播放器，Kaleido 会尝试在原画面续播。**摘下耳机后声音可能转到扬声器。** 要保留系统暂停键，请开启「设置 → 直播画面 → 音频设备 → 直播响应系统暂停键」。在播放器里手动暂停仍然有效，回看和轮播不受影响。

### 重开与查找

- 在分栏或聚焦页按 `⇧⌘T`，从最近关掉的房间开始重开，尽量回到原位置。即使关闭动画还没结束，也会等这一间关完再打开。只记本次运行、当前账号手动关闭的最近 20 间，已停止的任务不会跟着重启。
- 按 `⌘F` 或在房间菜单点「查找弹幕」，按昵称或内容找当前房间已收到的弹幕和 SC。结果带上下文，用 Enter 和 Shift+Enter 切换，Esc 关闭。更早的消息可从本地记录搜索。
- 在「查找设置」中输入分类或选项名，按方向键选择，Enter 定位。切换分类时保留未保存的修改。

### 回看与日常操作

- 录到两分钟以上时，按住进度条选好大致时间，向上拖 32 像素即可左右微调，前后各最多一分钟。拖动时目标时间保持不动，松手跳转一次，Esc 取消。
- 调整菜单快速开合、弹窗和抽屉进出、画面切换及控制栏显隐的动画。
- 断网重载后可接回已连接的房间。单个房间或导航显示异常时，其他分栏仍能使用。
- 主窗口显示当前版本和新版本。「明天提醒」可推迟 24 小时，在后台首次发现新版时会发出静音通知。

## 应用内更新

本版基于 `main` 的 [Windows 1.4.0](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.0)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.12 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。

- 应用内更新包 `Kaleido-1.4.0-code.asar.gz` 共 2,446,216 字节。
- 签名清单 `Kaleido-1.4.0-update-mac.json` 共 416 字节。

## SHA-256

~~~text
ea1a1c4a348e43eb155bdd56387a0eb4e77633c132157975c52e5d8455b08143  Kaleido-1.4.0-code.asar.gz
d1df42c4159e501e7ebec7443514ddbc15e6fcece37554b6c929c70e9dd8582d  Kaleido-1.4.0-update-mac.json
bc4632b988fd6f0d6ed3fb11d36759dce022b6a187618253535bb89eb09229a7  Kaleido-1.4.0-mac-arm64.dmg
3b53177077d74134364907a22102e24ab654b65a81411c9136d95853dd53889d  Kaleido-1.4.0-mac-arm64.zip
4cd27188e9119ba501823282d792c7144c8e7201dabf29f96d9ffd6b28997353  Kaleido-1.4.0-mac-x64.dmg
de7f949313e7082a296cb477b63cead4e2d043a94c00957278a70e9861a0e2da  Kaleido-1.4.0-mac-x64.zip
~~~

## 检查与边界

- 在 Apple 芯片的 Mac Studio 上按锁文件安装依赖。提交 `282d685` 的 `bun run release check --mac` 按默认顺序跑完 `bun run test:all`，类型检查、1,217 项逻辑测试和 26 组后台集成测试全部通过，用时 541.18 秒。版本提交 `983a51a` 只更新了版本号和文档。
- 实机首次检查暴露了两个测试差异。新版通知样本需要提供 `mac-v` 标签和对应发布，监控室中的设置快捷键为 ⌘+逗号。两项都已修正。另一次后台运行在通知按钮处超时，日志中出现多次意外热重载。同一提交换到本地项目目录后通过了该场景。
- Windows 上检查 Mac 分支时，悬浮窗中心像素有一次读到透明。未改动断言，同一份代码复测通过。Mac 最终全量检查也通过，未确定那次失败的原因。
- 实机覆盖了分栏高度隔离、临时独听、小窗失焦、恢复收听、快捷重开、进度条微调、模拟系统媒体键和播放器原生暂停。模拟直播连接晚到 3 秒且录像在 500 毫秒后停止时，画面曾停住 1,949 毫秒再恢复。未实际摘戴蓝牙耳机或切换物理输出，未测试长时间真实直播及前台桌面交互。后台环境缺少可用 WebGPU，只检查了增强不可用时的回退。
- 在 Mac 运行 `bun run package:mac`。两份 DMG 均通过校验和只读挂载。四份应用都通过严格签名、架构、版本号和最低系统版本检查。两份 ZIP 中的应用归档均在本机 Apple 芯片版 Electron 中通过启动检查，未在 Intel 真机运行。
- Windows 的 `bun run package:code:mac` 产物通过启动检查。两台机器构建出的换行、资源文件名和启动入口中的运行时标识存在差异。最终在本机用 `scripts/release-code.mjs` 签发了 Mac 完整包中的归档，再次通过 `bun run release smoke --mac`。解压后 8,177,371 字节，与四个完整包中的程序归档逐字节一致，SHA-256 为 `8f958c76f8ecdd20c7f3490b4487d0c27db76f503b27fd144fd62c7f99b557ba`。
- GitHub 标签 [mac-v1.4.0](https://github.com/JonasWooh/Kaleido/tree/mac-v1.4.0) 指向 `983a51a`。运行 `bun run release verify 1.4.0 --mac` 回读六份产物，签名、校验清单和两层 SHA-256 全部通过。Windows 的 `v1.4.0` 仍为 Latest。1.3.12 可应用内更新，其他运行时只看到发布页，1.4.0 不重复提示。
- 在 Mac Studio 上另用 1.3.12 的已签名程序归档和独立资料目录模拟已安装应用，从 GitHub 正式地址下载更新。旧入口成功加载 1.4.0，两个后台进程和退出保存正常，试运行标记已清除。未实际安装 DMG，未从「应用程序」中的客户端执行更新。
