---
name: universe
description: 星轨助手的差分宇宙、模拟宇宙、货币战争、周奖励，区分宇宙续档、周积分与饰品提取，支持云游戏的队列接续和战后判断。
---

先按[任务登记](../../references/jobs.md)核对任务，绑定排队的 jobId 和 home。差分宇宙用 du，模拟宇宙用 simulated，货币战争用 currency，共享周奖励用 weekly。先取新帧确认 job.bound，再用 job.checkScope(goal)。按[连接与复核](../../references/cloud.md)读取真实标签和界面。分清赛季、模式、存档和本次目标。不要把续档改成重开。

4.7 和 4.8 均传实际游戏版本。4.8 的乐园漫记使用 `version:'4.8'`、`expansion:'arcadian_chronicles'`，仅复用已知路线与祝福的比较规则。货币战争仅在核实 `season:'Voyage Into the Canvas'` 后传入当前版本、赛季和实际模式，战后续接也在 currency 对象中传入这些字段。标准升段用 rank 和 standard。核实普通战斗已开始时，战后续接传 verifiedBattleEntry:true。奇美拉、首领预告和位面转换需读新帧复核。标准投资可按当前三张卡及明确目标调用只读建议。超频建议沿用 4.7 资料，逐项对照当前说明。陌生效果、换季或末节点交给 Agent 复核。

差分宇宙连续演算在核实入口后使用 `game.runDuRooms`。仅在进房时就开始运行才标记 fromEntry。按 handoff.kind 与最新画面交接，只有确认进入战斗或读到胜利回执才算接敌。默认 hybrid 只处理已核实的免费分支。未知策略交给 Agent，资源取舍需在授权内。用 stats.fullRooms 核算完整过房数。

货币战争使用 `game.start({flow:'currency',sessionId,cycleId,plan})`，先核对赛季和队伍。通过 `game.scan`、`game.adviseChoice` 复核可见选项，Agent 选阵容、投资和路线。普通战斗结算用 `game.runBattleResume`。遇到陌生机制或尚未支持的模拟宇宙页面先读局内说明，不能继续时按最新进度交接。对应流程和传参示例见插件 cli.mjs suite 返回目录的 automation/README.md。需要资料时调用 rail_library。只有 du 可连续演算。普通模拟宇宙和差分周积分可用 game.start 的 universe 流程。切页后重新核实当前范围，暂停后不继续输入。完成时核实存档和实际奖励，用 await job.finish() 结算，再在 finally 里 await close() 释放检测器。
