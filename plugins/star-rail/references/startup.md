# Windows 本机分身的自启保护

本机若已启用 `startup.livePreview.enabled`，新建和重连会自动打开只读预览，随分身退出。需要重开窗口时用 `node cli.mjs desktop preview-open`。检查、开关预览和重新开窗都不创建分身，也不改变自启保护或服务设置。

从安装版 `node cli.mjs suite` 返回目录读取 `native/README.md` 中的“当前用户应用自启保护”。用户已经明确选择动态暂停时，按以下步骤执行。仅在本机有明确分身委托和授权时新建。保留 Windows 的交互式提权。

1. 用 `node cli.mjs desktop check` 核对本机开关和待恢复状态。已有会话优先复用。确认 `startup.enabled` 为 true，`startup.issue` 为空，主账号受保护，无游戏、分身或待恢复项。另核对主桌面应用进程与默认音源。
2. 在组件根目录先设置 `$rail = '.\native\windows\control.ps1'`，执行 `& $rail Privacy`、`& $rail Status` 和 `& $rail PreviewStartup -AllUserStartup`。普通应用只处理当前用户的入口，按每次预览和登录前复查动态确定，无固定数量。 如果 `startup.vendor.mode` 为 `once` 或 `batch`，还须运行 `& $rail PreviewVendorStartup`。只核验 `\ASUS\NoiseCancelingEngine` 和 `\AIMemoryBoost`。遇到 `Unknown`、`VendorStartupPending` 或设备偏好与预览矛盾时停止登录。
3. 选择下方对应入口，在独立终端保持连接。等待本轮启动队列完成，最长可达十分钟。
   - **新建分身并启动游戏**时按本次扫描的 `startup.gameLaunch` 操作。`service` 要求 `startup.service=ready`，使用 `& $rail Connect -AllUserStartup -StartupTrial -PrepareGame -UseService -Hold`。第 4 步执行 `& $rail Play -StartupTrial -PrepareGame -UseService`。两步都保留服务参数，发现异常停止，不另发起提权。
   - `combined` 使用 `& $rail Connect -AllUserStartup -StartupTrial -PrepareGame -Hold`。系统会核实已保存的本机游戏和签名，用户确认本次 `RailWorker.exe`。这次确认只覆盖当前保护与游戏启动。
   - `reuse-guard` 时核对现有空闲助手，`& $rail CheckVendorGuard` 应返回 Running 和 Contacted 均为 True。已确认的助手只保护厂商任务，游戏仍由用户确认一次。`standard` 表示没有需要暂停的厂商任务。这两种情况都用 `& $rail Connect -StartupTrial -AllUserStartup -Hold`。
   - `needs-path` 表示缺少已保存的游戏路径，先核对本机游戏选择。`blocked` 时核实已有绑定或阻塞原因，不新建。只开分身时不申请游戏权限，按原有自启选择使用不带 `-PrepareGame` 的 Connect。
4. 在另一终端重新设置 $rail，核对绑定、主桌面进程和音源。确认应用、Steam 自启和厂商任务均已恢复，`VendorStartupPending` 为 False。暂停过厂商任务时，确认本次 `vendor-startup restored-verified` 早于 `ready`，分身内保留会话标记。合并启动须核对 `Status` 的 `PreparedGame=True`，在任务恢复后 120 秒内执行 `& $rail Play -StartupTrial -PrepareGame`。它先以普通权限完成隔离自测，通过后才启动游戏。普通入口先运行 `& $rail SelfTest`，再按授权执行 `& $rail Play -StartupTrial`。未暂停厂商任务时按实际选择核对跳过记录。合并失败、超时或用户取消时不降级，不重复请求系统确认。未开游戏可用 `End` 取消并收尾。
5. 收尾时执行 `& $rail End`，等待本次分身编号和登录时间对应的 `end-verified`。Windows 在注销时可能暂时拒绝查询会话，宿主会在原有 20 秒期限内重试。看到 `session-logoff-query-deferred` 时等待同一宿主完成，不要重复注销。随后查 `Status` 和 `Privacy`，确认已断开、所有待恢复标记均为 False。
6. 若未收到正常结束回执，先核实本次绑定、日志和分身是否已注销。原宿主和分身均已退出后，按原生说明用 `& $rail RestoreSessionMarkers` 核对遗留的会话标记。应用自启记录用 `RestoreUserStartup`，旧版 Steam 记录用 `RestoreSteamStartup`。分别报告自动完成和额外恢复。不要重放启动命令或手动删除会话标记。
7. `VendorStartupPending` 表示上次任务状态待核对。先确认分身和助手均已退出，按组件 `native/README.md` 中“可选的华硕与技嘉登录任务保护”核实并恢复原开关。`& $rail ConfirmVendorStartup` 仅在原定义已完整恢复时清除待核对记录。禁止根据厂商名称猜测任务或重新启用原先关闭的入口。
