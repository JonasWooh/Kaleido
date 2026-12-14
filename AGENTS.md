# Kaleido

改完跑 `bun run test:changed`：类型、逻辑、样式刻度与底色、界面文字的字数与用词，并按改动加跑悬停（含控件高度、图标线宽和字重）和排版场景。push 时钩子也会跑它。

## 交付

- 改完告诉用户怎么试：通常 `bun run dev`，加上相关的测试命令。
- 不打包，除非用户要求。

## 界面

- 文字：一处只说一件事；不讲原理，不安抚。付款、隐私和删了找不回的说明可以写全。写法和例子见 `docs/ui-text-style.md`。
- 样式：间距、圆角、字号怎么选见 `docs/ui-scale.md`；底色分层、描边和颜色见 `docs/ui-surface.md`。

## 提交与发布

- 功能完成并通过检查后提交并 push，不用再问；进行中的和零星小改不自动 push。
- push 不等于发布。push 后回复里写「已推送，尚未发布」，附 `bun run release unreleased` 的列表，问用户要不要发布。「发布」「发版」「部署」「推送更新」都指发布。
- 发布只在用户同意后做：`bun run release check`（它说指纹变了时，先告诉用户所有安装都要重装，等同意）→ 版本提交（`package.json` 的版本、照上一份写 `docs/release-<版本>.md`、README 里的版本）→ `bun run package:code`（指纹变了用 `bun run package`）→ 运行 `bun run release sums <版本>` 给出的 `gh release create`，说明照上一个发布写 → `bun run release verify <版本>`，结果补进发行记录并 push → 汇报发布页、大小、指纹、检查和没验证到的。
- 签名私钥不打印、不复制、不提交、不上传。找不到，或和代码里的公钥不是一对时，停下来告诉用户，不重新生成。

## macOS 分支（`macos-port`）

这个分支在 `main` 之上加了 macOS 的适配，做法和边界见 `docs/dev-macos-sync-2026-12-12.md`。在这里工作时：

- **不要改启动入口和 Windows 的打包设置**：`src/main/boot.ts`、`code-bundle.ts`、`user-data.ts`、`update-key.ts`、`build/icon.ico`，以及 `package.json` 里 `build` 的 `win`、`nsis`、`portable` 和两个平台共用的字段。它们决定 Windows 的底层指纹，改了之后并回 `main` 时所有 Windows 用户都要重新下载安装。Mac 需要的差别放在这些文件之外。改完用 `bun run release check --no-tests` 核对，Windows 指纹应和最近一个发布的清单一致；Mac 的指纹用 `runtimeId(process.cwd(), 'darwin')`。
- **打包**：用户明确要求时执行 `bun run package:mac`，交付 `dist/Kaleido-<版本>-mac-<架构>.dmg` 和 `.zip`。测试包是 ad-hoc 签名、未公证。`bun run package` 和 `package:internal` 只打 Windows 包。
- **发布**：一个发布只有一个代码包。要让 Mac 也能在应用内更新，发布必须从含有 Mac 代码的提交构建，先在 Mac 上跑过 `bun run test:all`，再用 `bun scripts/release-code.mjs --platforms=win32,darwin` 多签一份 `Kaleido-<版本>-update-mac.json` 一起上传。不带这个选项的发布在 Mac 上只是一个链接。
- **测试**：`bun run test:all` 使用隐藏窗口，可以在用户使用电脑时运行。`bun run test:desktop` 会在前台显示窗口并夺走焦点约 40 秒：先告诉用户，等用户回复可以开始后再启动，失败后重跑也要再问一次；用户同时在用电脑时它会在聚焦处超时。开发模式（`bun run dev`）使用真实的数据目录；只为检查而启动时要隔离 `userData`。
- 界面上出现按键名的地方用 `keyLabel(...)`（`src/shared/keys.ts`），不要写死 `Ctrl`、`Alt`。
