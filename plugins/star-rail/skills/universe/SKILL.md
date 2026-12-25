---
name: universe
description: 星轨助手的差分宇宙、模拟宇宙、货币战争、周奖励，区分宇宙续档、周积分与饰品提取，支持云游戏的队列接续和战后判断。
---

先按[任务登记](../../references/jobs.md)核对任务，绑定排队的 jobId 和 home。差分宇宙用 du，模拟宇宙用 simulated，货币战争用 currency，共享周奖励用 weekly。先取新帧确认 job.bound，再用 job.checkScope(goal)。按[连接与复核](../../references/cloud.md)读取真实标签和界面。分清赛季、模式、存档和本次目标。不要把续档改成重开。

4.7 和 4.8 均传实际游戏版本。4.8 的乐园漫记使用 `version:'4.8'`、`expansion:'arcadian_chronicles'`，仅复用已知路线与祝福的比较规则。货币战争仅在核实 `season:'Voyage Into the Canvas'` 后传入当前版本、赛季和实际模式，战后续接也在 currency 对象中传入这些字段。标准升段用 rank 和 standard。核实普通战斗已开始时，战后续接传 verifiedBattleEntry:true。奇美拉、首领预告和位面转换需读新帧复核。标准投资可按当前三张卡及明确目标调用只读建议。超频建议沿用 4.7 资料，逐项对照当前说明。陌生效果、换季或末节点交给 Agent 复核。

差分宇宙连续演算在核实入口后使用 `game.runDuRooms`。仅在进房时就开始运行才标记 fromEntry。按 handoff.kind 与最新画面交接，只有确认进入战斗或读到胜利回执才算接敌。默认 hybrid 只处理已核实的免费分支。未知策略交给 Agent，资源取舍需在授权内。用 stats.fullRooms 核算完整过房数。

遇到陌生机制或尚未支持的模拟宇宙页面先读局内说明，不能继续时按最新进度交接。对应流程和传参示例见插件 cli.mjs suite 返回目录的 automation/README.md。需要资料时调用 rail_library。只有 du 可连续演算。普通模拟宇宙和差分周积分可用 game.start 的 universe 流程。切页后重新核实当前范围，暂停后不继续输入。完成时核实存档和实际奖励，用 await job.finish() 结算，再在 finally 里 await close() 释放检测器。

## 货币战争

云端和本机都遵循以下决策顺序。使用 `game.start({flow:'currency',sessionId,cycleId,plan})` 核对赛季、模式、存档和队伍。升段选标准博弈，先确认最高已解锁职级。比较攻略、买人、装备和主角光环分别用 `guide`、`shop`、`equipment`、`plot-armor`。字段见组件的 automation/README.md。

开局记录交易策略、投资、伙伴、攻略和特殊触发条件，策略改变时更新。每轮先把能获得的信息汇集到一次判断中。先收球再购物。用 `collect:true` 自动关店、取球、处理武器箱、重开店。满席且需要腾位时顺便决定其余已知的取舍。刷新后只重算受新货架影响的部分，保留原先仍成立的部署、装备与预算。先想清能否利用免费升级、卖出返还、首件合成返还或特殊刷新，再安排执行顺序。根据实际交易策略和首领风险调整，不强制固定顺序或每轮消费。锁店、特殊道具、合成和陌生交互尚未被脚本核实时由 Agent 补足，不能假设成功。

先看 `indexStatus` 或调用 `await game.currencyIndex({version,season})`。首次出现 `check-data-bank` 时，在首页打开「数据银行」，按 `remaining` 核对分类，优先补缺漏。用 `game.scan` 的 `scope:'battle'`、`expect:'currencyIndex'` 和 `strategy:{family:'currency',version,season,runMode,kind:'index'}`。核完一类调用 `game.currencyIndex({version,season,op:'checked',kind,confirmed:true})`。续档正在局内时等自然返回首页。只领奖不特意采集。 4.8 的增量记录与 4.7 分开。只录当前界面核实的公开事实。

新内容按整页收录，未购买、未选和被刷走的候选都要记。`runCurrencyPreparation` 自动收集商店，`game.scan` 传本赛季 `strategy`。手读投资、补给、商店、装备或光环页时，`game.adviseChoice` 传 `observed:true` 和所有候选。装备及光环另传 `visibleItems` 的完整物品名列表，角色候选是佩戴者。模拟比较省略 `observed`。查卡面用 `game.currencyIndex({version,season,runMode,op:'lookup',kind,name})`，标准模式可看 `standard.effect`。只见名字用 `op:'observe'`，读到确切公共字段再用 `op:'record',confirmed:true,entries:[{kind,name,source,fields}]` 补充。冲突重读。扫过货架不代表做完整类图鉴。个人偏好、账号解锁与练度不作公共标签。详见组件 automation/README.md。

1. 开局或接档时，先确认商店已收起，再打开备战页右上角的书本，或在投资页点「攻略」。核对本赛季、当前模式的运营思路、过渡阵容、前后台站位和装备。按已有角色、经济和目标选一套可行方案，点应用并核实已应用标记及装备追踪。核心未定时可先参考过渡建议，定下主输出或转阵时重新匹配。分开记录查看、应用和追踪。
2. 买人、升人口、投资和选奖励时，结合这套方案和当前缺口判断。补给、拾取或刷新前检查备战席，保留能升星、补羁绊或用于换阵的角色。需要腾位时核对头像和返还金币，出售本局多余候补。
   按收球、开箱和选择奖励后的最新棋盘一次决定卖谁、买谁、是否搜卡、升人口、换人、装备和开战。简中和英文普通整备页提供 `game.runCurrencyPreparation` 时优先整段执行，按组件 automation/README.md 的「货币战争连续整备」传参。招一个人补空位可直接下 `order:{name,row,experienceLeft}`，脚本解决找货位、连续升级和拖放。每次只在出现新的随机结果、实际回执异常或计划完成时重新决策。缺回执时先核对实际余额、售空位和阵容，不能重复提交原计划。连续挑战的普通节点优先在开战计划中加 `afterBattle:'collect'`，结算后直接收下一轮掉落。遇到 `gather` 先读其回执，按已经到达的步骤决策，避免重收。
   已核实的多余替补一次列入 `sell`，例如 `sell:[{from:4,name:'流萤',verified:true},{from:3,name:'真珠',verified:true}]`。简中默认一星无装备，一费二星写 `stars:2`，同意退回已知装备时写实际件数 `returnEquipment`。多张普通卡放进同一 `buy`，合星卡单列 `afterBench`。已有替补要升人口时同一计划写 `levelTo`、`reserve`、`deploy` 和经验购买次数。确定次数用 `xpBuys`，只有上限用 `maxXp`，不混用。脚本会连点同批已核实的目标，再核对整批扣款、货位和人选。等整段返回，再看结果。只在异常时复核最后一笔，重新下达剩余计划。 先看经验按钮外的额外扣费。4.8 标准博弈已核实「成长的烦恼」逐笔多扣 1 金时，计划顶层传 `xpSurcharge:1`，每笔预算 5 金，仍只得 4 点经验。
   以当局投资文字和实收利息为准，用 `game.currencyRun` 保存当局交易策略 `tradeStrategy`、已确认效果 `effects`、投资及利率。利息未核实时传 `interest:null`。按实际收益灵活调整先后、阵容和保留金币，后续整备带上本局 `runId`。首领前复查新掉落、装备箱、替补、商店、余款和成装。终关用全部可用预算评估能否升星、补人口或换装。每局单独核对这几项。
   顶部掉落可能与商店货位重叠。只有当轮已确认清空才填写 `review.drops` 的 `none` 或 `collected`。未确认时脚本会先收店查看。收过球会返回新棋盘，收到 `free-bench` 先腾位，收到 `choose-box-item` 先选道具，再接续收集。拖动时用 `view.slots` 和 `view.placement?.warnings` 辅助核对人数及站位。道具也占备战席。状态不明或变化迟缓时先等稳定画面。
3. 用 `game.scan`、`game.adviseChoice` 复核可见选项。攻略缺失、推荐冲突或不熟悉机制时，主动核对局内技能和道具说明，仍不明确就查同版本同模式的公开攻略。检索只用玩法信息，以当前游戏的效果文字为准。
4. 分配主角光环和关键装备前，核对角色在该模式的实际职责、前后台生效条件、局内适配名单和更换代价。有战报时查看实际输出与辅助贡献。有私有档案时可用 `game.inspectCurrencyRoster` 核对实际生效的星魂和行迹，`state.builds` 只填与本局角色形态、来源和站位一致的已核实优势。不要凭星级或羁绊标签认定主输出。无法确认适配时先保留可逆选择，阵容变化或战报偏离预期再调整。
   主角光环先看压缩全图，逐个核对所选卡下方的 「适配角色」或 `Compatible Character` 头像。看不清就放大含名单的整张卡。填 `state.compatibleVerified:true` 和 `state.compatibleCharacters`，同羁绊候选还要比较实际受益者和额外门槛。确认后查看角色详情的已装备光环。
5. 云端确认开战后立即启动下一步的战后流程。组件提供 `game.ensureBattleControls` 时，给战后流程传本场固定的 `battleId`、`verifiedBattleEntry:true` 和 `afterInputAt`，让脚本尽早确认二倍速和自动战斗。终结技期间的斜杠表示临时锁定，等普通行动恢复。已开启、锁定或不明时不点。同一战斗重接时沿用编号并检查 `stats.settings.actions`。仅观察时不传入战参数。
6. 普通胜利用 `game.runBattleResume` 继续，终关胜利用 `game.runCurrencyResults` 逐页存图并返回首页。本机用 `native/run-reviewed.mjs` 的 `flow:'currency'`。先核对 `finalNode` 和 `pendingChoice:false`，已知晋升动画由脚本等待。落败或中断时先看新帧及已执行动作，按当前评级、阵容或战报页指定 `currency.resumeAt` 续接。核实实际职级变化，评级单独记录。
   见到战果就结束战斗等待。禁止用循环等待其他目标页来代替战斗观察。简中「挑战结束」和「挑战成功」可能都有「继续挑战」。先看标题和节点。生命值动画只等待可核实的按钮。普通胜利后回整备，终关依次核对「前往结算」「下一步」「下一页」「返回货币战争」。放大本次完整名单核对站位、伤害及阵容变化。
