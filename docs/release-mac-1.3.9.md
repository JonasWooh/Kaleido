# Kaleido 1.3.9（Mac）

2026-12-20 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.9) · [上一版 Mac 1.3.6](release-mac-1.3.6.md)

本版从 `macos-port` 发布，标签为 `mac-v1.3.9`。代码基于 `main` 的 [1.3.8](release-1.3.8.md)，包含 [Windows 1.3.9](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.9) 中两端共用的修复。Windows 的非整数显示缩放修复仅在 Windows 分支上。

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
