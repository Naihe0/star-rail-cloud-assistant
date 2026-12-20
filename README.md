# 星轨助手 · Star Rail Cloud Assistant

让 Codex 在《云·星穹铁道》里核对每日实训、领取奖励、刷遗器和位面饰品，也能协助挑战差分宇宙和货币战争。支持 Windows 和 macOS，Windows 还可使用本地游戏分身。

## 一句话安装

**点击下方代码框右上角的复制按钮，粘贴到本机 Codex 对话里发送。** 无需手动下载或克隆仓库。

```text
请按 https://github.com/Naihe0/star-rail-cloud-assistant/blob/main/docs/plugin.md 安装并初始化星轨助手插件，报告版本和模型状态。
```

Codex 会检查本机环境，安装插件并配置适用的视觉模型，最后列出插件版本和每个模型的状态。首次安装需要联网，可能会下载 Python、PyTorch 和模型文件。安装期间不会启动游戏、登录账号或创建定时任务。

**装好后**，在新对话中用 `@` 选择 **星轨助手**，说「打开星轨助手面板」。想试试云游戏时，在 Chrome 登录并打开游戏，授权 Codex 操作该标签页，再说「检查今天的每日实训和开拓力，先不领取」。

[安装要求与故障排查](docs/plugin.md#安装) · [下载 ZIP](https://github.com/Naihe0/star-rail-cloud-assistant/releases/latest) · [模型说明](docs/models.md) · [从源码运行](#从源码运行)

## 选择使用方式

| 使用方式 | 适合的任务 | 准备工作 |
| --- | --- | --- |
| [浏览器云游戏](docs/plugin.md#第一次使用) | 每日、开拓力、宇宙、活动 | 在 Chrome 登录游戏，并允许 Codex 操作该标签页 |
| [Windows 本地分身](docs/plugin.md#本地分身和实验室) | 简中每日、刷本、冒险和同行任务 | 安装游戏，核对账号保护，启动时由用户确认 Windows 提权 |
| [本地连续寻路](native/TRAVEL.md) | 追踪蓝色或紫色任务标记、靠近交互点 | 在 Windows 分身中使用，默认按规则寻路，可选装 Lumine 2 |

同一 Windows 账号的分身会共享配置，登录时可能启动其他应用。新建前请先检查[主账号保护](native/README.md#保护日常使用的-windows-账号)。插件的「工具 → 应用自启保护」可以在登录期间[临时暂停当前用户的自启应用](native/README.md#当前用户应用自启保护)，启动队列结束后恢复。全机组件、计划任务和原本关闭的项默认保持原状。

<a id="第一次使用"></a>

## 从源码运行

已安装插件的用户可以跳过本节。开发和离线回放需要 Node.js 24（含 npm）和 Git。下面的命令可在 PowerShell、macOS 或 Linux 终端运行。

```sh
git clone https://github.com/Naihe0/star-rail-cloud-assistant.git
cd star-rail-cloud-assistant
node setup.mjs
node automation/replay.mjs automation/sample-daily.json
```

示例会输出两步动作 `daily.claimTier`、`daily.dismissReward`，最终为 `done`。它使用仓库内的模拟输入，可以在未登录游戏的机器上运行。

设置程序安装锁定的依赖，在 `.local/` 创建两份文件。默认值可直接用于每日核对。再次运行设置会保留已经填写的内容。

| 本机文件 | 填什么 |
| --- | --- |
| `.local/profile.json` | 可选的浏览器配置名、IANA 归档时区、刷取类型、视觉采样与本地辅助识别开关。留空时由 Agent 绑定当前指定的游戏标签页，按系统时区归档。采样和辅助识别默认关闭。 |
| `.local/CONTEXT.md` | 剧情与资源偏好、服务器刷新规则、存档交接。账号可用本地别名。 |

`preferredStageKinds` 可填 `relic`（遗器）、`ornament`（位面饰品）、`calyx`（花萼），列出的类别同等优先。实际可刷关卡与队伍在当次任务中指定。浏览器负责登录，项目无需游戏密码、Cookie 或 API 密钥。

### 可选的 YOLO 视觉辅助

源码版默认只用规则，不需要 Python 或独立显卡。在 Windows 准备好 Python 3.12 并完成基础设置后，可在 PowerShell 运行以下命令安装 CPU 环境与三款检测器。

```powershell
.\vision\setup.ps1 -Cpu -Models
```

首次安装会启用差分宇宙目标检测。星琼图标模型用于离线筛图。要启用新加入的 11 类界面检测器，请在 `.local/profile.json` 中将 `uiObjectAssist` 设为 `true`。只在 Windows 分身使用时，可单独设置 `.local/native/features.json`。已有模型选择和开关会保留。

GPU、Linux、macOS 和手动设置见[安装说明](vision/README.md#首次设置)。模型启动失败时仍可用规则继续游戏。Lumine 2 另行安装。

### 本地寻路与升级

装好 [Lumine 2](native/lumine/README.md#准备) 后用 `node native/lumine-toggle.mjs on` 开启，`off` 恢复规则寻路，`status` 查看状态。新会话生效。从 v0.3.0 升级且曾配置旧导航模式的用户，运行一次 `on` 或 `off` 即可迁移。云游戏不加载 Lumine 2。

开启后用[静默整段寻路](native/TRAVEL.md#静默整段寻路)。脚本提供目标、距离和地形线索，模型对动作选项评分，脚本复核后控制行走和转向。每段只返回一次摘要和至多一张压缩图。多层平台、楼梯和路人提示仍可能需要 Agent 接手。原生 Instant 只用于离线对照。

<a id="让-agent-开始"></a>

## 让 Agent 使用源码版

在支持标签页截图、点击和键盘输入的 Agent 中打开这个仓库，在浏览器里登录并打开云游戏。可以直接说 **“操作我已打开的游戏标签页，做今天的每日实训。”** 仓库里的 [AGENTS.md](AGENTS.md) 告诉 Agent 怎样加载本机偏好、调用脚本，以及何时接手。[实机接入示例](automation/README.md)使用 Codex 的 Chrome 标签页。其他宿主可按相同接口提供观察器和标签页驱动。

| 入口 | 当前覆盖 |
| --- | --- |
| [切页与局部复核](automation/README.md#切页与局部复核) | 等待目标页并过滤过渡帧。读取周积分档位、旅程奖励、交互提示与部分策略卡，按需回传压缩局部图。 |
| 每日实训与开拓力 | 识别英文和部分简中任务卡、五档、免费补给、派遣和结算。按回执核对金额，按授权执行关卡入场。 |
| 差分／模拟宇宙 | 核对存档与目标、饰品提取、事件和机台导航。英文版《乐园漫记》可用 `game.runDuRooms` 串联部分房型的开箱、战斗、免费选项评分和出口导航。 |
| 货币战争 | 已适配的赛季可续局、开战和领指定奖励。Agent 选择阵容、投资及路线。 |
| 限时活动、冒险与同行 | Agent 选择目标与分支。Windows 分身可用[本地任务寻路和交互](native/TRAVEL.md)跟踪简中蓝标和同行紫标、尝试绕障、等待对话和复核免费操作。 |
| 游戏资料和视觉训练 | 按名称和玩法检索资料。星琼图标检测器用于离线审核。默认使用规则识别。可选配[界面分类器](vision/README.md#辅助识别与回放)复核页面，或启用[差分宇宙目标检测器](vision/README.md#差分宇宙目标检测)辅助导航。 |

识别器以英文游戏界面为基准。新语言、UI 布局、版本或未覆盖的房型由 Agent 核对画面。脚本不会主动打开浏览器、登录或从终端独立代玩。[玩法与版本笔记](docs/playbook.md) · [资料目录](automation/content/README.md) · [视觉训练](vision/README.md)

[可选模型文件](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.4.0) · [模型验证结果](docs/models.md) · [寻路回放结果](docs/lumine2-plan.md#当前验收记录)

## 本地开发

```sh
node --test "automation/*.test.mjs" "vision/*.test.mjs" "tests/*.test.mjs"
node automation/content/query.mjs --overview
```

公共测试使用可分发的输入和界面特征。个人截图、历史回放、账号进度和原始训练检查点保存在本机。开启采样前阅读视觉训练说明。新增通用规则时提交代码和可复现用例，实机凭证留在 `.local/receipts/`。已使用项目的机器也能继续从原有的 `凭证/` 读取记录。

原创代码按 [MIT 许可证](LICENSE) 提供。可选的 Ultralytics YOLO 模型及组合使用时的许可见[模型说明](docs/models.md#许可与源码)。游戏名称、界面元素、由游戏画面提取的匹配特征与第三方资料保留各自权利。资料条目保留来源，依赖沿用各自的许可证。本项目由玩家独立维护。
