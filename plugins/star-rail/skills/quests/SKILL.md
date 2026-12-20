---
name: quests
description: 星轨助手的限时活动、冒险、同行及明确委托的开拓任务，核对互动对象、剧情范围和阶段奖励。
---

先按[任务登记](../../references/jobs.md)识别 events 限时活动、adventure 冒险、companion 同行或 story 开拓任务，用原 jobId 和 home 接入。主线必须有明确的用户委托。按[连接与复核](../../references/cloud.md)绑定标签。活动优先核对剩余时间、已开放关卡和已有进度。查看活动用 scope 为 activity，任务与对话用 story，互动提示用 interaction。调用 `game.scan` 后先看 view、next、reason，必要时复核局部截图。

先确认任务归属。本次未指定主线时不要推进主线。按用户选择处理剧情跳过。导航中可转动视角找标记和距离，停滞时核对快捷导航。标记颜色或 F 提示不能单独确认交互对象。陌生小游戏先读局内说明，网络延迟使操作无法可靠完成时只交接必要片段。云端不启动 Lumine 2、Windows 分身或系统键鼠。领取按本次授权和实际回执核算，新帧核实后执行 await job.checkScope(goal)，在当前已绑定的标签复核目标并按授权点击或按键。每次外部输入后立刻记录 afterInputAt，暂停或失去绑定不得继续操作。剧情判断和分支由 Agent 接手，任务范围不切换。完成时 await job.finish()，最后在 finally 里 await close()。
