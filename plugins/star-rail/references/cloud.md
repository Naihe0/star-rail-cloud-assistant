# Chrome 会话

仅限用户指定的官方游戏页面。先确认是本机允许操作的 Chrome，复用对应标签或按委托打开 https://sr.mihoyo.com/cloud/ 。先核实免费时长或有效畅玩卡。只允许免费入口，网络错误可有限间隔重试。初次登录优先由用户在官方页使用米游社扫码。出现登录失效、验证码或异地登录立即停止。不要收集 Cookie、验证码、UID 或凭据，不操作其他标签。禁止充值、抽卡、花星琼补体力和未经许可的资源支出。

插件根目录在本文件的上一级。运行 `node <插件根目录>/cli.mjs entry` 获取 statement。在能控制该 Chrome 标签页的同一个 JS 环境中执行导入语句，遵守宿主的浏览器操作规范。以实际绑定的标签作为 tab。无需从仓库另装依赖。

```js
const first = await rail.preview(tab)
await nodeRepl.emitImage(first.jpeg)
// 在定义 verify 前核对账号别名和周期，避免闭包读取到尚未赋值的变量。
// home 取同一安装目录 cli.mjs entry 的返回值。
const {game,observe,close,batch,job,version} = await rail.connect(tab,{verify,jobId,home})
const firstFrame = await observe({preferredWidth:1200})
const binding = await job?.status()
// 日常任务须确认 binding.bound 为 true，且 firstFrame.observation 已核实。
let afterInputAt = Date.now() - 1
const inspectPage = (scope,expect)=>game.scan({sessionId,cycleId,observe,scope,expect,afterInputAt})
```

所有云游戏任务使用[本机记录](jobs.md)的 jobId。技能入口共用已安装的 cloud.mjs。绑定后通过 job.checkScope(goal) 确认当前玩法，inspect 和日常查询使用 job.checkScope('read')。先核实当前账号别名、真实周期、登录状态、游戏内容和遮挡，再定义示例的 sessionId、cycleId 和逐帧函数 `verify(state,capturedAt)`。函数依据当前标签实际 AX 文本、已核验的登录与本次画面返回 `{sessionId,cycleId,auth:'ready',blocker:'none',screenVerified:true}`。不得写死为通过。未确认时返回 unknown，异常登录返回 expired、captcha 或 remoteLogin。点击像素和截图尺寸不同要同时提供 width、height，按真实点击空间绑定。使用完整视口保留黑边。预览图只供识别，不能直接用压缩图坐标点击。

每次手动操作后立即更新 afterInputAt，再取新帧。实训页用 `await inspectPage('daily','training')`。复核优先取局部，回执按 source、jade、capturedAt 核对，不能以预计奖励代替实际到账。脚本返回 agent 只处理当前分支，done 复核后继续剩余目标，stop 停止，user 等待用户。禁止重发不确定是否已生效的输入。
