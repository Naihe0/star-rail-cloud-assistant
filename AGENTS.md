# 云·星穹铁道 Agent 项目说明

## Codex 插件委托

用户指定星轨助手插件、面板或插件版定时任务时，使用已安装的 star-rail@star-rail-tools。先按安装版 setup 和相关技能核对版本、home 和任务状态。用其 cli.mjs entry、cloud.mjs 和原 jobId 接续。安装版组件从 cli.mjs suite 返回目录读取。源码的 setup.mjs --entry 只用于源码版接入。插件记录、个人配置和源代码分开，不并发操作同一账号。

## 开始任务

用户指定 Codex 插件实测时，先从新会话列出的 star-rail 技能定位已安装插件，并用其 `cli.mjs entry` 验证版本和路径。实机使用对应安装目录的 `cloud.mjs` 与运行文件。缺少已安装插件时单独报告，不以源码版运行冒充插件验证。个人数据留在插件独立配置目录或本地凭证中。插件构建和复测见 [Codex 插件](docs/plugin.md)。

1. 先读 [通用上下文](CONTEXT.md)。如果存在，读取 `.local/CONTEXT.md` 和 `.local/profile.json`，了解这台机器上的浏览器、语言、资源偏好与续档。用户当前委托优先。初次检出运行 `node setup.mjs`。
2. 实机任务**实际调用项目脚本**。用户指定云游戏时在绑定该标签的会话中运行 `node setup.mjs --entry` 打印的导入语句，按[实机接入](automation/README.md)创建会话。用户指定 Windows 本地客户端或后台分身时，按[本地隔离会话](native/README.md)先检查环境和现有游戏，再用 `SelfTest` 验证隔离。只允许在本项目创建的子会话里操作，失败就停下，不把键鼠切回用户桌面。两种入口互斥。
3. 用本次截图确认当前账号别名、周期、界面和控件。截图先压缩再分析，绑定实际点击区域的尺寸。登录失效、验证码或异地登录时立即停止并简报。付费与抽取操作在项目的游戏输入白名单之外。
4. 切页后优先调用 [`game.scan`](automation/README.md#切页与局部复核)，用 `expect` 指定目标页。外部按键或点击完成后立即记录 `afterInputAt`。先读 `view` 和 `next`，复核时优先查看 `onReview` 的局部图。旧页面、动画和重复帧由脚本等待。只有实机工作流可以执行输入，页面分类、候选和预计奖励只供判断。
5. 启用 `screenAssist` 时检查 `game.screenModel.status`，缺少本地模型就沿用原规则。规则未认出页面时由脚本调用分类器并复核。`view.assist.readOnly` 只供识别页面和选择后续流程。操作前由工作流在新画面绑定控件。仍需复核时再由 Agent 读图。统计时区分 `next: 'review'`、`stats.reviews` 和执行工作流的实际中断。
6. 有[通用界面 YOLO](vision/README.md#通用界面区域检测)时看 `game.uiModel.status`，长会话可先 `await game.prepareUiDetector()`。默认只给未确认的画面、任务、交互和副本设置补充 `view.ui`。先查 `covered`、`trackerTone`、`markerCount`、`hasKey` 和 `amounts`，再看局部图。金额和次数只供复核。红点、F 提示、蓝色指引均不能证明可领奖、交互对象或任务归属。结束时在 `finally` 调用 `await game.closeUiDetector()`。

本地实测从 `node native/preview.mjs` 的压缩预览和一次性 `reviewId` 开始。核过账号、周期、画面和授权后，优先用 `native/run-reviewed.mjs` 的 `claims`、`stage`、`resume` 三个入口。开战前逐步核对普通体力、报价、次数、队伍、快捷补充。脚本在设置或入场时每次只绑定一个控件。当前委托已覆盖的操作由 Agent 在新画面上自行核验，无需用户反复点击同意。与预览不符、桌面被锁、焦点丢失或遇到其他弹窗时停止输入。用户已在本机授权本次或后续游戏启动时，直接调用项目的启动入口，不再另发确认题。Windows 自己要求的提权确认由用户处理。结束后检查 `Status`，只收尾本次创建且未移交用户的游戏和分身。离线回放和 YOLO 局部图不能授权实机输入。

| 委托 | 入口与交接 |
| --- | --- |
| 每日、派遣、开拓力 | 免费补给、实训与派遣优先调用 [`game.runDailyClaims`](automation/README.md#连续领奖与战斗观察)。用 `onReceipt` 保存回执。其余操作由 `daily` 按授权关卡、次数、队伍和当次报价推进。 |
| 差分／模拟宇宙 | `universe`。先分清续档、周积分或饰品提取。授权连续演算时优先调用 [`game.runDuRooms`](automation/README.md#连续演算)，单个目标可用 `driveUniverseRoom`，普通战斗域可用 `runCombatEncounter`。 |
| 货币战争 | `currency`。核对赛季、模式、最高职级与存档。首轮按[图鉴流程](automation/README.md#货币战争图鉴与增量收录)核对「数据银行」，以后只补新条目。每局查看「攻略大全」的运营思路、站位和适配装备。按实际职责、战报和羁绊选人。投资页用 `game.scan`，策略比较用 `game.adviseChoice`。常规整备一次给出出售、购买、目标等级、部署和开战计划，交给 [连续整备](automation/README.md#货币战争连续整备) 分批执行并核对结果。等待整段返回，仅在新选择、异常或完成时读图。普通胜利用 `game.runBattleResume`，终关用 `game.runCurrencyResults` 逐页留凭证。本机可用 `flow:'currency'`。 |
| 限时活动与冒险 | 依目标、剩余时间和已开放内容选关。用 `game.scan({ sessionId, cycleId, observe, scope: 'story' })` 辨认任务页、蓝色导航提示和对话候选。本地简中蓝标优先用[连续寻路](native/TRAVEL.md)。剧情归属、跳过、主线范围和资源取舍由 Agent 核实。 |

本地分身已就绪且获准移动时，先查本机开关。Lumine 2 开启时优先用[静默整段寻路](native/TRAVEL.md#静默整段寻路)的 `openTravelAgent`。关闭时用 `flow: 'travel'` 或 `node native/travel-console.mjs --live today`。按[操作说明](native/TRAVEL.md)绑定会话，用 `node native/preview.mjs --route` 复核压缩首屏。只在每段开始和交接时看图。连续移动不按 F。核对交互对象后，已验证的免费操作可用 `createTaskSteps`，对话自动播放期间用 `watchDialogue`。已有确认结果的动作不要重发。断线后先核对任务是否回滚，登录异常立即停止。浏览器和常规寻路都不启动 Lumine 2。

货币战争先收球再购物。用 `collect:true` 或普通节点 `afterBattle:'collect'` 收店、取球、处理箱子、重新开店。满席先腾位，遇到手选奖励先选择。按新棋盘一次规划卖出、购买、刷新预算、升级、上阵、装备和开战。优先用[连续整备](automation/README.md#货币战争连续整备)执行确定动作。单人招募升级部署可直接传 `order`。已知多笔购买合并到 `buy`，确定经验购买次数用 `xpBuys`，只知上限才用 `maxXp`。同批中途不让 Agent 读图。按当局投资计算利息和余款。首领前复核遗漏，终关考虑全部可用预算。受托观察或优化时主动查同一意图的多次接手、无效输入、跳过检查和长等待。分别记录整备与战斗耗时，核实首次中断原因，回放修复后在下一次适用局面验证。含 Agent 补位的步骤单列。

同一段任务复用工作流。每次 `action` 后读取新画面。获准退出遗器、饰品、花萼结算或继续货币战争普通节点时，优先用 [`game.runBattleResume`](automation/README.md#战后续接)。只看战斗用 `game.watchBattle`。差分宇宙连跑由 `runDuRooms` 自行等战斗、核验终点，结算页保留存档选择。只有从进房起全程运行才传 `fromEntry: true`，严格连跑数读 `stats.fullRooms.length`。

遇到 `agent` 时处理该分支，从核实后的画面和原授权重新建立工作流。遇到 `done` 时核对结果并继续剩余目标，遇到 `stop` 时结束会话。遇到 `user` 时停止输入，说明需要手动完成的最短步骤，等用户明确继续后从新画面恢复。实机任务以游戏界面变化验收。结构化回放用于开发验证。

本地分身另读 `.local/native/features.json`。预览复核后可用 `scan` 获取局部图，副本设置可用 `guardUi: true` 拦截与复核记录矛盾的数字。云游戏不加载 [Lumine 2](native/lumine/README.md)。本机只使用 `lumineTakeover` 开关。默认关闭，按用户的选择运行 `node native/lumine-toggle.mjs on` 或 `off`，用 `status` 核对。只影响新建的本地寻路会话。禁止把模型原始键鼠序列发给游戏。

开关开启后，在常驻 Node 环境中先 `await openTravelAgent({sessionId,cycleId})`，等模型就绪再核实首屏、目标、免费可逆场景和本次移动授权。多目标用 `selectedMarker`。一次 `await routeAgent.run({reviewId,navigation},nodeRepl)` 等完整段。按[静默整段寻路](native/TRAVEL.md#静默整段寻路)给足等待时间。途中不轮询、不另取图、不读日志、不手调方向。交互提示、接近目标、停滞或达到上限后看摘要和至多一张图。遇到登录、焦点、遮挡、身份或输入回执异常立即停。用户取消后不续跑。最后 `await routeAgent.close()`。

实机请求省略 `controller`、`inputMode` 和 `policy`。开关开启时核对 `routeAgent.policy` 为 `structured`。脚本定位目标并提供距离、导航阶段和脱困线索，Lumine 2 在受限选项中评分，脚本复核新帧后控制转向与按键时长。原生 Instant 只用于[离线对照](native/lumine/README.md#实机连续输入与离线对照)。用户要求看画面时给 `openTravelAgent` 传 `watch:true` 或为常驻控制台加 `--watch`。收尾用 `routeAgent.totals` 一次汇总 `modelDispatched`、`modelReturns`、`modelAccepted`、`modelInputs` 和连续移动统计。分开报告候选到达、途中接管、段后补位、Agent 响应、读图和 token。离线记录只用于验证。

差分宇宙的策略由本机 `duStrategyMode` 控制。默认 `hybrid` 自动选择已核实的免费选项，陌生组合、无法区分的候选及资源取舍交给 Agent。可用 `strategyMode` 覆盖单次调用。按[连续演算说明](automation/README.md#连续演算)设置已获授权的 `state` 偏好。先读 `handoff.kind`、`reason` 和最新一帧，区分策略、导航、战斗、回执和安全中断。只处理当前分支，恢复时重新绑定画面，不沿用上一段的确认状态。

接敌以出现战斗或经核实的胜利奖励为准。秘技可选，普通战斗域尚有部分布局需要 Agent 协助靠近或普攻。不要为消耗秘技点停留或重复施放。分开报告单次实机完整过房、策略接管、修规则后分段续跑和离线回放。

本机已开启 `duObjectAssist` 时，在开局前调用 `await game.prepareDuDetector()` 检查状态。只在 `ready` 时统计模型辅助。连续演算由 `game.runDuRooms` 自动使用目标检测器，复核可用 `game.inspectDuObjects(jpeg)`。候选框不说明门已开启，也不代表可以互动。记录 `stats.detector`、`stats.fullRooms` 及首次交接原因，任务结束调用 `await game.closeDuDetector()` 释放显存。

对本地分身，先运行 `native/windows/control.ps1 Privacy` 和 `Status`，优先复用已核实的工作进程。若控制进程退出、本次分身和原游戏仍在，按[接回原游戏](native/README.md#接回仍在运行的原游戏)使用 `ResumeWorker`。分身未运行时，先查本机私有的 `.local/CONTEXT.md` 和 `.local/native/launch-preference.json`。本轮用户指令优先，用户撤销时立即停止使用旧授权。

当用户明确委托本地分身，且本机已记录允许同账号登录、临时暂停当前用户全部已启用的普通自启应用和调用游戏启动入口时，直接按[当前用户应用自启保护](native/README.md#当前用户应用自启保护)执行，无须反复授权。每次新建前用 `PreviewStartup -AllUserStartup` 重新清点，核验待恢复记录、主桌面进程与默认音源。使用 `Connect -AllUserStartup -StartupTrial -Hold`，不复用旧名单和数量。仅在登录期间临时暂停当前用户的常规项、启动文件夹和打包应用入口。默认保留原本关闭的项目、全机组件、计划任务和系统策略。核对 Shell 完成事件、原值恢复及隔离自测后，按委托启动游戏。该选择仅适用于这台电脑上的受托游戏分身。未授权时只复用已核实的原会话或正常收尾。

Windows 设备如果另选[华硕降噪与技嘉内存保护](native/README.md#可选的华硕与技嘉登录任务保护)，先核对安装版的 `startup.vendor` 和 `PreviewVendorStartup`。仅处理定义匹配的两个已启用登录任务。复用限本次 Windows 会话，30 分钟内最多 3 次。用户自行处理 Windows 提权。确认本次队列已结束、任务已恢复，且 `VendorStartupPending` 为 False。存在未决记录时禁止新建分身。

委托包括[新建分身并启动游戏](native/README.md#新建分身并启动游戏)时，默认合并 Windows 确认。使用安装版时先按本次 check 的 `startup.gameLaunch` 选择入口。返回 `combined` 时执行 `Connect -AllUserStartup -StartupTrial -PrepareGame -Hold`，核实恢复和 `PreparedGame=True` 后，在恢复后 120 秒内执行 `Play -StartupTrial -PrepareGame`。Play 内置普通权限隔离自测，通过才启动游戏。超时或失败时禁止去掉参数重试。返回 `reuse-guard` 时核实已确认的助手并复用，`standard` 时走常规入口，`blocked` 或 `needs-path` 时先核实原因。只开分身不加该参数。

如本机已选用 [Windows 分身启动服务](native/README.md#可选的-windows-分身启动服务)，安装版 check 返回 `startup.gameLaunch=service` 且 `startup.service=ready` 时，先执行 `Connect -AllUserStartup -StartupTrial -PrepareGame -UseService -Hold`。按上节核对恢复和有效期，执行 `Play -StartupTrial -PrepareGame -UseService`。任一步失败停止，不撤掉服务参数重试。安装、卸载与调整原目录权限须依用户选择，普通游戏委托不安装服务。

保留主账号保护，不改系统提权策略，不自动确认 Windows 提示，不结束用户应用，不切换至主桌面输入。已有安全会话可跨任务复用，避免反复退出启动。同一游戏发生网络断线时，可以按用户的重连偏好复用已有登录，核对账号、周期和任务最新进度后接续。要求凭据、验证码、登录失效或异地登录时立即停止。出现启动项恢复异常时先核对并收尾。未启用主账号保护时，按[自启项预览](native/README.md#预览和临时暂停其他自启项)和用户选择处理。

分身收尾按[注销后核对自启动](native/README.md#注销后核对自启动)执行。确认 `End` 返回本次 `end-verified`，再查 `Privacy` 全部待恢复状态。分身存续时保留 `SessionMarkersPending`。已注销但仍有记录时用 `RestoreSessionMarkers` 核对，禁止直接清理会话目录或重放主桌面启动命令。主桌面下次登录后从 `ConsoleStartup` 判断是否枚举了常规启动项。

启用[主桌面实时预览](native/README.md#主桌面实时预览)后，`Connect` 和 `Reconnect` 自动开窗。先读 `startup.livePreview`，不要再开第二个寻路预览。手动关窗时保留分身和游戏，用户需要重开时使用安装版 `desktop preview-open`。修改设备偏好用 `desktop preview-on` 或 `desktop preview-off`。预览与输入授权分开。

云游戏受托战斗一入场就按[入战检查](automation/README.md#入战检查)核实二倍速和自动战斗。组件有 `ensureBattleControls` 时，优先在战后流程传入 `verifiedBattleEntry:true` 和本场固定的 `battleId`，无需等战斗结束再调。终结技、剧情锁定、已开启或状态不明时不点。重接先核对 `stats.settings.actions` 和结算动作，避免重复。仅委托观察时不操作开关。

## 记录与复用

- 通用的操作规律、局限与可复现问题写入[玩法笔记](docs/playbook.md)或对应模块文档。改动后运行 README 中的公共测试。
- 当前存档、角色与余额、浏览器资料、个人授权写入 `.local/CONTEXT.md`。实际领取、任务结算与压缩凭证按日期留在本地。发版前检查暂存文件、二进制和提交历史。
- 开启 `captureTraining` 时复用已经压缩的整帧，按状态采样。收尾归档后执行 `vision/task.py collect --session <会话>`。有本机权重时用 `vision/triage.py --session <会话>` 先看压缩拼图，再核对所选整图并抽查漏检。审核后执行 `after-task`。星琼图标检测只用于离线审核。界面分类器通过独立导出和回放接入，训练完成后不自动替换。[训练说明](vision/README.md)
- 对照测速使用 `captureTraining: false`。正式采样后可用 [界面预标](vision/README.md#在日常采样后预标) 的 `--cache` 复用检测结果，保留新的输出目录并独立核对标注。缓存不提供操作授权。
- 新机器直接使用仓库内的脚本、资料和笔记。其他 Agent 的会话历史和个人安装的技能均为可选补充。

由 Agent 核实任务，模型选择地面移动，独立脚本推进已确认的免费剧情。默认只看起点与交接。遇到陌生小游戏、无效重试或需自行判断的交互，优先由 Agent 使用已有操作补位。继续调参收益很低时停止扩展，确需用户操作再交还。
