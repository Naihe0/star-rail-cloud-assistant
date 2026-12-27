---
name: desktop
description: 用星轨助手检查 Windows 本地游戏分身、构建组件、登录保护、实时预览、接回原游戏、静默连续寻路、剧情交互、Lumine 2 配置与安全收尾。云游戏不使用此入口。
---

仅 Windows x64 和明确的本机委托适用。不要同时操作浏览器。按[首次设置](../setup/SKILL.md)准备组件。使用本插件目录的 `node cli.mjs suite` 取得独立组件目录 root。先读 root 中的 native/README.md 与 native/TRAVEL.md，从 root 运行其中的命令。组件已随插件提供，无需仓库。每次更新偏好后重新调用 suite 同步本次配置。不要将组件目录中的 .local 发布或上传。

### 新建前与恢复

先检查本机委托和授权，运行 rail_desktop 的 check 查看 startup 与隔离状态。用户选择动态保护时才用 startup-on，停止自动暂停用 startup-off。两者只变更插件偏好与本机账号保护标记，不修改系统自启项，不登录。已有绑定优先复用。需要新建时在已启用保护的设备上执行 `node cli.mjs suite`，从返回目录进入[动态保护流程](../../references/startup.md)。每次都运行 `PreviewStartup -AllUserStartup`，按当前用户的已启用入口动态处理。不要使用固定名单、过去的数量或另一个项目的授权。默认保留全机组件、计划任务、服务与原本关闭的入口。暂停与恢复由分身宿主执行。遇到未知状态、证据不完整或待恢复记录时先停，不转向其他登录路径。

如果用户另选华硕降噪与技嘉内存两项保护，按本机选择使用 vendor-once 或 vendor-batch。先读 startup.vendor，再执行 PreviewVendorStartup。短时复用限同一用户、本次 Windows 会话、30 分钟内最多 3 次新建。结束当前复用用 vendor-stop，取消后续保护用 vendor-off。具体操作和异常恢复见[自启保护](../../references/startup.md)。禁止自动点击系统提权提示。

### 主桌面实时预览

检查 `startup.livePreview`。设备已启用时，新建与重连自动打开本机 720p、目标每秒 30 帧的只读窗口。无需额外开窗或轮询图像。按用户选择用 `rail_desktop` 的 `preview-on` 或 `preview-off` 更改以后启动时的行为。用户手动关闭窗口后保留游戏，只有用户要求重新打开时才对已核实的分身用 `preview-open`。窗口显示整个分身桌面，分身注销后自动关闭。操作游戏仍用当次工作流复核图。

### 货币战争

只看游戏内「攻略大全」的列表、运营、站位、装备与应用按钮。禁止点击带放大镜的「查看攻略详情」或其他跳转外部应用的入口，会在分身里打开浏览器并可能占用主桌面配置。焦点改变立即停止输入。

核实 4.8 简中标准模式后，组件支持时用 `node native/preview.mjs --currency` 查看同一张压缩预览和 `cardHints`。常驻整备宿主按组件说明复用 `openCurrencyCardReader`。卡名和效果只作只读提示，保留左右次序和未知空位。核对实际生效条件、主角适配名单和代价后再做决策。

先读本次安装组件的 `native/README.md`。支持 `returnCurrencyBoard` 时在常驻宿主启用，决策前优先看 `nextReview.preview` 一张，下一份同局整备请求带回对应的 `reviewId` 和 `fromCurrency`。支持 `currencyReviewBrief` 时先输出等待结果的摘要，尝试数与已核实数分开看，必要时读取原回执。需要记录进度用 `onCurrencyProgress`，不要为确认「还在战斗」反复读图。给长战斗留足外层执行时间，提前返回立即接续。只执行组件已支持的参数。

另读 universe 技能。Windows 简中整备用组件 native/README.md 的「货币战争整备」。先核对 `node native/preview.mjs --route` 的 1280 宽预览。在 `flow:'currency-prep'` 的 `currency` 中填本局目标与计划，脚本从预览绑定 before。先收球再购物，`collect:true` 自动收店、取球、再开店，满席先腾位，刷新一次用 `refresh:{cost}`，补位用 `order` 或显式计划。备战席出售、购买、连续升级和上阵尽量共用一次整备请求。把核实的多名替补写进同一份 `sell`，同货架的普通购买合并到 `buy`。精确买几次写 `xpBuys`，预计升一级再写 `levelTo`，只知上限用 `levelTo` 和 `maxXp`。同批结果在本地一起核对，等整段返回再看图。已进入战斗、胜利与晋升页用 `flow:'currency'`，避免把未识别的结算页当作战斗反复长等。

按本机语言识别，不改游戏设置。简中普通胜利与失利可能显示同一个「继续挑战」，查看完整标题和节点。终关分清「前往结算」、职级「下一步」、阵容「下一页」与「返回货币战争」。生命值动画不点，优先核实后续按钮。区分 `handoff.kind` 的正常决策和异常复核，按 `stats.outcome` 分开统计战斗等待、结果出现和首次结算输入。

能看到整列装备时，按组件的「连续穿装」核实 `loadout` 支持范围。把已确定的多个拖动写成一份计划，格号始终按首图。空栏角色需要自动合成时，在第二件基础件写 `combine:true`。支持 `equipped` 时，给已有装备的角色补一件普通成品，填当前件数 1 或 2。遇到新物品、手选配方或缺失回执，只核对未完成部分。

### 运行

若检查返回 `update-required` 或 Verify 报 181000，按 native/README.md 核对更新。需要用户确认的 ReviewUpdate 只更新已保护目录的游戏文件清单，不更改提权策略。核对通过前不要登录。

本机委托包含货币战争时，按[货币战争](../universe/SKILL.md#货币战争)使用本机 `openNativeSession` 返回的 `game`，首次核对「数据银行」，每局查攻略和战报，遇到新条目随手补录。连接、画面复核和输入继续使用本机分身。

明确委托新建分身并启动游戏时，先取本次 check 的 `startup.gameLaunch`。按[分身启动流程](../../references/startup.md)执行。`service` 时 Connect 和 Play 都加 `-PrepareGame -UseService`。`combined` 时两步都加 `-PrepareGame`，由用户确认本轮 Windows 提示。两种方式都在核对恢复后才发 Play，内置普通权限自测，失败或过期时停止，不降级重试。`reuse-guard` 使用已确认的批量助手，`standard` 走常规流程，`needs-path` 先核对游戏路径，`blocked` 不新建。只开分身、接回游戏或更换控制器时不使用这两个参数。

用户要求安装、核验或卸载启动服务时，使用组件目录 `native/windows/service.ps1`，先读 `native/README.md` 的“可选的 Windows 分身启动服务”。`Preflight` 和 `Verify` 只检查。只有明确选择保护原游戏目录时才用 `Install -ProtectOriginal`。启动服务只接受本机固定的游戏安装，不提供任意命令入口。Windows 的安装和卸载提示由用户操作。工具的 `desktop install` 专用于 Lumine 2。

1. 先调用 rail_desktop 的 check，核对 Privacy、Status 与待恢复记录。必须遵守本机主账号保护。已有会话先核实是否本项目创建、游戏和隔离身份，需要时按说明 ResumeWorker。未确认当前委托与本机授权时不新建分身、不变更用户启动项、不发送系统键鼠。明确授权新建时遵循原生说明的预览、临时暂停、恢复、回读、自测和游戏启动顺序。不要自动确认系统弹窗。
2. 构建程序用 rail_desktop 的 build。开启 Lumine 2 之前用 verify 校验，用户选择启用或关闭时用 on 或 off。使用 install 需用户明确选择下载约 19.3 GB 模型和上游依赖。只在 Windows 本地开启，校验失败时不要操作游戏。用户选择规则寻路可关闭接管。等待耗时操作用 rail_overview 的 operation。可用 `node cli.mjs desktop check` 等同步命令。
3. 获授权后只在隔离自测通过的分身用 native/preview.mjs 获取压缩预览和一次性 reviewId。用 native/run-reviewed.mjs 的 claims、stage、resume 入口接续已核实的免费与普通开拓力任务。一次只绑定一个当前控件，报价和到账分开。停止条件见[登录与资源限制](../../references/cloud.md)。
4. 本地蓝标或紫标使用 native/travel-agent.mjs 的 openTravelAgent，按 TRAVEL.md 核对账号、周期、目标和授权。Lumine 2 开启时核对 policy 为 structured，实际调用省略 controller、policy 和 inputMode。只在起点与交接看图，单次等待完整段，不轮询或转发原始键鼠。只在自动预览关闭且用户需要临时观看寻路时传 watch:true。互动单独复核，免费剧情用 createTaskSteps 和 watchDialogue，最后 await routeAgent.close()。
5. 焦点、窗口、回执或桌面异常时立即停止输入。安全收尾只处理本次新建且未交还用户的分身，确认 End 返回 end-verified，再检查 Privacy 的全部待恢复状态，包括 VendorStartupPending。禁止重放自启动或手工删除会话标记。

货币战争可用 `node native/preview.mjs --currency`。投资与光环看 `cardHints`，整备时看 `boardHints` 的前排、后排、备战席。每行从左到右对齐，空值核对原图。这些只读提示不能替代输入校验。若收到 `planOnly:true` 且 `attempted:0`，本批尚未发出，按 `message` 一次修正整份计划，可在有效期内继续用同张预览。遇到 `portrait-name-conflict` 要按原图核实格号和角色。已经执行的批次按回执接续，勿重发。
