# 星轨助手 · Codex 插件

适用于 Windows 和 macOS 上的本机 Codex。复制[首页的一句话](https://github.com/Naihe0/star-rail-cloud-assistant#一句话安装)即可委托安装。使用云游戏时，Codex 需要能在已授权的 Chrome 标签页截图、点击和按键。

## 安装

请 Codex 在当前对话完成下面三步，最后报告插件版本和模型状态。保留已有偏好与私有模型。安装无需游戏密码或 API 密钥，不启动游戏或分身，不创建定时任务，不下载可选的 Lumine 2。

### 1. 检查本机环境

检查 `codex plugin --help`、`git --version` 和 `node --version`。需要支持插件的 Codex CLI、Git 和 Node.js 24 或更新版本。优先使用本机或 Codex 自带的工具。缺少依赖时，在当前授权范围内补齐。需要用户处理系统提示时，说明具体操作，完成后接着安装。

### 2. 从 GitHub 安装

先用 `codex plugin marketplace list --json` 检查 `star-rail-tools`。首次安装按顺序执行以下命令。已添加本仓库时先执行第三条，只补做缺失的步骤。若同名市场指向其他来源，保留原配置并向用户说明冲突。

```sh
codex plugin marketplace add Naihe0/star-rail-cloud-assistant --ref main --json
codex plugin add star-rail@star-rail-tools --json
codex plugin list --marketplace star-rail-tools --json
```

确认列表里的 `star-rail@star-rail-tools` 来自本仓库，`installed` 和 `enabled` 均为 `true`。记下版本和第二条命令返回的 **`installedPath`**。已有安装也可从已启用的 `star-rail:setup` 技能文件所在目录向上两级定位插件根目录，用 `plugin.json` 核对名称和版本。

### 3. 在同一对话中初始化

以 **`installedPath` 指向的安装目录** 为工作目录运行以下命令。即使当前对话尚未加载插件工具，也可以直接运行。无需克隆仓库或运行源码版的 `setup.mjs`。

```sh
node cli.mjs init
node cli.mjs entry
node cli.mjs models
```

核对 `entry` 返回的 `configured` 为 `true`、版本与安装记录一致，且 `init` 返回的 `result` 为 `done`。这三项用来确认插件配置和离线自检。再核对 `init` 返回的 `installation.state` 和 `models` 输出。

| 初始化状态 | 如何处理 |
| --- | --- |
| `ready` | 逐项核验模型。只有 `enabled: true` 且 `state: verified` 才报已启用。保留用户主动关闭的模型。 |
| `running` | 已有安装进程。等待它结束，用 `node cli.mjs overview` 检查进度，完成后再核验。 |
| `partial` | 查看 `installation.errors`，排查网络、磁盘或运行环境。修复后用 `node cli.mjs prepare` 重试，再执行上面的核验。如仍有失败，分别列出可用功能和未完成项。 |

向用户简报插件版本、启用状态，以及界面分类器、通用界面检测、差分宇宙检测和离线星琼检测的状态。自检使用模拟画面，浏览器与游戏连接留到首次使用时验证。

<details>
<summary>手动从 ZIP 安装</summary>

从[发布页](https://github.com/Naihe0/star-rail-cloud-assistant/releases/latest)下载推荐的插件 ZIP，完整解压并保留隐藏目录 `.agents`。在解压目录将第一条安装命令换成 `codex plugin marketplace add . --json`，核实来源是该目录，其余步骤相同。请保留该目录。

</details>

## 第一次使用

安装完成后，在新对话用 `@` 选择 **星轨助手**，说「打开星轨助手面板」。若插件列表还没刷新，重新打开 Codex。使用云游戏时，在 Chrome 登录并打开游戏，授权 Codex 操作该标签页。

- 第一次可说“检查我今天的实训和普通开拓力，先不领取”。确认后可说“领取免费补给、实训和派遣，最多用 40 普通开拓力刷一次遗器”。
- 其他示例包括“继续差分宇宙的当前存档”“查看限时活动，优先已有进度的”“查询三月七的资料”。操作剧情或资源时告诉助手范围。自动登录、Windows 提权、验证码和游戏授权保留给用户。插件不会充值、抽卡或用星琼补充体力。
- 仅做离线检查可运行 `node cli.mjs check`，准备无模型的私有目录用 `node cli.mjs init-offline`。安装目录可在所启用插件的 setup 技能路径向上两级找到。后文命令均以该目录的 cli.mjs 为准。

## 统一面板

调用 rail_panel 打开内嵌面板。若宿主只返回文字，助手可运行 `node cli.mjs panel` 并打开返回的回环地址。地址片段含临时随机密钥，请勿转发。15 分钟无认证请求后关闭，刷新丢失连接可重新打开原链接。

| 页面 | 可执行的功能 | 如何接续 |
| --- | --- | --- |
| 任务 | 进度、每日、刷本、周奖励、差分或模拟宇宙、货币战争、限时活动、冒险、同行、开拓 | 将单个目标加入队列，在对话中说“继续星轨助手当前任务”。支持消息的宿主可以直接交给对话 |
| 模型 | 校验或重新配置四项视觉模型，查看设备、最近调用次数、开关与 Lumine 2 状态 | 常规模型按需加载，下次连接读取新开关。星琼模型仅供离线标注 |
| 工具 | Windows 分身检查与编译、预览、连续寻路、压缩采样、审核、训练、验证和回放 | 游戏及人工复核操作由对应技能接续。独立面板会给出可发给当前对话的委托 |
| 资料库 | 查询中英文名称、条目编号和详情，分页查看 | 快照留在本机，部分记录仅有名称和分类 |
| 记录 | 当前任务和最近 12 条记录、已确认星琼与普通开拓力、待结算批次、实际模型调用和连续完整过房数 | 尚未核实的结算交给 Agent，重复操作前核对余额 |
| 设置 | 默认刷本类别、差分策略、当前设备排程统计、环境 | 定时任务由本机 Codex 管理，查看和修改走宿主工具。安装不会新建或复制计划 |

面板自身不发游戏输入。连接浏览器的技能负责执行当前任务。暂停或终止会阻止之后的托管输入，已发出的操作需要重新核对。只有 daily、stage 可设置普通开拓力预算。设为 0 代表不刷本。遗器、位面饰品、花萼按副本设置和队伍分别核对。补充、支付及抽取不在工作流里。

差分宇宙支持已识别主题的连续房间，货币战争覆盖普通节点和战后续接。模拟宇宙仅覆盖已支持的模式。剧情、阵容、活动小游戏和未识别的分支需要 Agent 核实，必要时交回用户。主线必须明确委托。版本、界面语言和延迟会影响可执行范围。

## 自动安装与模型

- Windows x64、Apple Silicon macOS 和 Linux x64 有自动环境配置。首次使用先检查现有 StarRailVision。缺少运行环境时下载并核验 uv，在用户数据目录准备 Python 3.12、固定哈希的依赖及 PyTorch。保留兼容的 CUDA 环境。新 Windows 和 Linux 默认安装 CPU 依赖，Apple Silicon 会试用 MPS。已有但不兼容的环境不会被重建。其他平台仍可使用规则、内置分类器及自行准备的兼容环境。
- 内置的是 16 类线性分类器，只包含量化后的类别参数。训练工具 `tools/plugin/distill_screen.py` 会剔除底部特征并合并低样本类别。452 张样本的五折复核共采纳 327 个建议，其中 322 个正确。同一批样本可能包含近似帧，不代表独立实机准确率。私有版分类器包含逐帧特征，只在本地导入。首次配置前使用 `node cli.mjs import-screen <绝对路径>` 可保留自己的版本。
- 首次准备会从 [公开权重发布页](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.4.0) 取通用界面、差分宇宙和离线星琼模型。仅处理固定 SHA-256 的 NPZ 参数，不加载外部提供的训练检查点。安装需要网络和额外磁盘容量，首次安装比后续连接慢。模型会先试载再启用，推理失败时保留规则识别。离线星琼图标不会授权点击或产生回执。
- `node cli.mjs models` 核对设置，`node cli.mjs prepare` 重试全部，单独安装用 `prepare ui` 等。自动准备保留显式关闭的项目。用 `model du off` 关闭。模型处于 idle 代表按需等待。实际调用由已绑定任务的 usage 记录，试载与成功推理分开。
- 原创代码使用 MIT。可选 YOLO 参数和包含 Ultralytics 与参数的组合遵循 [AGPL-3.0](AGPL-3.0.txt)。游戏及各第三方资料保留各自权利。插件不含账号、截图、训练样本、Python 解释器或 Lumine 2 权重。

## 本地分身和实验室

插件携带经过逐文件校验的源码组件。用 `node cli.mjs suite` 展开到私有数据目录并同步当前开关。助手可直接用返回目录的 native、automation 和 vision 入口。日常使用从面板选“工具”即可。

- Windows 的“工具 → 应用自启保护”支持重新扫描与启用。插件在新建分身前动态处理当前用户已开启的普通启动项、启动文件夹及打包应用入口。原本关闭的保持不变，默认保留全机组件、计划任务、服务和策略。通过 `desktop startup-on` 保存选择并开启主账号保护，`desktop startup-off` 只停用临时暂停，保留主账号保护。安装、刷新、点击扫描和云游戏都不会改动系统开关。只有明确委托新建分身后才会临时暂停，等待系统启动队列完成再逐项恢复。参见[自启保护与异常恢复](../native/README.md#当前用户应用自启保护)。
- Windows 可另选[华硕降噪与技嘉内存保护](../native/README.md#可选的华硕与技嘉登录任务保护)。只暂停已启用且身份核实的 `\ASUS\NoiseCancelingEngine` 和 `\AIMemoryBoost`。只开分身时可选择“每次确认”或“短时复用”。后者在同一 Windows 会话内最多 30 分钟、3 次启动使用一次管理员确认，可随时结束空闲复用。登录队列结束就恢复任务开关，暂停期间其他同时登录的用户也可能受到影响。
- 在“工具”里点 **启动分身和游戏**，或在对话中提出同样的委托。若需要保护厂商任务且已保存本机游戏路径，插件默认[合并管理员确认](../native/README.md#新建分身并启动游戏)，一次确认只覆盖本轮。已有可复用的助手时沿用它，游戏确认一次。只想接入分身可点 **接入本地分身**。升级不改变已选中的保护范围。
- Windows x64 的 `desktop check` 与 `desktop build` 只检查状态和编译程序。[分身](../native/README.md)需要 Windows 环境和游戏本体。同账号登录仍会共享用户配置，保留启动保护与系统提权确认，禁止切到主桌面输入。
- [Lumine 2](../native/lumine/README.md) 限符合条件的 Windows 本地客户端。模型约 19.3 GB，需 Git、上游安装条件、至少 14 GiB 可用显存和 CUDA 计算能力 8.9。用户选择后才安装。已有文件用 `desktop verify` 检查。通过 `desktop on` 开启结构化静默寻路，`desktop off` 使用规则。浏览器不会启用它。
- 训练采样默认关闭。按[训练说明](../vision/README.md)在本机归档、预标、人工复核并独立验证。可运行 `lab status`、`lab collect YYYY-MM-DD`、`lab triage YYYY-MM-DD`、`lab train YYYY-MM-DD`、`lab validate`。训练不会自动部署。缺少标签时先在设备上审核。

## 数据目录和升级

每台机器独立保存偏好、模型和凭证。Windows 默认使用 %LOCALAPPDATA% 下的 StarRailAssistant，Mac 使用 ~/Library/Application Support/StarRailAssistant。视觉环境默认在 Windows 的 %LOCALAPPDATA% 或 Mac 的主目录下的 StarRailVision。登录资料、个人设置和授权不跨设备同步。

若浏览器只能写项目目录，在当前设备无进行中任务时，从私有项目根目录运行一次 `node <插件路径>/cli.mjs link-workspace`。以后 MCP、CLI 和面板会跟随该项目的 .local/plugin-state。旧目录保留，历史不相加。每次使用 `entry` 返回的 home 并先核实可写。临时单独使用 `--workspace` 的记录保持独立。请勿让两台设备或两个目录同时控制同一账号。

升级运行 `codex plugin marketplace upgrade star-rail-tools`，再用 `codex plugin list --marketplace star-rail-tools --json` 核对版本，打开新对话。卸载命令为 `codex plugin remove star-rail@star-rail-tools`。个人数据与模型不会随插件删除。

## 开发

原始工作流由源码版和插件共用。插件根目录是 `plugins/star-rail`。正式包只含市场清单、插件和使用说明。更新工作流后，从仓库根目录执行以下命令，更新可直接安装的运行文件，提交前核对 diff。用干净的 CODEX_HOME 试装，避免覆盖个人设置。

```sh
node setup.mjs
npm ci --prefix tools/plugin --ignore-scripts
npm run build --prefix tools/plugin
npm run check --prefix tools/plugin
node --test "automation/*.test.mjs" "vision/*.test.mjs" "tests/*.test.mjs"
```

插件保留原始 MIT 许可。JPEG 编解码器的版权和条款见插件目录下的 runtime/NOTICE.txt 与 Apache-2.0.txt。游戏相关权利归各自权利人所有。
