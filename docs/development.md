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
| `bun run typecheck` | 主进程、界面和 `scripts/*.mts` 的类型检查 |

悬停、排版和桌面测试见[本地测试](testing.md)。其他命令见 [package.json](../package.json)。

## 架构

React 界面通过 `src/preload/` 暴露的 `window.api` 调用主进程。`src/main/` 负责直播间连接、付款、播放、录像和本地存储。两端共享的类型和规则位于 `src/shared/`。各模块的入口见[代码分区与工作逻辑](architecture.md)。

## 打包

| 命令 | 产物 |
| --- | --- |
| `bun run package` | Windows x64 安装版、免安装版、解包目录、代码包和签名清单 |
| `bun run package:code` | 仅用于本地测试应用内更新，代码包和签名清单写到 `dist/local-test/`，不覆盖同版本的发布文件 |
| `bun run package:portable` | 单文件自解压版 |
| `bun run package:internal` | [内部测试版](../scripts/package-internal.mjs)，单独输出到 `dist/internal/` |

## 发布

用 `bun run release unreleased` 查看尚未发布的提交。发布前运行 `bun run release check` 核对底层指纹。指纹不变时已有用户可在应用内更新。指纹变化时所有用户都要重新安装，先说明影响并等用户同意。签名私钥保存在仓库外。步骤见[发布流程](../AGENTS.md#提交与发布)。

### 签名私钥

私钥默认在 `%USERPROFILE%\.kaleido\`，`KALEIDO_UPDATE_KEY` 可指向别处（指向 `.pem` 或 `.pem.dpapi` 都行，按文件内容判断格式）。Windows 上用 DPAPI 按当前 Windows 用户加密，存为 `update-signing-key.pem.dpapi`：这个用户运行的发布脚本照常签名，文件拷到别的电脑或别的账户上打不开。读写都经 `scripts/signing-key.mts`，私钥只在内存里，不打印、不写解密后的文件，也不出现在报错里；和 PowerShell 之间按原始字节走管道，这一侧的副本都是用完清零的 Buffer（Node 内部和 PowerShell 进程里的副本清不到，随进程结束回收）。

| 命令 | 作用 |
| --- | --- |
| `bun run update:key` | 只在第一次：生成新的一对，Windows 上直接写加密文件并读回核对，公钥写进 `src/main/update-key.ts`（会改变底层指纹）。已有私钥（任一格式）时拒绝 |
| `bun run update:key protect` | 把明文 `update-signing-key.pem` 转成加密文件：核对明文与 `update-key.ts` 的公钥是一对，写入，用同一入口读回、核对、试签一次。任一步失败都删掉新文件。明文保留 |
| `bun run update:key protect --remove-plain` | 同上，全部通过后删除明文。加密文件已经在时，按同样方式核对它（不改它），再删明文 |

默认保留明文，是因为 Mac 发布线（`macos-port`）也在这台电脑上签名，它那份旧版 `release-code.mjs` 只读明文；它那份旧版 `update-key.mjs` 找不到明文时会生成一对新密钥，改写 Mac 线的 `update-key.ts`（Mac 的底层指纹随之改变）。所以加 `--remove-plain` 之前，先把 `scripts/signing-key.mts` 和新版 `release-code.mjs`、`update-key.mjs` 带到 `macos-port`，或者确定以后不在本机签 Mac 版。两种结果命令都会提示一行。

`bun run package` / `package:code` 先读加密文件，没有再读明文（读明文时提示一行，建议执行 protect；加密文件旁边还有明文时也提示一行）。加密文件已存在但打不开时直接报错，不退回明文。配对核对不变：不是 `update-key.ts` 里那一对就停下。非 Windows 没有 DPAPI：明文照旧可用，protect 和读加密文件会报错说明。

离线备份：加密文件绑定本机的这个 Windows 用户，重装系统、换电脑、管理员重置密码后都打不开，所以它不能当备份。建议另存一份离线备份（例如加密的 U 盘或口令保护的压缩包），平时不接在电脑上，也不放在同步盘、网盘或会被自动备份的目录。执行 `--remove-plain` 前确认这份备份还在。备份用明文还是另行加密，由发布者自己决定。删除明文只是普通删除（不进回收站，也不覆写）：之前被同步盘或备份工具拷走的副本、磁盘上的残留不会因此消失，需要时自行处理。

版本提交更新 `package.json`，新增 `docs/release-<版本>.md`，同步 README 的版本徽章、当前版本、发布页和两处下载源的安装版与免安装版直链。用 `bun run release version` 检查。

**每个正式版都运行 `bun run package`**，同时生成当前版本的 Windows x64 安装版、免安装 ZIP、应用内更新包和签名清单。四个文件齐全后，`bun run release sums <版本>` 才生成校验文件和发布命令。`bun run package` 同时写下 `dist/Kaleido-<版本>-build.json`（打包时的提交、工作区是否干净、四个文件的 SHA-256）；sums 核对四个文件来自同一次打包、打包时工作区干净且就是当前 HEAD，并从 ZIP 里取出 `resources/app.asar` 和清单比对。之后运行 `bun run release smoke`：用同版本的 Electron 启动 `dist/win-unpacked` 里的 `app.asar`，临时数据目录，不显示窗口，拦下主进程的 `fetch` 和页面的网络请求，核对页面从 `file://` 加载、没有 CSP 报错、两个 Worker 可用、退出时保存设置。同步镜像后更新 CNB 仓库首页的下载链接，让首次使用者能直接下载最新版。

发布机通过 [CNB 官方 CLI](https://docs.cnb.cool/zh/develops/cnb-cli.html) 登录一次（`bun x --bun --package @cnbcool/cnb-cli@1.25.46 cnb login --host cnb.cool`）。`bun run release sums <版本>` 输出的发布命令会在 GitHub 发布成功后执行 `bun run release mirror <版本>`。镜像仅接收已发布并校验过的文件和说明，另存一份原样签名清单为 `latest.json`。同步中断可单独重跑镜像命令。最后用 `bun run release verify <版本>` 分别验证两个来源的检查、下载和启动选择。

项目以 GPL-3.0 发布（2026-12-15 起，见根目录 `LICENSE`）。发出去的每个安装包都要能找到对应的源码：GitHub 发布页自带该版本的源码包；CNB 的发布说明和仓库首页要写上 GitHub 仓库地址。安装包里带一份 `LICENSE`（`build.files`，不影响底层指纹）。

`electron-vite build` 时主进程和预加载脚本生成不带引用的源码映射（`sourcemap: 'hidden'`），不打进安装包；`bun run dev` 不生成。`bun run package` 把它们存到 `dist/Kaleido-<版本>-sourcemaps/`，只留在本机，用来对照使用者发来的 `logs/main.log` 里的堆栈。内部测试版不生成。

底层指纹里的 Electron 版本取自 `node_modules/electron/package.json`，并和实际会被打包的 `node_modules/electron/dist/version` 比对；两者不同（升级后没运行 `bun node_modules/electron/install.js`）时指纹计算直接报错。

## 文档

- [文档导航](index.md) · [功能细则](features.md) · [首次启动引导](onboarding.md)
- [功能路线](roadmap.md) · [启动测量](startup.md) · [性能检查](performance.md)
- [界面文字](ui-text-style.md) · [样式刻度](ui-scale.md) · [底色与描边](ui-surface.md)
