# Kaleido

只改 README、AGENTS、docs 下的说明或文档图片，直接校对内容和链接，跳过测试命令。其他改动跑一次 `bun run test:changed`，它按文件选择类型、逻辑、样式、文字、悬停和排版检查。无需再逐项运行，push 时钩子会核对并复用相同的通过结果。检查范围见 [本地测试](docs/testing.md)。

临时界面测量和截图用 [离屏检查](docs/testing.md#离屏检查)。从 Node 等待子进程退出，日志写文件。不要从 PowerShell 直接启动临时 Electron 脚本，避免管道断开后反复弹出报错。

## 交付

- 改完告诉用户怎么试：通常 `bun run dev`，加上相关的测试命令。
- 日常开发不打包，除非用户要求。用户同意正式发布后，每个版本都打完整包。

## 界面

- 文字：一处只说一件事；不讲原理，不安抚。付款、隐私和删了找不回的说明可以写全。写法和例子见 `docs/ui-text-style.md`。
- 样式：间距、圆角、字号怎么选见 `docs/ui-scale.md`；底色分层、描边和颜色见 `docs/ui-surface.md`。
- 交互：打磨单个控件用 `$emil-design-eng`，审查已有动效用 `$improve-animations review`，多个元素一起动用 `$choreograph`，极端数据排版用 `$break-ui`。沿用项目的[动效原则](docs/interaction.md#动效原则)和离屏检查，适用范围见[界面设计审查](docs/ui-design-review.md)。

## 提交与发布

- 功能完成并通过检查后提交并 push，不用再问；进行中的和零星小改不自动 push。
- push 不等于发布。push 后回复里写「已推送，尚未发布」，附 `bun run release unreleased` 的列表，问用户要不要发布。「发布」「发版」「部署」「推送更新」都指发布。
- 仅在用户同意后发布。运行 `bun run release check`，指纹变了时先告诉用户所有安装都要重装，等同意。
- 版本提交更新 `package.json`、`docs/release-<版本>.md`、README 里的版本和两处下载源的直链。每次正式发布都用 `bun run package` 同时生成 Windows x64 安装版、免安装 ZIP、应用内更新包和签名清单。指纹不变也要提供两个完整包。
- 运行 `bun run release sums <版本>` 给出的 GitHub 发布和 CNB 镜像命令，说明照上一个发布写。更新 CNB 国内下载页，运行 `bun run release verify <版本>`，结果补进发行记录并 push。汇报发布页、大小、指纹、检查和没验证到的。
- 签名私钥不打印、不复制、不提交、不上传。找不到，或和代码里的公钥不是一对时，停下来告诉用户，不重新生成。

## macOS 分支（`macos-port`）

Mac 版在这个分支上开发和发布，不并回 `main`；`main` 的改动合进来（`git merge origin/main`）。做法见 `docs/dev-macos-release-line-2026-12-13.md`。

- **发布各走各的**：Windows 只从 `main` 发（`v<版本>`，GitHub 的「最新发布」）；Mac 只从这里发（`mac-v<版本>`，不是最新发布）。在这个分支上，上面「提交与发布」里的每条 `bun run release …` 都加 `--mac`，推送后的未发布列表也是；不跑 `bun run package:code` 和 `bun run package`。
- **Mac 发布**（用户同意后）：`bun run release check --mac`（它说要发完整包时，先告诉用户所有 Mac 安装都要重装，等同意）→ 问用户这份代码在 Mac 上跑过 `bun run test:all` 没有，脚本查不了 → 版本提交并 push（`package.json` 的版本、`docs/release-mac-<版本>.md`、README「平台与发行状态」里写成 `` Mac 当前版本 `<版本>` ``，脚本按这几个字检查）→ `bun run package:code:mac`（在有私钥的电脑上，不限系统，产物在 `dist/mac/`）→ `bun run release smoke --mac`（按打包后的方式启动这份代码一次，不显示窗口；Mac 的完整包打好后用 `--asar=<应用里的 app.asar>` 再查一次）→ 发完整包时，用户在 Mac 上拉到版本提交、`bun install --frozen-lockfile` 后 `bun run package:mac`，把 DMG 和 ZIP 拷进这里的 `dist/mac/` → `bun run release sums <版本> --mac`：它会列出没放进来的完整包，缺了不报错，发完整包时四个文件都要在；运行它给出的 `gh release create`，`--latest=false` 不能去掉 → `bun run release verify <版本> --mac`，结果补进发行记录并 push → 汇报，写明打包后的 Mac 应用有没有实际更新过一次。
- **Mac 指纹两边要一样**：它在打 DMG 的 Mac 上写进应用，在签清单的电脑上写进清单，输入里有装在 `node_modules` 的 Electron 版本。两边都在同一个提交、用 `bun install --frozen-lockfile` 安装；不一样时没有检查会报错，装好的 Mac 只会看到发布页链接。发完整包前让用户在 Mac 上跑 `bun -e "import { runtimeId } from './scripts/runtime-id.mts'; console.log(runtimeId(process.cwd(), 'darwin'))"`，和 `release check --mac` 打印的对一下。
- **版本号**：只要比上一个 Mac 发布大，不必等于 `main` 的；发行记录写明基于 `main` 的哪个版本。合并 `main` 时 `package.json` 的版本取较大的。
- **合并 `main`**：界面文字取 `main` 的，句子里的按键名换成 `keyLabel(...)`（`src/shared/keys.ts`），不写死 `Ctrl`、`Alt`。`onboarding.ts` 的 `TOUR_STEPS`、`ROOM_GUIDE` 原样保留，按键名在显示时换。文字因此和 `main` 不同的，从 `tests/ui-text-known.json` 去掉对应条目。文档里的按键写成 `Windows／Mac` 两种，取值见 `src/shared/keys.ts`。
- **启动入口**（`src/main/boot.ts`、`code-bundle.ts`、`user-data.ts`、`update-key.ts`）能不改就不改：改了所有 Mac 安装都要重装，以后合并 `main` 也容易冲突。Windows 的打包设置（`package.json` 里 `build` 的 `win`、`nsis`、`portable`，`build/icon.ico`）不改。
- **打包**：用户明确要求时执行 `bun run package:mac`（只能在 Mac 上），交付 `dist/Kaleido-<版本>-mac-<架构>.dmg` 和 `.zip`，ad-hoc 签名、未公证。
- **Mac 自己的样式**写在 `src/renderer/src/styles/mac.css`（最后引入），不改 `main` 的样式文件。常驻在界面上的元素不要用 `backdrop-filter`：有它在，Chromium 在 Mac 上就不能把视频交给系统图层，要自己重画整个窗口（`docs/dev-macos-performance-2026-12-18.md`）。
- **测试**：`bun run test:all` 使用隐藏窗口，可以在用户使用电脑时运行。需要显卡的性能实验用 `bun tests/research/video-in-dom.cjs e3 --local --unseen …`，窗口全透明、不接收鼠标和焦点，同样可以在用户使用电脑时运行；不要用别的办法把测试窗口放到屏幕外，macOS 会把它移回屏幕上。`bun run test:desktop` 会在前台显示窗口并夺走焦点约 40 秒：先告诉用户，等用户回复可以开始后再启动，失败后重跑也要再问一次；用户同时在用电脑时它会在聚焦处超时。开发模式（`bun run dev`）使用真实的数据目录；只为检查而启动时要隔离 `userData`。