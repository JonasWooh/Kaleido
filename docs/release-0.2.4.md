# Laplace Chat Nexus 0.2.4

> 当前测试入口已收敛为 `bun run test`、后台 `bun run test:integration` 和显式桌面 `bun run test:desktop`。下文旧命令仅记录当时验证，不再是当前可执行入口；覆盖范围以 README 为准。

本版修复 Windows 最小化恢复时界面层可能未恢复布局、可见性或重绘的问题。恢复时重新同步界面尺寸和层级，并请求重绘；最小化期间保留有效尺寸，避免把界面或视频裁成空区域。恢复操作保留界面草稿和正在播放的连接。

验证：类型检查、192 项逻辑测试、静音播放器集成测试通过。播放器测试覆盖真实最小化/恢复、界面层恢复、草稿保留及同一播放连接继续前进。用户报告的偶发整窗灰屏尚未在测试环境完整复现，仍需在实际机器长期使用确认。

本地体验：`bun run dev`。播放器回归：`bun run test:player`。

发行验证：已从 ZIP 解压目录静音启动程序，使用独立数据目录验证主界面、设置保存及重开、账本和词库 Worker，未记录渲染异常。ZIP 内应用归档与构建结果一致，ZIP 和 Setup 的 SHA-256 见 `dist/SHA256SUMS-0.2.4.txt`。

发行文件为 `LaplaceChatNexus-0.2.4-win-x64.zip` 和 `LaplaceChatNexus-0.2.4-win-x64-Setup.exe`。ZIP 完整解压一次，随后运行目录内的 `Laplace Chat Nexus.exe`。更新前退出旧版，避免同时运行多个版本；安装标识及原有数据目录保持兼容。发行文件未做代码签名。
