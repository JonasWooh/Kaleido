# 开发说明

项目使用 Electron、Vite、React 和 TypeScript。只需安装 [Bun](https://bun.sh)，脚本里的 `node` 由 Bun 执行。

## 从源码运行

在项目根目录运行：

```powershell
bun install
bun node_modules/electron/install.js   # 仅首次运行时下载 Electron
bun run dev
```

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `bun run test:changed` | 按改动运行检查，推送前自动执行 |
| `bun run test:changed -- --plan` | 只看检查清单和触发文件 |
| `bun run test` | 仅运行类型检查和逻辑测试 |
| `bun run test:all` | 运行类型检查、逻辑测试和全部后台集成场景 |
| `bun run test:integration -- --suite=chat,player` | 仅运行指定场景 |
| `bun run build` | 编译到 `out/`，不生成安装包 |

悬停、排版和桌面测试见[本地测试](testing.md)。其他命令见 [package.json](../package.json)。

## 架构

React 界面通过 `src/preload/` 暴露的 `window.api` 调用主进程。`src/main/` 负责直播间连接、付款、播放、录像和本地存储。两端共享的类型和规则位于 `src/shared/`。各模块的入口见[代码分区与工作逻辑](architecture.md)。

## 打包

| 命令 | 产物 |
| --- | --- |
| `bun run package` | Windows x64 安装版、免安装版、解包目录、代码包和签名清单 |
| `bun run package:code` | 仅用于本地测试应用内更新，生成代码包和签名清单 |
| `bun run package:portable` | 单文件自解压版 |
| `bun run package:internal` | [内部测试版](../scripts/package-internal.mjs)，单独输出到 `dist/internal/` |

## 发布

用 `bun run release unreleased` 查看尚未发布的提交。发布前运行 `bun run release check` 核对底层指纹。指纹不变时已有用户可在应用内更新。指纹变化时所有用户都要重新安装，先说明影响并等用户同意。签名私钥保存在仓库外。步骤见[发布流程](../AGENTS.md#提交与发布)。

版本提交更新 `package.json`，新增 `docs/release-<版本>.md`，同步 README 的版本徽章、当前版本、发布页和两处下载源的安装版与免安装版直链。用 `bun run release version` 检查。

**每个正式版都运行 `bun run package`**，同时生成当前版本的 Windows x64 安装版、免安装 ZIP、应用内更新包和签名清单。四个文件齐全后，`bun run release sums <版本>` 才生成校验文件和发布命令。同步镜像后更新 CNB 仓库首页的下载链接，让首次使用者能直接下载最新版。

发布机通过 [CNB 官方 CLI](https://docs.cnb.cool/zh/develops/cnb-cli.html) 登录一次（`bun x --bun --package @cnbcool/cnb-cli@1.25.46 cnb login --host cnb.cool`）。`bun run release sums <版本>` 输出的发布命令会在 GitHub 发布成功后执行 `bun run release mirror <版本>`。镜像仅接收已发布并校验过的文件和说明，另存一份原样签名清单为 `latest.json`。同步中断可单独重跑镜像命令。最后用 `bun run release verify <版本>` 分别验证两个来源的检查、下载和启动选择。

项目以 GPL-3.0 发布（2026-12-15 起，见根目录 `LICENSE`）。发出去的每个安装包都要能找到对应的源码：GitHub 发布页自带该版本的源码包；CNB 的发布说明和仓库首页要写上 GitHub 仓库地址。安装包里带一份 `LICENSE`（`build.files`，不影响底层指纹）。

## 文档

- [文档导航](index.md) · [功能细则](features.md) · [首次启动引导](onboarding.md)
- [功能路线](roadmap.md) · [启动测量](startup.md) · [性能检查](performance.md)
- [界面文字](ui-text-style.md) · [样式刻度](ui-scale.md) · [底色与描边](ui-surface.md)
