# 云·星穹铁道 Agent 项目说明

## 开始任务

1. 先读 [通用上下文](CONTEXT.md)。如果存在，读取 `.local/CONTEXT.md` 和 `.local/profile.json`，了解这台机器上的浏览器、语言、资源偏好与续档。用户当前委托优先。初次检出运行 `node setup.mjs`。
2. 实机任务**实际调用项目脚本**。用户指定云游戏时在绑定该标签的会话中运行 `node setup.mjs --entry` 打印的导入语句，按[实机接入](automation/README.md)创建会话。用户指定 Windows 本地客户端或后台分身时，按[本地隔离会话](native/README.md)先检查环境和现有游戏，再用 `SelfTest` 验证隔离。只允许在本项目创建的子会话里操作，失败就停下，不把键鼠切回用户桌面。两种入口互斥。
3. 用本次截图确认当前账号别名、周期、界面和控件。截图先压缩再分析，绑定实际点击区域的尺寸。登录失效、验证码或异地登录时立即停止并简报。付费与抽取操作在项目的游戏输入白名单之外。
4. 切页后优先调用 [`game.scan`](automation/README.md#切页与局部复核)，用 `expect` 指定目标页。外部按键或点击完成后立即记录 `afterInputAt`。先读 `view` 和 `next`，复核时优先查看 `onReview` 的局部图。旧页面、动画和重复帧由脚本等待。只有实机工作流可以执行输入，页面分类、候选和预计奖励只供判断。
5. 启用 `screenAssist` 时检查 `game.screenModel.status`，缺少本地模型就沿用原规则。规则未认出页面时由脚本调用分类器并复核。`view.assist.readOnly` 只供识别页面和选择后续流程。操作前由工作流在新画面绑定控件。仍需复核时再由 Agent 读图。统计时区分 `next: 'review'`、`stats.reviews` 和执行工作流的实际中断。
6. 有[通用界面 YOLO](vision/README.md#通用界面区域检测)时看 `game.uiModel.status`，长会话可先 `await game.prepareUiDetector()`。默认只给未确认的画面、任务、交互和副本设置补充 `view.ui`。先查 `covered`、`trackerTone`、`markerCount`、`hasKey` 和 `amounts`，再看局部图。金额和次数只供复核。红点、F 提示、蓝色指引均不能证明可领奖、交互对象或任务归属。结束时在 `finally` 调用 `await game.closeUiDetector()`。

本地实测从 `node native/preview.mjs` 的压缩预览和一次性 `reviewId` 开始。核过账号、周期、画面和授权后，优先用 `native/run-reviewed.mjs` 的 `claims`、`stage`、`resume` 三个入口。开战前逐步核对普通体力、报价、次数、队伍、快捷补充。设置或入场一次只授权一个控件。与预览不符、桌面被锁、焦点丢失或遇到其他弹窗时停止输入。只在用户同意时发起本地游戏的 Windows 提权提示。结束后检查 `Status`，只收尾本次创建且未移交用户的游戏和分身。离线回放和 YOLO 局部图不能授权实机输入。

| 委托 | 入口与交接 |
| --- | --- |
| 每日、派遣、开拓力 | 免费补给、实训与派遣优先调用 [`game.runDailyClaims`](automation/README.md#连续领奖与战斗观察)。用 `onReceipt` 保存回执。其余操作由 `daily` 按授权关卡、次数、队伍和当次报价推进。 |
| 差分／模拟宇宙 | `universe`。先分清续档、周积分或饰品提取。授权连续演算时优先调用 [`game.runDuRooms`](automation/README.md#连续演算)，单个目标可用 `driveUniverseRoom`，普通战斗域可用 `runCombatEncounter`。 |
| 货币战争 | `currency`。核对赛季、模式与存档。开战、推进和免费领奖调用脚本。投资页用 `game.scan`，已知补给和换人方案用 `game.adviseChoice`，最后由 Agent 判断。 |
| 限时活动与冒险 | 依目标、剩余时间和已开放内容选关。用 `game.scan({ sessionId, cycleId, observe, scope: 'story' })` 辨认任务页、蓝色导航提示和对话候选。剧情归属、跳过、主线范围和资源取舍由 Agent 核实。 |

同一段任务复用工作流。每次 `action` 后读取新画面。获准退出遗器、饰品、花萼结算或继续货币战争普通节点时，优先用 [`game.runBattleResume`](automation/README.md#战后续接)。只看战斗用 `game.watchBattle`。差分宇宙连跑由 `runDuRooms` 自行等战斗、核验终点，结算页保留存档选择。只有从进房起全程运行才传 `fromEntry: true`，严格连跑数读 `stats.fullRooms.length`。

遇到 `agent` 时处理该分支，从核实后的画面和原授权重新建立工作流。遇到 `done` 时核对结果并继续剩余目标，遇到 `stop` 时结束会话。遇到 `user` 时停止输入，说明需要手动完成的最短步骤，等用户明确继续后从新画面恢复。实机任务以游戏界面变化验收。结构化回放用于开发验证。

本地分身另读 `.local/native/features.json`。预览复核后可用 `scan` 获取局部图，副本设置可用 `guardUi: true` 拦截与复核记录矛盾的数字。仅在本地客户端卡住时考虑 [Lumine 2](native/lumine/README.md)。云游戏沿用已有工作流，不加载 Lumine 2。先查教程和反应时间，默认用只读 `shadow`。不得把模型原始键鼠序列传给游戏。辅助移动要求已核实的免费、可逆场景和明确的当次移动授权。复用同一个导航器，连续两次未改善或总计三次尝试后交接。用 `await navigation?.close()` 释放模型。

差分宇宙的策略由本机 `duStrategyMode` 控制。默认 `hybrid` 自动选择已核实的免费选项，陌生组合、无法区分的候选及资源取舍交给 Agent。可用 `strategyMode` 覆盖单次调用。按[连续演算说明](automation/README.md#连续演算)设置已获授权的 `state` 偏好。先读 `handoff.kind`、`reason` 和最新一帧，区分策略、导航、战斗、回执和安全中断。只处理当前分支，恢复时重新绑定画面，不沿用上一段的确认状态。

接敌以出现战斗或经核实的胜利奖励为准。秘技可选，普通战斗域尚有部分布局需要 Agent 协助靠近或普攻。不要为消耗秘技点停留或重复施放。分开报告单次实机完整过房、策略接管、修规则后分段续跑和离线回放。

本机已开启 `duObjectAssist` 时，在开局前调用 `await game.prepareDuDetector()` 检查状态。只在 `ready` 时统计模型辅助。连续演算由 `game.runDuRooms` 自动使用目标检测器，复核可用 `game.inspectDuObjects(jpeg)`。候选框不说明门已开启，也不代表可以互动。记录 `stats.detector`、`stats.fullRooms` 及首次交接原因，任务结束调用 `await game.closeDuDetector()` 释放显存。

创建分身也会触发 Windows 登录自启。优先复用当前绑定。用户选定 `pauseSteamStartup` 后，按[Steam 保护说明](native/README.md#保护主桌面的-steam)使用 `control.ps1 Connect`，等恢复核验完成再继续。不单独启动第二份 Steam，不结束用户的应用。

## 记录与复用

- 通用的操作规律、局限与可复现问题写入[玩法笔记](docs/playbook.md)或对应模块文档。改动后运行 README 中的公共测试。
- 当前存档、角色与余额、浏览器资料、个人授权写入 `.local/CONTEXT.md`。实际领取、任务结算与压缩凭证按日期留在本地。发版前检查暂存文件、二进制和提交历史。
- 开启 `captureTraining` 时复用已经压缩的整帧，按状态采样。收尾归档后执行 `vision/task.py collect --session <会话>`。有本机权重时用 `vision/triage.py --session <会话>` 先看压缩拼图，再核对所选整图并抽查漏检。审核后执行 `after-task`。星琼图标检测只用于离线审核。界面分类器通过独立导出和回放接入，训练完成后不自动替换。[训练说明](vision/README.md)
- 对照测速使用 `captureTraining: false`。正式采样后可用 [界面预标](vision/README.md#在日常采样后预标) 的 `--cache` 复用检测结果，保留新的输出目录并独立核对标注。缓存不提供操作授权。
- 新机器直接使用仓库内的脚本、资料和笔记。其他 Agent 的会话历史和个人安装的技能均为可选补充。
