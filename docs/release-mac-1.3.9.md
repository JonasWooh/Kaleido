# Kaleido 1.3.9（Mac）

2026-12-20 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.9) · [上一版 Mac 1.3.6](release-mac-1.3.6.md)

本版从 `macos-port` 的版本提交 [`f338aa8`](https://github.com/JonasWooh/Kaleido/commit/f338aa8c226256cb47081e48a0dfe140919f5c20) 发布，标签为 `mac-v1.3.9`。代码基于 `main` 的 [1.3.8](release-1.3.8.md)，包含 [Windows 1.3.9](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.9) 中两端共用的修复。Windows 的非整数显示缩放修复仅在 Windows 分支上。

**Kaleido 1.3.9（Mac）修复了聚焦模式上翻弹幕时的跳动和气泡间距不均。现在可以按住画面拖动播放器小窗，点击「+1」也能在原按钮上看到发送进度和结果。**

**已安装 Mac 1.3.4、1.3.5 或 1.3.6**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。无需重新安装。

## 下载 Mac 版

需要 macOS 13 或更高版本。可在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.9/Kaleido-1.3.9-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.9/Kaleido-1.3.9-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.9/Kaleido-1.3.9-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.9/Kaleido-1.3.9-mac-x64.zip) |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 Mac 1.3.6 以来的变化

### 弹幕阅读与快捷操作

- 聚焦模式下，消息密集时从底部用触控板上翻，修复了刚离开最新消息就跳过多行的问题。导航里的弹幕预览在收到换行消息时也能保持阅读位置。
- 彩色气泡和图片气泡的间距保持一致。普通弹幕与气泡交替出现时，也不会每隔一段多出一条空隙。
- 点击「+1」后，原按钮显示等待、成功或异常图标。将鼠标停在按钮上可查看具体结果。
- 「已复制」和「复制失败」保持单行。大表情旁的快捷按钮预留了位置，复制结果通过通知显示，表情和时间保持原位。

### 播放器与窄窗

- 按住视频画面即可拖动播放器小窗。双击画面仍可切换全屏，操作播放控件时窗口保持原位。
- 小窗缩到最小时仍能打开「更多」菜单和选择清晰度。抽奖提示与播放控件分开排列。
- 窄窗下，直播表情面板随窗口收窄，清理本地记录时房间列表中的日期和时间可以换行。

### 其他修正

- 打开退出确认框会暂停预约醒目留言的倒计时，取消退出后重新倒数 10 秒。
- 将文件拖入窗口时，被拦截的跳转不会再取消预约、退出全屏或中断小窗和置顶窗播放。
- 佩戴粉丝牌失败时，可以从通知里重试。

## 应用内更新

Mac 运行指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.4、1.3.5 和 1.3.6 相同。更新文件保存在数据目录的 `updates/1.3.9/`。应用内更新保留原有安装包，运行版本以「设置 → 关于」为准。

## 发布文件

| 文件 | 大小 | 字节数 |
| --- | ---: | ---: |
| `Kaleido-1.3.9-code.asar.gz` | 2.32 MiB | 2,432,482 |
| `Kaleido-1.3.9-mac-arm64.dmg` | 116.21 MiB | 121,852,656 |
| `Kaleido-1.3.9-mac-arm64.zip` | 112.53 MiB | 117,994,895 |
| `Kaleido-1.3.9-mac-x64.dmg` | 123.27 MiB | 129,261,445 |
| `Kaleido-1.3.9-mac-x64.zip` | 119.58 MiB | 125,390,074 |
| `Kaleido-1.3.9-update-mac.json` | 416 B | 416 |

### SHA-256

[下载校验清单](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.9/SHA256SUMS-1.3.9.txt)

~~~text
a1465d24330b04f061a7ada13735fdf8392557d500debe62cbccd51f1f54183b  Kaleido-1.3.9-code.asar.gz
5a70d516fab849928bbe47ca50865e006947e389a1555c5fc722611788d69383  Kaleido-1.3.9-update-mac.json
afcc6e139f2a5b699951b87a9911592be3caf43af9d03b4d4273a7b5284f64e1  Kaleido-1.3.9-mac-arm64.dmg
743cad9e65b30ef301280ddd7a32df8d3c8403488f683d0a9fad90c0e897b58a  Kaleido-1.3.9-mac-arm64.zip
1f0ae718399be82eb4889c07e45f4b92df6d2001906200498aad116e1310a61c  Kaleido-1.3.9-mac-x64.dmg
cf236d3131ed7b78461feb342a6256fea613f95cdaab135752f3232b09225f26  Kaleido-1.3.9-mac-x64.zip
~~~

## 发布验证

- 在 Apple 芯片 Mac 上，用干净的 `323c146` 工作区安装锁定依赖，运行 `bun run release check --mac`。第二次全量检查用时 514.11 秒，类型检查、1,204 项逻辑测试和 26 个后台集成场景全部通过，另有 3 项 Windows 专属测试跳过。版本提交只更新版本号和文档，通过了版本与变更检查。
- 首轮全量检查在 HLS 回看场景失败。8 秒内采集的进度条滑块位置从约 405.3 px 到 409.1 px，超出 1.5 px 的波动上限。在独立副本中增加采样日志后，HLS 回看和进度条操作连续两轮通过，滑块波动分别为 0.49 px、0 px。原提交全量复测也通过，未更改代码或放宽断言。首轮波动的原因尚未确认。
- 普通和紧凑两种密度下检查了 9 种消息组合的跨组间距。另测了触控板精确滚轮输入、快捷操作、小窗拖动和最小尺寸排版。使用模拟直播、账号和订单。后台测试未启用 WebGPU，超分和补帧仅验证了不可用时能继续显示原画。
- 在 `f338aa8` 上重新执行 `bun install --frozen-lockfile`，确认运行指纹一致后运行 `bun run package:code:mac` 和 `bun run package:mac`。签名清单已用项目公钥验证。两份 DMG 均通过磁盘映像校验和只读挂载检查。四份安装包内的应用均通过 `codesign --verify --deep --strict`，已核对版本、处理器架构和最低系统版本。
- 四份完整包中的 `app.asar` 与应用内更新包解压后的 8,136,785 字节完全一致，SHA-256 为 `79cbe78ac1051faf27f0d33b37a6e20795dc45e0f49fad4669912025937b2685`。代码包和两份 ZIP 的程序归档分别通过 `bun run release smoke --mac`，可启动页面、运行两个后台工作进程并在退出时保存设置。
- `bun run release sums 1.3.9 --mac` 确认四份完整包齐全。使用 `--latest=false` 在 GitHub 发布，标签 `mac-v1.3.9` 指向 `f338aa8`。发布后 `bun run release verify 1.3.9 --mac` 通过，六份产物与本地文件和校验清单一致，Windows 更新入口仍为 `v1.3.9`。同指纹的 1.3.6 能直接更新，不同指纹仅显示发布页，1.3.9 不重复提示。验证脚本下载耗时 0.26 秒，签名及压缩前后的 SHA-256 均通过。
- 额外用隐藏 Electron 在独立资料目录模拟已安装环境，加载上一版 Apple 芯片 ZIP 中未经改动的 1.3.6 程序归档。经应用自身的更新接口从 GitHub 检查、下载并暂存新版，再次启动旧版入口后，页面报告 1.3.9，启动器确认新版本并清除试运行标记。下载归档与发行归档逐字节一致。
- 尚未在「应用程序」里的实际安装上手动点选更新，未运行前台桌面测试，未在 Intel Mac 上实机启动。
