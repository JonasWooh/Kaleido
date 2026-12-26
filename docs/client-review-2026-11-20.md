# 客户端复查 · 2026-11-20

基线：`7644f09`（0.2.6 之后的三次交互修复）。代码怎样分区、各部分怎样协作见 [代码分区与工作逻辑](architecture.md)。上一轮复查的 22 项见 [2026-11-17 修改建议](client-revision-plan-2026-11-17.md)，那些已经改完，这里不重复。

> **状态（2026-11-20）**：下面列出的 R01–R10、P01、P02、S01–S04 以及三处退场动画已全部实施，另外修了实施过程中发现的 R11，随后补做了当时判为“暂不必改”的 P05。逐条结果和改前改后的数字见文末 [实施与复测](#九实施与复测)。正文保留复查当时的描述，其中两处后来被证明不准确，已在原处注明。

## 结论

- 现有检查全部通过：类型检查、341 项逻辑测试、10 个后台场景（`bun run test:all`，91 秒）。
- 在此之外，隔离环境里**实测确认了 10 处交互问题和 2 处性能问题**，另有 3 处已量出数据但目前不必改，4 处只从代码看出、没有实测。
- 最影响日常使用的三处：**有新弹幕时提示气泡出不来**、**有新弹幕时右键菜单会自己关掉**、**发送时消息列表上下跳一下**。它们都只在“房间里有人说话”时出现，而现有测试用的是静止的列表，所以一直没被发现。

| 编号 | 问题 | 依据 | 建议顺序 |
| --- | --- | --- | --- |
| R01 | 有新弹幕时，提示气泡不出现或立刻消失 | 实测 | 第一批 |
| R02 | 有新弹幕时，右键菜单自己关掉 | 实测 | 第一批 |
| R03 | 发送反馈条出现和消失时，消息列表各跳 37px | 实测 | 第一批 |
| R04 | 焦点不在弹出层里时，Esc 关不掉表情框和三个顶栏弹出层；聚焦模式下还会直接退出聚焦 | 实测 | 第一批 |
| R05 | 聚焦模式下按 Alt+数字，会展开隐藏房间的输入区并丢失键盘焦点 | 实测 | 第一批 |
| R06 | 音量滑块的位置要等播放器回报才更新，拖动时被拉回旧值 | 实测 | 第二批 |
| R07 | 调过栏宽后再打开房间，旁边的栏会从旧位置滑一下 | 实测 | 第二批 |
| R08 | 用链接再次打开已打开的房间，会先多出一个占位栏，把其他栏挤窄 | 实测 | 第二批 |
| R09 | 点 +1 时整栏 1000 行全部重新渲染，前后两次 | 实测 | 第二批 |
| R10 | 改任何显示偏好（包括与消息无关的“礼物提示”开关），所有房间的所有行重新渲染 | 实测 | 第二批 |
| P01 | 退出聚焦时，隐藏期间攒下的消息一次补齐，界面卡一下 | 实测 | 第三批 |
| P02 | SC 金额条排空动画每帧重算样式，SC 挂多久就持续多久 | 实测 | 第三批 |
| P03–P05 | 持续消息流、关栏动画、顶栏输入框打字 | 实测，暂不必改 | — |
| S01–S04 | 置顶窗设置保存、缓冲数字上报、失败占位栏的骨架动画、最小化时仍在渲染 | 只读代码 | 顺手改 |

## 怎么测的，能说明什么

三种依据，下文每条都标明是哪一种：

- **回归**：仓库已有的后台集成场景，今天全部通过。
- **实测**：这次新写的探针，在隐藏的 Electron 窗口里跑真实界面，B 站接口用本地夹具代替。脚本是 `test-results/review-20261120/probes.cjs`，只打印观测值。
- **读码**：只从代码推断，没有运行验证。

耗时数字的前提：**开发版 React、关闭硬件加速、隐藏窗口**。开发版 React 比正式版慢两到三倍，所以毫秒数只用来比较“改前改后”和“有负载没负载”，不代表正式包里的实际耗时，也不能换算成帧率。没有测的范围列在文末。

---

## 一、交互问题

### R01 有新弹幕时，提示气泡不出现或立刻消失

- **位置**：[TitleTooltip.tsx:83](../src/renderer/src/TitleTooltip.tsx#L83)、[:92](../src/renderer/src/TitleTooltip.tsx#L92)
- **实测**（探针 `tooltip`）：鼠标停在“设置”按钮上，列表静止时气泡正常出现。房间里来一条新弹幕，气泡消失。之后每 100ms 来一条弹幕，鼠标重新移上去停 2 秒，气泡一次也没出现；弹幕停了以后不移动鼠标，也不会再出现。
- **原因**：气泡在 `window` 上捕获所有 `scroll` 事件，任何滚动都收起气泡并取消等待中的计时。消息列表跟随最新时，每来一批消息就滚动一次，于是 320ms 的出现延迟永远等不完。这个监听分不清是气泡所指的元素在滚，还是别处的列表在滚。
- **修改**：只在滚动的容器包含气泡所指的元素时才收起。

  ```ts
  const scrolled = (event: Event): void => {
    if (fromFocus || !current) return
    const scroller = event.target
    if (scroller === document || (scroller instanceof Node && scroller.contains(current))) hide()
  }
  ```

  这样悬停在弹幕里的昵称上、而这一栏自己在滚动时，气泡仍会收起（它所指的那一行确实移走了）；顶栏、栏头、输入区的气泡不再受影响。
- **验收**：把探针 `tooltip` 的四个观测值改成断言加入 `chat` 场景：持续来消息时气泡能出现并保持；所在列表滚动时收起。

### R02 有新弹幕时，右键菜单自己关掉

- **位置**：[MessageMenu.tsx:53](../src/renderer/src/MessageMenu.tsx#L53)
- **实测**（探针 `menu`）：在一条弹幕上右键，菜单出现。**同一个房间**来一条新弹幕，菜单消失。重新打开后，**另一个房间**来一条新弹幕，菜单同样消失。
- **原因**：与 R01 相同，菜单监听了整个窗口的 `scroll`。热闹的房间里，菜单最多存活到下一批消息（100ms）。
- **修改**：菜单里保存的是消息对象本身，不依赖那一行还在原位，所以不需要因为列表滚动而关闭。改成只响应用户自己的滚轮；点外面和 Esc 已经由原生 popover 处理。

  ```ts
  useEffect(() => {
    const close = (): void => onClose()
    window.addEventListener('wheel', close, { capture: true, passive: true })
    window.addEventListener('blur', close)
    return () => { window.removeEventListener('wheel', close, { capture: true }); window.removeEventListener('blur', close) }
  }, [onClose])
  ```

- **同类监听**：[PopMenu.tsx:48](../src/renderer/src/PopMenu.tsx#L48)、[PlayerVolume.tsx:25](../src/renderer/src/PlayerVolume.tsx#L25)、[DanmakuInput.tsx:104](../src/renderer/src/DanmakuInput.tsx#L104) 也捕获全窗口滚动，但只用来重新定位，不会关闭自己，功能没有问题。它们在打开期间每次列表滚动都量一次位置，可以顺手加上同样的“容器包含锚点才处理”判断。
- **验收**：`rooms` 场景里的右键用例增加“菜单打开后本房间和其他房间各来一批消息，菜单仍在，点击‘复制内容’复制的是原来那条”。

### R03 发送反馈条出现和消失时，消息列表各跳一次

- **位置**：[DanmakuInput.tsx:271](../src/renderer/src/DanmakuInput.tsx#L271)、[composer.css:121](../src/renderer/src/styles/composer.css#L121)
- **实测**（探针 `feedback`）：点发送后，“已发送，等待回显…”这一条出现，消息列表的高度从 465px 变成 428px，最后一条消息的位置上移 37px。反馈条消失时反向再来一次。
- **更正**：复查时这里还写了“中间有一帧最新的一条被裁在下面”。这是探针的采样时机造成的假象：`ResizeObserver` 的回调在同一帧的绘制之前执行，画面上没有出现过这一帧。37px 的跳动本身是真实的。
- **原因**：反馈条在输入区的正常排版里，出现就把输入区撑高，消息列表被压矮。每次成功发送都会经历“出现 → 换文字 → 消失”，所以每发一条弹幕列表上下各跳一次。
- **修改**：把**每次发送都会出现**的两种状态（等待回显、已出现在直播间）移到不占高度的位置，警告和错误仍用现在的反馈条（少见，而且需要醒目）。
  - 建议位置：发送行里字数计数的位置。提交后输入框是空的，计数显示 `0/20` 没有信息量，这时换成带呼吸点的“等待回显”和随后的“已出现”，开始输入下一条时恢复成计数。
  - 收起状态的底栏已经有 `.composer-summary` 显示这段文字，不用改。
- **验收**：发送成功的全过程中，消息列表高度不变。

### R04 Esc 关不掉表情框和顶栏弹出层

- **位置**：[shortcuts.ts:82](../src/renderer/src/shortcuts.ts#L82)、[App.tsx:192](../src/renderer/src/App.tsx#L192)、[EmoticonPicker.tsx:82](../src/renderer/src/EmoticonPicker.tsx#L82)、[LayoutMenu.tsx:89](../src/renderer/src/LayoutMenu.tsx#L89)、[ScReservationCenter.tsx:96](../src/renderer/src/ScReservationCenter.tsx#L96)、[AutoSendCenter.tsx:41](../src/renderer/src/AutoSendCenter.tsx#L41)
- **实测**（探针 `escape`）：
  1. 打开表情框，点一下输入框，按 Esc：表情框还开着。
  2. 打开布局方案，焦点不在它里面时按 Esc：还开着。
  3. 聚焦模式下重复第 1 步：**聚焦模式退出了，表情框还开着**。
- **原因**：这四个弹出层只在自己的 `onKeyDown` 里处理 Esc，焦点必须在它们内部。全局的 Esc 顺序（用户卡片 → 抽屉 → 浮动面板 → 导航 → 退出聚焦）不知道它们的存在。设置里的快捷键说明写的是“Esc：关闭最上层的面板、对话框或表情框”。
- **修改**：照 `FloatingPanel` 里 `panelStack` 的做法，给这类自己管开合的弹出层一个公共的登记处。

  ```ts
  // dismissStack.ts
  const stack: (() => void)[] = []
  export function useDismissable(open: boolean, close: () => void): void {
    const latest = useRef(close); latest.current = close
    useEffect(() => {
      if (!open) return
      const entry = (): void => latest.current()
      stack.push(entry)
      return () => { stack.splice(stack.indexOf(entry), 1) }
    }, [open])
  }
  export function dismissTop(): boolean { const top = stack.at(-1); top?.(); return top !== undefined }
  ```

  四处各加一行 `useDismissable(open, close)`；`App` 的 `closeTop` 在 `closeTopPanel()` 之后、`navigationOpen` 之前加 `if (dismissTop()) return true`。
- **更彻底的做法**：布局方案、预约中心、独轮车中心改用原生 popover（和播放模式菜单 `PlaybackMenu` 一样）。Esc、点外面关闭、显示在最上层、退场动画都由浏览器提供，三处各自的 `pointerdown` 监听可以删掉。见第三节“补动画”的第 1 条。
- **验收**：探针 `escape` 的三个场景都变成“弹出层关闭，聚焦模式保持”，再按一次 Esc 才退出聚焦。

### R05 聚焦模式下 Alt+数字作用到隐藏的房间

- **位置**：[shortcuts.ts:62](../src/renderer/src/shortcuts.ts#L62)
- **实测**（探针 `altdigit`）：两个房间，把第二个的输入区收起，聚焦第一个，按 Alt+2。结果：第二个房间（此时不可见）的输入区被展开，“已收起”的记忆被清除，键盘焦点落到 `body` 上，聚焦的仍是第一个房间。也就是按键看起来没反应，却改掉了另一个房间的状态，还丢了焦点。
- **原因**：选择器 `.room-slot:not(.is-leaving)` 包含了聚焦模式下 `display: none` 的栏。
- **修改**：聚焦模式下 Alt+N 改为“切换聚焦到第 N 个房间并定位它的输入框”，与 Ctrl+Tab 在聚焦模式下切换聚焦房间的行为一致。在 `useShortcuts` 增加 `focusComposer(index)` 动作，由 `App` 实现：聚焦模式下先 `setFocusRoom`，等那一栏显示出来后再调用 `focusRoomComposer(slot, true)`（放进依赖 `focused` 的副作用里，不要用固定延时）。
- **验收**：探针 `altdigit` 改为：隐藏房间的收起状态不变；聚焦切到第 N 个房间，焦点在它的输入框里。

### R06 音量滑块被拉回旧值

- **位置**：[PlayerVolume.tsx:33](../src/renderer/src/PlayerVolume.tsx#L33)；置顶窗的底色滑块是同一种写法，[OverlayApp.tsx:209](../src/renderer/src/OverlayApp.tsx#L209)
- **实测**（探针 `volume`）：音量 60%。把滑块依次设到 70%、80%、90%，每次设完立刻读滑块的值，三次都是 **60%**。命令确实发出去了（0.7、0.8、0.9）。等播放器的回报到达，滑块才变成 90%。
- **原因**：滑块显示的值来自“主界面 → 主进程 → 播放器页面 → 主进程 → 主界面”绕一圈回来的状态。拖动过程中每次输入事件之后，React 都把滑块重置成上一次回报的值，等回报到了再跳过去。回环越慢，滑块越不跟手。
- **修改**：拖动期间用本地值显示，回报追上后交还。

  ```tsx
  const [draft, setDraft] = useState<number>()
  useEffect(() => { if (draft !== undefined && Math.abs(volume.volume - draft) < 0.005) setDraft(undefined) }, [volume.volume, draft])
  // value={draft ?? volume.volume}
  // onChange={e => { const next = Number(e.target.value); setDraft(next); change('volume', next) }}
  // onPointerUp / onKeyUp：300ms 后 setDraft(undefined)，防止回报丢失时卡在本地值
  ```

  同时把命令合并到每帧一次。置顶窗的底色滑块同样处理，并配合 S01。
- **验收**：探针 `volume` 里“输入后立刻读到的值”等于刚设的值；真实桌面上拖动时滑块不抖。后一条需要手动确认。

### R07 调过栏宽后再打开房间，旁边的栏滑一下

- **位置**：[useFlip.ts:25](../src/renderer/src/useFlip.ts#L25)
- **实测**（探针 `flip`）：两个房间，把第一栏加宽 40px（第二栏随之右移 40px），再打开第三个房间。第二栏的位置没有变，却从左边 40px 处滑回原位（一次 170ms 的位移动画）。加宽得越多，滑动越大。
- **原因**：换位动画需要知道每一栏“之前在哪”。这个位置只在房间顺序变化时记录一次，之后调栏宽或缩放窗口都不更新。下次顺序变化（新开房间）时用的是过期的位置。关闭、拖动排序、切换布局之前都主动记录了一次，所以它们没有这个问题，漏的是“打开房间”。
- **修改**：让记录跟着布局变化更新。在 `useFlip` 里观察容器和各项的尺寸，变化时刷新位置（正在播放位移动画的时候跳过，否则量到的是动画中间值）。

  ```ts
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const observer = new ResizeObserver(() => {
      const list = items()
      if (list.some(element => shifts.has(element))) return
      lefts.current = new Map(positions().map(item => [item.id, item.left]))
    })
    observer.observe(container)
    for (const element of items()) observer.observe(element)
    return () => observer.disconnect()
  }, [containerRef, items, positions, orderKey])
  ```

- **验收**：探针 `flip` 的 `largestSpuriousShiftPx` 为 0；`player` 场景里的拖动排序用例仍然通过。

### R08 用链接再次打开已打开的房间，多出一个占位栏

- **位置**：[useRooms.ts:177](../src/renderer/src/useRooms.ts#L177)
- **实测**（探针 `rejoin`，房间查询模拟 300ms）：456 和 457 已经打开，输入 `https://live.bilibili.com/456`。查询期间行尾多出一个占位栏，第一栏从 506px 被挤到 340px，查询返回后占位栏消失，栏宽恢复。
- **原因**：判断“是不是已经打开”只用了 `Number(输入)`，链接和短号都认不出来，于是按新房间处理，先加占位。纯数字的真实房间号没有这个问题。
- **修改**：把主进程的 `parseRoomInput`（[bili/room.ts:42](../src/main/bili/room.ts#L42)）移到 `src/shared`，两边共用。`join` 里先解析，再和已打开房间的 `roomId`、`shortId` 比对；命中就直接返回已有的房间信息，不加占位、不发请求。这样“再输一次就定位过去”从等一次网络请求变成立即响应。
- **验收**：探针 `rejoin` 里不出现占位栏，栏宽不变；`data.joins` 不增加。

### R09 点 +1 时整栏重新渲染

- **位置**：[MessageRows.tsx:24](../src/renderer/src/MessageRows.tsx#L24)、[ChatItem.tsx:153](../src/renderer/src/ChatItem.tsx#L153)
- **实测**（探针 `clicks2`，一栏 1000 行）：点一次 +1，到 React 提交完成用了 92–117ms；作为对照，同样条件下打开“本地记录”抽屉是 2–5ms。发送返回时还要再来一次。
- **原因**：“正在发送 +1”这个状态作为属性传给了每一行（用来禁用每行的 +1 按钮），它一变，行缓存整体作废，1000 行全部重新渲染。
- **修改**：这个状态不传给行，放在列表上。

  ```tsx
  // RoomColumn.tsx
  <ul className="event-list" data-repeating={repeating || undefined} ...>
    <MessageRows ... repeat={repeat} />   {/* 不再传 repeating */}
  ```
  ```css
  /* messages.css */
  .event-list[data-repeating] .message-actions button[aria-label^='加一'] { opacity: 0.45; pointer-events: none; }
  ```

  重复点击已经由 `repeat` 里的 `repeatLock` 挡住，不依赖按钮的禁用状态。`MessageRows` 的缓存依赖里去掉 `repeating`。
- **验收**：探针 `clicks2` 的 `plusOne` 降到与 `reference_openFold` 同一量级。

### R10 改显示偏好时所有房间的所有行重新渲染

- **位置**：[MessageRows.tsx:21](../src/renderer/src/MessageRows.tsx#L21)、[useRoomTimeline.ts:69](../src/renderer/src/useRoomTimeline.ts#L69)、[shared/display.ts:15](../src/shared/display.ts#L15)
- **实测**（探针 `clicks2`，三栏各 1000 行）：点栏头的“礼物提示：开/关”，提交用了 257–279ms。这个开关与消息行无关。
- **原因**：屏蔽规则、高亮规则、重复合并的结果都以**整个偏好对象**为依赖。偏好每次更新都经过 `normalizeDisplay` 生成一个新对象（连里面的数组也是新的），于是不管改的是哪一项，三样东西全部重算，行缓存作废。
- **修改**：各自只依赖自己用到的字段。`useRoomTimeline` 里已经有现成的 `visibilityRules` 字符串，照这个做法：

  ```ts
  // useRoomTimeline.ts
  const filter = useMemo(() => displayFilter(preferences), [visibilityRules])
  // MessageRows.tsx
  const highlightKey = JSON.stringify([preferences.highlightKeywords, preferences.highlightUsers.map(user => user.uid)])
  const matcher = useMemo(() => highlightMatcher(preferences), [highlightKey])
  const mergeKey = [preferences.mergeRepeated, preferences.mergeWindowSeconds, preferences.mergeMinCount, preferences.mergeMaxGap].join()
  const liveRows = useMemo(() => foldRepeated(live, preferences, selfUid), [live, mergeKey, selfUid])
  ```

  字号、紧凑模式、隐藏时间本来就只改栏上的 class 和 CSS 变量，改完后它们也不再触发行渲染。
- **验收**：探针 `clicks2` 的 `giftTickerToggle` 降到个位数毫秒；改屏蔽词、高亮词、合并设置时行仍然正确更新（`rooms` 场景已有这些用例）。

---

## 二、性能

### P01 退出聚焦时一次补齐，界面卡一下

- **位置**：[RoomColumn.tsx:100](../src/renderer/src/RoomColumn.tsx#L100)、[useColumnVisibility.ts](../src/renderer/src/useColumnVisibility.ts)
- **实测**（探针 `focus`）：三个房间，聚焦其中一个，另外两个在隐藏期间各收到 1000 条。退出聚焦时出现一个 **265–268ms** 的长任务，中间一帧间隔 267ms。隐藏期间没有新消息时，同样的退出操作最长一帧是 33ms。
- **原因**：隐藏的栏暂停订阅是对的（省掉了不可见的渲染）。但恢复时把攒下的消息在一次提交里全部挂上去，每栏最多 1000 行。横向滚动把一栏滚回视野时走的是同一条路径。
- **修改**：恢复时分两步。先只渲染最后两屏（约 80 行），画面立刻可用；其余的放到低优先级更新里补上。列表此时在底部，往上面补行不会移动可见内容。

  ```tsx
  // RoomColumn.tsx（示意）
  const awake = !(inactive || !onScreen)
  const sleptAt = useRef<number | undefined>(undefined)
  const [tailOnly, setTailOnly] = useState(false)
  if (!awake) sleptAt.current ??= room.received
  else if (sleptAt.current !== undefined) {
    if (stuck && room.received - sleptAt.current > 200) setTailOnly(true)
    sleptAt.current = undefined
  }
  useEffect(() => { if (tailOnly) startTransition(() => setTailOnly(false)) }, [tailOnly])
  const shownLive = useMemo(() => tailOnly ? visible.slice(-80) : visible, [tailOnly, visible])
  ```

- **验收**：探针 `focus` 里退出聚焦后的最长帧间隔从 267ms 降到 50ms 以内；补齐完成后行数与不分步时一致；正在读历史的栏不走这条路径。

### P02 SC 金额条每帧重算样式

- **位置**：[gifts-superchat.css:143](../src/renderer/src/styles/gifts-superchat.css#L143)、[accessibility.css:9](../src/renderer/src/styles/accessibility.css#L9)
- **实测**（探针 `chips`）：没有 SC 时，3 秒内样式重算 0 次。挂着 6 个金额条时，3 秒内重算 **180 次**（每帧一次），样式计算 116–144ms，主线程任务合计 250–309ms，约占 8–10%。窗口失焦时照常进行（其他循环动画在失焦时会暂停，它不在其中，也不应该暂停）。
- **原因**：金额条的排空是对一个自定义属性做线性动画，再由它驱动渐变背景。这种动画不能交给合成线程，每一帧都要在主线程重算样式并重画。SC 挂多久它就跑多久：30 元是 1 分钟，2000 元是 2 小时，每个房间各算各的。
- **修改**：金额条只有 52px 宽，不需要每秒 60 次更新。把缓动改成 60 级阶梯，每级不到 1 像素，肉眼看不出区别。

  ```css
  .sc-chip { animation: pop-in var(--dur) var(--ease-spring), sc-drain var(--chip-duration, 1ms) steps(60, end) var(--chip-delay, 0ms) both; }
  ```

  `accessibility.css` 里“减少动态效果时保留排空”的那一条同样改成 `steps(60, end)`。1 分钟的 SC 变成每秒更新一次，2 小时的变成每两分钟一次。
- **更正**：这个办法实施后复测不达标。阶梯动画省掉了重画，主线程任务从 250–309ms 降到 133ms，但样式重算仍是每帧一次（3 秒 181 次）：动画只要还挂在主线程上，每帧都会被重新求值。最后改成把“剩余时间”做成按钮里独立的一层，用 `transform: scaleX()` 收缩，由合成线程执行。结果见 [实施与复测](#九实施与复测)。
- **验收**：探针 `chips` 的样式重算次数从 180 降到个位数；金额条在到期时仍然正好排空并移入历史（`superchats.test.ts` 和 `rooms` 场景）。

### P03 持续消息流：量了，目前不必改

- **实测**（探针 `flow`、`profile`）：三栏各 1000 行，每栏每秒 10 条。4 秒内脚本时间 909–967ms，帧间隔中位 16.7ms、95 分位 33.4ms。每栏每秒 100 条时脚本 1285–1315ms，95 分位 50ms。
- **拆开看**：脚本时间里约 250ms 是消息列表跟随最新时的强制排版（写 `scrollTop = scrollHeight`），这部分正式版也有。其余主要是开发版 React 才有的开销（属性校验、`jsxDEV`、差异记录），正式版里没有。
- **判断**：消息量从 10 条每秒涨到 100 条每秒，脚本时间只多了三分之一，说明开销主要是“每批一次”的固定成本，而每批的间隔已经由主进程合并到 100ms。没有发现需要现在处理的问题。
- **如果以后要再降**：让 `useRooms` 的订阅通知合并到每帧一次；见 S04。

### P04 关闭房间栏的动画：量了，目前不必改

- **实测**（探针 `close`）：三栏各 1000 行、自动栏宽，关闭其中一栏。200ms 的动画期间排版 22–23 次，排版耗时 39–43ms，帧间隔 95 分位 33ms、最长 33–50ms。
- **原因**：关闭动画改的是 `flex` 和 `width`，每帧都让其余两栏变宽、重新换行。屏幕外的行有 `content-visibility` 挡着，所以每次只排可见的部分。
- **判断**：软件渲染下掉了一到三帧。这是点击才发生的一次性动画，先在真实桌面上看是否明显，再决定要不要改成位移动画。

### P05 顶栏输入框打字带动所有房间栏：量了，目前不必改

> 后来按下面写的改法做了，结果见文末 [实施与复测](#九实施与复测)。

- **实测**（探针 `clicks`）：三栏各 1000 行时，在房间号输入框里每敲一个字 5.4–8.6ms；只有一栏 30 行时是 2.1–2.5ms。
- **原因**：输入框的内容是 `App` 的状态，每敲一个字 `App` 重新渲染，所有 `RoomColumn` 跟着渲染（它没有 `memo`，传给它的回调每次都是新的）。任一房间的状态推送（观看人数等）走的是同一条路径。
- **判断**：现在的量级不影响输入。房间开得越多这个数字越大，改法也简单，可以和别的改动一起做：把加入房间的表单拆成自己的组件，输入内容留在组件内部；给 `RoomColumn` 加 `memo`，回调改成以房间号为参数的稳定函数。

---

## 三、动画

### 影响流畅性的

| 位置 | 情况 | 处理 |
| --- | --- | --- |
| SC 金额条排空 | 每帧重算样式，持续整个 SC 时长 | P02，改成阶梯 |
| 打开失败的占位栏 | 骨架屏的流光动画改的是背景位置，每帧重画；失败的占位栏会一直留到手动移除 | S03，失败状态下停掉 |
| 关闭房间栏 | 动画改布局宽度 | P04，先实机观察 |
| 抽屉打开时的背景模糊 | 抽屉后面是整窗的 `backdrop-filter: blur(6px)`，后面的弹幕还在不断更新，每次更新都要重新模糊 | 没有测（关闭了硬件加速测不出来）。实机上打开直播列表抽屉、后面有三四栏热闹的弹幕时留意是否发涩；如果是，抽屉打开期间暂停后面各栏的订阅，或者去掉模糊只留半透明遮罩 |

其余的循环动画（直播中的光环、连接状态的脉冲点、声音条、礼物提示的浮动）只动 `transform` 和 `opacity`，并且在窗口失焦时暂停，没有发现问题。定位光圈、自己弹幕到达的高亮、预约倒计时的脉冲动的是 `box-shadow`，但都是短暂或少见的，不必改。

### 值得补的

1. **三个顶栏弹出层没有退场**。布局方案、预约中心、独轮车中心打开时有 160ms 的弹入，关闭是直接消失；工具菜单、播放模式、音量、右键菜单都有退场。和 R04 一起改成原生 popover，退场用 `allow-discrete` 一行过渡就有了，三者行为也统一。
2. **SC 详情和 SC 历史没有退场**。打开时高度从 0 展开，收起时直接消失，下面的消息列表一下子弹上去。改法和“本地记录”抽屉一样：内容保留到过渡结束再卸载（`RoomColumn` 里的 `foldContent` 就是这个写法）。
3. **“回到最新”按钮没有退场**。出现时有上浮淡入，点击后直接消失。可以保留 120ms 淡出。优先级最低。
4. **发送反馈**。不建议给它加高度动画，那样每次发送列表要连续重排十几帧；按 R03 把常见状态移出排版，比加动画更有效。

### 不建议加的

- **聚焦模式的进出、画面的打开和收起**。这两处是瞬间切换，看起来有点硬。但视频是界面下面的另一个原生视图，要让它跟着动画走，就得在动画的每一帧向主进程发一次位置。拖动排序已经在这样做，代价是可以接受的，不过进出聚焦时画面尺寸变化很大，解码画面的缩放会比界面慢半拍，效果很可能不如不加。
- **逐条消息、SC 历史条目、后台房间**的入场或循环动画，理由与上一轮相同。

---

## 四、只从代码看出、没有实测的

### S01 置顶窗每动一下滑块就写一次设置文件

[overlay.ts:133](../src/main/overlay.ts#L133) 的 `update` 每次都调用 `save()`，而底色滑块拖动时每个输入事件都发一次 `update`。写入用的是普通的 `writeFile`，不是仓库里已有的 `atomicWrite`，多次写入可以重叠。重叠写入有可能留下损坏的 `overlay.json`，下次启动读不出来就会回到默认的位置和样式。没有观察到实际损坏。**修改**：`update` 复用已有的 500ms `saveTimer`（窗口移动时就是这样做的），`save` 改用 `atomicWrite`。

### S02 缓冲数字每半秒上报一次，不管变没变

[LivePlayer.tsx:322](../src/renderer/src/LivePlayer.tsx#L322) 每 500ms 生成一个新的 `buffer` 对象，触发一次 `reportUi`，主界面的整个控制条跟着渲染一次。显示出来的只有一位小数。**修改**：先四舍五入到一位小数，与上次相同就不更新状态。

### S03 打开失败的占位栏一直在播骨架动画

[RoomPlaceholder.tsx](../src/renderer/src/RoomPlaceholder.tsx) 在失败状态下仍然渲染头像和两行骨架，它们的流光动画每帧重画，直到用户点“重试”或“移除”。**修改**：失败时给根元素加一个 class，CSS 里对它的 `.skeleton` 设 `animation: none`。

### S04 主窗口最小化时消息列表仍在渲染

栏的可见性用的是 `IntersectionObserver`，它只管“有没有被横向滚出去”。主窗口最小化时（比如只看置顶弹幕窗玩游戏），所有栏仍然每 100ms 渲染一次并做一次强制排版。这正是置顶弹幕窗的典型用法。**修改**：`document.hidden` 为真时同样暂停各栏订阅，回来时补齐。这要先做 P01，否则回到窗口时会卡一下。置顶弹幕窗的消息由主进程直接转发，不受影响。

---

## 五、各功能的使用方式与检查结果

| 功能 | 使用方式 | 检查 | 结果 |
| --- | --- | --- | --- |
| 打开房间 | 输入房间号回车 | 回归（各场景） | 正常 |
| | 再次输入已打开的房间号，定位并闪一圈 | 回归 `rooms` | 正常 |
| | 用链接或短号再次打开已打开的房间 | 实测 `rejoin` | **R08** |
| | 调过栏宽后打开新房间 | 实测 `flip` | **R07** |
| | 剪贴板粘贴按钮、启动恢复、恢复失败后重试或移除 | 读码 | 未见问题 |
| 关闭房间 | 栏头关闭、付款中禁止关闭 | 回归 `payment` | 正常 |
| | 关闭动画的流畅度 | 实测 `close` | P04，可接受 |
| 排序 | 拖动手柄、Esc 取消、键盘左右 | 回归 `player` | 正常 |
| 栏宽 | 键盘调整 | 实测 `flip` 中用到 | 正常 |
| | 鼠标拖动、双击恢复 | 读码 | 未见问题；现有场景没有覆盖拖动栏宽 |
| 阅读 | 跟随最新、上滚冻结、翻页、未读、回到最新、清空 | 回归 `history` | 正常 |
| | 每秒 10 条和 100 条的持续消息流 | 实测 `flow` | P03，可接受 |
| 发送 | 回车、Shift+回车、输入法、超长、冷却、失败恢复草稿、迟到回执 | 回归 `chat` | 正常 |
| | ↑↓ 调出历史、三次 ↑ 展开列表 | 回归 `chat` | 正常 |
| | 表情：插入、直接发送、未解锁 | 回归 `chat` | 正常 |
| | 发送过程中消息列表是否稳定 | 实测 `feedback` | **R03** |
| | +1（行内按钮） | 回归 `chat`；耗时实测 `clicks2` | 功能正常；**R09** |
| 右键菜单 | 静止的列表上复制、屏蔽、撤销 | 回归 `rooms` | 正常 |
| | 有新消息到达时 | 实测 `menu` | **R02** |
| 提示气泡 | 静止时悬停、键盘聚焦 | 回归 `chat`、`shell` | 正常 |
| | 有新消息到达时 | 实测 `tooltip` | **R01** |
| 输入区折叠 | 把手、逐房间记忆、Alt+数字展开 | 回归 `chat`、`history`、`payment`、`player` | 正常 |
| | 聚焦模式下按 Alt+数字 | 实测 `altdigit` | **R05** |
| Esc | 退出聚焦、收起导航、取消排序、关闭发送历史 | 回归 `player`、`chat` | 正常 |
| | 用户卡片、抽屉、浮动面板 | 读码 | 未见问题 |
| | 表情框或顶栏弹出层打开、焦点在外 | 实测 `escape` | **R04** |
| 聚焦模式 | 进入、退出、切换、直播导航预览 | 回归 `player` | 正常 |
| | 隐藏房间攒了消息后退出 | 实测 `focus` | **P01** |
| 直播画面 | 打开、收起、高度、清晰度、延迟、仅听、全屏、小窗、置顶窗画面、多路上限 | 回归 `player`、`round` | 正常 |
| | 拖动音量滑块 | 实测 `volume` | **R06** |
| SC | 金额条、详情、历史、排序 | 回归 `rooms`，逻辑测试 | 正常 |
| | 金额条排空的开销 | 实测 `chips` | **P02** |
| 布局方案 | 保存、切换、覆盖、改名、删除、快捷键、部分失败 | 回归 `rooms` | 正常 |
| 显示偏好 | 屏蔽、高亮、合并、字号、紧凑、礼物提示 | 回归 `rooms`、`preferences` | 功能正常 |
| | 修改时的响应时间 | 实测 `clicks2` | **R10** |
| 礼物与 SC 付款 | 报价、确认、只提交一次、账本、官方跳转 | 回归 `payment`（模拟订单） | 正常 |
| 预约 | 创建、取消、倒计时显示 | 回归 `payment`，逻辑测试 | 正常 |
| 独轮车 | 重复、拆分、表情、条件动作、暂停、停止 | 回归 `chat`，逻辑测试 | 正常 |
| 置顶弹幕窗 | 打开、锁定、列表和飞过、消息类型开关、画面拖动 | 回归 `rooms`、`player` | 正常 |
| | 底色滑块 | 读码 | S01；与 R06 同类 |
| 本地记录 | 保存、搜索、统计、导出、清空 | 回归 `storage`、`history` | 正常 |
| 设置与搬运 | 修改、取消、导出、导入、备份恢复 | 回归 `preferences`、`startup` | 正常 |
| 直播工具 | 礼物提示、贡献榜、抽奖提示、粉丝牌、用户卡片 | 回归 `rooms`，逻辑测试 | 正常 |
| | 直播列表抽屉的收藏和关注 | 回归 `rooms`、`player` 中用到 | 正常 |
| 窗口 | 关闭和刷新确认、第二实例、最小化恢复、窗口位置记忆、原生全屏 | **未测** | 需要真实桌面，`test:desktop` 这次没有运行 |
| 真实平台 | 登录、真实连接、真实发送、真实付款 | **未测** | 按约定不触碰真实账号 |

## 六、没有覆盖的范围

- 真实显卡合成、多屏和高缩放、真实视频解码的帧率。探针关闭了硬件加速，凡是与绘制和合成有关的结论（抽屉模糊、关栏动画是否掉帧、音量滑块的视觉抖动）都需要在真实桌面上再看。
- 正式构建下的绝对耗时。所有毫秒数来自开发版 React。
- 真实 B 站接口、网络波动、长时间运行。
- 上面标“读码”的条目没有运行验证。

## 七、建议的实施顺序

1. **第一批（R01–R05）**：都是“功能在某种情况下失效”，改动小，互不依赖。每条先把探针里的观测改成会失败的断言加入对应场景，再改代码。
2. **第二批（R06–R10）**：跟手性和响应时间。R09、R10 改的是同一个文件，一起做。
3. **第三批（P01、P02，以及 S01–S04）**：P02 是一行 CSS，可以提前。P01 做完再做 S04。
4. 第三节“值得补的”第 1 条和 R04 一起做；其余动画放最后。

## 八、本地复现

```powershell
bun run test:all
```

```powershell
& "node_modules/electron/dist/electron.exe" --mute-audio test-results/review-20261120/probes.cjs
```

只跑其中几项时在末尾加探针名，用逗号分隔，例如 `tooltip,menu,feedback`。可用的名字：`tooltip`、`menu`、`flip`、`clicks`、`clicks2`、`profile`、`focus`、`flow`、`chips`、`escape`、`volume`、`close`、`rejoin`、`feedback`、`altdigit`。探针依赖 `test:all` 或 `test:integration` 生成的 `test-results/integration/`；结果打印在终端并写入同目录的 `observations.json`。`test-results/` 不纳入版本管理，换一台机器需要重新生成。

手动体验：

```powershell
bun run dev
```

在基线 `7644f09` 上，打开一个正在直播、弹幕较多的房间，就能直接看到 R01（鼠标停在栏头任意按钮上，气泡不出现）、R02（右键一条弹幕，菜单一闪而过）和 R03（发一条弹幕，列表跳一下）。修复后这三处应当都正常。

## 九、实施与复测

实施日期 2026-11-20。每一批改完后都重跑了对应探针和受影响的回归场景，全部改完后跑完整检查。

### 逐条结果

| 编号 | 做法 | 改前 → 改后 |
| --- | --- | --- |
| R01 | 气泡只在滚动容器包含它所指的元素时收起 | 来消息后消失、持续来消息时不出现 → 都正常显示 |
| R02 | 右键菜单改为只响应用户的滚轮（菜单自身内部的滚轮除外） | 本房间或其他房间来消息即关闭 → 保持打开 |
| R03 | “等待回显”“已出现”改成贴在输入框上沿的小标签，+1 的结果也在这里；警告和错误仍用整条提示 | 发送时列表高度 465 → 428px → 全程不变 |
| R04 | 新增 `dismissStack.ts`，表情框和三个顶栏弹出层登记进去，Esc 先关它们 | 关不掉、聚焦模式下直接退出聚焦 → 先关弹出层，再按才退出聚焦 |
| R05 | 聚焦模式下 Alt+数字切换聚焦到那个房间并定位输入框 | 展开隐藏房间的输入区、焦点丢失 → 聚焦切换，焦点在输入框，隐藏房间不变 |
| R06 | 新增 `useDraftValue.ts`；音量和置顶窗底色滑块拖动时显示手上的值；音量命令合并到每帧一次 | 输入后读到的仍是旧值 → 立即是新值 |
| R07 | `useFlip` 用 `ResizeObserver` 让记录的位置跟随布局变化 | 多余位移 40px → 0 |
| R08 | 房间输入的解析规则移到 `shared/roomInput.ts`；已打开的房间直接返回 | 出现占位栏、栏宽 506 → 340px → 无占位栏，栏宽不变，不发请求 |
| R09 | “正在发送 +1”改成列表上的 `data-repeating`，不再传给每一行 | 提交 92–117ms → 2–5ms |
| R10 | 过滤、高亮、合并各自只依赖自己的字段；内容没变的规则列表保持同一个引用 | 提交 257–279ms → 12–22ms |
| R11 | 见下 | — |
| P01 | 新增 `useStagedRows.ts`：积压超过 240 条时先挂最新 80 行，其余每步 200 行低优先级补上 | 最长一帧 267ms → 67ms；部分积压时 50ms |
| P02 | 排空改成独立一层按 `transform` 收缩 | 3 秒内样式重算 181 → 0 次，主线程任务 250–309ms → 2.5ms |
| P05 | 见下 | 三栏各 1000 行时每敲一个字 4.5–29ms → 2.5–3.7ms；一个房间的 20 次状态推送脚本时间 239ms → 158ms |
| S01 | 置顶窗设置延迟 500ms 合并写入，同步写临时文件后改名 | 每个滑块步进写一次、可能重叠 → 合并为一次，不会重叠 |
| S02 | 缓冲数字四舍五入到一位小数，没变就不上报 | — |
| S03 | 打开失败的占位栏停掉骨架动画 | — |
| S04 | 窗口不可见时各栏每秒通知一次，重新可见时立即补齐 | 隐藏后 300ms 内不渲染，约 1 秒后补上；显示后立即补齐 |
| 动画 | 三个顶栏弹出层、SC 详情与历史、“回到最新”按钮增加退场（新增 `usePresence.ts`） | 直接消失 → 120–200ms 退场 |

S04 没有按原建议做成“完全暂停”。可见性的判断在隐藏窗口里无法验证，如果它在某种情况下出错，完全暂停会让聊天停住；每秒一次的合并通知在出错时只会让刷新变粗。

### 实施中发现的 R11：对话框里按 Esc 会动到后面的东西

- **位置**：[shortcuts.ts](../src/renderer/src/shortcuts.ts)
- **实测**（探针 `modal`）：聚焦模式下用 Ctrl+, 打开设置，按 Esc。结果是**聚焦模式退出了，设置还开着**，要再按一次才关。这是基线上就有的问题，不是这次引入的；但 R04 让表情框也进入了 Esc 链，如果不处理，对话框后面开着的表情框会被同一次 Esc 关掉。
- **原因**：全局的 Esc 处理不知道有模态对话框。它先关掉后面的东西，然后阻止了按键的默认行为，对话框自己反而收不到这次 Esc。
- **修改**：有模态对话框打开时，全局处理直接让出 Esc。
- **结果**：设置关闭，聚焦模式保持，后面的表情框不受影响。

### 补做的 P05：房间栏只为自己的房间渲染

复查时把 P05 判为“暂不必改”，实施时照此跳过；之后按原来写的改法补做。

- **修改**：
  - 房间号输入框拆成 [JoinForm.tsx](../src/renderer/src/JoinForm.tsx)，输入的文字、“连接中”“粘贴中”都留在它内部，打字不再经过 `App`。
  - [RoomColumn.tsx](../src/renderer/src/RoomColumn.tsx) 加 `memo`。`App` 传给它的回调改成以房间号为参数的固定函数，聚焦工具栏那段元素用 `useMemo`。
- **实测**（探针 `p05`，三栏各 1000 行）：
  - 每敲一个字：改前两次运行是 4.5–11ms 和 8.9–29ms，改后 2.5–3.7ms。
  - 给其中一个房间连推 20 次观看人数：脚本时间 239ms → 158ms。剩下的是 `App` 自己和那一个房间的栏，另外两栏不再参与。
  - 关栏动画期间的脚本时间 66ms → 46ms（各一次运行），因为留下的栏不再跟着渲染。
- **连带的行为变化**：休眠的栏（聚焦模式隐藏、横向滚出）以前会被 `App` 的任何一次渲染顺带刷新，现在只在醒来或它自己房间的状态变化时渲染。醒来时的补齐走 P01 的分步挂载，探针 `focus` 复测与之前一致（两个隐藏房间各攒 1000 条，最长一帧 67ms，顺序和停靠位置正确）。
- **回归**：`interaction` 场景新增断言：聚焦模式下往顶栏输入框打字、给别的房间推送状态，隐藏的栏都不渲染；它自己的状态推送仍然到达。把 `App.tsx` 和 `RoomColumn.tsx` 退回改前运行，这条断言失败；恢复后重复 12 轮通过。
- **加断言时碰到的一处时序**：新断言让隐藏的栏带着一条积压消息醒来，紧随其后的“窗口不可见时合并通知”用例在栏还没醒稳时就开始数行数，重复运行时过时不过。栏自己的任何一次渲染都会显示已到达的消息，这是预期行为，不是合并通知失效；用例改为先确认栏已经醒来再开始。

### 检查

- 补做 P05 后的 `bun run test:all`：类型检查、341 项逻辑测试、11 个后台场景全部通过；持续消息流、关栏动画、退出聚焦三个探针与之前持平。下面几条是第一轮实施时的记录。
- `bun run test:all`：类型检查、341 项逻辑测试、11 个后台场景全部通过。
- 新增场景 `interaction`（[tests/integration/interaction.cjs](../tests/integration/interaction.cjs)）把上面的探针固化成断言。把源码临时退回基线后运行它，在第一条断言（R01）处失败，说明它不是空测试；恢复后通过。连同 `chat` 场景重复 5 轮通过。
- 改动后重跑了持续消息流、关栏动画和输入框打字三项，与改前持平：脚本时间 927ms（改前 909–967ms），关栏排版 43ms（改前 39–43ms），打字 3.6–4.3ms（改前 5.4–8.6ms）。
- 三个已有场景的断言随行为调整：`chat` 里 +1 的反馈换了位置；`rooms` 里 SC 选中描边改由上层绘制；滚轮历史用例里“回到最新”按钮淡出期间不算“仍在阅读”。

### 仍然没有验证的

- 真实显卡合成下的观感：滑块跟手程度、退场动画、分步补齐时是否看得出行在补上。
- 主窗口最小化或被全屏程序完全遮住时，`document.hidden` 是否如预期为真。S04 的做法保证了它不为真时行为与原来相同。
- 发送状态小标签在真实直播间里的可读性。截图核对过它的位置（输入框上沿居中，不遮挡发送按钮和预约按钮），没有在真实使用中看过。
- P03、P04 按复查时的判断没有改动。P03 没有找到可改的具体缺陷；P04 要改成位移动画，而画面的透明区域跟着布局走，改完的观感在关闭硬件加速的隐藏窗口里看不出来，需要先在真实桌面上确认现在是否明显。

### 之后补的：R01 的另一半

R01 记录的现象是“气泡消失”。隐藏窗口里看不到的是，气泡收起时把 `title` 还给了元素，浏览器随即画出自己的白色气泡，所以实际看到的是深色气泡变成白色并随弹幕刷新。上面的修改去掉了“别处滚动”这条触发路径，但点击后停留、提示文字变化、列表内的行滚到鼠标下这三种情况仍会把 `title` 还回去。同一天的后续修改改为在鼠标离开前一直暂存 `title`，见[设计记录“提示气泡不再变成浏览器自带的样式”](roadmap-history.md#提示气泡不再变成浏览器自带的样式2026-11-20)。
