---
name: daily
description: 在 Chrome 玩云·星穹铁道时，核对每日实训、派遣和免费补给，按本次授权领取或消耗普通开拓力刷遗器、位面饰品、花萼。
---

先按[任务登记与接续](../../references/jobs.md)查 rail_status 和已有项目记录。按[连接与复核](../../references/cloud.md)从本插件导入 cloud.mjs，在同一个浏览器环境实测 rail.checkStorage()。确认数据目录可写后用 rail_plan 或项目模式登记本次范围，再以 jobId 建立连接并记录实际版本。未明确领取或消耗的只读请求只调用 scan、inspect。暂停或停止时立即停止所有游戏输入。

- 每日实训先核对列车补给，用 F4 打开指南，检查选中的是每日实训。在已确认的免费补给、实训或派遣页面实际调用 `game.runDailyClaims({sessionId,cycleId,observe,afterInputAt,allowSupply,checkAssignments,onReceipt})`。两个开关只按本次委托开启。已核实当日补给时传入 `supplyStatus` 为 claimed 或 notEntitled。遇到 agent 时只处理待核分支。实训卡会重排，领取后重新取帧。
- 授权刷本时按[普通开拓力](../../references/stage.md)执行。结算退出后复核余额并回实训页检查新达标任务。
- 仅将新到账回执记入本次星琼，核实 500 和五个已领状态。已领、未达标、已点击未确认分开报告。汇总普通开拓力前后值、关卡、次数、花费、识别接管和未完成项。凭证按本机偏好保存。
- 核对 job 的 pending、spent 和 jade 后，已完成时 `await job.finish()`，最后 `await close()`。仅结束自己开启且未被要求保留的云游戏计时实例，保留浏览器登录。
