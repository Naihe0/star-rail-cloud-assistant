# 本地任务寻路和交互

在 Windows 分身的简中客户端中，Agent 核对要去的地方，再由规则或 Lumine 2 连续移动。两种模式都核对任务栏、目标和移动反馈，遇到交互提示就停。换任务、选地图锚点、决定是否跳过剧情和判断对话选项由 Agent 负责。用户接手前停掉所有输入。

## 从首屏开始

1. 按[分身说明](README.md#开始与收尾)核实本次窗口和账号。首次使用先[安装视觉环境和界面权重](../vision/README.md#首次设置)。本入口需要通用界面模型、OpenCV 和 NumPy，Lumine 2 可选。
2. 用 `node native/preview.mjs --route` 取得整幅压缩预览和一次性的 `reviewId`。预览应为 1280 × 720，实测客户区为 1920 × 1080。先看 `.local/native/preview.jpg`。核对账号别名、周期、任务名称和子目标，确认无登录提示、弹窗、菜单、战斗或资源操作。金色任务栏和未适配的布局交回 Agent。
3. 只在本机验证过视角方向、任务在委托范围内且移动免费可逆时，才可把下面的示例替换为本次核验内容，写入 `.local/native/leg-01.json`。`sceneId` 标识本段目标，不是游戏坐标。切换任务、目标、楼层或传送后重新预览。

```json
{
  "flow": "travel",
  "sessionId": "本次核实的账号别名",
  "cycleId": "本次服务器周期",
  "reviewId": "本次预览返回的24位小写十六进制值",
  "navigation": {
    "kind": "adventure",
    "sceneId": "courtyard-contact",
    "tone": "blue",
    "freeRoam": true,
    "costFree": true,
    "reversible": true,
    "allowMovement": true,
    "turnVerified": true,
    "allowDetour": true,
    "limit": 60,
    "timeoutMs": 60000
  }
}
```

单段命令为 `node native/run-reviewed.mjs .local/native/leg-01.json --live`。`adventure`、`activity` 和 `companion` 都支持已核实的蓝色追踪。游戏日志确认是同行任务且现场显示紫色星标时，使用 `kind: "companion"` 和 `tone: "purple"`。默认上限 60 次输入、60 秒，两者分别最多 180 次和 180 秒。预览最长有效 180 秒，从实际拍摄时刻起算。预览哈希、会话、进程和尺寸都要一致。首次核验和后续移动使用新的压缩图。每段重新建立跟踪，超过 500 毫秒的观察不能触发移动。

## 让 Lumine 2 负责整段导航

先查 [Windows 账号保护和现有绑定](README.md#保护日常使用的-windows-账号)，核实本次分身。按[本地安装说明](lumine/README.md#准备)装好模型。用户选择接管时运行 `node native/lumine-toggle.mjs on`，关闭用 `off`，查看用 `status`。新安装默认关闭，旧设置需用 `on` 或 `off` 明确迁移。结束旧控制台后再启动新会话。

本机只保存 `lumineTakeover` 这个布尔开关。请求不得指定 `controller`、`inputMode`、`policy` 或单步建议。开启后静默入口、单段和常驻控制台均使用结构化动作评分与连续键鼠控制。使用上文同样的 `flow`、账号、周期和一次性 `reviewId`，将 `navigation` 换成下面的对象。

```json
{
  "kind": "adventure",
  "sceneId": "courtyard-contact",
  "tone": "blue",
  "freeRoam": true,
  "costFree": true,
  "reversible": true,
  "allowMovement": true,
  "turnVerified": true,
  "allowDetour": true,
  "stallMs": 15000,
  "timeoutMs": 120000,
  "limit": 120
}
```

1. 先核实当前任务、窗口和方向。紫色同行任务使用 `companion` 和 `purple`。多目标起点需要 `selectedMarker: [x, y]`，坐标来自同一预览，取标记中心占宽高的比例。每段只追踪选中的目标。地图点、预设脱困、走廊步数、固定扫视和长按计划不能与这个模式混用。
2. Agent 优先用下文的静默入口。也可使用常驻控制台，等 `route-model` 报 `ready`。模型就绪后再做首屏预览，避免冷启动占用票据时间。控制器从第一帧起逐步询问本机模型，逐个复核移动意图。模型未就绪或配置不匹配时交接。
3. 中途不用 Agent 逐帧看图。连续两帧出现交互提示或达到停止距离就交还 Agent 核对对象。不会按 F，也不会自动认定任务完成。默认遇到任何交互提示都停。明确允许经过远处路人时可加 `ignoreDistantPrompts: true`，要求两次确认同一远处目标仍至少相距 10 米。近距离 `stopDistance` 可设 1 至 5 米，默认 1 米。
4. 无有效进展默认 15 秒后交接，可设 3 至 45 秒。单段默认最多 120 秒或 120 个动作，硬上限为 180 秒和 180 个动作，预览仍从原拍摄时刻起算。转向和近距离绕障都有额外限制。取消、登录异常、场景变化、失焦或输入结果不明时立即停止。使用 `end` 可以中止正在运行的一段并释放模型。

查看 `result.stats.controller` 是否为 `lumine`。依次核对 `modelDispatched`、`modelReturns`、`modelAccepted`、`modelInputs`，分别表示已发往模型、已收到返回、复核通过、输入获得回执。每个输入都有 `source: "model"` 和对应的 `requestId`。按 `improvements` 看确认过的距离改善，按 `recoveries`、`rejects` 和 `stallReason` 分析卡点。详见[决策与回放](lumine/README.md#整段决策与回放)。

## 静默整段寻路

在可跨调用保留变量的 Node 环境中使用 [travel-agent.mjs](travel-agent.mjs)。先核实分身、账号别名和周期。只在本机已开启接管时使用。首次打开会等待视觉检测器和 Lumine 2 准备好。多段复用同一实例，空闲 12 分钟自动释放。

```js
const { openTravelAgent } = await import('./native/travel-agent.mjs');
const routeAgent = await openTravelAgent({ sessionId, cycleId });
```

确认 `routeAgent.engine` 为 `lumine`、`routeAgent.policy` 为 `structured` 后再取首屏。把刚核实的 `reviewId` 和上文的 `navigation` 交给实例。一次只交一段，不提交下一段的队列。普通 Node 程序省略第二个参数可取得 `{summary, jpeg}`。在 Codex 的常驻 Node 环境中，传入 `nodeRepl` 会直接显示一次摘要和至多一张 768 × 432 的压缩图，左下角账号已遮盖。

```js
await routeAgent.run({ reviewId, navigation }, nodeRepl);
```

为外层工具设置超过整段上限的等待时间。下例假设已在常驻环境中定义本次的三个变量。等待期间不主动查状态、看日志或另取预览。若宿主提前返回等待编号，只等原调用完成。

```js
// @exec: {"yield_time_ms": 240000}
const response = await tools.mcp__node_repl__js({
  code: 'await routeAgent.run({reviewId,navigation},nodeRepl)',
  title: '等待本地整段寻路',
  timeout_ms: 235000,
});
for (const part of response.content) {
  if (part.type === 'image') image(part);
  if (part.type === 'text') text(part.text);
}
```

| 结果 | 如何处理 |
| --- | --- |
| `interaction`、`near` | 分别表示出现交互提示、接近标记。核对目标、任务和交互对象。脚本不按 F。 |
| `stalled` | 停滞、读帧中断或达到动作及时间上限。先看 `stall` 和终点图再决定下一步。 |
| `review` | 场景、任务或证据有变化。核对后再授权。离线 `recording-ended` 表示记录不足。 |
| `stop`、`cancelled` | 停止并释放会话。不要重发上一段。 |

`reusable:true` 表示有一次性复核凭证保存在本地。只在看过终点、目标与画面未变且期间没有其他操作时，用 `await routeAgent.run({...routeAgent.next, navigation}, nodeRepl)` 明确提交下一段。出现 `freshPreview:true` 时重新取预览。旧图、纯黑图和离线回放都不发凭证。没有新画面时不要重发动作。

需要本地只读窗口时在打开实例时加 `watch:true`。对照测试传入 `observation` 本机目录名，预览命令也用相同的 `--observation <目录名>`，可另传 `task` 给 `run`。观察模式关闭训练采样。详见[事件回放](lumine/README.md#核对静默交接)。

操作结束后在 `finally` 中执行 `await routeAgent.close()`。要汇总用量时，在同一次收尾里调用 `nodeRepl.write(routeAgent.totals)`。它只统计已返回的段数、图片、状态、观察、模型请求与动作和耗时，运行中不提供进度。Agent 响应和 token 另从宿主实测。

运行中可用打开实例时传入的 `signal` 取消，也可在另一个终端运行 `node native/travel-agent.mjs cancel <本段reviewId>`。观察模式加上同一目录名。取消只对这段有效，等待收尾结果后再操作。

### 连续移动

实机使用 `structured`。脚本从已核实的画面提取目标坐标、距离和导航阶段，Lumine 2 根据当前截图和这些线索对有限的动作选项评分。脚本复核新帧后校准转幅和时长，允许边走边转。持续接近且目标稳定时可延长前进至 660 毫秒，每次续按都要重新核实。接近目标、丢标或界面变化时缩短动作或松键。模型不可用时交接。原生 Instant 仅供[离线对照](lumine/README.md#实机连续输入与离线对照)。

看 `movingTurns`、`extendedHolds`、`renewals` 区分移动中转向、长按和实际续按。使用同一起点、同一终点提示和相同停滞预算做对照。分别统计提示出现、脚本确认、需要人工改方向的次数。仅到达一定距离不算已与目标交互。

## 连续几段复用模型

在独立终端使用控制台时，把本次的 `sessionId` 和 `cycleId` 两个字段写入 `.local/native/today.json`，值须与单段请求一致。运行以下命令后，等 `ready`，再单独输入 `leg-01` 并回车。控制台会从 `.local/native/leg-01.json` 读取刚核对的请求。一次选择单段命令或常驻控制台中的一种。

```powershell
node native/travel-console.mjs --live today
```

希望在主桌面观察时，在命令末尾加 `--watch`。只读预览复用分身寻路时已核验的压缩帧，显示目标、上次按键时长和转向，遮住左下角账号编号。窗口不接收游戏输入，关闭预览不结束寻路。画面更新频率随本地观测速度变化，空闲时不额外截屏。默认不开窗。

- 每行只接受一个本机文件名，首字符是小写英文字母，后面可含小写字母、数字和短横线，省略扩展名。运行期间丢弃其他行动请求。没有自动队列，空闲时不取图。输入 `end`、按 Ctrl+C、关闭输入流或空闲 12 分钟后释放模型，游戏另行关闭。
- 收到 `result` 后先看 `result.mode`、`reason`、`stats` 和 `review`。`elapsedMs` 外层计请求耗时，`stats.elapsedMs` 计导航控制器耗时。`ready.startupMs` 是单独的模型准备开销。程序接口为 `const runner = await openReviewedTravel({sessionId,cycleId})`，从 [review.mjs](review.mjs) 导入。每次 `await runner.run(request)` 后先核对本次结果，最后在 `finally` 中 `await runner.close()`。
- 给预览、单段或常驻入口加 `--observation <本机目录名>`，预览、绑定、请求和终点放在同一个 `.local/observation/<本机目录名>/` 下。请求可附 `task` 全名，用于关联 `navigation.jsonl` 和 `lumine.jsonl`。观察模式关闭训练采样。
- 如果 `review.next` 存在，Agent 可直接核对 `.local/native/` 下的 `review.file`。在同一任务、窗口和周期内继续时，把 `review.next` 的 `fromTravel` 与新 `reviewId` 一起放入下一份请求的顶层，重新写明 `navigation`。两段之间只要做过其他操作或画面已变，就重新预览。旧票据和旧选项不会继承。
- 刚松开移动键时，角色可能仍在移动。复核入口默认在适用的步行终点只读补看最多三帧，交互提示最多五帧，核对小地图、账号、任务栏和交互对象，耗时计入 `settleReads` 与 `settleMs`。停滞时若上次截图在最后一次移动回执之前，且仍有时间，脚本只补拍一次供复核。若确定不会复用终点，可设 `navigation.settlePreview` 为 `false`。切页、无法稳定或交互变更时重新预览。
- 输入回执丢失、观察异常或执行失败后停止复用会话，不重发原操作。登录失效、验证码或异地登录一律停止。明确授权重连时只处理已辨认的网络错误，恢复后重新核对账号、任务和实际进度。

## 选择导航方式

没有障碍时先用默认方式。只有当前画面足以核对时才给额外提示。坐标取自 1280 × 720 预览，`selectedMarker` 单独使用归一化坐标。

| 现场 | 可选的 `navigation` 字段 | 行为和边界 |
| --- | --- | --- |
| 直路、距离可靠 | `allowStride: true` | 连续前进后，远处居中目标在至少 14 米时可走 396 毫秒。近处、遮挡或绕行用短步。`stopDistance` 为 1 到 15 米，默认 1。 |
| 看不到目标 | `sweep: 6` 或 `sweep: -6` | 正数向右，负数向左，最多 10 次。只在核实方向后用。绝对值等于 `limit` 时只观察。否则找到唯一目标后重新核对再接近。每次转动检查背景反向位移，未确认时等新帧，不追加同一次转动。 |
| 已核实笔直通道 | `corridorSteps: 4` | 只走核实过的短步，最多 20 步，每步看新图和位移。上限有余量时再重新寻找目标。与扫视、指定目标和小地图引导分开使用。 |
| 多个任务标记 | `selectedMarker: [0.42,0.36]` | Agent 指定唯一标记的中心。距离、位置或邻近标记冲突时停下。禁止用上一个房间或上一段的坐标。 |
| 目标在视野外、可见小地图图标 | `facePin: true` 和 `pinCentre: [x,y]` | `pinCentre` 是图标的整像素坐标。先转向，再找世界标记。边缘图标只能表示方向。 |
| 楼梯、门洞和转角 | `pinCentre: [x,y]` 和 `waypoints: [[dx,dy],…]` | 只用于小地图内部可复核的固定图标。最多 5 个偏移点，以图标为原点，向右、向下为正，偏移长度小于 50 像素。抵达最后一点再找世界标记。 |
| 已确认障碍物 | `allowDetour: true` | 停滞后重新核验，最多两轮短距离后退和侧移。绕行后距离仍未减少会交接。已核实可用某侧时可加 `clearance: {"key":"A","steps":3}`，只允许 A、D 或 S，1 到 6 步。 |
| 出现无关路人 | 默认先停 | 已确认目标仍远才允许 `ignoreDistantPrompts: true`。离开已核实的同名初始提示另用 `leaveInitialPrompt: true`。近距离例外还需 `passNearPrompt: true`、指定标记或 `clearance.pinCentre`，且侧退最多 5 步。不会按 F。 |

`done / interaction-visible` 表示连续看到了交互提示。核对名称、图标和当前任务后再决定是否交互。`agent` 时优先查看压缩终点图和 `review.log`。多标记先定目标，视线受阻先转向。距离不降或标记贴住屏幕下沿时核对上下层，必要时用任务快捷导航重新定位。禁止自动循环提交同一段。`stop` 时结束。

## 静默模式的识别与脱困

整段由本地 Lumine 2 选择方向。控制器逐次抓取压缩图、核对目标、检查输入窗口和时限，收到回执才统计执行。通常每次推理看当前一帧，脱困时最多附加一帧失败前的图像。这里没有启用官方客户端的长时画面记忆。模型调用间隔包含抓图、推理、复核和动作反馈，单独报告推理耗时。

- 蓝标只剩一个低分框且账号、任务和控件均已核实时，脚本复核青色菱形的四翼、中心和暗环。读清距离后可交给模型决定短步。只有方位时允许转镜头。角色遮挡已知远处目标时可复核后转动镜头，不能按旧坐标盲走。多个候选、标题变化和遮挡弹窗不走这条补充路径。
- 小地图纹理匹配通过时，脚本比较地图滚动与移动方向，辅助判断撞墙和侧移。原地转镜头、地图位移和模型建议均不增加完成度。模型选择等待、评分不足或复核失败时不发送移动，停滞计时继续。
- 单段统计里的 `blueEvidence` 区分 `caption`、`bearing` 和 `occluded`，均按收到回执的输入次数记。`mapMoving`、`mapStill` 和 `terrainRequests` 记录有效地图反馈与地形提示次数。需要手动补位后再交接时，可以用 `settledPreview` 连续只读采样。返回的 `stable` 只描述画面，仍需复核新的首屏。

## 复用免费操作

[对话观察](story-watch.mjs)和[免费操作序列](task-steps.mjs)是宿主接口，与移动分开。参考图在本地由 Agent 核过，使用 `decodeTrainingJpeg` 解码后的 1280 × 720 RGBA。它们不接收开放文本指令，也不自动扫描私人截图目录。

- 对话自动播放已开启时，`createDialogueProbe({talk,choice,skip})` 从普通对话、选择页和跳过页提取控件特征。`talk` 可给 1 到 4 张参考图。同一帧的五个控件必须匹配同一组。`watchDialogue({read,probe,autoPlayVerified:true,signal})` 只读，`read()` 提供真实核验的 `{verified,auth,capturedAt,image}`。连续两帧出现选择、跳过或切页时交给 Agent。
- `createTaskSteps` 接受 1 到 8 个 `{image,purpose,costFree:true,control,anchors}`。`purpose` 限 `dialogue`、`skip`、`navigate`、`capture`、`puzzle`。`control` 和 2 到 5 个不重叠的 `anchors` 都是 `[左,上,宽,高]` 整像素框，应覆盖完整文字、目标名或关键差异。默认点控件中心。已经确认的单个剧情或导航提示才可加 `key: 'F'`，还会比较键帽、图标、完整名称和账号。跳过与确认分别核对。每步要求两次新观察，上一页未消失时不重复操作。
- `key: 'F'` 默认验蓝色冒险任务图标。已经从任务日志核对的紫色同行任务可指定 `tone: 'purple'`，交互前同样复核任务栏、键帽、完整交互名称和账号。
- `expect` 是可选的只读结果模板，格式与步骤相同，不带 `key`。用任务条目变化或明确回执作证据。连续两次匹配才返回 `done / verified-result`。没有结果模板时返回 `agent / review-result`。一帧闪现、掉线后回滚、不同分支及超时都要复核，不能直接记账。
- 单步取景、谜题或地图搜索可以额外提供 `search`。用已核实的等待页模板，增加 `reversible: true`、`maxDrags`（1 至 8）、`region` 和区域内的两点 `path`。找到目标立即停止拖动。独立的多折线拼图可由宿主在当前帧核验 `taskDrag` 后调用 `tab.drag(path)`，使用实际客户区的 2 到 16 个点，每个手势重新核验。
- 相邻提示重叠时，宿主核对当前任务、前台画面、完整提示和可走的短距离，可为当前帧返回 `taskStep: { key, costFree: true, reversible: true }`。调用 `tab.step(key)` 只接受已核定的 A、D、S 或 W，一次 165 毫秒，一帧一票。重新截图确认激活的交互。

以下示意只展示宿主接线。`verifyCurrentTask` 由宿主核验账号、周期、任务归属、登录和页面，返回[分身核验字段](README.md#在宿主内使用)。不要写成固定放行。每份序列只用一次。

```js
import { connectChild } from './native/client.mjs'
import { createTaskSteps } from './native/task-steps.mjs'

const sequence = createTaskSteps({ sessionId, cycleId, steps, expect, verify: verifyCurrentTask })
const tab = await connectChild({ verify: sequence.verify })
try {
  const result = await sequence.run(tab, { signal })
  // 核对 result.mode、result.reason 和新任务进度
} finally {
  tab.stop()
}
```

### 一次免费剧情交互

在已核实的支线或活动中，可用 [createStoryFlow](story-flow.mjs) 从 `entry: 'contact'` 的单一同名对话提示开始，或从 `entry: 'dialogue'` 的当前对话开始。核实任务后使用当次预览解码的 `reviewed`，并提供本机已审阅的 `references = {talk,choice,skip,confirm}`。其中 `confirm` 必须是完整的剧情跳过确认页。普通任务的导航循环不会按 F。

```js
const flow = createStoryFlow({
  sessionId, cycleId, kind: 'adventure', entry: 'contact', reviewed, references,
  verify, costFree: true, allowSkip: true, allowAdvance: true, onReceipt,
});
const tab = await connectChild({verify: flow.verify});
try {
  const result = await flow.run(tab, {signal});
  console.log(result.reason, result.stats);
} finally { tab.stop(); }
```

`verify` 由本机宿主提供，逐帧复核已绑定的实机、身份、周期和免费任务范围。只有连读两帧确认的同一条已显示完整的台词可以按空格。选项优先，出现分支时立即交接。跳过后只确认由本次点击触发、问题文字和两个按钮均一致的弹窗。确认消失后读取新画面核实任务进度。输入回执不明、切换窗口或登录异常时停止。

## 开发验证

```powershell
node --test "tests/route*.test.mjs" "tests/travel*.test.mjs" tests/task-steps.test.mjs "tests/story-*.test.mjs" "tests/lumine*.test.mjs"
$visionHome = if ($env:STAR_RAIL_VISION_HOME) { $env:STAR_RAIL_VISION_HOME } else { Join-Path $env:LOCALAPPDATA 'StarRailVision' }
& "$visionHome\venv\Scripts\python.exe" -m unittest discover -s vision -p test_route_motion.py
```

测试使用合成画面和录制格式。实机验收另记连续输入次数、脚本本地观测数、实际中断点和领取回执。一次脚本内部读图不一定对应一次原本需要的 Agent 调用。离线动作回放以首次分歧为界。

## 独立的飞行交互

[createFlightSteps](flight-steps.mjs) 供 Agent 在已复核的免费飞行界面提交短段指令。绑定 metadata、reference、sessionId、cycleId 与独立 verify 回调，核实 costFree、reversible 和 objectiveVerified。plan 是方向和次数对的列表，只支持 WASD、up 和 down。每步重查账号、任务、双升降按钮与遮罩。默认遇到交互就停。只有另附已核实的同任务免费拾取样本 pickup 时，才会比对两帧完整提示、尝试一次 F 并交还核对计数。leavePrompt 仅用于短暂离开已确认的提示。此流程由 Agent 指定路线。
