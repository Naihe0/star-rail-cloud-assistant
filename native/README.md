# Windows 本地客户端分身

在一台已启用 Windows 子会话的电脑上，用户留在主桌面，游戏在单独的子会话内保持前台。主桌面上的 Agent 通过本地管道取得压缩截图。新画面通过核验后，子会话里的工作进程才向自己的游戏窗口发送输入。浏览器无需打开。

当前覆盖简中客户端的免费列车补给、实训任务卡与五档、派遣、普通开拓力副本设置和编队，以及遗器和花萼的胜利退出。选择入口、关卡、队伍、核价和特殊弹窗仍需 Agent 复核。首次启动本地游戏有一次交互式 Windows 提权提示，用户需要亲自处理。游戏和主桌面共享 CPU、GPU、内存与网络。

## 保护主桌面的 Steam

新建分身会让同一 Windows 用户再次登录。[登录自启项](https://learn.microsoft.com/en-us/windows/win32/setupapi/run-and-runonce-registry-keys)也可能再次执行。实测中，分身以 `-silent` 启动了第二个 Steam 实例，原桌面上的 Steam 受到了影响。优先复用已经核实的分身。

[配置示例](../config/native-features.example.json)默认不更改任何启动设置。用户希望在分身创建期间临时暂停 Steam 自启时，才在本机 `.local/native/features.json` 将 `pauseSteamStartup` 设为 `true`。未开启且主桌面的 Steam 正在运行、自启有冲突时，脚本会在新登录前停下。

- 仅新建分身时检查当前用户的 Steam 启动项。只适用于已验证的 Windows 启动状态和常见的 `"…\steam.exe" -silent` 命令。没有启动项或已禁用时保持原状，格式未知则停止。不会改写命令、关闭 Steam、修改其他应用或改变系统登录策略。
- [临时暂停](windows/Host.Steam.cs)只写当前用户 `StartupApproved\Run` 下的 Steam 开关。子会话的资源管理器启动后等 20 秒，恢复并核对原值，再报告就绪。此间若另一次登录也使用该 Windows 用户，Steam 同样会跳过自启。启动延时可能因系统而异。已连接时再次运行 `Connect` 会直接复用。
- 正常退出、连接失败均执行恢复。遇到断电等中断，工作目录 `%LOCALAPPDATA%\StarRailNative\active` 可能留下 `steam-startup.pending`。再次连接前会核对上次写入的状态、时间戳和命令摘要。也可在没有运行中宿主时执行 `.\native\windows\control.ps1 RestoreSteamStartup`。中途改过开关就保留用户新值。命令已变或记录损坏时，请在 [Windows 启动应用设置](https://support.microsoft.com/en-gb/windows/experience/startup-boot/configure-startup-applications-in-windows)确认 Steam 的开关。

本机一次无游戏实测中，分身约 24.6 秒就绪。自启状态与命令恢复核对通过，主桌面的 Steam 进程未变，子会话没有启动 Steam。42 秒内客户端日志未见退出、断开或重新登录。其他自启来源和不同 Windows 版本需要各自验证。

## 开始与收尾

使用 Windows x64、.NET Framework 4.8、PowerShell 和已初始化的 Node.js 24 项目。在项目根目录用普通权限运行。不要同时打开云游戏或另一份本地客户端。

```powershell
node setup.mjs
$rail = '.\native\windows\control.ps1'
& $rail Status
& $rail Check
& $rail Connect
& $rail SelfTest
```

- `Status` 只读。已有游戏、已存在的独立桌面或无法确认归属时，先保留原状态。不要把正在主桌面运行的客户端挪入分身。
- `Check` 检查本地控制台、子会话开关与 ActiveX 组件。项目不修改系统策略，检查失败时不会切换到主桌面输入。编译产物位于 `%LOCALAPPDATA%\StarRailNative\bin`。
- `Connect` 创建隐藏的 1920 × 1080 本地子会话。宿主会随终端任务结束而清理子进程时，用 `Connect -Hold` 在独立终端保持运行，其他命令在另一个普通终端执行。
- `SelfTest` 仅在没有游戏时运行。它在子会话的测试窗按 F4、点击并验证三次颜色变化，另测 W 按下与释放及水平相对移动。只在确认 `selftest pass` 后继续。相对移动测的是窗口光标，真实游戏视角仍需单独标定。

本次委托包含本地游戏启动且用户方便处理 Windows 提示时运行以下命令。把示例路径换成实际安装路径。首次验证通过后，仅在本机保存路径，以后可省去 `-GamePath`。

```powershell
& $rail Play -GamePath 'D:\Example\Star Rail Game\StarRail.exe'
& $rail Status
& $rail Inspect
node native/preview.mjs
```

`Play` 检查本地文件名、Authenticode 签名和发行者，通过正常的 Windows 提权对话框启动子会话里的工作进程。拒绝提示或启动失败就停止。只在 `Inspect` 确认游戏已打开、子会话内的另一个普通应用持有焦点时，才可用 `& $rail Activate` 聚焦子会话里的游戏。不要借此关闭或越过对话框。

预览命令只读，写入 `.local/native/preview.jpg` 和同名 JSON。先看压缩图，复核当前账号、服务器周期、登录状态、遮挡和可用操作。登录失效、验证码或异地登录立即停止并简报。未知弹窗先交由 Agent 核实。不可充值、抽卡或花费星琼恢复体力。

```powershell
& $rail CloseGame
& $rail Status
& $rail End
& $rail Status
```

`CloseGame` 仅请求已绑定的隔离客户端正常关闭。等待 `GamePresent=False` 和 `WorkerCount=0` 后，`End` 注销本项目创建的子会话。只清理自己本次创建且没有交给用户使用的会话。若用户需要接手，先 `StopWorker` 保留游戏，再按用户要求 `Show`。手动模式下工作进程禁止输入。关闭查看窗口后仍需显式 `Hide` 结束手动模式。恢复时重新执行 `Play`、预览与核验。工作进程空闲 20 分钟后自行退出，回放上限为 2 分钟空闲。

## 从预览接入工作流

运行 `node native/preview.mjs` 后，Agent 核实该图，使用返回的 `reviewId` 和本次账号别名、周期写入 `.local/native/request.json`。使用以下命令执行这一段。不要将账号标识、图片、批准文件或路径提交到仓库。

```powershell
node native/run-reviewed.mjs .local/native/request.json --live
```

预览只允许消费一次，最多有效 180 秒。切换账号、跨刷新点、窗口移动或重新进入后必须重新复核。脚本校验会话、登录时间、进程、窗口尺寸和首帧相似度，对副本操作另逐块核对画面。实际点击来自新截图，JS 端 3 秒内有效，工作进程独立复查窗口焦点、客户区、位置和单次票据。已知页面之间允许少量只读过渡帧。识别失败、回执不清或输入确认丢失时，先重看现状，不能重发旧动作。

### 只读检查与导航建议

从[本地配置示例](../config/native-features.example.json)创建 `.local/native/features.json`。只想在分身启用时，将其中的 `uiObjectAssist` 改为 `true`，先[选定界面模型](../vision/README.md#通用界面区域检测)。它不改变浏览器配置。默认没有常驻推理服务。

预览确认本次账号、周期、页面和授权后，用以下请求调用上方复核命令。修改 `scope` 可复核 `story`、`interaction` 或 `all` 等范围。预览本身始终只保存压缩图。

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "scan",
  "scope": "stage"
}
```

`scan` 在另一张新图上执行一次只读检查。先看 `view.ui`，如有 `review.file`，在 `.local/native/` 查看对应压缩图。CLI 每次都会关闭模型。批量检查适合在持久会话内调用 `game.scan`。

只在本地客户端卡住且核实了免费、可逆的移动目标时使用 [Lumine 2](lumine/README.md)。先安装并将本机 `lumineMode` 设为 `shadow`，把上例的 `flow` 换为 `shadow`，去掉 `scope`，提供本次核实的 `navigation`。例如差分宇宙的门可用下列对象。需重新预览和取得新的 `reviewId`。

```json
{
  "kind": "universe",
  "goal": "landmark",
  "sceneId": "本次运行中该卡点的稳定代号",
  "freeRoam": true,
  "reversible": true,
  "costFree": true
}
```

`scan` 与 `shadow` 都不发放输入票据。只有长会话内的受限移动实验可以单独请求执行。登录异常直接停止。

### 免费补给、实训与派遣

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "claims",
  "allowSupply": true,
  "checkAssignments": true
}
```

只在确认免费补给已开放时传 `allowSupply: true`。已经核过领取回执则移除该项并传 `"supplyStatus": "claimed"`。脚本调用 `game.runDailyClaims`，核对实际回执，遇到缺少实训任务、需换页或需要选关时返回 `agent`。刚登录出现的其他物品单独核实。实机回执留在 `.local/receipts/YYYY-MM-DD-native/`，开启采样时使用相同的会话名。

### 普通开拓力

每次从新预览复核关卡、双倍剩余、普通余额、报价、队伍与控件中心。下例是虚构的单次遗器报价，不能直接套在游戏里。将 `at` 改为该预览 JPEG 中核实过的整像素坐标。脚本负责映射到原客户区。没有看清时不要提交。

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "stage",
  "plan": {
    "stageIds": ["approved-cavern"],
    "teamPresetId": "verified-team",
    "maxPowerPerBatch": 40,
    "maxRunsPerBatch": 1,
    "drainAfterCap": true,
    "stopAfterBatch": true
  },
  "stage": {
    "daily": {
      "ordinaryPower": 40,
      "stages": [{"id":"approved-cavern","kind":"relic","cost":40,"maxRuns":6,"doubleRemaining":0}],
      "selectedStageId": "approved-cavern",
      "selectedRuns": 1,
      "quotedCost": 40,
      "quickRefill": false,
      "powerSource": "ordinary"
    },
    "action": "daily.startStage",
    "params": {"stageId":"approved-cavern","runs":1,"cost":40},
    "at": null
  }
}
```

`drainAfterCap` 仅在已授权满活跃后继续消耗时使用。未获授权时按 [daily](../automation/daily.mjs) 提供最新 `training`。计划用实际的每批上限，不能从同一张图重复发起多批。

| 所在页 | 本帧操作与核验 |
| --- | --- |
| 副本设置 | 如需设置次数，用 `daily.setRuns`，`params` 只含 `stageId` 和目标 `runs`。看到新的总价后才能申请 `daily.startStage`。快捷补充开启时只允许先核实并关闭。 |
| 队伍 | 核对本次已确认的普通体力报价、队伍和提示。在 `stage.daily` 增加 `selectedPresetId` 与 `teamVerified: true`，申请 `daily.enterStage`。控件位置要换成当前队伍页的开始按钮。 |
| 战斗 | 使用 `game.watchBattle` 只读观察。进入胜利结算后使用下方 `resume`。 |

`action` 只说明已发送本步输入。必须复核新画面、战斗结算和剩余体力。脚本不会根据预期数额记录扣费。

在 `flow: "stage"` 的请求顶层加 `"guardUi": true` 可在取帧前预热界面模型，额外检查冲突。模型不可用、疑似遮挡或同一帧读出的普通余额、报价、次数、上限与人工记录冲突时，交回 Agent。读不清的字段仍按原有人工复核、控件和工作流约束处理。宿主已预热模型时，副本设置默认复用它。数字不会自动写入计划。

### 胜利退出

从已核实的胜利页开始。下例调用 `game.runBattleResume`，确认两帧同类结果、退出并核对返回的副本设置。花萼改用 `"family": "calyx"` 及本次关卡代号。

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "resume",
  "family": "relic",
  "selectedStageId": "approved-cavern"
}
```

### 在宿主内使用

宿主有自己的可信核验回调时可直接复用 [client.mjs](client.mjs) 和 [stage.mjs](stage.mjs)。`verify(info, jpeg)` 收到最新 JPEG 及会话、进程、窗口和图像尺寸。必须核实本次账号与周期，不能固定返回通过。只有 `auth: 'ready'`、`blocker: 'none'`、`screenVerified: true` 以及非空 `sessionId`、`cycleId` 同时成立才发放一次输入机会。遇到 `expired`、`captcha` 或 `remoteLogin` 会锁停本次会话。未经核验的 `connectChild()` 仅供预览。

```js
import { openNativeSession } from './native/client.mjs'
const { game, tab, observe, navigation } = await openNativeSession({ verify, nativeResize: true, captureSession })
try {
  const view = await game.scan({ sessionId, cycleId, observe, scope: 'daily' })
  // 按本次目标和 view.next 决定是否继续。核实进入战斗后可用以下调用。
  // await game.watchBattle({ sessionId, cycleId, observe, timeoutMs: 90000 })
} finally {
  tab.stop()
  await navigation?.close()
  await game.closeUiDetector()
  await game.closeDuDetector()
}
```

`nativeResize: true` 在子会话编码前缩放整帧，保留原始客户区宽高供点击换算。`false` 沿用完整 JPEG 再由 JS 缩放，适合排查小字差异。按键仅支持短按 F4、Escape、V 和 F，入口切换仍由 Agent 核实。实机开战、报价与领奖统一走工作流，模型候选或旧坐标不能直接执行。

## 隔离回放与计时

在没有游戏的分身中准备一份私有清单。图片路径相对清单，使用已压缩的完整 JPEG。每一项的 `next` 可为收到预期点击才切换的 `click`、抓取后自动过渡的 `frame`、按键释放才切换的 `walk` 或最后一张 `end`。移动回放另写 `key`。坐标为对应 JPEG 的整像素，允许 12 像素误差。连续工作流应使用相同的窗口尺寸。

```json
[
  {"file":"checked-start.jpg","next":"click","x":420,"y":510},
  {"file":"checked-end.jpg","next":"end"}
]
```

```powershell
node native/prepare-replay.mjs .local/native/steps.json
& $rail Replay
node native/preview.mjs --replay
node native/run-reviewed.mjs .local/native/review-replay.json --replay
& $rail StopWorker
& $rail End
```

回放的预览、管道和进程身份独立。它不给实机发输入，关闭采集，也不写实机回执。准备的素材保存在本机 `%LOCALAPPDATA%\StarRailNative\active\replay`。回放可检验截图、规则、坐标、输入和复核能否衔接。素材序列不模拟真实加载时长、所有动画或登录异常。

如需比较两种缩放方式，准备一张静止的 `end` 图，运行 `Replay` 后用 `node native/benchmark.mjs stage 16`。实训为 `daily`，战斗为 `battle`。脚本在同一测试窗交替采样，不点击。核对输出中的 `kind`，未知页的时间不能作为该页识别成功的指标。

在 1920 × 1080 的简中回放中，每项做了 16 组对照，识别宽度 1200。下表是从请求截图到返回识别结果的中位耗时，不包含战斗、转场、用户核验和 Agent 决策。

| 场景 | 完整 JPEG 后缩放 | 编码前缩放 | 传输的 JPEG 大小 |
| --- | ---: | ---: | ---: |
| 实训 | 398.0 ms | 300.4 ms | 230,155 → 113,430 字节 |
| 遗器设置 | 414.5 ms | 302.5 ms | 251,392 → 121,917 字节 |

## 隔离机制与局限

项目独立实现主机、工作进程和 Node.js 适配器。方案参考了[三月七助手桌面分身](https://github.com/moesnow/March7thAssistant/blob/main/assets/docs/DesktopTwin.md)的会话分离思路。主机用 [Windows 子会话](https://learn.microsoft.com/en-us/windows/win32/termserv/child-sessions)，将 [GrabFocusOnConnect](https://learn.microsoft.com/en-us/windows/win32/termserv/imsrdpclientadvancedsettings-grabfocusonconnect) 设为关闭，并禁用音频、剪贴板、磁盘等重定向。工作进程经 [RunEx](https://learn.microsoft.com/en-us/windows/win32/taskschd/registeredtask-runex) 在指定子会话启动。启动登记不含密码、时间触发或登录触发，派发后立即删除。命名管道只接受本机同一用户、指定父会话的请求。

隔离针对窗口、键盘和鼠标。游戏保持在分身前台，主桌面可切换应用。没有测试所有 Windows 版本、游戏更新、驱动或不同权限的组合。锁屏、掉线、焦点变化或子会话被其他程序接管时，先查询 `Status` 和本地日志，确认归属后再处理。禁止通过更改登录策略、注入游戏进程或回退到主桌面点击来恢复。
