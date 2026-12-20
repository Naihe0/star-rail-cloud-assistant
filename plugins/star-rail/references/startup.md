# Windows 本机分身的自启保护

从安装版 `node cli.mjs suite` 返回目录读取 `native/README.md` 中的“当前用户应用自启保护”。用户已经明确选择动态暂停时，按以下步骤执行。仅在本机有明确分身委托和授权时新建。保留 Windows 的交互式提权。

1. 用 `node cli.mjs desktop check` 核对本机开关和待恢复状态。已有会话优先复用。确认 `startup.enabled` 为 true，`startup.issue` 为空，主账号受保护，无游戏、分身或待恢复项。另核对主桌面应用进程与默认音源。
2. 在组件根目录先设置 `$rail = '.\native\windows\control.ps1'`，执行 `& $rail Privacy`、`& $rail Status` 和 `& $rail PreviewStartup -AllUserStartup`。普通应用只处理当前用户的入口，按每次预览和登录前复查动态确定，无固定数量。 如果 `startup.vendor.mode` 为 `once` 或 `batch`，还须运行 `& $rail PreviewVendorStartup`。只核验 `\ASUS\NoiseCancelingEngine` 和 `\AIMemoryBoost`。遇到 `Unknown`、`VendorStartupPending` 或设备偏好与预览矛盾时停止登录。
3. 新建时用 `& $rail Connect -StartupTrial -AllUserStartup -Hold` 保持独立终端。在另一终端重新设置 $rail，核对绑定、恢复、主桌面进程和音源。宿主等待启动队列证据，最长可达十分钟。不能按固定秒数提前恢复。 若需暂停厂商任务，Windows 会请求用户确认 `RailVendorGuard.exe`。`batch` 可在同一 Windows 会话的 30 分钟内保护至多 3 次启动。`CheckVendorGuard` 只联系现有助手，`desktop vendor-stop` 提前结束空闲复用。游戏提权仍独立。
4. 确认本轮应用、Steam 自启和可选厂商任务均已恢复，`VendorStartupPending` 为 False。暂停过厂商任务时，确认本次 `vendor-startup restored-verified` 早于 `ready`，分身内保留会话标记。隔离自测 `& $rail SelfTest` 通过后才可按授权调用 `& $rail Play -StartupTrial`。失败不降级，不结束主用户的应用。 没有匹配的启用任务时核对 `vendor-startup skipped count=0`。
5. 收尾时执行 `& $rail End`，等待本次分身编号和登录时间对应的 `end-verified`。Windows 在注销时可能暂时拒绝查询会话，宿主会在原有 20 秒期限内重试。看到 `session-logoff-query-deferred` 时等待同一宿主完成，不要重复注销。随后查 `Status` 和 `Privacy`，确认已断开、所有待恢复标记均为 False。
6. 若未收到正常结束回执，先核实本次绑定、日志和分身是否已注销。原宿主和分身均已退出后，按原生说明用 `& $rail RestoreSessionMarkers` 核对遗留的会话标记。应用自启记录用 `RestoreUserStartup`，旧版 Steam 记录用 `RestoreSteamStartup`。分别报告自动完成和额外恢复。不要重放启动命令或手动删除会话标记。
7. `VendorStartupPending` 表示上次任务状态待核对。先确认分身和助手均已退出，按组件 `native/README.md` 中“可选的华硕与技嘉登录任务保护”核实并恢复原开关。`& $rail ConfirmVendorStartup` 仅在原定义已完整恢复时清除待核对记录。禁止根据厂商名称猜测任务或重新启用原先关闭的入口。
