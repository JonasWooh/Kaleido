# 界面文字清单

由 `bun scripts/ui-text.mjs` 从 `src/` 生成，改完文字后重新运行即可更新。共 3151 条，来自 191 个文件；其中 34 条标了 ⚙，是代码拿来比较、当键或当词表用的，不是直接写给用户看的句子。

读法：

- 「位置」是这段文字在代码里的用途：`属性 title` 是鼠标悬停提示，`属性 aria-label` 是图标按钮的名称（读屏和悬停时出现），`属性 placeholder` 是输入框里的灰字，`<button>` `<p>` 这类是标签里的正文，`new Error()` 和「抛出」是报错，其余是变量或字段的名字。
- 文字里的 `${…}` 和 `{…}` 是运行时填进去的内容（数字、名字、另一段文字），改写时要留着。`[input]` `[select]` `[button]` 这类方括号是夹在这句话里的控件或另一块内容，它自己的文字另有一行。`⏎` 是换行。
- 只收含中文的文字。纯英文或纯符号的（如 `SC`、`Esc`、`×`）不在这里。
- 注释、测试和 `docs/` 里的文档不在这里。

## 超出字数上限的

上限见 [ui-text-style.md](ui-text-style.md)。下面各表「超出」一栏写着「实际字数 / 上限」的就是这些；付款、隐私和删了找不回的说明可以超。字数是估的：填进去的内容按两个字算。

| 位置 | 上限 | 共 | 超出 |
| --- | ---: | ---: | ---: |
| 首次引导每步 | 40 | 6 | 0 |
| 使用说明每条 | 24 | 43 | 0 |
| 悬停提示 | 16 | 202 | 40 |
| 提示条 | 20 | 83 | 4 |
| 报错 | 30 | 403 | 7 |
| 设置和面板里的说明 | 30 | 282 | 56 |
| 按钮、菜单项 | 8 | 355 | 14 |

## 目录

- 首次引导、登录与应用外壳：241 条，16 个文件
- 设置：385 条，9 个文件
- 直播画面与播放器：271 条，20 个文件
- 录像：85 条，2 个文件
- 置顶弹幕窗与小窗：63 条，6 个文件
- 监控室、聚焦与布局：171 条，6 个文件
- 打开直播间与直播列表：146 条，5 个文件
- 动态与评论：186 条，9 个文件
- 礼物、SC、预约与账本：368 条，16 个文件
- 独轮车（自动发送）：105 条，2 个文件
- 本地记录：128 条，3 个文件
- 弹幕栏与输入区：187 条，14 个文件
- 样式表里的文字：5 条，4 个文件
- 共用：默认值、校验与名称：219 条，16 个文件
- 主进程：接口报错、系统对话框与后台任务：591 条，63 个文件

## 首次引导、登录与应用外壳

### [renderer/index.html](../src/renderer/index.html)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 42 | `页面` | `<div class="startup-status" role="status">正在启动…</div>` |  |

### [App.tsx](../src/renderer/src/App.tsx)（80）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 84 | `THEME_LABEL › system` | `跟随系统` |  |
| 84 | `THEME_LABEL › dark` | `深色` |  |
| 84 | `THEME_LABEL › light` | `浅色` |  |
| 171 | `App › 属性 aria-label` | `切换直播导航` |  |
| 171 | `App › 属性 title` | `直播导航（Ctrl+L）` |  |
| 175 | `App › toast()` | `读取设置失败：${errorMessage(err)}` |  |
| 181 | `App › toast()` | `切换本地记录失败：${errorMessage(err)}` |  |
| 187 | `App › toast()` | `${on ? '开始' : '停止'}保存本地记录失败：${errorMessage(err)}` |  |
| 191 | `App › toast()` | `加入房间栏失败：${errorMessage(err)}` |  |
| 212 | `App › window.confirm()` | `监控室需要多画面模式。切换为「多画面 · 单声音」并进入？` |  |
| 224 | `App › toast()` | `进入监控室失败：${errorMessage(err)}` |  |
| 228 | `App › name` | `直播间 ${r.info.roomId}` |  |
| 232 | `App › name` | `直播间 ${r.info.roomId}` |  |
| 247 | `App › toast()` | `关闭直播间失败：${errorMessage(err)}` |  |
| 280 | `App › toast()` | `有新版本 ${update.latest}` |  |
| 280 | `App › label` | `查看` |  |
| 299 | `App › room` | `直播间 ${batch.roomId}` |  |
| 301 | `App › label` | `查看` |  |
| 329 | `App › toast()` | `付款正在处理，请等待结果后再关闭直播间` |  |
| 333 | `App › toast()` | `关闭直播间失败：${errorMessage(err)}` |  |
| 356 | `App › toast()` | `这个直播间的独轮车还在运行，关闭会停止它` |  |
| 356 | `App › label` | `仍然关闭` |  |
| 368 | `App › toast()` | `检查登录状态失败：${errorMessage(err)}` |  |
| 509 | `App › toast()` | `退出登录失败：${errorMessage(err)}` |  |
| 522 | `App › recordingNote` | `打开的房间都在保存到本机` |  |
| 523 | `App › recordingNote` | `新打开的房间会保存到本机` |  |
| 523 | `App › recordingNote` | `已暂停，已有记录不受影响；房间栏可单独开启` |  |
| 524 | `App › recordingNote` | `${recordingCount} / ${rooms.length} 个房间在保存，点击统一${settings.saveDanmaku ? '关闭' : '开启'}` |  |
| 531 | `App › 属性 label` | `直播间 ${room.info.roomId}` |  |
| 571 | `App › 属性 aria-label` | `打开关注直播` |  |
| 571 | `App › 属性 title` | `收藏与 B 站关注` |  |
| 571 | `App › <span>` | `直播列表` |  |
| 572 | `App › 属性 aria-label` | `动态，${dynamicsUnread} 条新动态` |  |
| 572 | `App › 属性 aria-label` | `动态` |  |
| 572 | `App › 属性 title` | `收藏主播的动态（Alt+D）` |  |
| 581 | `App › 属性 aria-label` | `进入监控室` |  |
| 581 | `App › 属性 title` | `监控室（Alt+W）` |  |
| 582 | `App › <span>` | `监控室` |  |
| 585 | `App › label` | `直播间 ${room.info.roomId}` |  |
| 587 | `App › 返回值` | `直播间 ${roomId}` |  |
| 591 | `App › 属性 label` | `工具` |  |
| 591 | `App › 属性 title` | `工具（正在保存本地记录）` |  |
| 591 | `App › 属性 title` | `工具` |  |
| 592 | `App › label` | `消费账本` |  |
| 592 | `App › ariaLabel` | `打开消费账本` |  |
| 593 | `App › label` | `搜索与统计` |  |
| 593 | `App › ariaLabel` | `打开本地记录工具` |  |
| 593 | `App › note` | `搜索、单场统计和导出` |  |
| 594 | `App › label` | `粉丝牌` |  |
| 594 | `App › ariaLabel` | `管理粉丝牌` |  |
| 595 | `App › label` | `保存本地记录（所有房间）` | 12 / 8 |
| 595 | `App › ariaLabel` | `切换本地弹幕记录` |  |
| 597 | `App › 属性 aria-label` | `打开设置` |  |
| 597 | `App › 属性 title` | `设置（Ctrl+,）` |  |
| 599 | `App › 属性 title` | `主题：${THEME_LABEL[preference]}（点击切换）` |  |
| 599 | `App › 属性 aria-label` | `切换主题，当前${THEME_LABEL[preference]}` |  |
| 609 | `App › 属性 title` | `退出登录` |  |
| 609 | `App › 属性 aria-label` | `退出登录` |  |
| 615 | `App › <span>` | `未登录时部分用户名会打码` |  |
| 616 | `App › <button>` | `扫码登录` |  |
| 637 | `App › <h1>` | `还没有打开直播间` |  |
| 638 | `App › <p>` | `在上方输入房间号或粘贴直播间链接，可以同时打开多个。` |  |
| 640 | `App › <button>` | `打开直播列表` |  |
| 641 | `App › <button>` | `扫码登录` |  |
| 644 | `App › <li>` | `<kbd>Ctrl+L</kbd> 定位到房间号输入框` |  |
| 645 | `App › <li>` | `登录后才能发弹幕、送礼物和看到完整昵称` |  |
| 645 | `App › <li>` | `在弹幕上点右键，可以复制、+1、屏蔽或高亮` |  |
| 646 | `App › <li>` | `顶栏的「布局」可以把一组直播间存成方案` |  |
| 674 | `App › 属性 aria-label` | `打开直播导航` |  |
| 674 | `App › 属性 title` | `直播导航（Ctrl+L）` |  |
| 676 | `App › <div>` | `正在打开直播导航…` |  |
| 682 | `App › <div>` | `正在打开面板…` |  |
| 696 | `App › 属性 label` | `直播间操作` |  |
| 697 | `App › label` | `转到这个直播间` |  |
| 698 | `App › label` | `切换聚焦到这里` |  |
| 699 | `App › label` | `在浏览器打开` |  |
| 700 | `App › label` | `复制房间号` |  |
| 700 | `App › toast()` | `已复制房间号` |  |
| 700 | `App › toast()` | `复制失败：${errorMessage(err)}` |  |
| 701 | `App › label` | `关闭直播间` |  |

### [AudienceChip.tsx](../src/renderer/src/AudienceChip.tsx)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 9 | `AudienceChip › 属性 title` | `房间观众 ${audience.toLocaleString('zh-CN')}` |  |

### [EntryHint.tsx](../src/renderer/src/EntryHint.tsx)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 40 | `EntryHint › <span>` | `关注了直播间` |  |
| 40 | `EntryHint › <span>` | `进入了直播间` |  |
| 40 | `EntryHint › <span>` | ` · 共 ${item.count} 条` |  |

### [errorText.ts](../src/renderer/src/errorText.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 3 | `errorMessage › 返回值` | `发生了未知错误` |  |

### [FloatingPanel.tsx](../src/renderer/src/FloatingPanel.tsx)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 203 | `FloatingPanel › 属性 aria-label` | `关闭` |  |

### [FollowEgg.tsx](../src/renderer/src/FollowEgg.tsx)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 8 | `LINKS › label` | `主页` |  |
| 9 | `LINKS › label` | `直播间` |  |
| 53 | `FollowEgg › 属性 aria-label` | `枝堇Sumire` |  |
| 61 | `FollowEgg › <p>` | `你看见` |  |
| 62 | `FollowEgg › <h2>` | `<strong>枝堇Sumire</strong>了吗？` |  |
| 64 | `FollowEgg › <p>` | `她没丢，我只是觉得大家有权看看她有多可爱。` |  |
| 71 | `FollowEgg › <button>` | `我已关注` |  |
| 72 | `FollowEgg › 属性 aria-label` | `下次一定` |  |
| 72 | `FollowEgg › <span>` | `下次一定` |  |
| 72 | `FollowEgg › <span>` | `不骗人哦？` |  |

### [ImageViewer.tsx](../src/renderer/src/ImageViewer.tsx)（14）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 261 | `Viewer › 属性 aria-label` | `图片 ${index + 1} / ${images.length}` |  |
| 261 | `Viewer › 属性 aria-label` | `图片` |  |
| 270 | `Viewer › <span>` | `加载中…` |  |
| 271 | `Viewer › <span>` | `图片没有加载出来，可以点右上角「原图」在浏览器里看` |  |
| 275 | `Viewer › 属性 title` | `恢复适应窗口（0）` |  |
| 276 | `Viewer › <a>` | `原图` |  |
| 276 | `Viewer › 属性 title` | `在浏览器打开原图` |  |
| 277 | `Viewer › 属性 aria-label` | `关闭` |  |
| 277 | `Viewer › 属性 title` | `关闭（Esc）` |  |
| 279 | `Viewer › <p>` | `滚轮缩放 · 拖动查看 · 双击放大 · 点空白处关闭` |  |
| 281 | `Viewer › 属性 aria-label` | `上一张` |  |
| 281 | `Viewer › 属性 title` | `上一张（←）` |  |
| 282 | `Viewer › 属性 aria-label` | `下一张` |  |
| 282 | `Viewer › 属性 title` | `下一张（→）` |  |

### [LoginDialog.tsx](../src/renderer/src/LoginDialog.tsx)（11）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 8 | `STATE_TEXT › loading` | `正在获取二维码…` |  |
| 9 | `STATE_TEXT › waiting` | `请使用哔哩哔哩手机客户端扫码` |  |
| 10 | `STATE_TEXT › scanned` | `已扫码，请在手机上确认登录` |  |
| 11 | `STATE_TEXT › expired` | `二维码已过期` |  |
| 12 | `STATE_TEXT › success` | `登录成功` |  |
| 67 | `LoginDialog › 属性 label` | `扫码登录` |  |
| 68 | `LoginDialog › <h2>` | `扫码登录哔哩哔哩` |  |
| 71 | `LoginDialog › 属性 alt` | `登录二维码` |  |
| 77 | `LoginDialog › <p>` | `登录信息加密保存在本机。` |  |
| 80 | `LoginDialog › <button>` | `刷新二维码` |  |
| 84 | `LoginDialog › <button>` | `取消` |  |

### [main.tsx](../src/renderer/src/main.tsx)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 33 | `mount › console.warn()` | `[startup] 设置导入恢复未完成` |  |
| 34 | `mount › console.error()` | `[startup] 界面加载失败` |  |
| 40 | `mount › text.textContent` | `界面加载失败` |  |
| 49 | `mount › action()` | `重新加载` |  |
| 50 | `mount › action()` | `重试恢复` |  |
| 51 | `mount › action()` | `放弃恢复并进入` |  |

### [mount.tsx](../src/renderer/src/mount.tsx)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 38 | `mount › backup` | `部分设置可能停留在导入中途，可到“设置 → 设置搬运”读取导入前备份。` |  |
| 40 | `mount › new Error()` | `上次设置导入未完成，暂时无法恢复原设置。请检查磁盘空间和权限后重试；也可以放弃恢复直接进入，${backup}` | 48 / 30 |
| 41 | `mount › new Error()` | `上次设置导入的恢复记录已损坏，无法恢复。进入应用后，${backup}` |  |

### [onboarding.ts](../src/renderer/src/onboarding.ts)（67）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 18 | `LOGIN_SAFETY` | `B 站官方的扫码登录，不需要输入密码。登录凭证加密保存在本机，只用于访问 B 站，不会上传给开发者或其他第三方。` |  |
| 27 | `TOUR_STEPS › title` | `打开直播间` |  |
| 27 | `TOUR_STEPS › body` | `输入房间号或粘贴链接。能同时开多个，Ctrl+L 回到这里。` |  |
| 28 | `TOUR_STEPS › title` | `直播列表` |  |
| 28 | `TOUR_STEPS › body` | `收藏和 B 站关注，点一下打开。旁边是收藏主播的动态。` |  |
| 29 | `TOUR_STEPS › title` | `扫码登录` |  |
| 29 | `TOUR_STEPS › body` | `登录后才能发弹幕、送礼物、看到完整昵称。${LOGIN_SAFETY}` |  |
| 30 | `TOUR_STEPS › title` | `布局方案` |  |
| 30 | `TOUR_STEPS › body` | `把打开的直播间存成一组，一键切换。` |  |
| 31 | `TOUR_STEPS › title` | `工具` |  |
| 31 | `TOUR_STEPS › body` | `消费账本、搜索与统计、粉丝牌、本地记录总开关。` |  |
| 32 | `TOUR_STEPS › target` | `[aria-label="打开设置"]` |  |
| 32 | `TOUR_STEPS › title` | `设置` |  |
| 32 | `TOUR_STEPS › body` | `外观、屏蔽、提醒都在这里。引导在「使用说明」里重看。` |  |
| 37 | `ROOM_GUIDE › title` | `直播间按钮` |  |
| 38 | `ROOM_GUIDE › points` | `双击标题栏或 Alt+F 聚焦，Esc 退出` |  |
| 39 | `ROOM_GUIDE › points` | `置顶弹幕窗浮在游戏和其他窗口上面` |  |
| 40 | `ROOM_GUIDE › points` | `置顶弹幕窗里点「调整画面」拖动位置` |  |
| 41 | `ROOM_GUIDE › points` | `Alt+R 重新连接` |  |
| 43 | `ROOM_GUIDE › title` | `监控室` |  |
| 44 | `ROOM_GUIDE › points` | `Alt+W 进入，Esc 退出` |  |
| 45 | `ROOM_GUIDE › points` | `单击切换声音，双击聚焦` |  |
| 46 | `ROOM_GUIDE › points` | `拖动格子交换位置` |  |
| 47 | `ROOM_GUIDE › points` | `鼠标移到顶部：添加直播间、换布局、全部静音` |  |
| 48 | `ROOM_GUIDE › points` | `× 只从墙上移除，房间栏不变` |  |
| 50 | `ROOM_GUIDE › title` | `自由排布` |  |
| 51 | `ROOM_GUIDE › points` | `监控室布局选「自由排布」` |  |
| 52 | `ROOM_GUIDE › points` | `拖动格子间的缝调大小，双击均分` |  |
| 53 | `ROOM_GUIDE › points` | `拖到另一格中央交换，拖到边上停靠` |  |
| 55 | `ROOM_GUIDE › title` | `聚焦时切换直播间` |  |
| 56 | `ROOM_GUIDE › points` | `Ctrl+L 打开直播导航` |  |
| 57 | `ROOM_GUIDE › points` | `单击预览弹幕，双击切换` |  |
| 58 | `ROOM_GUIDE › points` | `输入文字筛选，输入房间号按 Enter 打开` |  |
| 60 | `ROOM_GUIDE › title` | `弹幕列表` |  |
| 61 | `ROOM_GUIDE › points` | `右键弹幕：复制、+1、屏蔽、高亮` |  |
| 62 | `ROOM_GUIDE › points` | `Ctrl+Tab 切换直播间` |  |
| 63 | `ROOM_GUIDE › points` | `登录后进直播间先显示最近几条弹幕` |  |
| 64 | `ROOM_GUIDE › points` | `高亮弹幕在置顶弹幕窗和画面弹幕里同样高亮` |  |
| 66 | `ROOM_GUIDE › title` | `发送弹幕` |  |
| 67 | `ROOM_GUIDE › points` | `Enter 发送，Shift+Enter 换行` |  |
| 68 | `ROOM_GUIDE › points` | `↑ 调出最近发送` |  |
| 69 | `ROOM_GUIDE › points` | `点最近发送旁的星标，存为常用语` |  |
| 70 | `ROOM_GUIDE › points` | `输入区的把手收起输入区，草稿和任务保留` |  |
| 71 | `ROOM_GUIDE › points` | `Alt+1…9 跳到对应直播间的输入框` |  |
| 73 | `ROOM_GUIDE › title` | `本地记录` |  |
| 74 | `ROOM_GUIDE › points` | `点标题栏的数据库图标，保存到本机` |  |
| 75 | `ROOM_GUIDE › points` | `「工具」里的「搜索与统计」：搜记录、看单场统计` |  |
| 76 | `ROOM_GUIDE › points` | `「高能时刻」列出弹幕最密的几段，点开回看` |  |
| 77 | `ROOM_GUIDE › points` | `设置 → 记录与缓存 里设保留时间` |  |
| 79 | `ROOM_GUIDE › title` | `录像` |  |
| 80 | `ROOM_GUIDE › points` | `点标题栏的摄像机按钮开始或停止` |  |
| 81 | `ROOM_GUIDE › points` | `不打开画面也能录` |  |
| 82 | `ROOM_GUIDE › points` | `「开播自动录像」在 设置 → 直播画面 → 录像` |  |
| 83 | `ROOM_GUIDE › points` | `文件按「主播_房间号」分文件夹` |  |
| 84 | `ROOM_GUIDE › points` | `退出应用时录像停止` |  |
| 86 | `ROOM_GUIDE › title` | `礼物和 SC` |  |
| 87 | `ROOM_GUIDE › points` | `在直播间底部，登录后可用` |  |
| 88 | `ROOM_GUIDE › points` | `每个账号首次使用前，要先同意风险说明` |  |
| 89 | `ROOM_GUIDE › points` | `每笔付款前都要确认` |  |
| 90 | `ROOM_GUIDE › points` | `在 设置 → 弹幕与礼物 里关闭` |  |
| 91 | `ROOM_GUIDE › points` | `SC「其他金额」填整十的电池数` |  |
| 93 | `ROOM_GUIDE › title` | `收藏动态` |  |
| 94 | `ROOM_GUIDE › points` | `Alt+D 或「直播列表」旁的按钮打开` |  |
| 95 | `ROOM_GUIDE › points` | `默认关闭，开启后用当前账号定时查询` |  |
| 96 | `ROOM_GUIDE › points` | `只含已在 B 站关注的收藏主播` |  |
| 97 | `ROOM_GUIDE › points` | `点赞和评论只在点按钮时发出` |  |
| 98 | `ROOM_GUIDE › points` | `点头像只看一人，「我的收藏」里点铃铛关提醒` |  |

### [OnboardingTour.tsx](../src/renderer/src/OnboardingTour.tsx)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 83 | `OnboardingTour › 属性 aria-label` | `新手引导` |  |
| 88 | `OnboardingTour › <span>` | `第 {shown + 1} / {steps.length} 步` |  |
| 89 | `OnboardingTour › <button>` | `跳过全部` |  |
| 95 | `OnboardingTour › <p>` | `点任意位置完成` |  |
| 95 | `OnboardingTour › <p>` | `点任意位置继续` |  |

### [shortcuts.ts](../src/renderer/src/shortcuts.ts)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 6 | `SHORTCUTS` | `定位到房间号输入框；聚焦时打开直播导航` |  |
| 7 | `SHORTCUTS` | `切换到下一个直播间，加 Shift 切换到上一个` |  |
| 8 | `SHORTCUTS` | `定位到第 1–9 个直播间的输入框` |  |
| 9 | `SHORTCUTS` | `在输入框里调出发过的内容` |  |
| 10 | `SHORTCUTS` | `打开设置` |  |
| 11 | `SHORTCUTS` | `重新连接当前直播间` |  |
| 12 | `SHORTCUTS` | `切换到第 1–9 个布局方案` |  |
| 13 | `SHORTCUTS` | `聚焦当前直播间，再按一次退出` |  |
| 14 | `SHORTCUTS` | `进入或退出监控室` |  |
| 15 | `SHORTCUTS` | `打开或关闭收藏动态` |  |
| 16 | `SHORTCUTS` | `监控室：1…9 / 方向键 / Enter / F` |  |
| 16 | `SHORTCUTS` | `切换声音、移动选择、进入聚焦、全屏` |  |
| 17 | `SHORTCUTS` | `监控室：Shift+方向键` |  |
| 17 | `SHORTCUTS` | `和相邻格子换位（一大多小里换到大画面）` |  |
| 18 | `SHORTCUTS` | `锁定或解锁置顶弹幕窗（全局）` |  |
| 19 | `SHORTCUTS` | `关闭最上层的面板或对话框` |  |
| 107 | `useShortcuts › slot?.querySelector()` | `[aria-label="刷新直播间连接"]` |  |

### [toasts.tsx](../src/renderer/src/toasts.tsx)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 81 | `Toaster › 属性 aria-label` | `通知` |  |
| 94 | `Toaster › 属性 aria-label` | `关闭通知` |  |

### [UserCardDialog.tsx](../src/renderer/src/UserCardDialog.tsx)（19）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 7 | `number › 返回值` | `${(value/10000).toFixed(1)}万` |  |
| 22 | `UserCardDialog › 属性 title` | `用户资料` |  |
| 24 | `UserCardDialog › <div>` | `加载中…` |  |
| 25 | `UserCardDialog › <button>` | `重试` |  |
| 29 | `UserCardDialog › <span>` | `荣耀 {user.wealthLevel} 级` |  |
| 29 | `UserCardDialog › 1` | `总督` |  |
| 29 | `UserCardDialog › 2` | `提督` |  |
| 29 | `UserCardDialog › 3` | `舰长` |  |
| 29 | `UserCardDialog › <span>` | `大航海` |  |
| 31 | `UserCardDialog › <span>` | `粉丝` |  |
| 31 | `UserCardDialog › <span>` | `关注` |  |
| 32 | `UserCardDialog › <p>` | `没有简介` |  |
| 33 | `UserCardDialog › <a>` | `个人空间` |  |
| 34 | `UserCardDialog › 属性 title` | `屏蔽列表已满（200 人）` |  |
| 34 | `UserCardDialog › 属性 title` | `只在本机隐藏，不会影响 B 站` |  |
| 34 | `UserCardDialog › <button>` | `取消屏蔽` |  |
| 34 | `UserCardDialog › <button>` | `屏蔽` |  |
| 35 | `UserCardDialog › <p>` | `屏蔽列表已满（200 人），可在显示设置里删减。` |  |
| 36 | `UserCardDialog › <p>` | `已屏蔽，这个用户的消息和进场提示不再显示。` |  |

## 设置

### [PaymentSetting.tsx](../src/renderer/src/PaymentSetting.tsx)（15）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 43 | `PaymentSetting › status` | `登录后可以为当前账号设置` |  |
| 44 | `PaymentSetting › status` | `正在读取…` |  |
| 45 | `PaymentSetting › status` | `已于 ${when(payments.enabledAt)} 启用` |  |
| 46 | `PaymentSetting › status` | `未启用，赠送礼物和发送 SC 按钮处于锁定状态` |  |
| 48 | `PaymentSetting › <h4>` | `付款功能` |  |
| 50 | `PaymentSetting › <strong>` | `允许赠送礼物和发送 SC` |  |
| 51 | `PaymentSetting › 属性 aria-label` | `允许赠送礼物和发送 SC` |  |
| 55 | `PaymentSetting › <p>` | `关闭后，这个账号的 {asking} 个预约 SC 会被取消，不会发送。` |  |
| 56 | `PaymentSetting › <button>` | `保留` |  |
| 57 | `PaymentSetting › <button>` | `关闭并取消预约` |  |
| 60 | `PaymentSetting › <p>` | `只对当前登录的账号生效，换账号需要分别启用。这个开关立即生效，不需要点保存。` | 38 / 30 |
| 62 | `PaymentSetting › <strong>` | `实验：SC 自定义金额不限整十` |  |
| 62 | `PaymentSetting › <small>` | `发送 SC 时「其他金额」可以填任意整数电池（比如 301）。B 站网页端只允许整十，服务器会拒绝、照此扣款还是按别的金额处理，目前不知道。` | 70 / 30 |
| 63 | `PaymentSetting › 属性 aria-label` | `实验：SC 自定义金额不限整十` |  |
| 66 | `PaymentSetting › <p>` | `关闭时「其他金额」和网页端一样只接受整十的电池数量。开着时，这样的订单确认前必须手动输入金额，结果请到 B 站核对。立即生效。` | 63 / 30 |

### [preferencesTransfer.ts](../src/renderer/src/preferencesTransfer.ts)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 78 | `collectPreferenceReport › new Error()` | `本机设置数据异常，无法读取` |  |
| 86 | `mergeBlockedBy › 返回值` | `` 本机的${blocked.map(group => `“${groupLabel(group)}”`).join('、')}数据异常，无法合并 `` |  |
| 103 | `parseJournal › new Error()` | `设置导入恢复记录损坏，未继续修改设置` |  |
| 116 | `applyPreferenceImport › new Error()` | `设置导入正在进行，请稍后再试` |  |
| 123 | `performImport › new Error()` | `上次设置导入尚未恢复，请重新打开应用后再试` |  |
| 126 | `performImport › new Error()` | `${blocked}。请改用“替换”，或取消这一组` |  |
| 141 | `performImport › Error()` | `请重启客户端后再导入抽奖弹幕屏蔽设置` |  |
| 179 | `performImport › new Error()` | `导入未完成，恢复记录已保留。请重新打开应用以恢复原设置。` |  |

### [RecorderSettings.tsx](../src/renderer/src/RecorderSettings.tsx)（47）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 6 | `PHASE › waiting` | `等待开播` |  |
| 6 | `PHASE › connecting` | `连接中` |  |
| 6 | `PHASE › recording` | `录像中` |  |
| 6 | `PHASE › reconnecting` | `重连中` |  |
| 6 | `PHASE › error` | `已停止` |  |
| 12 | `RecorderSettings › <h4>` | `录像` |  |
| 12 | `RecorderSettings › <p>` | `正在读取…` |  |
| 19 | `RecorderSettings › 返回值` | `已开播，同时录像已满 ${MAX_RECORDINGS} 个，有空位时自动开始` |  |
| 20 | `RecorderSettings › 返回值` | `` 等待开播${lastOf(id) ? ` · 上一场已保存 ${clock(lastOf(id)!.ms)} · ${megabytes(lastOf(id)!.bytes)}` : ''} `` |  |
| 22 | `RecorderSettings › 返回值` | `等待开播 · 手动开始的，只录下一场 · ${recordQualityName(state.qn ?? settings.qn)} · ${splitLabel(state.splitMinutes ?? settings.splitMinutes)}` |  |
| 23 | `RecorderSettings › 返回值` | `` 录像中 ${clock(state.ms)} · ${megabytes(state.bytes)}${state.actualQn ? ` · ${savedQuality(state, settings.qn)}` : ''}${state.soundOnly ? ' · 这条直播流只有声音' : ''} `` |  |
| 23 | `RecorderSettings › 返回值` | `已停止：${state.message ?? ''}` |  |
| 26 | `RecorderSettings › <strong>` | `直播间 ${id}` |  |
| 26 | `RecorderSettings › <small>` | `房间 {id} · {describe(state, id)}` |  |
| 27 | `RecorderSettings › <button>` | `取消等待` |  |
| 27 | `RecorderSettings › 属性 aria-label` | `取消等待 ${id}` |  |
| 27 | `RecorderSettings › 属性 title` | `不再按这一次选的录下一场；自动录像照常` | 19 / 16 |
| 27 | `RecorderSettings › 属性 title` | `不再等这个直播间开播` |  |
| 28 | `RecorderSettings › <button>` | `停止` |  |
| 28 | `RecorderSettings › 属性 aria-label` | `停止录像 ${id}` |  |
| 29 | `RecorderSettings › <button>` | `知道了` |  |
| 29 | `RecorderSettings › 属性 aria-label` | `关闭提示 ${id}` |  |
| 30 | `RecorderSettings › 属性 aria-label` | `在文件夹中显示 ${id} 的录像` |  |
| 30 | `RecorderSettings › 属性 title` | `在文件夹中显示` |  |
| 31 | `RecorderSettings › 属性 aria-label` | `不再自动录像 ${id}` |  |
| 31 | `RecorderSettings › 属性 title` | `从自动录像中移除（正在录的这一场不受影响）` | 21 / 16 |
| 34 | `RecorderSettings › <h4>` | `录像` |  |
| 35 | `RecorderSettings › <p>` | `把直播间的画面和声音原样保存成视频文件，不重新编码，不打开画面也能录。在直播间标题栏点 开始或停止；这里的改动立即生效。` | 60 / 30 |
| 37 | `RecorderSettings › <dt>` | `保存位置` |  |
| 37 | `RecorderSettings › <dd>` | `（默认）` |  |
| 40 | `RecorderSettings › <button>` | `更改保存位置…` |  |
| 41 | `RecorderSettings › <button>` | `恢复默认位置` |  |
| 42 | `RecorderSettings › <button>` | `打开文件夹` |  |
| 45 | `RecorderSettings › <label>` | `画质[select]` |  |
| 45 | `RecorderSettings › 属性 aria-label` | `录像画质` |  |
| 48 | `RecorderSettings › <label>` | `分段[select]` |  |
| 48 | `RecorderSettings › 属性 aria-label` | `录像分段` |  |
| 52 | `RecorderSettings › <p>` | `房间没有所选画质时，取低于它的最高一档。分段改了对正在写的文件立即生效；新位置查过剩余空间后从下一个文件开始用，查过之前或不足 1 GB 时继续写原来的位置；画质从下一次连接开始；保存位置剩余不足 1 GB 时不录。直播流中断后重新连上会另起一个文件。` | 126 / 30 |
| 53 | `RecorderSettings › <h4>` | `开播自动录像` |  |
| 55 | `RecorderSettings › 属性 aria-label` | `要自动录像的房间号` |  |
| 55 | `RecorderSettings › 属性 placeholder` | `房间号或直播间链接` |  |
| 56 | `RecorderSettings › <button>` | `添加` |  |
| 58 | `RecorderSettings › 属性 aria-label` | `自动录像的直播间` |  |
| 59 | `RecorderSettings › <p>` | `还没有直播间。加进来的房间，应用开着时一开播就开始录，下播自动结束；不用打开这个直播间。` | 44 / 30 |
| 60 | `RecorderSettings › <p>` | `应用开着时每 10 秒看一次这些房间是否开播（已打开的直播间开播时立刻开始）。一场直播里手动停止后，这一场不再自动开始。最多同时录 {MAX_RECORDINGS} 个。` | 71 / 30 |
| 62 | `RecorderSettings › <h4>` | `手动开始的录像` |  |
| 62 | `RecorderSettings › 属性 aria-label` | `手动开始的录像` |  |

### [RiskDictionaryEditor.tsx](../src/renderer/src/RiskDictionaryEditor.tsx)（22）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 14 | `RiskDictionaryEditor › <summary>` | `本地风险词典 · 核心 {BUILTIN_RISK_WORDS.length} 条 · 外部词库 {value.sources?.length ?? 0} 个启用 · {value.words.length} 条自定义词` |  |
| 15 | `RiskDictionaryEditor › <p>` | `自己维护的辅助词典，不代表 B 站规则。仅处理独轮车及条件回复，原文草稿保留。修改后正在运行的任务会暂停。` | 53 / 30 |
| 16 | `RiskDictionaryEditor › <label>` | `[input]启用自动替换为 ***` |  |
| 17 | `RiskDictionaryEditor › <p>` | `默认只过滤明确辱骂和招揽／垃圾广告词组，保留地名、普通名词和正常英文。可选外部词库共 {RISK_UNIQUE_COUNT.toLocaleString()} 条，包含单字、地名及普通词，启用后可能大量误伤；仅在你需要时勾选，不会联网下载。` | 86 / 30 |
| 18 | `RiskDictionaryEditor › <label>` | `[input]{source.repo} · {source.count.toLocaleString()} 条 · {source.license}` |  |
| 19 | `RiskDictionaryEditor › <label>` | `[input]严格子串过滤（默认关闭；主动开启会匹配英文单词内部片段）` |  |
| 20 | `RiskDictionaryEditor › <label>` | `自定义风险词（每行一条）[textarea]` |  |
| 20 | `RiskDictionaryEditor › 属性 aria-label` | `自定义风险词` |  |
| 21 | `RiskDictionaryEditor › <label>` | `允许词语（每行一条，保护完整词语中的命中）[textarea]` |  |
| 21 | `RiskDictionaryEditor › 属性 aria-label` | `允许词语` |  |
| 22 | `RiskDictionaryEditor › <p>` | `允许词会豁免其中的命中，请谨慎添加。外部词库的白名单不会自动导入。` | 33 / 30 |
| 23 | `RiskDictionaryEditor › <label>` | `断句保护词（每行一条，不会豁免风险检查）[textarea]` |  |
| 23 | `RiskDictionaryEditor › 属性 aria-label` | `断句保护词` |  |
| 23 | `RiskDictionaryEditor › 属性 placeholder` | `小说人名、地名等；内置保护尼伯龙根` |  |
| 24 | `RiskDictionaryEditor › <label>` | `停用的核心／外部词条（每行一条）[textarea]` |  |
| 24 | `RiskDictionaryEditor › 属性 aria-label` | `停用风险词` |  |
| 25 | `RiskDictionaryEditor › <p>` | `核心词组（{BUILTIN_RISK_WORDS.length} 条），勾选启用。你明确添加的自定义词优先；也可在预览中停用命中的词条。` | 43 / 30 |
| 28 | `RiskDictionaryEditor › <label>` | `导入 TXT / JSON[input]` |  |
| 32 | `RiskDictionaryEditor › new Error()` | `导入文件不能超过 10 MB` |  |
| 39 | `RiskDictionaryEditor › <button>` | `导出已保存词典` |  |
| 43 | `RiskDictionaryEditor › <button>` | `保存词典` |  |
| 45 | `RiskDictionaryEditor › setError()` | `已保存` |  |

### [SettingsAbout.tsx](../src/renderer/src/SettingsAbout.tsx)（40）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 58 | ⚙ `UpdateSection › 比较` | `已取消下载` |  |
| 64 | `UpdateSection › <h3>` | `版本更新` |  |
| 66 | `UpdateSection › <p>` | `正在下载 ${latest}：${megabytes(progress.received)} / ${megabytes(progress.total)}` |  |
| 67 | `UpdateSection › <>` | `有新版本 <b>{latest}</b>（当前 {current}）。可以直接在这里更新，下载约 {megabytes(offer.size)}。` |  |
| 68 | `UpdateSection › <>` | `<b>{staged}</b> 已下载，重启后生效（当前 {current}）。` |  |
| 69 | `UpdateSection › <>` | `有新版本 <b>{latest}</b>（当前 {current}）。这个版本需要重新下载安装。` |  |
| 70 | `UpdateSection › <p>` | `已是最新版本（${new Date(update.checkedAt).toLocaleString('zh-CN', { hour12: false })} 检查）` |  |
| 70 | `UpdateSection › <p>` | `还没有检查过。` |  |
| 71 | `UpdateSection › 属性 aria-label` | `下载进度` |  |
| 72 | `UpdateSection › <p>` | `{update.failed} 没能启动，已自动回到 {current}。可以重新下载再试一次，或到发布页下载完整安装包。` | 41 / 30 |
| 73 | `UpdateSection › <p>` | `最近一次检查失败。{update.checkedAt ? '上方显示上次成功检查的结果。' : '请检查网络后重试。'}` |  |
| 76 | `UpdateSection › <button>` | `取消下载` |  |
| 77 | `UpdateSection › <button>` | `下载并更新` |  |
| 78 | `UpdateSection › <button>` | `立即重启` |  |
| 78 | `UpdateSection › toast()` | `重启失败：${errorMessage(err)}` |  |
| 79 | `UpdateSection › <button>` | `正在检查…` |  |
| 79 | `UpdateSection › <button>` | `检查更新` |  |
| 80 | `UpdateSection › <a>` | `查看发布页` |  |
| 82 | `UpdateSection › <label>` | `[input]每天自动检查一次新版本` |  |
| 82 | `UpdateSection › 属性 aria-label` | `自动检查新版本` |  |
| 83 | `UpdateSection › <p>` | `默认关闭，关闭时只在你点「检查更新」时查询。检查时向 GitHub 查询这个项目最新发布的版本，不带登录信息，也不带任何能认出你或这台电脑的内容。检查不会下载任何东西：只改了应用自身代码的版本，可以点「下载并更新」在这里更新，校验签名后在下次启动时生效，启动不了会自动退回原来的版本；改动了底层组件的版本，需要到发布页重新下载安装。` | 166 / 30 |
| 90 | ⚙ `SettingsAbout › 类型` | `已复制` |  |
| 90 | ⚙ `SettingsAbout › 类型` | `复制失败` |  |
| 92 | `SettingsAbout › details` | `（内部测试版）` |  |
| 92 | `SettingsAbout › details` | `系统 ${info.system}` |  |
| 98 | `SettingsAbout › <p>` | `` 本地运行的哔哩哔哩直播观众工具{info ? ` · 版本 ${info.version}` : ''}{INTERNAL ? ' · 内部测试版' : ''} `` |  |
| 106 | `SettingsAbout › <dt>` | `系统` |  |
| 107 | `SettingsAbout › <dt>` | `数据目录` |  |
| 110 | `SettingsAbout › setCopied()` | `已复制` |  |
| 110 | `SettingsAbout › setCopied()` | `复制失败` |  |
| 110 | `SettingsAbout › <button>` | `复制版本信息` |  |
| 111 | `SettingsAbout › <button>` | `打开数据目录` |  |
| 111 | `SettingsAbout › toast()` | `打开数据目录失败：${errorMessage(err)}` |  |
| 112 | `SettingsAbout › <a>` | `项目主页` |  |
| 116 | `SettingsAbout › <h3>` | `说明` |  |
| 118 | `SettingsAbout › <li>` | `非官方工具，与哔哩哔哩无关。使用网页内部接口，B 站调整后部分功能可能失效。` |  |
| 119 | `SettingsAbout › <li>` | `登录信息、弹幕记录和消费账本只保存在本机。消费和订单以 B 站为准。` |  |
| 120 | `SettingsAbout › <li>` | `运行中的警告和错误记在数据目录的 logs 文件夹里（最多约 2 MB），不会上传；反馈问题时可以附上。` |  |
| 121 | `SettingsAbout › <li>` | `不会自己下载或安装更新，新版本要你点了才下载（见上面的「版本更新」）；安装包未签名，Windows 可能提示未知发布者。` |  |
| 125 | `SettingsAbout › <h3>` | `开源组件` |  |

### [SettingsDialog.tsx](../src/renderer/src/SettingsDialog.tsx)（187）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 29 | `SECTIONS › label` | `外观` |  |
| 30 | `SECTIONS › label` | `弹幕与礼物` |  |
| 31 | `SECTIONS › label` | `屏蔽与高亮` |  |
| 32 | `SECTIONS › label` | `直播画面` |  |
| 33 | `SECTIONS › label` | `提醒` |  |
| 34 | `SECTIONS › label` | `记录与缓存` |  |
| 35 | `SECTIONS › label` | `设置搬运` |  |
| 36 | `SECTIONS › label` | `使用说明` |  |
| 37 | `SECTIONS › label` | `快捷键` |  |
| 38 | `SECTIONS › label` | `关于` |  |
| 41 | `THEMES › label` | `跟随系统` |  |
| 41 | `THEMES › label` | `浅色` |  |
| 41 | `THEMES › label` | `深色` |  |
| 149 | `SettingsDialog › toast()` | `已改为${nativePictures ? '旧版' : '新版'}画面，按 Ctrl+R 重新加载界面后生效` | 26 / 20 |
| 167 | `SettingsDialog › <h2>` | `设置` |  |
| 168 | `SettingsDialog › 属性 aria-label` | `设置分类` |  |
| 172 | `SettingsDialog › 属性 title` | `有内容需要修改` |  |
| 182 | `SettingsDialog › <h4>` | `主题` |  |
| 183 | `SettingsDialog › 属性 aria-label` | `主题` |  |
| 191 | `SettingsDialog › <h4>` | `浅色配色` |  |
| 192 | `SettingsDialog › 属性 aria-label` | `浅色配色` |  |
| 200 | `SettingsDialog › <p>` | `选择后立即生效` |  |
| 200 | `SettingsDialog › <p>` | `当前为深色模式，切换到浅色后生效` |  |
| 203 | `SettingsDialog › <h4>` | `我的气泡` |  |
| 204 | `SettingsDialog › <label>` | `[input]自定义气泡颜色` |  |
| 204 | `SettingsDialog › 属性 aria-label` | `自定义我的气泡颜色` |  |
| 206 | `SettingsDialog › 属性 aria-label` | `我的气泡背景色` |  |
| 207 | `SettingsDialog › 属性 aria-label` | `气泡颜色十六进制` |  |
| 208 | `SettingsDialog › <button>` | `恢复默认` |  |
| 210 | `SettingsDialog › <p>` | `请输入六位十六进制颜色，如 #264a60` |  |
| 211 | `SettingsDialog › <div>` | `我：气泡颜色预览` |  |
| 212 | `SettingsDialog › <p>` | `只改变你自己发的消息，文字颜色会自动适配。` |  |
| 218 | `SettingsDialog › <h4>` | `发送历史` |  |
| 219 | `SettingsDialog › <label>` | `每房间保留条数[input]` |  |
| 219 | `SettingsDialog › 属性 aria-label` | `最近发送保留条数` |  |
| 220 | `SettingsDialog › <p>` | `请输入 {SENT_HISTORY_LIMIT.min}–{SENT_HISTORY_LIMIT.max} 的整数` |  |
| 221 | `SettingsDialog › <p>` | `记录本次运行中发送成功的文字。在输入框按 ↑ 调出，连按三次展开列表。` | 35 / 30 |
| 224 | `SettingsDialog › <h4>` | `阅读` |  |
| 225 | `SettingsDialog › <label>` | `弹幕字号 [output] [input]` |  |
| 226 | `SettingsDialog › 属性 aria-label` | `弹幕字号` |  |
| 229 | `SettingsDialog › <div>` | `<b>观众甲</b>：这是一条弹幕的样子{showTime && <time>20:30:15</time>}` |  |
| 230 | `SettingsDialog › <div>` | `<b>观众乙</b>：字号和行距会在这里预览{showTime && <time>20:30:18</time>}` |  |
| 232 | `SettingsDialog › <label>` | `[input]紧凑模式 <small>行距更小，一屏显示更多消息</small>` |  |
| 232 | `SettingsDialog › 属性 aria-label` | `紧凑模式` |  |
| 233 | `SettingsDialog › <label>` | `[input]显示消息时间` |  |
| 233 | `SettingsDialog › 属性 aria-label` | `显示消息时间` |  |
| 236 | `SettingsDialog › <h4>` | `弹幕` |  |
| 237 | `SettingsDialog › <strong>` | `合并重复弹幕与表情` |  |
| 237 | `SettingsDialog › <small>` | `相同内容合并为「内容 ×数量」，自己发的不合并` |  |
| 237 | `SettingsDialog › 属性 aria-label` | `合并重复弹幕与表情` |  |
| 238 | `SettingsDialog › <label>` | `时间窗口（秒）[input]` |  |
| 238 | `SettingsDialog › 属性 aria-label` | `重复弹幕合并时间（秒）` |  |
| 238 | `SettingsDialog › <label>` | `至少出现几次[input]` |  |
| 238 | `SettingsDialog › 属性 aria-label` | `重复弹幕合并门槛` |  |
| 238 | `SettingsDialog › <label>` | `中间最多隔几条[input]` |  |
| 238 | `SettingsDialog › 属性 aria-label` | `重复弹幕允许间隔条数` |  |
| 238 | `SettingsDialog › <p>` | `填 0 表示必须连续出现。本地记录仍逐条保存。` |  |
| 238 | `SettingsDialog › <p>` | `时间 1–30 秒，次数 2–20，间隔 0–20，均为整数` |  |
| 239 | `SettingsDialog › <strong>` | `进场和关注提示` |  |
| 239 | `SettingsDialog › <small>` | `在弹幕区上方显示` |  |
| 239 | `SettingsDialog › 属性 aria-label` | `设置进场与关注提示` |  |
| 242 | `SettingsDialog › <h4>` | `礼物` |  |
| 243 | `SettingsDialog › 属性 aria-label` | `礼物显示方式` |  |
| 244 | `SettingsDialog › <div>` | `按金额分流` |  |
| 244 | `SettingsDialog › <div>` | `大额礼物进弹幕列表，小额礼物在左上角一闪而过` |  |
| 245 | `SettingsDialog › <div>` | `左上角简洁提示` |  |
| 245 | `SettingsDialog › <div>` | `所有礼物都只在左上角短暂显示，弹幕列表只留弹幕` |  |
| 252 | `SettingsDialog › <strong>` | `进入弹幕列表的最低金额` |  |
| 252 | `SettingsDialog › <small>` | `只对他人的礼物生效；自己送的礼物始终进入列表` |  |
| 254 | `SettingsDialog › 属性 aria-label` | `他人礼物进入弹幕区的最低金额（元）` |  |
| 256 | `SettingsDialog › <p>` | `请输入非负金额，最多三位小数。` |  |
| 257 | `SettingsDialog › <p>` | `他人的礼物全部进入弹幕列表，左上角不再显示。` |  |
| 258 | `SettingsDialog › <p>` | `他人礼物满 ¥${giftThresholdYuan(inlineMinGold)} 进入弹幕列表，不足的${ticker ? '在左上角简洁显示' : '不显示（下方的礼物提示已关闭）'}。` |  |
| 260 | `SettingsDialog › <strong>` | `左上角礼物提示` |  |
| 260 | `SettingsDialog › <small>` | `在弹幕区左上角短暂显示简洁提示，对所有直播间生效。只想收起某一个直播间的礼物，用那一栏标题区的「礼物提示」` | 53 / 30 |
| 260 | `SettingsDialog › 属性 aria-label` | `礼物提示` |  |
| 261 | `SettingsDialog › <label>` | `显示时长（秒）[input]` |  |
| 261 | `SettingsDialog › 属性 aria-label` | `礼物提示消隐时间（秒）` |  |
| 261 | `SettingsDialog › <label>` | `[input]包含免费礼物` |  |
| 261 | `SettingsDialog › 属性 aria-label` | `礼物提示包含免费礼物` |  |
| 261 | `SettingsDialog › <p>` | `不会挡住下方弹幕的点击。` |  |
| 261 | `SettingsDialog › <p>` | `请输入 {GIFT_TICKER_SECONDS.min}–{GIFT_TICKER_SECONDS.max} 的整数` |  |
| 268 | `SettingsDialog › <h4>` | `屏蔽` |  |
| 270 | `SettingsDialog › <label>` | `[input]屏蔽抽奖弹幕` |  |
| 273 | `SettingsDialog › <p>` | `开启后，新收到的 B 站抽奖弹幕会被跳过，不写入本地记录。` |  |
| 274 | `SettingsDialog › <p>` | `请退出并重新启动客户端，加载这个新功能。` |  |
| 276 | `SettingsDialog › <label>` | `关键词 <small>每行一个，对弹幕和 SC 生效</small>` |  |
| 277 | `SettingsDialog › 属性 aria-label` | `屏蔽关键词` |  |
| 278 | `SettingsDialog › <label>` | `用户 <small>每行一个 UID，可在后面加备注</small>` |  |
| 279 | `SettingsDialog › 属性 aria-label` | `屏蔽用户 UID` |  |
| 279 | `SettingsDialog › 属性 placeholder` | `123456 备注` |  |
| 282 | `SettingsDialog › <h4>` | `高亮` |  |
| 283 | `SettingsDialog › <label>` | `[input]提到我的弹幕（内容里有我的昵称）` |  |
| 283 | `SettingsDialog › 属性 aria-label` | `高亮提到我的弹幕` |  |
| 284 | `SettingsDialog › <label>` | `[input]高亮的弹幕不在眼前时提醒我` |  |
| 284 | `SettingsDialog › 属性 aria-label` | `高亮的弹幕不在眼前时提醒` |  |
| 285 | `SettingsDialog › <p>` | `命中关键词、标记的用户或提到我的弹幕和 SC，如果它所在的栏不在屏幕上（被滚到一边、在聚焦或监控室之外，或者窗口不在前台），弹一条可以点开的提示。同一个直播间半分钟内最多一条，自己发的不算。` | 95 / 30 |
| 286 | `SettingsDialog › <label>` | `关键词 <small>每行一个，匹配的弹幕会加底色</small>` |  |
| 287 | `SettingsDialog › 属性 aria-label` | `高亮关键词` |  |
| 288 | `SettingsDialog › <label>` | `用户 <small>每行一个 UID，可在后面加备注</small>` |  |
| 289 | `SettingsDialog › 属性 aria-label` | `高亮用户 UID` |  |
| 289 | `SettingsDialog › 属性 placeholder` | `123456 备注` |  |
| 290 | `SettingsDialog › <p>` | `UID 格式有误，或超出上限：关键词 100 个（每个 100 字），用户 200 个` | 43 / 30 |
| 291 | `SettingsDialog › <p>` | `对所有直播间生效，只保存在本机，不影响 B 站账号的屏蔽列表。也可以在弹幕上右键操作。` | 43 / 30 |
| 296 | `SettingsDialog › <h4>` | `启动` |  |
| 297 | `SettingsDialog › <strong>` | `重启后恢复打开的画面` |  |
| 297 | `SettingsDialog › <small>` | `启动时重新打开上次的画面，会立即占用网络和解码资源` |  |
| 297 | `SettingsDialog › 属性 aria-label` | `重启后恢复打开的画面` |  |
| 298 | `SettingsDialog › <p>` | `播放模式和同时播放数量在顶栏的播放菜单里设置。` |  |
| 299 | `SettingsDialog › <h4>` | `画面` |  |
| 300 | `SettingsDialog › <strong>` | `使用旧版画面` |  |
| 300 | `SettingsDialog › <small>` | `每路画面改回独立的原生视图，新版画面出问题时临时切回；重新加载界面后生效` | 36 / 30 |
| 300 | `SettingsDialog › 属性 aria-label` | `使用旧版画面` |  |
| 301 | `SettingsDialog › <p>` | `现在用的是{inDomPlayers() ? '新版' : '旧版'}画面，保存并重新加载界面后切换。` |  |
| 304 | `SettingsDialog › <h4>` | `流畅度` |  |
| 305 | `SettingsDialog › <strong>` | `不在前台时保持全速` |  |
| 305 | `SettingsDialog › <small>` | `窗口不在最前面、画面又全部静音时，有的电脑上 Windows 会让应用慢下来，弹幕和画面掉帧。遇到这种情况再开启：开启后不受影响，这时会多用一些电；关闭后重启应用生效` | 83 / 30 |
| 305 | `SettingsDialog › 属性 aria-label` | `不在前台时保持全速` |  |
| 311 | `SettingsDialog › <h4>` | `开播提醒` |  |
| 312 | `SettingsDialog › <strong>` | `接收开播提醒` |  |
| 312 | `SettingsDialog › <small>` | `静音提示，几秒后自动消失` |  |
| 312 | `SettingsDialog › 属性 aria-label` | `启用开播提醒` |  |
| 314 | `SettingsDialog › <legend>` | `范围与方式` |  |
| 315 | `SettingsDialog › <label>` | `弹出位置[select]` |  |
| 315 | `SettingsDialog › 属性 aria-label` | `开播提醒弹出位置` |  |
| 316 | `SettingsDialog › <option>` | `左上角（默认）` |  |
| 316 | `SettingsDialog › <option>` | `右上角` |  |
| 316 | `SettingsDialog › <option>` | `左下角` |  |
| 316 | `SettingsDialog › <option>` | `右下角` |  |
| 318 | `SettingsDialog › <label>` | `[input]我的收藏` |  |
| 318 | `SettingsDialog › 属性 aria-label` | `收藏直播间开播提醒` |  |
| 319 | `SettingsDialog › <label>` | `[input]已打开的直播间` |  |
| 319 | `SettingsDialog › 属性 aria-label` | `已打开直播间开播提醒` |  |
| 320 | `SettingsDialog › <label>` | `[input]窗口不在前台时，同时发送系统通知` |  |
| 320 | `SettingsDialog › 属性 aria-label` | `后台系统开播通知` |  |
| 321 | `SettingsDialog › <label>` | `检查间隔（秒）[input]` |  |
| 321 | `SettingsDialog › 属性 aria-label` | `开播检查间隔（秒）` |  |
| 323 | `SettingsDialog › <p>` | `检查间隔需为 30–300 秒的整数` |  |
| 324 | `SettingsDialog › <p>` | `已在直播的房间不会提醒，轮播不算开播。同一房间 5 分钟内最多提醒一次。应用关闭后不会提醒。` | 46 / 30 |
| 327 | `SettingsDialog › <h4>` | `动态提醒` |  |
| 328 | `SettingsDialog › <strong>` | `接收动态提醒` |  |
| 328 | `SettingsDialog › <small>` | `收藏的主播发新动态时提醒你。自动查询不会代你点赞或评论` |  |
| 328 | `SettingsDialog › 属性 aria-label` | `启用动态提醒` |  |
| 330 | `SettingsDialog › <legend>` | `范围与方式` |  |
| 331 | `SettingsDialog › <label>` | `[input]窗口不在前台时，同时发送系统通知` |  |
| 331 | `SettingsDialog › 属性 aria-label` | `后台系统动态通知` |  |
| 332 | `SettingsDialog › <label>` | `检查间隔（秒）[input]` |  |
| 332 | `SettingsDialog › 属性 aria-label` | `动态检查间隔（秒）` |  |
| 333 | `SettingsDialog › 属性 aria-label` | `提醒的动态类型` |  |
| 333 | `SettingsDialog › <span>` | `提醒这些类型` |  |
| 334 | `SettingsDialog › 属性 aria-label` | `${REMINDABLE_LABELS[kind]}动态提醒` |  |
| 337 | `SettingsDialog › <p>` | `检查间隔需为 60–600 秒的整数` |  |
| 338 | `SettingsDialog › <p>` | `仅限你在 B 站关注了的收藏主播。没勾选的类型不提醒，但仍会显示在「动态」里；单个主播可在「我的收藏」里点铃铛关闭。` | 58 / 30 |
| 341 | `SettingsDialog › <h4>` | `抽奖` |  |
| 342 | `SettingsDialog › <strong>` | `抽奖图标` |  |
| 342 | `SettingsDialog › <small>` | `天选时刻和红包出现时，在画面右上角显示倒计时` |  |
| 342 | `SettingsDialog › 属性 aria-label` | `抽奖图标` |  |
| 343 | `SettingsDialog › <label>` | `[input]出现时显示文字提示` |  |
| 343 | `SettingsDialog › 属性 aria-label` | `抽奖文字提醒` |  |
| 350 | `SettingsDialog › <h4>` | `本地记录` |  |
| 351 | `SettingsDialog › <label>` | `[input]所有房间都保存收到的消息` |  |
| 351 | `SettingsDialog › 属性 aria-label` | `保存收到的消息` |  |
| 352 | `SettingsDialog › <p>` | `也可以只保存某几个房间：点房间栏里的数据库图标单独开关。改动这里的开关会让所有房间重新一致。` | 46 / 30 |
| 353 | `SettingsDialog › <label>` | `写入间隔（秒） [input]` |  |
| 355 | `SettingsDialog › 属性 aria-label` | `自动保存间隔（秒）` |  |
| 357 | `SettingsDialog › <p>` | `默认 30 秒。间隔越长，意外退出时可能丢失的消息越多。` |  |
| 358 | `SettingsDialog › <p>` | `请输入 5–300 的整数` |  |
| 359 | `SettingsDialog › <label>` | `保留时间 [select]` |  |
| 360 | `SettingsDialog › 属性 aria-label` | `弹幕记录保留时间` |  |
| 361 | `SettingsDialog › <option>` | `最近 ${days} 天` |  |
| 361 | `SettingsDialog › <option>` | `全部保留` |  |
| 364 | `SettingsDialog › <p>` | `` {keepDays ? `保存后，早于 ${keepDays} 天的记录会在后台分批删除，之后每小时检查一次。删除后无法恢复。` : '默认全部保留，记录文件会一直变大。'}文件本身不会自动变小，腾出的空间留给新记录；要还给磁盘，用上面的「压缩记录文件」。 `` | 43 / 30 |
| 367 | `SettingsDialog › <h4>` | `实时消息缓存` |  |
| 368 | `SettingsDialog › <label>` | `每个房间保留条数[input]` |  |
| 369 | `SettingsDialog › 属性 aria-label` | `每房间实时缓存条数` |  |
| 370 | `SettingsDialog › <button>` | `{n.toLocaleString()} 条{n === DEFAULT_LIVE_MESSAGE_LIMIT ? '（默认）' : ''}` |  |
| 371 | `SettingsDialog › <p>` | `请输入 100–50,000 的整数` |  |
| 373 | `SettingsDialog › <p>` | `存满时每个房间约占 <strong>{memoryRange(memory.perRoomLow, memory.perRoomHigh)}</strong>` |  |
| 374 | `SettingsDialog › <p>` | `当前 {memorySample.roomCount} 个房间合计约 <strong>{memoryRange(memory.allRoomsLow, memory.allRoomsHigh)}</strong>` |  |
| 375 | `SettingsDialog › <p>` | `` 现有 {memorySample.currentMessages.toLocaleString()} 条消息，{memorySample.sampleCount ? `按 ${memorySample.sampleCount} 条实际消息估算` : '暂无样本，按普通文字消息估算'}。[button] `` |  |
| 375 | `SettingsDialog › <button>` | `重新估算` |  |
| 377 | `SettingsDialog › <p>` | `只估算消息缓存，不含画面和图片。调低会清掉较早的消息。` |  |
| 392 | `SettingsDialog › <span>` | `请先修改左侧标记的项目` |  |
| 393 | `SettingsDialog › <button>` | `关闭` |  |
| 393 | `SettingsDialog › <button>` | `取消` |  |
| 394 | `SettingsDialog › <button>` | `保存中…` |  |
| 394 | `SettingsDialog › <button>` | `保存` |  |

### [SettingsGuide.tsx](../src/renderer/src/SettingsGuide.tsx)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `SettingsGuide › <h4>` | `基础功能` |  |
| 18 | `SettingsGuide › <button>` | `重新查看引导` |  |
| 19 | `SettingsGuide › <p>` | `会关闭设置并丢弃未保存的修改` |  |
| 23 | `SettingsGuide › <h4>` | `直播间` |  |

### [SettingsTransfer.tsx](../src/renderer/src/SettingsTransfer.tsx)（40）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 10 | `summary › 返回值` | `记录${data.general.saveDanmaku ? '开启' : '关闭'} · 缓存 ${data.general.liveMessageLimit.toLocaleString()} 条 · 提醒${data.general.liveReminders.enabled ? '开启' : '关闭'}` |  |
| 11 | `summary › 返回值` | `${({ system: '跟随系统', light: '浅色', dark: '深色' })[data.display.theme]} · 配色 ${PALETTES.find(item => item.id === data.display!.palette)?.label ?? '保留当前'} · 字号 ${data.display.preferences.chatFontSize ?? '保留当前'}` |  |
| 14 | `summary › lottery` | ` · 抽奖弹幕屏蔽${blockLotteryDanmaku ? '开启' : '关闭'}` |  |
| 15 | `summary › 返回值` | `${blockedKeywords.length + highlightKeywords.length} 个关键词 · ${blockedUsers.length + highlightUsers.length} 个用户规则${lottery}` |  |
| 17 | `summary › 返回值` | `${data.favorites?.length ?? 0} 个直播间` |  |
| 18 | `summary › 返回值` | `${data.layouts?.length ?? 0} 个方案` |  |
| 19 | `summary › 返回值` | `` 同时播放${data.player.playbackLimit === null ? '不限' : `${data.player.playbackLimit} 路`} · ${data.player.rooms.length} 个房间偏好 `` |  |
| 20 | `summary › 返回值` | `文件未包含` |  |
| 57 | `SettingsTransfer › <h4>` | `导出设置` |  |
| 58 | `SettingsTransfer › <p>` | `导出已保存的设置，用于换电脑或备份。` |  |
| 59 | `SettingsTransfer › <legend>` | `选择要导出的分组` |  |
| 60 | `SettingsTransfer › 属性 aria-label` | `导出${group.label}` |  |
| 63 | `SettingsTransfer › <button>` | `导出到文件…` |  |
| 66 | `SettingsTransfer › new Error()` | `本机的${labels(left)}数据异常，无法导出` |  |
| 69 | `SettingsTransfer › notes` | `${labels(left)}数据异常，未包含` |  |
| 69 | `SettingsTransfer › notes` | `${local.omittedRooms} 个房间的播放偏好超过上限，未包含` |  |
| 70 | `SettingsTransfer › toast()` | `设置已导出。${notes.join('；')}。` |  |
| 70 | `SettingsTransfer › toast()` | `设置已导出` |  |
| 74 | `SettingsTransfer › <h4>` | `导入设置` |  |
| 75 | `SettingsTransfer › <p>` | `选择文件后先预览，再应用。导入前会自动备份当前设置。` |  |
| 76 | `SettingsTransfer › <button>` | `选择设置文件…` |  |
| 77 | `SettingsTransfer › <button>` | `读取导入前备份` |  |
| 79 | `SettingsTransfer › <p>` | `` 文件版本 {file.version} · 导出于 [time]{file.appVersion && ` · 客户端 ${file.appVersion}`} `` |  |
| 80 | `SettingsTransfer › <legend>` | `选择要导入的分组` |  |
| 81 | `SettingsTransfer › 属性 aria-label` | `导入${group.label}` |  |
| 82 | `SettingsTransfer › <small>` | `当前：{skipped.includes(group.id) ? '本机数据异常，未读取' : summary(current, group.id)}` |  |
| 82 | `SettingsTransfer › <small>` | `文件：{summary(file, group.id)}` |  |
| 83 | `SettingsTransfer › <small>` | `应用后：{summary(preview.file, group.id)}` |  |
| 85 | `SettingsTransfer › <legend>` | `列表的导入方式` |  |
| 86 | `SettingsTransfer › <label>` | `[input]合并，保留现有列表` |  |
| 87 | `SettingsTransfer › <label>` | `[input]替换选中的列表` |  |
| 89 | `SettingsTransfer › <p>` | `合并会保留现有的规则、收藏和布局，重复项以文件为准；单项设置直接使用文件中的值。` | 40 / 30 |
| 90 | `SettingsTransfer › <p>` | `本机的{labels(skipped)}数据异常，不在备份中，只能用“替换”导入。` |  |
| 91 | `SettingsTransfer › <p>` | `有 {omittedRooms} 个房间的播放偏好超出上限，不包含在导入前备份中。合并会保留它们，替换会移除。` | 43 / 30 |
| 92 | `SettingsTransfer › <p>` | `无法合并：{preview.error}。请少选几组，或改用替换。` |  |
| 93 | `SettingsTransfer › <p>` | `导入后设置窗口会关闭，其他未保存的修改会丢失。播放模式立即生效，音量、清晰度等在下次打开画面时生效。` | 50 / 30 |
| 98 | `SettingsTransfer › toast()` | `设置已导入，原设置已备份` |  |
| 99 | `SettingsTransfer › <button>` | `处理中…` |  |
| 99 | `SettingsTransfer › <button>` | `应用导入并关闭设置` | 9 / 8 |
| 103 | `SettingsTransfer › <p>` | `文件不包含登录信息、聊天和消费记录。` |  |

### [StorageUsage.tsx](../src/renderer/src/StorageUsage.tsx)（22）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 26 | `StorageUsage › <h4>` | `磁盘占用` |  |
| 29 | `StorageUsage › <dt>` | `缓存` |  |
| 29 | `StorageUsage › <small>` | `图片和脚本的缓存，清理后会按需重新下载` |  |
| 30 | `StorageUsage › <dt>` | `弹幕记录` |  |
| 31 | `StorageUsage › <dt>` | `其他` |  |
| 31 | `StorageUsage › <small>` | `设置、账本和登录信息` |  |
| 32 | `StorageUsage › <dt>` | `记录位置` |  |
| 32 | `StorageUsage › <dd>` | `（默认）` |  |
| 33 | `StorageUsage › <p>` | `正在统计…` |  |
| 34 | `StorageUsage › <p>` | `下次启动时，弹幕记录会移动到「{storage.recordsPending}」。 [button]` |  |
| 35 | `StorageUsage › <button>` | `立即重启` |  |
| 35 | `StorageUsage › toast()` | `重启失败：${errorMessage(err)}` |  |
| 38 | `StorageUsage › <button>` | `清理缓存` |  |
| 38 | `StorageUsage › toast()` | `缓存已清理` |  |
| 39 | `StorageUsage › <button>` | `压缩记录文件` |  |
| 39 | `StorageUsage › 属性 title` | `删除记录或清空房间后，文件不会自己变小。压缩会重写整个文件，记录多时要等几秒，期间需要同样大小的空闲磁盘空间。` | 55 / 16 |
| 41 | `StorageUsage › toast()` | `已压缩，腾出 ${size(freed)}` |  |
| 41 | `StorageUsage › toast()` | `已压缩，没有可腾出的空间` |  |
| 42 | `StorageUsage › <button>` | `更改记录位置…` |  |
| 42 | `StorageUsage › 属性 title` | `把弹幕记录放到别的文件夹，比如另一块硬盘。重启后生效。` | 27 / 16 |
| 43 | `StorageUsage › <button>` | `恢复默认位置` |  |
| 45 | `StorageUsage › <p>` | `网络缓存的上限是 128 MB，超过后自动丢弃最旧的。记录位置只影响弹幕记录；设置、账本和登录信息始终在数据目录里。` | 58 / 30 |

## 直播画面与播放器

### [DomPlayers.tsx](../src/renderer/src/DomPlayers.tsx)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 37 | `DomPopout › console.warn()` | `[player] 小窗没有恢复` |  |

### [EnhancementMenu.tsx](../src/renderer/src/EnhancementMenu.tsx)（24）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 7 | `WAYS › name` | `轻量增强` |  |
| 7 | `WAYS › about` | `放大加锐化，显卡负担小` |  |
| 8 | `WAYS › name` | `弱` |  |
| 8 | `WAYS › about` | `轻微锐化` |  |
| 8 | `WAYS › name` | `中` |  |
| 8 | `WAYS › about` | `明显一些` |  |
| 8 | `WAYS › name` | `强` |  |
| 8 | `WAYS › about` | `最锐，噪点也更显眼` |  |
| 9 | `WAYS › name` | `动漫超分` |  |
| 9 | `WAYS › about` | `先修复噪点和糊边，需要时再放大` |  |
| 10 | `WAYS › name` | `弱` |  |
| 10 | `WAYS › about` | `柔和修复，模型最小` |  |
| 10 | `WAYS › name` | `中` |  |
| 10 | `WAYS › about` | `修复` |  |
| 10 | `WAYS › name` | `强` |  |
| 10 | `WAYS › about` | `高质量修复，模型最大，显卡负担最重` |  |
| 14 | `nameOf › 返回值` | `中` |  |
| 14 | `nameOf › 返回值` | `超分：关` |  |
| 92 | `EnhancementMenu › 属性 aria-label` | `画面增强` |  |
| 96 | `EnhancementMenu › 属性 aria-label` | `画面增强` |  |
| 106 | `EnhancementMenu › <span>` | `关` |  |
| 110 | `EnhancementMenu › <small>` | `当前：${item.strengths.find(level => level.strength === (strength ?? 'medium'))?.name}` |  |
| 112 | `EnhancementMenu › 属性 aria-label` | `${shown.name}的强度` |  |
| 112 | `EnhancementMenu › 属性 aria-label` | `强度` |  |

### [enhancementPolicy.ts](../src/renderer/src/enhancementPolicy.ts)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 32 | `RESTORE_LABEL › soft` | `柔和修复` |  |
| 32 | `RESTORE_LABEL › m` | `修复` |  |
| 32 | `RESTORE_LABEL › vl` | `高质量修复` |  |
| 46 | `enhancementLadder › label` | `Lanczos 放大 + 锐化` | 15 / 8 |
| 46 | `enhancementLadder › label` | `锐化` |  |
| 53 | `enhancementLadder › label` | ` + 2 倍放大` |  |
| 90 | `enhancementBarText › 返回值` | `已降档：` |  |
| 127 | `enhancementDetail › cost` | `，每帧约 ${averageMs < 10 ? averageMs.toFixed(1) : Math.round(averageMs)} 毫秒（每帧间隔 ${Math.round(frameIntervalMs)} 毫秒）` |  |
| 128 | `enhancementDetail › 返回值` | `。显卡处理不过来，已自动降了一档` |  |
| 128 | `enhancementDetail › 返回值` | `。显卡仍然处理不过来，画面可能掉帧` |  |

### [frameInterpolation.ts](../src/renderer/src/frameInterpolation.ts)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 139 | `interpolateVideo › reason: unknown 的默认值` | `显卡处理出错` |  |
| 141 | `interpolateVideo › detail` | `` ${plan.label}：${video.videoWidth}×${video.videoHeight}${plan.width !== video.videoWidth \|\| plan.height !== video.videoHeight ? ` → ${plan.width}×${plan.height}` : ''}。接在补帧后面，真实帧和补出来的帧每张都做，所以是单独开超分时的两倍工作量；耗时算在补帧的读数里${stats.average === undefined ? '' : `（每对帧约 ${stats.average < 10 ? stats.average.toFixed(1) : Math.round(stats.average)} 毫秒）`}${stepped ? '。显卡处理不过来，已自动降了一档' : ''} `` |  |
| 143 | `interpolateVideo › detail` | `。每张画面再做超分（${plan.label}）：输出 ${plan.width}×${plan.height}，耗时已算在内${stepped ? '；显卡处理不过来，超分已自动降了一档' : ''}` |  |
| 232 | `interpolateVideo › Error()` | `画面尺寸超出了支持的范围` |  |
| 234 | `interpolateVideo › Error()` | `画面尺寸超出了支持的范围` |  |
| 276 | `interpolateVideo › fail()` | `直播流帧率太低或不稳定，无法补帧` |  |
| 298 | `interpolateVideo › fail()` | `连续多帧处理过慢` |  |
| 316 | `interpolateVideo › fail()` | `显示器每秒刷新约 ${Math.round(1000 / displayInterval)} 次，不到直播流帧率的两倍，放不下补出来的帧` |  |
| 341 | `interpolateVideo › fail()` | `显卡来不及在一帧时间内算出中间帧并做完超分` |  |
| 341 | `interpolateVideo › fail()` | `显卡来不及在一帧时间内算出中间帧` |  |
| 345 | `interpolateVideo › Error()` | `这台电脑的图形环境不支持 WebGPU` |  |
| 346 | `interpolateVideo › fail()` | `准备超过 10 秒没有完成` |  |
| 348 | `interpolateVideo › fail()` | `没有可用的显卡（WebGPU 没有返回适配器）` |  |
| 349 | `interpolateVideo › Error()` | `只有软件渲染可用，没有硬件显卡加速` |  |
| 353 | `interpolateVideo › Error()` | `无法创建画布` |  |
| 354 | `interpolateVideo › fail()` | `显卡报告了错误` |  |
| 355 | `interpolateVideo › fail()` | `显卡设备丢失` |  |

### [interpolationPolicy.ts](../src/renderer/src/interpolationPolicy.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 92 | `interpolationDetail › rates` | `，${rate(state.sourceFps)} → ${rate(state.outputFps)} 帧/秒` |  |
| 93 | `interpolationDetail › share` | `，其中 ${Math.round(state.between * 100)}% 的间隔补了帧` |  |
| 94 | `interpolationDetail › cost` | `，每对帧计算约 ${state.averageMs < 10 ? state.averageMs.toFixed(1) : Math.round(state.averageMs)} 毫秒` |  |
| 95 | `interpolationDetail › delay` | `，画面比不补帧晚约 ${Math.round(addedDelay(state.intervalMs, state.averageMs))} 毫秒` |  |
| 96 | `interpolationDetail › 返回值` | `补帧 ×2（实验）：${width}×${height}${rates}${share}${cost}${delay}。快速运动、字幕和场景切换处可能有拖影` |  |

### [ListenButton.tsx](../src/renderer/src/ListenButton.tsx)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 11 | `ListenButton › 属性 aria-label` | `静音直播间` |  |
| 11 | `ListenButton › 属性 aria-label` | `收听直播间` |  |
| 12 | `ListenButton › 属性 title` | `正在收听这个房间，点一下静音（画面继续播放）` | 22 / 16 |
| 12 | `ListenButton › 属性 title` | `收听这个房间` |  |
| 13 | `ListenButton › <span>` | `收听中` |  |
| 13 | `ListenButton › <span>` | `收听` |  |

### [LivePlayer.tsx](../src/renderer/src/LivePlayer.tsx)（26）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 114 | `LATENCY › label` | `低延迟` |  |
| 115 | `LATENCY › label` | `标准` |  |
| 116 | `LATENCY › label` | `稳定` |  |
| 240 | `LivePlayer › detail` | `增强不可用，已显示原画。原因：${reason}。重新选择一次可以再试。` |  |
| 242 | `LivePlayer › detail` | `增强加载失败，已显示原画` |  |
| 262 | `LivePlayer › set()` | `${Math.round(state.outputFps)} 帧` |  |
| 262 | `LivePlayer › set()` | `已开启` |  |
| 267 | `LivePlayer › setChainFailure()` | `补帧不可用，超分改为单独运行。原因：${reason}。重新选择一次补帧或超分可以再试。` |  |
| 268 | `LivePlayer › set()` | `补帧不可用，已显示原画。原因：${reason}。重新选择一次可以再试。` |  |
| 271 | `LivePlayer › set()` | `补帧加载失败，已显示原画` |  |
| 342 | `LivePlayer › setMessage()` | `所选编码起播失败，正在恢复自动选择` |  |
| 348 | `LivePlayer › setMessage()` | `${text}，稍后自动重试` |  |
| 359 | `LivePlayer › fail()` | `直播流中断` |  |
| 377 | `LivePlayer › setMessage()` | `轮播正在切换视频` |  |
| 388 | `LivePlayer › setMessage()` | `轮播正在切换视频` |  |
| 391 | `LivePlayer › fail()` | `轮播视频中断` |  |
| 402 | `LivePlayer › setMessage()` | `当前系统不支持直播播放（缺少 MSE）` |  |
| 415 | `LivePlayer › fail()` | `直播流中断` |  |
| 415 | `LivePlayer › fail()` | `播放出错（${data.details}）` |  |
| 426 | `LivePlayer › setMessage()` | `当前系统不支持直播播放（缺少 MSE）` |  |
| 447 | `LivePlayer › fail()` | `这条直播流只有声音，没有画面` |  |
| 447 | `LivePlayer › fail()` | `直播流中断` |  |
| 447 | `LivePlayer › fail()` | `播放出错（${detail}）` |  |
| 460 | ⚙ `LivePlayer › 正则比较` | `/未开播\|不支持/` |  |
| 460 | ⚙ `LivePlayer › .includes() 比较` | `未开播` |  |
| 562 | `LivePlayer › title` | `直播间 ${roomId}` |  |

### [PictureDanmaku.tsx](../src/renderer/src/PictureDanmaku.tsx)（14）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 63 | `writeLine › insertImage()` | `表情` |  |
| 81 | `PictureDanmakuControls › 属性 aria-label` | `实时画面弹幕` |  |
| 82 | `PictureDanmakuControls › 属性 title` | `聚焦和画面全屏时，把实时弹幕叠在画面上` | 19 / 16 |
| 82 | `PictureDanmakuControls › <span>` | `画面弹幕` |  |
| 83 | `PictureDanmakuControls › 属性 aria-label` | `显示实时弹幕` |  |
| 85 | `PictureDanmakuControls › slider()` | `字号` |  |
| 86 | `PictureDanmakuControls › slider()` | `不透明度` |  |
| 87 | `PictureDanmakuControls › slider()` | `显示区域` |  |
| 87 | `PictureDanmakuControls › slider()` | `从画面顶部算起，弹幕最多占画面高度的多少` |  |
| 88 | `PictureDanmakuControls › <span>` | `密度` |  |
| 89 | `PictureDanmakuControls › 属性 aria-label` | `弹幕密度` |  |
| 89 | `PictureDanmakuControls › <div>` | `低` |  |
| 89 | `PictureDanmakuControls › <div>` | `中` |  |
| 89 | `PictureDanmakuControls › <div>` | `高` |  |

### [PlaybackMenu.tsx](../src/renderer/src/PlaybackMenu.tsx)（19）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 30 | `PlaybackMenu › label` | `${audible.length} 路声音` |  |
| 30 | `PlaybackMenu › label` | `静音` |  |
| 43 | `PlaybackMenu › 属性 aria-label` | `播放模式` |  |
| 48 | `PlaybackMenu › <strong>` | `播放模式` |  |
| 48 | `PlaybackMenu › <small>` | `` {playing}{state.limit === null ? '' : ` / ${state.limit}`} 路 `` |  |
| 49 | `PlaybackMenu › 属性 aria-label` | `选择播放模式` |  |
| 60 | `PlaybackMenu › <span>` | `同时播放` |  |
| 60 | `PlaybackMenu › 属性 aria-label` | `同时播放上限` |  |
| 63 | `PlaybackMenu › <option>` | `{value} 路` |  |
| 63 | `PlaybackMenu › <option>` | `自定义` |  |
| 63 | `PlaybackMenu › <option>` | `不限` |  |
| 65 | `PlaybackMenu › 属性 aria-label` | `自定义播放上限` |  |
| 65 | `PlaybackMenu › <small>` | `路` |  |
| 65 | `PlaybackMenu › <button>` | `应用` |  |
| 67 | `PlaybackMenu › <p>` | `已有画面继续播放` |  |
| 68 | `PlaybackMenu › <span>` | `收听` |  |
| 68 | `PlaybackMenu › <small>` | `${audible.length} 路` |  |
| 68 | `PlaybackMenu › <small>` | `未开启声音` |  |
| 72 | `PlaybackMenu › <p>` | `打开画面后可选择声音` |  |

### [playbackStart.ts](../src/renderer/src/playbackStart.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 13 | `awaitPlaybackStart › new Error()` | `视频连接超时：${Math.max(1, Math.round(timeout / 1000))} 秒内未开始播放，请刷新重试` |  |

### [PlayerChrome.tsx](../src/renderer/src/PlayerChrome.tsx)（67）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 19 | `LATENCY › label` | `低延迟` |  |
| 19 | `LATENCY › label` | `标准` |  |
| 19 | `LATENCY › label` | `稳定` |  |
| 79 | `PlayerChrome › overlay` | `${message}，正在重新连接…` |  |
| 79 | `PlayerChrome › overlay` | `正在加载轮播视频与当前进度…` |  |
| 79 | `PlayerChrome › overlay` | `正在连接直播流…` |  |
| 80 | ⚙ `PlayerChrome › .includes() 比较` | `未开播` |  |
| 80 | `PlayerChrome › overlay` | `主播未开播，开播后会自动开始` |  |
| 81 | `PlayerChrome › overlay` | `正在小窗播放` |  |
| 82 | `PlayerChrome › overlay` | `播放已暂停` |  |
| 83 | `PlayerChrome › overlay` | `已暂停` |  |
| 84 | `PlayerChrome › overlay` | `播放失败` |  |
| 85 | `PlayerChrome › overlay` | `仅播放声音` |  |
| 85 | `PlayerChrome › overlay` | `这个清晰度的直播流只有声音，没有画面。换一个清晰度可能有画面` |  |
| 91 | `PlayerChrome › toast()` | `无法进入画面全屏：${errorMessage(err)}` |  |
| 105 | `PlayerChrome › <>` | `重试` |  |
| 105 | `PlayerChrome › <>` | `播放` |  |
| 106 | `PlayerChrome › <button>` | `收回到这里` |  |
| 106 | `PlayerChrome › transfer.run()` | `收回小窗` |  |
| 109 | `PlayerChrome › <span>` | `轮播` |  |
| 110 | `PlayerChrome › <span>` | `原画` |  |
| 111 | `PlayerChrome › <span>` | `缓冲中` |  |
| 116 | `PlayerChrome › 属性 aria-label` | `暂停直播画面` |  |
| 116 | `PlayerChrome › 属性 title` | `暂停（停止拉流）` |  |
| 117 | `PlayerChrome › 属性 aria-label` | `播放直播画面` |  |
| 117 | `PlayerChrome › 属性 title` | `播放` |  |
| 122 | `PlayerChrome › 属性 title` | `缓冲领先：画面比已收到的最新数据晚多少秒（不含网络和主播端的延迟）。当前目标 ${buffer.target.toFixed(1)} 秒：刚开始播放和最近卡顿过时会自动放宽${stream?.format === 'hls' ? '。这个直播间只提供 HLS 直播流，画面按分段到达，目标至少 1.5 个分段，整体比 FLV 直播间晚 1–2 秒' : ''}` | 63 / 16 |
| 124 | `PlayerChrome › 属性 aria-label` | `延迟模式` |  |
| 124 | `PlayerChrome › 属性 title` | `低延迟更接近实时，但网络不稳时更容易卡顿` | 20 / 16 |
| 128 | `PlayerChrome › 属性 aria-label` | `回到最新画面` |  |
| 128 | `PlayerChrome › 属性 title` | `同步到轮播当前进度` |  |
| 128 | `PlayerChrome › 属性 title` | `回到最新（减少延迟）` |  |
| 130 | `PlayerChrome › 属性 title` | `画面增强：轻量增强是放大加锐化，三档是锐化的强弱；动漫超分先修复压缩噪点和糊边，画面比原画大得多时再放大，三档是修复用的模型大小，越强显卡负担越重。两种方式的强度各选各的。离开聚焦或退出全屏时关闭，需要时再打开。` | 106 / 16 |
| 133 | `PlayerChrome › <span>` | `准备中` |  |
| 134 | `PlayerChrome › <span>` | `已回退原画` |  |
| 138 | `PlayerChrome › 属性 title` | `补帧（实验）：在直播流每两帧之间用显卡算出一帧，30 帧的画面按 60 帧显示，运动更顺。代价是画面晚半帧多一点出现，快速运动、字幕和切镜头处可能有拖影。可以和超分一起开：先补帧，再对每张画面做超分，显卡负担是两者相加还多。离开聚焦或退出全屏时关闭。` | 125 / 16 |
| 139 | `PlayerChrome › 属性 aria-label` | `补帧` |  |
| 141 | `PlayerChrome › <option>` | `补帧：关` |  |
| 141 | `PlayerChrome › <option>` | `补帧 ×2（实验）` | 9 / 8 |
| 143 | `PlayerChrome › <span>` | `准备中` |  |
| 145 | `PlayerChrome › <span>` | `不可用` |  |
| 145 | `PlayerChrome › <span>` | `已回退原画` |  |
| 148 | `PlayerChrome › <button>` | `对比` |  |
| 148 | `PlayerChrome › 属性 aria-label` | `按住对比原画` |  |
| 149 | `PlayerChrome › 属性 title` | `按住显示原画，松开回到处理后的画面。处理一直在后台进行，所以松开就是，不用重新加载。` | 42 / 16 |
| 154 | `PlayerChrome › 属性 aria-label` | `清晰度` |  |
| 154 | `PlayerChrome › 属性 title` | `清晰度（当前直播流：${streamLabel(stream)}）` |  |
| 154 | `PlayerChrome › 属性 title` | `清晰度` |  |
| 156 | `PlayerChrome › <option>` | `自动` |  |
| 156 | `PlayerChrome › <option>` | `清晰度` |  |
| 159 | `PlayerChrome › 属性 aria-label` | `小窗播放` |  |
| 159 | `PlayerChrome › 属性 title` | `移到置顶小窗继续播放` |  |
| 160 | `PlayerChrome › transfer.run()` | `打开小窗` |  |
| 161 | `PlayerChrome › 属性 aria-label` | `退出画面全屏` |  |
| 161 | `PlayerChrome › 属性 aria-label` | `全屏` |  |
| 161 | `PlayerChrome › 属性 title` | `退出画面全屏（Esc）` |  |
| 161 | `PlayerChrome › 属性 title` | `全屏（双击画面也可以）` |  |
| 163 | `PlayerChrome › 属性 aria-label` | `进入聚焦` |  |
| 163 | `PlayerChrome › 属性 title` | `进入聚焦` |  |
| 164 | `PlayerChrome › 属性 aria-label` | `更多播放选项` |  |
| 164 | `PlayerChrome › 属性 title` | `更多` |  |
| 176 | `PlayerChrome › 属性 aria-label` | `仅听声音` |  |
| 176 | `PlayerChrome › 属性 title` | `不解码画面，流量不变` |  |
| 176 | `PlayerChrome › <button>` | `恢复画面` |  |
| 176 | `PlayerChrome › <button>` | `仅听声音` |  |
| 182 | `PlayerChrome › 属性 aria-label` | `调整画面高度` |  |
| 183 | `PlayerChrome › 属性 title` | `拖动调整画面高度，双击恢复默认` |  |

### [PlayerDiagnostics.tsx](../src/renderer/src/PlayerDiagnostics.tsx)（43）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 9 | `phaseNames › loading` | `连接中` |  |
| 9 | `phaseNames › playing` | `播放中` |  |
| 9 | `phaseNames › paused` | `已暂停` |  |
| 9 | `phaseNames › offline` | `未开播` |  |
| 9 | `phaseNames › error` | `播放错误` |  |
| 9 | `phaseNames › yielded` | `已让出画面` |  |
| 9 | `phaseNames › popped` | `小窗播放` |  |
| 12 | `eventNames › selecting` | `开始选流` |  |
| 12 | `eventNames › unavailable` | `选流失败` |  |
| 12 | `eventNames › connected` | `线路已就绪` |  |
| 12 | `eventNames › failed` | `线路失败` |  |
| 12 | `eventNames › first-frame` | `首帧到达` |  |
| 12 | `eventNames › media-error` | `媒体播放失败` |  |
| 12 | `eventNames › no-picture` | `这条流没有画面，换用另一种` |  |
| 76 | `PlayerDiagnostics › setNotice()` | `切换未完成` |  |
| 82 | `PlayerDiagnostics › setNotice()` | `已切换线路` |  |
| 82 | `PlayerDiagnostics › setNotice()` | `已重新连接，仍使用原线路` |  |
| 82 | `PlayerDiagnostics › setNotice()` | `已重新连接` |  |
| 83 | `PlayerDiagnostics › setNotice()` | `已切换编码策略` |  |
| 83 | `PlayerDiagnostics › setNotice()` | `已回退到自动选择` |  |
| 101 | `PlayerDiagnostics › values` | `状态` |  |
| 102 | `PlayerDiagnostics › values` | `清晰度` |  |
| 102 | `PlayerDiagnostics › values` | `请求／实际` |  |
| 103 | `PlayerDiagnostics › values` | `格式` |  |
| 104 | `PlayerDiagnostics › values` | `分辨率` |  |
| 105 | `PlayerDiagnostics › values` | `缓冲领先` |  |
| 105 | `PlayerDiagnostics › values` | `${state.buffer.ahead.toFixed(2)} 秒` |  |
| 106 | `PlayerDiagnostics › values` | `最近一次采样` |  |
| 106 | `PlayerDiagnostics › values` | `丢帧／总帧` |  |
| 107 | `PlayerDiagnostics › values` | `播放列表线路` |  |
| 107 | `PlayerDiagnostics › values` | `线路` |  |
| 109 | `PlayerDiagnostics › values.push()` | `最近分段线路` |  |
| 115 | `PlayerDiagnostics › window.api.clipboard.copy()` | `Kaleido ${info.version} · 房间 ${roomId}` |  |
| 117 | `PlayerDiagnostics › toast()` | `已复制播放诊断` |  |
| 124 | `PlayerDiagnostics › <span>` | `播放诊断` |  |
| 127 | ⚙ `PlayerDiagnostics › 比较` | `状态` |  |
| 127 | ⚙ `PlayerDiagnostics › 比较` | `格式` |  |
| 129 | `PlayerDiagnostics › 属性 aria-label` | `最近的线路事件` |  |
| 132 | `PlayerDiagnostics › <button>` | `换一条线路` |  |
| 133 | `PlayerDiagnostics › <label>` | `编码[select]` |  |
| 133 | `PlayerDiagnostics › 属性 aria-label` | `播放编码` |  |
| 139 | `PlayerDiagnostics › <p>` | `正在切换…` |  |
| 140 | `PlayerDiagnostics › <button>` | `复制播放诊断` |  |

### [playerMirror.ts](../src/renderer/src/playerMirror.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 169 | `createMirror › console.warn()` | `[player] 小窗画面停住，已重新捕获` |  |
| 171 | `createMirror › console.warn()` | `[player] 小窗画面仍未恢复，已重建镜像元素` |  |

### [playerMode.ts](../src/renderer/src/playerMode.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 38 | `declarePlayerHost › console.warn()` | `[player] 界面内画面模式未能启用，已使用原生视图` |  |

### [PlayerSurface.tsx](../src/renderer/src/PlayerSurface.tsx)（7）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 90 | `NativePlayerSurface › <span>` | `正在置顶弹幕窗播放` |  |
| 90 | `NativePlayerSurface › <span>` | `正在小窗播放` |  |
| 91 | `NativePlayerSurface › <button>` | `收回到这里` |  |
| 91 | `NativePlayerSurface › transfer.run()` | `收回画面` |  |
| 94 | `NativePlayerSurface › <div>` | `画面未播放` |  |
| 94 | `NativePlayerSurface › <button>` | `播放` |  |
| 95 | `NativePlayerSurface › <span>` | `已暂时隐藏画面，播放保持连接` |  |

### [PlayerSurfaceInDom.tsx](../src/renderer/src/PlayerSurfaceInDom.tsx)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 63 | `PlayerSurfaceInDom › <span>` | `正在置顶弹幕窗播放` |  |
| 63 | `PlayerSurfaceInDom › <span>` | `正在小窗播放` |  |
| 64 | `PlayerSurfaceInDom › <button>` | `收回到这里` |  |
| 64 | `PlayerSurfaceInDom › transfer.run()` | `收回画面` |  |
| 67 | `PlayerSurfaceInDom › <div>` | `画面未播放` |  |
| 67 | `PlayerSurfaceInDom › <button>` | `播放` |  |

### [PlayerSurfaceRemote.tsx](../src/renderer/src/PlayerSurfaceRemote.tsx)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 32 | `PlayerSurfaceRemote › <div>` | `画面加载中…` |  |

### [PlayerVolume.tsx](../src/renderer/src/PlayerVolume.tsx)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 53 | `PlayerVolume › 属性 aria-label` | `调节音量` |  |
| 53 | `PlayerVolume › 属性 title` | `音量 ${Math.round(volume.volume * 100)}%${volume.muted ? ' · 静音' : ''}` |  |
| 54 | `PlayerVolume › 属性 aria-label` | `音量调节` |  |
| 56 | `PlayerVolume › 属性 aria-label` | `音量` |  |
| 57 | `PlayerVolume › 属性 aria-label` | `收听直播间` |  |
| 57 | `PlayerVolume › 属性 aria-label` | `静音直播间` |  |
| 57 | `PlayerVolume › 属性 title` | `收听` |  |
| 57 | `PlayerVolume › 属性 title` | `静音` |  |

### [roundPlayback.ts](../src/renderer/src/roundPlayback.ts)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `mediaEvent › new Error()` | `轮播视频加载失败` |  |
| 16 | `mediaEvent › new DOMException()` | `播放已停止` |  |
| 31 | `playRound › new DOMException()` | `播放已停止` |  |

### [videoEnhancement.ts](../src/renderer/src/videoEnhancement.ts)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 83 | `reasons › size` | `画面尺寸超出了支持的范围` |  |
| 83 | `reasons › canvas` | `无法创建画布` |  |
| 101 | `enhanceVideo › reason: unknown 的默认值` | `显卡处理出错` |  |
| 113 | `enhanceVideo › fail()` | `显卡设备多次丢失或没有响应` |  |
| 199 | `enhanceVideo › fail()` | `连续多帧处理过慢` |  |
| 217 | `enhanceVideo › Error()` | `这台电脑的图形环境不支持 WebGPU` |  |
| 219 | `enhanceVideo › fail()` | `准备超过 10 秒没有完成` |  |
| 221 | `enhanceVideo › fail()` | `没有可用的显卡（WebGPU 没有返回适配器）` |  |
| 222 | `enhanceVideo › Error()` | `只有软件渲染可用，没有硬件显卡加速` |  |
| 228 | `enhanceVideo › fail()` | `显卡报告了错误` |  |

## 录像

### [recorder.ts](../src/renderer/src/recorder.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 23 | `reveal › label` | `在文件夹中显示` |  |
| 33 | `accept › toast()` | `` ${item.name \|\| `直播间 ${item.roomId}`} 开播了，已开始录像，画质${savedQuality(item, next.settings.qn)} `` |  |
| 37 | `accept › message` | `录像失败` |  |
| 41 | `accept › toast()` | `` ${item.name \|\| `直播间 ${item.roomId}`} 的录像：${message} `` |  |
| 50 | `accept › toast()` | `` ${item.name \|\| `直播间 ${item.roomId}`} 的录像已保存：${clock(item.ms)} · ${megabytes(item.bytes)}${item.files > 1 ? `，${item.files} 个文件` : ''} `` |  |

### [RecordVideoButton.tsx](../src/renderer/src/RecordVideoButton.tsx)（80）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 90 | `RecordVideoButton › toast()` | `开始录像，画质${savedQuality(ours, settingsQn)}，保存到 ${ours.file ? folderOf(ours.file) : recorder?.folder ?? '录像文件夹'}` |  |
| 91 | `RecordVideoButton › toast()` | `还没有开播：开播时自动开始录这一场（${recordQualityName(ours.qn ?? settingsQn)}，${splitLabel(ours.splitMinutes ?? recorder?.settings.splitMinutes ?? 0)}）` | 24 / 20 |
| 121 | `RecordVideoButton › title` | `录像：开播时自动录已开启；点开调整，或选好画质和分段现在开始` |  |
| 121 | `RecordVideoButton › title` | `录像：选好画质和分段再开始` |  |
| 121 | `RecordVideoButton › title` | `录像已停止：${state.message ?? ''}` |  |
| 122 | `RecordVideoButton › title` | `等待开播：开播时自动录下一场；点开查看或取消` |  |
| 123 | `RecordVideoButton › title` | `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}，点开查看或停止` |  |
| 123 | `RecordVideoButton › title` | `直播流中断，正在重新连接；点开查看或停止` |  |
| 123 | `RecordVideoButton › title` | `` 正在连接直播流${state.message ? `（${state.message}）` : ''}；点开查看或取消 `` |  |
| 124 | `RecordVideoButton › status` | `等待开播` |  |
| 124 | `RecordVideoButton › status` | `正在录像 ${clock(state.ms)} · ${megabytes(state.bytes)}` |  |
| 124 | `RecordVideoButton › status` | `` 直播流中断，正在重新连接${state.message ? `（${state.message}）` : ''} `` |  |
| 124 | `RecordVideoButton › status` | `还没有连上直播流，正在重试（${state.message}）` |  |
| 124 | `RecordVideoButton › status` | `正在连接直播流…` |  |
| 126 | `RecordVideoButton › <>` | `正在录像 <span>{clock(state.ms)} · {megabytes(state.bytes)}</span>` |  |
| 136 | `RecordVideoButton › <span>` | `开播时自动录这个直播间` |  |
| 138 | `RecordVideoButton › <p>` | `开启后，只要应用开着，每次开播都自动录，下播自动结束。` |  |
| 139 | `RecordVideoButton › <p>` | `从下一场开播起自动录。正在播的这一场不会自动开始，要录请点「开始录像」。` | 36 / 30 |
| 140 | `RecordVideoButton › <p>` | `以后每次开播都自动录。现在关掉，不影响正在录的这一场。` |  |
| 141 | `RecordVideoButton › <p>` | `应用开着时，每次开播自动开始、下播自动结束，用设置里的画质和分段。` | 33 / 30 |
| 144 | `RecordVideoButton › 属性 aria-label` | `录像中` |  |
| 144 | `RecordVideoButton › 属性 aria-label` | `录像：等待开播` |  |
| 144 | `RecordVideoButton › 属性 aria-label` | `录像` |  |
| 159 | `RecordVideoButton › <button>` | `等开播` |  |
| 159 | `RecordVideoButton › <button>` | `连接中` |  |
| 159 | `RecordVideoButton › <button>` | `重连中` |  |
| 159 | `RecordVideoButton › <button>` | `录像出错` |  |
| 161 | `RecordVideoButton › 属性 aria-label` | `正在录像` |  |
| 161 | `RecordVideoButton › 属性 aria-label` | `等待开播后录像` |  |
| 161 | `RecordVideoButton › 属性 aria-label` | `录像` |  |
| 166 | `RecordVideoButton › head()` | `已经开播，但同时录像已满 ${MAX_RECORDINGS} 个，有空位时自动开始。` |  |
| 166 | `RecordVideoButton › head()` | `开播时自动开始录，录完这一场就结束。应用要开着，关掉再打开会接着等。` |  |
| 168 | `RecordVideoButton › <dt>` | `画质` |  |
| 169 | `RecordVideoButton › <dt>` | `分段` |  |
| 172 | `RecordVideoButton › <button>` | `关闭` |  |
| 173 | `RecordVideoButton › <button>` | `取消等待` |  |
| 181 | `RecordVideoButton › <dt>` | `画质` |  |
| 182 | `RecordVideoButton › <dt>` | `分段` |  |
| 183 | `RecordVideoButton › <dt>` | `文件` |  |
| 183 | `RecordVideoButton › <dd>` | `（第 ${state.files} 个）` |  |
| 184 | `RecordVideoButton › <dt>` | `来源` |  |
| 184 | `RecordVideoButton › <dd>` | `开播自动录像` |  |
| 186 | `RecordVideoButton › <span>` | `这个画质的直播流只有声音，没有画面，录下的也只有声音。停止后换个画质重新录，可能会有画面。` |  |
| 187 | `RecordVideoButton › <span>` | `开播自动录像刚刚开始了这一场，用的是设置里的画质和分段。` |  |
| 189 | `RecordVideoButton › <button>` | `在文件夹中显示` |  |
| 190 | `RecordVideoButton › <button>` | `取消录像` |  |
| 190 | `RecordVideoButton › <button>` | `停止录像` |  |
| 196 | `RecordVideoButton › <strong>` | `录下这个直播间` |  |
| 196 | `RecordVideoButton › head()` | `保存直播流本身，不打开画面也能录。录制时点这个按钮查看和停止。` |  |
| 197 | `RecordVideoButton › <span>` | `上一次录像已停止：{state.message ?? '出错'}` |  |
| 198 | `RecordVideoButton › <b>` | `上一次录像已保存` |  |
| 198 | `RecordVideoButton › <small>` | `，${last.files} 个文件` |  |
| 199 | `RecordVideoButton › <button>` | `在文件夹中显示` |  |
| 200 | `RecordVideoButton › 属性 aria-label` | `开始前` |  |
| 201 | `RecordVideoButton › <span>` | `正在读取直播状态和剩余空间…` |  |
| 202 | `RecordVideoButton › <span>` | `正在直播，可以开始` |  |
| 202 | `RecordVideoButton › <span>` | `没有读到直播状态` |  |
| 203 | `RecordVideoButton › <b>` | `正在轮播，没有直播` |  |
| 203 | `RecordVideoButton › <b>` | `还没有开播` |  |
| 203 | `RecordVideoButton › <small>` | `自动录像已开启，开播时会录。要让下一场用这里选的画质和分段，点「开播后录像」` | 38 / 30 |
| 203 | `RecordVideoButton › <small>` | `点「开播后录像」，开播时自动开始录这一场` |  |
| 205 | `RecordVideoButton › <b>` | `保存位置只剩 {megabytes(preview.freeBytes)}` |  |
| 205 | `RecordVideoButton › <small>` | `不足 1 GB 不录，请更改保存位置` |  |
| 206 | `RecordVideoButton › <span>` | `保存位置剩余 <b>{megabytes(preview.freeBytes)}</b>` |  |
| 208 | `RecordVideoButton › <span>` | `同时录像已满 {MAX_RECORDINGS} 个，停掉一个才能开始` |  |
| 212 | `RecordVideoButton › <label>` | `画质[select]` |  |
| 212 | `RecordVideoButton › 属性 aria-label` | `这次录像的画质` |  |
| 215 | `RecordVideoButton › <label>` | `分段[select]` |  |
| 215 | `RecordVideoButton › 属性 aria-label` | `这次录像的分段` |  |
| 219 | `RecordVideoButton › <p>` | `画质和分段沿用了上一次选的。` |  |
| 220 | `RecordVideoButton › <p>` | `只用于这一次，默认值在 设置 → 直播画面 → 录像。没有所选画质时取低一档。` | 39 / 30 |
| 222 | `RecordVideoButton › <span>` | `保存到` |  |
| 223 | `RecordVideoButton › <button>` | `更改…` |  |
| 223 | `RecordVideoButton › 属性 aria-label` | `更改录像保存位置` |  |
| 223 | `RecordVideoButton › 属性 title` | `所有录像共用这个位置` |  |
| 227 | `RecordVideoButton › <button>` | `关闭提示` |  |
| 228 | `RecordVideoButton › <button>` | `取消` |  |
| 229 | `RecordVideoButton › 属性 title` | `现在没有直播：开播时自动开始录这一场，录完就结束` | 24 / 16 |
| 229 | `RecordVideoButton › <button>` | `开播后录像` |  |
| 229 | `RecordVideoButton › <button>` | `开始录像` |  |

## 置顶弹幕窗与小窗

### [OverlayApp.tsx](../src/renderer/src/OverlayApp.tsx)（40）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 40 | `GUARD` | `总督` |  |
| 40 | `GUARD` | `提督` |  |
| 40 | `GUARD` | `舰长` |  |
| 47 | `toLine › text` | `开通了${GUARD[event.guardLevel] ?? '大航海'} ×${event.num}${event.unit}` |  |
| 85 | `OverlayApp › setHint()` | `已锁定，鼠标会穿透这个窗口。按 ${OVERLAY_SHORTCUT_LABEL} 解锁` | 21 / 20 |
| 85 | `OverlayApp › setHint()` | `已锁定，鼠标会穿透这个窗口。在主窗口的直播间里再点一次「置顶弹幕窗」可以解锁` | 38 / 20 |
| 235 | `OverlayApp › <span>` | `置顶弹幕` |  |
| 238 | `OverlayApp › 属性 aria-label` | `缩小字号` |  |
| 239 | `OverlayApp › 属性 aria-label` | `放大字号` |  |
| 240 | `OverlayApp › 属性 title` | `消息区及画面留白的黑色底色；0% 完全透明，视频本身保持原样。工具栏保留底色，方便操作。` | 44 / 16 |
| 241 | `OverlayApp › <span>` | `底色` |  |
| 241 | `OverlayApp › 属性 aria-label` | `背景不透明度` |  |
| 242 | `OverlayApp › 属性 aria-valuetext` | `${Math.round(background * 100)}% 不透明` |  |
| 245 | `OverlayApp › <button>` | `透明` |  |
| 245 | `OverlayApp › 属性 aria-label` | `消息区背景设为透明` |  |
| 245 | `OverlayApp › 属性 title` | `去掉消息区和画面留白的底色；文字、视频和 SC 卡片保持可见` | 30 / 16 |
| 246 | `OverlayApp › <div>` | `弹幕` |  |
| 246 | `OverlayApp › <div>` | `礼物` |  |
| 247 | `OverlayApp › 属性 title` | `显示${label}` |  |
| 248 | `OverlayApp › <button>` | `画面` |  |
| 248 | `OverlayApp › 属性 title` | `把这个直播间的画面移到这里，弹幕叠在画面上` | 21 / 16 |
| 250 | `OverlayApp › <button>` | `保存位置` |  |
| 251 | `OverlayApp › <button>` | `取消` |  |
| 251 | `OverlayApp › 属性 aria-label` | `取消调整画面` |  |
| 252 | `OverlayApp › <button>` | `调整画面` |  |
| 252 | `OverlayApp › 属性 aria-label` | `调整画面位置` |  |
| 252 | `OverlayApp › 属性 title` | `直接拖动画面，完成后保存位置` |  |
| 256 | `OverlayApp › <button>` | `锁定` |  |
| 256 | `OverlayApp › 属性 aria-label` | `锁定（鼠标穿透）` |  |
| 256 | `OverlayApp › 属性 title` | `锁定后鼠标穿透；${OVERLAY_SHORTCUT_LABEL} 解锁` |  |
| 259 | `OverlayApp › 属性 aria-label` | `关闭置顶弹幕窗` |  |
| 259 | `OverlayApp › 属性 title` | `关闭` |  |
| 265 | `OverlayApp › <p>` | `等待 {state.roomName} 的消息…<br/>拖动标题栏移动，右下角调整大小，调好后点「锁定」。` | 35 / 30 |
| 295 | `ModeButton › <button>` | `列表` |  |
| 295 | `ModeButton › 属性 aria-label` | `切换为飞过模式` |  |
| 295 | `ModeButton › 属性 title` | `当前：列表（点击切换为飞过）` |  |
| 296 | `ModeButton › <button>` | `飞过` |  |
| 296 | `ModeButton › 属性 aria-label` | `切换为列表模式` |  |
| 296 | `ModeButton › 属性 title` | `当前：飞过（点击切换为列表）` |  |
| 310 | `ResizeGrip › 属性 title` | `拖动调整大小` |  |

### [OverlayControl.tsx](../src/renderer/src/OverlayControl.tsx)（14）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 14 | `OverlayControl › toast()` | `置顶弹幕窗：${errorMessage(err)}` |  |
| 15 | `OverlayControl › label` | `打开置顶弹幕窗` |  |
| 15 | `OverlayControl › label` | `解锁置顶弹幕窗` |  |
| 15 | `OverlayControl › label` | `置顶弹幕窗选项` |  |
| 17 | `OverlayControl › 属性 title` | `在置顶弹幕窗中显示这个直播间（玩游戏或看别的时候用）` | 26 / 16 |
| 17 | `OverlayControl › 属性 title` | `解锁置顶弹幕窗（可以移动和调整）` |  |
| 17 | `OverlayControl › 属性 title` | `置顶弹幕窗选项` |  |
| 18 | `OverlayControl › 属性 expandedLabel` | `置顶弹幕窗` |  |
| 25 | `OverlayControl › label` | `锁定（鼠标穿透）` |  |
| 25 | `OverlayControl › ariaLabel` | `锁定置顶弹幕窗` |  |
| 26 | `OverlayControl › label` | `显示直播画面` |  |
| 26 | `OverlayControl › ariaLabel` | `在置顶弹幕窗显示画面` |  |
| 27 | `OverlayControl › label` | `关闭置顶弹幕窗` |  |
| 27 | `OverlayControl › ariaLabel` | `关闭置顶弹幕窗` |  |

### [overlayPictureWindow.ts](../src/renderer/src/overlayPictureWindow.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 20 | `openOverlayPicture › title` | `置顶弹幕窗画面` |  |

### [OverlayVideoEditor.tsx](../src/renderer/src/OverlayVideoEditor.tsx)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 39 | `OverlayVideoEditor › 属性 aria-label` | `拖动直播画面` |  |
| 51 | `OverlayVideoEditor › <span>` | `拖动画面，完成后点「保存位置」` |  |
| 52 | `OverlayVideoEditor › <p>` | `等待画面加载后可拖动` |  |

### [PopoutApp.tsx](../src/renderer/src/PopoutApp.tsx)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 19 | `PopoutApp › 属性 aria-label` | `关闭小窗` |  |
| 19 | `PopoutApp › 属性 title` | `关闭小窗（回到栏内播放）` |  |
| 20 | `PopoutApp › transfer.run()` | `收回小窗` |  |

### [popoutWindow.ts](../src/renderer/src/popoutWindow.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 25 | `openPopoutWindow › new Error()` | `窗口没有打开，画面留在原处` |  |
| 26 | `openPopoutWindow › title` | `小窗播放` |  |

## 监控室、聚焦与布局

### [FocusNavigation.tsx](../src/renderer/src/FocusNavigation.tsx)（37）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 24 | `roomName › 返回值` | `直播间 ${room.info.roomId}` |  |
| 49 | `RoomPreview › 属性 aria-label` | `${roomName(snapshot)} 弹幕预览` |  |
| 54 | `RoomPreview › 属性 title` | `这里显示最近 100 条` |  |
| 54 | `RoomPreview › <small>` | `实时弹幕` |  |
| 54 | `RoomPreview › <small>` | `等待连接` |  |
| 55 | `RoomPreview › <button>` | `切换聚焦` |  |
| 55 | `RoomPreview › 属性 aria-label` | `切换聚焦到 ${roomName(snapshot)}` |  |
| 70 | `RoomPreview › <button>` | `回到最新` |  |
| 88 | `RoomRow › <span>` | `· 观众 {compactCount(audience)}` |  |
| 88 | `RoomRow › 属性 title` | `房间观众 ${audience.toLocaleString('zh-CN')}` |  |
| 89 | `RoomRow › <span>` | `轮播中` |  |
| 89 | `RoomRow › <span>` | `未开播` |  |
| 94 | `RoomRow › 属性 title` | `${room.info.title}\n单击预览弹幕，双击切换聚焦` | 17 / 16 |
| 98 | `RoomRow › <span>` | `聚焦中` |  |
| 99 | `RoomRow › 属性 title` | `上次查看以来的新消息` |  |
| 99 | `RoomRow › 属性 aria-label` | `${unseen > 999 ? '超过 999' : unseen} 条新消息` |  |
| 100 | `RoomRow › 属性 aria-label` | `切换聚焦到 ${name}` |  |
| 100 | `RoomRow › 属性 title` | `切换聚焦` |  |
| 189 | `FocusNavigation › 属性 aria-label` | `聚焦模式直播导航` |  |
| 199 | `FocusNavigation › 属性 label` | `直播导航页面` |  |
| 200 | `FocusNavigation › <>` | `已打开 <small>{rooms.length}</small>` |  |
| 200 | `FocusNavigation › label` | `直播列表` |  |
| 201 | `FocusNavigation › 属性 aria-label` | `收起直播导航` |  |
| 201 | `FocusNavigation › 属性 title` | `收起（Esc）` |  |
| 204 | `FocusNavigation › 属性 aria-label` | `筛选已打开的直播间，或输入房间号、链接打开` |  |
| 204 | `FocusNavigation › 属性 placeholder` | `房间号、链接，或筛选主播名` |  |
| 213 | `FocusNavigation › <button>` | `连接中…` |  |
| 213 | `FocusNavigation › <>` | `打开<kbd>Enter</kbd>` |  |
| 220 | `FocusNavigation › 属性 aria-label` | `已打开的直播间` |  |
| 223 | `FocusNavigation › <li>` | `直播间 ${typedRoom} 还没有打开，按 Enter 打开` |  |
| 223 | `FocusNavigation › <li>` | `没有匹配的已打开直播间` |  |
| 227 | `FocusNavigation › <h3>` | `再打开一个直播间` |  |
| 227 | `FocusNavigation › <p>` | `打开后可以在这里看它的弹幕，主画面不会切换。` |  |
| 228 | `FocusNavigation › <button>` | `直播列表` |  |
| 230 | `FocusNavigation › <span>` | `<kbd>↑</kbd><kbd>↓</kbd>选择` |  |
| 230 | `FocusNavigation › <span>` | `<kbd>Enter</kbd>切换聚焦` |  |
| 230 | `FocusNavigation › <span>` | `<kbd>Esc</kbd>收起` |  |

### [FocusStage.tsx](../src/renderer/src/FocusStage.tsx)（19）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 43 | `FocusStage › 属性 aria-label` | `聚焦：${title}` |  |
| 48 | `FocusStage › 属性 title` | `${title} · 房间 ${info.shortId \|\| info.roomId}` |  |
| 49 | `FocusStage › 属性 aria-label` | `在浏览器中打开` |  |
| 49 | `FocusStage › 属性 title` | `在浏览器中打开` |  |
| 51 | `FocusStage › <span>` | `直播中` |  |
| 51 | `FocusStage › <span>` | `未开播` |  |
| 53 | `FocusStage › <span>` | `直播中` |  |
| 53 | `FocusStage › <span>` | `轮播中` |  |
| 53 | `FocusStage › <span>` | `未开播` |  |
| 58 | `FocusStage › 属性 aria-label` | `刷新直播间连接` |  |
| 58 | `FocusStage › 属性 title` | `重新连接（Alt+R）` |  |
| 60 | `FocusStage › 属性 aria-label` | `退出窗口全屏` |  |
| 60 | `FocusStage › 属性 aria-label` | `窗口全屏` |  |
| 60 | `FocusStage › 属性 title` | `退出窗口全屏` |  |
| 60 | `FocusStage › 属性 title` | `窗口全屏` |  |
| 63 | `FocusStage › <button>` | `退出聚焦` |  |
| 63 | `FocusStage › 属性 aria-label` | `退出聚焦` |  |
| 63 | `FocusStage › 属性 title` | `退出聚焦（Esc）` |  |
| 74 | `FocusStage › <OverlayControl>` | `置顶弹幕窗` |  |

### [LayoutMenu.tsx](../src/renderer/src/LayoutMenu.tsx)（38）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `summary › 返回值` | `${layout.rooms.length} 个直播间 · ${names}${layout.rooms.length > 3 ? ' 等' : ''}` |  |
| 60 | `LayoutMenu › prefix` | `已关闭 ${closed.length} 个直播间，切换布局中止` |  |
| 60 | `LayoutMenu › prefix` | `切换失败` |  |
| 61 | `LayoutMenu › toast()` | `${prefix}：${label} 无法关闭（${errorMessage(failedClose.error)}）` |  |
| 64 | `LayoutMenu › toast()` | `布局「${layout.name}」部分完成，无法打开：${failedOpen.map(room => room.label).join('、')}` |  |
| 65 | `LayoutMenu › toast()` | `已切换到「${layout.name}」` |  |
| 67 | `LayoutMenu › toast()` | `切换失败：${errorMessage(err)}` |  |
| 73 | `LayoutMenu › toast()` | `当前已是「${layout.name}」` |  |
| 74 | `LayoutMenu › toast()` | `还有直播间正在打开，请稍后再切换` |  |
| 76 | `LayoutMenu › 返回值` | `直播间 ${id}` |  |
| 78 | `LayoutMenu › toast()` | `${paying.map(label).join('、')} 有付款正在提交，等结果出来后再切换` |  |
| 86 | `LayoutMenu › toast()` | `没有第 ${index + 1} 个布局方案` |  |
| 100 | `LayoutMenu › 属性 aria-label` | `布局方案` |  |
| 100 | `LayoutMenu › 属性 title` | `布局方案（Ctrl+Shift+1…9 切换）` | 23 / 16 |
| 102 | `LayoutMenu › <span>` | `布局` |  |
| 104 | `LayoutMenu › 属性 aria-label` | `布局方案` |  |
| 105 | `LayoutMenu › <strong>` | `布局方案` |  |
| 105 | `LayoutMenu › <span>` | `切换时关闭方案外的房间，打开缺少的房间` |  |
| 116 | `LayoutMenu › 属性 aria-label` | `方案名称` |  |
| 118 | `LayoutMenu › <button>` | `保存` |  |
| 119 | `LayoutMenu › <button>` | `取消` |  |
| 122 | `LayoutMenu › <small>` | `当前` |  |
| 129 | `LayoutMenu › <button>` | `取消` |  |
| 130 | `LayoutMenu › <button>` | `确认删除` |  |
| 133 | `LayoutMenu › 属性 aria-label` | `用当前布局覆盖「${layout.name}」` |  |
| 133 | `LayoutMenu › 属性 title` | `用当前打开的房间覆盖` |  |
| 134 | `LayoutMenu › attempt()` | `已更新「${layout.name}」` |  |
| 136 | `LayoutMenu › 属性 aria-label` | `重命名「${layout.name}」` |  |
| 136 | `LayoutMenu › 属性 title` | `重命名` |  |
| 138 | `LayoutMenu › 属性 aria-label` | `删除「${layout.name}」` |  |
| 138 | `LayoutMenu › 属性 title` | `删除` |  |
| 144 | `LayoutMenu › <p>` | `还没有方案。先打开一组直播间，再在下面保存。` |  |
| 148 | `LayoutMenu › toast()` | `已保存「${saved.name}」` |  |
| 150 | `LayoutMenu › 属性 placeholder` | `新方案名称` |  |
| 150 | `LayoutMenu › 属性 placeholder` | `先打开直播间` |  |
| 150 | `LayoutMenu › 属性 aria-label` | `新方案名称` |  |
| 152 | `LayoutMenu › <button>` | `保存当前布局` |  |
| 154 | `LayoutMenu › <p>` | `保存房间、栏宽和打开的直播画面，只在本机。正在进行的预约 SC 不受切换影响。` | 39 / 30 |

### [layouts.ts](../src/renderer/src/layouts.ts)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 29 | `useLayouts › new Error()` | `请输入方案名称` |  |
| 30 | `useLayouts › new Error()` | `先打开至少一个直播间` |  |
| 31 | `useLayouts › new Error()` | `一个方案最多 ${MAX_LAYOUT_ROOMS} 个直播间` |  |
| 32 | `useLayouts › new Error()` | `最多保存 ${MAX_LAYOUTS} 个方案` |  |
| 33 | `useLayouts › new Error()` | `已有同名方案，请换个名字或覆盖它` |  |
| 40 | `useLayouts › new Error()` | `先打开至少一个直播间` |  |
| 45 | `useLayouts › new Error()` | `请输入方案名称` |  |
| 46 | `useLayouts › new Error()` | `已有同名方案` |  |

### [MonitorWall.tsx](../src/renderer/src/MonitorWall.tsx)（65）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 55 | `roomTitle › 返回值` | `直播间 ${room.info.roomId}` |  |
| 168 | `WallTile › 属性 aria-label` | `，正在出声` |  |
| 176 | `WallTile › <strong>` | `正在连接…` |  |
| 177 | `WallTile › <strong>` | `未连接` |  |
| 177 | `WallTile › <button>` | `重新连接` |  |
| 178 | `WallTile › <strong>` | `未开播` |  |
| 179 | `WallTile › <strong>` | `轮播中` |  |
| 179 | `WallTile › <button>` | `播放` |  |
| 181 | `WallTile › <strong>` | `已播放 {playingCount} 路，请先暂停一个房间或调整播放上限` |  |
| 182 | `WallTile › <span>` | `当前上限 {limit} 路` |  |
| 183 | `WallTile › <button>` | `调整上限` |  |
| 187 | `WallTile › 属性 aria-label` | `正在出声` |  |
| 188 | `WallTile › <span>` | `轮播中` |  |
| 189 | `WallTile › <span>` | `仅监控室` |  |
| 189 | `WallTile › 属性 title` | `只在监控室里打开，没有房间栏` |  |
| 193 | `WallTile › 属性 aria-label` | `加入房间栏` |  |
| 193 | `WallTile › 属性 title` | `加入房间栏：普通模式里也打开这个房间` | 18 / 16 |
| 195 | `WallTile › 属性 aria-label` | `关闭这个直播间` |  |
| 195 | `WallTile › 属性 aria-label` | `从监控室移除` |  |
| 196 | `WallTile › 属性 title` | `关闭这个直播间（它只在监控室里打开）` | 18 / 16 |
| 196 | `WallTile › 属性 title` | `从监控室移除（Delete），房间栏里的这个房间不受影响` | 28 / 16 |
| 610 | `MonitorWall › grid.current?.querySelector()` | `.wall-tile.is-selected [aria-label="全屏"], .wall-tile.is-selected [aria-label="退出画面全屏"]` |  |
| 660 | `MonitorWall › swapLabel` | `换到大画面` |  |
| 660 | `MonitorWall › swapLabel` | `与「${roomTitle(swapTarget)}」交换` |  |
| 665 | `MonitorWall › 属性 aria-label` | `监控室` |  |
| 675 | `MonitorWall › <button>` | `退出` |  |
| 675 | `MonitorWall › 属性 title` | `退出监控室（Esc）` |  |
| 676 | `MonitorWall › 属性 aria-label` | `直播列表` |  |
| 676 | `MonitorWall › 属性 title` | `打开直播列表，添加或关闭直播间` |  |
| 676 | `MonitorWall › <span>` | `直播列表` |  |
| 677 | `MonitorWall › 属性 title` | `收藏主播的动态（Alt+D）` |  |
| 678 | `MonitorWall › 属性 aria-label` | `动态，${dynamicsUnread} 条新动态` |  |
| 678 | `MonitorWall › 属性 aria-label` | `动态` |  |
| 678 | `MonitorWall › <span>` | `动态` |  |
| 680 | `MonitorWall › <span>` | `布局` |  |
| 680 | `MonitorWall › 属性 aria-label` | `监控室布局类型` |  |
| 687 | `MonitorWall › <option>` | `等分宫格` |  |
| 687 | `MonitorWall › <option>` | `一大多小` |  |
| 687 | `MonitorWall › <option>` | `自由排布` |  |
| 689 | `MonitorWall › 属性 aria-label` | `重新排列` |  |
| 689 | `MonitorWall › 属性 title` | `按画面数量重新均分` |  |
| 689 | `MonitorWall › 属性 title` | `恢复和房间栏一样的顺序` |  |
| 689 | `MonitorWall › <span>` | `重新排列` |  |
| 690 | `MonitorWall › 属性 aria-label` | `按房间栏重置` |  |
| 690 | `MonitorWall › 属性 title` | `监控室回到和房间栏一样的房间；只在监控室里打开的房间会关闭` | 29 / 16 |
| 690 | `MonitorWall › <span>` | `按房间栏重置` |  |
| 691 | `MonitorWall › <label>` | `[input]只看开播中` |  |
| 695 | `MonitorWall › 属性 aria-label` | `全部静音` |  |
| 695 | `MonitorWall › 属性 title` | `全部静音` |  |
| 695 | `MonitorWall › <span>` | `全部静音` |  |
| 697 | `MonitorWall › 属性 aria-label` | `退出窗口全屏` |  |
| 697 | `MonitorWall › 属性 aria-label` | `窗口全屏` |  |
| 697 | `MonitorWall › 属性 title` | `退出窗口全屏` |  |
| 697 | `MonitorWall › 属性 title` | `窗口全屏` |  |
| 698 | `MonitorWall › <span>` | `窗口全屏` |  |
| 700 | `MonitorWall › <span>` | `` 正在播放 {playingCount}{playback.limit === null ? ' 路' : ` / ${playback.limit} 路`}{liveOnlyOverflow > 0 ? ` · ${liveOnlyOverflow} 间超出上限` : ''} `` |  |
| 741 | `MonitorWall › 属性 aria-label` | `调整画面大小` |  |
| 746 | `MonitorWall › 属性 title` | `拖动调整大小，双击均分` |  |
| 760 | `MonitorWall › <span>` | `松开${swapLabel}` |  |
| 760 | `MonitorWall › <span>` | `松开放到这里` |  |
| 760 | `MonitorWall › <span>` | `正在移动「${roomTitle(movingRoom)}」，按 Esc 取消` |  |
| 761 | `MonitorWall › <div>` | `当前没有正在开播的已打开房间` |  |
| 763 | `MonitorWall › <p>` | `监控室里没有画面` |  |
| 765 | `MonitorWall › <button>` | `打开直播列表` |  |
| 766 | `MonitorWall › <button>` | `按房间栏重置` |  |

### [RoomStrip.tsx](../src/renderer/src/RoomStrip.tsx)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 26 | `RoomChip › JSON.stringify()` | `直播间 ${roomId}` |  |
| 29 | `RoomChip › 属性 title` | `转到 ${name}\n拖动调整顺序，右键更多操作` | 20 / 16 |
| 29 | `RoomChip › 属性 aria-label` | `` 转到 ${name}${unread ? `，${unread > 99 ? '99+' : unread} 条未读` : ''} `` |  |
| 150 | `RoomStrip › 属性 aria-label` | `已打开的直播间` |  |

## 打开直播间与直播列表

### [JoinForm.tsx](../src/renderer/src/JoinForm.tsx)（12）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 26 | `JoinForm › toast()` | `剪贴板中没有可粘贴的文字` |  |
| 28 | `JoinForm › toast()` | `读取剪贴板失败：${errorMessage(err)}` |  |
| 40 | `JoinForm › toast()` | `打开直播间失败：${errorMessage(err)}` |  |
| 51 | `JoinForm › 属性 title` | `直播间号或链接（Ctrl+L）` |  |
| 54 | `JoinForm › 属性 placeholder` | `直播间号或链接` |  |
| 55 | `JoinForm › 属性 aria-label` | `直播间号或链接` |  |
| 57 | `JoinForm › 属性 aria-label` | `从剪贴板粘贴直播间号或链接` |  |
| 57 | `JoinForm › 属性 title` | `从剪贴板粘贴` |  |
| 58 | `JoinForm › 属性 aria-label` | `正在添加直播间` |  |
| 58 | `JoinForm › 属性 aria-label` | `添加直播间` |  |
| 59 | `JoinForm › <span>` | `连接中…` |  |
| 59 | `JoinForm › <span>` | `添加直播间` |  |

### [LiveDirectory.tsx](../src/renderer/src/LiveDirectory.tsx)（73）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 49 | `DirectoryFooter › <small>` | `{shown} 个直播间 · {live} 个直播中` |  |
| 50 | `DirectoryFooter › <button>` | `回到顶部` |  |
| 101 | `LiveDirectory › setError()` | `${name} 打开失败：${errorText(e)}` |  |
| 203 | `LiveDirectory › Error()` | `请输入直播间号或链接` |  |
| 206 | `LiveDirectory › Error()` | `这个直播间已经收藏了` |  |
| 207 | `LiveDirectory › Error()` | `最多收藏 100 个直播间` |  |
| 210 | `LiveDirectory › name` | `直播间 ${info.roomId}` |  |
| 223 | `LiveDirectory › Error()` | `最多收藏 100 个直播间` |  |
| 231 | `LiveDirectory › area` | `状态获取失败` |  |
| 231 | `LiveDirectory › area` | `房间 ${f.roomId}` |  |
| 231 | `LiveDirectory › area` | `查询中…` |  |
| 251 | `LiveDirectory › 属性 label` | `直播列表页面` |  |
| 252 | `LiveDirectory › <>` | `我的收藏 <small>{favorites.length}</small>` |  |
| 252 | `LiveDirectory › title` | `回到顶部` |  |
| 253 | `LiveDirectory › <>` | `B 站关注` |  |
| 253 | `LiveDirectory › title` | `回到顶部` |  |
| 254 | `LiveDirectory › <>` | `发现` |  |
| 255 | `LiveDirectory › 属性 aria-label` | `刷新直播列表` |  |
| 255 | `LiveDirectory › 属性 title` | `刷新开播状态` |  |
| 256 | `LiveDirectory › 属性 aria-label` | `关闭` |  |
| 256 | `LiveDirectory › 属性 title` | `关闭（Esc）` |  |
| 258 | `LiveDirectory › 属性 placeholder` | `搜索主播、标题或房间号` |  |
| 258 | `LiveDirectory › 属性 aria-label` | `搜索关注直播` |  |
| 259 | `LiveDirectory › <small>` | `收藏只保存在本机` |  |
| 259 | `LiveDirectory › <button>` | `添加收藏` |  |
| 260 | `LiveDirectory › <strong>` | `添加直播间` |  |
| 260 | `LiveDirectory › <strong>` | `编辑收藏` |  |
| 260 | `LiveDirectory › 属性 aria-label` | `取消编辑收藏` |  |
| 261 | `LiveDirectory › <label>` | `直播间号或链接[input]` |  |
| 261 | `LiveDirectory › 属性 aria-label` | `收藏直播间号或链接` |  |
| 262 | `LiveDirectory › <label>` | `收藏名称[input]` |  |
| 262 | `LiveDirectory › 属性 aria-label` | `收藏名称` |  |
| 262 | `LiveDirectory › 属性 placeholder` | `留空使用主播昵称` |  |
| 263 | `LiveDirectory › <button>` | `查询中…` |  |
| 263 | `LiveDirectory › <button>` | `保存` |  |
| 264 | `LiveDirectory › <h3>` | `登录后显示 B 站关注` |  |
| 264 | `LiveDirectory › <button>` | `扫码登录` |  |
| 265 | `LiveDirectory › <small>` | `{items.filter(r=>r.liveStatus===1).length} 个直播中，{notLive} 个未开播` |  |
| 267 | `LiveDirectory › <label>` | `显示未开播[input]` |  |
| 267 | `LiveDirectory › 属性 title` | `B 站默认只给出正在直播的关注。打开后把没在播的也读出来，接在列表后面。` | 36 / 16 |
| 267 | `LiveDirectory › 属性 aria-label` | `显示未开播的关注` |  |
| 269 | `LiveDirectory › <div>` | `加载中…` |  |
| 277 | `LiveDirectory › 属性 aria-label` | `关闭直播间 ${room.name}` |  |
| 277 | `LiveDirectory › 属性 title` | `点击关闭这个直播间` |  |
| 285 | `LiveDirectory › <small>` | `直播中` |  |
| 285 | `LiveDirectory › <small>` | `轮播中` |  |
| 285 | `LiveDirectory › <small>` | `未开播` |  |
| 285 | `LiveDirectory › <small>` | `房间 ${room.roomId}` |  |
| 286 | `LiveDirectory › <small>` | `已打开` |  |
| 286 | `LiveDirectory › <small>` | `关闭` |  |
| 287 | `LiveDirectory › <small>` | `已打开` |  |
| 287 | `LiveDirectory › <small>` | `预览` |  |
| 288 | `LiveDirectory › <small>` | `打开中` |  |
| 289 | `LiveDirectory › <small>` | `已打开` |  |
| 289 | `LiveDirectory › <small>` | `打开` |  |
| 290 | `LiveDirectory › 属性 aria-label` | `编辑收藏 ${room.name}` |  |
| 290 | `LiveDirectory › 属性 aria-label` | `${room.name} 的动态提醒` |  |
| 291 | `LiveDirectory › 属性 title` | `动态提醒已关闭，点击开启` |  |
| 291 | `LiveDirectory › 属性 title` | `动态提醒已开启，点击关闭` |  |
| 291 | `LiveDirectory › 属性 aria-label` | `移除收藏 ${room.name}` |  |
| 291 | `LiveDirectory › 属性 title` | `再次点击移除收藏` |  |
| 291 | `LiveDirectory › 属性 title` | `移除收藏` |  |
| 291 | `LiveDirectory › 属性 aria-label` | `取消收藏` |  |
| 291 | `LiveDirectory › 属性 aria-label` | `收藏` |  |
| 293 | `LiveDirectory › <h3>` | `没有匹配的直播间` |  |
| 293 | `LiveDirectory › <h3>` | `还没有收藏` |  |
| 293 | `LiveDirectory › <h3>` | `关注的主播都没在直播` |  |
| 293 | `LiveDirectory › <h3>` | `没有关注的直播间` |  |
| 293 | `LiveDirectory › <p>` | `点「添加收藏」输入房间号，或在「B 站关注」里点星标。` |  |
| 294 | `LiveDirectory › <p>` | `打开上面的「显示未开播」查看他们的直播间。` |  |
| 295 | `LiveDirectory › <>` | `读取中…` |  |
| 295 | `LiveDirectory › <button>` | `加载更多未开播` |  |
| 297 | `LiveDirectory › <p>` | `再点一次 ✓ 移除收藏（不影响 B 站关注）` |  |

### [LiveDiscovery.tsx](../src/renderer/src/LiveDiscovery.tsx)（52）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 12 | `statusNames › 0` | `未开播` |  |
| 12 | `statusNames › 1` | `直播中` |  |
| 12 | `statusNames › 2` | `轮播中` |  |
| 13 | `searchModes › name` | `全部` |  |
| 13 | `searchModes › name` | `主播` |  |
| 13 | `searchModes › name` | `直播间` |  |
| 20 | ⚙ `类型` | `预览` |  |
| 20 | ⚙ `类型` | `定位` |  |
| 20 | ⚙ `类型` | `打开` |  |
| 34 | `DiscoveryRow › <small>` | `状态未知` |  |
| 35 | `DiscoveryRow › <small>` | `房间 ` |  |
| 37 | `DiscoveryRow › <small>` | `打开中` |  |
| 40 | `DiscoveryRow › 属性 aria-label` | `已收藏 ` |  |
| 40 | `DiscoveryRow › 属性 aria-label` | `收藏 ` |  |
| 93 | `LiveDiscovery › new Error()` | `B 站暂未返回分区` |  |
| 99 | `LiveDiscovery › setNotice()` | `B 站返回了相同的一页，已停止继续翻页。` |  |
| 127 | `LiveDiscovery › setError()` | `关键词最多 ${LIVE_SEARCH_LIMIT} 个字符` |  |
| 153 | `LiveDiscovery › setError()` | `${name} 打开失败：${errorMessage(err)}` |  |
| 161 | `LiveDiscovery › new Error()` | `最多收藏 100 个直播间` |  |
| 164 | `LiveDiscovery › setNotice()` | `已收藏 ${info.anchorName \|\| card.name}` |  |
| 176 | `LiveDiscovery › 属性 entry` | `预览` |  |
| 176 | `LiveDiscovery › 属性 entry` | `定位` |  |
| 176 | `LiveDiscovery › 属性 entry` | `打开` |  |
| 193 | `LiveDiscovery › 属性 aria-label` | `发现直播` |  |
| 196 | `LiveDiscovery › <button>` | `搜索` |  |
| 197 | `LiveDiscovery › <button>` | `分区` |  |
| 204 | `LiveDiscovery › 属性 aria-label` | `搜索全站直播` |  |
| 204 | `LiveDiscovery › 属性 placeholder` | `主播名或直播标题` |  |
| 205 | `LiveDiscovery › <button>` | `搜索` |  |
| 208 | `LiveDiscovery › 属性 aria-label` | `直播搜索结果类别` |  |
| 211 | `LiveDiscovery › <button>` | `在 B 站搜索` |  |
| 215 | `LiveDiscovery › 属性 aria-label` | `一级直播分区` |  |
| 220 | `LiveDiscovery › <label>` | `子分区 [select]` |  |
| 221 | `LiveDiscovery › 属性 aria-label` | `二级直播分区` |  |
| 222 | `LiveDiscovery › <option>` | `全部` |  |
| 225 | `LiveDiscovery › <a>` | `在 B 站浏览分区` |  |
| 229 | `LiveDiscovery › <div>` | `加载中…` |  |
| 230 | `LiveDiscovery › <button>` | `重试查询` |  |
| 233 | `LiveDiscovery › empty()` | `搜索全站直播` |  |
| 233 | `LiveDiscovery › empty()` | `输入主播名或直播标题后按回车。点卡片打开直播间，点星标收藏到本机。` |  |
| 234 | `LiveDiscovery › empty()` | `按分区浏览` |  |
| 234 | `LiveDiscovery › empty()` | `选择上面的一个分区，查看其中正在直播的房间。` |  |
| 236 | `LiveDiscovery › <h3>` | `主播<small>{result.anchors.length}</small>` |  |
| 237 | `LiveDiscovery › <h3>` | `直播间<small>{result.rooms.length}</small>` |  |
| 238 | `LiveDiscovery › empty()` | `没有匹配的直播` |  |
| 238 | `LiveDiscovery › empty()` | `换一个关键词，或到 B 站搜索页看看。` |  |
| 241 | `LiveDiscovery › empty()` | `此页没有直播间` |  |
| 241 | `LiveDiscovery › empty()` | `可以返回上一页，或换一个分区。` |  |
| 242 | `LiveDiscovery › 属性 aria-label` | `翻页` |  |
| 243 | `LiveDiscovery › <button>` | `上一页` |  |
| 244 | `LiveDiscovery › <span>` | `第 ${page.page} 页` |  |
| 245 | `LiveDiscovery › <button>` | `下一页` |  |

### [useLiveMonitor.ts](../src/renderer/src/useLiveMonitor.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 22 | `useLiveMonitor › toast()` | `` ${notice.name} 开播了${notice.title ? ` · ${notice.title}` : ''} `` |  |
| 23 | `useLiveMonitor › label` | `打开直播间` |  |
| 23 | `useLiveMonitor › toast()` | `打开直播间失败：${errorMessage(e)}` |  |
| 26 | `useLiveMonitor › toast()` | `打开直播间失败：${errorMessage(e)}` |  |
| 39 | `useLiveMonitor › toast()` | `开播提醒初始化失败：${errorMessage(e)}` |  |

### [useRooms.ts](../src/renderer/src/useRooms.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 371 | `useRooms › label` | `直播间 ${id}` |  |
| 459 | `useRooms › label` | `直播间` |  |
| 561 | `useRooms › new Error()` | `付款正在处理，请等待结果` |  |
| 586 | `useRooms › new Error()` | `有直播间正在付款，请等待结果后切换布局` |  |

## 动态与评论

### [CommunityOverlay.tsx](../src/renderer/src/CommunityOverlay.tsx)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 36 | `CommunityOverlay › 属性 aria-label` | `关闭` |  |
| 36 | `CommunityOverlay › 属性 title` | `关闭（Esc）` |  |

### [CommunityPanel.tsx](../src/renderer/src/CommunityPanel.tsx)（28）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `labels › following` | `直播列表` |  |
| 15 | `labels › dynamics` | `动态` |  |
| 15 | `labels › medals` | `粉丝牌` |  |
| 79 | `CommunityPanel › setFeedback()` | `已佩戴「${medal.name}」` |  |
| 79 | `CommunityPanel › setFeedback()` | `已摘下粉丝牌` |  |
| 89 | `CommunityPanel › 属性 aria-label` | `面板` |  |
| 95 | `CommunityPanel › 属性 aria-label` | `${labels[name]}，${unread} 条新动态` |  |
| 100 | `CommunityPanel › <div>` | `加载中…` |  |
| 103 | `CommunityPanel › 属性 title` | `登录后才能管理粉丝牌` |  |
| 103 | `CommunityPanel › <button>` | `扫码登录` |  |
| 105 | `CommunityPanel › <label>` | `直播间[select]` |  |
| 106 | `CommunityPanel › 属性 aria-label` | `刷新粉丝牌` |  |
| 106 | `CommunityPanel › 属性 title` | `刷新` |  |
| 107 | `CommunityPanel › 属性 title` | `请先打开一个直播间` |  |
| 107 | `CommunityPanel › 属性 detail` | `B 站的粉丝牌接口需要指定直播间。` |  |
| 109 | `CommunityPanel › <small>` | `当前佩戴` |  |
| 109 | `CommunityPanel › <strong>` | `加载中…` |  |
| 109 | `CommunityPanel › <strong>` | `不在已加载的列表里` |  |
| 109 | `CommunityPanel › <strong>` | `未佩戴` |  |
| 109 | `CommunityPanel › <button>` | `摘下` |  |
| 110 | `CommunityPanel › <div>` | `加载中…` |  |
| 112 | `CommunityPanel › <>` | `佩戴中` |  |
| 112 | `CommunityPanel › <span>` | `佩戴` |  |
| 114 | `CommunityPanel › 属性 title` | `还没有粉丝牌` |  |
| 115 | `CommunityPanel › <button>` | `加载中…` |  |
| 115 | `CommunityPanel › <button>` | `加载更多` |  |
| 116 | `CommunityPanel › <p>` | `点击即佩戴，会同步到 B 站账号。` |  |
| 120 | `CommunityPanel › <button>` | `重试` |  |

### [DynamicActions.tsx](../src/renderer/src/DynamicActions.tsx)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 38 | `DynamicLikeButton › toast()` | `点赞没有成功：${errorMessage(error)}` |  |
| 43 | `DynamicLikeButton › 属性 aria-label` | `取消点赞` |  |
| 43 | `DynamicLikeButton › 属性 aria-label` | `点赞` |  |
| 43 | `DynamicLikeButton › 属性 aria-label` | `，${count} 个赞` |  |
| 43 | `DynamicLikeButton › 属性 title` | `取消点赞` |  |
| 43 | `DynamicLikeButton › 属性 title` | `点赞` |  |
| 45 | `DynamicLikeButton › <span>` | `点赞` |  |
| 51 | `DynamicCommentButton › 属性 aria-label` | `` 评论${count ? `，${count} 条` : ''} `` |  |
| 51 | `DynamicCommentButton › 属性 title` | `查看评论` |  |
| 52 | `DynamicCommentButton › <span>` | `评论` |  |

### [DynamicCard.tsx](../src/renderer/src/DynamicCard.tsx)（24）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 16 | `relativeTime › 返回值` | `刚刚` |  |
| 17 | `relativeTime › 返回值` | `${minutes} 分钟前` |  |
| 18 | `relativeTime › 返回值` | `${Math.floor(minutes / 60)} 小时前` |  |
| 21 | `relativeTime › 返回值` | `${date.getMonth() + 1}月${date.getDate()}日 ${time}` |  |
| 21 | `relativeTime › 返回值` | `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日` |  |
| 40 | `DynamicText › <button>` | `收起` |  |
| 40 | `DynamicText › <button>` | `展开` |  |
| 49 | `DynamicMedia › label` | `在 B 站查看 ${item.name} 的${DYNAMIC_KIND_LABELS[item.kind]}` | 14 / 8 |
| 56 | `DynamicMedia › 属性 aria-label` | `打开 ${item.name} 的直播间` |  |
| 56 | `DynamicMedia › 属性 title` | `打开直播间` |  |
| 59 | `DynamicMedia › <small>` | `直播推荐` |  |
| 66 | `DynamicMedia › 属性 aria-label` | `${label}（${item.images.length} 张图）` |  |
| 67 | `DynamicMedia › 属性 aria-label` | `查看第 ${index + 1} 张图片` |  |
| 67 | `DynamicMedia › 属性 title` | `查看大图` |  |
| 80 | `DynamicBody › <p>` | `正文没有读到，可在 B 站查看` |  |
| 105 | `DynamicCard › <small>` | `转发` |  |
| 105 | `DynamicCard › <small>` | `置顶` |  |
| 107 | `DynamicCard › <i>` | `新` |  |
| 107 | `DynamicCard › 属性 title` | `新动态` |  |
| 112 | `DynamicCard › <p>` | `原动态已删除` |  |
| 112 | `DynamicCard › <p>` | `原动态无法显示` |  |
| 114 | `DynamicCard › <p>` | `暂不支持这类动态，可在 B 站查看` |  |
| 118 | `DynamicCard › <button>` | `进入直播间` |  |
| 119 | `DynamicCard › <a>` | `在 B 站打开` |  |

### [DynamicDetail.tsx](../src/renderer/src/DynamicDetail.tsx)（47）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 12 | `SORTS › label` | `最热` |  |
| 12 | `SORTS › label` | `最新` |  |
| 42 | `ReplyRow › <i>` | `置顶` |  |
| 46 | `ReplyRow › 属性 aria-label` | `查看第 ${index + 1} 张图片` |  |
| 46 | `ReplyRow › 属性 title` | `查看大图` |  |
| 53 | `ReplyRow › 属性 aria-label` | `取消点赞` |  |
| 53 | `ReplyRow › 属性 aria-label` | `点赞` |  |
| 53 | `ReplyRow › 属性 aria-label` | `，${reply.likes} 个赞` |  |
| 56 | `ReplyRow › <button>` | `回复` |  |
| 64 | `ReplySkeleton › 属性 aria-label` | `正在加载评论` |  |
| 169 | `DynamicDetail › toast()` | `点赞没有成功：${errorMessage(e)}` |  |
| 214 | `DynamicDetail › toast()` | `评论最多 ${MAX_REPLY_LENGTH} 字` |  |
| 223 | `DynamicDetail › toast()` | `回复已发布` |  |
| 223 | `DynamicDetail › toast()` | `评论已发布` |  |
| 242 | `DynamicDetail › toast()` | `发布没有成功：${errorMessage(e)}` |  |
| 265 | `DynamicDetail › toast()` | `评论最多 ${MAX_REPLY_LENGTH} 字` |  |
| 290 | `DynamicDetail › <span>` | `加载中…` |  |
| 291 | `DynamicDetail › <button>` | `更多回复` |  |
| 292 | `DynamicDetail › <button>` | `共 {reply.replies} 条回复，展开` | 11 / 8 |
| 293 | `DynamicDetail › <button>` | `收起` |  |
| 298 | `DynamicDetail › 属性 aria-label` | `动态详情` |  |
| 300 | `DynamicDetail › <button>` | `返回` |  |
| 300 | `DynamicDetail › 属性 title` | `返回动态（Esc）` |  |
| 301 | `DynamicDetail › <strong>` | `动态详情` |  |
| 302 | `DynamicDetail › 属性 aria-label` | `关闭` |  |
| 302 | `DynamicDetail › 属性 title` | `关闭面板` |  |
| 307 | `DynamicDetail › <h4>` | `评论{total > 0 && <span>{compactCount(total)}</span>}` |  |
| 308 | `DynamicDetail › 属性 aria-label` | `评论排序` |  |
| 313 | `DynamicDetail › <p>` | `评论读取失败：{detailError}` |  |
| 320 | `DynamicDetail › <p>` | `还没有评论{uid ? '，来说第一句吧' : ''}` |  |
| 321 | `DynamicDetail › <button>` | `重试` |  |
| 323 | `DynamicDetail › <p>` | `加载中…` |  |
| 325 | `DynamicDetail › <p>` | `未登录只能看到前几条评论。[button]` |  |
| 325 | `DynamicDetail › <button>` | `登录查看全部 {compactCount(total)} 条` | 11 / 8 |
| 326 | `DynamicDetail › <p>` | `没有更多评论了` |  |
| 331 | `DynamicDetail › <span>` | `回复 <b>@{answer.name}</b>` |  |
| 332 | `DynamicDetail › 属性 aria-label` | `取消回复` |  |
| 332 | `DynamicDetail › 属性 title` | `取消回复（Esc）` |  |
| 334 | `DynamicDetail › 属性 aria-label` | `表情` |  |
| 334 | `DynamicDetail › 属性 title` | `表情` |  |
| 337 | `DynamicDetail › 属性 placeholder` | `回复 @${answer.name}` |  |
| 337 | `DynamicDetail › 属性 placeholder` | `发一条友善的评论` |  |
| 337 | `DynamicDetail › 属性 aria-label` | `回复 ${answer.name}` |  |
| 337 | `DynamicDetail › 属性 aria-label` | `写评论` |  |
| 339 | `DynamicDetail › 属性 title` | `发布（Ctrl+Enter）` |  |
| 340 | `DynamicDetail › <span>` | `发布` |  |
| 344 | `DynamicDetail › <button>` | `登录后发表评论` |  |

### [DynamicsFeed.tsx](../src/renderer/src/DynamicsFeed.tsx)（55）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 17 | `FILTERS › label` | `全部` |  |
| 17 | `FILTERS › label` | `视频` |  |
| 17 | `FILTERS › label` | `图文` |  |
| 17 | `FILTERS › label` | `转发` |  |
| 35 | `Skeleton › 属性 aria-label` | `正在加载动态` |  |
| 45 | `AuthorButton › notes` | `${author.unread} 条新动态` |  |
| 45 | `AuthorButton › notes` | `未关注` |  |
| 45 | `AuthorButton › notes` | `已关闭提醒` |  |
| 46 | `AuthorButton › title` | `${author.name} · 未关注` |  |
| 46 | `AuthorButton › title` | `${author.name} · 已关闭提醒` |  |
| 217 | `DynamicsFeed › setMessage()` | `又加载了 ${result.added} 条` |  |
| 217 | `DynamicsFeed › setMessage()` | `最多保留最近 300 条动态` |  |
| 217 | `DynamicsFeed › setMessage()` | `这几页没有收藏主播的动态，可以再试一次` |  |
| 217 | `DynamicsFeed › setMessage()` | `没有更早的动态了` |  |
| 220 | `DynamicsFeed › setError()` | `打开直播间失败：${errorMessage(e)}` |  |
| 227 | `DynamicsFeed › <h3>` | `收藏主播的动态` |  |
| 228 | `DynamicsFeed › <p>` | `收藏的主播发了新视频、图文或专栏，会在角落提醒你。` |  |
| 230 | `DynamicsFeed › <li>` | `用当前账号每 2 分钟查一次；自动查询不会点赞、评论或转发` |  |
| 231 | `DynamicsFeed › <li>` | `可以在这里点赞和评论，只在你点按钮时发出` |  |
| 232 | `DynamicsFeed › <li>` | `只包括你在 B 站关注了的主播` |  |
| 233 | `DynamicsFeed › <li>` | `转发默认不提醒，可在设置里调整` |  |
| 236 | `DynamicsFeed › <button>` | `正在开启…` |  |
| 236 | `DynamicsFeed › <button>` | `开启` |  |
| 237 | `DynamicsFeed › <button>` | `提醒设置` |  |
| 239 | `DynamicsFeed › <p>` | `开启后需要扫码登录。` |  |
| 242 | `DynamicsFeed › 属性 title` | `登录后查看动态` |  |
| 242 | `DynamicsFeed › 属性 detail` | `登录已失效，请重新登录。` |  |
| 242 | `DynamicsFeed › 属性 detail` | `动态来自你的 B 站关注，需要先登录。` |  |
| 243 | `DynamicsFeed › <button>` | `扫码登录` |  |
| 261 | `DynamicsFeed › <span>` | `B 站暂时限制了查询，{clock(state.pausedUntil)} 后重试` |  |
| 262 | `DynamicsFeed › <small>` | `正在检查…` |  |
| 262 | `DynamicsFeed › <small>` | `上次检查 ${clock(state.checkedAt)}` |  |
| 262 | `DynamicsFeed › <small>` | `正在读取收藏的主播…` |  |
| 262 | `DynamicsFeed › <small>` | `正在读取动态…` |  |
| 263 | `DynamicsFeed › 属性 aria-label` | `立即检查` |  |
| 263 | `DynamicsFeed › 属性 title` | `立即检查` |  |
| 265 | `DynamicsFeed › 属性 aria-label` | `提醒设置` |  |
| 265 | `DynamicsFeed › 属性 title` | `提醒设置` |  |
| 267 | `DynamicsFeed › 属性 aria-label` | `按主播筛选` |  |
| 271 | `DynamicsFeed › <p>` | `正在加载「${selected.name}」的动态…` |  |
| 272 | `DynamicsFeed › <>` | `你没有关注「{selected.name}」，不会收到提醒。<a>去关注</a>` |  |
| 273 | `DynamicsFeed › <p>` | `还不确定是否关注了「${selected.name}」` |  |
| 274 | `DynamicsFeed › <p>` | `已关闭「${selected.name}」的提醒，动态仍会显示在这里` |  |
| 274 | `DynamicsFeed › <p>` | `只看「${selected.name}」，再次点击头像取消` |  |
| 276 | `DynamicsFeed › 属性 aria-label` | `按类型筛选` |  |
| 287 | `DynamicsFeed › <span>` | `以上是新动态` |  |
| 292 | `DynamicsFeed › 属性 title` | `还没有收藏的主播` |  |
| 292 | `DynamicsFeed › 属性 detail` | `在「直播列表 → 我的收藏」里添加后，这里会显示他们的动态。` |  |
| 294 | `DynamicsFeed › 属性 title` | `收藏的主播都还没关注` |  |
| 294 | `DynamicsFeed › 属性 detail` | `动态来自你的 B 站关注，关注后才能看到。` |  |
| 295 | `DynamicsFeed › 属性 title` | `没有符合条件的动态` |  |
| 295 | `DynamicsFeed › 属性 title` | `暂时没有动态` |  |
| 296 | `DynamicsFeed › <button>` | `加载中…` |  |
| 296 | `DynamicsFeed › <button>` | `加载更早的动态` |  |
| 297 | `DynamicsFeed › <p>` | `最多保留最近 300 条动态` |  |

### [ReplyEmotePicker.tsx](../src/renderer/src/ReplyEmotePicker.tsx)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 129 | `ReplyEmotePicker › 属性 aria-label` | `评论表情` |  |
| 132 | `ReplyEmotePicker › <span>` | `最近使用` |  |
| 132 | `ReplyEmotePicker › <span>` | `表情` |  |
| 133 | `ReplyEmotePicker › 属性 aria-label` | `刷新表情` |  |
| 133 | `ReplyEmotePicker › 属性 title` | `刷新表情` |  |
| 134 | `ReplyEmotePicker › 属性 aria-label` | `关闭表情面板` |  |
| 134 | `ReplyEmotePicker › 属性 title` | `关闭（Esc）` |  |
| 136 | `ReplyEmotePicker › <button>` | `重试` |  |
| 137 | `ReplyEmotePicker › <p>` | `加载中…` |  |
| 137 | `ReplyEmotePicker › <p>` | `没有可用的表情。` |  |
| 138 | `ReplyEmotePicker › 属性 aria-label` | `表情包` |  |
| 146 | `ReplyEmotePicker › label` | `最近使用` |  |
| 156 | `ReplyEmotePicker › 属性 title` | `未解锁` |  |
| 161 | `ReplyEmotePicker › <p>` | `这一组是空的。` |  |
| 163 | `ReplyEmotePicker › <footer>` | `这位 UP 的充电表情，点击插入到评论` |  |
| 163 | `ReplyEmotePicker › <footer>` | `没能读取账号的表情面板，先显示默认表情` |  |
| 163 | `ReplyEmotePicker › <footer>` | `点击插入到评论，可以连续选` |  |

### [replyEmotes.ts](../src/renderer/src/replyEmotes.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 72 | `ReplyEmoteStore › new Error()` | `登录账号已变化，请重新打开` |  |

### [useDynamics.ts](../src/renderer/src/useDynamics.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 24 | `watch › console.warn()` | `[dynamics] 读取动态状态失败` |  |
| 49 | `useDynamics › label` | `查看` |  |

## 礼物、SC、预约与账本

### [DanmakuReservation.tsx](../src/renderer/src/DanmakuReservation.tsx)（18）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 19 | `DanmakuReservationButton › 属性 aria-label` | `预约弹幕` |  |
| 20 | `DanmakuReservationButton › 属性 title` | `主播发弹幕、开播、改标题或到点时自动发一条弹幕` | 23 / 16 |
| 20 | `DanmakuReservationButton › 属性 title` | `登录后可预约弹幕` |  |
| 21 | `DanmakuReservationButton › <span>` | `` 预约{waiting ? ` ${waiting}` : ''} `` |  |
| 45 | `DanmakuReservationPanel › problem` | `弹幕太长了（${length}/${maxLength}）` |  |
| 56 | `DanmakuReservationPanel › toast()` | `` 已预约 ${room.anchorName \|\| `直播间 ${room.roomId}`} 的弹幕：${describeTrigger(trigger)} `` |  |
| 65 | `DanmakuReservationPanel › 属性 title` | `预约弹幕` |  |
| 65 | `DanmakuReservationPanel › <span>` | `` {room.anchorName \|\| `直播间 ${room.roomId}`} · 房间 {room.roomId} `` |  |
| 67 | `DanmakuReservationPanel › <label>` | `弹幕内容 [textarea] <small>{length}/{maxLength}</small>` |  |
| 68 | `DanmakuReservationPanel › 属性 aria-label` | `预约弹幕内容` |  |
| 68 | `DanmakuReservationPanel › 属性 placeholder` | `到时会发送这一条` |  |
| 73 | `DanmakuReservationPanel › <li>` | `触发后再查询一次确认，然后直接发送这一条（不像 SC 那样倒计时），只发一次，失败不重试。` |  |
| 74 | `DanmakuReservationPanel › <li>` | `和手动发送共用发送间隔：如果你刚发过弹幕，会等间隔过去再发。` |  |
| 75 | `DanmakuReservationPanel › <li>` | `需要保持应用运行。退出、刷新界面或切换账号都会取消预约。` |  |
| 78 | `DanmakuReservationPanel › <p>` | `最多同时保留 {MAX_ACTIVE_DANMAKU_RESERVATIONS} 个弹幕预约，请先取消一个。` |  |
| 81 | `DanmakuReservationPanel › <button>` | `取消` |  |
| 82 | `DanmakuReservationPanel › <button>` | `设置中…` |  |
| 82 | `DanmakuReservationPanel › <button>` | `确认预约` |  |

### [GiftTicker.tsx](../src/renderer/src/GiftTicker.tsx)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 99 | `GiftTicker › <span>` | `赠送了 <b>{line.gift}</b> <span>×{line.num}</span>` |  |

### [giftTickerLines.ts](../src/renderer/src/giftTickerLines.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 36 | `tickerLine › name` | `匿名观众` |  |

### [LedgerPanel.tsx](../src/renderer/src/LedgerPanel.tsx)（79）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `STATUS_LABEL › paid` | `已支出` |  |
| 15 | `STATUS_LABEL › unknown` | `待核实` |  |
| 15 | `STATUS_LABEL › none` | `未扣费` |  |
| 19 | `monthLabel › 返回值` | `${key.slice(0, 4)} 年 ${Number(key.slice(5))} 月` |  |
| 32 | `TotalCard › <small>` | `` {totals.paidCount} 笔{totals.bagValueGold ? ` · 背包 ¥${yuan(totals.bagValueGold)}` : ''} `` |  |
| 45 | `Detail › act()` | `保存失败` |  |
| 49 | `Detail › toast()` | `订单号已复制` |  |
| 49 | `Detail › toast()` | `复制失败：${errorMessage(err)}` |  |
| 53 | `Detail › <span>` | `醒目留言<b>¥{yuan(entry.totalGold)}</b>` |  |
| 57 | `Detail › <dt>` | `时间` |  |
| 58 | `Detail › <dt>` | `收件主播` |  |
| 58 | `Detail › <dd>` | `{entry.anchorName \|\| '主播'}（UID {entry.anchorUid}）· 房间 {entry.roomId}` |  |
| 59 | `Detail › <dt>` | `付款账号` |  |
| 60 | `Detail › <dt>` | `订单号` |  |
| 61 | `Detail › 属性 aria-label` | `复制订单号` |  |
| 61 | `Detail › 属性 title` | `复制订单号` |  |
| 62 | `Detail › <dt>` | `余额` |  |
| 63 | `Detail › <dd>` | `未刷新` |  |
| 64 | `Detail › <dt>` | `背包礼物价值` |  |
| 64 | `Detail › <dd>` | `¥{yuan(entry.bagValueGold)}（不扣电池，不计入支出）` |  |
| 65 | `Detail › <dt>` | `结果` |  |
| 67 | `Detail › 属性 aria-label` | `核实结果` |  |
| 68 | `Detail › <span>` | `到 B 站核实后：` |  |
| 70 | `Detail › <button>` | `撤销核实` |  |
| 72 | `Detail › <button>` | `已扣费` |  |
| 73 | `Detail › <button>` | `未扣费` |  |
| 77 | `Detail › 属性 placeholder` | `备注（只保存在本机）` |  |
| 77 | `Detail › 属性 aria-label` | `备注` |  |
| 79 | `Detail › <button>` | `保存备注` |  |
| 139 | `LedgerPanel › toast()` | `已导出 ${view.filtered.length} 条记录：${path}` |  |
| 141 | `LedgerPanel › toast()` | `导出失败：${errorMessage(err)}` |  |
| 144 | `LedgerPanel › 属性 title` | `消费账本` |  |
| 145 | `LedgerPanel › 属性 subtitle` | `在本应用里的赠送和 SC，只保存在本机` |  |
| 146 | `LedgerPanel › <p>` | `读取账本失败：{readError}` |  |
| 146 | `LedgerPanel › <button>` | `重新读取` |  |
| 147 | `LedgerPanel › <p>` | `正在读取…` |  |
| 148 | `LedgerPanel › <p>` | `记账已关闭，新的付款不会记录。` |  |
| 150 | `LedgerPanel › 属性 label` | `今日` |  |
| 151 | `LedgerPanel › 属性 label` | `本月` |  |
| 153 | `LedgerPanel › 属性 label` | `全部` |  |
| 156 | `LedgerPanel › <span>` | `待核实` |  |
| 156 | `LedgerPanel › <small>` | `{view.all.unknownCount} 笔，点此查看` |  |
| 161 | `LedgerPanel › 属性 aria-label` | `按月份筛选` |  |
| 162 | `LedgerPanel › <option>` | `全部月份` |  |
| 165 | `LedgerPanel › 属性 aria-label` | `按账号筛选` |  |
| 167 | `LedgerPanel › <option>` | `全部账号` |  |
| 170 | `LedgerPanel › 属性 aria-label` | `按主播筛选` |  |
| 171 | `LedgerPanel › <option>` | `全部主播` |  |
| 174 | `LedgerPanel › 属性 aria-label` | `按类型筛选` |  |
| 175 | `LedgerPanel › <option>` | `全部类型` |  |
| 178 | `LedgerPanel › 属性 aria-label` | `按状态筛选` |  |
| 179 | `LedgerPanel › <option>` | `全部状态` |  |
| 182 | `LedgerPanel › <button>` | `清除筛选` |  |
| 185 | `LedgerPanel › <p>` | `` {view.filtered.length} 笔 · 支出 ¥{yuan(view.totals.paidGold)} {view.totals.unknownCount > 0 && ` · 待核实 ¥${yuan(view.totals.unknownGold)}`} {view.totals.bagValueGold > 0 && ` · 背包 ¥${yuan(view.totals.bagValueGold)}`} `` |  |
| 191 | `LedgerPanel › 属性 aria-label` | `按主播合计` |  |
| 199 | `LedgerPanel › <p>` | `还没有记录。以后在本应用里赠送礼物或发送 SC，结果会自动记在这里。` | 34 / 30 |
| 200 | `LedgerPanel › <p>` | `没有符合筛选条件的记录。` |  |
| 213 | `LedgerPanel › <small>` | ` · 预约` |  |
| 213 | `LedgerPanel › <small>` | ` · 有备注` |  |
| 215 | `LedgerPanel › <span>` | `背包` |  |
| 224 | `LedgerPanel › <button>` | `显示更多（还有 {view.filtered.length - shown.length} 条）` | 13 / 8 |
| 228 | `LedgerPanel › <label>` | `[input] 记录新的付款` |  |
| 230 | `LedgerPanel › act()` | `保存失败` |  |
| 237 | `LedgerPanel › act()` | `保存失败` |  |
| 238 | `LedgerPanel › toast()` | `已设置月度提醒线 ¥${yuan(reminderGold)}` |  |
| 238 | `LedgerPanel › toast()` | `已关闭月度提醒` |  |
| 242 | `LedgerPanel › <label>` | `月度提醒线 ¥ [input]` |  |
| 243 | `LedgerPanel › 属性 placeholder` | `不提醒` |  |
| 243 | `LedgerPanel › 属性 aria-label` | `月度提醒线（元）` |  |
| 246 | `LedgerPanel › <button>` | `保存` |  |
| 248 | `LedgerPanel › <p>` | `本月支出达到提醒线时，确认付款页会显示提示，不会阻止付款。` |  |
| 250 | `LedgerPanel › <button>` | `导出 CSV{filtering ? '（当前筛选）' : ''}` |  |
| 253 | `LedgerPanel › <span>` | `清空全部 {entries.length} 条记录，不能撤销？ [button] [button]` |  |
| 253 | `LedgerPanel › 属性 aria-label` | `确认清空` |  |
| 255 | `LedgerPanel › <button>` | `取消` |  |
| 256 | `LedgerPanel › <button>` | `确认清空` |  |
| 257 | `LedgerPanel › act()` | `清空失败` |  |
| 259 | `LedgerPanel › <button>` | `清空账本` |  |
| 262 | `LedgerPanel › <p>` | `只记录本应用发出的付款，不含网页端或手机上的消费；以 B 站记录为准。` | 35 / 30 |

### [LotteryBadges.tsx](../src/renderer/src/LotteryBadges.tsx)（19）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 64 | `Badge › toast()` | `无法打开浏览器：${errorMessage(err)}` |  |
| 86 | `Badge › kindName` | `天选时刻` |  |
| 86 | `Badge › kindName` | `人气红包` |  |
| 93 | `Badge › <span>` | `当前有一个新的抽奖可以参与` |  |
| 96 | `Badge › 属性 aria-label` | `${lottery.title}，剩余 ${countdown}，在 B 站打开` |  |
| 97 | `Badge › 属性 title` | `条件：${lottery.requirement}` |  |
| 97 | `Badge › 属性 title` | `点击在 B 站直播间参与` |  |
| 101 | `Badge › 属性 aria-label` | `查看${lottery.title}详情` |  |
| 102 | `Badge › 属性 title` | `查看抽奖详情` |  |
| 104 | `Badge › 属性 aria-label` | `抽奖详情` |  |
| 107 | `Badge › <strong>` | `奖品见 B 站页面` |  |
| 107 | `Badge › <strong>` | `直播间红包` |  |
| 109 | `Badge › <dt>` | `剩余时间` |  |
| 109 | `Badge › <dt>` | `状态` |  |
| 109 | `Badge › <dd>` | `已结束` |  |
| 110 | `Badge › <dt>` | `参与条件` |  |
| 112 | `Badge › <dd>` | `以 B 站页面为准` |  |
| 114 | `Badge › <button>` | `去 B 站参与` |  |
| 115 | `Badge › <p>` | `参与和开奖都在 B 站完成，这里只提醒。` |  |

### [paymentLock.tsx](../src/renderer/src/paymentLock.tsx)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 54 | `PaymentLockProvider › toast()` | `读取付款设置失败：${errorMessage(err)}` |  |
| 119 | `PaymentUnlockDialog › new Error()` | `付款功能刚刚被关闭，没有启用，请重试` |  |
| 136 | `PaymentUnlockDialog › <button>` | `取消` |  |
| 137 | `PaymentUnlockDialog › <button>` | `正在启用…` |  |

### [ReservationTrigger.tsx](../src/renderer/src/ReservationTrigger.tsx)（25）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 39 | `useReservationTrigger › 属性 aria-label` | `触发方式` |  |
| 40 | `useReservationTrigger › <button>` | `开播时` |  |
| 41 | `useReservationTrigger › <button>` | `改标题时` |  |
| 42 | `useReservationTrigger › <button>` | `主播发弹幕时` |  |
| 43 | `useReservationTrigger › <button>` | `定时` |  |
| 45 | `useReservationTrigger › <p>` | `主播正在直播，「开播时」不可用；改标题仍可检测。` |  |
| 48 | `useReservationTrigger › <p>` | `当前标题：<b>{currentTitle \|\| '（空）'}</b>。标题变成别的就触发。` |  |
| 49 | `useReservationTrigger › <label>` | `新标题包含（可选，最多 {MAX_TITLE_KEYWORDS} 个，用逗号或空格分隔） [input]` |  |
| 50 | `useReservationTrigger › 属性 aria-label` | `新标题包含` |  |
| 50 | `useReservationTrigger › 属性 placeholder` | `留空：任何改动都触发` |  |
| 52 | `useReservationTrigger › <label>` | `[input] 开播也算（改标题和开播，先到先发）` |  |
| 58 | `useReservationTrigger › <label>` | `开播后延迟（秒）` |  |
| 58 | `useReservationTrigger › <label>` | `检测到后延迟（秒）` |  |
| 59 | `useReservationTrigger › 属性 aria-label` | `开播后延迟（秒）` |  |
| 59 | `useReservationTrigger › 属性 aria-label` | `检测到后延迟（秒）` |  |
| 62 | `useReservationTrigger › <label>` | `有效期 [select]` |  |
| 63 | `useReservationTrigger › 属性 aria-label` | `预约有效期` |  |
| 64 | `useReservationTrigger › <option>` | `{hours} 小时` |  |
| 67 | `useReservationTrigger › <label>` | `备用检测间隔（秒） [input]` |  |
| 68 | `useReservationTrigger › 属性 aria-label` | `备用检测间隔（秒）` |  |
| 72 | `useReservationTrigger › <p>` | `仅实时收到主播 UID 对应的普通弹幕时触发一次；历史记录、昵称相同或掉线期间的发言不会补触发。` | 48 / 30 |
| 72 | `useReservationTrigger › <p>` | `预约期间在后台保持这个直播间的实时连接，{kind === 'live' ? '开播' : '改标题和开播'}推送通常 1–2 秒内到达；另按上面的间隔查询一次作为备用。检测到后会再查询一次确认。` | 65 / 30 |
| 74 | `useReservationTrigger › <label>` | `发送时间 [input]` |  |
| 75 | `useReservationTrigger › 属性 aria-label` | `发送时间` |  |
| 77 | `useReservationTrigger › <label>` | `[input]仅在主播直播中才发送` |  |

### [RevenueButtons.tsx](../src/renderer/src/RevenueButtons.tsx)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 4 | `LOCKED_TITLE` | `付款功能未启用，点击了解并启用` |  |
| 19 | `RevenueButtons › <button>` | `{locked ? <LockKeyhole size={14} aria-hidden/> : <Gift size={14} aria-hidden/>}赠送礼物` |  |
| 20 | `RevenueButtons › 属性 title` | `登录后可赠送礼物` |  |
| 24 | `RevenueButtons › <button>` | `{locked ? <LockKeyhole size={14} aria-hidden/> : <Zap size={14} aria-hidden/>}发送 SC` |  |
| 25 | `RevenueButtons › 属性 title` | `登录后可发送 SC` |  |

### [revenueCatalog.ts](../src/renderer/src/revenueCatalog.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 40 | `RevenueCatalogCache › reason` | `赠送后资格待刷新` |  |

### [RevenueDialog.tsx](../src/renderer/src/RevenueDialog.tsx)（126）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `duration › 返回值` | `${seconds} 秒` |  |
| 16 | `duration › 返回值` | `${seconds / 60} 分钟` |  |
| 16 | `duration › 返回值` | `${seconds / 3600} 小时` |  |
| 18 | `DEFAULT_GOLD_TABS › name` | `礼物` |  |
| 22 | `OFFLINE_SC_WARNING` | `主播未开播。实测此时可以发送 SC，但仍由 B 站服务器判定，可能被拒绝，主播也可能看不到。` |  |
| 68 | `RevenueDialog › title` | `赠送结果` |  |
| 68 | `RevenueDialog › title` | `确认赠送` |  |
| 68 | `RevenueDialog › title` | `预约 SC` |  |
| 68 | `RevenueDialog › title` | `发送醒目留言 SC` |  |
| 68 | `RevenueDialog › title` | `赠送礼物` |  |
| 158 | `RevenueDialog › setGuardNotice()` | `已在浏览器打开这个直播间，可在那里的礼物栏开通大航海。` |  |
| 158 | `RevenueDialog › setGuardNotice()` | `已在浏览器打开这个直播间，可在 B 站查看并操作该礼物。` |  |
| 160 | `RevenueDialog › setError()` | `无法打开浏览器：${message(error)}` |  |
| 186 | `RevenueDialog › error` | `请输入电池数量（整数）` |  |
| 203 | `RevenueDialog › refreshNotice` | `没能再次确认（${refreshFailure}），这是上次读取的结果。切到别的页再回来，或重新打开面板，会再读一次。` |  |
| 204 | `RevenueDialog › refreshNotice` | `后台更新失败，正在显示上次内容：${refreshFailure}。请刷新后核实。` |  |
| 262 | `RevenueDialog › result.superChatEligibilityError` | `SC 资格刷新失败，请手动刷新；赠送结果仍以上方订单状态为准` |  |
| 269 | `RevenueDialog › message` | `${message(err)}。若请求已发出，请先核实 B 站余额和订单，勿直接重复付款` |  |
| 286 | `RevenueDialog › superChatEligibilityError` | `资格查询失败：${message(err)}。请稍后刷新，订单状态保持不变。` |  |
| 307 | `RevenueDialog › <p>` | `订单号：<code>{receipt.orderId}</code>` |  |
| 309 | `RevenueDialog › <p>` | `最新余额：{formatGold(receipt.wallet.gold)}` |  |
| 310 | `RevenueDialog › <p>` | `此背包礼物剩余 {receipt.bagRemaining} 个` |  |
| 311 | `RevenueDialog › <p>` | `本次打开应用以来已确认支出：¥{yuan(receipt.sessionSpentGold)}` |  |
| 312 | `RevenueDialog › <p>` | `另有 ¥{yuan(receipt.unsettledGold)} 的赠送结果待核实。` |  |
| 313 | `RevenueDialog › <p>` | `账本：本月已支出 ¥{yuan(receipt.ledger.spentGold)}` |  |
| 318 | `RevenueDialog › <button>` | `刷新 SC 资格` |  |
| 318 | `RevenueDialog › 属性 aria-label` | `刷新 SC 资格` |  |
| 320 | `RevenueDialog › <p>` | `可在 B 站直播间与消费记录中核实结果。` |  |
| 325 | `RevenueDialog › <dt>` | `付款账号 UID` |  |
| 326 | `RevenueDialog › <dt>` | `收件主播` |  |
| 326 | `RevenueDialog › <b>` | `主播` |  |
| 327 | `RevenueDialog › <dt>` | `直播间` |  |
| 328 | `RevenueDialog › <dt>` | `赠送内容` |  |
| 329 | `RevenueDialog › <dt>` | `单价` |  |
| 329 | `RevenueDialog › <dd>` | `使用背包礼物` |  |
| 330 | `RevenueDialog › <dt>` | `扣除余额` |  |
| 331 | `RevenueDialog › <dt>` | `当前余额` |  |
| 332 | `RevenueDialog › <dt>` | `预计剩余` |  |
| 333 | `RevenueDialog › <dt>` | `背包数量` |  |
| 333 | `RevenueDialog › <dd>` | `{quote.bagRemaining} → {(quote.bagRemaining ?? 0) - quote.quantity} 个` |  |
| 334 | `RevenueDialog › <dt>` | `本次已确认支出` |  |
| 335 | `RevenueDialog › <dt>` | `另有待核实支出` |  |
| 336 | `RevenueDialog › <dt>` | `本月已支出` |  |
| 336 | `RevenueDialog › <dd>` | `¥{yuan(quote.ledger.spentGold)}（账本）` |  |
| 344 | `RevenueDialog › <p>` | `付款后本月支出将达到 ¥{yuan(quote.ledger.spentGold + quote.totalGold)}， 已到你在账本设的提醒线 ¥{yuan(quote.ledger.reminderGold)}。这只是提醒，不影响付款。` | 44 / 30 |
| 347 | `RevenueDialog › <p>` | `将消耗背包里的礼物，不扣电池余额。` |  |
| 348 | `RevenueDialog › <p>` | `确认后将直接扣除电池余额，无需支付密码。` |  |
| 349 | `RevenueDialog › <p>` | `主播当前未开播，能否赠送由 B 站服务器决定。` |  |
| 350 | `RevenueDialog › <label>` | `大额支付：输入人民币金额 {yuan(quote.totalGold)} 以确认 [input]` |  |
| 351 | `RevenueDialog › 属性 placeholder` | `请手动输入金额` |  |
| 353 | `RevenueDialog › <p>` | `确认已过期，请返回刷新。` |  |
| 353 | `RevenueDialog › <p>` | `请在 ${Math.max(0, Math.ceil((quote.expiresAt - now) / 1000))} 秒内确认。` |  |
| 357 | `RevenueDialog › 属性 aria-label` | `礼物分类` |  |
| 362 | `RevenueDialog › <button>` | `包裹` |  |
| 363 | `RevenueDialog › <button>` | `醒目留言 SC` |  |
| 365 | `RevenueDialog › <p>` | `加载中…` |  |
| 369 | `RevenueDialog › <span>` | `主播没有开启这项功能。礼物和包裹照常可以赠送。` |  |
| 374 | `RevenueDialog › 属性 aria-label` | `SC 价格档位` |  |
| 379 | `RevenueDialog › <label>` | `其他金额 [input] 电池` |  |
| 380 | `RevenueDialog › 属性 aria-label` | `自定义 SC 金额（电池）` |  |
| 381 | `RevenueDialog › 属性 placeholder` | `电池数量` |  |
| 381 | `RevenueDialog › 属性 placeholder` | `整十的电池数量` |  |
| 386 | `RevenueDialog › <small>` | `¥{yuan(custom.totalGold)} · 按 ¥{custom.tier.price} 档位发送：{duration(custom.tier.seconds)} · {custom.tier.maxLength} 字` |  |
| 387 | `RevenueDialog › <small>` | `实验性：不是整十电池，网页端不允许这样输入，服务器如何处理未知。` | 32 / 30 |
| 390 | `RevenueDialog › <p>` | `房间信息提示 SC 未开启；是否能发送仍以本次档位配置和服务器校验为准。` | 36 / 30 |
| 391 | `RevenueDialog › <p>` | `本次接口未提供任何 SC 档位。可能与房间能力、账号资格或服务状态有关，可刷新或在网页端核实。` | 47 / 30 |
| 392 | `RevenueDialog › <p>` | `本次接口未提供每日优惠档位，不能据此判断今日次数是否用完。` |  |
| 393 | `RevenueDialog › <p>` | `每日档位 ¥{item.price}：{superChatEligibilityLabel(item)}{item.eligibility?.reason ? ' · ' + item.eligibility.reason : ''}` |  |
| 394 | `RevenueDialog › <p>` | `本次查询失败，上方可能保留旧配置，请刷新后核实。` |  |
| 400 | `RevenueDialog › <div>` | `电池余额：{formatGold(balance)} [button]` |  |
| 401 | `RevenueDialog › 属性 aria-label` | `刷新余额` |  |
| 401 | `RevenueDialog › <button>` | `刷新中…` |  |
| 401 | `RevenueDialog › <button>` | `刷新` |  |
| 403 | `RevenueDialog › 属性 aria-label` | `包裹` |  |
| 403 | `RevenueDialog › 属性 aria-label` | `礼物` |  |
| 407 | `RevenueDialog › officialLabel` | `去 B 站开通` |  |
| 407 | `RevenueDialog › officialLabel` | `去 B 站操作` |  |
| 419 | `RevenueDialog › <small>` | `${item.availableQuantity ?? item.maxQuantity} 个` |  |
| 419 | `RevenueDialog › <small>` | `${item.unitGold / 100} 电池` |  |
| 420 | `RevenueDialog › <small>` | `{item.variants.length + 1} 款可选` |  |
| 426 | `RevenueDialog › <p>` | `包裹里暂无可赠送的礼物。` |  |
| 426 | `RevenueDialog › <p>` | `这一页暂无礼物。` |  |
| 428 | `RevenueDialog › 属性 aria-label` | `款式` |  |
| 435 | `RevenueDialog › <small>` | `${item.unitGold / 100} 电池` |  |
| 435 | `RevenueDialog › <small>` | `默认 · ${item.unitGold / 100} 电池` |  |
| 441 | `RevenueDialog › <span>` | ` · ${new Date(gift.expiresAt).toLocaleString()} 到期` |  |
| 443 | `RevenueDialog › <p>` | `B 站提示：{gift.warning}。可以尝试赠送，由服务器决定是否接受。` |  |
| 445 | `RevenueDialog › <label>` | `数量 [input]` |  |
| 450 | `RevenueDialog › <p>` | `最多 {gift.maxQuantity} 个` |  |
| 454 | `RevenueDialog › <p>` | `使用背包礼物：${validCount ? count : '—'} 个 · 不扣电池` |  |
| 455 | `RevenueDialog › <p>` | `本次扣除：${Number.isSafeInteger(totalGold) && totalGold >= 0 ? formatGold(totalGold) : '—'}` |  |
| 456 | `RevenueDialog › <p>` | `电池余额不足` |  |
| 462 | `RevenueDialog › <p>` | `正在刷新 SC 资格…` |  |
| 462 | `RevenueDialog › <p>` | `正在核对并提交，请勿关闭或重复付款…` |  |
| 462 | `RevenueDialog › <p>` | `正在核对赠送信息…` |  |
| 465 | `RevenueDialog › <span>` | `余额 <b>{balance / 100}</b> 电池<small>¥{yuan(balance)}</small>` |  |
| 466 | `RevenueDialog › <>` | `发送后剩余 <b>{(balance - totalGold) / 100}</b> 电池` |  |
| 466 | `RevenueDialog › <span>` | `余额不足` |  |
| 467 | `RevenueDialog › 属性 aria-label` | `刷新余额与 SC 资格` |  |
| 467 | `RevenueDialog › <button>` | `刷新中…` |  |
| 467 | `RevenueDialog › <button>` | `刷新` |  |
| 470 | `RevenueDialog › <button>` | `取消` |  |
| 471 | `RevenueDialog › <button>` | `预约` |  |
| 471 | `RevenueDialog › 属性 title` | `预约只支持固定档位，自定义金额请直接发送` | 20 / 16 |
| 471 | `RevenueDialog › 属性 title` | `开播时或在指定时间自动发送这条 SC` | 18 / 16 |
| 474 | `RevenueDialog › <button>` | `核对中…` |  |
| 474 | `RevenueDialog › <>` | `下一步：核对订单<small>{totalGold / 100} 电池 · ¥{yuan(totalGold)}</small>` |  |
| 474 | `RevenueDialog › <button>` | `请检查自定义金额` |  |
| 474 | `RevenueDialog › <button>` | `请选择价格档位` |  |
| 477 | `RevenueDialog › <button>` | `关闭` |  |
| 477 | `RevenueDialog › <button>` | `取消` |  |
| 479 | `RevenueDialog › <button>` | `返回修改` |  |
| 481 | `RevenueDialog › <button>` | `处理中…` |  |
| 481 | `RevenueDialog › <button>` | `确认使用背包礼物` |  |
| 481 | `RevenueDialog › <button>` | `确认支付 ¥${yuan(quote.totalGold)}` |  |
| 484 | `RevenueDialog › <button>` | `重新加载` |  |
| 486 | `RevenueDialog › <button>` | `核对中…` |  |
| 486 | `RevenueDialog › <button>` | `下一步：核对赠送信息` | 10 / 8 |
| 517 | `SuperChatComposer › 属性 aria-label` | `留言内容` |  |
| 518 | `SuperChatComposer › 属性 placeholder` | `输入留言内容，传递你的心意吧` |  |
| 518 | `SuperChatComposer › 属性 placeholder` | `先在下方选择价格档位` |  |
| 530 | `SuperChatTierButton › <small>` | `{duration(tier.seconds)} · {tier.maxLength} 字` |  |
| 541 | `SuperChatEligibility › <p>` | `当前 SC 资格尚未确认，可点击刷新重新查询。` |  |
| 542 | `SuperChatEligibility › <p>` | `本次所选的 ¥{selectedTier.price} SC 档位当前未提供，可刷新重新查询。` |  |
| 546 | `SuperChatEligibility › <strong>` | `¥2 SC 今日资格` |  |
| 546 | `SuperChatEligibility › <strong>` | `¥${item.price} SC 资格` |  |

### [RevenuePanel.tsx](../src/renderer/src/RevenuePanel.tsx)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 22 | `RevenuePanel › useState()` | `发送醒目留言 SC` |  |
| 22 | `RevenuePanel › useState()` | `赠送礼物` |  |
| 27 | `RevenuePanel › <small>` | `赠送对象` |  |
| 27 | `RevenuePanel › <b>` | `主播 UID ${props.room.anchorUid}` |  |
| 27 | `RevenuePanel › <small>` | `房间 {props.room.roomId}` |  |
| 29 | `RevenuePanel › <p>` | `正在准备面板…` |  |

### [ScReservationCenter.tsx](../src/renderer/src/ScReservationCenter.tsx)（40）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 11 | `PHASE_LABEL › waiting` | `等待中` |  |
| 11 | `PHASE_LABEL › checking` | `核对中` |  |
| 11 | `PHASE_LABEL › countdown` | `即将发送` |  |
| 11 | `PHASE_LABEL › sending` | `提交中` |  |
| 11 | `PHASE_LABEL › sent` | `已发送` |  |
| 11 | `PHASE_LABEL › pending` | `待派发` |  |
| 12 | `PHASE_LABEL › unknown` | `结果待核实` |  |
| 12 | `PHASE_LABEL › failed` | `未发送` |  |
| 12 | `PHASE_LABEL › cancelled` | `已取消` |  |
| 12 | `PHASE_LABEL › expired` | `已过期` |  |
| 20 | `remaining › 返回值` | `${h} 小时 ${m} 分` |  |
| 20 | `remaining › 返回值` | `${m} 分 ${s} 秒` |  |
| 20 | `remaining › 返回值` | `${s} 秒` |  |
| 23 | `kindLabel › 返回值` | `¥${item.price} 预约 SC` |  |
| 23 | `kindLabel › 返回值` | `预约弹幕` |  |
| 29 | `statusText › what` | `主播发送弹幕` |  |
| 29 | `statusText › what` | `开播` |  |
| 29 | `statusText › what` | `改标题${trigger.orLive ? '或开播' : ''}` |  |
| 31 | `statusText › base` | `将于 ${clock(trigger.at)} 发送，还有 ${remaining(trigger.at - now)}` |  |
| 32 | `statusText › base` | `` 等待${what} · ${item.watch === 'connected' ? '实时连接已连上' : '实时连接中'}${trigger.kind === 'anchor' ? ' · 仅实时发言' : ` · 每 ${trigger.pollSeconds} 秒备用检测`} · 有效至 ${clock(item.expiresAt)} `` |  |
| 36 | `statusText › 返回值` | `${item.message ?? '已检测到变化'}，${seconds(item.fireAt - now)} 秒后复核` |  |
| 36 | `statusText › 返回值` | `正在核对` |  |
| 37 | `statusText › 返回值` | `${seconds((item.fireAt ?? now) - now)} 秒后付款` |  |
| 38 | `statusText › 返回值` | `正在提交订单，请勿重复付款…` |  |
| 38 | `statusText › 返回值` | `正在发送弹幕…` |  |
| 39 | `statusText › 返回值` | `（订单号 ${item.orderId}）` |  |
| 77 | ⚙ `ScReservationCenter › .startsWith() 比较` | `已手动取消` |  |
| 96 | `ScReservationCenter › toast()` | `取消预约失败：${errorMessage(err)}` |  |
| 104 | `ScReservationCenter › 属性 aria-label` | `预约：${active.length} 个进行中` |  |
| 104 | `ScReservationCenter › 属性 title` | `预约的弹幕和 SC` |  |
| 105 | `ScReservationCenter › <span>` | `预约 {active.length}` |  |
| 107 | `ScReservationCenter › 属性 aria-label` | `预约列表` |  |
| 108 | `ScReservationCenter › <strong>` | `预约` |  |
| 108 | `ScReservationCenter › <span>` | `弹幕和 SC · 保持应用运行时有效` |  |
| 113 | `ScReservationCenter › <span>` | `弹幕` |  |
| 116 | `ScReservationCenter › <button>` | `取消预约` |  |
| 117 | `ScReservationCenter › 属性 aria-label` | `移除这条记录` |  |
| 129 | `ScReservationCenter › <>` | `正在提交 <b>{item.anchorName}</b> 的 ¥{item.price} 预约 SC…` |  |
| 130 | `ScReservationCenter › <>` | `<b>{seconds((item.fireAt ?? now) - now)}</b> 秒后向 <b>{item.anchorName}</b> 发送 ¥{item.price} 预约 SC` |  |
| 131 | `ScReservationCenter › <button>` | `取消发送` |  |

### [ScReservationSetup.tsx](../src/renderer/src/ScReservationSetup.tsx)（18）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 53 | `ScReservationSetup › toast()` | `` 已预约 ${room.anchorName \|\| `直播间 ${room.roomId}`} 的 ¥${tier.price} SC：${describeTrigger(trigger)} `` |  |
| 73 | `ScReservationSetup › <dt>` | `收件主播` |  |
| 73 | `ScReservationSetup › <b>` | `主播` |  |
| 74 | `ScReservationSetup › <dt>` | `直播间` |  |
| 75 | `ScReservationSetup › <dt>` | `预约金额` |  |
| 76 | `ScReservationSetup › <dt>` | `当前余额` |  |
| 77 | `ScReservationSetup › <dt>` | `其他 SC 预约` |  |
| 77 | `ScReservationSetup › <dd>` | `{active.length} 个，共 ¥{yuan(otherGold)}` |  |
| 80 | `ScReservationSetup › <li>` | `触发后先重新核对直播间、档位、资格和余额，再倒计时 {SC_RESERVATION_COUNTDOWN_MS / 1000} 秒才付款，期间可以取消。` |  |
| 81 | `ScReservationSetup › <li>` | `只发送一次；失败或结果不确定都不会重试。` |  |
| 82 | `ScReservationSetup › <li>` | `需要保持应用运行。退出、刷新界面或切换账号都会取消预约，重启后不会补发。` |  |
| 84 | `ScReservationSetup › <label>` | `输入金额 {yuan(totalGold)} 以确认预约 [input]` |  |
| 85 | `ScReservationSetup › 属性 aria-label` | `输入金额以确认预约` |  |
| 85 | `ScReservationSetup › 属性 placeholder` | `请手动输入金额` |  |
| 88 | `ScReservationSetup › <p>` | `最多同时保留 {MAX_ACTIVE_SC_RESERVATIONS} 个 SC 预约，请先取消一个。` |  |
| 91 | `ScReservationSetup › <button>` | `返回修改` |  |
| 93 | `ScReservationSetup › <button>` | `设置中…` |  |
| 93 | `ScReservationSetup › <button>` | `确认预约 ¥${tier.price}` |  |

### [SessionRankPanel.tsx](../src/renderer/src/SessionRankPanel.tsx)（13）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 8 | `TABS › label` | `在线榜` |  |
| 8 | `TABS › label` | `今日贡献` |  |
| 8 | `TABS › label` | `本机累计` |  |
| 67 | `SessionRankPanel › 属性 aria-label` | `排行榜` |  |
| 69 | `SessionRankPanel › 属性 aria-label` | `刷新榜单` |  |
| 69 | `SessionRankPanel › 属性 title` | `刷新` |  |
| 74 | `SessionRankPanel › <p>` | `` {local ? `从 ${time(local.startedAt)} 开始累计，合计 ¥${yuan(local.totalGold)}。` : '读取中…'}{local?.interrupted ? '期间断过线，可能不完整。' : ''}只计收到的付费礼物、SC 和大航海，背包礼物不计；打开房间之前和重启之前的不会算入，仅供参考，以官方榜为准。 `` | 58 / 30 |
| 76 | `SessionRankPanel › 属性 detail` | `礼物 ¥${yuan(entry.giftGold)} · SC ¥${yuan(entry.superChatGold)} · 大航海 ¥${yuan(entry.guardGold)}` |  |
| 77 | `SessionRankPanel › <p>` | `还没有收到付费消息。` |  |
| 80 | `SessionRankPanel › <p>` | `` {tab === 'online' ? `B 站在线榜${list?.count ? ` · 共 ${list.count.toLocaleString('zh-CN')} 人` : ''}。` : 'B 站当日贡献榜，按官方返回的名次排列。'}贡献值由 B 站计算，不等于消费金额。 `` |  |
| 82 | `SessionRankPanel › <p>` | `B 站没有返回这份榜单的内容。` |  |
| 83 | `SessionRankPanel › <p>` | `B 站只返回了前 {list.entries.length} 名。` |  |
| 84 | `SessionRankPanel › <p>` | `` 我的名次：第 {list.own.rank} 名{!list.scoresUnavailable && ` · ${list.own.score.toLocaleString('zh-CN')}`} `` |  |

### [SuperChatBoard.tsx](../src/renderer/src/SuperChatBoard.tsx)（11）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 13 | `HISTORY_SORTS › label` | `金额` |  |
| 13 | `HISTORY_SORTS › title` | `金额大的在前` |  |
| 13 | `HISTORY_SORTS › label` | `时间` |  |
| 13 | `HISTORY_SORTS › title` | `最新发送的在前` |  |
| 97 | `SuperChatBoard › 属性 aria-label` | `醒目留言` |  |
| 113 | `SuperChatBoard › 属性 aria-label` | `${formatCny(event.price)} ${event.uname} 的醒目留言` |  |
| 124 | `SuperChatBoard › <span>` | `暂无 SC` |  |
| 127 | `SuperChatBoard › <button>` | `历史<span>{history.length}</span>` |  |
| 127 | `SuperChatBoard › 属性 title` | `本次打开后结束或被删除的 SC` |  |
| 145 | `SuperChatBoard › <span>` | `排序` |  |
| 146 | `SuperChatBoard › 属性 label` | `历史 SC 排序` |  |

### [useLedger.ts](../src/renderer/src/useLedger.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 35 | `readLedger › Error()` | `读取期间账本更新过多，请重新读取` |  |

## 独轮车（自动发送）

### [AutoSendCenter.tsx](../src/renderer/src/AutoSendCenter.tsx)（16）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 42 | `AutoSendCenter › toast()` | `独轮车：${errorMessage(err)}` |  |
| 46 | `AutoSendCenter › 属性 aria-label` | `独轮车：${running} 个发送中，共 ${active.length} 个` |  |
| 46 | `AutoSendCenter › 属性 title` | `正在运行的独轮车` |  |
| 47 | `AutoSendCenter › <span>` | `独轮车 {active.length}` |  |
| 49 | `AutoSendCenter › 属性 aria-label` | `独轮车任务` |  |
| 50 | `AutoSendCenter › <strong>` | `独轮车` |  |
| 50 | `AutoSendCenter › <span>` | `关闭窗口或房间时会停止` |  |
| 53 | `AutoSendCenter › 属性 title` | `转到这个直播间` |  |
| 55 | `AutoSendCenter › <small>` | `` {state.phase === 'paused' ? '已暂停' : '发送中'} · 已发 {state.sentCount}{state.totalCount ? ` / ${state.totalCount}` : ''} 条 `` |  |
| 57 | `AutoSendCenter › 属性 aria-label` | `暂停` |  |
| 57 | `AutoSendCenter › 属性 aria-label` | `继续` |  |
| 57 | `AutoSendCenter › 属性 title` | `暂停` |  |
| 57 | `AutoSendCenter › 属性 title` | `继续` |  |
| 60 | `AutoSendCenter › 属性 aria-label` | `停止` |  |
| 60 | `AutoSendCenter › 属性 title` | `停止` |  |
| 63 | `AutoSendCenter › <button>` | `全部停止` |  |

### [AutoSendControl.tsx](../src/renderer/src/AutoSendControl.tsx)（89）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `phaseLabel › running` | `运行中` |  |
| 15 | `phaseLabel › paused` | `已暂停` |  |
| 15 | `phaseLabel › stopped` | `已停止` |  |
| 15 | `phaseLabel › completed` | `已完成` |  |
| 16 | `progress › 返回值` | `已发送 ${state.sentCount} 条` |  |
| 16 | `progress › 返回值` | `${state.sentCount} / ${state.totalCount} 条` |  |
| 16 | `progress › 返回值` | ` · 被屏蔽 ${state.blockedCount}` |  |
| 51 | `AutoSendControl › 属性 aria-label` | `打开独轮车` |  |
| 52 | `AutoSendControl › <span>` | `独轮车` |  |
| 55 | `AutoSendControl › 属性 aria-label` | `暂停独轮车` |  |
| 55 | `AutoSendControl › 属性 aria-label` | `继续独轮车` |  |
| 58 | `AutoSendControl › 属性 aria-label` | `停止独轮车` |  |
| 60 | ⚙ `AutoSendControl › 比较` | `等待回复` |  |
| 60 | `AutoSendControl › <button>` | `取消回复` |  |
| 157 | `AutoSendDialog › validation` | `表情不可用，请重新选择` |  |
| 180 | `AutoSendDialog › 属性 label` | `独轮车` |  |
| 181 | `AutoSendDialog › <h2>` | `独轮车` |  |
| 182 | `AutoSendDialog › <p>` | `` 直播间 {roomId}{emoticonMode ? ' · 重复发送表情' : active ? ` · 本次每条上限 ${state.maxLength} 字` : ''} `` |  |
| 186 | `AutoSendDialog › <span>` | `正在发送…` |  |
| 186 | `AutoSendDialog › <span>` | `下一条约 ${Math.max(0, Math.ceil(((state.nextAt ?? now) - now) / 1000))} 秒后发送` |  |
| 187 | `AutoSendDialog › <p>` | `` 下一条{state.mode === 'split' ? `（第 ${state.nextIndex + 1} 段）` : ''}：{state.nextText} `` |  |
| 194 | `AutoSendDialog › 属性 label` | `独轮车发送方式` |  |
| 195 | `AutoSendDialog › label` | `重复文字` |  |
| 195 | `AutoSendDialog › label` | `拆分长文本` |  |
| 195 | `AutoSendDialog › label` | `重复表情` |  |
| 198 | `AutoSendDialog › <h3>` | `内容` |  |
| 200 | `AutoSendDialog › 属性 aria-label` | `选择独轮车表情` |  |
| 202 | `AutoSendDialog › <span>` | `选择表情` |  |
| 202 | `AutoSendDialog › <small>` | `点击更换` |  |
| 202 | `AutoSendDialog › <small>` | `房间、充电和账号表情` |  |
| 208 | `AutoSendDialog › 属性 aria-label` | `独轮车发送内容` |  |
| 209 | `AutoSendDialog › 属性 placeholder` | `粘贴需要逐段发送的长文本（最多 50,000 字符）` |  |
| 209 | `AutoSendDialog › 属性 placeholder` | `输入要重复发送的内容` |  |
| 211 | `AutoSendDialog › <span>` | `每条字数` |  |
| 212 | `AutoSendDialog › 属性 aria-label` | `独轮车每条字数` |  |
| 218 | `AutoSendDialog › <span>` | `字` |  |
| 220 | `AutoSendDialog › <p>` | `按你账号实际能发的字数填写，应用不会替你判断。超过时 B 站会拒绝，任务随即暂停。` | 41 / 30 |
| 225 | `AutoSendDialog › <h3>` | `节奏` |  |
| 227 | `AutoSendDialog › <span>` | `发送次数` |  |
| 228 | `AutoSendDialog › <label>` | `[input]持续发送` |  |
| 228 | `AutoSendDialog › 属性 aria-label` | `独轮车持续发送` |  |
| 229 | `AutoSendDialog › 属性 aria-label` | `独轮车发送次数` |  |
| 230 | `AutoSendDialog › <span>` | `次` |  |
| 233 | `AutoSendDialog › <span>` | `发送间隔` |  |
| 234 | `AutoSendDialog › 属性 label` | `独轮车间隔模式` |  |
| 234 | `AutoSendDialog › label` | `固定` |  |
| 234 | `AutoSendDialog › label` | `随机` |  |
| 235 | `AutoSendDialog › 属性 aria-label` | `独轮车最短间隔` |  |
| 236 | `AutoSendDialog › <span>` | `秒` |  |
| 237 | `AutoSendDialog › <span>` | `到` |  |
| 237 | `AutoSendDialog › 属性 aria-label` | `独轮车最长间隔` |  |
| 238 | `AutoSendDialog › <span>` | `秒` |  |
| 240 | `AutoSendDialog › 属性 aria-label` | `句子被屏蔽时自动跳过` |  |
| 241 | `AutoSendDialog › <span>` | `句子被屏蔽时自动跳过并继续<small>B 站提示含屏蔽词（只有你自己能看到）时不暂停，直接发下一句。连续 {MAX_BLOCKED_STREAK} 句都被屏蔽仍会暂停；其他发送失败也照常暂停。</small>` |  |
| 245 | `AutoSendDialog › <h3>` | `遇到这些情况时<small>每次触发一次；启动或手动继续后重新监听</small>` |  |
| 250 | `AutoSendDialog › anchor` | `主播发送弹幕` |  |
| 250 | `AutoSendDialog › title` | `标题改变` |  |
| 250 | `AutoSendDialog › live` | `主播开播` |  |
| 251 | `AutoSendDialog › 属性 label` | ` 条件动作` |  |
| 251 | `AutoSendDialog › label` | `暂停` |  |
| 251 | `AutoSendDialog › label` | `停止` |  |
| 252 | `AutoSendDialog › 属性 aria-label` | ` 条件回复` |  |
| 252 | `AutoSendDialog › 属性 placeholder` | `可选：触发后回复一次` |  |
| 258 | `AutoSendDialog › <p>` | `正在后台检查词库并规划发送内容…` |  |
| 260 | `AutoSendDialog › <summary>` | `过滤说明 · {currentPreview.plan.replacements} 处替换` |  |
| 261 | `AutoSendDialog › <p>` | `最多列出 12 项命中。停用会保存词典并重新预览，其他房间的独轮车会暂停；原始草稿保留。` | 44 / 30 |
| 263 | `AutoSendDialog › <small>` | `· 命中「{match.word}」 · {match.sources.map(source => RISK_SOURCE_LABELS[source]).join('、')}` |  |
| 264 | `AutoSendDialog › <button>` | `停用此词` |  |
| 264 | `AutoSendDialog › 属性 aria-label` | `停用过滤词 ${match.word}` |  |
| 267 | `AutoSendDialog › <summary>` | `已跳过 {skippedCount} 句：无法在当前上限内安全拆分` |  |
| 267 | `AutoSendDialog › <p>` | `这些句子不会发送；可提高字数上限或修改草稿后重新创建任务。仅展示前 12 句。` | 39 / 30 |
| 268 | `AutoSendDialog › <summary>` | `有 {state.blockedCount} 句被 B 站屏蔽，已跳过` |  |
| 268 | `AutoSendDialog › <p>` | `这些句子已提交，但只有你自己能看到；仅展示前 12 句。` |  |
| 269 | `AutoSendDialog › <summary>` | `当前任务后续预览` |  |
| 271 | `AutoSendDialog › <summary>` | `` 发送预览 · {draft.mode === 'split' ? `${chunks.length} 段` : `${draft.repeatCount \|\| '不限'} 次`}{!emoticonMode && ` · 每条最多 ${autoSendMaxLength(draft, config!.maxLength)} 字`} `` |  |
| 273 | `AutoSendDialog › <small>` | `另有 {chunks.length - 12} 段，将按顺序继续发送。` |  |
| 275 | `AutoSendDialog › <summary>` | `间隔至少 1.5 秒；发送失败或被拦截时自动暂停；关闭面板后任务继续` |  |
| 276 | `AutoSendDialog › <p>` | `间隔至少 1.5 秒，与手动弹幕和表情共用限速。随机区间每次重新取值，不能保证避开平台风控；发送失败或被拦截时自动暂停。` | 60 / 30 |
| 277 | `AutoSendDialog › <p>` | `选择表情不会立即发送。每次发送前检查可用性，资格变化或发送失败时暂停。` | 35 / 30 |
| 277 | `AutoSendDialog › <p>` | `长文本优先按句号、分句标点和完整词语切分，也参考助动词、连接词的前后边界；无法安全拆分就跳过整句，不强拆词语。断句保护不会免除风险过滤。` | 68 / 30 |
| 278 | `AutoSendDialog › <p>` | `关闭此面板后任务继续，房间输入区可随时暂停或停止。关闭房间、退出登录、刷新窗口或退出应用会停止，重启后不会自动发送。` | 58 / 30 |
| 280 | `AutoSendDialog › <p>` | `暂停或停止会取消尚未发出的请求；已经发出的本条请求可能仍会返回结果。` | 34 / 30 |
| 282 | `AutoSendDialog › <p>` | `当前不能发送弹幕` |  |
| 284 | `AutoSendDialog › <button>` | `关闭面板` |  |
| 286 | `AutoSendDialog › <button>` | `停止` |  |
| 287 | `AutoSendDialog › <button>` | `暂停` |  |
| 288 | `AutoSendDialog › <button>` | `重试当前条并继续` |  |
| 288 | `AutoSendDialog › <button>` | `继续` |  |
| 289 | `AutoSendDialog › <button>` | `开始发送` |  |

## 本地记录

### [HistoryManager.tsx](../src/renderer/src/HistoryManager.tsx)（27）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 42 | `HistoryManager › <h3>` | `已保存的直播间` |  |
| 42 | `HistoryManager › <small>` | `{rooms.length} 个 · {rooms.reduce((n,r)=>n+r.count,0).toLocaleString()} 条` |  |
| 42 | `HistoryManager › 属性 aria-label` | `刷新本地存储列表` |  |
| 43 | `HistoryManager › <p>` | `包括已关闭的直播间。` |  |
| 44 | `HistoryManager › 属性 aria-label` | `搜索已存储直播间` |  |
| 44 | `HistoryManager › 属性 placeholder` | `搜索主播或房间号` |  |
| 45 | `HistoryManager › <p>` | `加载中…` |  |
| 46 | `HistoryManager › <p>` | `没有匹配的直播间` |  |
| 46 | `HistoryManager › <p>` | `暂无已保存的记录` |  |
| 48 | `HistoryManager › 属性 title` | `直播间 ${room.roomId}` |  |
| 48 | `HistoryManager › <strong>` | `直播间 ${room.roomId}` |  |
| 48 | `HistoryManager › <small>` | `房间 {room.roomId} · {room.count.toLocaleString()} 条 · {bytes(room.contentBytes)}` |  |
| 48 | `HistoryManager › <small>` | `最后一条 {room.lastTs?new Date(room.lastTs).toLocaleString('zh-CN'):'未知'}` |  |
| 49 | `HistoryManager › 属性 aria-label` | `房间 ${room.roomId} 的保留期限` |  |
| 50 | `HistoryManager › <option>` | `` 跟随全局（{keepDays?`${keepDays} 天`:'全部保留'}） `` |  |
| 51 | `HistoryManager › <option>` | `最近 ${days} 天` |  |
| 51 | `HistoryManager › <option>` | `永久保留` |  |
| 53 | `HistoryManager › 属性 aria-label` | `清理房间 ${room.roomId} 的历史` |  |
| 53 | `HistoryManager › <button>` | `删除中…` |  |
| 53 | `HistoryManager › <button>` | `确认删除` |  |
| 53 | `HistoryManager › <button>` | `删除` |  |
| 55 | `HistoryManager › <button>` | `显示更多` |  |
| 56 | `HistoryManager › <span>` | `再点「确认删除」将清除房间 {confirm} 的全部记录。` |  |
| 56 | `HistoryManager › <button>` | `取消` |  |
| 57 | `HistoryManager › <span>` | `房间 {keepAsk.roomId} 早于 {keepAsk.days??keepDays} 天的记录会被删除，无法恢复。` |  |
| 57 | `HistoryManager › <button>` | `确认更改` |  |
| 57 | `HistoryManager › <button>` | `取消` |  |

### [historyMarks.ts](../src/renderer/src/historyMarks.ts)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 11 | `WEEKDAYS` | `周日` |  |
| 11 | `WEEKDAYS` | `周一` |  |
| 11 | `WEEKDAYS` | `周二` |  |
| 11 | `WEEKDAYS` | `周三` |  |
| 11 | `WEEKDAYS` | `周四` |  |
| 11 | `WEEKDAYS` | `周五` |  |
| 11 | `WEEKDAYS` | `周六` |  |
| 20 | `dayLabel › 返回值` | `今天` |  |
| 21 | `dayLabel › 返回值` | `昨天` |  |
| 22 | `dayLabel › 返回值` | `前天` |  |
| 24 | `dayLabel › 返回值` | `` ${day.getFullYear() === new Date(now).getFullYear() ? '' : `${day.getFullYear()}年`}${day.getMonth() + 1}月${day.getDate()}日 ${WEEKDAYS[day.getDay()]} `` |  |
| 36 | `spanLabel › 返回值` | `${minutes} 分钟` |  |
| 37 | `spanLabel › 返回值` | `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分` |  |
| 37 | `spanLabel › 返回值` | `${minutes / 60} 小时` |  |
| 39 | `spanLabel › 返回值` | `${days} 天 ${hours} 小时` |  |
| 39 | `spanLabel › 返回值` | `${days} 天` |  |
| 48 | `breakLabel › 返回值` | `${momentLabel(ts, now)} · 距上一条 ${spanLabel(gap)}` |  |

### [HistoryToolsPanel.tsx](../src/renderer/src/HistoryToolsPanel.tsx)（84）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 13 | `KIND_LABEL › danmaku` | `弹幕` |  |
| 13 | `KIND_LABEL › gift` | `礼物` |  |
| 13 | `KIND_LABEL › guard` | `大航海` |  |
| 18 | `duration › 返回值` | `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟` |  |
| 18 | `duration › 返回值` | `${minutes} 分钟` |  |
| 29 | `eventText › 返回值` | `赠送了 ${event.giftName} ×${event.num}` |  |
| 30 | `eventText › 返回值` | `开通大航海 ×${event.num}${event.unit}` |  |
| 39 | `SearchHitPreview › <small>` | `直播间 ${hit.roomId}` |  |
| 44 | `roomLabel › 返回值` | `` ${room.name \|\| `直播间 ${room.roomId}`} · ${room.count.toLocaleString('zh-CN')} 条 `` |  |
| 49 | `RoomSelect › <label>` | `直播间 [select]` |  |
| 50 | `RoomSelect › 属性 aria-label` | `选择直播间` |  |
| 51 | `RoomSelect › <option>` | `全部直播间` |  |
| 97 | `SearchTab › 属性 aria-label` | `搜索内容` |  |
| 97 | `SearchTab › 属性 placeholder` | `弹幕、SC 或昵称，空格分隔多个词` |  |
| 98 | `SearchTab › <button>` | `{busy ? <LoaderCircle size={14} className="spin"/> : <Search size={14}/>}搜索` |  |
| 102 | `SearchTab › <label>` | `类型[select]` |  |
| 102 | `SearchTab › 属性 aria-label` | `消息类型` |  |
| 103 | `SearchTab › <option>` | `全部` |  |
| 103 | `SearchTab › <option>` | `弹幕` |  |
| 107 | `SearchTab › <p>` | `较早的记录还在后台建立索引，结果可能暂时不全。` |  |
| 108 | `SearchTab › <p>` | `没有找到“{result.query.text}”。` |  |
| 116 | `SearchTab › <p>` | `读取上下文…` |  |
| 117 | `SearchTab › <button>` | `在弹幕栏查看` |  |
| 117 | `SearchTab › 属性 title` | `在这个直播间的弹幕栏里显示这条记录和它前后的消息；直播间没打开时先打开它` | 36 / 16 |
| 123 | `SearchTab › <button>` | `加载中…` |  |
| 123 | `SearchTab › <button>` | `加载更多` |  |
| 134 | `Curve › 属性 aria-label` | `弹幕速率，峰值每 ${session.bucketMinutes} 分钟 ${peak} 条` |  |
| 135 | `Curve › <figcaption>` | `弹幕速率 · 峰值每 {session.bucketMinutes} 分钟 {peak.toLocaleString('zh-CN')} 条` |  |
| 154 | `StatsTab › <p>` | `正在统计，记录多时需要一会儿…` |  |
| 155 | `StatsTab › <p>` | `这个直播间没有可统计的记录。` |  |
| 156 | `StatsTab › <label>` | `场次[select]` |  |
| 156 | `StatsTab › 属性 aria-label` | `选择场次` |  |
| 161 | `StatsTab › <dt>` | `弹幕` |  |
| 162 | `StatsTab › <dt>` | `发言人数` |  |
| 163 | `StatsTab › <dt>` | `礼物` |  |
| 163 | `StatsTab › <small>` | `{session.gifts} 次` |  |
| 164 | `StatsTab › <small>` | `{session.superChats} 条` |  |
| 165 | `StatsTab › <dt>` | `大航海` |  |
| 165 | `StatsTab › <small>` | `{session.guards} 次` |  |
| 168 | `StatsTab › <h3>` | `高能时刻` |  |
| 170 | `StatsTab › 属性 title` | `在这个直播间的弹幕栏里显示这一刻的记录；直播间没打开时先打开它` | 31 / 16 |
| 172 | `StatsTab › <span>` | `` {moment.minutes > 1 ? `持续 ${moment.minutes} 分钟 · ` : ''}最高每分钟 {moment.peak.toLocaleString('zh-CN')} 条 `` |  |
| 176 | `StatsTab › <p>` | `弹幕比这一场平时密得多的时段（至少是中位数的 2.5 倍，且每分钟不少于 20 条），最多列 6 个。点一下在弹幕栏里从那一刻看起。` | 66 / 30 |
| 178 | `StatsTab › <h3>` | `付费排行（本地记录）` |  |
| 181 | `StatsTab › <h3>` | `热词` |  |
| 182 | `StatsTab › <p>` | `只统计本应用连接期间收到并保存的消息，断线或暂停保存的时段不在内。旧版本保存的记录没有新格式的礼物，礼物金额会偏低。` | 58 / 30 |
| 196 | `ExportTab › setDone()` | `已导出 ${saved.count.toLocaleString('zh-CN')} 条：${saved.path}` |  |
| 197 | `ExportTab › toast()` | `导出失败：${errorMessage(err)}` |  |
| 202 | `ExportTab › <label>` | `格式[select]` |  |
| 202 | `ExportTab › 属性 aria-label` | `导出格式` |  |
| 203 | `ExportTab › <option>` | `CSV（可用 Excel 打开）` | 16 / 8 |
| 203 | `ExportTab › <option>` | `TXT（纯文本）` |  |
| 203 | `ExportTab › <option>` | `JSONL（每行一条 JSON）` | 16 / 8 |
| 205 | `ExportTab › <legend>` | `内容` |  |
| 205 | `ExportTab › 属性 aria-label` | `导出${KIND_LABEL[kind]}` |  |
| 208 | `ExportTab › <label>` | `开始时间[input]` |  |
| 208 | `ExportTab › 属性 aria-label` | `开始时间` |  |
| 209 | `ExportTab › <label>` | `结束时间[input]` |  |
| 209 | `ExportTab › 属性 aria-label` | `结束时间` |  |
| 211 | `ExportTab › <label>` | `[input]包含用户 UID` |  |
| 211 | `ExportTab › 属性 aria-label` | `导出包含 UID` |  |
| 212 | `ExportTab › <p>` | `导出文件包含其他观众的昵称和发言，分享前请留意。` |  |
| 213 | `ExportTab › <button>` | `导出中…` |  |
| 213 | `ExportTab › <button>` | `选择位置并导出` |  |
| 225 | `ManageTab › toast()` | `已清空这个房间的本地记录` |  |
| 226 | `ManageTab › toast()` | `清空失败：${errorMessage(err)}` |  |
| 230 | `ManageTab › <p>` | `只删除本机保存的记录，直播间里正在显示的消息不受影响。要不要继续保存某个房间，在房间栏的数据库图标处切换。` | 53 / 30 |
| 232 | `ManageTab › 属性 title` | `直播间 ${room.roomId}` |  |
| 232 | `ManageTab › <strong>` | `直播间 ${room.roomId}` |  |
| 232 | `ManageTab › <small>` | `` {room.count.toLocaleString('zh-CN')} 条{room.lastTs ? ` · 最近 ${fullTime(room.lastTs)}` : ''} `` |  |
| 233 | `ManageTab › <button>` | `取消` |  |
| 234 | `ManageTab › 属性 aria-label` | `清空 ${room.name \|\| room.roomId} 的本地记录` |  |
| 235 | `ManageTab › <button>` | `清空中…` |  |
| 235 | `ManageTab › <button>` | `确认清空` |  |
| 235 | `ManageTab › <button>` | `清空` |  |
| 257 | `HistoryToolsPanel › 属性 title` | `本地记录工具` |  |
| 257 | `HistoryToolsPanel › 属性 subtitle` | `搜索、统计、导出和清理本机保存的记录` |  |
| 258 | `HistoryToolsPanel › 属性 aria-label` | `工具` |  |
| 259 | `HistoryToolsPanel › <div>` | `搜索` |  |
| 259 | `HistoryToolsPanel › <div>` | `单场统计` |  |
| 259 | `HistoryToolsPanel › <div>` | `导出` |  |
| 259 | `HistoryToolsPanel › <div>` | `管理` |  |
| 262 | `HistoryToolsPanel › <p>` | `读取中…` |  |
| 263 | `HistoryToolsPanel › <p>` | `还没有本地记录。在房间栏点亮数据库图标（或在工具菜单里为所有房间开启）后，这里才有内容。` | 44 / 30 |

## 弹幕栏与输入区

### [Badges.tsx](../src/renderer/src/Badges.tsx)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 5 | `GUARD_NAMES › 1` | `总督` |  |
| 5 | `GUARD_NAMES › 2` | `提督` |  |
| 5 | `GUARD_NAMES › 3` | `舰长` |  |
| 21 | `WealthBadge › 属性 alt` | `荣耀等级 ${level}` |  |
| 21 | `WealthBadge › 属性 title` | `荣耀等级 ${level}` |  |
| 24 | `WealthBadge › 属性 title` | `荣耀等级 ${level}` |  |
| 32 | `RankBadge › 属性 title` | `在线榜第 ${rank} 名` |  |
| 34 | `RankBadge › <span>` | `榜{rank}` |  |
| 53 | `FansMedal › 属性 title` | `` ${medal.name} ${medal.level} 级${medal.guardLevel ? ` · ${GUARD_NAMES[medal.guardLevel]}` : ''}${medal.lighted === false ? ' · 未点亮' : ''} `` |  |
| 65 | `GuardIcon › <span>` | `舰` |  |

### [ChatItem.tsx](../src/renderer/src/ChatItem.tsx)（12）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 113 | `UserName › displayName` | `用户 ${uid}` |  |
| 113 | `UserName › displayName` | `匿名用户` |  |
| 114 | `UserName › 属性 title` | `查看 ${displayName} 的资料` |  |
| 127 | `ActionsPlace › 属性 aria-label` | `弹幕操作` |  |
| 150 | `DanmakuItem › <span>` | `房管` |  |
| 156 | `DanmakuItem › 属性 title` | `合并 ${mergedCount} 条相同${sticker ? '表情' : '弹幕'}（${formatTime(event.ts)}–${formatTime(mergedEndTs ?? event.ts)}），显示的是第一条的发送者` | 30 / 16 |
| 185 | `GiftItem › 属性 title` | `连击 ${totals!.sends} 次` |  |
| 237 | `SuperChatCard › 属性 title` | `发送时间` |  |
| 238 | `SuperChatCard › 属性 title` | `剩余展示时间` |  |
| 239 | `SuperChatCard › <span>` | `已删除` |  |
| 239 | `SuperChatCard › <span>` | `已结束` |  |
| 254 | `GuardItem › <span>` | `开通了 <b>{GUARD_NAMES[event.guardLevel] ?? '大航海'}</b> ×{event.num}{event.unit}` |  |

### [compactCount.ts](../src/renderer/src/compactCount.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 3 | `compactCount › 返回值` | `${(value / 1e8).toFixed(1)}亿` |  |
| 3 | `compactCount › 返回值` | `${(value / 1e4).toFixed(1)}万` |  |

### [DanmakuInput.tsx](../src/renderer/src/DanmakuInput.tsx)（39）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 29 | `NO_ECHO` | `发送成功，但几秒内没有收到回显，可能被屏蔽或有延迟` |  |
| 30 | `PLACEHOLDER` | `发个弹幕（Enter 发送）` |  |
| 30 | `SHORT_PLACEHOLDER` | `发个弹幕` |  |
| 71 | `DanmakuInput › text` | `常用语最多 ${MAX_QUICK_PHRASES} 条，每条不超过 200 字` |  |
| 90 | `DanmakuInput › text` | `已发送，等待回显…` |  |
| 213 | `DanmakuInput › watchEcho()` | `已出现在直播间` |  |
| 251 | `DanmakuInput › watchEcho()` | `表情「${emoticon.name}」已出现在直播间` |  |
| 294 | `DanmakuInput › 属性 aria-label` | `最近发送` |  |
| 295 | `DanmakuInput › <strong>` | `常用语与最近发送` |  |
| 295 | `DanmakuInput › <strong>` | `最近发送` |  |
| 295 | `DanmakuInput › 属性 aria-label` | `关闭发送历史` |  |
| 296 | `DanmakuInput › 属性 aria-label` | `常用语` |  |
| 299 | `DanmakuInput › 属性 aria-label` | `移除常用语：${value}` |  |
| 299 | `DanmakuInput › 属性 title` | `移除这条常用语` |  |
| 302 | `DanmakuInput › <p>` | `这个直播间还没有发送过内容。发送后可以在这里把它设为常用语。` |  |
| 303 | `DanmakuInput › 属性 aria-label` | `本房间最近发送的内容` |  |
| 310 | `DanmakuInput › 属性 aria-label` | `取消常用语：${value}` |  |
| 310 | `DanmakuInput › 属性 aria-label` | `设为常用语：${value}` |  |
| 311 | `DanmakuInput › 属性 title` | `取消常用语` |  |
| 311 | `DanmakuInput › 属性 title` | `设为常用语：在所有直播间都能调出，重启后保留` | 22 / 16 |
| 313 | `DanmakuInput › <p>` | `↑ ↓ 选择 · Enter 填入 · Esc 恢复草稿 · ☆ 设为常用语` | 38 / 30 |
| 317 | `DanmakuInput › <span>` | `读取发送配置失败：{configError}` |  |
| 318 | `DanmakuInput › <button>` | `重试读取` |  |
| 323 | `DanmakuInput › 属性 aria-label` | `常用语和最近发送` |  |
| 323 | `DanmakuInput › 属性 title` | `常用语和最近发送（输入框里按 ↑ 也可以）` | 21 / 16 |
| 324 | `DanmakuInput › <span>` | `常用语` |  |
| 325 | `DanmakuInput › 属性 aria-label` | `打开直播表情` |  |
| 326 | `DanmakuInput › 属性 title` | `表情` |  |
| 326 | `DanmakuInput › 属性 title` | `登录后可用` |  |
| 347 | `DanmakuInput › 属性 placeholder` | `无法发送弹幕` |  |
| 347 | `DanmakuInput › 属性 placeholder` | `发送配置读取失败` |  |
| 347 | `DanmakuInput › 属性 placeholder` | `加载中…` |  |
| 348 | `DanmakuInput › 属性 aria-label` | `弹幕内容` |  |
| 349 | `DanmakuInput › 属性 title` | `回车发送，Shift+回车换行，↑ 调出最近发送，连续三次 ↑ 展开列表` | 36 / 16 |
| 352 | `DanmakuInput › 属性 title` | `已输入的字数` |  |
| 353 | `DanmakuInput › 属性 aria-label` | `发送弹幕` |  |
| 354 | `DanmakuInput › 属性 title` | `同一直播间两次发送至少间隔 1.5 秒` | 19 / 16 |
| 360 | `DanmakuInput › <span>` | `发送中` |  |
| 360 | `DanmakuInput › <span>` | `发送` |  |

### [EmoticonPicker.tsx](../src/renderer/src/EmoticonPicker.tsx)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 80 | `EmoticonPicker › 属性 title` | `选用此表情` |  |
| 80 | `EmoticonPicker › 属性 title` | `插入到输入框` |  |
| 80 | `EmoticonPicker › 属性 title` | `直接发送` |  |
| 87 | `EmoticonPicker › 属性 aria-label` | `直播表情` |  |
| 91 | `EmoticonPicker › <span>` | `表情` |  |
| 92 | `EmoticonPicker › 属性 aria-label` | `刷新表情` |  |
| 96 | `EmoticonPicker › 属性 aria-label` | `关闭表情面板` |  |
| 99 | `EmoticonPicker › <button>` | `重试` |  |
| 101 | `EmoticonPicker › <p>` | `加载中…` |  |
| 101 | `EmoticonPicker › <p>` | `这个直播间没有可用的表情。` |  |
| 102 | `EmoticonPicker › 属性 aria-label` | `表情包分组` |  |
| 119 | `EmoticonPicker › <div>` | `最近使用` |  |
| 119 | `EmoticonPicker › <div>` | `全部表情` |  |
| 121 | `EmoticonPicker › <p>` | `这一组是空的。` |  |
| 123 | `EmoticonPicker › <footer>` | `点击选择，不会立即发送` |  |
| 123 | `EmoticonPicker › <footer>` | `点击插入到输入框` |  |
| 123 | `EmoticonPicker › <footer>` | `点击直接发送；带锁的需要先解锁` |  |

### [MessageActions.tsx](../src/renderer/src/MessageActions.tsx)（13）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 12 | ⚙ `Buttons › 类型` | `已复制` |  |
| 12 | ⚙ `Buttons › 类型` | `复制失败` |  |
| 16 | `Buttons › 属性 aria-label` | `复制弹幕` |  |
| 16 | `Buttons › 属性 title` | `复制弹幕内容` |  |
| 16 | ⚙ `Buttons › 比较` | `已复制` |  |
| 17 | `Buttons › setCopyState()` | `已复制` |  |
| 17 | `Buttons › setCopyState()` | `复制失败` |  |
| 18 | ⚙ `Buttons › 比较` | `已复制` |  |
| 19 | `Buttons › 属性 aria-label` | `加一发送相同弹幕` |  |
| 20 | `Buttons › 属性 title` | `登录后可 +1 发送` |  |
| 20 | `Buttons › 属性 title` | `无法识别这个表情，不能 +1` |  |
| 20 | `Buttons › 属性 title` | `发送一次相同表情` |  |
| 20 | `Buttons › 属性 title` | `发送一次相同弹幕` |  |

### [MessageMenu.tsx](../src/renderer/src/MessageMenu.tsx)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 13 | `copy › toast()` | `已复制${what}` |  |
| 13 | `copy › toast()` | `复制失败：${errorMessage(err)}` |  |
| 29 | `MessageMenu › label` | `复制选中的文字` |  |
| 29 | `MessageMenu › copy()` | `选中的文字` |  |
| 30 | `MessageMenu › label` | `复制内容` |  |
| 30 | `MessageMenu › copy()` | `内容` |  |
| 31 | `MessageMenu › label` | `+1 发送一次` |  |
| 33 | `MessageMenu › label` | `复制昵称` |  |
| 33 | `MessageMenu › copy()` | `昵称` |  |
| 34 | `MessageMenu › label` | `查看资料` |  |
| 36 | `MessageMenu › label` | `取消高亮此人` |  |
| 36 | `MessageMenu › label` | `高亮此人` |  |
| 38 | `MessageMenu › label` | `解除屏蔽` |  |
| 38 | `MessageMenu › label` | `屏蔽此人` |  |
| 40 | `MessageMenu › toast()` | `已屏蔽 ${name \|\| uid}` |  |
| 40 | `MessageMenu › label` | `撤销` |  |
| 70 | `MessageMenu › 属性 aria-label` | `消息操作` |  |

### [MessageRows.tsx](../src/renderer/src/MessageRows.tsx)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 96 | `MessageRows › <span>` | `以下是新消息` |  |
| 141 | `MessageRows › <strong>` | `以上是之前保存的本地记录` |  |
| 142 | `MessageRows › <span>` | `最后一条：{momentLabel(lastSaved.ts, now)}` |  |
| 142 | `MessageRows › <span>` | `· 以下是这次打开后的消息` |  |
| 144 | `MessageRows › <span>` | `等待弹幕<span/>` |  |

### [RoomColumn.tsx](../src/renderer/src/RoomColumn.tsx)（43）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 42 | `CONN_TEXT › connecting` | `连接中` |  |
| 43 | `CONN_TEXT › connected` | `已连接` |  |
| 44 | `CONN_TEXT › reconnecting` | `重连中` |  |
| 45 | `CONN_TEXT › closed` | `已断开` |  |
| 102 | `RoomColumn › setRefreshError()` | `重新连接失败：${errorMessage(err)}` |  |
| 202 | `RoomColumn › text` | `已发送 +1，等待回显…` |  |
| 205 | `RoomColumn › text` | `+1 已出现在直播间` |  |
| 206 | `RoomColumn › text` | `发送成功，但几秒内没有收到回显，可能被屏蔽或有延迟` |  |
| 231 | `RoomColumn › title` | `直播间 ${info.roomId}` |  |
| 266 | `RoomColumn › 属性 aria-label` | `拖动调整直播间顺序` |  |
| 267 | `RoomColumn › 属性 title` | `拖动调整顺序，或单击此手柄后按 ← / → 排序` | 24 / 16 |
| 274 | `RoomColumn › <span>` | `直播中` |  |
| 278 | `RoomColumn › 属性 title` | `${title} · 房间 ${info.shortId \|\| info.roomId}` |  |
| 279 | `RoomColumn › 属性 title` | `在浏览器中打开` |  |
| 279 | `RoomColumn › 属性 aria-label` | `在浏览器中打开` |  |
| 281 | `RoomColumn › <div>` | `直播中` |  |
| 281 | `RoomColumn › <div>` | `未开播` |  |
| 285 | `RoomColumn › 属性 title` | `退出聚焦（Esc）` |  |
| 285 | `RoomColumn › 属性 title` | `聚焦：画面在左、弹幕在右，占满窗口（Alt+F，或双击标题栏）` | 31 / 16 |
| 285 | `RoomColumn › 属性 aria-label` | `退出聚焦` |  |
| 285 | `RoomColumn › 属性 aria-label` | `聚焦这个直播间` |  |
| 289 | `RoomColumn › 属性 title` | `收起直播画面（停止拉流）` |  |
| 289 | `RoomColumn › 属性 title` | `显示直播画面` |  |
| 289 | `RoomColumn › 属性 aria-label` | `收起直播画面` |  |
| 289 | `RoomColumn › 属性 aria-label` | `显示直播画面` |  |
| 294 | `RoomColumn › 属性 title` | `重新连接（Alt+R）` |  |
| 294 | `RoomColumn › 属性 aria-label` | `刷新直播间连接` |  |
| 297 | `RoomColumn › 属性 title` | `关闭直播间` |  |
| 297 | `RoomColumn › 属性 aria-label` | `关闭直播间` |  |
| 308 | `RoomColumn › 属性 title` | `这个直播间里别人送的礼物现在都不显示，点击恢复。自己送的一直显示` | 32 / 16 |
| 308 | `RoomColumn › 属性 title` | `不再显示这个直播间里别人送的礼物：左上角的提示和弹幕列表里的礼物行都收起，自己送的照常显示。只管这个直播间` | 53 / 16 |
| 309 | `RoomColumn › <button>` | `礼物提示：关` |  |
| 309 | `RoomColumn › <button>` | `礼物提示：开` |  |
| 311 | `RoomColumn › <button>` | `屏蔽` |  |
| 311 | `RoomColumn › 属性 aria-label` | `打开显示设置` |  |
| 311 | `RoomColumn › 属性 title` | `屏蔽与高亮设置` |  |
| 313 | `RoomColumn › 属性 aria-label` | `停止保存这个房间的本地记录` |  |
| 313 | `RoomColumn › 属性 aria-label` | `保存这个房间的本地记录` |  |
| 314 | `RoomColumn › 属性 title` | `正在把这个房间收到的消息保存到本机，点击停止。断线或休眠期间的消息不会补齐` | 37 / 16 |
| 314 | `RoomColumn › 属性 title` | `没有保存这个房间的消息，点击开始保存。内存每房间最多保留 ${room.limit.toLocaleString()} 条，移出后找不回` | 40 / 16 |
| 332 | `RoomColumn › <span>` | `本场排行` |  |
| 351 | `RoomColumn › 属性 aria-label` | `调整栏宽` |  |
| 351 | `RoomColumn › 属性 title` | `拖动调整宽度，双击恢复默认` |  |

### [RoomComposer.tsx](../src/renderer/src/RoomComposer.tsx)（11）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 57 | `RoomComposer › label` | `发送中…` |  |
| 57 | `RoomComposer › label` | `发送失败 · 草稿保留` | 11 / 8 |
| 58 | `RoomComposer › label` | `草稿已保留` |  |
| 59 | `RoomComposer › autoLabel` | `独轮车运行中` |  |
| 59 | `RoomComposer › autoLabel` | `独轮车已暂停` |  |
| 59 | `RoomComposer › autoLabel` | `独轮车发送中` |  |
| 63 | `RoomComposer › 属性 aria-label` | `展开输入区` |  |
| 63 | `RoomComposer › 属性 aria-label` | `收起输入区` |  |
| 64 | `RoomComposer › 属性 title` | `展开输入区` |  |
| 64 | `RoomComposer › 属性 title` | `收起输入区` |  |
| 65 | `RoomComposer › <span>` | `发弹幕` |  |

### [RoomMessages.tsx](../src/renderer/src/RoomMessages.tsx)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 53 | `RoomMessages › jumpLabel.current` | `${unseen > 99 ? '99+' : unseen} 条新消息` |  |
| 53 | `RoomMessages › jumpLabel.current` | `回到最新` |  |
| 82 | `RoomMessages › <span>` | `正在看本地记录 · {momentLabel(readingSaved.minute * 60_000, Date.now())}` |  |
| 95 | `RoomMessages › <button>` | `重试` |  |
| 96 | `RoomMessages › <button>` | `正在加载…` |  |
| 96 | `RoomMessages › <button>` | `加载更早记录` |  |

### [RoomPlaceholder.tsx](../src/renderer/src/RoomPlaceholder.tsx)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 6 | `RoomPlaceholder › 属性 aria-label` | `打开失败：` |  |
| 6 | `RoomPlaceholder › 属性 aria-label` | `正在打开` |  |
| 13 | `RoomPlaceholder › <p>` | `${label} 打开失败` |  |
| 13 | `RoomPlaceholder › <p>` | `正在连接 ${label}` |  |
| 14 | `RoomPlaceholder › <button>` | `重试` |  |
| 14 | `RoomPlaceholder › <button>` | `移除此项` |  |

### [usePlayerTransfer.ts](../src/renderer/src/usePlayerTransfer.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 14 | `usePlayerTransfer › setError()` | `${label}失败：${errorMessage(err)}` |  |

### [useRoomTimeline.ts](../src/renderer/src/useRoomTimeline.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 328 | `useRoomTimeline › setHistoryError()` | `读取记录失败：${errorMessage(err)}` |  |
| 350 | `useRoomTimeline › setHistoryError()` | `这条记录已经不在本地记录里了` |  |
| 362 | `useRoomTimeline › setHistoryError()` | `读取记录失败：${errorMessage(err)}` |  |
| 389 | `useRoomTimeline › setHistoryError()` | `读取记录失败：${errorMessage(err)}` |  |
| 437 | `useRoomTimeline › setHistoryError()` | `清空失败：${errorMessage(err)}` |  |

## 样式表里的文字

### [styles/composer.css](../src/renderer/src/styles/composer.css)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 70 | ⚙ `选择器（按界面文字找元素）` | `@container composer-tools (max-width: 340px) { .auto-send-actions:has(> button[aria-label='停止独轮车']) .sent-history-toggle { display: none; } }` |  |

### [styles/messages.css](../src/renderer/src/styles/messages.css)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 69 | ⚙ `选择器（按界面文字找元素）` | `.message-actions button[aria-label^='加一'] { width: 20px; }` |  |
| 72 | ⚙ `选择器（按界面文字找元素）` | `.event-list[data-repeating] .message-actions button[aria-label^='加一'] { opacity: 0.45; pointer-events: none; }` |  |

### [styles/player.css](../src/renderer/src/styles/player.css)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 269 | ⚙ `选择器（按界面文字找元素）` | `@container (max-width: 340px) { .live-player-bar [aria-label='小窗播放'] { display: none; } }` |  |

### [styles/wall.css](../src/renderer/src/styles/wall.css)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 131 | `content（直接显示）` | `.wall-gutter[data-snap='equal']::after { content: '均分'; }` |  |

## 共用：默认值、校验与名称

### [shared/autoSend.ts](../src/shared/autoSend.ts)（11）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 61 | `normalizeAutoSendRequest › new Error()` | `无效的直播间号` |  |
| 62 | `normalizeAutoSendRequest › new Error()` | `请选择发送方式` |  |
| 63 | `normalizeAutoSendRequest › new Error()` | `请选择表情` |  |
| 64 | `normalizeAutoSendRequest › new Error()` | `请输入发送内容` |  |
| 65 | `normalizeAutoSendRequest › new Error()` | `内容最多 ${MAX_AUTO_SEND_TEXT} 个字符` |  |
| 66 | `normalizeAutoSendRequest › new Error()` | `无效的间隔模式` |  |
| 69 | `normalizeAutoSendRequest › new Error()` | `发送间隔须在 ${MIN_AUTO_SEND_SECONDS}–${MAX_AUTO_SEND_SECONDS} 秒之间` |  |
| 71 | `normalizeAutoSendRequest › new Error()` | `最长间隔不能小于最短间隔` |  |
| 72 | `normalizeAutoSendRequest › new Error()` | `重复次数须为 0–10000 的整数，0 表示持续发送` |  |
| 74 | `normalizeAutoSendRequest › new Error()` | `无效的条件动作` |  |
| 92 | `autoSendChunks › new Error()` | `重复内容超过 ${maxLength} 字，请改用长文本拆分` |  |

### [shared/danmaku.ts](../src/shared/danmaku.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 8 | `customDanmakuLength › new Error()` | `每条字数须为 1–${MAX_CUSTOM_DANMAKU_LENGTH} 的整数` |  |

### [shared/dynamics.ts](../src/shared/dynamics.ts)（20）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 11 | `DYNAMIC_KIND_LABELS › video` | `视频` |  |
| 11 | `DYNAMIC_KIND_LABELS › draw` | `图文` |  |
| 11 | `DYNAMIC_KIND_LABELS › word` | `动态` |  |
| 11 | `DYNAMIC_KIND_LABELS › article` | `专栏` |  |
| 11 | `DYNAMIC_KIND_LABELS › forward` | `转发` |  |
| 11 | `DYNAMIC_KIND_LABELS › live` | `直播` |  |
| 11 | `DYNAMIC_KIND_LABELS › other` | `动态` |  |
| 14 | `REMINDABLE_LABELS › video` | `视频` |  |
| 14 | `REMINDABLE_LABELS › draw` | `图文` |  |
| 14 | `REMINDABLE_LABELS › word` | `纯文字` |  |
| 14 | `REMINDABLE_LABELS › article` | `专栏` |  |
| 14 | `REMINDABLE_LABELS › forward` | `转发` |  |
| 172 | `describe › kind` | `转发了动态` |  |
| 172 | `describe › kind` | `发布了${DYNAMIC_KIND_LABELS[item.kind]}` |  |
| 180 | `noticeTitle › 返回值` | `离线期间有 ${notice.count} 条新动态` |  |
| 180 | `noticeTitle › 返回值` | `离线期间，${notice.authors} 位主播发布了 ${notice.count} 条新动态` |  |
| 182 | `noticeTitle › 返回值` | `${notice.authors} 位主播发布了 ${notice.count} 条新动态` |  |
| 187 | `noticeBody › 返回值` | `点击查看动态` |  |
| 191 | `noticeBody › 返回值` | `点击查看动态` |  |
| 194 | `noticeBody › 返回值` | `${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}，点击查看动态` |  |

### [shared/history.ts](../src/shared/history.ts)（14）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 86 | ⚙ `CJK › 正则比较` | `/[぀-ヿ㐀-鿿豈-﫿가-힯]/` |  |
| 101 | `ftsQuery › new Error()` | `请输入要搜索的文字` |  |
| 116 | `exportFields › text` | `大航海 ×${event.num}${event.unit}` |  |
| 131 | `exportHeader › 返回值` | `时间` |  |
| 131 | `exportHeader › 返回值` | `类型` |  |
| 131 | `exportHeader › 返回值` | `昵称` |  |
| 131 | `exportHeader › 返回值` | `内容` |  |
| 131 | `exportHeader › 返回值` | `金额（元）` |  |
| 133 | `KIND_LABEL › danmaku` | `弹幕` |  |
| 133 | `KIND_LABEL › gift` | `礼物` |  |
| 133 | `KIND_LABEL › guard` | `大航海` |  |
| 159 | ⚙ `STOP_WORDS › new Set()` | `（词表，20 项）这个、那个、什么、就是、不是、可以、一个、我们、你们、他们…` |  |
| 169 | ⚙ `SessionBuilder › 比较` | `直播开始了` |  |
| 213 | `SessionBuilder › name` | `匿名观众` |  |

### [shared/layouts.ts](../src/shared/layouts.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 35 | `normalizeLayouts › label` | `直播间 ${room.roomId}` |  |

### [shared/ledger.ts](../src/shared/ledger.ts)（30）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 188 | `LEDGER_SOURCE_LABEL › gold` | `礼物` |  |
| 188 | `LEDGER_SOURCE_LABEL › bag` | `背包礼物` |  |
| 190 | `LEDGER_STATE_LABEL › submitting` | `提交中` |  |
| 190 | `LEDGER_STATE_LABEL › accepted` | `已发送` |  |
| 190 | `LEDGER_STATE_LABEL › pending` | `待派发` |  |
| 190 | `LEDGER_STATE_LABEL › failed` | `失败` |  |
| 190 | `LEDGER_STATE_LABEL › unknown` | `待核实` |  |
| 192 | `LEDGER_VERDICT_LABEL › charged` | `已核实扣费` |  |
| 192 | `LEDGER_VERDICT_LABEL › not-charged` | `已核实未扣费` |  |
| 204 | `ledgerCsv › header` | `时间` |  |
| 204 | `ledgerCsv › header` | `账号 UID` |  |
| 204 | `ledgerCsv › header` | `直播间` |  |
| 204 | `ledgerCsv › header` | `主播` |  |
| 204 | `ledgerCsv › header` | `主播 UID` |  |
| 204 | `ledgerCsv › header` | `类型` |  |
| 204 | `ledgerCsv › header` | `内容` |  |
| 204 | `ledgerCsv › header` | `数量` |  |
| 204 | `ledgerCsv › header` | `金额（元）` |  |
| 204 | `ledgerCsv › header` | `背包礼物价值（元）` |  |
| 205 | `ledgerCsv › header` | `状态` |  |
| 205 | `ledgerCsv › header` | `核实` |  |
| 205 | `ledgerCsv › header` | `订单号` |  |
| 205 | `ledgerCsv › header` | `来源` |  |
| 205 | `ledgerCsv › header` | `SC 内容` |  |
| 205 | `ledgerCsv › header` | `付款前余额（元）` |  |
| 205 | `ledgerCsv › header` | `付款后余额（元）` |  |
| 205 | `ledgerCsv › header` | `B 站消息` |  |
| 205 | `ledgerCsv › header` | `备注` |  |
| 210 | `ledgerCsv › 返回值` | `预约 SC` |  |
| 210 | `ledgerCsv › 返回值` | `手动` |  |

### [shared/money.ts](../src/shared/money.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 6 | `formatGold › 返回值` | `${gold / 100} 电池（¥${yuan(gold)}）` |  |

### [shared/palette.ts](../src/shared/palette.ts)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 3 | `PALETTES › label` | `嫩绿` |  |
| 3 | `PALETTES › detail` | `清爽的春叶绿` |  |
| 4 | `PALETTES › label` | `粉白` |  |
| 4 | `PALETTES › detail` | `最初的配色` |  |
| 5 | `PALETTES › label` | `丁香紫` |  |
| 5 | `PALETTES › detail` | `轻快的浅紫` |  |

### [shared/payments.ts](../src/shared/payments.ts)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 12 | `PAYMENT_UNLOCK › title` | `您确定要启用该功能吗？` |  |
| 13 | `PAYMENT_UNLOCK › intro` | `启用后可以在本软件内赠送礼物、发送 SC 和预约 SC：` |  |
| 15 | `PAYMENT_UNLOCK › points` | `付款直接扣除 B 站账号的电池余额，B 站不会再要求输入密码。` |  |
| 16 | `PAYMENT_UNLOCK › points` | `这不是 B 站官方客户端，用它付款可能不符合 B 站用户协议，由此带来的账号或资金影响需要自行承担。` |  |
| 17 | `PAYMENT_UNLOCK › points` | `每笔付款仍会显示金额和余额并需要确认。网络中断时可能出现「待核实」，请以 B 站账单为准。` |  |
| 18 | `PAYMENT_UNLOCK › points` | `随时可以在 设置 → 弹幕与礼物 中关闭。` |  |
| 20 | `PAYMENT_UNLOCK › agree` | `我已了解上述风险，愿意自行承担` |  |
| 21 | `PAYMENT_UNLOCK › confirm` | `启用付款功能` |  |
| 25 | `PAYMENTS_LOCKED` | `这个账号的付款功能未启用。点赠送礼物或发送 SC 按钮，确认后才能使用` |  |
| 26 | `PAYMENTS_LOCKED_RESERVATION` | `付款功能已关闭，预约 SC 已取消` |  |

### [shared/player.ts](../src/shared/player.ts)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 23 | `PLAYBACK_MODES › label` | `单画面` |  |
| 23 | `PLAYBACK_MODES › detail` | `省资源` |  |
| 24 | `PLAYBACK_MODES › label` | `多画面 · 单声音` | 9 / 8 |
| 24 | `PLAYBACK_MODES › detail` | `同一时间只听一个` |  |
| 25 | `PLAYBACK_MODES › label` | `多画面 · 多声音` | 9 / 8 |
| 25 | `PLAYBACK_MODES › detail` | `默认 · 各房间独立收听` |  |
| 183 | `streamCodecName › auto` | `自动` |  |
| 197 | `streamLabel › 返回值` | `轮播 ${format}` |  |

### [shared/preferences.ts](../src/shared/preferences.ts)（47）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `PREFERENCE_GROUPS › label` | `常规设置` |  |
| 15 | `PREFERENCE_GROUPS › detail` | `本地记录、缓存条数、开播与动态提醒` |  |
| 16 | `PREFERENCE_GROUPS › label` | `外观与弹幕显示` |  |
| 16 | `PREFERENCE_GROUPS › detail` | `主题、配色、字号、气泡、合并及礼物提示` |  |
| 17 | `PREFERENCE_GROUPS › label` | `屏蔽与高亮` |  |
| 17 | `PREFERENCE_GROUPS › detail` | `抽奖弹幕、关键词与用户规则` |  |
| 18 | `PREFERENCE_GROUPS › label` | `收藏` |  |
| 18 | `PREFERENCE_GROUPS › detail` | `收藏的直播间` |  |
| 19 | `PREFERENCE_GROUPS › label` | `布局` |  |
| 19 | `PREFERENCE_GROUPS › detail` | `已保存的布局方案，不切换当前房间` |  |
| 20 | `PREFERENCE_GROUPS › label` | `播放偏好` |  |
| 20 | `PREFERENCE_GROUPS › detail` | `播放模式、上限、延迟、音量与清晰度` |  |
| 54 | `record › new Error()` | `设置文件中的对象格式不正确` |  |
| 57 | `check › new Error()` | `设置文件中的“${name}”无效或超出上限` |  |
| 65 | `settingsPatch › check()` | `本地记录` |  |
| 66 | `settingsPatch › check()` | `屏蔽抽奖弹幕` |  |
| 67 | `settingsPatch › check()` | `保存间隔` |  |
| 68 | `settingsPatch › check()` | `缓存条数` |  |
| 71 | `settingsPatch › check()` | `开播提醒` |  |
| 77 | `settingsPatch › check()` | `动态提醒` |  |
| 80 | `settingsPatch › check()` | `播放模式` |  |
| 81 | `settingsPatch › check()` | `播放上限` |  |
| 96 | `layouts › check()` | `布局数量` |  |
| 100 | `layouts › check()` | `布局名称` |  |
| 101 | `layouts › check()` | `布局房间` |  |
| 103 | `layouts › check()` | `重复的布局房间` |  |
| 104 | `layouts › check()` | `布局列宽` |  |
| 105 | `layouts › check()` | `布局画面` |  |
| 106 | `layouts › check()` | `布局时间` |  |
| 109 | `layouts › check()` | `重复布局` |  |
| 114 | `sanitizePreferences › check()` | `文件标识` |  |
| 115 | `sanitizePreferences › new Error()` | `不支持这个设置文件版本，请使用兼容版本的客户端` |  |
| 116 | `sanitizePreferences › check()` | `导出时间` |  |
| 117 | `sanitizePreferences › check()` | `应用版本` |  |
| 121 | `sanitizePreferences › check()` | `常规设置` |  |
| 127 | `sanitizePreferences › check()` | `主题` |  |
| 128 | `sanitizePreferences › check()` | `浅色配色` |  |
| 133 | `sanitizePreferences › check()` | `屏蔽与高亮` |  |
| 139 | `sanitizePreferences › check()` | `收藏` |  |
| 145 | `sanitizePreferences › check()` | `播放模式与上限` |  |
| 146 | `sanitizePreferences › check()` | `播放偏好` |  |
| 147 | `sanitizePreferences › check()` | `音量、清晰度与高度` |  |
| 148 | `sanitizePreferences › check()` | `房间播放偏好数量` |  |
| 151 | `sanitizePreferences › check()` | `房间播放偏好` |  |
| 154 | `sanitizePreferences › check()` | `重复房间播放偏好` |  |
| 157 | `sanitizePreferences › check()` | `可搬运的分组` |  |
| 186 | `mergePreferences › tail` | `（导入${suffix++}）` |  |

### [shared/recorder.ts](../src/shared/recorder.ts)（9）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 4 | `RECORD_QUALITIES › name` | `原画` |  |
| 4 | `RECORD_QUALITIES › name` | `蓝光` |  |
| 4 | `RECORD_QUALITIES › name` | `超清` |  |
| 4 | `RECORD_QUALITIES › name` | `高清` |  |
| 134 | `savedQuality › 返回值` | `${got}（选的是${recordQualityName(asked)}，这个直播间没有）` |  |
| 144 | `roomFolderName › 返回值` | `房间_${roomId}` |  |
| 156 | `splitLabel › 返回值` | `每 ${minutes} 分钟` |  |
| 156 | `splitLabel › 返回值` | `每 ${minutes / 60} 小时` |  |
| 156 | `splitLabel › 返回值` | `不分段` |  |

### [shared/roomInput.ts](../src/shared/roomInput.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 6 | `parseRoomInput › new Error()` | `请输入有效的直播间号或直播间链接` |  |

### [shared/scReservation.ts](../src/shared/scReservation.ts)（29）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 107 | `watchFields › new Error()` | `${label}后延迟须为 0–${MAX_RESERVATION_DELAY_SECONDS} 秒的整数` |  |
| 109 | `watchFields › new Error()` | `备用检测间隔须为 ${MIN_RESERVATION_POLL_SECONDS}–${MAX_RESERVATION_POLL_SECONDS} 秒的整数` |  |
| 111 | `watchFields › new Error()` | `无效的有效期` |  |
| 116 | `normalizeScReservationRequest › new Error()` | `无效的预约` |  |
| 118 | `normalizeScReservationRequest › new Error()` | `无效的预约类型` |  |
| 119 | `normalizeScReservationRequest › new Error()` | `无效的直播间号` |  |
| 120 | `normalizeScReservationRequest › new Error()` | `SC 内容不能为空` |  |
| 120 | `normalizeScReservationRequest › new Error()` | `弹幕内容不能为空` |  |
| 122 | `normalizeScReservationRequest › new Error()` | `请选择 SC 档位` |  |
| 123 | `normalizeScReservationRequest › new Error()` | `请输入金额以确认预约` |  |
| 124 | `normalizeScReservationRequest › new Error()` | `弹幕最多 ${MAX_RESERVED_DANMAKU_LENGTH} 字` |  |
| 126 | `normalizeScReservationRequest › new Error()` | `请选择触发方式` |  |
| 130 | `normalizeScReservationRequest › new Error()` | `定时须在 1 分钟之后、72 小时之内` |  |
| 132 | `normalizeScReservationRequest › new Error()` | `无效的定时选项` |  |
| 135 | `normalizeScReservationRequest › watchFields()` | `主播发言` |  |
| 137 | `normalizeScReservationRequest › watchFields()` | `开播` |  |
| 139 | `normalizeScReservationRequest › new Error()` | `无效的标题关键词` |  |
| 141 | `normalizeScReservationRequest › new Error()` | `标题关键词最多 ${MAX_TITLE_KEYWORDS} 个` |  |
| 142 | `normalizeScReservationRequest › new Error()` | `每个关键词最多 ${MAX_TITLE_KEYWORD_LENGTH} 字` |  |
| 143 | `normalizeScReservationRequest › new Error()` | `无效的标题选项` |  |
| 144 | `normalizeScReservationRequest › watchFields()` | `检测到` |  |
| 145 | `normalizeScReservationRequest › new Error()` | `请选择触发方式` |  |
| 154 | `describeTrigger › 返回值` | `${at} 发送${trigger.requireLive ? '（仅在直播中）' : ''}` |  |
| 156 | `describeTrigger › delay` | ` ${trigger.delaySeconds} 秒后` |  |
| 156 | `describeTrigger › delay` | `时` |  |
| 157 | `describeTrigger › 返回值` | `主播发送弹幕${delay}发送` |  |
| 158 | `describeTrigger › 返回值` | `开播${delay}发送` |  |
| 159 | `describeTrigger › words` | `（含「${trigger.keywords.join('」或「')}」）` |  |
| 160 | `describeTrigger › 返回值` | `改标题${words}${trigger.orLive ? '或开播' : ''}${delay}发送` |  |

### [shared/superChatEligibility.ts](../src/shared/superChatEligibility.ts)（13）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 3 | ⚙ `isDailySuperChatTier › 正则比较` | `/每天\|每日\|daily/i` |  |
| 7 | `superChatBlockedReason › 返回值` | `该 SC 档位当前不可购买` |  |
| 9 | `superChatBlockedReason › 返回值` | `暂无法确认该 SC 档位的购买资格，请刷新后再试` |  |
| 14 | `superChatEligibilityLabel › 返回值` | `当前可用` |  |
| 15 | `superChatEligibilityLabel › 返回值` | `当前不可用` |  |
| 16 | `superChatEligibilityLabel › 返回值` | `资格待确认` |  |
| 23 | `SUPER_CHAT_CLOSED` | `这个直播间没有开通醒目留言 SC` |  |
| 34 | `customSuperChat › error` | `请输入电池数量（整数）` |  |
| 35 | `customSuperChat › error` | `当前没有可用的 SC 档位` |  |
| 37 | `customSuperChat › error` | `最少 ${lowest.price * 10} 电池` |  |
| 38 | `customSuperChat › error` | `单次最多 ${SC_CUSTOM_MAX_BATTERIES / 10_000} 万电池` |  |
| 39 | `customSuperChat › error` | `请输入整十的电池数量` |  |
| 42 | `customSuperChat › error` | `这个金额按 ¥${tier.price} 档位发送，而该档位：${blocked}` |  |

### [shared/textPlan.ts](../src/shared/textPlan.ts)（18）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 3 | ⚙ `BUILTIN_RISK_WORDS` | `（词表，29 项）傻逼、傻比、傻屌、傻吊、煞笔、沙比、傻b、操你妈、草你妈、艹你妈…` |  |
| 11 | `RISK_SOURCE_LABELS › core` | `核心词表` |  |
| 11 | `RISK_SOURCE_LABELS › custom` | `自定义词` |  |
| 11 | `RISK_SOURCE_LABELS › houbb` | `houbb 外部词库` |  |
| 11 | `RISK_SOURCE_LABELS › konsheng` | `konsheng 外部词库` |  |
| 20 | `normalizeDictionary › new Error()` | `无效的词典` |  |
| 22 | `normalizeDictionary › new Error()` | `每组词汇最多 100000 条` |  |
| 23 | `normalizeDictionary › new Error()` | `词条须为 1–80 字，且包含文字或数字` |  |
| 29 | `normalizeDictionary › new Error()` | `无效的词库来源` |  |
| 32 | `normalizeDictionary › new Error()` | `无效的过滤模式` |  |
| 34 | `normalizeDictionary › new Error()` | `自定义词典总长度不能超过 300 万字符` |  |
| 68 | `compiled › new Error()` | `风险词库尚未就绪，未规划或发送` |  |
| 147 | `naturalChunks › new Error()` | `无效的弹幕字数上限` |  |
| 157 | `naturalChunks › new Error()` | `有一个完整表情或组合字符超过字数上限，请提高上限` |  |
| 194 | ⚙ `FUNCTION_WORDS` | `（词表，28 项）不能、不会、不应、不要、没有、能够、可以、应该、已经、正在…` |  |
| 195 | `DEFAULT_PROTECTED_WORDS` | `尼伯龙根` |  |
| 244 | `planText › new Error()` | `无效的弹幕字数上限` |  |
| 270 | `planText › reason` | `字数上限内无法保持完整词语、遮罩或表情并安全拆分，已跳过整句` |  |

## 主进程：接口报错、系统对话框与后台任务

### [main/app-lifecycle.ts](../src/main/app-lifecycle.ts)（19）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 62 | `installAppLifecycle › message` | `${action}会中断正在进行的任务` |  |
| 62 | `installAppLifecycle › detail` | `${lines.join('\n')}\n\n这些任务不会在之后自动恢复。` |  |
| 63 | `installAppLifecycle › buttons` | `取消` |  |
| 72 | `installAppLifecycle › reloadReason` | `界面已刷新，预约已取消` |  |
| 74 | `installAppLifecycle › confirmLeaving()` | `刷新窗口` |  |
| 74 | `installAppLifecycle › confirmLeaving()` | `仍然刷新` |  |
| 81 | `installAppLifecycle › confirmLeaving()` | `关闭窗口` |  |
| 81 | `installAppLifecycle › confirmLeaving()` | `仍然关闭` |  |
| 97 | `installAppLifecycle › suspendPageSends()` | `界面异常退出，预约已取消` |  |
| 102 | `installAppLifecycle › message` | `界面意外退出` |  |
| 102 | `installAppLifecycle › detail` | `重新加载后，已打开的直播间会重新连接；进行中的独轮车和预约已取消。` |  |
| 103 | `installAppLifecycle › buttons` | `重新加载界面` |  |
| 103 | `installAppLifecycle › buttons` | `退出应用` |  |
| 140 | `installAppLifecycle › new Error()` | `本地记录在 ${QUIT_SAVE_TIMEOUT_MS / 1000} 秒内未完成保存` |  |
| 145 | `installAppLifecycle › new Error()` | `等待录像或录像文件保存失败：${String(error)}` |  |
| 150 | `installAppLifecycle › dialog.showErrorBox()` | `本地记录未能全部保存` |  |
| 150 | `installAppLifecycle › dialog.showErrorBox()` | `请检查磁盘空间或权限。尚未写入的消息可能丢失。\n${String(error)}` |  |
| 168 | `installAppLifecycle › confirmLeaving()` | `重启应用` |  |
| 168 | `installAppLifecycle › confirmLeaving()` | `仍然重启` |  |

### [main/app-window.ts](../src/main/app-window.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 58 | `loadRenderer › console.error()` | `[startup] 页面加载失败` |  |
| 60 | `loadRenderer › console.error()` | `[startup] 页面加载失败` |  |

### [main/archive-client.ts](../src/main/archive-client.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 32 | `ArchiveClient › new Error()` | `本地记录进程已退出 (${code})` |  |
| 78 | `ArchiveClient › new Error()` | `本地记录进程已关闭` |  |

### [main/archive-worker.ts](../src/main/archive-worker.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 101 | `new Error()` | `无效的历史操作` |  |

### [main/archive.ts](../src/main/archive.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 155 | `ArchiveStore › new Error()` | `无效的搜索内容` |  |
| 182 | `ArchiveStore › new Error()` | `无效的记录位置` |  |
| 261 | `ArchiveStore › new Error()` | `没有符合条件的记录` |  |
| 324 | `ArchiveStore › new Error()` | `无效的历史记录游标` |  |
| 509 | `ArchiveStore › new Error()` | `无效的房间号` |  |

### [main/atomic-file.ts](../src/main/atomic-file.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 21 | `renameWithRetry › new Error()` | `文件被其他程序占用或没有写入权限，请稍后再试（${code}）` |  |

### [main/auto-send.ts](../src/main/auto-send.ts)（33）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 68 | `AutoSendService › new Error()` | `直播间已关闭或登录账号已变化` |  |
| 74 | `AutoSendService › new Error()` | `该房间已有任务，请先停止` |  |
| 77 | `AutoSendService › new Error()` | `请先登录并打开直播间` |  |
| 82 | `AutoSendService › new Error()` | `登录状态或直播间已变化，未开始发送` |  |
| 83 | `AutoSendService › new Error()` | `当前不能发送弹幕` |  |
| 89 | `AutoSendService › new Error()` | `表情文字超过账号字数上限` |  |
| 90 | `AutoSendService › new Error()` | `条件回复超过本次字数上限` |  |
| 91 | `AutoSendService › new Error()` | `账号、直播间或词典已变化，未开始发送` |  |
| 92 | `AutoSendService › new Error()` | `所有句子均无法在字数上限内安全拆分，已跳过；请提高上限或修改内容` | 32 / 30 |
| 130 | `AutoSendService › new Error()` | `词典替换后超过字数上限，请重新规划` |  |
| 149 | `AutoSendService › task.state.error` | `连续 ${task.blockedStreak} 句都被屏蔽，可能不是词语的问题（例如账号或房间受限），已暂停，请核实后再继续。` |  |
| 154 | `AutoSendService › task.state.error` | `${result.warning}，已暂停，请核实后再继续。` |  |
| 160 | `AutoSendService › task.state.error` | `${error instanceof Error ? error.message : String(error)}。已暂停，未自动重试；本条可能已经送达，继续会重新发送当前条。` |  |
| 173 | `AutoSendService › new Error()` | `该房间没有发送任务` |  |
| 174 | `AutoSendService › new Error()` | `无效的操作` |  |
| 176 | `AutoSendService › new Error()` | `请等待当前发送结束后再继续` |  |
| 180 | `AutoSendService › new Error()` | `任务已变化` |  |
| 181 | `AutoSendService › new Error()` | `登录账号或直播间已变化，请重新创建任务` |  |
| 185 | `AutoSendService › new Error()` | `任务已变化` |  |
| 188 | `AutoSendService › new Error()` | `发送权限或字数上限已变化，请重新创建任务` |  |
| 221 | `AutoSendService › new Error()` | `该表情已不可用，请重新选择` |  |
| 239 | `AutoSendService › new Error()` | `任务或词典已变化，请重新继续` |  |
| 255 | `AutoSendService › task.state.error` | `词典已更新，已暂停。继续时重新处理未发送段落；恢复被替换的原文需重新创建任务。` |  |
| 264 | ⚙ `AutoSendService › 比较` | `等待回复` |  |
| 264 | `AutoSendService › task.state.reaction` | `回复已取消` |  |
| 284 | `AutoSendService › task.state.reason` | `${{ anchor: '主播发送弹幕', title: '标题改变', live: '主播开播' }[when]}，已${rule.action === 'stop' ? '停止' : '暂停'}` |  |
| 286 | `AutoSendService › task.state.reaction` | `等待回复` |  |
| 297 | `AutoSendService › new Error()` | `回复超过字数上限` |  |
| 298 | `AutoSendService › task.state.reaction` | `正在回复` |  |
| 300 | `AutoSendService › task.state.reaction` | `回复已提交：${result.warning}` |  |
| 300 | `AutoSendService › task.state.reaction` | `已回复一次` |  |
| 301 | `AutoSendService › task.state.reaction` | `回复已取消` |  |
| 301 | `AutoSendService › task.state.reaction` | `回复失败，未重试：${error instanceof Error ? error.message : String(error)}` |  |

### [main/bili/auth.ts](../src/main/bili/auth.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 67 | `AuthService › new Error()` | `会话已变化，请重新连接` |  |
| 105 | `AuthService › new Error()` | `获取登录状态失败：${res.message} [${res.code}]` |  |
| 122 | `AuthService › new Error()` | `登录请求已取消` |  |
| 133 | `AuthService › new Error()` | `扫码登录失败：${data.message} [${data.code}]` |  |
| 150 | `AuthService › new Error()` | `扫码成功但未能获取登录信息` |  |

### [main/bili/community.ts](../src/main/bili/community.ts)（25）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 22 | `parseFollowing › new Error()` | `关注列表格式变化，请刷新重试` |  |
| 29 | `parseFollowing › name` | `主播 ${uid}` |  |
| 38 | `parseFollowingPage › new Error()` | `关注列表格式变化，请刷新重试` |  |
| 45 | `parseFollowingPage › name` | `主播 ${uid}` |  |
| 53 | `parseMedals › new Error()` | `粉丝牌列表格式变化，请刷新重试` |  |
| 62 | `parseMedals › anchorName` | `主播 ${anchorUid}` |  |
| 71 | `parseCommunityUser › new Error()` | `用户信息已变化，请重新打开` |  |
| 72 | `parseCommunityUser › name` | `神秘观众` |  |
| 72 | `parseCommunityUser › description` | `该用户隐藏了身份` |  |
| 74 | `parseCommunityUser › name` | `用户 ${uid}` |  |
| 137 | `CommunityService › new Error()` | `请先登录后再使用此功能` |  |
| 139 | `CommunityService › new Error()` | `登录账号已变化，请重新打开面板` |  |
| 145 | `CommunityService › new Error()` | `无效的直播间号` |  |
| 147 | `CommunityService › new Error()` | `直播间已关闭，请重新打开` |  |
| 167 | `CommunityService › new Error()` | `请输入有效的直播间号或链接` |  |
| 171 | `CommunityService › new Error()` | `未找到这个直播间` |  |
| 185 | `CommunityService › new Error()` | `无效的关注列表页码` |  |
| 194 | `CommunityService › new Error()` | `该观众暂无可查看的用户信息` |  |
| 205 | `CommunityService › new Error()` | `无效的榜单类型` |  |
| 215 | `CommunityService › new Error()` | `无效的粉丝牌页码` |  |
| 221 | `CommunityService › new Error()` | `粉丝牌已更新，请重新读取` |  |
| 228 | `CommunityService › new Error()` | `无效的粉丝牌` |  |
| 229 | `CommunityService › new Error()` | `粉丝牌正在切换，请稍后再试` |  |
| 234 | `CommunityService › new Error()` | `请先从粉丝牌列表选择一枚牌子` |  |
| 236 | `CommunityService › new Error()` | `这枚粉丝牌已不在列表中，请刷新后重试` |  |

### [main/bili/cookies.ts](../src/main/bili/cookies.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 67 | `CookieJar › message` | `登录加密失败，旧明文已移除，本次登录仅在内存中保留。` |  |
| 73 | `CookieJar › message` | `本地登录信息无法读取，请重新登录。原文件未删除。` |  |
| 100 | `CookieJar › message` | `系统加密暂不可用，登录仅在本次运行中保留，重启后需要重新登录。` |  |
| 103 | `CookieJar › message` | `本地登录信息保存失败，请检查磁盘或权限。` |  |

### [main/bili/danmaku.ts](../src/main/bili/danmaku.ts)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 68 | `DanmakuSender › new Error()` | `登录账号已变化，请重新打开表情面板` |  |
| 70 | `DanmakuSender › new Error()` | `登录后才能获取账号的直播表情` |  |
| 78 | `DanmakuSender › new Error()` | `登录账号已变化，请重新打开表情面板` |  |
| 134 | `DanmakuSender › new Error()` | `无效的表情标识` |  |
| 140 | `DanmakuSender › reason` | `登录后才能发送弹幕` |  |
| 156 | `DanmakuSender › new Error()` | `该直播间有一条弹幕正在发送，请稍后再试` |  |
| 160 | `DanmakuSender › new Error()` | `登录后才能发送弹幕` |  |
| 163 | `DanmakuSender › new Error()` | `登录账号已变化，未发送弹幕` |  |
| 174 | `DanmakuSender › new Error()` | `该表情未解锁或已不可用，请刷新表情列表` |  |
| 178 | `DanmakuSender › new Error()` | `无效的弹幕内容` |  |
| 180 | `DanmakuSender › new Error()` | `弹幕内容不能为空` |  |
| 187 | `DanmakuSender › new Error()` | `弹幕太长了（${length}/${override}）` |  |
| 190 | `DanmakuSender › new Error()` | `发送太快了，请 ${Math.ceil(wait / 1000)} 秒后再试` |  |
| 203 | `DanmakuSender › new Error()` | `发送失败` |  |
| 208 | `DanmakuSender › warning` | `这个表情被当作文字发出了，可能已失去使用权限，请刷新表情列表` |  |
| 212 | `DanmakuSender › warning` | `弹幕可能含屏蔽词，只有你自己能看到` |  |
| 219 | `DanmakuSender › new Error()` | `无效的直播间号` |  |

### [main/bili/dynamics.ts](../src/main/bili/dynamics.ts)（13）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 103 | `content › new Error()` | `动态 id 无效` |  |
| 106 | `content › new Error()` | `动态作者无效` |  |
| 114 | `content › new Error()` | `视频 bvid 无效` |  |
| 140 | `content › name` | `用户 ${uid}` |  |
| 143 | ⚙ `content › 比较` | `置顶` |  |
| 183 | `parseFeed › new Error()` | `动态列表格式变化` |  |
| 202 | `parseUpdateCount › new Error()` | `动态更新数格式变化` |  |
| 240 | `dynamicsGateway › new Error()` | `无效的动态基线` |  |
| 244 | `dynamicsGateway › new Error()` | `无效的动态分页` |  |
| 248 | `dynamicsGateway › new Error()` | `无效的用户` |  |
| 252 | `dynamicsGateway › new Error()` | `无效的用户` |  |
| 266 | `dynamicDetail › new Error()` | `无效的动态` |  |
| 269 | `dynamicDetail › new Error()` | `这条动态无法显示，可在 B 站查看` |  |

### [main/bili/emoticons.ts](../src/main/bili/emoticons.ts)（13）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 36 | ⚙ `parseChargeEmoticonPack › 比较` | `为TA充电` |  |
| 36 | `parseChargeEmoticonPack › unlockText` | `需要开通「${tierName}」` |  |
| 36 | `parseChargeEmoticonPack › unlockText` | `需要为主播充电` |  |
| 53 | `parseChargeEmoticonPack › name` | `充电表情` |  |
| 59 | `parseEmoticonPacks › new Error()` | `B 站返回的表情列表格式不正确` |  |
| 70 | `parseEmoticonPacks › 1` | `总督` |  |
| 70 | `parseEmoticonPacks › 2` | `提督` |  |
| 70 | `parseEmoticonPacks › 3` | `舰长` |  |
| 73 | `parseEmoticonPacks › unlockText` | `` 需要粉丝团${Number(raw.unlock_need_level) > 1 ? `等级 ${Number(raw.unlock_need_level)}` : '资格'} `` |  |
| 74 | `parseEmoticonPacks › unlockText` | `需要${guard}资格` |  |
| 74 | `parseEmoticonPacks › unlockText` | `此账号尚未解锁` |  |
| 75 | `parseEmoticonPacks › String()` | `表情` |  |
| 88 | `parseEmoticonPacks › String()` | `表情包` |  |

### [main/bili/gifts.ts](../src/main/bili/gifts.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 49 | `parseGiftV2 › action` | `投喂` |  |

### [main/bili/http.ts](../src/main/bili/http.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 80 | `biliData › hint` | `（触发风控，请稍后重试或先登录）` |  |
| 81 | `biliData › new BiliApiError()` | `B 站接口错误` |  |

### [main/bili/interactions.ts](../src/main/bili/interactions.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 67 | `parseInteraction › name` | `神秘观众` |  |

### [main/bili/live-discovery.ts](../src/main/bili/live-discovery.ts)（11）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 38 | `cards › new Error()` | `B 站直播列表格式变化` |  |
| 54 | `areaList › new Error()` | `B 站分区目录格式变化` |  |
| 80 | `parseLiveDiscovery › new Error()` | `B 站搜索结果格式变化` |  |
| 84 | `parseLiveDiscovery › new Error()` | `B 站搜索分页格式变化` |  |
| 90 | `parseLiveDiscovery › new Error()` | `B 站主播分页格式变化` |  |
| 96 | `liveSearchUrl › new Error()` | `搜索关键词过长` |  |
| 106 | `validate › new Error()` | `直播列表页码无效` |  |
| 109 | `validate › new Error()` | `请输入有效的搜索关键词` |  |
| 110 | `validate › new Error()` | `搜索类别无效` |  |
| 117 | `validate › new Error()` | `直播分区无效` |  |
| 182 | `LiveDiscoveryService › new Error()` | `直播查询繁忙，请稍后重试` |  |

### [main/bili/lottery.ts](../src/main/bili/lottery.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 16 | `parseAnchorLottery › conditions` | `` 赠送 ${gift}${giftCount > 1 ? ` ×${giftCount}` : ''} `` |  |
| 18 | `parseAnchorLottery › title` | `` 天选时刻：${award}${count > 1 ? ` ×${count}` : ''} `` |  |
| 18 | `parseAnchorLottery › title` | `天选时刻` |  |
| 29 | `parseRedPocket › title` | `人气红包：来自 ${sender}` |  |
| 29 | `parseRedPocket › title` | `人气红包` |  |

### [main/bili/parse.ts](../src/main/bili/parse.ts)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 302 | `parseCommand › String()` | `投喂` |  |
| 347 | `parseCommand › String()` | `月` |  |
| 359 | `parseCommand › system()` | `直播开始了` |  |
| 362 | `parseCommand › system()` | `直播结束了` |  |
| 374 | `parseCommand › system()` | `直播间被警告：${raw.msg ?? ''}` |  |
| 377 | `parseCommand › system()` | `直播被切断：${raw.msg ?? ''}` |  |
| 380 | `parseCommand › system()` | `主播开启了房间禁言` |  |
| 383 | `parseCommand › system()` | `主播取消了房间禁言` |  |

### [main/bili/replies.ts](../src/main/bili/replies.ts)（7）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 53 | `parseReply › name` | `用户 ${uid}` |  |
| 73 | `parseReplyPage › new Error()` | `评论格式变化` |  |
| 86 | `parseChildPage › new Error()` | `回复格式变化` |  |
| 114 | `parseEmotePackages › name` | `表情 ${id}` |  |
| 128 | ⚙ `parseChargeEmotePack › .replace() 比较` | `为主播` |  |
| 128 | ⚙ `parseChargeEmotePack › .replace() 比较` | `为 UP ` |  |
| 130 | `parseChargeEmotePack › name` | `充电表情` |  |

### [main/bili/revenue-api.ts](../src/main/bili/revenue-api.ts)（48）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 11 | `object › new Error()` | `B 站接口数据格式变化，请稍后重试` |  |
| 16 | `list › new Error()` | `B 站列表格式变化，请稍后重试` |  |
| 21 | `integer › new Error()` | `${label}无效` |  |
| 23 | `integer › new Error()` | `${label}无效` |  |
| 28 | `parseWallet › integer()` | `余额` |  |
| 56 | `parseGiftCatalog › name` | `礼物` |  |
| 59 | `parseGiftCatalog › String()` | `其他` |  |
| 94 | `parseGiftCatalog › tip` | `B 站显示此选项尚未解锁` |  |
| 118 | `panelGift › integer()` | `礼物 ID` |  |
| 120 | `panelGift › integer()` | `礼物价格` |  |
| 128 | `panelGift › locked()` | `收集亲密度后才能赠送` |  |
| 130 | `panelGift › locked()` | `大航海需要独立购买流程，请在 B 站操作` |  |
| 130 | `panelGift › String()` | `此礼物会开通大航海` |  |
| 132 | `panelGift › locked()` | `红包请在 B 站直播间发送` |  |
| 133 | `panelGift › locked()` | `此礼物需在 B 站的专属页面操作` |  |
| 135 | `panelGift › locked()` | `${tips}（需在 B 站购买）` |  |
| 135 | `panelGift › locked()` | `此礼物需要独立购买流程，请在 B 站操作` |  |
| 137 | `panelGift › locked()` | `此礼物的赠送方式暂不支持` |  |
| 138 | `panelGift › locked()` | `暂不支持此类礼物` |  |
| 139 | `panelGift › locked()` | `抽奖类礼物暂不支持` |  |
| 140 | `panelGift › locked()` | `此礼物无法直接赠送` |  |
| 141 | `panelGift › integer()` | `礼物数量上限` |  |
| 142 | `panelGift › warning` | `B 站将此礼物标记为当前不可用` |  |
| 143 | `panelGift › notice` | `送出后会加入该主播的粉丝团` |  |
| 178 | `parseBag › integer()` | `背包数量` |  |
| 179 | `parseBag › integer()` | `礼物过期时间` |  |
| 182 | `parseBag › integer()` | `背包赠送上限` |  |
| 183 | `parseBag › integer()` | `礼物 ID` |  |
| 184 | `parseBag › integer()` | `背包礼物原价` |  |
| 186 | `parseBag › integer()` | `背包 ID` |  |
| 196 | `parseSuperChatConfig › String()` | `账号暂时无法发送醒目留言` |  |
| 198 | `parseSuperChatConfig › integer()` | `SC 兑换比例` |  |
| 198 | `parseSuperChatConfig › new Error()` | `SC 兑换比例变化，暂不支持发送` |  |
| 201 | `parseSuperChatConfig › integer()` | `SC 价格` |  |
| 206 | `parseSuperChatConfig › integer()` | `SC 等级` |  |
| 207 | `parseSuperChatConfig › new Error()` | `¥${price} 档位的 SC 等级字段异常：${JSON.stringify(tier.level)}` |  |
| 209 | `parseSuperChatConfig › integer()` | `SC 档位 ID` |  |
| 210 | `parseSuperChatConfig › integer()` | `SC 字数限制` |  |
| 210 | `parseSuperChatConfig › integer()` | `SC 展示时长` |  |
| 218 | `parseSuperChatConfig › reason` | `该 SC 档位当前不可购买` |  |
| 229 | `parseReceipt › message` | `电池余额不足：${response.message \|\| response.msg \|\| '未完成支付'} [${response.code}]` |  |
| 230 | `parseReceipt › message` | `发送被拒绝` |  |
| 231 | `parseReceipt › message` | `礼物赠送请求已受理，请以直播间记录为准` |  |
| 236 | `parseReceipt › message` | `SC 订单已支付并派发，请以直播间记录为准` |  |
| 238 | `parseReceipt › message` | `SC 订单已受理，正在等待派发或审核，请勿重复付款` |  |
| 240 | `parseReceipt › message` | `SC 支付失败` |  |
| 242 | `parseReceipt › message` | `订单状态待核实，请先到 B 站查看订单记录，勿重复付款` |  |
| 287 | ⚙ `superChatNotOpened › .includes() 比较` | `未开通` |  |

### [main/bili/revenue.ts](../src/main/bili/revenue.ts)（45）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 69 | `RevenueService › integer()` | `房间号` |  |
| 70 | `RevenueService › new Error()` | `无效的赠送类型` |  |
| 73 | `RevenueService › integer()` | `主播 UID` |  |
| 82 | `RevenueService › integer()` | `余额` |  |
| 89 | `RevenueService › new Error()` | `有一笔赠送正在处理，请稍后再试` |  |
| 98 | `RevenueService › new Error()` | `确认已失效，未发送` |  |
| 99 | `RevenueService › new Error()` | `账号或房间状态已变化，请重新确认` |  |
| 111 | `RevenueService › new Error()` | `有一笔赠送正在处理，请勿重复点击` |  |
| 113 | `RevenueService › new Error()` | `确认已失效或已使用，请重新核对赠送信息` |  |
| 116 | `RevenueService › new Error()` | `确认已过期，请重新核对金额和余额` |  |
| 118 | `RevenueService › new Error()` | `请输入本次人民币合计金额以确认大额支付` |  |
| 129 | `RevenueService › new Error()` | `登录账号已变化，请重新确认` |  |
| 133 | `RevenueService › new Error()` | `礼物、价格或收件主播发生变化，请重新确认` |  |
| 137 | `RevenueService › new Error()` | `登录或房间状态已变化，请重新确认` |  |
| 139 | `RevenueService › new Error()` | `确认已失效，未发送` |  |
| 140 | `RevenueService › new Error()` | `确认已过期，请重新核对金额和余额` |  |
| 148 | `RevenueService › new Error()` | `确认已失效，未发送` |  |
| 158 | `RevenueService › message` | `赠送请求已发出，但结果无法确认。请先到 B 站查看余额和订单记录，勿重复赠送或付款` |  |
| 181 | `RevenueService › receipt.refreshWarning` | `赠送结果已保留，余额或背包刷新失败，请到 B 站核实` |  |
| 189 | `RevenueService › receipt.superChatEligibilityError` | `SC 资格刷新失败，请手动刷新；赠送结果仍以上方订单状态为准` |  |
| 198 | `RevenueService › new Error()` | `无效的赠送请求` |  |
| 199 | `RevenueService › integer()` | `房间号` |  |
| 201 | `RevenueService › new Error()` | `SC 内容不能为空` |  |
| 203 | `RevenueService › new Error()` | `无效的赠送请求` |  |
| 204 | `RevenueService › integer()` | `SC 金额` |  |
| 206 | `RevenueService › integer()` | `SC 档位` |  |
| 208 | `RevenueService › new Error()` | `无效的赠送类型` |  |
| 209 | `RevenueService › integer()` | `礼物 ID` |  |
| 210 | `RevenueService › integer()` | `礼物数量` |  |
| 211 | `RevenueService › integer()` | `背包 ID` |  |
| 231 | `RevenueService › new Error()` | `这个直播间不支持自定义 SC 金额` |  |
| 235 | `RevenueService › integer()` | `SC 总价` |  |
| 236 | `RevenueService › description` | `醒目留言 SC · 自定义 ${request.customBatteries} 电池` |  |
| 237 | `RevenueService › notices.push()` | `自定义金额按 ¥${tier.price} 档位发送：最多 ${tier.maxLength} 字，展示时长与该档位相同。` |  |
| 240 | `RevenueService › notices.push()` | `实验性功能：这个金额不是整十电池，B 站网页端不允许这样输入。服务器可能拒绝，也可能照此扣款或按别的金额处理，结果未知，请到 B 站核对订单和余额。` |  |
| 244 | `RevenueService › new Error()` | `该 SC 价格档位已不可用，请刷新` |  |
| 247 | `RevenueService › integer()` | `SC 总价` |  |
| 248 | `RevenueService › description` | `醒目留言 SC · ¥${tier.price}` |  |
| 250 | `RevenueService › notices.push()` | `B 站档位说明：${tier.eligibility.description}` |  |
| 251 | `RevenueService › new Error()` | `SC 内容过长（${request.text.length}/${tier.maxLength}）` |  |
| 260 | `RevenueService › new Error()` | `礼物已不可用，请刷新礼物列表` |  |
| 262 | `RevenueService › new Error()` | `礼物数量超过上限（${gift.maxQuantity}）` |  |
| 263 | `RevenueService › notices.push()` | `B 站提示：${gift.warning}。能否赠送由 B 站服务器决定，被拒绝时不会扣费。` |  |
| 265 | `RevenueService › integer()` | `礼物总价` |  |
| 279 | `RevenueService › new Error()` | `电池余额不足，请先在 B 站充值后刷新` |  |

### [main/bili/stream.ts](../src/main/bili/stream.ts)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 49 | `parseRoundPlay › new Error()` | `轮播视频暂未提供可播放的 MP4 地址` |  |
| 53 | `parseRoundPlay › new Error()` | `轮播视频暂不可用，请稍后重试` |  |
| 85 | `parsePlayInfo › new Error()` | `主播未开播` |  |
| 85 | `parsePlayInfo › new Error()` | `没有取到直播流，请稍后重试` |  |
| 96 | `parsePlayInfo › new Error()` | `这个直播间只提供 ${needs} 画面，这台电脑不支持解码（需要显卡硬件解码）` | 34 / 30 |
| 97 | `parsePlayInfo › new Error()` | `这个直播间目前只提供本应用暂不支持的直播流（${[...new Set(unknown)].join('、') \|\| '未知格式'}）` |  |
| 100 | `parsePlayInfo › new Error()` | `没有可用的直播流地址` |  |
| 149 | `getPlayInfo › new Error()` | `轮播暂未开始或正在切换视频，请稍后重试` |  |

### [main/bili/wbi.ts](../src/main/bili/wbi.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 38 | `readMixinKey › new Error()` | `无法获取 wbi 签名密钥` |  |

### [main/boot.ts](../src/main/boot.ts)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 42 | `start › console.error()` | `[update] 读取已下载的更新失败，使用安装包自带的版本` |  |
| 49 | `start › console.error()` | `[update] 记录更新状态失败` |  |
| 60 | `start › console.error()` | `[update] ${running} 无法加载，回到安装包自带的版本` |  |

### [main/buffered-archive.ts](../src/main/buffered-archive.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 19 | `ArchiveOverflowError › super()` | `本地记录持续保存失败，已丢弃最早的 ${dropped} 条未保存消息以限制内存占用` |  |

### [main/data-ipc.ts](../src/main/data-ipc.ts)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 23 | `registerPreferencesIpc › title` | `导出设置` |  |
| 23 | `registerPreferencesIpc › name` | `Kaleido 设置` |  |
| 31 | `registerPreferencesIpc › title` | `导入设置` |  |
| 31 | `registerPreferencesIpc › name` | `Kaleido 设置` |  |
| 40 | `registerPreferencesIpc › new Error()` | `还没有导入前的设置备份` |  |
| 67 | `registerHistoryIpc › new Error()` | `无效的导出设置` |  |
| 68 | `registerHistoryIpc › title` | `导出本地记录` |  |
| 86 | `registerLedgerIpc › new Error()` | `没有可导出的记录` |  |
| 87 | `registerLedgerIpc › title` | `导出消费账本` |  |
| 88 | `registerLedgerIpc › join()` | `Kaleido-消费账本-${dayKey(Date.now())}.csv` |  |

### [main/dynamic-interactions.ts](../src/main/dynamic-interactions.ts)（20）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 30 | `page › new Error()` | `无效的页码` |  |
| 34 | `target › new Error()` | `这条动态不能在这里查看评论` |  |
| 37 | `rpid › what 的默认值` | `评论` |  |
| 38 | `rpid › new Error()` | `无效的${what}` |  |
| 43 | `fresh › new Error()` | `无效的刷新请求` |  |
| 93 | `DynamicInteractions › new Error()` | `无效的 UP` |  |
| 114 | `DynamicInteractions › new Error()` | `请先登录` |  |
| 116 | `DynamicInteractions › new Error()` | `登录账号已变化，请重新打开` |  |
| 122 | `DynamicInteractions › new Error()` | `无效的动态` |  |
| 131 | `DynamicInteractions › new Error()` | `无效的动态` |  |
| 132 | `DynamicInteractions › new Error()` | `正在处理上一次点赞` |  |
| 145 | `DynamicInteractions › new Error()` | `无效的排序` |  |
| 162 | `DynamicInteractions › new Error()` | `无效的操作` |  |
| 164 | `DynamicInteractions › new Error()` | `正在处理上一次点赞` |  |
| 176 | `DynamicInteractions › new Error()` | `评论最多 ${MAX_REPLY_LENGTH} 字` |  |
| 176 | `DynamicInteractions › new Error()` | `评论不能为空` |  |
| 180 | `DynamicInteractions › rpid()` | `回复对象` |  |
| 180 | `DynamicInteractions › rpid()` | `回复对象` |  |
| 182 | `DynamicInteractions › new Error()` | `正在发布上一条评论` |  |
| 183 | `DynamicInteractions › new Error()` | `发得太快了，请稍等几秒` |  |

### [main/dynamics-monitor.ts](../src/main/dynamics-monitor.ts)（17）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 148 | `DynamicsMonitor › new Error()` | `无效的收藏列表` |  |
| 204 | `DynamicsMonitor › name` | `直播间 ${a.roomId}` |  |
| 259 | `DynamicsMonitor › this.log()` | `批量识别主播失败，改为逐个识别：${error instanceof Error ? error.message : String(error)}` |  |
| 269 | `DynamicsMonitor › new Error()` | `没有主播 uid` |  |
| 332 | `DynamicsMonitor › this.log()` | `B 站限制了查询 [${code}]，${minutes} 分钟后重试` |  |
| 335 | `DynamicsMonitor › this.log()` | `登录已失效，暂停动态查询` |  |
| 336 | `DynamicsMonitor › this.log()` | `查询失败，下一轮重试：${error instanceof Error ? error.message : String(error)}` |  |
| 412 | `DynamicsMonitor › new Error()` | `无效的动态列表` |  |
| 481 | `DynamicsMonitor › this.log()` | `已建立动态基线，缓存 ${this.data.items.length} 条收藏动态` |  |
| 488 | `DynamicsMonitor › this.log()` | `关注动态没有更新` |  |
| 508 | `DynamicsMonitor › this.log()` | `关注动态更新 ${count} 条，读取 ${pages.length} 页，收藏新动态 ${added.length} 条，提醒 ${remind.length} 条` |  |
| 537 | `DynamicsMonitor › new Error()` | `B 站暂时限制了查询，${clock(this.pausedUntil!)} 后重试` |  |
| 540 | `DynamicsMonitor › new Error()` | `请先开启动态提醒并登录` |  |
| 541 | `DynamicsMonitor › new Error()` | `还在第一次读取，请稍后再试` |  |
| 570 | `DynamicsMonitor › new Error()` | `无效的用户` |  |
| 571 | `DynamicsMonitor › new Error()` | `这个账号不在收藏里` |  |
| 592 | `DynamicsMonitor › new Error()` | `无效的用户` |  |

### [main/exit-guard.ts](../src/main/exit-guard.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 10 | `describeActiveWork › lines.push()` | `有一笔付款正在提交，结果可能看不到` |  |
| 13 | `describeActiveWork › lines.push()` | `${sc} 个预约 SC 会被取消` |  |
| 14 | `describeActiveWork › lines.push()` | `${danmaku} 个预约弹幕会被取消` |  |
| 15 | `describeActiveWork › lines.push()` | `${work.recordings} 个直播间正在录像，会就此停止` |  |

### [main/full-speed.ts](../src/main/full-speed.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 88 | `createFullSpeed › deps.log()` | `[full-speed] 未能设置：${refused.join('、')}` |  |
| 90 | `createFullSpeed › deps.log()` | `[full-speed] 未能运行：${error instanceof Error ? error.message : String(error)}` |  |

### [main/index.ts](../src/main/index.ts)（30）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 91 | `installDiagnostics()` | `（安装包 ${boot.baseVersion}）` |  |
| 93 | `console.warn()` | `[update] ${boot.failed.version} 没能启动，已回到 ${appVersion()}` |  |
| 110 | `traceStartup()` | `Electron 就绪` |  |
| 128 | `reportArchiveError › message` | `本地记录保存失败，未保存消息保留在内存中，将在下次保存时重试` |  |
| 165 | `ledger › mainWindow.webContents.send()` | `消费账本写入失败，付款本身不受影响；请检查磁盘空间或权限，并以 B 站记录为准` |  |
| 173 | `revenue › new Error()` | `请先登录后再赠送礼物或发送 SC` |  |
| 224 | `recorder › title` | `选择保存录像的文件夹` |  |
| 282 | `new Error()` | `无效的预览参数` |  |
| 329 | `reservations › showNotification()` | `预约 SC 即将发送` |  |
| 329 | `reservations › showNotification()` | `${item.anchorName} · ¥${item.price}，约 10 秒后付款；点击回到应用可取消` |  |
| 342 | `new Error()` | `登录账号已变化，请重新确认` |  |
| 368 | `liveMonitor › showNotification()` | `${notice.name} 开播了` |  |
| 368 | `liveMonitor › showNotification()` | `直播间 ${notice.roomId}` |  |
| 435 | `new Error()` | `无效的直播查询` |  |
| 478 | `options › title` | `选择保存弹幕记录的文件夹` |  |
| 506 | `new Error()` | `这个版本不能在应用内更新，请到发布页下载` |  |
| 516 | `new Error()` | `无效的直播间号` |  |
| 536 | `new Error()` | `无效的直播间` |  |
| 547 | `new Error()` | `无效的复制内容` |  |
| 604 | `new Error()` | `无效的直播间` |  |
| 628 | `new Error()` | `付款正在处理，请等待结果后再关闭直播间` |  |
| 634 | `new Error()` | `直播间未打开` |  |
| 651 | `sendRoomCheck › new Error()` | `直播间已关闭，未发送弹幕` |  |
| 654 | `sendRoomCheck › new Error()` | `直播间已关闭，未发送弹幕` |  |
| 666 | `message` | `未发送：${err instanceof Error ? err.message : String(err)}` |  |
| 671 | `new Error()` | `无效的全屏设置` |  |
| 678 | `new Error()` | `请先在主窗口打开这个直播间` |  |
| 682 | `title` | `直播间 ${info.roomId}` |  |
| 688 | `new Error()` | `请先在主窗口打开这个直播间` |  |
| 689 | `state › overlay.open()` | `直播间 ${info.roomId}` |  |

### [main/layered-window.ts](../src/main/layered-window.ts)（9）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 18 | `createLayeredWindow › trace()` | `窗口创建` |  |
| 20 | `createLayeredWindow › trace()` | `界面视图创建` |  |
| 40 | `createLayeredWindow › label` | `复制` |  |
| 45 | `createLayeredWindow › label` | `撤销` |  |
| 46 | `createLayeredWindow › label` | `重做` |  |
| 48 | `createLayeredWindow › label` | `剪切` |  |
| 49 | `createLayeredWindow › label` | `复制` |  |
| 50 | `createLayeredWindow › label` | `粘贴` |  |
| 52 | `createLayeredWindow › label` | `全选` |  |

### [main/ledger-db.ts](../src/main/ledger-db.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 29 | `SqliteLedgerDb › new Error()` | `账本读取进程异常退出 (${code})` |  |

### [main/ledger.ts](../src/main/ledger.ts)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 38 | `INTERRUPTED_MESSAGE` | `应用在提交付款时退出，结果未知。请到 B 站核实余额和订单，勿直接重复付款` |  |
| 62 | `LedgerService › new Error()` | `消费账本暂时无法读取，请检查磁盘后重试` |  |
| 146 | `LedgerService › new Error()` | `找不到这条记录` |  |
| 147 | `LedgerService › new Error()` | `无效的核实结果` |  |
| 148 | `LedgerService › new Error()` | `只有待核实的记录可以标记核实结果` |  |
| 149 | `LedgerService › new Error()` | `备注最多 ${MAX_LEDGER_NOTE} 字` |  |
| 165 | `LedgerService › new Error()` | `账本尚未读取，请稍后重试` |  |
| 166 | `LedgerService › new Error()` | `无效的账本设置（提醒线须为 0–1,000,000 元）` |  |
| 176 | `LedgerService › new Error()` | `账本尚未读取，请稍后重试` |  |
| 177 | `LedgerService › new Error()` | `有付款正在提交，请等结果出来后再清空` |  |

### [main/live-monitor.ts](../src/main/live-monitor.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 62 | `LiveMonitor › new Error()` | `无效的收藏列表` |  |
| 148 | `LiveMonitor › name` | `直播间 ${info.roomId}` |  |

### [main/lottery.ts](../src/main/lottery.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 109 | `LotteryService › console.warn()` | `[lottery] B 站要求验证（-352），抽奖补查询暂停 5 分钟，实时推送继续工作` |  |

### [main/overlay-window.ts](../src/main/overlay-window.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 22 | `createPopoutWindow › title` | `小窗播放` |  |
| 64 | `createOverlayWindow › title` | `置顶弹幕` |  |

### [main/overlay.ts](../src/main/overlay.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 194 | `OverlayService › new Error()` | `无效的锁定状态` |  |
| 195 | `OverlayService › new Error()` | `置顶弹幕窗没有打开` |  |
| 207 | `OverlayService › new Error()` | `无效的置顶弹幕窗设置` |  |
| 218 | `OverlayService › new Error()` | `当前无法调整画面位置` |  |

### [main/payment-consent.ts](../src/main/payment-consent.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 32 | `PaymentConsentStore › new Error()` | `无效的付款设置` |  |
| 38 | `PaymentConsentStore › new Error()` | `付款功能已在本次运行中关闭，但保存失败，下次启动可能恢复为启用：${error instanceof Error ? error.message : String(error)}` | 34 / 30 |

### [main/playback.ts](../src/main/playback.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 9 | `PlaybackCoordinator › new Error()` | `无效的播放请求` |  |
| 35 | `PlaybackPolicy › new Error()` | `已播放 ${this.playing.size} 路，请先暂停一个房间或调整播放上限` |  |
| 44 | `PlaybackPolicy › new Error()` | `播放上限须为正整数或不限` |  |
| 54 | `PlaybackPolicy › new Error()` | `无效的播放模式` |  |

### [main/player-dom.ts](../src/main/player-dom.ts)（2）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 65 | `createDomPlayerHost › new Error()` | `只有主窗口可以选择画面模式` |  |
| 91 | `createDomPlayerHost › title` | `小窗播放` |  |

### [main/player-runtime.ts](../src/main/player-runtime.ts)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 50 | `createPlayerRuntime › new Error()` | `播放状态已变化，请刷新诊断后再试` |  |
| 53 | `createPlayerRuntime › new Error()` | `当前没有可切换的备用线路` |  |
| 58 | `createPlayerRuntime › new Error()` | `当前清晰度没有该编码` |  |
| 82 | `createPlayerRuntime › new Error()` | `找不到播放器所在窗口` |  |
| 106 | `createPlayerRuntime › new Error()` | `播放已停止` |  |
| 127 | `createPlayerRuntime › new Error()` | `播放已停止或选流参数无效` |  |

### [main/player-view.ts](../src/main/player-view.ts)（8）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 74 | `PlayerViewService › title` | `直播间 ${s.roomId}` |  |
| 113 | `PlayerViewService › new Error()` | `播放器已关闭` |  |
| 114 | `PlayerViewService › new Error()` | `无效的播放器位置` |  |
| 128 | `PlayerViewService › new Error()` | `无效的播放器位置` |  |
| 129 | `PlayerViewService › new Error()` | `无效的播放器显示策略` |  |
| 130 | `PlayerViewService › new Error()` | `无效的播放器全屏状态` |  |
| 131 | `PlayerViewService › new Error()` | `无效的播放器范围` |  |
| 269 | `PlayerViewService › title` | `直播间 ${room.roomId}` |  |

### [main/popout.ts](../src/main/popout.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 51 | `PopoutService › title` | `直播间 ${room.roomId}` |  |

### [main/preferences-files.ts](../src/main/preferences-files.ts)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `readPreferences › new Error()` | `设置文件超过 2 MB，无法导入` |  |
| 18 | `readPreferences › new Error()` | `这不是有效的 JSON 设置文件` |  |
| 25 | `writePreferences › new Error()` | `设置内容超过 2 MB，无法导出` |  |

### [main/recorder/capture.ts](../src/main/recorder/capture.ts)（7）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 86 | `captureFlv › error` | `所有线路都连接失败` |  |
| 98 | `captureFlv › error` | `不是 FLV 直播流` |  |
| 181 | `parseMediaPlaylist › list.unsupported` | `直播流已加密` |  |
| 182 | `parseMediaPlaylist › list.unsupported` | `不支持按字节范围分段的直播流` |  |
| 268 | `captureHls › error` | `直播流列表读取失败` |  |
| 276 | `captureHls › error` | `直播流列表无法识别` |  |
| 287 | `captureHls › error` | `直播流初始化段读取失败` |  |

### [main/recorder/flv.ts](../src/main/recorder/flv.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 135 | `FlvRemuxer › new FlvError()` | `不是 FLV 直播流` |  |
| 138 | `FlvRemuxer › new FlvError()` | `不支持的 FLV 文件头` |  |
| 148 | `FlvRemuxer › new FlvError()` | `直播流数据已损坏` |  |
| 335 | `inspectFlv › new FlvError()` | `不是 FLV 文件` |  |

### [main/recorder/part.ts](../src/main/recorder/part.ts)（4）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 12 | `diskError › new DiskError()` | `磁盘已满` |  |
| 12 | `diskError › new DiskError()` | `没有写入保存位置的权限` |  |
| 12 | `diskError › new DiskError()` | `保存位置不存在` |  |
| 12 | `diskError › new DiskError()` | `写入失败（${code ?? (error instanceof Error ? error.message : String(error))}）` |  |

### [main/recorder/recorder.ts](../src/main/recorder/recorder.ts)（7）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 180 | `Recorder › new Error()` | `最多同时录 ${MAX_RECORDINGS} 个直播间` |  |
| 317 | `Recorder › session.failure` | `磁盘剩余空间不足 1 GB，${saved ? '录像已停止' : '没有开始录像'}` |  |
| 326 | `Recorder › session.failure` | `${result.end === 'disk' ? result.error : text(refused!.reason)}，录像已停止` |  |
| 332 | `Recorder › problem` | `直播流中断` |  |
| 343 | `Recorder › session.failure` | `这个直播间现在没有可以保存的直播流` |  |
| 344 | `Recorder › session.failure` | `没有找到这个直播间` |  |
| 438 | `Recorder › session.failure` | `磁盘剩余空间不足 1 GB，录像已停止` |  |

### [main/recorder/service.ts](../src/main/recorder/service.ts)（10）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 76 | `createRecorderService › waitingSaveError` | `等待录像的更改尚未保存：${String(error)}` |  |
| 95 | `createRecorderService › new Error()` | `无效的直播间` |  |
| 96 | `createRecorderService › new Error()` | `无效的录像设置` |  |
| 102 | `createRecorderService › new Error()` | `无效的直播间` |  |
| 111 | `createRecorderService › new Error()` | `无效的直播间` |  |
| 116 | `createRecorderService › new Error()` | `自动录像最多 ${MAX_AUTO_RECORD_ROOMS} 个直播间` |  |
| 123 | `createRecorderService › new Error()` | `无效的录像设置` |  |
| 132 | `createRecorderService › new Error()` | `无效的文件夹` |  |
| 134 | `createRecorderService › new Error()` | `这个文件夹无法写入，请换一个位置` |  |
| 145 | `createRecorderService › new Error()` | `无效的直播间` |  |

### [main/risk-dictionary.ts](../src/main/risk-dictionary.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 15 | `RiskDictionaryStore › new Error()` | `词典正在保存，请稍后重试` |  |

### [main/risk-planner.ts](../src/main/risk-planner.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 16 | `RiskPlannerService › new Error()` | `风险检查已关闭` |  |
| 18 | `RiskPlannerService › new Error()` | `预览已更新` |  |
| 21 | `RiskPlannerService › new Error()` | `风险检查繁忙，请稍后重试` |  |
| 41 | `RiskPlannerService › new Error()` | `风险检查进程退出 (${code})` |  |
| 59 | `RiskPlannerService › new Error()` | `风险检查已关闭` |  |

### [main/risk-worker.ts](../src/main/risk-worker.ts)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 8 | `new Error()` | `内容最多 50000 字符` |  |
| 14 | `new Error()` | `无效的字数上限` |  |
| 17 | `new Error()` | `替换后的重复内容超过 ${limit} 字，请改用长文本拆分` |  |

### [main/rooms.ts](../src/main/rooms.ts)（3）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 173 | `RoomConnection › this.scheduleRetry()` | `连接已断开` |  |
| 283 | `RoomConnection › message` | `${reason}，${Math.round(delay / 1000)} 秒后重试` |  |
| 394 | `RoomManager › text` | `已手动刷新连接` |  |

### [main/sc-reservations.ts](../src/main/sc-reservations.ts)（57）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 42 | `payThroughRevenue › new Error()` | `账号、主播或金额与预约时不一致` |  |
| 45 | `payThroughRevenue › new Error()` | `付款前主播未在直播` |  |
| 133 | `ScReservationService › new Error()` | `应用正在退出` |  |
| 135 | `ScReservationService › new Error()` | `请先登录` |  |
| 138 | `ScReservationService › full` | `最多同时保留 ${limit} 个${request.action === 'superchat' ? ' SC ' : '弹幕'}预约` |  |
| 145 | `ScReservationService › new Error()` | `登录状态已变化，未设置预约` |  |
| 151 | `ScReservationService › new Error()` | `该 SC 档位已不可用，请刷新` |  |
| 154 | `ScReservationService › new Error()` | `SC 内容过长（${request.text.length}/${tier.maxLength}）` |  |
| 156 | `ScReservationService › new Error()` | `请输入金额 ${yuan(totalGold)} 以确认预约` |  |
| 157 | `ScReservationService › new Error()` | `电池余额不足，请先在 B 站充值` |  |
| 163 | `ScReservationService › new Error()` | `暂不支持预约弹幕` |  |
| 165 | `ScReservationService › new Error()` | `登录状态已变化，未设置预约` |  |
| 166 | `ScReservationService › new Error()` | `当前账号不能在这个直播间发送弹幕` |  |
| 168 | `ScReservationService › new Error()` | `弹幕太长了（${length}/${config.maxLength}）` |  |
| 174 | `ScReservationService › new Error()` | `主播正在直播。「开播时发送」需要在未开播时设置，现在可直接发送或改用定时` | 36 / 30 |
| 175 | `ScReservationService › new Error()` | `主播正在直播，「开播也算」已经没有意义。可以取消勾选，只检测改标题` | 33 / 30 |
| 182 | `ScReservationService › anchorName` | `直播间 ${room.roomId}` |  |
| 200 | `ScReservationService › new Error()` | `预约已结束` |  |
| 201 | `ScReservationService › new Error()` | `订单正在提交，无法取消` |  |
| 201 | `ScReservationService › new Error()` | `弹幕正在发送，无法取消` |  |
| 202 | `ScReservationService › this.finish()` | `已手动取消，未发送` |  |
| 224 | `ScReservationService › reason 的默认值` | `登录状态已变化，预约已取消` |  |
| 241 | `ScReservationService › this.reset()` | `应用已退出，预约已取消` |  |
| 335 | `ScReservationService › task.state.message` | `已检测到主播弹幕` |  |
| 335 | `ScReservationService › task.state.message` | `已检测到开播` |  |
| 335 | `ScReservationService › task.state.message` | `已检测到新标题「${title}」` |  |
| 350 | `ScReservationService › this.finish()` | `直播间主播信息与预约时不一致，未发送` |  |
| 359 | `ScReservationService › task.state.message` | `复核失败（${error instanceof Error ? error.message : String(error)}），继续等待` |  |
| 360 | `ScReservationService › task.state.message` | `复核时未在直播，继续等待` |  |
| 360 | `ScReservationService › task.state.message` | `复核时标题未变化或不含关键词，继续等待` |  |
| 368 | `ScReservationService › this.finish()` | `错过了预定时间（电脑可能休眠或应用被挂起），未发送` |  |
| 371 | `ScReservationService › task.state.message` | `正在核对直播间` |  |
| 376 | `ScReservationService › this.finish()` | `直播间主播信息与预约时不一致，未发送` |  |
| 377 | `ScReservationService › this.finish()` | `预定时间主播未在直播，未发送` |  |
| 379 | `ScReservationService › this.finish()` | `直播间状态查询失败（${err instanceof Error ? err.message : String(err)}），未发送` |  |
| 400 | `ScReservationService › this.finish()` | `登录账号已变化，未发送` |  |
| 415 | `ScReservationService › new Error()` | `预约已取消` |  |
| 416 | `ScReservationService › new Error()` | `登录账号已变化` |  |
| 420 | `ScReservationService › this.finish()` | `已发送，但${result.warning}` |  |
| 420 | `ScReservationService › this.finish()` | `弹幕已发送` |  |
| 424 | ⚙ `ScReservationService › 正则比较` | `/发送太快\|正在发送/` |  |
| 426 | `ScReservationService › this.finish()` | `发送结果不确定：${reason}` |  |
| 426 | `ScReservationService › this.finish()` | `未发送：${reason}` |  |
| 447 | `ScReservationService › this.finish()` | `登录账号已变化，未发送` |  |
| 450 | `ScReservationService › task.state.message` | `付款前再次核对直播间` |  |
| 457 | `ScReservationService › new Error()` | `直播间主播信息与预约时不一致` |  |
| 458 | `ScReservationService › new Error()` | `付款前主播未在直播` |  |
| 461 | `ScReservationService › new Error()` | `预约已取消或失效` |  |
| 462 | `ScReservationService › new Error()` | `预约已过期，未提交订单` |  |
| 463 | `ScReservationService › new Error()` | `登录账号已变化` |  |
| 474 | `ScReservationService › this.finish()` | `未发送：${err instanceof Error ? err.message : String(err)}` |  |
| 484 | `ScReservationService › this.finish()` | `付款倒计时已超时（电脑可能休眠或应用被挂起），未发送` |  |
| 495 | `ScReservationService › this.finish()` | `错过了预定时间（电脑可能休眠或应用被挂起），未发送` |  |
| 496 | `ScReservationService › this.finish()` | `预约已超过有效期，未发送` |  |
| 497 | `ScReservationService › this.finish()` | `有效期内未检测到主播弹幕，未发送` |  |
| 498 | `ScReservationService › this.finish()` | `有效期内未检测到开播，未发送` |  |
| 499 | `ScReservationService › this.finish()` | `有效期内未检测到改标题${trigger.orLive ? '或开播' : ''}，未发送` |  |

### [main/session-rank.ts](../src/main/session-rank.ts)（1）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 56 | `SessionRankService › name` | `匿名观众` |  |

### [main/settings.ts](../src/main/settings.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 70 | `SettingsStore › new Error()` | `无效的设置（保存间隔 5–300 秒，开播检查间隔 30–300 秒，动态检查间隔 60–600 秒，实时缓存每房间 100–50000 条，均须为整数）` | 77 / 30 |
| 93 | `SettingsStore › new Error()` | `无效的直播间` |  |
| 99 | `SettingsStore › new Error()` | `最多为 ${MAX_RECORD_ROOMS} 个直播间单独设置本地记录` |  |
| 111 | `SettingsStore › new Error()` | `无效的保留期限` |  |
| 117 | `SettingsStore › new Error()` | `最多为 ${MAX_RECORD_ROOMS} 个直播间单独设置保留期限` |  |

### [main/startup.ts](../src/main/startup.ts)（6）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 10 | `traceStartup()` | `入口执行` |  |
| 17 | `prepareStartup › shell` | `骨架就绪` |  |
| 17 | `prepareStartup › paint` | `内容首帧` |  |
| 17 | `prepareStartup › ready` | `主界面就绪` |  |
| 26 | `prepareStartup › traceStartup()` | `窗口显示` |  |
| 34 | `prepareStartup › traceStartup()` | `页面加载` |  |

### [main/storage.ts](../src/main/storage.ts)（12）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 69 | `moveRecords › new Error()` | `复制不完整` |  |
| 118 | `prepareRecords › problem` | `记录文件夹「${to}」现在无法使用（磁盘没有连接？），这一次的记录暂存在默认位置。那个文件夹恢复后重启应用，暂存的记录会自动并入其中。` |  |
| 121 | `prepareRecords › problem` | `原来的记录文件夹「${from}」现在无法使用（磁盘没有连接？），记录没有移动，这一次的记录暂存在默认位置。那个文件夹恢复后重启应用，会继续移动并并入暂存的记录。` |  |
| 124 | `prepareRecords › problem` | `。记录仍保存在原位置。` |  |
| 125 | `prepareRecords › problem` | `。本次记录暂存在默认位置，下次启动会重试迁移。` |  |
| 126 | `prepareRecords › fallback()` | `记录文件夹「${to}」无法写入` |  |
| 129 | `prepareRecords › problem` | `「${to}」里已经有一份记录（${RECORDS_FILE}），没有覆盖它。记录仍保存在原位置；请先移走那份文件，或换一个文件夹。` |  |
| 133 | `prepareRecords › fallback()` | `移动记录到「${to}」失败：${error instanceof Error ? error.message : String(error)}` |  |
| 141 | `prepareRecords › problem` | `记录已经在「${to}」，这一次也保存在那里；但新位置没能记下来（${error instanceof Error ? error.message : String(error)}），下次启动时会再记一次。` |  |
| 152 | `requestRecordsFolder › new Error()` | `请选择一个文件夹` |  |
| 153 | `requestRecordsFolder › new Error()` | `这个文件夹无法写入，请换一个` |  |
| 154 | `requestRecordsFolder › new Error()` | `这个文件夹里已经有一份记录（${RECORDS_FILE}），请先移走它或换一个文件夹` |  |

### [main/stream-proxy.ts](../src/main/stream-proxy.ts)（24）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 137 | `StreamProxy › new Error()` | `播放已停止` |  |
| 149 | `StreamProxy › new Error()` | `当前画质没有选定编码，请使用自动选择` |  |
| 163 | `StreamProxy › new Error()` | `直播流已刷新或停止` |  |
| 256 | `StreamProxy › failure()` | `另一个窗口已接管播放` |  |
| 257 | `StreamProxy › failure()` | `无效的直播流地址` |  |
| 258 | `StreamProxy › failure()` | `直播流已停止` |  |
| 265 | `StreamProxy › failure()` | `直播流已刷新或停止` |  |
| 274 | `StreamProxy › failure()` | `直播流已停止` |  |
| 275 | `StreamProxy › failure()` | `直播流已刷新或停止` |  |
| 276 | `StreamProxy › failure()` | `播放已停止` |  |
| 277 | `StreamProxy › failure()` | `播放房间已改变` |  |
| 281 | `StreamProxy › failure()` | `已播放 ${rooms.size} 路，请先暂停一个房间或调整播放上限` |  |
| 298 | `StreamProxy › failure()` | `无效的视频范围` |  |
| 314 | `StreamProxy › failure()` | `这条直播流只有声音，没有画面` |  |
| 329 | `StreamProxy › failure()` | `直播流已停止` |  |
| 329 | `StreamProxy › failure()` | `所有线路都连接失败，请稍后重试` |  |
| 356 | `StreamProxy › failure()` | `直播流已停止` |  |
| 356 | `StreamProxy › failure()` | `所有线路都连接失败，请稍后重试` |  |
| 371 | `StreamProxy › failure()` | `直播流已刷新或停止` |  |
| 373 | `StreamProxy › failure()` | `无效的视频范围` |  |
| 380 | `StreamProxy › failure()` | `直播流已停止` |  |
| 380 | `StreamProxy › failure()` | `直播分段读取失败` |  |
| 612 | `checkRoom › new Error()` | `无效的房间号` |  |
| 616 | `checkQn › new Error()` | `无效的清晰度` |  |

### [main/update-check.ts](../src/main/update-check.ts)（5）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 36 | `fetchManifest › new Error()` | `读取更新清单失败（${response.status}）` |  |
| 79 | `UpdateChecker › new Error()` | `无效的项目地址` |  |
| 88 | `UpdateChecker › new Error()` | `还没有发布的版本` |  |
| 88 | `UpdateChecker › new Error()` | `GitHub 返回 ${response.status}` |  |
| 108 | `UpdateChecker › new Error()` | `检查更新失败：${error instanceof Error ? error.message : String(error)}` |  |

### [main/update-install.ts](../src/main/update-install.ts)（18）

| 行 | 位置 | 文字 | 超出 |
| ---: | --- | --- | ---: |
| 45 | `UpdateInstaller › new Error()` | `已取消下载` |  |
| 48 | `UpdateInstaller › new Error()` | `无效的项目地址` |  |
| 49 | `UpdateInstaller › new Error()` | `无效的版本号` |  |
| 51 | `UpdateInstaller › new Error()` | `正在下载另一个版本` |  |
| 60 | `UpdateInstaller › new Error()` | `当前已经是 ${current}` |  |
| 63 | `UpdateInstaller › new Error()` | `下载更新失败：${error instanceof Error ? error.message : String(error)}` |  |
| 64 | `UpdateInstaller › new Error()` | `更新清单的签名不正确，已停止。请到发布页下载完整安装包。` |  |
| 66 | `UpdateInstaller › new Error()` | `这个版本需要重新下载安装，不能在应用内更新。` |  |
| 70 | `UpdateInstaller › new Error()` | `下载的文件和发布的不一致，已丢弃。请重试。` |  |
| 72 | `UpdateInstaller › new Error()` | `下载的文件无法解开，已丢弃。请重试。` |  |
| 73 | `UpdateInstaller › new Error()` | `下载的文件和发布的不一致，已丢弃。请重试。` |  |
| 84 | `UpdateInstaller › new Error()` | `保存更新失败：${error instanceof Error ? error.message : String(error)}` |  |
| 90 | `UpdateInstaller › new Error()` | `长时间没有收到数据` |  |
| 94 | `UpdateInstaller › new Error()` | `服务器返回 ${response.status}` |  |
| 104 | `UpdateInstaller › new Error()` | `文件比发布的大` |  |
| 111 | `UpdateInstaller › new Error()` | `已取消下载` |  |
| 112 | `UpdateInstaller › reason` | `长时间没有收到数据` |  |
| 113 | `UpdateInstaller › new Error()` | `下载更新失败：${reason}` |  |
