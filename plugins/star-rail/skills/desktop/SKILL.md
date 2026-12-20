---
name: desktop
description: 用星轨助手检查 Windows 本地游戏分身、构建组件、登录保护、实时预览、接回原游戏、静默连续寻路、剧情交互、Lumine 2 配置与安全收尾。云游戏不使用此入口。
---

仅 Windows x64 和明确的本机委托适用。不要同时操作浏览器。按[首次设置](../setup/SKILL.md)准备组件。使用本插件目录的 `node cli.mjs suite` 取得独立组件目录 root。先读 root 中的 native/README.md 与 native/TRAVEL.md，从 root 运行其中的命令。组件已随插件提供，无需仓库。每次更新偏好后重新调用 suite 同步本次配置。不要将组件目录中的 .local 发布或上传。

1. 先调用 rail_desktop 的 check，核对 Privacy、Status 与待恢复记录。必须遵守本机主账号保护。已有会话先核实是否本项目创建、游戏和隔离身份，需要时按说明 ResumeWorker。未确认当前委托与本机授权时不新建分身、不变更用户启动项、不发送系统键鼠。明确授权新建时遵循原生说明的预览、临时暂停、恢复、回读、自测和游戏启动顺序。不要自动确认系统弹窗。
2. 构建程序用 rail_desktop 的 build。开启 Lumine 2 之前用 verify 校验，用户选择启用或关闭时用 on 或 off。使用 install 需用户明确选择下载约 19.3 GB 模型和上游依赖。只在 Windows 本地开启，校验失败时不要操作游戏。用户选择规则寻路可关闭接管。等待耗时操作用 rail_overview 的 operation。可用 `node cli.mjs desktop check` 等同步命令。
3. 获授权后只在隔离自测通过的分身用 native/preview.mjs 获取压缩预览和一次性 reviewId。用 native/run-reviewed.mjs 的 claims、stage、resume 入口接续已核实的免费与普通开拓力任务。一次只绑定一个当前控件，报价和到账分开。停止条件见[登录与资源限制](../../references/cloud.md)。
4. 本地蓝标或紫标使用 native/travel-agent.mjs 的 openTravelAgent，按 TRAVEL.md 核对账号、周期、目标和授权。Lumine 2 开启时核对 policy 为 structured，实际调用省略 controller、policy 和 inputMode。只在起点与交接看图，单次等待完整段，不轮询或转发原始键鼠。请求实时预览时传 watch:true。互动单独复核，免费剧情用 createTaskSteps 和 watchDialogue，最后 await routeAgent.close()。
5. 焦点、窗口、回执或桌面异常时立即停止输入。安全收尾只处理本次新建且未交还用户的分身，确认 End 返回 end-verified，再检查 Privacy 的三项待恢复状态。禁止重放自启动或手工删除会话标记。
