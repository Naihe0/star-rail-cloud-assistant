---
name: setup
description: 初始化星轨助手、自动检测本机、配置模型、打开统一控制面板，处理当前任务的排队、暂停、恢复、终止、环境检查和更新。
---

本文件上两级是安装的插件根目录。命令都使用该目录下 cli.mjs 的绝对路径。确认本机 Node.js 24 或更新版本，优先使用现成的命令或 Codex 提供的运行时。无需源码仓库和 npm 安装。

1. 首次使用时运行 `node cli.mjs init`。它建立私有设置、准备本机独立组件、安装分类器、检测适用的 Python 和 PyTorch 环境、校验并试载公开 YOLO。可用 rail_overview 查看状态，running 时保持原进程，partial 时查看 errors，网络恢复后用 rail_prepare 重试。安装不会登录、开游戏、启用采样、训练、创建定时任务或下载 Lumine 2。只读检查和离线委托用 check，禁用联网配置时用 init-offline。不要覆盖私有模型或重新打开用户关闭的开关。
2. 打开面板调用 rail_panel。若只看到文字，启动 `node cli.mjs panel`，打开输出的本机地址，保持进程运行。链接只交给当前用户。面板包含任务、模型、工具、资料库、记录、设置。rail_preferences 保存偏好，不授予资源预算。rail_behavior 设置采集和差分策略。rail_set_model 开关已校验的模型。rail_prepare 可按 only 修复单个模型。查看实际调用用 job.usage，安装与试载次数不计入。
3. “继续星轨助手当前任务”先取 rail_status，按 job.goal 调用对应技能。inspect、daily、stage 用[日常](../daily/SKILL.md)，du、simulated、weekly、currency 用[宇宙](../universe/SKILL.md)，events、adventure、companion、story 用[任务](../quests/SKILL.md)。已有排队任务使用原 ID。按[统一记录](../../references/jobs.md)核对当前目录、授权和身份，随后才执行输入。
4. 本机分身和 Lumine 2 用[桌面](../desktop/SKILL.md)，资料、采集、训练与回放用[实验室](../lab/SKILL.md)，更新既有每日计划用[定时任务](../schedules/SKILL.md)。当前机器的记录只在本机管理。不要将个人资料、游戏截图和本地模型发送到公共仓库。
