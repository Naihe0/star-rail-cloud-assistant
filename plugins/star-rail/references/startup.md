# Windows 本机分身的自启保护

从安装版 `node cli.mjs suite` 返回目录读取 `native/README.md` 中的“当前用户应用自启保护”。用户已经明确选择动态暂停时，按以下步骤执行。仅在本机有明确分身委托和授权时新建。保留 Windows 的交互式提权。

1. 用 `node cli.mjs desktop check` 核对本机开关和待恢复状态。已有会话优先复用。确认 `startup.enabled` 为 true，`startup.issue` 为空，主账号受保护，无游戏、分身或待恢复项。另核对主桌面应用进程与默认音源。
2. 在组件根目录先设置 `$rail = '.\native\windows\control.ps1'`，执行 `& $rail Privacy`、`& $rail Status` 和 `& $rail PreviewStartup -AllUserStartup`。只处理当前用户启动项，按每次预览和登录前复查动态确定，无固定数量。
3. 新建时用 `& $rail Connect -StartupTrial -AllUserStartup -Hold` 保持独立终端。在另一终端重新设置 $rail，核对绑定、恢复、主桌面进程和音源。宿主等待启动队列证据，最长可达十分钟。不能按固定秒数提前恢复。
4. 确认本轮应用、Steam 自启均已恢复，分身内保留会话标记。隔离自测 `& $rail SelfTest` 通过后才可按授权调用 `& $rail Play -StartupTrial`。失败不降级，不结束主用户的应用。
5. 收尾核对本次注销及 `Privacy`，不重放启动命令。如断电留下恢复记录，仅在原宿主和分身均已退出时用 `& $rail RestoreUserStartup` 核实本次临时改动。旧版 Steam 单独记录用 `RestoreSteamStartup`，会话标记按原生说明处理。有冲突时保留用户选择并报告。
