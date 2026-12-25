# Windows 本地客户端分身

在一台已启用 Windows 子会话的电脑上，用户留在主桌面，游戏在单独的子会话内保持前台。主桌面上的 Agent 通过本地管道取得压缩截图。新画面通过核验后，子会话里的工作进程才向自己的游戏窗口发送输入。浏览器无需打开。

当前覆盖简中客户端的免费列车补给、实训任务卡与五档、派遣、普通开拓力副本设置和编队，以及遗器和花萼的胜利退出。[本地任务寻路和交互](TRAVEL.md)可在核实蓝色任务标记或紫色同行标记后自动转向、接近并检查交互提示。选择入口、关卡、队伍、核价和特殊弹窗仍需 Agent 复核。首次启动本地游戏有一次交互式 Windows 提权提示，用户需要亲自处理。游戏和主桌面共享 CPU、GPU、内存与网络。

需要单独评估主桌面游戏窗口时，使用[后台诊断](background/README.md)检查失焦取图和测试窗口消息。诊断入口不启动分身或游戏，不授权游戏输入。

## 保护日常使用的 Windows 账号

[Windows 子会话](https://learn.microsoft.com/en-us/windows/win32/termserv/child-sessions)会自动登录。项目要求父、子会话与启动程序属于同一 Windows 用户。因此两边使用同一套用户配置。Windows 还可能延迟执行 [Run、RunOnce 和启动目录](https://learn.microsoft.com/en-us/windows/win32/setupapi/run-and-runonce-registry-keys)里的项目。实测即使成功保护 Steam，分身里的 Explorer 仍可能启动 Chrome，占用主桌面浏览器需要的用户目录。

```powershell
$rail = '.\native\windows\control.ps1'
& $rail Privacy
& $rail Status
```

`Privacy` 只读，列出本项目是否禁止新登录、是否有既有绑定，以及常见启动项的数量和 Chrome、Steam 命令是否存在。停用的条目也可能在统计中。此检查未穷举系统服务、计划任务、应用恢复等来源，`OnlyGameGuaranteed` 始终为假。检查本身不启动 RDP、游戏或 UAC。

用户明确要保护日常账号时，运行 `& $rail ProtectProfile`。命令仅在该账号的 `%LOCALAPPDATA%\StarRailNative` 中创建 `profile-protected.v1`。重复执行会保留原文件。保护跨项目检出和会话清理生效，在当前版本控制脚本、宿主和工作进程中执行。

- `ProfileProtected=True` 时，常规 `Connect` 只能返回已核实的绑定。缺少绑定时，`Connect`、`Connect -Hold` 会在启动前停止。`Reconnect` 和新的 `Play` 也会被拒绝，不会触发 Steam 临时开关或游戏提权提示。下述受保护启动支持用户在本机预先记录的长期选择。直接运行当前版本的启动程序同样会拒绝，退出码为 4。
- 现有工作进程可以继续。正常的 `Status`、`CloseGame`、`StopWorker`、`End` 仍可用。保护不会终止应用、注销当前主用户、修改浏览器目录或改系统启动配置。该文件只约束支持它的本项目版本，不控制其他启动器或旧二进制。
- 保护文件丢失或重装后应先重新核实 `Privacy`。不要用旧版程序绕过保护，不要自动移除该标记。只在用户明确决定撤回保护时，由用户在上述应用数据目录移除这个文件并复核结果。

独立的 [Windows 本地用户](https://support.microsoft.com/en-us/windows/security/identity-signin/manage-user-accounts-in-windows)有自己的用户配置。当前控制器核验父会话、子会话、工作进程和管道用户，不能将主桌面的分身直接切换到另一个账号。单独建号无法让两个用户同时拥有各自可操作的前台。需要持续同时使用时，优先考虑单独的设备或经验证可运行游戏的独立 Windows 虚拟机。游戏兼容性、显卡、交互式提权和隔离自测都需另验。切勿复制个人浏览器目录、保存用户密码或降低系统保护。

## 当前用户应用自启保护

每次新建分身都重新扫描当前用户。使用动态保护时，旧版 Steam 和手选名单不参与登录。需要主账号保护、明确的本机动态暂停选择以及本次同账号分身和游戏委托。

插件在“工具 → 应用自启保护”启用，也可在用户明确选择后用安装版 `node cli.mjs desktop startup-on`。源码版在私有 `.local/native/features.json` 设置 `pauseAllUserStartup` 为 true。插件会通过 `cli.mjs suite` 将设备偏好同步到独立组件目录。以下命令在相应根目录执行。

```powershell
$rail = '.\native\windows\control.ps1'
& $rail Privacy
& $rail Status
& $rail PreviewStartup -AllUserStartup
```

预览按当前用户常规启动项、个人启动文件夹、打包应用启动任务分组，统计可暂停、原已关闭、策略管理和无法识别的数量。参考 [Windows 启动应用](https://support.microsoft.com/en-us/windows/experience/startup-boot/configure-startup-applications-in-windows)和[打包应用的任务状态](https://learn.microsoft.com/en-us/uwp/api/windows.applicationmodel.startuptaskstate)。打包应用只处理当前用户有明确启动任务记录且已启用的入口。具体存储格式可能随 Windows 版本变化。无法识别的状态会阻止新登录。常规保护保留全机项、计划任务、服务、驱动、RunOnce 和策略配置，同一应用也可能从这些独立入口启动。

确认没有游戏、现有分身或未恢复记录，核对主桌面相关进程、播放和录音设备。在独立终端执行以下命令。

```powershell
& $rail Connect -AllUserStartup -StartupTrial -Hold
```

登录前再次枚举，记录原状态，只暂停已启用的入口。所有暂停状态均核实后才创建分身。等待分身 Explorer 的启动队列完成证据，恢复原值并回读。常规项与快捷方式只写个人启用标志，原值缺失时恢复为缺失。打包应用额外核对任务键的写入时间。日志只保留摘要、开关值和标记。遇到用户改动保留新值，发现冲突不发放启动凭证。计时到期不能作为成功证据。

在第二个终端核实同一次绑定、主桌面进程和音源。确认 `UserStartupPending`、`AccountStartupPending`、`VendorStartupPending`、`SteamStartupPending` 全为 False，分身运行期间保留 `SessionMarkersPending`。运行 `& $rail SelfTest`，仅在自测通过、已核实恢复且获准启动游戏时运行 `& $rail Play -StartupTrial`。UAC 由用户处理。失败时不能改用旧版名单、普通登录或主桌面输入。

断电后保留 `account-startup.pending`。只有原宿主和分身都已退出时，才可用 `& $rail RestoreUserStartup` 核对并恢复本次改动，再查 `Privacy`。启动命令、快捷方式或记录出现无法确认的变化时保留记录。禁止执行启动命令、清理目录或重开全部开关。正常结束仍须核对[注销后的启动标记](#注销后核对自启动)。

### 可选的华硕与技嘉登录任务保护

已启用当前用户自启保护的 Windows 设备可以另选下列两项。默认关闭。选择只在这台设备保存。任务的启用开关作用于整台电脑，暂停期间其他同时登录的用户也可能跳过这两个任务。

| 计划任务 | 必须匹配的操作 |
| --- | --- |
| `\ASUS\NoiseCancelingEngine` | 华硕 MBLedSDK 的 `NoiseCancelingEngine.exe` |
| `\AIMemoryBoost` | 技嘉 AIMemoryBoostModule 的 `GbtVarDumpCmd.exe`，登录延迟 1 秒 |

在安装版运行 `node cli.mjs desktop check`，用 `& $rail PreviewVendorStartup` 复核可暂停、禁用、缺失和未知数量。执行文件、登录身份、参数或触发器与[预期定义](windows/VendorTasks.cs)不符时先查原因。只跳过缺失或原本关闭的任务，不停进程，不改其他计划任务。

- `desktop vendor-once` 在每次需要暂停时启动单次助手。两项共用一次 Windows 提权确认。
- `desktop vendor-batch` 允许同一用户在当前 Windows 会话中短时复用。首次通过系统确认后，最多 30 分钟内接受 3 次分身启动，包含首次。截止后不再接收新启动，已经暂停的任务仍会恢复。可用 `& $rail CheckVendorGuard` 核验空闲助手，用 `desktop vendor-stop` 提前结束复用，保留下次偏好。
- `desktop vendor-off` 关闭这两项保护，保留普通自启保护。关闭普通自启保护会同时取消两项保护。以上 `desktop` 命令均在安装版 `node cli.mjs` 后调用。修改偏好后重新执行 `node cli.mjs suite`。源码版的两个本机布尔开关为 `pauseVendorTasks` 与 `reuseVendorGuard`，后者要求前者已开，前者要求 `pauseAllUserStartup` 已开。

只开分身时继续使用上方的 `Connect -AllUserStartup -StartupTrial -Hold`。需要时，由用户确认 Windows 弹出的 `RailVendorGuard.exe`。取消或校验失败不会继续登录。普通宿主负责分身，保护助手只能更改前述两个任务的 [Enabled](https://learn.microsoft.com/en-us/windows/win32/taskschd/registeredtask-enabled) 属性。它不具备启动游戏的权限。仅在明确委托同时启动游戏时，按下方步骤合并确认。

核实本次 `host.log` 的 `vendor-startup paused-verified`、`child-shell-startup-complete` 和 `vendor-startup restored-verified`，确保恢复核验早于 `ready`。没有可暂停任务时只记 `vendor-startup skipped count=0`。中断时会尝试回滚，宿主断线或失联超过 650 秒也会触发恢复。完整 XML、原开关或上次运行时间异常时不发放游戏启动凭证。

断电或强制结束助手可能留下 `vendor-startup.pending`。先查 `Privacy` 和 `Status`。停止新登录，确认分身与助手均已结束。在 Windows 任务计划程序中对照该记录的两项顺序（技嘉、华硕）及原来的 on、off、missing 状态，仅在身份可核实且确属本次暂停时恢复原开关。然后运行 `& $rail ConfirmVendorStartup`。它只比对原始定义一致性，完全相符才清除本次记录。状态不符时保留记录核查，不要直接删文件或一律启用。

### 可选的 Windows 分身启动服务

v0.9.6 插件继续使用 0.9.5 版启动服务协议。支持当前 Windows 管理员账户、受保护的同账号分身、当前用户自启保护、已选择厂商保护且至少一项须暂停的组合。游戏路径限定在 `%ProgramFiles%\miHoYo Launcher\games\Star Rail Game\StarRail.exe`。只开分身、单独启动游戏、接回控制器和更改系统组件仍使用各自的授权流程。

在插件的 `node cli.mjs suite` 返回目录中运行以下检查。检查会在当前用户的本地缓存编译检查程序，不修改系统服务、计划任务或游戏目录。

```powershell
& .\native\windows\service.ps1 Check
& .\native\windows\service.ps1 Preflight
```

只有用户委托安装时才运行 `& .\native\windows\service.ps1 Install`。如果检查显示 `FolderProtectionRequired=True`，先说明会收紧星铁目录权限，限制启动器和 games 两个上级目录自身的替换权限，保留其他游戏的继承规则。星铁更新可能需要管理员确认。用户选择此方案后执行 `& .\native\windows\service.ps1 Install -ProtectOriginal`。安装器备份原权限，核验游戏组件签名、文件链接和程序摘要。如有属于当前用户的 steam_appid.txt，安装期间交由管理员组持有，卸载时恢复。其他布局、外部链接和无法识别的授权状态会阻止安装。

Windows 要求用户确认安装。安装器将固定程序放入 Program Files，注册手动启动的 `StarRailDesktop` 服务及没有触发器的 `StarRailDesktop-ApprovedLaunch` 操作。服务使用 LocalService，Windows 只向指定本地账户开放请求入口。该操作由管理员和系统维护，服务专属 SID 具有读取和执行权限，使用已登录的安装者身份，无密码、无定时触发器。安装末尾执行空载验证。每次请求只允许固定程序、当前控制台、同一账户和已通过隔离自测的新分身。服务不接收脚本、路径或其他命令。插件不修改 Windows 提权策略。

运行 `& .\native\windows\service.ps1 Verify` 复核。插件返回 `startup.gameLaunch=service` 时，按下一节逐步核对，在 **Connect 和 Play 两步都加上 `-UseService`**。检查失败或超时即停止。服务没有长驻游戏进程，启动请求结束后回到停止状态。

若检查提示 `update-required` 或 Verify 返回 181000，先退出游戏、分身和启动器更新，执行 Preflight。原目录保护完整、用户已选择核验更新时才执行 `& .\native\windows\service.ps1 ReviewUpdate`，由用户处理一次 Windows 提示。该命令检查所有权、签名、文件链接和原目录保护，仅替换本机服务登记的游戏文件清单，复核失败时恢复原清单。随后再用 Verify 和插件 check 确认。不要切换启动方式或跳过验证。

### 货币战争整备

用 `node native/preview.mjs --route` 核对 1280×720 压缩预览、账号、节点和本局策略。确认后用 `node native/run-reviewed.mjs <私有请求.json> --live`。请求包括 `sessionId`、`cycleId`、`reviewId`、`flow:'currency-prep'` 和 `currency`。在 `currency` 中填[连续整备](../automation/README.md#货币战争连续整备)的 plan，省略 before，由程序从这张预览读取，reviewId 只用一次。仅收掉落可加 `collect:true`，核实闭店、可识别的箱子与备战席；出现手选、满席、画面不明或新商店时带回实际状态。已进入战斗或结算页用 `flow:'currency'`。手势只限隔离客户端，换位前另取一帧复核原头像、目标和人数。当前本地入口不能跨进程使用追踪页的快捷装备凭证。

已确定的简中备战席出售、招募、升级和部署可以用同一份 `currency` 请求。每名多余替补用 `{from,name,verified:true}` 指定，二星和待退还装备需按[报价条件](../automation/README.md#货币战争连续整备)声明。先用 `collect:true` 收球再开店。普通关可随开战计划传 `afterBattle:'collect'`。同一货架多次普通购买合并到 `buy`。确认买几笔经验用 `xpBuys`，预计升级加 `levelTo`，只知上限用 `maxXp` 配合 `levelTo`。简中关店时也能买经验，需确认无掉落且余额和单价清楚。同批由脚本一次核对总账。等待整段返回再看结果。若任一回执不符，保留已核验的步骤，从新画面继续剩余计划。 若本轮已确认「成长的烦恼」额外扣 1 金，按[经验预算](../automation/README.md#货币战争连续整备)传 `xpSurcharge:1`，预留实际支出。

连续普通节点在开战计划中传 `afterBattle:'collect'`。结算后脚本只允许收下一轮可见掉落、查看箱子或切换商店。到达手选页、满席或新商店时，用新的预览核实再决策。

用户委托卸载时，先结束本次游戏和分身，检查所有待恢复项，再执行 `& .\native\windows\service.ps1 Remove` 并由用户确认。若权限自安装后又发生变化，会保留记录并提示核实，避免覆盖后续更改。用 `Check` 核对结果为 `absent`。移除 Codex 插件本身不会卸载 Windows 服务。

### 主桌面实时预览

在插件的“工具 → Windows 本地分身”中选 **启用自动预览**。此设备以后每次用 `Connect` 新建或 `Reconnect` 重连分身时，主桌面会自动打开只读窗口。窗口先显示连接状态，核实分身身份并等到桌面就绪后开始显示画面。预览覆盖整个分身桌面，包括游戏外的提示框。不会把主桌面的键鼠传进去。手动关闭窗口会结束这次预览，分身和游戏继续运行。下次启动仍会显示。分身注销时预览自行退出。

| 目的 | 安装版命令 | 源码版 PowerShell 入口 |
| --- | --- | --- |
| 查看偏好与窗口状态 | `node cli.mjs desktop check`，读 `result.startup.livePreview` | `& .\native\windows\preview.ps1 Status` |
| 以后自动开窗 | `node cli.mjs desktop preview-on` | `& .\native\windows\preview.ps1 Enable` |
| 为已连接的分身重新开窗 | `node cli.mjs desktop preview-open` | `& .\native\windows\preview.ps1 Attach` |
| 关闭预览及以后自动开窗 | `node cli.mjs desktop preview-off` | `& .\native\windows\preview.ps1 Disable` |

偏好只保存在当前 Windows 用户的本机目录，初次使用默认关闭。预览不依赖游戏工作进程或启动服务。查看端和采集端都用普通权限，按控制台、宿主进程、子会话及登录时间核验。采集端通过一次性的普通权限任务进入分身，分派后立即删除该任务。1920×1080 的分身桌面按 1280×720、目标每秒 30 帧缩放，经本机单向管道传送。实际帧率随负载变化，标题栏显示接收速率。没有音频、录屏或网络监听。安全桌面、会话异常或身份变更时停止展示。预览状态不作为游戏输入凭证，工作流仍需复核当次压缩图。

### 分身内的外部提醒

若 `Inspect` 发现分身内的 Cisco Secure Client 独立提示占用焦点，停止游戏输入。只有用户明确允许关闭分身内该提示时，才可用 `& .\native\windows\control.ps1 CloseCiscoNotice -ConfirmChildNotice`。这个入口只核对已绑定的游戏、签名、进程、子会话及已实测的独立提示框，向该提示发送一次正常关闭请求，不发送按键和鼠标输入，不结束进程或修改服务。其他弹窗或尺寸不匹配时停止。关闭后再次 `Inspect` 并核对真实游戏画面。注销分身后如实记录主桌面应用状态。

### 新建分身并启动游戏

已启用上述保护、至少一个指定任务须暂停、已保存有效的本机游戏路径、没有正在复用的助手，且用户已委托本次游戏启动时，优先合并为一次 [Windows 确认](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/user-account-control/how-it-works)。先核对 `Privacy`、`Status`、两项预览、主桌面应用和默认音源。以下命令分两个终端运行。

```powershell
# 第一个终端保持宿主运行。用户确认本次 RailWorker.exe 提权。
& .\native\windows\control.ps1 Connect -AllUserStartup -StartupTrial -PrepareGame -Hold
```

等到本轮 `ready` 后，在第二个终端核对 `Status` 的 `PreparedGame=True`、分身身份和主桌面状态。核对 `Privacy` 及恢复日志，确认应用与两项任务均恢复，分身标记保留。此时游戏尚未启动。确认后立即执行下方命令。

```powershell
& .\native\windows\control.ps1 Play -StartupTrial -PrepareGame
```

这一步先以普通权限在分身中执行完整的隔离自测。只有同一轮分身里的测试进程通过核验且成功退出，最初的启动程序才会派发一次已验证的游戏。游戏工作进程复核签名、身份和单次凭据后启动客户端。核对日志顺序包含 `selftest pass`、`game-launched-in-child` 和 `worker-ready`，确认游戏 PID 只在目标分身。普通 `SelfTest` 不会启动游戏。

此模式不改变批量偏好。启动程序只等待当前分身，任务恢复后等待自测回执最多 120 秒。宿主关闭、移交手动控制、超时或核验失败时停止。单独执行 `End` 可以取消尚未使用的启动，不能去掉 `-PrepareGame` 重试。失败时先检查状态与恢复记录。已有可用批量助手时继续原批量流程，启动游戏只需另一次游戏确认。无需保护厂商任务时使用普通自测和游戏启动。原游戏的 `ResumeWorker` 仍独立确认。

## 保护主桌面的 Steam

本节仅适用于明确使用旧版单应用模式的设备。

新建分身会让同一 Windows 用户再次登录。[登录自启项](https://learn.microsoft.com/en-us/windows/win32/setupapi/run-and-runonce-registry-keys)也可能再次执行。实测中，分身以 `-silent` 启动了第二个 Steam 实例，原桌面上的 Steam 受到了影响。优先复用已经核实的分身。

[配置示例](../config/native-features.example.json)默认不更改任何启动设置。用户希望在分身创建期间临时暂停 Steam 自启时，才在本机 `.local/native/features.json` 将 `pauseSteamStartup` 设为 `true`。未开启且主桌面的 Steam 正在运行、自启有冲突时，脚本会在新登录前停下。

- 仅新建分身时检查当前用户的 Steam 启动项。只适用于已验证的 Windows 启动状态和常见的 `"…\steam.exe" -silent` 命令。没有启动项或已禁用时保持原状，格式未知则停止。不会改写命令、关闭 Steam、修改其他应用或改变系统登录策略。
- [临时暂停](windows/Host.Steam.cs)只写当前用户 `StartupApproved\Run` 下的 Steam 开关。宿主用 Windows Shell-Core 操作日志核对子会话 Explorer 的进程、线程及两轮 Run 枚举和随后的 RunOnce 枚举。日志与进程均确认分身未启动 Steam，主会话原 Steam 进程仍在时，恢复并核对开关，再报告就绪。已连接时再次运行 `Connect` 会直接复用。
- 启动日志缺失、无法确认枚举完成或 Steam 进程异常时，分身不会进入就绪状态。连接失败时先注销本次已核实的子会话，再恢复。无法验证注销或遇到断电时，`%LOCALAPPDATA%\StarRailNative\active` 中可能留下 `steam-startup.pending`。确认没有运行中的分身和宿主后，可执行 `.\native\windows\control.ps1 RestoreSteamStartup`。恢复会核对开关、时间戳和启动命令摘要，保留用户中途改过的开关。命令已变或记录损坏时，请在 [Windows 启动应用设置](https://support.microsoft.com/en-gb/windows/experience/startup-boot/configure-startup-applications-in-windows)确认 Steam 的开关。

Steam 选项只保护该应用的特定自启项。主账号保护启用时不会执行临时暂停。

## 预览和临时暂停其他自启项

先只读预览。输出的 `WouldPause` 是当前用户匹配且可暂停的 Run 项数量，不包含服务、计划任务或系统级启动项。此命令不会登录、改开关或启动这些应用。

```powershell
$rail = '.\native\windows\control.ps1'
& $rail PreviewStartup -PauseStartupApps Chrome,Edge,QQ,OneDrive
```

对允许新登录的账号，只有在用户明确选择了应用后，才给这一次 `Connect` 追加 `-PauseStartupApps Chrome,QQ` 等参数。可选 Chrome、Edge、QQ、Discord、OneDrive、GoogleDrive、WallpaperEngine、Gemini 和 LGHUB。选择不写入默认配置，与 Steam 选项独立。已保护的账号仍会阻止常规新登录。已有分身、重连、游戏启动和只读预览都不会触发暂停。

1. [暂停模块](windows/Host.UserStartup.cs)先核对选中项名称、程序文件名及启用状态。命令行保持原样，仅在本次登录前修改当前用户对应的 `StartupApproved\Run` 指示值。已禁用或缺失的启动项跳过。遇到不支持的格式就停止。恢复记录先落盘，含名称与命令摘要、原状态标志和这次暂停的时间戳。
2. 宿主只等待同一个分身 Explorer 的两轮 Run 和随后的 RunOnce 都完成，核对事件后逐项恢复并回读。原值不存在时仅移除本次新增的开关。记录冲突时保留用户的新选择。若中途断电或无法验证分身已注销，在确认宿主和分身均已结束后，用 `& $rail RestoreUserStartup` 核对并恢复未完成的记录。启动命令已改或记录损坏时保留记录，手动核对相应应用。
3. `Privacy` 输出 `UserStartupPending` 和 `SteamStartupPending`。正常收尾后应均为 `False`。宿主运行期间由它自行恢复。不要按固定秒数恢复。[Windows 可推迟启动 Run 项](https://learn.microsoft.com/en-us/windows/win32/setupapi/run-and-runonce-registry-keys)。[登录触发的计划任务](https://learn.microsoft.com/en-us/windows/win32/taskschd/logon-trigger-example--xml-)等还有独立入口。同账号登录仍共享应用配置，要求绝对无干扰时请保留主账号保护。

## 一次性自启动试验

本节只描述旧版固定名单模式的兼容行为。已选择动态保护的设备使用[当前用户应用自启保护](#当前用户应用自启保护)，不得回退。

使用前核对用户对本地分身的委托和暂停 Steam 及上述九个应用的授权。用户可以在本机明确授权今后的分身启动。长期选择记在私有的 `.local/CONTEXT.md` 和 `.local/native/launch-preference.json`，不随项目分发。授权有效时不再逐次询问。每次启动的 `-StartupTrial` 仍仅对当次绑定生效，保留保护标记，Windows 的系统确认仍由用户处理。缺少授权不能自动改用试验。先确认没有游戏、分身和待恢复记录，记录主桌面相关应用进程与默认播放、录音设备，核对 `PreviewStartup` 和本机 `pauseSteamStartup`。

```powershell
& $rail Connect -StartupTrial -PauseStartupApps Chrome,Edge,QQ,Discord,OneDrive,GoogleDrive,WallpaperEngine,Gemini,LGHUB -Hold
# 在另一个项目终端核对绑定、恢复状态和隔离后，再按用户授权启动游戏
& $rail Privacy
& $rail Status
& $rail SelfTest
& $rail Play -StartupTrial
```

宿主在登录前和进入分身时校验十个开关，核对启动队列后恢复。Windows 可能在每个启动项等待约 30 秒，受保护试验最多等 10 分钟。常规路径需确认同一 Explorer 线程的两轮 Run 和一轮 RunOnce。另一条路径要求同一 Explorer 的 DesktopStartupApps 完整包围 RunOnce，随后完成 Finalize，且未观察到 Run 或启动应用活动。仅有 RunOnce 且满 60 秒仍缺完整证据时，宿主注销本次未就绪的分身并恢复原值。计时结束不能代替完成证据。试验启动游戏的许可仅用于本次绑定。任何应用、音频或恢复记录异常都应向用户报告。收尾时依次核对游戏退出、分身注销、待恢复记录、主桌面进程及默认音源。观测覆盖受采样间隔限制，其他自动启动入口仍可能运行。

## 开始与收尾

使用 Windows x64、.NET Framework 4.8、PowerShell 和已初始化的 Node.js 24 项目。在项目根目录用普通权限运行。不要同时打开云游戏或另一份本地客户端。

下面的常规启动示例只适用于未保护的账号。受保护账号优先复用已有绑定，已获得本机明确授权且需要新分身时按[受保护流程](#当前用户应用自启保护)执行。每轮任务开始先核对是否存在可用工作进程。只要原工作进程可用，继续游戏、重连网络、重载脚本或启动本地模型都不需要重新执行 `Play` 或 `ResumeWorker`。

```powershell
node setup.mjs
$rail = '.\native\windows\control.ps1'
$privacy = & $rail Privacy
& $rail Status
if ($privacy.ProfileProtected) { throw 'Use an existing binding or the separately authorized protected startup flow.' }
& $rail Check
& $rail Connect
& $rail SelfTest
```

- `Status` 只读。已有游戏、已存在的独立桌面或无法确认归属时，先保留原状态。不要把正在主桌面运行的客户端挪入分身。
- `Check` 检查本地控制台、子会话开关与 ActiveX 组件。项目不修改系统策略，检查失败时不会切换到主桌面输入。编译产物位于 `%LOCALAPPDATA%\StarRailNative\bin`。
- `Connect` 创建隐藏的 1920 × 1080 本地子会话。宿主会随终端任务结束而清理子进程时，用 `Connect -Hold` 在独立终端保持运行，其他命令在另一个普通终端执行。
- `SelfTest` 仅在没有游戏时运行。它在子会话的测试窗按 F4、点击并验证三次颜色变化，另测 W 按下与释放及水平相对移动。只在确认 `selftest pass` 后继续。相对移动测的是窗口光标，真实游戏视角仍需单独标定。

### 接回仍在运行的原游戏

先区分宿主退出与控制进程退出。若 `Status` 显示 `Connected=True`、`WorkerCount=0`、`GamePresent=True`、`Manual=False`，并且本次分身、原游戏与授权都已核实，可在用户同意 Windows 提示后执行以下命令。`$childId` 和 `$gamePid` 取自本次启动时保留的绑定记录。没有可靠记录就停止。

```powershell
& $rail ResumeWorker -ExistingChild $childId -ExistingGame $gamePid
& $rail Status
& $rail Inspect
node native/preview.mjs
```

`ResumeWorker` 只接回项目曾经自测并绑定的唯一游戏进程。它会核对子会话登录时间、游戏启动时间、签名、路径与进程号，并检查临时自启设置是否已经恢复。若原进程消失，命令会失败。受保护的账号也可用此入口，不会重新登录、启动游戏或调整自启项。先前的操作票据作废，须从新预览核对状态，特别是上一次操作可能已生效的情况。

取图连接断开时，控制程序释放持续按键并丢弃票据。若动作回执缺失，停止输入并核实画面，避免重发。只在原授权范围内恢复。

日常使用时复用正在运行的控制器。只有已加载的旧程序缺少必需功能、用户已委托更新且确认当前没有输入时，才考虑用 `ResumeWorker -ExistingChild $childId -ExistingGame $gamePid -ReplaceWorker` 更新。同一游戏保持运行，Windows 仍会显示一次正常提权提示。新版本先复核原会话和进程，发出就绪记录后，原控制器才会收到正常退出请求。若 Windows 取消或超时，保留原控制器并复核 `Status`，不要连续重试弹窗。若旧进程退出后新进程未能接回，按上面的恢复流程处理。切换后重新核实游戏窗口与当前画面。

### 锁定视角时的普通攻击

`Inspect` 仅在分身内已核实的游戏窗口拥有焦点和指针位置时，报告相对坐标、短时间的最大变化及 `hidden-center`。锁鼠场景中，移动指针可能使普通点击因 `click-target-moved` 而被拒绝。先重新核对状态和目标，避免重发。普通界面点击仍严格校验原坐标。

新控制器提供一次性 `tab.fieldAttack()`。仅在自己核实免费任务目标、新画面中有目标锁定、攻击控件和有效距离时，才在对应的实机 `verify` 中返回 `taskAttack: { kind: 'basic', costFree: true, objectiveVerified: true, enemyLocked: true, attackIcon: true, inRange: true }`。此票据仅供单次普攻。客户端限制在 650 毫秒内发出，分身确认游戏前台、视角锁定且指针隐藏在中央后才原地按下并释放左键。回放、只读识别、寻路和普通菜单不签发该动作。不要把模型输出直接传给控制器。实机以入战或目标进度变化验收，未确认时先停手。

如果宿主退出且账号未启用保护，原分身仍处于断开状态，可用 `CheckReconnect` 核实来源，再用 `Reconnect -Hold` 保持新宿主。参数用当次已核实的原子会话 ID 和原游戏 PID。重连要求当前 Windows 用户和父会话一致，子会话的登录时间与项目原记录一致，已有隔离自测和原游戏绑定记录，且当前无工作进程或手动接管。日志保留在 `active/host.log`，只读探测另记 `active/reconnect-check.log`。

```powershell
& $rail CheckReconnect -ExistingChild $childId -ExistingGame $gamePid
& $rail Reconnect -ExistingChild $childId -ExistingGame $gamePid -Hold
```

重连用现有的本地子会话控件，保留隐藏窗口和隔离设置，跳过 Steam 自启操作。另开普通终端看 `Status`，确认 `Child`、`Epoch`、`OriginalGame` 和 `GameBirth` 与探测一致。再由用户亲自确认 `Play` 的 Windows 提示。对重连的会话，`Play` 只能绑定核实过的原客户端。绑定后按下面的步骤重新检查焦点并预览。

在 Windows 上运行 `& ./tests/native-reconnect.ps1` 可离线验证归属日志匹配、旧宿主排除和原游戏身份校验。

本次委托包含本地游戏启动且用户方便处理 Windows 提示时运行以下命令。把示例路径换成实际安装路径。首次验证通过后，仅在本机保存路径，以后可省去 `-GamePath`。

```powershell
& $rail Play -GamePath 'D:\Example\Star Rail Game\StarRail.exe'
& $rail Status
& $rail Inspect
node native/preview.mjs
```

`Play` 检查本地文件名、Authenticode 签名和发行者，通过正常的 Windows 提权对话框启动子会话里的工作进程。拒绝提示或启动失败就停止。只在 `Inspect` 确认游戏已打开、子会话内的另一个普通应用持有焦点时，才可用 `& $rail Activate` 聚焦子会话里的游戏。不要借此关闭或越过对话框。

预览命令只读，写入 `.local/native/preview.jpg` 和同名 JSON。先看压缩图，复核当前账号、服务器周期、登录状态、遮挡和可用操作。登录失效、验证码或异地登录立即停止并简报。未知弹窗先交由 Agent 核实。不可充值、抽卡或花费星琼恢复体力。

```powershell
& $rail CloseGame
& $rail Status
& $rail End
& $rail Status
& $rail Privacy
```

`CloseGame` 仅请求已绑定的隔离客户端正常关闭。等待 `GamePresent=False` 和 `WorkerCount=0` 后，`End` 注销本项目创建的子会话。只清理自己本次创建且没有交给用户使用的会话。若用户需要接手，先 `StopWorker` 保留游戏，再按用户要求 `Show`。手动模式下工作进程禁止输入。关闭查看窗口后仍需显式 `Hide` 结束手动模式。游戏仍在本次项目子会话内时按[接回原游戏](#接回仍在运行的原游戏)操作并重新核验。工作进程空闲 20 分钟后自行退出，回放上限为 2 分钟空闲。

### 注销后核对自启动

同一账号登录多个桌面时，Windows 有时会复用会话编号。我们在本机观察到，旧编号下保留的 [Explorer 执行标记](https://www.hexacorn.com/blog/2019/02/23/beyond-good-ol-run-key-part-104/)和跳过常规 `Run` 枚举同时出现。应用的自启开关可以全部保持启用。两处状态分别核对。

1. [宿主](windows/Host.SessionMarkers.cs)在连接前记录已有标记。核实子会话归属后，将登录时间和新标记时间写入当前 Windows 用户保护的 `active\session-markers.pending`。这份记录只含数字，分身运行期间保留。断线或隐藏窗口时保留原会话。
2. `End` 会等待 [Windows 注销](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/nf-wtsapi32-wtslogoffsession)，检查会话已消失且没有残留进程。宿主只在当前用户的 `Explorer\SessionInfo\<子会话编号>` 下清理本次新建、时间仍匹配且为空的 `StartupHasBeenRun` 和 `RunStuffHasBeenRun`。保留原有标记、主桌面和其他会话。清理后回读，再输出带本次编号和登录时间的 `end-verified`。
   `End` 已请求注销后，如果 Windows 暂时拒绝查询会话状态，宿主会在原有 20 秒期限内重试。仍须确认会话和进程都已退出，并核验本轮标记。持续拒绝访问、标记归属变化或注册表错误会保留待恢复记录。仅有 `end-requested` 或 Windows 的注销事件时，仍需按下一步核对。

3. 运行 `& $rail Privacy`。正常收尾后 `SessionMarkersPending`、`SteamStartupPending`、`AccountStartupPending`、`UserStartupPending`、`VendorStartupPending` 应均为 `False`。若宿主意外退出，先用 `Status` 和原会话记录确认游戏及分身状态。原游戏还在时保留收据。已注销时，可用 `& $rail RestoreSessionMarkers` 重试。新建分身前也会尝试处理旧收据。编号已复用、时间或内容不符时停止并查看 `check.log` 或 `host.log`，不要按编号手动删除。

主桌面下次登录后，`Privacy` 的 `ConsoleStartup` 读取该次资源管理器的 Shell-Core 事件。`RunObserved` 表示常规启动项已被枚举，各应用的运行结果另查。`RunOnceOnly` 表示只看到了单次启动项。`Unknown` 表示事件不完整、资源管理器已重启或无法确定。清理旧分身不会重放本次主桌面的启动命令。

离线测试运行 `node --test tests/session-markers.test.mjs tests/native-profile-guard.test.mjs`。测试用 [RegLoadAppKey](https://learn.microsoft.com/en-us/windows/win32/api/winreg/nf-winreg-regloadappkeyw) 加载独立临时注册表，无需创建 Windows 子会话。

## 从预览接入工作流

运行 `node native/preview.mjs` 后，Agent 核实该图，使用返回的 `reviewId` 和本次账号别名、周期写入 `.local/native/request.json`。使用以下命令执行这一段。不要将账号标识、图片、批准文件或路径提交到仓库。

```powershell
node native/run-reviewed.mjs .local/native/request.json --live
```

预览只允许消费一次，最多有效 180 秒。切换账号、跨刷新点、窗口移动或重新进入后必须重新复核。脚本校验会话、登录时间、进程、窗口尺寸和首帧相似度，对副本操作另逐块核对画面。实际点击来自新截图，JS 端 3 秒内有效，工作进程独立复查窗口焦点、客户区、位置和单次票据。已知页面之间允许少量只读过渡帧。识别失败、回执不清或输入确认丢失时，先重看现状，不能重发旧动作。

### 只读检查与连续寻路

从[本地配置示例](../config/native-features.example.json)创建 `.local/native/features.json`。只想在分身启用时，将其中的 `uiObjectAssist` 改为 `true`，先[选定界面模型](../vision/README.md#通用界面区域检测)。它不改变浏览器配置。默认没有常驻推理服务。

预览确认本次账号、周期、页面和授权后，用以下请求调用上方复核命令。修改 `scope` 可复核 `story`、`interaction` 或 `all` 等范围。预览本身始终只保存压缩图。

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "scan",
  "scope": "stage"
}
```

`scan` 在另一张新图上执行一次只读检查。先看 `view.ui`，如有 `review.file`，在 `.local/native/` 查看对应压缩图。CLI 每次都会关闭模型。批量检查适合在持久会话内调用 `game.scan`。

本地移动可选 [Lumine 2 整段接管](TRAVEL.md#让-lumine-2-负责整段导航)。`node native/lumine-toggle.mjs status` 查看开关，`on` 开启下一次会话的整段接管，`off` 恢复规则寻路。默认关闭。开启时先确认模型和工作进程可用。模型异常交接复核。

`scan` 仅做识别。连续移动使用独立的 [`travel` 请求](TRAVEL.md)，预览命令改用 `node native/preview.mjs --route`。登录异常直接停止。

### 免费补给、实训与派遣

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "claims",
  "allowSupply": true,
  "checkAssignments": true
}
```

只在确认免费补给已开放时传 `allowSupply: true`。已经核过领取回执则移除该项并传 `"supplyStatus": "claimed"`。脚本调用 `game.runDailyClaims`，核对实际回执，遇到缺少实训任务、需换页或需要选关时返回 `agent`。刚登录出现的其他物品单独核实。实机回执留在 `.local/receipts/YYYY-MM-DD-native/`，开启采样时使用相同的会话名。

### 普通开拓力

每次从新预览复核关卡、双倍剩余、普通余额、报价、队伍与控件中心。下例是虚构的单次遗器报价，不能直接套在游戏里。将 `at` 改为该预览 JPEG 中核实过的整像素坐标。脚本负责映射到原客户区。没有看清时不要提交。

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "stage",
  "plan": {
    "stageIds": ["approved-cavern"],
    "teamPresetId": "verified-team",
    "maxPowerPerBatch": 40,
    "maxRunsPerBatch": 1,
    "drainAfterCap": true,
    "stopAfterBatch": true
  },
  "stage": {
    "daily": {
      "ordinaryPower": 40,
      "stages": [{"id":"approved-cavern","kind":"relic","cost":40,"maxRuns":6,"doubleRemaining":0}],
      "selectedStageId": "approved-cavern",
      "selectedRuns": 1,
      "quotedCost": 40,
      "quickRefill": false,
      "powerSource": "ordinary"
    },
    "action": "daily.startStage",
    "params": {"stageId":"approved-cavern","runs":1,"cost":40},
    "at": null
  }
}
```

`drainAfterCap` 仅在已授权满活跃后继续消耗时使用。未获授权时按 [daily](../automation/daily.mjs) 提供最新 `training`。计划用实际的每批上限，不能从同一张图重复发起多批。

| 所在页 | 本帧操作与核验 |
| --- | --- |
| 副本设置 | 如需设置次数，用 `daily.setRuns`，`params` 只含 `stageId` 和目标 `runs`。看到新的总价后才能申请 `daily.startStage`。快捷补充开启时只允许先核实并关闭。 |
| 队伍 | 核对本次已确认的普通体力报价、队伍和提示。在 `stage.daily` 增加 `selectedPresetId` 与 `teamVerified: true`，申请 `daily.enterStage`。控件位置要换成当前队伍页的开始按钮。 |
| 战斗 | 使用 `game.watchBattle` 只读观察。进入胜利结算后使用下方 `resume`。 |

`action` 只说明已发送本步输入。必须复核新画面、战斗结算和剩余体力。脚本不会根据预期数额记录扣费。

在 `flow: "stage"` 的请求顶层加 `"guardUi": true` 可在取帧前预热界面模型，额外检查冲突。模型不可用、疑似遮挡或同一帧读出的普通余额、报价、次数、上限与人工记录冲突时，交回 Agent。读不清的字段仍按原有人工复核、控件和工作流约束处理。宿主已预热模型时，副本设置默认复用它。数字不会自动写入计划。

### 胜利退出

从已核实的胜利页开始。下例调用 `game.runBattleResume`，确认两帧同类结果、退出并核对返回的副本设置。花萼改用 `"family": "calyx"` 及本次关卡代号。

```json
{
  "reviewId": "替换为本次预览返回值",
  "sessionId": "本次账号别名",
  "cycleId": "本次服务器周期",
  "flow": "resume",
  "family": "relic",
  "selectedStageId": "approved-cavern"
}
```

### 货币战争战后续接

核实当前局、普通或终关、无待选项和刚取得的压缩预览后，使用 `node native/run-reviewed.mjs <private-review.json> --live`。请求传 `reviewId`、`sessionId`、`cycleId`、`flow: 'currency'` 和[战后续接](../automation/README.md#战后续接)中的 `currency` 对象。普通节点用 `finalNode:false`，终关胜利用 `finalNode:true`。脚本自动保存本机压缩凭证。检查 `actions` 和最新画面，已点击的步骤不要重试。已识别的晋升动画自动等待。中断后依据新页设置 `currency.resumeAt`，失败、选项或页面顺序异常由 Agent 复核。首次在本机用 `openNativeSession` 返回的 `game.currencyIndex` [检查图鉴](../automation/README.md#货币战争图鉴与增量收录)。同一插件目录里的增量事实可跨组件升级复用，回放不写入实机目录。

### 在宿主内使用

宿主有自己的可信核验回调时可直接复用 [client.mjs](client.mjs) 和 [stage.mjs](stage.mjs)。`verify(info, jpeg)` 收到最新 JPEG 及会话、进程、窗口和图像尺寸。必须核实本次账号与周期，不能固定返回通过。只有 `auth: 'ready'`、`blocker: 'none'`、`screenVerified: true` 以及非空 `sessionId`、`cycleId` 同时成立才发放一次输入机会。遇到 `expired`、`captcha` 或 `remoteLogin` 会锁停本次会话。未经核验的 `connectChild()` 仅供预览。

```js
import { openNativeSession } from './native/client.mjs'
const { game, tab, observe, navigation } = await openNativeSession({ verify, nativeResize: true, captureSession })
try {
  const view = await game.scan({ sessionId, cycleId, observe, scope: 'daily' })
  // 按本次目标和 view.next 决定是否继续。核实进入战斗后可用以下调用。
  // await game.watchBattle({ sessionId, cycleId, observe, timeoutMs: 90000 })
} finally {
  tab.stop()
  await navigation?.close()
  await game.closeUiDetector()
  await game.closeDuDetector()
}
```

`nativeResize: true` 在子会话编码前缩放整帧，保留原始客户区宽高供点击换算。`false` 沿用完整 JPEG 再由 JS 缩放，适合排查小字差异。通用短按支持 F4、Escape、V 和 F。实机任务额外允许 R、J、M 或 Space，要求核验回调在当帧给出完全一致的 `taskHotkey`。拖动还需核验免费、可逆的区域与完整路径。需要只读截图时可给 `getAXStateAndScreenshot` 传 `captureOnly: true`。实机开战、报价与领奖统一走工作流，模型候选或旧坐标不能直接执行。

## 隔离回放与计时

在没有游戏的分身中准备一份私有清单。图片路径相对清单，使用已压缩的完整 JPEG。每一项的 `next` 可为收到预期点击才切换的 `click`、抓取后自动过渡的 `frame`、按键释放才切换的 `walk` 或最后一张 `end`。移动回放另写 `key`。坐标为对应 JPEG 的整像素，允许 12 像素误差。连续工作流应使用相同的窗口尺寸。

```json
[
  {"file":"checked-start.jpg","next":"click","x":420,"y":510},
  {"file":"checked-end.jpg","next":"end"}
]
```

```powershell
node native/prepare-replay.mjs .local/native/steps.json
& $rail Replay
node native/preview.mjs --replay
node native/run-reviewed.mjs .local/native/review-replay.json --replay
& $rail StopWorker
& $rail End
```

回放的预览、管道和进程身份独立。它不给实机发输入，关闭采集，也不写实机回执。准备的素材保存在本机 `%LOCALAPPDATA%\StarRailNative\active\replay`。回放可检验截图、规则、坐标、输入和复核能否衔接。素材序列不模拟真实加载时长、所有动画或登录异常。

如需比较两种缩放方式，准备一张静止的 `end` 图，运行 `Replay` 后用 `node native/benchmark.mjs stage 16`。实训为 `daily`，战斗为 `battle`。脚本在同一测试窗交替采样，不点击。核对输出中的 `kind`，未知页的时间不能作为该页识别成功的指标。

在 1920 × 1080 的简中回放中，每项做了 16 组对照，识别宽度 1200。下表是从请求截图到返回识别结果的中位耗时，不包含战斗、转场、用户核验和 Agent 决策。

| 场景 | 完整 JPEG 后缩放 | 编码前缩放 | 传输的 JPEG 大小 |
| --- | ---: | ---: | ---: |
| 实训 | 398.0 ms | 300.4 ms | 230,155 → 113,430 字节 |
| 遗器设置 | 414.5 ms | 302.5 ms | 251,392 → 121,917 字节 |

## 隔离机制与局限

项目独立实现主机、工作进程和 Node.js 适配器。方案参考了[三月七助手桌面分身](https://github.com/moesnow/March7thAssistant/blob/main/assets/docs/DesktopTwin.md)的会话分离思路。主机用 [Windows 子会话](https://learn.microsoft.com/en-us/windows/win32/termserv/child-sessions)，将 [GrabFocusOnConnect](https://learn.microsoft.com/en-us/windows/win32/termserv/imsrdpclientadvancedsettings-grabfocusonconnect) 设为关闭，并禁用音频、剪贴板、磁盘等重定向。工作进程经 [RunEx](https://learn.microsoft.com/en-us/windows/win32/taskschd/registeredtask-runex) 在指定子会话启动。启动登记不含密码、时间触发或登录触发，派发后立即删除。命名管道只接受本机同一用户、指定父会话的请求。

隔离针对窗口、键盘和鼠标。游戏保持在分身前台，主桌面可切换应用。没有测试所有 Windows 版本、游戏更新、驱动或不同权限的组合。锁屏、掉线、焦点变化或子会话被其他程序接管时，先查询 `Status` 和本地日志，确认归属后再处理。禁止通过更改登录策略、注入游戏进程或回退到主桌面点击来恢复。
