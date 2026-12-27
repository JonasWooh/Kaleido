# 监控室模式与收藏动态监控：开发文档（2026-11-25）

> 历史设计。监控室已支持[自由排布](#a15-自由排布实施记录)和[墙内入口](#a16-画面被遮住与墙内入口实施记录)。收藏动态已完成 B0–B7，见[B15](#b15-实施记录与偏离)和[后续功能](community.md#收藏动态)。原分期及代码示例只描述当时的方案，当前范围见[开发路线图](roadmap.md)。
> 实施基线为 `1648c2e`，代码行号参考 `c528173`。另见[原始分析](plan-dynamics-and-monitor-wall-2026-11-25.md)和[动态探测证据](community.md#收藏动态监控的接口探测)。

## 0. 阅读指引

### 0.1 已采用的默认决定

分析文档末尾有四个待定问题，本设计先按下面的默认值写。任何一条改动，受影响的章节都注明在右列。

| 问题 | 默认决定 | 改动时受影响的章节 |
| --- | --- | --- |
| 先做哪个 | 先做监控室（A 部分），后做动态（B 部分）。两边的取证步骤 A0、B0 可以最先并行做 | 无，两部分互不依赖 |
| 动态覆盖范围 | 第一版只覆盖已关注的收藏，走关注动态流 | B2、B5 |
| 监控室的格子来源 | 只来自已打开的房间，另提供「打开正在直播的收藏」 | A1、A5 |
| 界面名称 | 「监控室」 | 文案 |

### 0.2 两个功能共同遵守的项目约定

- **IPC**：通道名集中在 [shared/ipc.ts](../src/shared/ipc.ts)，在 [preload/index.ts](../src/preload/index.ts) 暴露成 `window.api.<组>.<方法>`，类型写在 [shared/types.ts](../src/shared/types.ts) 的 `Api` 里。主进程用 `handle(IPC.x, …)` 注册。
- **设置**：一个设置项要走完整条链。见 [B8](#b8-设置)。
- **界面进程的偏好**（只影响显示、不需要主进程知道的）放 localStorage，键名登记在 [shared/storageKeys.ts](../src/shared/storageKeys.ts)。
- **测试**：纯逻辑写 `tests/*.test.ts`（`bun test`），界面与主进程联动写进 `tests/integration/*.cjs` 的现有场景。新场景要登记到 [tests/support/suites.cjs](../tests/support/suites.cjs)。
- **不弹引导**：新功能的说明加到设置 → 使用说明（[onboarding.ts](../src/renderer/src/onboarding.ts)），不新增自动弹出的提示。
- **文档**：每个阶段完成时更新对应的功能文档和[设计记录](roadmap-history.md)。
- **提交**：一个阶段做完并通过 `bun run test:all` 后提交并推送。进行中的半成品不推送。

---

# A. 监控室模式

## A1. 行为规格

以下每一条都是可以验收的行为。

**进入与退出**

1. 顶栏「布局」按钮左侧有「监控室」按钮，快捷键 `Alt+W`。没有打开任何房间时按钮不可用。
2. 播放模式是「单画面」时，点击按钮先确认是否切换为「多画面 · 单声音」。确认后切换模式再进入。不静默切换。（2026-12-17 起在按钮原位确认，不再用系统确认框，见 [player.md](player.md)。）
3. 进入后主顶栏、房间切换条、所有房间栏都隐藏，窗口内只有画面墙。房间栏不卸载，草稿、阅读位置、SC 面板状态都保留。
4. `Esc`、`Alt+W` 或细栏上的「退出」回到分栏。
5. 退出时，进入前没有开着画面的房间停止播放；进入前开着的照常在栏内继续。出声的房间不因进出而改变。

**格子**

6. 每个已打开的房间一个格子，顺序与房间栏顺序相同。正在关闭的房间不出现。
7. 开播中的房间自动开始播放，直到达到「同时播放路数」上限。进入前已经在播放的房间优先占用名额，其余按房间顺序补满。
8. 超过上限的格子显示封面底图、原因（「已播放 N 路，请先暂停一个房间或调整播放上限」）和「调整上限」按钮。上限不会被自动修改。
9. 未开播的格子显示模糊的头像底图和「未开播」，不创建播放器。开播后自动开始播放（仍受上限约束）。轮播中的格子显示「轮播中」和「播放」按钮，不自动播放。
10. 流格式不受支持（HLS、H.265）的格子显示播放器给出的原因。
11. 「只看开播中」打开时，未开播和轮播的格子不占位置。

**交互**

12. 单击格子：让这一路出声（它已经在出声时不做任何事）。出声的格子有 2px 品牌色描边和声波图标。
13. 双击格子：等分宫格下进入该房间的聚焦模式；一大多小下把它换到主位，再次双击主位进入聚焦。
14. 从监控室进入聚焦后，退出聚焦回到监控室，其他格子的播放没有中断。
15. 鼠标移到格子上，出现控制条：播放／暂停、出声、画质、全屏、进入聚焦。格子窄于 360px 时只保留出声和全屏。
16. 鼠标移到窗口顶部 56px 内或键盘焦点进入时，出现细栏：退出、布局类型、只看开播中、全部静音、播放模式与上限菜单、窗口全屏、路数说明（如「播放 4／上限 4，另有 2 个房间未播放」）。
17. 数字键 `1…9` 让第 n 个格子出声；方向键移动选中的格子；`Enter` 进入选中格子的聚焦。输入框有焦点时这些键不生效。

**布局**

18. 两种布局：等分宫格、一大多小。选择保存在本机，下次进入沿用。
19. 窗口尺寸变化、房间增减、切换布局、切换「只看开播中」后，格子重新排满，每个原生画面至多调整一次位置。
20. 格子始终 16:9，整体居中，空余部分为黑色。

## A2. 数据与状态

| 状态 | 位置 | 说明 |
| --- | --- | --- |
| `view: 'columns' \| 'wall'` | [App.tsx](../src/renderer/src/App.tsx) 的 `useState` | 与 `focusRoom` 并存。聚焦优先：`wallActive = view === 'wall' && focused === undefined` |
| 布局类型 | localStorage `wall.layout.v1`：`'grid' \| 'spotlight'` | 默认 `grid` |
| 主位房间 | localStorage `wall.main.v1`：房间号 | 只在一大多小下使用。房间不在墙上时回退到第一个格子 |
| 只看开播中 | localStorage `wall.liveOnly.v1`：布尔 | 默认关 |
| 选中的格子 | `MonitorWall` 内的 `useState` | 键盘导航用，不保存 |

重启后不自动回到监控室。原因与现有规则一致：打开画面就会拉流，恢复画面一直是用户自己选择的（`restorePlayers`）。M2 之后可以通过布局方案恢复。

三个新键都登记到 `shared/storageKeys.ts`，并在[设置搬运](settings-transfer.md)里归入「布局」分组（M2）。

## A3. 改动清单

### 新增文件

| 文件 | 内容 |
| --- | --- |
| `src/shared/wallLayout.ts` | 布局纯函数，见 [A4](#a4-布局算法) |
| `src/renderer/src/MonitorWall.tsx` | 墙、格子、细栏三个组件，懒加载 |
| `src/renderer/src/wallPreferences.ts` | 读写三个 localStorage 键的小模块，写法参照 [playerOpen.ts](../src/renderer/src/playerOpen.ts)（`useSyncExternalStore`） |
| `src/renderer/src/styles/wall.css` | 墙的样式，在 `styles.css` 里引入 |
| `tests/wall-layout.test.ts` | 布局函数的单元测试 |

### 修改文件

| 文件 | 位置 | 改动 |
| --- | --- | --- |
| [shared/player.ts](../src/shared/player.ts) | 第 11 行 | `PlayerVariant` 增加 `'wall'` |
| 同上 | 第 14 行 | `canEnhancePlayer` 不变。`wall` 不启用画面增强，全屏的格子也不启用（全屏时请进聚焦） |
| [main/player-view.ts](../src/main/player-view.ts) | 第 103 行 | 合法值列表加入 `'wall'` |
| 同上 | 第 187 行 | 优先级改为 `{ overlay: 5, popout: 4, focus: 3, wall: 2, column: 1 }` |
| [PlayerSurface.tsx](../src/renderer/src/PlayerSurface.tsx) | 第 60 行 | 裁剪根从 `closest('.rooms')` 改为 `closest('.rooms, .monitor-wall')` |
| 同上 | 第 66 行 | 挖洞宿主从 `closest('.room-column, .focus-stage')` 改为 `closest('.room-column, .focus-stage, .monitor-wall')` |
| [PlayerChrome.tsx](../src/renderer/src/PlayerChrome.tsx) | 第 77 行 | `wall` 下 `.player-hit-area` 不绑定双击全屏，单击和双击交给格子处理（见 [A6](#a6-播放器接入)） |
| 同上 | 第 117 行附近 | `wall` 下增加「进入聚焦」按钮；不显示小窗按钮和高度拖柄 |
| [App.tsx](../src/renderer/src/App.tsx) | 第 104 行附近 | 增加 `view` 状态和 `toggleWall` |
| 同上 | 第 314 行 | `inactive={wallActive \|\| (focused !== undefined && focused !== id)}` |
| 同上 | 第 325 行 | 根节点类名增加 `is-wall`（仅 `wallActive` 时） |
| 同上 | 第 256 行 `closeTop` | 在聚焦之后增加：`if (view === 'wall') { setView('columns'); return true }` |
| 同上 | 第 337 行前 | 顶栏加入「监控室」按钮 |
| 同上 | 第 379 行 | 房间切换条的渲染条件加上 `view !== 'wall'` |
| 同上 | 第 406 行后 | 渲染 `<MonitorWall/>`，见 [A5](#a5-组件结构) |
| [shortcuts.ts](../src/renderer/src/shortcuts.ts) | 第 72 行前 | 增加 `Alt+W` → `latest.current.toggleWall()` |
| [styles/player.css](../src/renderer/src/styles/player.css) | 第 42 行附近 | 增加 `.app.is-wall` 的隐藏规则，见 [A7](#a7-样式) |
| [onboarding.ts](../src/renderer/src/onboarding.ts) | `ROOM_GUIDE` | 增加一条监控室说明 |
| `SettingsDialog.tsx` | 快捷键分区 | 列出 `Alt+W` 和墙内按键 |

主进程除了 `player-view.ts` 的两行，不需要其他改动。`PlaybackPolicy`、`StreamProxy`、`RoomManager` 都不动。

## A4. 布局算法

```ts
// src/shared/wallLayout.ts
export type WallLayoutKind = 'grid' | 'spotlight'
export interface WallRect { x: number; y: number; width: number; height: number }
export interface WallLayoutInput {
  count: number            // 格子数，>= 0
  width: number            // 容器内宽，CSS 像素
  height: number           // 容器内高
  gap?: number             // 默认 3
  aspect?: number          // 默认 16 / 9
  kind: WallLayoutKind
}
/** 返回 count 个矩形，相对容器左上角，坐标与尺寸都是整数。第 0 个是一大多小里的主位。 */
export function wallLayout(input: WallLayoutInput): WallRect[]
```

**等分宫格。** 列数从 1 试到 `count`：

```
rows  = ceil(count / cols)
tileW = min((W - (cols-1)·gap) / cols, aspect · (H - (rows-1)·gap) / rows)
```

取 `tileW` 最大的列数；相同时取列数较少的。`tileH = tileW / aspect`。整块居中，最后一行不满时该行居中。

**一大多小。** `count <= 1` 时等同宫格。否则在下面四种候选里选主位面积最大的，且要求副格宽度不小于 160px；没有候选满足时退回宫格。

| 候选 | 副格排法 |
| --- | --- |
| 右侧一列 | `count-1` 个副格竖排，副格高 = `(H - (count-2)·gap) / (count-1)`，主位占左侧剩余宽度 |
| 右侧两列 | 同上，副格分两列 |
| 底部一行 | `count-1` 个副格横排，主位占上方剩余高度 |
| 底部两行 | 同上，副格分两行 |

主位和副格各自保持 16:9，在分到的区域里居中。

**取整。** 先算浮点，再把每个矩形的 `x、y、right、bottom` 各自四舍五入后反推宽高。这样相邻格子共享同一条边，不会出现 1px 的缝或重叠。原生视图的位置本来就会被取整（`player-view.ts` 第 217 行），界面层必须用同一组整数。

**为什么用绝对定位而不用 CSS Grid。** 布局结果要和原生视图的位置逐像素一致，也要能做单元测试。让一个纯函数给出全部矩形，界面层只负责把它们写成 `left／top／width／height`。

## A5. 组件结构

```
App
├─ header.topbar                         （is-wall 时隐藏）
├─ RoomStrip                             （wall 时不渲染）
├─ main.rooms                            （is-wall 时 display: none，栏保持挂载并休眠）
├─ MonitorWall                           （view === 'wall' 时挂载；聚焦期间保持挂载但隐藏）
│   ├─ WallBar                           细栏
│   └─ div.wall-grid
│       └─ WallTile × N
│           ├─ div.wall-tile-backdrop    封面或头像，模糊
│           ├─ PlayerSurface variant="wall"   仅在需要播放时挂载
│           ├─ div.wall-tile-state       未开播／轮播／超限时的说明与按钮
│           └─ div.wall-tile-tag         主播名、出声图标
└─ FocusNavigation、面板、对话框       （不变）
```

**`MonitorWall` 的属性**

```ts
interface MonitorWallProps {
  rooms: RoomView[]                    // 已排除正在关闭的房间
  hidden: boolean                      // 聚焦期间为 true：保持挂载，容器 display: none
  onExit: () => void
  onFocus: (roomId: number) => void    // 进入该房间的聚焦
}
```

**关键实现点**

- **容器尺寸**用 `ResizeObserver` 观察 `.wall-grid`，取 `clientWidth／clientHeight`，交给 `wallLayout`。结果用 `useMemo` 缓存，依赖为格子数、宽、高、布局类型。
- **格子的房间状态**用 `useRoomProjection(roomId, fallback, room => room.status.liveStatus ?? room.info.liveStatus)` 这类投影读取（[useRooms.ts](../src/renderer/src/useRooms.ts) 第 157 行）。不要用 `useRoomSnapshot`，否则每条弹幕都会重新渲染格子。
- **是否挂载 `PlayerSurface`**：`liveStatus === 1`，或用户在轮播格子上点了「播放」。挂载即请求播放，这是 `PlayerSurface` 的现有行为（注册时 `activate: true`，主进程在 `attach` 里调用 `policy.open`）。
- **超限**不需要新逻辑。`policy.open` 抛出的错误会回到 `PlayerSurface` 的占位里显示，墙只需要给这个占位换样式并加「调整上限」按钮。
- **聚焦期间保持挂载**：`hidden` 为 true 时格子的矩形为零，主进程把视图设为不可见但不销毁会话，流不中断。这和聚焦模式下其他栏的画面处理方式一样。代价是聚焦期间墙上其他路仍在解码。
- **出声**：发送 `window.api.player.command({ roomId, action: 'mute' })`。这个命令是切换，所以只在 `state.listening !== true` 时发送。全部静音：对所有 `listening` 的房间各发一次。
- **进入聚焦**：调用 `onFocus(roomId)`，`App` 里走现有的 `switchFocus`。
- **懒加载**：`const MonitorWall = lazy(() => import('./MonitorWall'))`，鼠标移到按钮上时预取，做法同 `warmPanels`。

**`App` 里的接线**

```tsx
const [view, setView] = useState<'columns' | 'wall'>('columns')
const wallActive = view === 'wall' && focused === undefined
const toggleWall = useCallback(() => setView(current => current === 'wall' ? 'columns' : 'wall'), [])
// 没有房间时自动回到分栏
useEffect(() => { if (view === 'wall' && rooms.length === 0) setView('columns') }, [view, rooms.length])
…
{view === 'wall' && <Suspense fallback={null}>
  <MonitorWall rooms={rooms.filter(r => !leaving.has(r.info.roomId))} hidden={focused !== undefined}
    onExit={() => setView('columns')} onFocus={id => switchFocus(id)}/>
</Suspense>}
```

进出监控室第一版不做形变动画，直接切换并让墙淡入（120ms）。`switchFocus` 里的 `morphFocus` 依赖房间栏的位置，从墙进入聚焦时栏是隐藏的，所以这条路径改走 `crossFade`：在 `switchFocus` 里判断 `view === 'wall'` 时不调用 `morphFocus`。

## A6. 播放器接入

**表面优先级。** 一个房间可能同时有多个表面登记在册：栏里的（隐藏，矩形为零）、墙上的、聚焦舞台的。主进程只在可见且尺寸大于 1px 的表面里按优先级选一个（`player-view.ts` 第 188 行）。新的顺序是置顶窗 > 小窗 > 聚焦 > 墙 > 栏。所以：

- 进入监控室：栏被 `display: none`，栏内表面不可见，墙的表面胜出。
- 从墙进聚焦：聚焦表面优先级更高，直接接管；墙隐藏。
- 画面在小窗或置顶窗里：墙上的格子显示现有的「正在小窗播放／收回到这里」占位，不需要改。

**挖洞。** 界面层在原生视图上方，凡是有不透明背景的地方都要给画面留洞。现有机制（[playerHoles.ts](https://github.com/JonasWooh/Kaleido/blob/c52817322b11c6271e66a89c0cf31f21d118d1a9/src/renderer/src/playerHoles.ts)）是给宿主元素加 `player-cutout-host` 类和 `--player-background-clip` 变量，宿主的 `::after` 用这个变量裁掉画面区域。

墙把 `.monitor-wall` 作为所有格子的共同宿主。这样宿主的 `::after` 画黑色底，被所有格子的矩形并集裁开，格子之间的缝和四周留白是黑的，格子本身透明。需要的样式见 [A7](#a7-样式)。`body::before` 的应用背景也会被同一组矩形裁开，这是现有行为。

**格子上的界面元素**（名字标签、状态说明、悬停控制条）是宿主的子元素，画在画面上方，不受裁剪影响。它们的背景要用半透明深色。

**单击与双击。** `PlayerChrome` 里的 `.player-hit-area` 铺满画面。`wall` 下不给它绑双击全屏，改由 `WallTile` 在外层处理：

```tsx
<div className="wall-tile" onClick={listenHere} onDoubleClick={promote}>
```

单击会先于双击触发两次，所以 `listenHere` 必须幂等（已经在出声就不发命令），这样双击不会把声音切走又切回。

**控制条。** `wall` 沿用 `PlayerChrome` 的控制条，只在样式上精简：用容器查询在格子窄时隐藏缓冲、延迟档位、追帧、画面增强。不另写一套控制组件。

**单画面模式。** `PlaybackPolicy.open` 在 `single` 模式下会清掉其他正在播放的房间（[playback.ts](../src/main/playback.ts) 第 37 行）。多个格子同时挂载会互相抢占，所以进入前必须切到多画面模式，见 A1 第 2 条。切换调用 `window.api.player.setMode('multi-single')`。

**退出时的会话回收。** 墙卸载后，只靠墙表面存在的会话没有任何候选表面，250ms 后被销毁并从播放名单里移除（`player-view.ts` 第 184 行）。这正是 A1 第 5 条要的行为，不需要额外代码。

## A7. 样式

```css
/* styles/player.css，紧跟聚焦模式的规则 */
.app.is-wall .topbar, .app.is-wall .rooms { display: none; }

/* styles/wall.css */
.monitor-wall { position: relative; flex: 1 1 auto; min-height: 0; color: #fff; animation: fade-in 120ms var(--ease-out); }
.monitor-wall[hidden] { display: none; }
/* 黑底画在宿主的 ::after 上，由 playerHoles 给它裁出每个画面的洞。 */
.monitor-wall.player-cutout-host::after, .monitor-wall:not(.player-cutout-host) { background: #000; }
.wall-grid { position: absolute; inset: 0; }
.wall-tile { position: absolute; overflow: hidden; container-type: inline-size; }
.wall-tile.is-listening { outline: 2px solid var(--brand); outline-offset: -2px; }
.wall-tile.is-selected:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
.wall-tile .player-surface { position: absolute; inset: 0; min-height: 0; }
.wall-tile .player-surface .live-player, .wall-tile .player-surface .live-player-stage { height: 100%; }
.wall-tile-backdrop { position: absolute; inset: 0; background: center / cover no-repeat; filter: blur(18px) brightness(0.5); transform: scale(1.1); }
.wall-tile-tag { position: absolute; left: 8px; bottom: 8px; display: inline-flex; align-items: center; gap: 6px; max-width: calc(100% - 16px);
  padding: 3px 8px; border-radius: 999px; background: rgb(0 0 0 / 55%); font-size: 12px; pointer-events: none; }
.wall-bar { position: absolute; inset: 0 0 auto; z-index: 2; display: flex; align-items: center; gap: 8px; padding: 8px 12px;
  background: linear-gradient(rgb(0 0 0 / 70%), transparent); opacity: 0; transition: opacity var(--dur-fast); }
.monitor-wall:hover .wall-bar[data-near], .wall-bar:focus-within { opacity: 1; }
@container (max-width: 360px) { .wall-tile .live-player-buffer, .wall-tile .enhancement-control, .wall-tile .live-player-bar select, .wall-tile .player-secondary { display: none; } }
```

说明：

- 墙的底色固定为黑色，不跟随浅色主题。画面区域本来就是黑底：原生视图的背景色是黑色，和主题无关。
- 画面上的控件已经有一套深色底上的配色（`player.css` 第 61 行把 `--accent` 换成品牌色），墙直接继承。
- `PlayerChrome.tsx` 的控制条里，缓冲（`.live-player-buffer`）和画面增强（`.enhancement-control`）有自己的类名，延迟和画质是没有类名的 `select`，追帧等是通用的 `.icon-btn`。要在窄格子里隐藏的按钮，实施时给它们加一个 `player-secondary` 类。
- `wall.css` 在 `styles.css` 里引入，主窗口、置顶弹幕窗、画面小窗共用这个入口。播放器页面的样式入口 [player-host.css](https://github.com/JonasWooh/Kaleido/blob/c52817322b11c6271e66a89c0cf31f21d118d1a9/src/renderer/src/player-host.css) 不需要它。
- `prefers-reduced-motion` 下去掉墙的淡入和细栏的过渡。

## A8. 快捷键

| 按键 | 作用 | 生效条件 |
| --- | --- | --- |
| `Alt+W` | 进出监控室 | 任何时候，没有模态对话框时 |
| `Esc` | 退出监控室 | 墙上没有打开的弹出层时。排在 `closeTop` 的聚焦之后 |
| `1…9` | 第 n 个格子出声 | 监控室内，焦点不在输入框 |
| `←↑→↓` | 移动选中的格子 | 同上 |
| `Enter` | 进入选中格子的聚焦 | 同上 |
| `F` | 选中格子全屏 | 同上 |

`Alt+W` 加在 `shortcuts.ts` 的全局处理里。墙内的无修饰键放在 `MonitorWall` 自己的 `onKeyDown` 上（容器 `tabIndex={-1}`，进入时聚焦到容器），不进全局处理，这样不会影响分栏里的输入。

现有按键在监控室里的行为：`Alt+F` 让选中的格子进聚焦；`Alt+1…9` 进入第 n 个房间的聚焦并定位输入框（沿用 `focusComposer` 的现有逻辑）；`Ctrl+Shift+1…9` 切换布局方案不变。

## A9. 布局方案扩展（M2）

[shared/layouts.ts](../src/shared/layouts.ts) 的 `SavedLayout` 增加两个可选字段：

```ts
export interface SavedLayout {
  …
  /** 保存时所在的视图；旧版本保存的方案没有这个字段，按分栏处理。 */
  view?: 'wall'
  wall?: { layout: WallLayoutKind; main?: number; liveOnly?: boolean }
}
```

- `normalizeLayouts`：`view` 只接受 `'wall'`；`wall.layout` 只接受两个合法值；`wall.main` 必须是方案内的房间。其余丢弃。
- `isCurrentLayout`：增加对 `view` 的比较，否则同一组房间的分栏方案和监控室方案会被判成同一个。
- `App.applyLayout`：应用完房间后，按方案的 `view` 设置视图并写入墙的三个偏好。
- `LayoutMenu` 保存时带上当前视图。菜单里监控室方案加一个小图标区分。
- `tests/layouts.test.ts` 增加：新字段的读写、旧数据兼容、非法值丢弃。

## A10. 墙内画质（M2）

目标是让不出声的小格子用较低的画质，同时不改动用户给每个房间选的画质。

- 画质现在存在播放器页面的 localStorage（`player.qn.v1.<room>`，[LivePlayer.tsx](../src/renderer/src/LivePlayer.tsx) 第 21 到 30 行），`quality` 命令会写入它。所以不能复用 `quality` 命令。
- 增加一个不落盘的命令：

```ts
// shared/player.ts 的 PlayerCommand
| { action: 'quality-cap'; value: number | null }   // null 取消上限
```

- 主进程 `command()` 的合法动作列表加入它，校验 `value` 为 `null` 或正整数。
- `LivePlayer` 收到后记在内存里，实际请求的画质为「用户选择」与「上限」中较低的那个，并且必须是该房间实际提供的档位之一。
- 墙按格子高度（CSS 像素 × `devicePixelRatio`）给上限：

| 格子实际高度 | 上限 |
| --- | --- |
| ≥ 900 | 无 |
| 600 到 899 | 400（蓝光） |
| 400 到 599 | 250（超清） |
| < 400 | 150（高清） |

- 出声的格子和主位不设上限。
- 换画质要重连，会黑一下。所以上限只在格子所属的档位变化时才发，并且等尺寸稳定 1.5 秒后再发。
- 退出监控室时对所有房间发 `value: null`。

未验证：很多房间只提供原画一档，这时上限不起作用。实际能省多少要在 A0 的记录里补一组对照。

## A11. 事件提醒与弹幕层（M3）

只给出接入点，细节在做 M3 时定。

- **事件来源**：界面进程已经有统一的事件分发（[roomEvents.ts](../src/renderer/src/roomEvents.ts)），格子订阅自己房间的事件即可，不需要新的 IPC。
- **SC**：收到 `superchat` 事件时给格子加 `data-alert="sc"`，持续 6 秒，右上角显示金额胶囊。
- **高亮命中**：用 `highlightMatcher(preferences)` 判断弹幕，命中时显示角标，点击进入聚焦。
- **节流**：每个格子同一时间只显示一个提醒，新的替换旧的。
- **弹幕层**：把 [OverlayApp.tsx](../src/renderer/src/OverlayApp.tsx) 里的 `FlyingLine` 和车道分配抽成独立模块，格子按需挂载。每格同屏上限建议 12 条。默认关。

## A12. 测试

**单元测试 `tests/wall-layout.test.ts`**

对 `count` 取 1 到 12、容器取 1280×720、1920×1080、1080×1920、2560×1080、800×600：

- 返回的矩形数等于 `count`。
- 所有坐标和尺寸是整数，矩形在容器内，两两不重叠。
- 每个矩形的宽高比与 16:9 的偏差不超过 1px。
- 宫格：换成任何其他列数，单格面积都不会更大。
- 一大多小：主位面积不小于任何副格；副格宽度不小于 160；`count === 1` 时等于宫格的结果。
- `count === 0` 返回空数组；宽或高为 0 时不抛错。

**场景 `player`（[tests/player-integration.cjs](../tests/player-integration.cjs)）**

- 打开 3 个房间，其中 1 个先在栏内开着画面。进入监控室后，3 个房间的表面类型都是 `wall`，原生视图的位置等于各自格子的矩形。
- 先开着画面的那个房间，进入前后是同一个连接和同一个渲染器（沿用文件里已有的 `same()` 检查）。
- 调整窗口尺寸一次，每个视图的 `setBounds` 调用至多一次（沿用 [reorder-integration.cjs](../tests/reorder-integration.cjs) 的计数方式）。
- 上限为 3、打开 6 个房间：3 个在播放，另外 3 个格子显示上限说明。
- 退出后：先开着画面的房间回到栏内继续播放，其余两个的会话被销毁。
- 从墙进入聚焦再退出：其他房间的连接没有变。

**场景 `interaction`（[tests/integration/interaction.cjs](../tests/integration/interaction.cjs)）**

- 进入监控室期间，隐藏的栏不渲染新消息（与聚焦模式下的现有断言相同）。
- 往返一次后，各栏的草稿、阅读位置、折叠状态不变，已入场的行不重播动画。
- `Esc` 的顺序：先关弹出层，再退聚焦，最后退监控室。
- 单画面模式下点按钮出现确认，取消后模式不变。

**类型检查**会覆盖 `PlayerVariant` 新增值在各处 `switch` 和映射里的遗漏，例如 `player-view.ts` 第 187 行的 `rank` 对象。

## A13. 实施顺序

每一步都能独立通过测试，可以各自提交。

| 步 | 内容 | 完成标志 |
| --- | --- | --- |
| A0 | 多路真实直播测量，见 [A14](#a14-a0多路播放测量) | 记录写入 [player.md](player.md)，定下是否需要先处理流代理 |
| A1 | `wallLayout.ts` 和单元测试 | `bun test tests/wall-layout.test.ts` 通过 |
| A2 | `PlayerVariant` 加 `wall`，主进程两处，`PlayerSurface` 两处 | 类型检查通过，现有 `player` 场景不变 |
| A3 | `MonitorWall` 只含格子和等分宫格，`App` 接线，隐藏规则，按钮和 `Alt+W` | 能进出，画面位置正确 |
| A4 | 格子的各种状态：未开播、轮播、超限、不支持 | A1 第 7 到 11 条 |
| A5 | 出声、单击双击、从墙进聚焦并返回、键盘 | A1 第 12 到 17 条 |
| A6 | 细栏、只看开播中、一大多小、偏好保存 | A1 第 16、18 到 20 条 |
| A7 | 场景测试、使用说明、文档 | `bun run test:all` 通过，提交并推送（M1 完成） |
| A8 | 布局方案扩展、墙内画质、拖动换位 | M2；拖动换位已随自由排布完成，见 [A15](#a15-自由排布实施记录) |
| A9 | 事件提醒、弹幕层 | M3 |

## A14. A0：多路播放测量

解码开销和布局无关，所以不需要先做出墙。用现有的分栏就能量。

**做法。** `tests/research/multi-stream-probe.cjs` 参照 [live-window-ab.cjs](../tests/research/live-window-ab.cjs) 启动测试构建，窗口必须可见（不能用离屏渲染，否则量不到真实的合成开销）。本次测量用 1600×1200 窗口与临时 3 列 16:9 布局，布局仅用于研究，不计入产品界面。

1. 从环境变量 `LAPLACE_PROBE_ROOMS` 读取 9 个当前正在直播的房间号，建议包含游戏直播和不同线路／画质档位。
2. 把播放上限设为不限，依次打开前 N 个房间，N 取 4、6、9，并确认参与测量的画面都在屏幕内。
3. 每个 N 稳定 30 秒后采样 3 分钟，每 2 秒一次：
   - 每个播放器页面执行 `document.querySelector('video').getVideoPlaybackQuality()`，记录总帧数和丢帧数。
   - `app.getAppMetrics()`，按进程类型记录 CPU 和内存：主进程、GPU 进程、每个播放器渲染进程。
4. 结果写入 `test-results/multi-stream/report.json`。

**判定。**

| 指标 | 可接受 | 超出时的处理 |
| --- | --- | --- |
| 单路丢帧率 | 低于 1% | 降低默认上限，或优先做 A10 |
| 主进程 CPU | 6 路时明显低于一个核 | 先把流代理移出主进程（性能清单的 C1 后续方案），再做监控室 |
| GPU 进程 | 没有持续满载 | 在文档里写明建议的路数 |

`getAppMetrics` 里 CPU 百分比的口径（是否按核数归一）以实测为准，记录原始值，不在脚本里换算。

## A15. 自由排布（实施记录）

[分析与计划](plan-dynamics-and-monitor-wall-2026-11-25.md#界面与美术)原本把「任意拖拽大小」放进候选。2026-11-26 按用户要求实现，形式和计划的设想不同：不是浮动窗口，而是铺满墙面的分割树。用户可见的行为见 [直播画面 · 自由排布](player.md#自由排布)，取舍见 [设计记录](roadmap-history.md#自由排布-2026-11-26)。

**数据。** [shared/wallTiles.ts](../src/shared/wallTiles.ts)：

```ts
type WallNode = { room: number } | { axis: 'row' | 'column'; children: WallNode[]; sizes: number[] }
```

- `sizes` 是各子节点的份额，和为 1。同方向的嵌套切分在结构变化后合并，只有一个子节点的切分折叠掉。
- 存在 `localStorage` 的 `wall.tiles.v1`。读取时整棵校验：房间号重复、份额非正、子节点少于 2、深度超过 16 或房间超过 64 个都整体丢弃，回到均分。
- 存储的树包含所有已打开的房间。`wallView` 去掉被「只看开播中」隐藏的房间得到绘制用的树，此时不合并同向切分，所以每个可见切分恰好对应一个存储切分，`source` 记录它的路径和子节点下标。拖缝的结果经 `applyVisibleSizes` 按比例写回，隐藏的兄弟节点份额不变。
- `reconcileWallTree` 在房间增减时运行：关闭的房间移除并把份额按比例分给兄弟节点；新房间停靠在当前最大格子的长边一侧，各占一半。没有任何房间可保留时按 `seedWallTree` 重新均分。

**几何。** `layoutWallTiles` 按累计份额取整，相邻格子之间恰好留 3 像素，最外层贴边，结果都是整数像素。均分时在「每行若干个」和「每列若干个」两种形状、所有行（列）数里选露出 16:9 画面面积最大的；面积相差不到 1% 时取更靠前的形状。

**交互。**

| 操作 | 实现 |
| --- | --- |
| 拖缝 | `pointerdown` 捕获指针，保存按下点到缝中线的偏移，按住不动不改变任何份额。`addLayoutMotion` 每帧计算新树，直接写各格子和缝的 `left/top/width/height`，同一帧由 `playerLayout` 读取原生画面位置并合批发给主进程。松手时 `updateWallPreferences` 保存一次，React 写入的值与已写入的相同；`Esc` 或失去焦点时把原位置写回。吸附阈值 8 像素，候选是两侧叶子格子的 16:9 宽（高）度和两格均分。 |
| 拖格子 | 超过 5 像素才开始，并在这时捕获指针，所以单击和双击照旧。拖动中格子不动：源格子压暗，`wallDropAt` 按指针位置给出落点（墙外沿 18 像素停靠整面墙，格子中央 50%×50% 交换，否则停靠最近的边），预览矩形用 `moveWallRoom` 的结果实际排一次得到。经过缝隙时保留上一个落点，避免闪烁。松手只提交一次；随后的 `click` 在捕获阶段吞掉，`Esc` 取消后按键松开产生的 `click` 也吞掉。 |
| 过渡 | `arrange()` 给 `.wall-grid` 加 `data-arranging`，340 毫秒后移除。只有这段时间内格子和缝的位置变化有 240 毫秒过渡，`playerLayout` 在 `transitionrun` 后逐帧采样让原生画面跟随。改窗口大小和拖缝不经过 `arrange()`。 |
| 键盘 | 缝是 `role="separator"`，方向键每次 24 像素（`Shift` 6 像素），`Home` 均分，处理过的按键不再冒泡到墙的方向键选择。墙上 `Shift+方向键` 用 `swapWallRooms` 和相邻格子换位。 |

**和计划不同的地方。**

- 计划说「原生视图只能跳到新位置，布局变化不做位移」。实际沿用栏拖动换位已有的做法：过渡期间逐帧采样并合批定位，画面落后界面约一帧。只在离散变化时出现，时长短。
- 计划把拖动换位放在 M2 的等分宫格里。现在只在自由排布里提供；自动布局保持按房间栏顺序。

**测试。** 逻辑见 `tests/wall-tiles.test.ts`。播放器场景调用 [wall-free-integration.cjs](../tests/wall-free-integration.cjs)，用真实鼠标输入检查拖缝、交换、墙边停靠、`Esc` 取消、键盘、重新排列和原生画面位置。隐藏测试窗口的页面按窗口外框尺寸排版，贴右边和下边的格子会超出客户区，原生视图被主进程夹到客户区内；测试用同样的夹取规则比较。

## A16. 画面被遮住与墙内入口（实施记录）

2026-11-26 用户实际使用后反馈三件事，都是 M1 起就有、但测试没覆盖的体验问题。

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 进入监控室后格子里只有模糊头像，没有画面 | A7 的样式给 `.wall-grid` 黑底、`.wall-tile` 深灰底，还在格子里放了模糊头像。界面在原生画面之上，挖洞只作用于 `.monitor-wall::after` 的背景，这三层照样画在画面上面。播放一直在进行，A12 的检查只比较了原生视图和格子的位置 | 墙透明；有活动播放器的格子透明（`:has(> .player-surface.is-active)`）；头像在 `phase-playing` 后淡出，连接中和仅听声音时保留。播放器场景对每个播放格子中心取像素，要求 alpha 为 0，未开播格子为 255 |
| 布局下拉列表白底白字 | 细栏的白字被 `<option>` 继承，浅色主题下原生弹出列表是白底 | `.monitor-wall { color-scheme: dark }`，选项单独设深底浅字 |
| 墙里不能添加房间 | 进入监控室时关掉抽屉，顶栏隐藏，墙里没有入口 | 细栏加「直播列表」「动态」，调用 App 的 `openWallPanel` 打开抽屉；`CommunityOverlay` 本来就让原生画面模糊，所以直接盖在墙上。可见房间变化时给 `.wall-grid` 加一次 `data-arranging`，其他格子滑过去 |

同时：进入时细栏显示 2.6 秒（`data-intro`）；窄于 1180 像素只显示图标；细栏改为 `:has(:focus-visible)` 或下拉列表聚焦时常显，用鼠标选完布局后下拉列表主动失焦。

同日第二批反馈：

| 现象 | 处理 |
| --- | --- |
| 名字标签在左下角，盖住控制条的暂停和出声按钮 | 标签改到左上角。播放画面的格子上，标签和 `.live-player-bar` 只在 `.monitor-wall[data-awake] .wall-tile:hover` 或控制条有焦点时显示；`data-awake` 由墙的 `pointermove` 写入、2.5 秒无移动后移除（直接写 DOM，不经过 React），隐藏时控制条 `pointer-events: none`，光标 `cursor: none`。没有画面的格子（`:not(:has(.live-player.phase-playing:not(.audio-only)))`）常显标签；`data-intro` 期间全部显示。轮播标记由标签承担，缓冲提示移到右上角 |
| 等分宫格、一大多小不能调整顺序 | `wallPreferences.order`（`wall.order.v1`）。`orderWallRooms` 先按保存的顺序、再按房间栏顺序补齐；`startMove` 在非自由布局里只做命中测试（指针所在的格子即交换目标），松手调用 `swapPlaces`：交换顺序中的两个位置，一大多小里若涉及主位则把 `main` 改为另一方。`Shift+方向键` 走同一个函数；有顺序时「重新排列」清空它 |另用隔离资料目录（独立端口 5191，避免碰到用户正在跑的开发实例）匿名播放三间真实直播，在可见窗口截屏核对了画面、下拉列表、自由排布和抽屉。

---

# B. 收藏动态监控

## B1. 行为规格

**开启**

1. 功能默认关闭。第一次打开「直播列表」抽屉的「动态」标签时，显示一张说明卡：这个功能会用你的登录信息每隔一两分钟向 B 站查询一次关注动态。卡片上有「开启」按钮。不弹窗。
2. 未登录时显示「登录后才能查看动态」和登录按钮。
3. 设置 → 提醒里有同一个开关和其余选项。

**监控**

4. 开启后，主进程按设定间隔（默认 120 秒，60 到 600 秒可调，带 ±10% 抖动）查询关注动态流，只保留收藏账号的动态。
5. 第一次查询只建立基线，不提醒。
6. 之后每轮发现的新动态合并成一条提示。只有一条时写具体内容，例如「某某 发布了视频：标题」；多条时写「3 位主播发布了 5 条新动态」。提示的动作是「查看」，打开动态标签。
7. 窗口不在前台且开启了系统通知时，同时发一条系统通知。点击后回到应用并打开动态标签。
8. 开播产生的动态不提醒（已有开播提醒），列表里照常显示。
9. 可以按类型关闭提醒：视频、图文、纯文字、专栏、转发。关闭的类型仍然出现在列表里。
10. 可以对单个收藏关闭动态。关闭后它的动态不提醒、不计未读，按人筛选时仍可查看。
11. 重启后，离线期间的新动态计入未读，只给一条汇总提示。
12. 遇到风控（`-352`、`-412`、HTTP 412、HTTP 429）暂停 10 分钟，连续发生时翻倍，最长 60 分钟。暂停期间标签页顶部显示「B 站暂时限制了查询，将在 hh:mm 重试」，不弹提示条。
13. 网络错误不提示，下一轮照常。
14. 退出登录或切换账号时，清空基线、未读和缓存的动态。

**页面**

15. 「直播列表」抽屉有三个标签：直播列表、动态、粉丝牌。动态标签在有未读时显示数字，顶栏的「直播列表」按钮显示一个未读点。
16. 顶部是一排收藏账号的头像，有未读的带点。点头像只看这个人，再点一次取消。未关注的账号头像变灰，提示「未关注，收不到新动态提醒」，附去关注的链接。
17. 头像下面是类型筛选：全部、视频、图文、转发。
18. 列表按时间倒序。未读和已读之间有一条「以上是新动态」分隔线。
19. 标签页可见并停留 1.5 秒后，当前筛选下的动态记为已读。
20. 卡片显示作者、时间、类型、正文（最多 6 行，可展开）、图片或视频封面、被转发的原动态。动作有「在 B 站打开」，作者正在直播时多一个「进入直播间」。
21. 点图片或视频封面，在系统浏览器里打开原动态。
22. 列表底部有「加载更早的动态」，由用户点击触发，每次最多向前翻 5 页关注动态流。
23. 按人筛选时，如果缓存里这个人的动态少于 5 条，自动读取一次他的空间动态（每人 5 分钟内至多一次）。
24. 只读。不提供点赞、评论、转发。

## B2. 接口

所有接口都在 `https://api.bilibili.com`，都需要登录。

| 接口 | 用途 | 状态 |
| --- | --- | --- |
| `GET /x/polymer/web-dynamic/v1/feed/all/update?type=all&update_baseline=<id>` | 基线之后有几条新动态，返回 `update_num` | 2026-11-26 登录态 HTTP 200、`code=0`，返回 `update_num=0` |
| `GET /x/polymer/web-dynamic/v1/feed/all?type=all&offset=<id>&timezone_offset=-480&features=itemOpusStyle` | 关注动态流，返回 `items`、`offset`、`has_more`、`update_baseline` | 2026-11-26 登录态 HTTP 200、`code=0`，首屏 26 条；脱敏样本见 [community.md](community.md#收藏动态监控的接口探测) |
| `GET /x/polymer/web-dynamic/v1/feed/all?host_mid=<uid>` | 关注流按人过滤 | 2026-11-26 登录态 HTTP 200、`code=0`，对首屏一位作者返回 12 条 |
| `GET /x/polymer/web-dynamic/v1/feed/space?host_mid=<uid>` | 某人的空间动态 | 2026-11-26 登录态带 WBI 与不带 WBI 均 HTTP 200、`code=0`，各返回 14 条；本次请求不依赖 WBI |
| `GET /x/relation/relations?fids=<uid,uid,…>` | 批量查询是否已关注 | 2026-11-26 登录态 HTTP 200、`code=0`，响应包含 5 个 UID 键；关系项内部字段未记录 |

**预期的条目结构**（来自对网页端的既有了解，必须用 B0 的真实响应核对）：

```
item
├─ id_str                      动态 id，64 位整数的字符串
├─ type                        DYNAMIC_TYPE_AV | _DRAW | _WORD | _ARTICLE | _FORWARD | _LIVE_RCMD | …
├─ modules
│   ├─ module_author           mid, name, face, pub_ts（秒）
│   ├─ module_tag              text === '置顶' 表示置顶
│   └─ module_dynamic
│       ├─ desc                text
│       └─ major               type 与对应字段：
│                              archive { bvid, title, cover, duration_text }
│                              opus    { title, summary { text }, pics [{ url, width, height }] }
│                              draw    { items [{ src, width, height }] }
│                              article { id, title, covers [] }
│                              live_rcmd { content }
└─ orig                        被转发的原动态，结构相同；原动态被删除时类型为 DYNAMIC_TYPE_NONE
```

**B0 实测差异。** `DRAW` 与 `ARTICLE` 的样本都使用 `major.opus`，不是预期的 `major.draw` 或 `major.article`；`FORWARD` 主条目的 `major` 无内容，原动态使用 `orig.modules.module_dynamic.major.opus`。转发条目的 `module_dynamic.desc` 是富文本对象，其余本次样本是字符串。已保存样本结构和接口结果见 [community.md](community.md#收藏动态监控的接口探测)，解析实现以样本为准。

### B0：登录态探测

应用的登录信息用系统密钥加密保存在 `session.bin`，独立脚本读不到，所以探测要在应用里跑。为了不碰你的正式数据目录，用一个临时目录登录一次。

新增 `tests/research/dynamics-probe.cjs`，参照现有研究脚本启动测试构建：

1. `LAPLACE_TEST_DIR` 指向 `test-results/dynamics-probe/profile`。
2. 启动隔离的临时登录窗口，你用手机扫码一次。脚本不读取正式应用资料目录。
3. 登录成功后，脚本在主进程里依次请求上表的五个接口，每次间隔 3 秒。`feed/space` 分别试带 WBI 签名和不带签名。`host_mid` 用关注动态流第一页里出现的第一个作者。
4. 每个请求记录：HTTP 状态、`code`、`message`、`data` 的顶层字段名、条目类型的计数。
5. 每种类型保存一条样本到 `tests/fixtures/dynamics/<type>.json`。保存前脱敏：名字、正文、标题换成等长的占位字符，uid 和动态 id 换成固定的假值，图片地址只保留主机名和路径的目录部分。
6. 结束后删除临时目录里的登录信息。

探测要回答的问题，结论写进 [community.md](community.md)：

- 上表每个接口在登录态下是否可用，是否需要签名。
- 实际的字段结构与上面的预期差在哪。
- `feed/all` 的 `host_mid` 过滤是否可用（决定 B1 第 23 条用哪个接口）。
- 批量关系接口是否可用（决定 B1 第 16 条怎么判断「未关注」）。

脱敏后的样本要提交进仓库，它们是解析测试的输入。

## B3. 类型

新增 `src/shared/dynamics.ts`。

```ts
export type DynamicKind = 'video' | 'draw' | 'word' | 'article' | 'forward' | 'live' | 'other'
/** 可以单独关闭提醒的类型。'live' 从不提醒，'other' 总是提醒。 */
export const REMINDABLE_KINDS = ['video', 'draw', 'word', 'article', 'forward'] as const
export type RemindableKind = typeof REMINDABLE_KINDS[number]

export interface DynamicImage { url: string; width?: number; height?: number }
export interface DynamicContent {
  id: string                 // id_str，全程用字符串
  kind: DynamicKind
  uid: number
  name: string
  face?: string
  publishedAt: number        // 毫秒
  text: string               // 至多 2000 字
  title?: string             // 视频、专栏、图文的标题
  images: DynamicImage[]     // 至多 9 张
  video?: { bvid: string; cover?: string; duration?: string }
  pinned?: boolean
  url: string                // https://t.bilibili.com/<id>
}
export interface DynamicItem extends DynamicContent {
  /** 转发时的原动态；原动态已删除时为 null。 */
  origin?: DynamicContent | null
}

/** 数字字符串的比较：先比长度再比字典序，避免 64 位整数丢精度。 */
export function compareDynamicIds(a: string, b: string): number

export interface DynamicReminderSettings {
  enabled: boolean
  system: boolean
  pollSeconds: number
  kinds: Record<RemindableKind, boolean>
}
export const DEFAULT_DYNAMIC_REMINDERS: DynamicReminderSettings = {
  enabled: false, system: false, pollSeconds: 120,
  kinds: { video: true, draw: true, word: true, article: true, forward: false },
}
export const MIN_DYNAMIC_POLL_SECONDS = 60
export const MAX_DYNAMIC_POLL_SECONDS = 600
export function normalizeDynamicReminders(value: unknown): DynamicReminderSettings
export function validDynamicReminders(value: unknown): value is DynamicReminderSettings

export interface DynamicAuthor {
  roomId: number
  uid: number
  name: string
  face?: string
  /** undefined 表示还没查到。 */
  followed?: boolean
  muted: boolean
  unread: number
}
export interface DynamicsState {
  status: 'off' | 'login-required' | 'ok' | 'paused'
  pausedUntil?: number
  checkedAt?: number
  authors: DynamicAuthor[]
  /** 新的在前，至多 300 条。 */
  items: DynamicItem[]
  /** 这个 id 及更早的算已读。 */
  readMark?: string
  unread: number
}
export interface DynamicNotice { items: DynamicItem[]; count: number; authors: number; summary: boolean }
```

转发默认不提醒，因为转发的量通常最大，价值最低。

## B4. 请求与解析

新增 `src/main/bili/dynamics.ts`，结构照 [community.ts](../src/main/bili/community.ts)：解析函数是导出的纯函数，网络访问通过可注入的网关。

```ts
export interface DynamicsGateway {
  updateCount(baseline: string): Promise<number>
  feed(offset?: string): Promise<{ items: DynamicItem[]; offset?: string; hasMore: boolean; baseline?: string }>
  author(uid: number): Promise<DynamicItem[]>
  relations(uids: number[]): Promise<Map<number, boolean>>
}
export function parseDynamicItem(raw: unknown): DynamicItem | undefined
export function parseFeed(raw: unknown): { items: DynamicItem[]; offset?: string; hasMore: boolean; baseline?: string }
export const dynamicsGateway: DynamicsGateway
```

**解析规则**

- `id_str` 必须匹配 `/^\d{1,20}$/`，否则丢弃这一条。
- 作者 uid 必须是正的安全整数。
- 类型映射：`_AV` → `video`，`_DRAW` → `draw`，`_WORD` → `word`，`_ARTICLE` → `article`，`_FORWARD` → `forward`，`_LIVE_RCMD` → `live`，其余 → `other`。
- 图片和头像地址只接受 `hdslb.com` 域名，并统一成 `https`。做法同 `community.ts` 里的 `image()`，把它提到共用位置复用。
- `bvid` 必须匹配 `/^BV[0-9A-Za-z]{10}$/`。
- `url` 不采用接口返回的跳转地址，用校验过的 id 自己拼。
- 正文取纯文本，不保留富文本节点。
- 解析任何一条出错都只丢弃这一条，不让整页失败。整页的 `items` 不是数组时抛出「动态列表格式变化」。

**请求**

- 用 `biliData`，`referer` 设为 `https://t.bilibili.com/`（`biliRequest` 默认是直播域名）。
- 是否加 WBI 签名按 B0 的结论决定。需要时用现有的 `signWbi`。

## B5. 监控

新增 `src/main/dynamics-monitor.ts`。结构照 [live-monitor.ts](../src/main/live-monitor.ts)：所有外部依赖从构造函数注入，方便单元测试。

```ts
export class DynamicsMonitor {
  constructor(deps: {
    gateway: DynamicsGateway
    uid: () => number                               // 当前登录账号，0 表示未登录
    resolveUid: (roomId: number) => Promise<number> // 房间号 → 主播 uid
    store: DynamicsStore                            // 见 B6
    publish: (state: DynamicsState) => void
    notify: (notice: DynamicNotice) => void
    now?: () => number
    random?: () => number                           // 抖动用，测试里固定
    autoPoll?: boolean
  })
  configure(settings: DynamicReminderSettings): void
  setFavorites(favorites: unknown): void
  accountChanged(): void
  state(): DynamicsState
  poll(): Promise<void>
  refresh(): Promise<void>           // 用户手动，10 秒内至多一次
  more(): Promise<{ added: number; hasMore: boolean }>
  author(uid: number): Promise<void> // 按人补读，每人 5 分钟内至多一次
  read(uid?: number): void
  dispose(): void
}
```

**房间号到 uid。** 收藏项只有房间号。`resolveUid` 在 [index.ts](../src/main/index.ts) 里这样提供：先看已打开的房间（`rooms.info(roomId)?.anchorUid`），没有再调 `community.roomInfo(String(roomId))`。结果持久化（见 B6），一个收藏只查一次。未解析的收藏排队处理，一次一个，间隔 2 秒。

**是否已关注。** 调用 `gateway.relations`，结果缓存 24 小时。如果 B0 证实批量接口不可用，就退一步：某个 uid 的动态在关注流里出现过即视为已关注，否则保持 `undefined`，界面上显示「未确认是否关注」。

**一轮查询**

```
前提：已开启、已登录、至少有一个未静音且已解析出 uid 的收藏、不在暂停期内。

1. 没有基线（第一次）：
     读第一页 → 基线 = 返回的 baseline（没有就取最大的 id）
     把这一页里收藏账号的动态放进缓存 → 不提醒 → 结束
2. 有基线：
     n = updateCount(基线)
     n == 0 → 结束
3. 从第一页开始读，直到出现 id <= 基线的条目，或读满 3 页
4. 留下：作者是收藏账号、没有静音、id > 基线、缓存里没有的
5. 新基线 = 第一页返回的 baseline
6. 合并进缓存，按 id 倒序，裁到 300 条
7. 需要提醒的 = 第 4 步的结果里，类型不是 live 且该类型的提醒是开着的
   有的话发一条 notice
8. 持久化，publish
```

**要点**

- 置顶动态会排在别人的空间动态最前面，关注流里不会，但解析时仍然保留 `pinned`。判断新旧一律用 id 比较，不看位置。
- 同一时间只有一轮在进行。做法同 `LiveMonitor.poll` 的 `pending`。
- 定时用 `setTimeout` 逐轮安排，间隔为 `pollSeconds × (0.9 + 0.2 × random())`。
- 请求发出后账号变了，结果丢弃。做法同 `CommunityService.session().check()`。
- **重启后的第一轮**：`summary` 为 true，只发汇总。新动态超过 20 条时文案只给数量。
- **退避**：`BiliApiError.code` 为 `-352`、`-412`、412、429 时进入暂停，时长 10、20、40、60 分钟递增，成功一轮后归零。`-101` 时状态变为 `login-required`，停止轮询，等账号变化。
- **`publish` 节流**：一秒内至多一次。

**未读**

- `readMark` 是一个动态 id。`unread` = 缓存里 id 大于 `readMark`、作者未静音的条数。
- `read()` 把 `readMark` 设为缓存里最大的 id。`read(uid)` 用于按人筛选：这时不能动全局的 `readMark`，改为在作者上记 `readMark`，计算未读时取两者中较大的。

## B6. 存储

新增 `src/main/dynamics-store.ts`，文件 `userData/dynamics.json`，用现有的 `atomicWrite`，写法照 [settings.ts](../src/main/settings.ts)（串行写队列）。

```json
{
  "version": 1,
  "uids": { "21452505": 434334701 },
  "account": 12345,
  "baseline": "1000000000000000000",
  "readMark": "999999999999999999",
  "authorRead": { "434334701": "999999999999999999" },
  "followed": { "434334701": { "value": true, "at": 1764000000000 } },
  "items": []
}
```

- `uids`（房间号到主播 uid）与账号无关，一直保留。
- 其余字段属于 `account`。读取时如果 `account` 与当前登录账号不同，只保留 `uids`。
- 读取时逐项校验，任何一项不合法就丢弃那一项。文件损坏时按空处理。
- 写入有 2 秒的合并延迟，退出前在 [app-lifecycle.ts](../src/main/app-lifecycle.ts) 里刷一次。

不放进 `history.sqlite`：它受「保存本地记录」开关控制，表结构也是为弹幕设计的。动态缓存只有几百条，一个 JSON 文件足够。

## B7. IPC 与接线

**通道**（加到 `shared/ipc.ts`）

| 常量 | 通道 | 方向 | 内容 |
| --- | --- | --- | --- |
| `dynamicsState` | `dynamics:state` | 调用 | 返回 `DynamicsState` |
| `dynamicsChanged` | `dynamics:changed` | 推送 | `DynamicsState` |
| `dynamicsNotice` | `dynamics:notice` | 推送 | `DynamicNotice` |
| `dynamicsOpen` | `dynamics:open` | 推送 | 无参数。点击系统通知后让界面打开动态标签 |
| `dynamicsRead` | `dynamics:read` | 调用 | 参数 `uid?: number` |
| `dynamicsRefresh` | `dynamics:refresh` | 调用 | 手动查询 |
| `dynamicsMore` | `dynamics:more` | 调用 | 返回 `{ added, hasMore }` |
| `dynamicsAuthor` | `dynamics:author` | 调用 | 参数 `uid: number` |

**preload**

```ts
dynamics: {
  state: () => invoke(IPC.dynamicsState),
  onChanged: (listener) => subscribe<DynamicsState>(IPC.dynamicsChanged, listener),
  onNotice: (listener) => subscribe<DynamicNotice>(IPC.dynamicsNotice, listener),
  onOpen: (listener) => subscribe<void>(IPC.dynamicsOpen, listener),
  read: (uid) => invoke(IPC.dynamicsRead, uid),
  refresh: () => invoke(IPC.dynamicsRefresh),
  more: () => invoke(IPC.dynamicsMore),
  author: (uid) => invoke(IPC.dynamicsAuthor, uid),
},
```

**主进程接线**（`index.ts`，放在 `liveMonitor` 之后）

```ts
const dynamics = new DynamicsMonitor({
  gateway: dynamicsGateway,
  uid: () => auth.uid,
  resolveUid: async roomId => rooms.info(roomId)?.anchorUid ?? (await community.roomInfo(String(roomId))).anchorUid,
  store: dynamicsStore,
  publish: state => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.dynamicsChanged, state) },
  notify: notice => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send(IPC.dynamicsNotice, notice)
    if (!settings.get().dynamicReminders.system || mainWindow.isFocused() || !Notification.isSupported()) return
    showNotification(noticeTitle(notice), noticeBody(notice), () => mainWindow?.webContents.send(IPC.dynamicsOpen))
  },
})
```

- 收藏列表复用现有的 `live:watch`，不新增通道：`handle(IPC.liveWatch, favorites => { dynamics.setFavorites(favorites); return liveMonitor.setFavorites(favorites) })`。`LiveMonitor.setFavorites` 只校验并取用 `roomId` 和 `name`，多出来的字段不影响它。
- 启动时在读完设置后调用 `dynamics.configure(settings.get().dynamicReminders)`，位置同 `liveMonitor.configure`。
- `settingsUpdate` 处理里加一行 `dynamics.configure(next.dynamicReminders)`。
- 登录、退出登录处调用 `dynamics.accountChanged()`，位置同 `community.reset()`（`index.ts` 第 348、358 行）。
- 退出时 `dynamics.dispose()` 并刷写存储。
- 提示文案 `noticeTitle`、`noticeBody` 放在 `shared/dynamics.ts`，界面的提示条用同一组函数，保证两处文案一致。

## B8. 设置

`AppSettings` 增加 `dynamicReminders: DynamicReminderSettings`。整条链：

| 文件 | 改动 |
| --- | --- |
| `shared/types.ts` | `AppSettings` 加字段 |
| `shared/settings.ts` | `DEFAULT_SETTINGS` 加默认值 |
| `shared/dynamics.ts` | `normalizeDynamicReminders`、`validDynamicReminders`，写法照 `shared/live.ts`。注意 `kinds` 是嵌套对象，校验时要求恰好有五个键且都是布尔 |
| `main/settings.ts` | `load()` 里归一化；`update()` 里校验、把键加入白名单、更新错误文案；`get()`、`update()` 和初始值的深拷贝要包含 `dynamicReminders.kinds` |
| `main/index.ts` | 见 B7 |
| `shared/preferences.ts` | `settingsPatch` 的字段列表、`general` 分组的类型和检查都加上 `dynamicReminders`。导入旧版导出文件时缺这个字段，要按默认值补，不能判为无效 |
| `SettingsDialog.tsx` | 「提醒」分区在开播提醒之后加一组「动态提醒」：总开关、系统通知、检查间隔、五个类型开关。本地状态、`problems` 校验和 `save()` 的补丁照开播提醒的写法 |

提示条的位置沿用开播提醒的 `liveReminders.position`，不另设。

## B9. 收藏项扩展

[shared/community.ts](../src/shared/community.ts) 的 `FavoriteRoom` 增加可选字段：

```ts
export interface FavoriteRoom { roomId: number; name: string; /** false 表示不监控这个账号的动态；缺省为监控。 */ dynamics?: boolean }
```

- `normalizeFavorites`（[shared/favorites.ts](../src/shared/favorites.ts)）：只在值为 `false` 时保留这个字段，其余情况不写，这样旧数据和新数据的形状一致。
- 设置搬运的 `favorites` 分组经过 `normalizeFavorites`，自动带上。
- 收藏项不存 uid。uid 由主进程解析并保存在 `dynamics.json`，这样收藏的数据结构不依赖动态功能。

## B10. 界面

### 新增文件

| 文件 | 内容 |
| --- | --- |
| `src/renderer/src/useDynamics.ts` | 订阅状态和提示的钩子，在 `App` 里用一次 |
| `src/renderer/src/DynamicsFeed.tsx` | 动态标签页，懒加载 |
| `src/renderer/src/DynamicCard.tsx` | 单张卡片，`memo` |
| `src/renderer/src/styles/dynamics.css` | 样式 |

### `useDynamics`

```ts
export function useDynamics(openTab: () => void): DynamicsState | undefined
```

- 挂载时调用 `window.api.dynamics.state()`，之后订阅 `onChanged`。
- 订阅 `onNotice`：调用 `toast(noticeTitle(notice), 'info', { kind: 'dynamic', duration: 7000, action: { label: '查看', run: openTab } })`。
- 订阅 `onOpen`：直接 `openTab()`。
- 写法照 [useLiveMonitor.ts](../src/renderer/src/useLiveMonitor.ts)，回调放在 ref 里，订阅只建立一次。

### 修改

| 文件 | 改动 |
| --- | --- |
| [toasts.tsx](../src/renderer/src/toasts.tsx) | `kind` 的类型改为 `'live' \| 'dynamic'`；第 77 行决定角落的判断改为「有 `kind` 就用开播提醒的位置」 |
| [CommunityPanel.tsx](../src/renderer/src/CommunityPanel.tsx) | `CommunityTab` 改为 `'following' \| 'dynamics' \| 'medals'`；`labels` 和标签按钮加一项，图标从 `@icons` 增补一个；新增属性 `dynamics?: DynamicsState`、`onOpenSettings`；`tab === 'dynamics'` 时渲染 `<DynamicsFeed/>`；标签文字在有未读时写成「动态 3」 |
| [App.tsx](../src/renderer/src/App.tsx) | 调用 `useDynamics(() => { setCommunitySide('left'); setCommunityTab('dynamics') })`；把状态传给 `CommunityPanel`；`.follow-trigger` 在 `dynamics?.unread` 大于 0 时加 `data-unread` |
| [ThumbnailImage.tsx](../src/renderer/src/ThumbnailImage.tsx) | 第 5 行的路径白名单从 `face\|live` 放宽，具体加哪些目录以 B0 样本里的真实图片地址为准 |
| [LiveDirectory.tsx](../src/renderer/src/LiveDirectory.tsx) | 收藏项的操作里加一个「动态提醒」开关，写回 `FavoriteRoom.dynamics` |
| [onboarding.ts](../src/renderer/src/onboarding.ts) | 使用说明加一条 |

### `DynamicsFeed`

```ts
interface DynamicsFeedProps {
  uid: number                                         // 当前登录账号
  state?: DynamicsState
  liveRooms: Record<number, LiveRoomSnapshot>         // 判断作者是否正在直播
  onOpenRoom: (roomId: number) => Promise<void>       // 「进入直播间」
  onLogin: () => void
  onOpenSettings: () => void
}
```

结构：

```
DynamicsFeed
├─ 状态条             关闭／未登录／暂停中／上次检查时间与手动刷新按钮
├─ 作者横条           头像 + 未读点；点击筛选
├─ 类型筛选           全部／视频／图文／转发
└─ 列表
    ├─ DynamicCard × n          先显示 60 条，滚动到底再加 60 条
    ├─ 「以上是新动态」分隔线
    └─ 「加载更早的动态」
```

- 筛选状态是组件内的 `useState`，不保存。
- 已读：用 `IntersectionObserver` 确认列表顶部可见，1.5 秒后调用 `window.api.dynamics.read(筛选中的 uid)`。标签切走或抽屉关闭时取消计时。
- 分隔线的位置在打开标签时固定下来，标记已读后不立刻消失，下次打开才更新。否则用户正看着，分隔线就没了。
- 三种空状态分别写文案：没有收藏、收藏的账号都未关注、暂时没有动态。

### `DynamicCard`

- 所有文字用文本节点渲染，不用 `dangerouslySetInnerHTML`。
- 链接都是 `<a href target="_blank" rel="noreferrer">`，由主窗口现有的 `setWindowOpenHandler` 交给系统浏览器（只放行 `https`）。
- 图片：1 张时宽度铺满、高度上限 280px；2 到 4 张两列；5 到 9 张三列，方形裁切。都走 `ThumbnailImage`，`loading="lazy"`。
- 视频：16:9 封面、右下角时长、下方两行标题。
- 转发：正文下面内嵌一张浅底的引用卡，显示原作者和原内容；原动态已删除时写「原动态已删除」。
- 「进入直播间」只在 `liveRooms[roomId]?.liveStatus === 1` 时出现，调用 `onOpenRoom` 后关闭抽屉。
- 相对时间（「2 分钟前」）不要每秒更新。标签可见时每分钟整体刷新一次即可。

## B11. 样式

沿用直播列表卡片的视觉语言（[community.css](../src/renderer/src/styles/community.css) 的 `.following-card`）：`--surface-1` 底、1px `--border` 边、`--radius` 圆角。只列出新的类名和关键规则。

```css
.follow-trigger { position: relative; }
.follow-trigger[data-unread]::after { content: ''; position: absolute; top: 6px; right: 8px; width: 7px; height: 7px; border-radius: 50%; background: var(--brand); }
.dynamic-authors { display: flex; gap: 8px; padding: 4px 2px 10px; overflow-x: auto; }
.dynamic-author { position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; }
.dynamic-author[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--accent); }
.dynamic-author.is-unfollowed { filter: grayscale(1); opacity: 0.6; }
.dynamic-card { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-1); }
.dynamic-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
.dynamic-text.is-expanded { display: block; }
.dynamic-images { display: grid; gap: 4px; grid-template-columns: repeat(var(--cols, 3), 1fr); }
.dynamic-images img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: var(--radius-sm); }
.dynamic-video { position: relative; aspect-ratio: 16 / 9; overflow: hidden; border-radius: var(--radius-sm); }
.dynamic-origin { padding: 10px; border-radius: var(--radius-sm); background: var(--surface-2); }
.dynamic-divider { display: flex; align-items: center; gap: 8px; color: var(--accent); font-size: 12px; }
```

- 「直播中」的颜色沿用直播列表的状态配色，见 [community.md](community.md)。
- 新卡片入场用现有的 `fade-up`，只对本次新到的卡片播放一次。今天修过的入场动画问题在这里同样存在：抽屉关闭是 `display: none`，再打开时不能整列重播。做法照 `settleArrival`（[MessageRows.tsx](../src/renderer/src/MessageRows.tsx)）。
- 深色主题不需要单独处理，用的都是主题变量。

## B12. 测试

**`tests/dynamics.test.ts`（解析）**

- B0 保存的每种样本都能解析成预期的 `DynamicItem`。
- 未知类型解析为 `other`，仍然有 `url`。
- 非 `hdslb.com` 的图片地址被丢弃；`http` 被改成 `https`。
- 非法的 `id_str`、`bvid` 导致该条被丢弃，同页其他条目不受影响。
- 转发：原动态存在、原动态已删除两种情况。
- `compareDynamicIds`：不同长度、相同长度、相等。
- `normalizeDynamicReminders` 和 `validDynamicReminders`：缺字段、多字段、越界间隔、`kinds` 缺键。

**`tests/dynamics-monitor.test.ts`（状态机，注入假的网关、时钟和存储）**

- 第一轮只建基线，不调用 `notify`。
- `updateCount` 为 0 时不读动态流。
- 新动态只提醒一次；下一轮同样的数据不再提醒。
- 非收藏账号的动态不进缓存。
- 静音的收藏不提醒、不计未读。
- 关闭的类型不提醒，但进缓存。
- `live` 类型从不提醒。
- 读到基线就停止翻页；最多 3 页。
- 重启后第一轮 `summary` 为 true。
- 账号变化后清空基线、未读、缓存，保留 `uids`。
- 请求途中账号变化，结果被丢弃。
- `-352` 后进入暂停，时长依次 10、20、40、60 分钟；成功一轮后归零。
- `-101` 后状态为 `login-required` 且不再安排下一轮。
- 两次 `poll()` 并发只发一组请求。
- 收藏列表变化：新增的收藏开始解析 uid；移除的收藏从 `authors` 消失。
- `read()` 和 `read(uid)` 对未读数的影响。
- 缓存超过 300 条时丢掉最旧的。

**`tests/preferences.test.ts`**：导入不含 `dynamicReminders` 的旧文件成功；`FavoriteRoom.dynamics` 往返不丢。

**场景 `shell`**（或 `rooms`）：测试夹具里用假的动态状态推送 `dynamics:changed` 和 `dynamics:notice`。

- 顶栏未读点、标签上的数字出现。
- 提示条出现在开播提醒设定的角落，点「查看」打开动态标签。
- 按人筛选、按类型筛选。
- 停留 1.5 秒后调用了 `dynamics:read`。
- 作者正在直播时，「进入直播间」打开一栏并关闭抽屉。
- 抽屉关闭再打开，已显示过的卡片不重播入场动画。

## B13. 实施顺序

| 步 | 内容 | 完成标志 |
| --- | --- | --- |
| B0 | ✅ 2026-11-26 完成登录态探测并保存脱敏样本 | 结果与边界见 [community.md](community.md#收藏动态监控的接口探测) |
| B1 | ✅ `shared/dynamics.ts`：类型、比较、设置的归一化与校验 | 单元测试通过 |
| B2 | ✅ `main/bili/dynamics.ts`：解析与网关 | `tests/dynamics.test.ts` 通过 |
| B3 | ✅ `dynamics-store.ts`、`dynamics-monitor.ts` | `tests/dynamics-monitor.test.ts` 通过 |
| B4 | ✅ 设置全链路、IPC、preload、主进程接线 | 类型检查通过；每轮在主进程日志写一行 `[dynamics]`（未用真实账号运行） |
| B5 | ✅ `useDynamics`、提示条、系统通知 | 集成场景覆盖提示条；**真实账号的新动态提示待用户确认** |
| B6 | ✅ `DynamicsFeed`、`DynamicCard`、抽屉标签、未读点 | B1 第 15 到 24 条，集成场景 `dynamics` |
| B7 | ✅ 收藏项的开关、使用说明、场景测试、文档 | `bun run test:all` 通过，提交并推送 |
| B8 | 聚焦侧栏里的动态、图片查看器、未关注账号的慢速轮询（如果需要） | D3 |

## B14. 风险与对应处理

| 风险 | 处理 |
| --- | --- |
| 接口不公开，字段会变 | 解析逐条容错；未知类型降级成只有链接的卡片；样本测试能在字段变化后第一时间指出哪里坏了 |
| 风控 | 默认关闭、默认 120 秒、带抖动、遇到限制指数退避、所有用户触发的请求都有最小间隔 |
| 关注的人很多，收藏的动态被挤到后面 | 增量读取到基线为止，每轮最多 3 页。超过 3 页的部分会漏掉，但可以通过按人补读看到 |
| 把不可信的内容渲染进界面 | 图片域名白名单、链接自己拼、正文只当文本渲染 |
| 登录信息被用于额外请求 | 首次开启时明确说明；只在主进程发请求；不向任何第三方发送 |

## B15. 实施记录与偏离

2026-11-26 按 B13 完成 B1–B7。下面是与本文前面章节不同的地方，原因都是 B0 证据或未验证的边界。行为说明见 [community.md](community.md#收藏动态)。

| 本文原设想 | 实际实现 | 原因 |
| --- | --- | --- |
| B4：`referer` 设为 `https://t.bilibili.com/` | 沿用 `biliData` 默认 Referer，不带 WBI | B0 的六次成功请求就是这个配置；改用未实测的配置没有证据 |
| B4/B5：网关有 `relations()`，结果缓存 24 小时 | 不调用 `/x/relation/relations` | 实现时关系项字段没有记录。改为：在关注流见到即已关注；读空间动态时用 `module_author.following`；各保留 30 天，没有依据时显示「暂时无法确认是否已关注」。补充探测证实空间动态的这个标记两种取值都可靠，并记录了关系字段（已关注为 `attribute: 2`，未关注者不出现在返回里），但其他取值和批量上限仍未见，暂不改用 |
| B4：只按预期结构解析 | 关注流按样本解析 `major.opus`、富文本 `desc`、`orig`、`live_rcmd.content`；空间动态的图文按 `major.draw` 解析，宽高接受字符串；`major.article` 只作后备 | B0 实测结构与预期不同；补充探测显示空间动态的图文是 `major.draw`，没有标题和正文 |
| B1 第 23 条：按人补读空间动态 | 已确认关注的人读 `feed/all?host_mid=…`（B0 已实测），其他人读空间动态；关注流再出现同一 id 时用它的完整版本替换缓存 | 空间动态的图文没有正文，先缓存它会让正文一直缺失 |
| B3 类型 | `DynamicContent` 多了 `live`；`DynamicsState` 多了 `resolving`、`authorRead`、`hasMore` | 直播推荐要显示房间与封面；界面需要按人已读、识别进度和是否还能加载更早 |
| B5：静音收藏的动态不进缓存 | 进缓存，但不提醒、不计未读，「全部」不列出 | B1 第 10 条要求按人筛选时仍可查看 |
| B5：关闭功能后保留基线 | 关闭时丢掉基线和加载游标 | 避免重新开启时补发关闭期间的提醒；第一轮重新建立基线 |
| B5：第一轮只建基线 | 同时把当时已有的动态设为已读，并等收藏 uid 全部解析后才建基线 | 开启后不应立刻出现一大串未读；先解析完才不会漏掉第一页里的收藏动态 |
| B10：顶栏「直播列表」按钮加未读点；`useDynamics` 返回状态给 `App` | 「直播列表」旁独立的动态按钮带未读数，`Alt+D` 开关；状态放在界面进程的小型存储里，`App` 只订阅未读数 | 入口更直接；新动态只重绘动态标签，不重绘整个窗口 |
| B10：已读条件「当前筛选下」 | 按人筛选标记这个人；按类型筛选时不改变已读 | 已读用 id 阈值表示，无法只标记某一类 |

2026-11-26 用户本人扫码做了补充探测（关注流第二页、两类作者的空间动态、关系字段），结果见 [community.md](community.md#补充探测2026-11-26)。

同日第三轮（用户反馈后）：

| 本文原设想 / B15 | 实际实现 | 原因 |
| --- | --- | --- |
| B5：收藏 uid 逐个解析，间隔 2 秒 | 先用已打开房间的 uid，其余一次 `getRoomBaseInfo` 批量查（每次至多 20 间），批量没有的再逐个；解析完 0.3 秒后开始第一轮 | 13 个收藏逐个查要半分钟，用户第一次打开只看到骨架。批量接口的字段由匿名探测取证 |
| B15：空间动态不带 `features`，图文没有正文 | 先带 `features=itemOpusStyle` 并加 WBI 签名（Referer 为空间页），失败退回原请求；旧格式的图文标 `partial`，完整版本可替换它，反之不行；版本 1 缓存里没有标题和正文的图文升级时标 `partial`，每次运行第一轮后对这些作者补读一次（最多 8 位） | 用户看到空白图文卡片。匿名探测证实不签名为 `-352`、签名后返回完整的 `major.opus`；登录态下的签名请求没有单独取证，所以保留退回路径 |
| B1：只读，不点赞、不评论 | 新增点赞动态、评论列表与回复、评论点赞、发评论和回复。自动查询仍只读；写操作在 `dynamic-interactions.ts`，只由点击触发 | 用户明确要求。读接口字段来自匿名探测；三个写接口按网页端公开请求实现，没有在真实账号上调用，见 [点赞与评论](community.md#点赞与评论) |
| B6：`dynamics.json` 版本 1 | 版本 2，动态多了 `stat`、`reply`、`partial`；版本 1 照常读取 | 卡片要显示计数并打开评论区 |
| B5：第一轮在启动 1.5 秒后执行 | 收藏列表到达（`setFavorites`）或新识别出 uid 时，若本次运行还没有成功的一轮，0.3–0.5 秒后检查；`checkedAt` 存进 `dynamics.json`；状态带 `checking`；打开标签且上次检查超过 1 分钟时调用 `refresh()` | 第一轮总是早于窗口送来收藏列表，静默放弃后要等一整个间隔，用户看到「正在读取动态…」长达数分钟 |
| 计数只在缓存时读一次 | `refreshStats(ids)`：渲染进程报告屏幕上的卡片，主进程用 `detail` 逐条刷新（0.7 秒间隔、每张 10 分钟一次、新请求替换队列、风控暂停）；feed 读到带计数的条目也记为新 | 用户发现部分卡片没有计数（开始保存计数前缓存的条目从未重读） |
| 正文表情只是代码 | 解析 `RICH_TEXT_NODE_TYPE_EMOJI` 节点为 `emotes`（代码 → 图片、大表情标记），存储校验后渲染为图片 | 用户截图里的 `[UPOWER_…_下饭]` 等代码；字段由匿名探测证实 |
| 评论只能发文字 | 输入框加表情面板：账号面板 `x/emote/user/panel/web?business=reply`，失败或为空时用 `x/emote/package?business=reply&ids=1,4`；最近使用存在本机；插入代码到光标处 | 用户反馈。默认包字段由匿名探测证实；账号面板匿名时为 `packages: null`，登录态结构未实测 |

未完成的验证：真实账号收到一次新动态提示（B5 完成标志）、接口频率限制、纯文字等样本外类型、已删除原动态的结构。需要真实登录取证时，由用户本人扫码，只做只读 GET。

---

# C. 收尾

## C1. 文档更新清单

| 阶段 | 文档 |
| --- | --- |
| 监控室 M1 | [player.md](player.md) 新增「监控室」一节；[layouts.md](layouts.md) 提一句（M2 时展开）；[interaction.md](interaction.md) 的快捷键；[设计记录](roadmap-history.md) 把状态改为 ✅ 并补上目的、关键取舍、主要代码、验证；[testing.md](testing.md) 列出新增的检查 |
| 动态 D1、D2 | [community.md](community.md) 新增「动态」一节，含接口证据和未验证的部分；[settings-transfer.md](settings-transfer.md) 的新字段；[设计记录](roadmap-history.md) |
| 两者 | [onboarding.md](onboarding.md) 的使用说明条目；[文档导航](index.md) |

## C2. 仍未验证、需要在实施中确认的事

- A0 已完成可见 3 列测量。4 路和 6 路样本的每路丢帧率均低于 1%；9 路期间一间直播下播，另一间播放时钟停住，其余 7 路中有一路超过 1%，不据此给出稳定的 9 路结论。详情见 [直播画面](player.md#多路真实直播测量a0)。
- 房间实际提供的画质档位，决定墙内画质能省多少（A10）。
- 动态接口频率限制尚未测定；本次约 3 秒的单次间隔未触发错误。
- `/x/relation/relations` 的关系项字段已在补充探测中记录：已关注为 `attribute: 2`，查询的未关注者不在返回里；`attribute` 其他取值和批量上限未见。B1–B7 没有使用这个接口，见 [B15](#b15-实施记录与偏离)。
- 真实账号收到一次新动态提示的端到端效果尚未确认。
- 点赞动态、点赞评论、发评论三个写接口没有在真实账号上调用；登录态下评论分页和空间动态的签名完整格式请求也没有单独取证。
- 纯文字等两轮都没出现的动态类型、已删除原动态和其他账号尚未验证；关注流第二页与空间动态结构已在补充探测中确认。
- 从墙进入聚焦时改用交叉淡入后，观感是否可以接受；不行的话再给墙写一套形变。
