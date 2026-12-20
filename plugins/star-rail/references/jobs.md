# 在本机登记并接续任务

先调用 rail_status 查看本机记录。已有非终结任务先核对委托和实际画面。相同任务可以继续等待绑定的 queued 记录。running 由另一个已绑定的连接控制。暂停后明确要求恢复才用 rail_control 的 resume 重新排队，原连接不能续用。用户要求停止，立即停手并调用 stop。只读委托不得中断他人的任务。

- 确认没有运行中的任务后，用 rail_plan 传入 goal、budget 和可选 kinds。只查看用 inspect，日常用 daily，只刷本用 stage。budget 是本轮总的普通开拓力上限，默认为 0，绝不包含其他资源。仅在用户授权刷本时配置已允许的种类。队列不会自行运行。
- 如本地对话没有加载 MCP 工具，使用当前插件目录下的 `node cli.mjs status`、`node cli.mjs plan daily 40 relic ornament`、`node cli.mjs control <id> pause` 和 `node cli.mjs history` 访问同一记录。示例 40 需要本次实际授权。无法写入本机记录时报告原因，不得绕开预算。
- 把 job.id 作为 jobId 传入 `rail.connect(tab,{verify,jobId})`。在已核实账号别名和周期后首次 observe 或 scan 时绑定。使用同一个连接到结束。外部切页动作前核对 `await job.status()` 仍是 running，操作后更新 afterInputAt。暂停或停止后不能继续手动输入。认证异常立即停。
- 已核验的实训页可调用 `await job.progress({activity,claimedTiers})`，填本页已领总档数。runDailyClaims 会自动记录识别到的进度和本次成功的星琼回执。游戏内人工补验的回执单独报告，不把推算填入自动记录。
- 待结算的 pending 批次不得再次开战。确认胜利、入场前普通开拓力、结算后余额和必要时的自然恢复量后，调用 `await job.settle({before,after,regenerated:0,victory:true})`。不能补造自然恢复量。无法确认时保留记录，先核查再继续。
- 工作完成后调用 `await job.finish()`，最后在 finally 里调用 `await close()`。未完成就关闭连接会暂停该任务。用 rail_status 或 rail_history 复核。口头总结同时标明未完成目标和需人工核验的部分。
