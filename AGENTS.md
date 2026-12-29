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
