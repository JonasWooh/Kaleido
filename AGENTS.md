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
