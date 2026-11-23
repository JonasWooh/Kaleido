# 在 Mac 上使用 LapChat Nexus

此版本供 Apple Silicon 本机使用，最低系统版本为 macOS 13。本次实机是运行 macOS 15.7.7 的 M1 Pro。

## 安装和开发

1. 在项目目录运行以下命令生成安装映像。
2. 打开 `dist/LapChatNexus-0.2.6-mac-arm64.dmg`，把 LapChat Nexus 拖到“应用程序”。
3. 从“应用程序”启动。首次打开有功能引导。扫码登录后可以发弹幕和使用账号互动。

```bash
bun install --frozen-lockfile
bun node_modules/electron/install.js
bun run package:mac
```

开发模式运行 `bun run dev`。应用使用本机 ad-hoc 签名，不含 Developer ID 签名或公证。构建会在系统临时目录签名并制成 DMG，然后将映像复制到项目。这样即使源码放在受文件同步服务管理的“文稿”中，也能得到可验证的签名。可对安装后的副本运行以下检查。

```bash
codesign --verify --deep --strict --verbose=2 "/Applications/LapChat Nexus.app"
codesign -dv --verbose=4 "/Applications/LapChat Nexus.app"
```

## 和 Windows 共用资料

- 主题、过滤规则、收藏和布局可在 Windows“设置 → 设置搬运”导出 JSON，再在 Mac 预览并导入。
- 正常退出两边的程序后，将 `history.sqlite` 和 `ledger.sqlite` 从 `%APPDATA%\laplace-chat-local` 拷贝到 `~/Library/Application Support/laplace-chat-local/`。如果已有 Mac 数据，先备份目标文件。若仍有 `-wal` 文件，请先确认数据库已完成正常关闭或使用 SQLite 备份。
- 匿名进房需要设备 Cookie。当前会话拿到它就能进房，系统同时可能询问是否允许加密保存。更新自用包后，这次提示可能早于扫码登录。
- 登录凭证 `session.bin` 在 Windows 依赖 DPAPI，在 Mac 依赖登录钥匙串。迁移时在 Mac 重新扫码。临时签名重打包或在开发版与发行版之间切换，系统可能重新询问钥匙串访问权限。本机条目名为 `LapChat Nexus Safe Storage`。读取失败时界面会提示重新登录；保存加密不可用时，该次登录只留在内存中。

## 窗口和提醒

主窗口关闭后应用退出。⌘H 隐藏窗口后从 Dock 恢复。预约或付款进行期间，关闭主窗口、退出应用及刷新界面均会先询问。⌘L 定位房间号或直播导航，⌘, 打开设置，⌥F 切换聚焦，⌃⌥L 解锁置顶弹幕窗。完整按键表在“设置 → 快捷键”。

开播提醒使用 macOS 通知，在“系统设置 → 通知”管理权限。专注模式可能延后或隐藏提醒。盒盖睡眠会暂停进程；预约是否过期按原有任务规则处理。窗口、通知、钥匙串及后台定时的实际验证情况见 [Mac 发行记录](release-0.2.6-macos.md)。
