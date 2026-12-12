# 更新后的交付要求

完成修改后，运行与改动相关的检查，并向用户提供可直接执行的本地测试命令。通常使用 `bun run dev` 启动开发模式供用户体验，需要时补充相应的自动测试命令。

默认不编译生产版本、不打包，也不为每次修改保留应用包。检查确实需要构建时，可执行相应的测试构建；只有用户明确要求保留一份编译打包版本时，才执行 `bun run package`，生成 Windows x64 ZIP 目录免安装版和 Setup 安装版。向用户发布新版本按下面的「发布」进行。

用户明确要求打包时，交付 `dist/Kaleido-<版本>-win-x64.zip` 与 `dist/Kaleido-<版本>-win-x64-Setup.exe` 的本地文件链接，并说明检查结果。ZIP 只需完整解压一次，之后运行其中的 `Kaleido.exe`。单文件 portable 仅在用户明确要求时使用 `bun run package:portable`。编译输出 `out/` 不能替代可运行应用包；若打包失败，应明确报告原因。

## 提交与远端同步

每个功能彻底完成并通过相关检查后，默认提交并 push 到当前项目的 GitHub 远端，无需再次询问。初版、进行中的实现以及零星小修小改不自动 push；用户明确要求时仍按要求推送。

**push 不等于发布。** 已安装的应用只从 GitHub Releases 的最新发布取更新，`main` 上的提交到不了用户手里。push 一个完成的功能之后，回复里要写明「已推送，尚未发布」，列出上一个发布之后还没发布的提交，并问用户要不要按下面的「发布」发一个新版本。用户同意之前不发布。用户说「发布」「部署」「发版」「推送更新」，指的都是下面的发布，不是 push。

## 发布（应用内增量更新）

默认只发代码包：已装 1.2.0 及以后版本、底层指纹相同的用户，在 设置 → 关于 →「检查更新」里下载约 2.3 MB 就能更新。只有底层指纹变了（所有用户都要重新下载安装），或用户明确要求带安装包时，才发完整包。做法和取舍见 `docs/roadmap.md` 文末「应用内增量更新」；1.2.1、1.2.2 是照这个流程发的（`docs/release-1.2.2.md`，GitHub 上的 `v1.2.2`）。

1. **前提**：工作区干净，要发布的提交都已 push，`bun run test:all` 在这份代码上通过。先 `git fetch --tags`，再用 `git log v<上一版>..HEAD --oneline` 列出这次的变化。
2. **判断能不能只发代码包**：比较本机的底层指纹和上一个发布的指纹。
   - 本机：`bun -e "import { runtimeId } from './scripts/runtime-id.mts'; console.log(runtimeId(process.cwd()))"`
   - 上一个发布：`gh release download v<上一版> -p "*-update.json" -O -`，看 `manifest` 里的 `runtime`。

   相同就只发代码包。不同说明改了 Electron 版本、`scripts/runtime-id.mts` 里 `BOOT_SOURCES` 列出的启动入口文件、`package.json` 的 `build` 或 `build/icon.ico`：先告诉用户这次所有已安装的用户都得重新下载安装，用户同意后才发完整包。平时能不动这些文件就不动。
3. **版本提交**：`package.json` 的版本号加一（只发代码包的通常加第三位）；新增 `docs/release-<版本>.md`，结构照上一份（自上一版以来的变化、产物与运行、底层指纹、检查与边界）；README 的版本徽章、「下载使用」「平台与发行状态」和 `docs/index.md` 的当前版本与发行快照改到新版本。提交 `release: <版本> - <一句话>` 并 push。
4. **打包**：只发代码包用 `bun run package:code`；完整包用 `bun run package`，它同时生成代码包和清单，也要一起上传。核对输出里的 runtime 和第 2 步一致，再生成 `dist/SHA256SUMS-<版本>.txt`（每个要上传的文件一行 `<sha256>  <文件名>`）。
5. **建发布**：`gh release create v<版本> --target <版本提交的完整 SHA> --title "Kaleido <版本>" --notes-file <说明文件>`，附上 `Kaleido-<版本>-code.asar.gz`、`Kaleido-<版本>-update.json`、`SHA256SUMS-<版本>.txt`，完整包再加 ZIP 和 Setup。不建草稿、不标预发布：应用只读 `releases/latest`。说明文件写在临时目录，格式照 `v1.2.2`：开头写明只通过应用内更新发布、没有安装包，已安装的怎么更新，新用户先去最近一个带安装包的发布（目前是 `v1.2.0`）安装；然后是变化、文件与校验值、检查结果和没有验证到的。
6. **发布后核对**：`releases/latest` 指向新标签；从 GitHub 下载刚上传的文件，SHA-256 和本机一致；用应用里同一份检查、下载和启动选择的代码（`src/main/update-check.ts`、`update-install.ts`、`code-bundle.ts`）在临时目录里对这个发布跑一遍：指纹相同的旧版本查到新版本并得到「可在应用内更新」，已经是新版本的查不到，下载的文件通过签名和两层 SHA-256。结果补进发行记录，提交 `docs: <版本> is published ...` 并 push。
7. **汇报**：发布页链接、代码包大小、底层指纹、检查结果和没有验证到的部分。

签名私钥在仓库之外（默认 `%USERPROFILE%\.kaleido\update-signing-key.pem`，可用 `KALEIDO_UPDATE_KEY` 指定），不打印、不复制、不提交、不上传。找不到私钥，或打包脚本报告它和代码里的公钥不是一对时，停下来告诉用户，不要设法重新生成：换了密钥，那次发布所有已安装的用户都要手动重装一次。

## macOS 分支（`macos-port`）

这个分支在 `main` 之上加了 macOS 的适配，做法和边界见 `docs/dev-macos-sync-2026-12-12.md`。在这里工作时：

- **不要改启动入口和 Windows 的打包设置**：`src/main/boot.ts`、`code-bundle.ts`、`user-data.ts`、`update-key.ts`、`build/icon.ico`，以及 `package.json` 里 `build` 的 `win`、`nsis`、`portable` 和两个平台共用的字段。它们决定 Windows 的底层指纹，改了之后并回 `main` 时所有 Windows 用户都要重新下载安装。Mac 需要的差别放在这些文件之外。改完用上面第 2 步的命令核对，Windows 指纹应和最近一个发布的清单一致；Mac 的指纹用 `runtimeId(process.cwd(), 'darwin')`。
- **打包**：用户明确要求时执行 `bun run package:mac`，交付 `dist/Kaleido-<版本>-mac-<架构>.dmg` 和 `.zip`。测试包是 ad-hoc 签名、未公证。`bun run package` 和 `package:internal` 只打 Windows 包。
- **发布**：一个发布只有一个代码包。要让 Mac 也能在应用内更新，发布必须从含有 Mac 代码的提交构建，先在 Mac 上跑过 `bun run test:all`，再用 `bun scripts/release-code.mjs --platforms=win32,darwin` 多签一份 `Kaleido-<版本>-update-mac.json` 一起上传。不带这个选项的发布在 Mac 上只是一个链接。
- **测试**：`bun run test:all` 使用隐藏窗口，可以在用户使用电脑时运行。`bun run test:desktop` 会在前台显示窗口并夺走焦点约 40 秒：先告诉用户，等用户回复可以开始后再启动，失败后重跑也要再问一次；用户同时在用电脑时它会在聚焦处超时。开发模式（`bun run dev`）使用真实的数据目录；只为检查而启动时要隔离 `userData`。
- 界面上出现按键名的地方用 `keyLabel(...)`（`src/shared/keys.ts`），不要写死 `Ctrl`、`Alt`。
