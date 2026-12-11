# Star Rail Cloud Assistant

让能操作浏览器的 Agent 在《云·星穹铁道》里执行每日实训、刷取开拓力、差分宇宙和货币战争。Agent 绑定已登录的游戏标签页，脚本读取当前画面、执行一次动作，再用新画面核对结果。命令行也能独立运行离线回放、查询游戏资料、测试识别逻辑。

## 第一次使用

需要 Node.js 24（含 npm）和 Git。下面的命令可在 PowerShell、macOS 或 Linux 终端运行。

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
| `.local/profile.json` | 可选的浏览器配置名、IANA 归档时区、刷取类型、视觉采样开关。留空时由 Agent 绑定当前指定的游戏标签页，按系统时区归档，采样默认关闭。 |
| `.local/CONTEXT.md` | 剧情与资源偏好、服务器刷新规则、存档交接。账号可用本地别名。 |

`preferredStageKinds` 可填 `relic`（遗器）、`ornament`（位面饰品）、`calyx`（花萼），列出的类别同等优先。实际可刷关卡与队伍在当次任务中指定。浏览器负责登录，项目无需游戏密码、Cookie 或 API 密钥。

## 让 Agent 开始

在支持标签页截图、点击和键盘输入的 Agent 中打开这个仓库，在浏览器里登录并打开云游戏。可以直接说 **“操作我已打开的游戏标签页，做今天的每日实训。”** 仓库里的 [AGENTS.md](AGENTS.md) 告诉 Agent 怎样加载本机偏好、调用脚本，以及何时接手。Codex 的 Chrome 标签页接入有完整示例；其他宿主可按相同接口提供观察器和标签页驱动。[实机接入与接口](automation/README.md)

| 入口 | 当前覆盖 |
| --- | --- |
| 每日实训与开拓力 | 识别英文实训页五档和完整可见任务卡、免费补给、派遣、授权关卡入场和结算。 |
| 差分／模拟宇宙 | 核对存档与目标、饰品提取、《乐园漫记》部分房型的事件、宝箱、机台和出口导航。 |
| 货币战争 | 已适配的赛季可续局、开战和领指定奖励。Agent 选择阵容、投资及路线。 |
| 限时活动与冒险 | Agent 按任务与当前画面推进，遇到已覆盖的流程复用脚本。 |
| 游戏资料和视觉训练 | 按名称和玩法检索资料。可选的本地训练管线支持采集、审核、训练、验证和保存权重。 |

识别器以英文游戏界面为基准。新语言、UI 布局、版本或未覆盖的房型由 Agent 核对画面。脚本不会主动打开浏览器、登录或从终端独立代玩。[玩法与版本笔记](docs/playbook.md) · [资料目录](automation/content/README.md) · [视觉训练](vision/README.md)

## 本地开发

```sh
node --test "automation/*.test.mjs" "vision/*.test.mjs" "tests/*.test.mjs"
node automation/content/query.mjs --overview
```

公共测试使用可分发的输入和界面特征。个人截图、历史回放、账号进度和训练权重保存在本机。开启采样前阅读视觉训练说明。新增通用规则时提交代码和可复现用例，实机凭证留在 `.local/receipts/`。已使用项目的机器也能继续从原有的 `凭证/` 读取记录。

原创代码按 [MIT 许可证](LICENSE) 提供。游戏名称、界面元素和第三方资料属于各自权利人。资料条目保留来源，依赖沿用各自的许可证。本项目由玩家独立维护。
