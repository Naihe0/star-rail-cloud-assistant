# 在本机登记并接续任务

先调用 rail_status 查看本机记录。如果当前项目有 `.local/plugin-state`，也用安装缓存下的 `node cli.mjs --workspace status` 查看项目记录。已有非终结任务先核对委托和实际画面。相同任务可以继续等待绑定的 queued 记录。running 由另一个已绑定的连接控制。暂停后明确要求恢复才用 rail_control 的 resume 重新排队，原连接不能续用。用户要求停止，立即停手并调用 stop。只读委托不得中断他人的任务。

## 先选定可写目录

首次使用自动执行插件 `node cli.mjs init`，使用 `node cli.mjs entry` 的 home 和导入语句。在能操作浏览器的同一 JS 环境调用 `await rail.checkStorage(home)`，尽量在开始计时前完成。若默认目录不可写，在受信任的私有项目根目录运行一次 `node <插件路径>/cli.mjs link-workspace`，所有任务须已结束。再次运行 entry，检查 home 指向该项目 .local/plugin-state 并重新运行 init。通过 rail_status 和 CLI 双向核对同一记录。此设备上的后续面板、MCP 和 CLI 自动跟随此目录。不要给其他机器传递路径或授权。

仅临时使用独立项目记录时给子命令加 `--workspace` 前缀，不要将其与其他目录混用。浏览器传入明确的 home，项目目录仍不可写时停止输入。登录、验证码及异地登录限制见[连接说明](cloud.md)。

两种目录的执行记录彼此独立。已有任务不得直接切换或重登预算。只有同一委托刚登记尚未执行、仍为 queued、spent 为 0、pending 为空且未发出领取、取用资源或挑战等动作时，才可结束这个空记录，在可写目录登记原预算。有待结算记录时先核实当前关卡与余额。

## 执行和收尾

- 确认没有运行中的任务后，用 rail_plan 传入 goal、budget 和可选 kinds。项目模式对应命令为 `node cli.mjs --workspace plan daily 40 relic ornament`，替换为本轮实际参数。只查看用 inspect，日常用 daily，只刷本用 stage。其余入口为 du、simulated、currency、weekly、events、adventure、companion、story，预算固定为 0。budget 是本轮总的普通开拓力上限，默认为 0，绝不包含其他资源。仅在用户授权刷本时配置已允许的种类。队列不会自行运行。
- 如本地对话没有加载 MCP 工具，使用当前插件目录下的 `node cli.mjs status`、`node cli.mjs plan daily 40 relic ornament`、`node cli.mjs control <id> pause` 和 `node cli.mjs history` 访问同一记录。示例 40 需要本次实际授权。无法写入本机记录时报告原因，不得绕开预算。
- 把 job.id 作为 jobId 传入 `rail.connect(tab,{verify,jobId})`。`await job.status()` 可以在绑定前查询。返回 queued 和 verify-frame 时，先在当前标签核实角色和周期，再调用 `await observe({preferredWidth:1200})` 或 scan。若仍是 verify-frame，检查刚才的 observation 和 verify 函数实际读到的别名，不要另建任务。每次外部切页前确认 running、bound 为 true 且 next 为 ready，操作后更新 afterInputAt。in-use 表示另一连接占用，reconnect 表示旧连接已失效。暂停或停止后不能继续手动输入。认证异常立即停。
- 已核验的实训页可调用 `await job.progress({activity,claimedTiers})`，填本页已领总档数。runDailyClaims 会自动记录识别到的进度和本次成功的星琼回执。游戏内人工补验的回执单独报告，不把推算填入自动记录。
- 待结算的 pending 批次不得再次开战。确认胜利、入场前普通开拓力、结算后余额和必要时的自然恢复量后，调用 `await job.settle({before,after,regenerated:0,victory:true})`。不能补造自然恢复量。无法确认时保留记录，先核查再继续。
- 工作完成后调用 `await job.finish()`，最后在 finally 里调用 `await close()`。未完成就关闭连接会暂停该任务。用 rail_status 或 rail_history 复核。口头总结同时标明未完成目标和需人工核验的部分。
