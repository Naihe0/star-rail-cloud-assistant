# 普通开拓力

先核对普通余额、加成、目标、等级、次数、报价、快捷补充和队伍。偏好只参与排序。未明确指定时使用当前已确认能完成的队伍。先核实快捷补充关闭，绝不选后备、燃料、星琼或其他替代资源。无法区分时停止输入。

每批在当前预算内创建 `game.start({flow:'daily',sessionId,cycleId,plan:{stageIds:[id],teamPresetId,drainAfterCap:true,maxRunsPerBatch:runs,maxPowerPerBatch:budget,stopAfterBatch:true}})`。从实机获得以上变量。先用 `game.scan({sessionId,cycleId,observe,scope:'stage',afterInputAt})` 检查设置页。用刚捕获的整帧和唯一可见控件，依次处理 daily.staminaSetup、daily.party 和实际遇到的 daily.encounter。每次动作后重读，未确认报价、余额或队伍不可开战。

普通遗器和位面饰品每次 40，花萼每次 10。每批需同时满足实际普通余额和用户预算。开战后核对自动战斗，用 game.watchBattle 观察，或 game.runBattleResume 处理已核实的胜利结算。按实际胜利、奖励回执和新余额核对，考虑自然恢复，未确认不得重复入场。
