# Laplace Chat Nexus 0.2.0

> 当前测试入口已收敛为 `bun run test`、后台 `bun run test:integration` 和显式桌面 `bun run test:desktop`。下文旧命令仅记录当时验证，不再是当前可执行入口；覆盖范围以 README 为准。

项目与应用统一更名为 **Laplace Chat Nexus**。此版本包含独轮车条件暂停、风险词典、自然断句、主播弹幕预约条件，以及后续播放连续性和启动优化。详细变更见 [自动化与运行逻辑](automation-and-runtime.md) 和 [运行优化记录](runtime-optimization-2026-10-31.md)。

## Windows x64 发行文件

- `dist/LaplaceChatNexus-0.2.0-win-x64.zip`：完整解压一次，之后运行解压目录中的 `Laplace Chat Nexus.exe`；同目录的资源文件必须保留。
- `dist/LaplaceChatNexus-0.2.0-win-x64-Setup.exe`：当前用户安装版，可选择安装目录；安装项和快捷方式名称为 `Laplace Chat Nexus`。
- `dist/SHA256SUMS-0.2.0.txt`：两个发行文件的 SHA-256 校验值。

项目包名为 `laplace-chat-nexus`。保留安装标识 `local.laplace-chat.desktop`，以便旧安装识别升级；默认本地数据仍使用 `%APPDATA%\laplace-chat-local`，继续读取原有登录、设置、收藏、历史和账本。显式指定 `--user-data-dir` 的隔离目录继续有效。项目工作目录仍为 `G:\Code_Repo\LaplaceChat`。

安装包和 EXE 尚未配置代码签名证书，Windows 可能显示发布者未知。图标沿用现有 Electron 默认图标。

## 检查

- `bun run typecheck` 通过。
- `bun run test`：186 项逻辑检查及 Electron 存储、账本检查通过。
- `bun run test:ui`：独轮车、SC、播放器、置顶窗四组检查通过。
- `bun run package`：生成 ZIP 与 Setup，EXE 产品名称和描述均为 `Laplace Chat Nexus`，版本为 `0.2.0.0`。
- 实际发行 EXE 使用隔离数据目录启动；标题、主界面、设置和账本按需加载通过，无捕获到的 renderer 异常。未读取真实账号或发送弹幕、订单。
- 隔离升级检查确认默认数据目录、浏览器存储目录继续使用旧位置，并读回旧设置；显式 `--user-data-dir` 在实际 EXE 检查中也保持有效。
- ZIP 内 EXE 和 `app.asar` 的 SHA-256 与解包目录一致。应用归档包含后台历史工作线程，不含测试、诊断、用户数据或源码仓库。

初次在受限执行环境中运行 Electron 检查时被 Windows 沙箱拒绝启动，改在正常进程权限下运行隔离检查后通过；未修改系统 ACL。打包工具缓存放在仓库的 `test-results/electron-builder-cache`。

## 本地命令

```powershell
Set-Location 'G:\Code_Repo\LaplaceChat'
bun run dev
```

重跑检查或重新打包：

```powershell
bun run typecheck
bun run test
bun run test:ui
bun run package
```
