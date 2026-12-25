# Kaleido 1.3.11（Mac）

2026-12-24 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.11) · [上一版 Mac 1.3.10](release-mac-1.3.10.md)

**下拉框文字和箭头之间留出了更多空间。播放器变窄时，仍能从「更多」调整延迟和清晰度。**

**已安装 Mac 1.3.4、1.3.5、1.3.6、1.3.9 或 1.3.10**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。更新包约 2.32 MiB，无需重新安装。

## 下载 Mac 版

需要 macOS 13 或更高版本。可在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-arm64.dmg)（116.21 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-arm64.zip)（112.53 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-x64.dmg)（123.27 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.11/Kaleido-1.3.11-mac-x64.zip)（119.58 MiB） |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 Mac 1.3.10 以来的变化

### 播放器

- 调整「低延迟」和清晰度等下拉框的左右留白，箭头与边框之间留出间距。字号和高度保持原样。
- 播放栏根据按钮和最长选项的实际宽度安排控件。空间不足时先收起缓冲秒数，再依次把延迟模式、清晰度移入「更多」。拉宽后，选项回到播放栏，保留之前的选择。
- 窄窗和置顶小窗里的播放按钮保留点击区域。回看时仍可直接回到直播。

### 表单与筛选

- 统一录像、设置、监控室、消费账本和记录工具等位置的下拉箭头间距。
- 主播名、直播场次和分区等长选项用省略号收尾，鼠标悬停可查看完整文字。粉丝牌列表选择直播间时，房间号排在名字前面，方便区分同名主播。

## 应用内更新

本版基于 `main` 的 [Windows 1.3.11](release-1.3.11.md)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.10 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。

- 应用内更新包 `Kaleido-1.3.11-code.asar.gz` 共 2,434,847 字节。
- 签名清单 `Kaleido-1.3.11-update-mac.json` 共 418 字节。

## SHA-256

~~~text
ace0c2a344b6b5e2c8ed97e7c6d75e7af1fc3eee9bbd1b12871b610e7a643115  Kaleido-1.3.11-code.asar.gz
531e64e4074e03c480d58afdbad3dd3b731da4ce0be55ce051cd58608b9429aa  Kaleido-1.3.11-update-mac.json
cb29fc2092b15f95f864fc5b4246f7cc13abbc54ea3a0eb40695c67f72b83272  Kaleido-1.3.11-mac-arm64.dmg
6e9b04e4153841918fa1b30c311f553412f10d6cfd5c2aaf4146cf70d9fb7597  Kaleido-1.3.11-mac-arm64.zip
1a6f676bf43d4f0458218242c4e20a8a2e121f995d88172a3ce0b28ee1ec59d1  Kaleido-1.3.11-mac-x64.dmg
fe6c971bcaf92cd9faf072da90b0be5f6c88eda1588a04da17150c6adf11ad39  Kaleido-1.3.11-mac-x64.zip
~~~

## 检查与边界

- 在 Apple 芯片 Mac 上完成 `bun run release check --mac --no-tests` 和 `bun run test:all`。本轮把播放器一组场景移到最前面运行，未修改断言和超时。对照仓库的后台测试列表核实，全部 26 组各通过一次。类型检查和 1,204 项逻辑测试通过，4 项 Windows 专属测试跳过，共 531.11 秒。
- 此前按默认顺序运行时，曾先后遇到画面增强按钮超时、侧栏预览时播放连接丢失和退出全屏时播放连接丢失。独立诊断副本也出现过一次离线回看结束超时。原因尚未确定。使用了本地模拟直播、账号和订单，未运行前台桌面测试或真实直播长时间播放。未启用 WebGPU，只验证了增强不可用时保留原画的行为。
- 在版本提交 `34684a2` 上核对锁定依赖和运行指纹，版本、变更检查通过。签名更新包及两个架构的 DMG 和 ZIP 均已生成。两个磁盘映像均通过校验及只读挂载，四份应用均通过严格签名、架构、版本和最低系统版本检查。已复核两种 ZIP 内的应用签名含构建工具提示的库验证权限。四份归档均与更新包解压所得的 8,145,498 字节逐字节一致，SHA-256 为 `3ee5f5a673f2d73a74c65ea3007e0c0061a7be45296a074b090ca14f9d854ddd`。
- 更新包和两个 ZIP 的归档均通过 `bun run release smoke --mac`。验证代码运行在本机 Electron 上，未使用 Intel 真机，未执行实际 DMG 安装。
- GitHub 标签 `mac-v1.3.11` 指向 `34684a2`，Windows 的 `v1.3.11` 仍为 Latest。`bun run release verify 1.3.11 --mac` 回下载核实六份产物、签名及压缩前后两层 SHA-256。模拟 1.3.10 下载耗时 0.17 秒。不同指纹只收到发布页，同版不重复提示。
- 另从上版 Apple 芯片 ZIP 提取程序归档，与旧更新包比对后，使用独立数据目录和隐藏 Electron 模拟已安装的 1.3.10。通过原应用的更新接口先使用本地产物演练，发布后又直接访问 GitHub 完成检查和下载。两次均从旧版入口重新启动，确认加载 1.3.11 的代码、清除试运行标记且文件与发行归档完全一致。未操作「应用程序」中的实际安装。
