---
name: universe
description: 在云·星穹铁道推进差分宇宙、模拟宇宙、货币战争或核对周奖励。区分宇宙续档、周积分与饰品提取。
---

按[连接与复核](../../references/cloud.md)读取真实标签和界面。分清赛季、模式、存档和本次目标。不要把续档改成重开。

差分宇宙连续演算在核实入口后使用 `game.runDuRooms`。仅在进房时就开始运行才标记 fromEntry。按 handoff.kind 与最新画面交接，只有确认进入战斗或读到胜利回执才算接敌。默认 hybrid 只处理已核实的免费分支。未知策略交给 Agent，资源取舍需在授权内。用 stats.fullRooms 核算完整过房数。

货币战争使用 `game.start({flow:'currency',sessionId,cycleId,plan})`，先核对赛季和队伍。通过 `game.scan`、`game.adviseChoice` 复核可见选项，Agent 选阵容、投资和路线。普通战斗结算用 `game.runBattleResume`。遇到陌生机制或尚未支持的模拟宇宙页面先读局内说明，不能继续时按最新进度交接。结束时释放检测器并核实存档。
