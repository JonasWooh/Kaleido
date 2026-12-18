# Mac 发布线（2026-12-13）

Mac 版要和 Windows 一样在应用内更新，又不把 `macos-port` 并回 `main`：两个系统能用的特性和值得做的优化不同，代码会一直是两份。这里记下怎么让两份代码各自发布、各自更新，以及为此合入 `main` 1.2.7 的情况。

背景见 [macOS 同步记录](dev-macos-sync-2026-12-12.md) 第 1 节：指纹和清单已经按平台分开，但那时假设「一个发布只有一个代码包」，Mac 的应用内更新要等分支并回 `main` 才生效。这个假设现在不成立，那一节从「一个代码包，每个平台一份签名清单」起的内容由本文取代。

## 为什么不能放进同一个发布

- **代码包的文件名是启动入口定的。** `code-bundle.ts` 要求清单里的文件名是 `Kaleido-<版本>-code.asar.gz`。两份代码的包内容不同，同一个发布里放不下两个同名文件。改这个文件会改 Windows 指纹，所有 Windows 安装都要重装。
- **Windows 只问「最新发布」。** 已安装的每一份 Windows 版都请求 `releases/latest`，整个仓库只有一个。

所以分开的是发布，不是文件名，启动入口一个字没动。

## 做法

| | Windows | Mac |
| --- | --- | --- |
| 分支 | `main` | `macos-port` |
| 标签 | `v<版本>` | `mac-v<版本>` |
| GitHub 的「最新发布」 | 是 | 否（`gh release create --latest=false`） |
| 应用怎么找 | `releases/latest`，一次请求 | 列出 `mac-v` 开头的标签，取版本最高的；比当前新才读它的发布 |
| 清单 | `Kaleido-<版本>-update.json` | `Kaleido-<版本>-update-mac.json` |
| 本机产物 | `dist/` | `dist/mac/` |
| 发行记录 | `docs/release-<版本>.md` | `docs/release-mac-<版本>.md` |
| 发布命令 | `bun run release …` | `bun run release … --mac` |

- **各看各的**（[update-check.ts](../src/main/update-check.ts) 的 `releaseLine`）。Mac 不请求 `releases/latest`；Windows 即使被给到一个 Mac 标签，也读不出版本号，按「没有新版本」处理。下载时同样只接受自己这条线的标签（[update-install.ts](../src/main/update-install.ts)）。清单的名字也分开，传错地方的文件不会被另一边读到。
- **Mac 查标签而不是翻发布列表。** 标签列表每条几百字节，只含 Mac 的；翻发布列表要带上所有 Windows 发布和它们的文件，一次几百 KB，而且 Windows 发得多了 Mac 的发布会被挤出第一页。代价是有新版本时多一次请求（标签列表、那个标签的发布，再加清单）。
- **版本号各自递增。** Mac 的版本只要求比上一个 Mac 发布大，可以和 `main` 的数字相同，内容不必相同；发行记录写明基于 `main` 的哪个版本。版本号格式仍是 `x.y.z`，由启动入口检查。
- **私钥不用离开发布用的电脑。** 代码包是 JavaScript 和资源，不分系统。`bun run package:code:mac` 在任何系统上都能从这个分支构建并签出 Mac 清单；在 Windows 上它借用一份 Windows 应用的目录取出代码包，这份目录不发布。DMG 和 ZIP 仍然只能在 Mac 上打（`bun run package:mac`），第一次发布和 Mac 指纹变化时才需要。
- **`main` 上的发布流程没有变。** 不带 `--mac` 时脚本的行为和 `main` 一样，并且 `check` 要求当前提交就是 `origin/main`，在这个分支上会拒绝：Windows 不会从 Mac 的代码发布。

取舍：

- 发布有了两条线，发布页上 Windows 和 Mac 的版本混排。另开一个只放 Mac 发布的仓库可以不改检查逻辑，但说明、链接和发布页要维护两处，没有选。
- Mac 用户要先装一次带启动入口的 DMG，之后才是应用内更新。Mac 指纹（Electron 版本、启动入口、`package.json` 里 `build` 的 `mac`、`dmg` 和两个平台共用的字段、图标、entitlements）变化时要再装一次。
- 只看版本最高的那个标签：它的发布还没出来、是草稿或预发布时，Mac 查到的是「没有新版本」，不会退到下一个标签。
- Mac 指纹在两台电脑上各算一次：打 DMG 的 Mac 把它写进应用，签清单的电脑把它写进清单。输入里有装在 `node_modules` 里的 Electron 版本，所以两边要在同一个提交、用 `bun install --frozen-lockfile` 安装。不一致时没有任何检查会报错，装好的 Mac 只会看到发布页链接。发完整包前在两边各跑一次 `bun -e "import { runtimeId } from './scripts/runtime-id.mts'; console.log(runtimeId(process.cwd(), 'darwin'))"`，输出要相同。
- 在 Windows 上构建的 Mac 代码包里，启动入口那一份写着 Windows 的指纹。它不会运行：运行的是装在应用里的启动入口，它只从代码包加载 `out/main/index.js`。
- `release-code.mjs` 一次只为一个平台签名（`--platform=darwin`），不能再给一个代码包签两份清单。

## 合入 `main` 1.2.7

`git merge main`，16 个文件冲突，合并提交 `58dbdec`。`main` 这段时间重写了界面文字，加了字数和用词检查（`tests/ui-text-rules.test.ts`），冲突几乎都在这里。

- **界面文字取 `main` 的**，句子里的按键名换回 `keyLabel(...)`。
- **引导原样保留**。`TOUR_STEPS`、`ROOM_GUIDE` 和 `main` 一字不差，字数检查看的就是这份原文；Mac 的按键名在显示时替换（`src/shared/keys.ts` 的 `platformKeys`）。测试检查 Mac 上不会剩下 `Ctrl+`、`Alt+`：`main` 以后在引导里写了表里没有的按键，这项会失败。
- **Mac 自己的文字按新的写法改短**：录像设置里的说明压成一行；应用菜单的「关于 / 隐藏 / 退出 Kaleido」是系统约定的名称，应用名改为填入。
- **更新的文字两边相同**。Mac 不再读 Windows 的发布，「这个发布没有给 Mac 的清单」那几句不再需要。
- `tests/ui-text-known.json` 去掉三条：这三处在这个分支上用了 `keyLabel`，文字和 `main` 不同，也不再超长。

`main` 在这段时间新增的代码里没有按系统写死的按键判断或平台分支，监控室的 `Alt+1…9` 走的是已有的 `roomShortcut`。

## 验证

在 Windows 上（这次的改动都在这里做）：

| 检查 | 结果 |
| --- | --- |
| `bun run test:all`（Windows） | 通过，311.97 秒：类型检查、700 项逻辑测试、全部后台集成场景（含 `main` 新增的监控室发弹幕） |
| Windows 指纹 | 合并后仍是 `1fbf3672e33a8194`，和已发布的 `v1.2.7` 清单一致；Mac 指纹仍是 `77ec3cb26e3761e3` |
| 检查与下载的逻辑测试 | Mac 取版本最高的 `mac-v` 标签（不是列表里最后一个），不请求 `releases/latest`；已是最新时只有一次请求；标签没有发布、草稿、预发布都当作没有新版本；没有任何 Mac 发布时，手动检查报「还没有发布的版本」，自动检查不出声；Windows 被给到 Mac 标签时不当作新版本；两边都拒绝对方的标签，不发请求 |
| 应用自己的检查，对真实仓库只读运行 | Windows 1.2.6 查到 1.2.7、可在应用内更新，请求和原来一样是两次（`releases/latest`、清单）；Mac 只请求了 `mac-v` 的标签列表，报「还没有发布的版本」。GitHub 返回的标签列表、按标签取的发布（含草稿和预发布标记、文件名）和代码读的格式一致，没有发布的标签返回 404 |
| `bun run package:code:mac` | 在 Windows 上构建、取出代码包并核对版本和入口，在「找不到签名私钥」处停下（故意指向不存在的私钥，没有用真私钥签任何东西） |
| 签名、输出位置和校验值 | 在临时副本里用一次性密钥：只写出 `dist/mac/` 下的代码包和 `-update-mac.json`，清单通过应用自己的验签，指纹是 Mac 的，`release sums --mac` 给出带 `--latest=false` 的 `gh release create mac-v…` |
| `bun run release unreleased --mac`、`check --mac` | 对真实仓库只读运行：报告还没有 Mac 发布、第一次要发完整包；不带 `--mac` 的 `check` 在这个分支上拒绝 |

没有做的：

- 没有发布任何东西，没有用真私钥签名。`release verify --mac` 要有一个真实的 Mac 发布才能跑。
- 合并后的代码没有在 Mac 上运行过。界面文字、菜单和按键名的改动要在 Mac 上跑 `bun run test:all` 并看一眼。
- 打包后的 Mac 应用实际下载并切换一次，仍然没有做过（同步记录里的待验证项）。

## 第一次发布要做的

1. 在 Mac 上拉取这个分支，`bun install --frozen-lockfile`，`bun run test:all`。
2. 在发布用的电脑上 `bun run release check --mac`。第一次它会说要发完整包。
3. 定版本号，写版本提交并 push：
   - `package.json` 的版本。
   - `docs/release-mac-<版本>.md`。第一份没有可照的 Mac 记录，结构照带安装包的 Windows 记录（`docs/release-1.2.0.md`），另写明基于 `main` 的哪个版本。
   - README「平台与发行状态」里写成 `` Mac 当前版本 `<版本>` ``。`release sums --mac` 按这几个字检查。
   - README「下载使用」加上 Mac 从哪个发布下载。
4. 在 Mac 上拉到这个提交，再 `bun run package:mac`（文件名带版本号，所以要在版本提交之后打）。把 `Kaleido-<版本>-mac-arm64.dmg`、`.zip` 和 `-mac-x64` 的两个拷到发布用电脑的 `dist/mac/`。两台电脑算出的 Mac 指纹要相同，见上文「取舍」。
5. 在发布用的电脑上 `bun run package:code:mac`，然后 `bun run release smoke --mac`（按打包后的方式启动这份代码一次，不显示窗口；2026-12-18 起），再 `bun run release sums <版本> --mac`。它会列出没放进 `dist/mac/` 的完整包；缺了不报错，要自己看四个文件都在。运行它给出的 `gh release create`，再 `bun run release verify <版本> --mac`。
6. 从 DMG 安装。之后发一个只改代码的版本，在这台 Mac 上「检查更新 → 下载并更新 → 重启」，确认切换和回退。
7. 把 Mac 指纹钉进 `tests/runtime-id.test.ts`，放在 Windows 的 `RELEASED_RUNTIME` 旁边。现在只钉了 Windows 的：改到 Mac 指纹的提交要到 `release check --mac` 才会被发现。

2026-12-18 合入 `main` 1.3.3 后，Mac 的发布命令在 `scripts/release-mac.mts`（`scripts/release.mts` 带 `--mac` 时转过去）；`main` 新增的 CNB 镜像只有 Windows 的发布，Mac 的检查和下载都只走 GitHub。见 [合入 1.3.3 与 Mac 专项性能优化](dev-macos-performance-2026-12-18.md)。

以后只改代码的 Mac 版本没有 DMG：发行记录和 README 要写明新用户去哪个 `mac-v` 发布下载安装包，和 Windows 的做法一样。