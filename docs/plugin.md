# 星轨助手 · Codex 插件安装与使用

**[v0.9.7 正式版](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.9.7)** · [安装](#安装) · [从旧版升级](#从旧版升级) · [手动安装](#从-zip-安装) · [第一次使用](#第一次使用) · [货币战争](#货币战争) · [Windows 分身](#本地分身和实验室) · [常见问题](#常见问题)

如果想让 Codex 代装，把下面这句话发到本机 Codex 对话里即可。

```text
请按 https://github.com/Naihe0/star-rail-cloud-assistant/blob/main/docs/plugin.md 安装或升级星轨助手到最新正式版，保留已有设置，完成初始化并报告插件版本和模型状态。
```

## 安装

以下步骤供 Codex 在同一对话中完成，也可以手动执行。每台设备单独安装。保留已有偏好、历史和私有模型。安装过程无需游戏账号密码或 API 密钥，不启动游戏、不安装 Windows 服务、不修改系统自启项，也不创建定时任务。

### 1. 检查本机环境

运行 `codex plugin --help`、`git --version` 和 `node --version`。需要支持插件的 Codex CLI、Git 和 Node.js 24 或更新版本。优先使用本机或 Codex 自带的工具。在用户授权范围内补齐缺少的依赖，遇到必须由用户处理的系统提示时再交接。

### 2. 从 GitHub 安装

先用 `codex plugin marketplace list --json` 检查 `star-rail-tools`。全新设备按顺序运行下面三条命令。若已登记同一 GitHub 来源，直接按[升级步骤](#从旧版升级)核验。若同名市场指向其他项目或本地 ZIP，保留原配置，先核对来源。

```sh
codex plugin marketplace add Naihe0/star-rail-cloud-assistant --ref main --json
codex plugin add star-rail@star-rail-tools --json
codex plugin list --marketplace star-rail-tools --json
```

这是项目在 GitHub 上提供的插件市场。确认 `installed` 列表里的 `star-rail@star-rail-tools` 来自本仓库，版本为 `0.9.7`，且 `installed`、`enabled` 均为 `true`。记下安装命令返回的 **`installedPath`**。[OpenAI 插件市场说明](https://developers.openai.com/plugins/build/plugins)

### 3. 初始化并验收

进入 **`installedPath` 指向的插件目录** 再执行下面的命令。当前对话尚未加载技能也可以运行。已经安装的用户可从 `star-rail:setup` 的 `skills/setup/SKILL.md` 向上两级找到根目录，先检查 `plugin.json` 的名称与版本。无需克隆源码或运行仓库的 `setup.mjs`。

```sh
node cli.mjs init
node cli.mjs entry
node cli.mjs models
```

首次初始化会按平台准备模型，可能联网下载 Python、PyTorch 和公开权重。仅做离线试装时将第一条改为 `node cli.mjs init-offline`，以后运行 `init` 即可补齐模型。

- **插件就绪**时，`init` 的 `result` 为 `done`，`entry` 的 `configured` 为 `true`，版本与安装清单一致。自检使用模拟画面，游戏连接留到首次使用时验证。
- **模型就绪**要逐项检查。只有 `enabled: true` 且 `state: verified` 才算已启用。保留用户主动关闭的模型。安装状态见 `init` 返回的 `installation.state`。

| 状态 | 如何处理 |
| --- | --- |
| `ready` | 核对 `models` 中的界面分类器、通用界面检测、差分宇宙检测和离线星琼检测。 |
| `running` | 等待已有安装进程结束。用 `node cli.mjs overview` 查看进度，再核验。 |
| `partial` | 查看 `installation.errors`，排查网络、磁盘或环境。修复后执行 `node cli.mjs prepare` 并核验，仍失败时列出可用功能和未完成项。 |

最后向用户报告插件版本、启用状态、各模型状态和下一步可用的入口。个人路径、账号标识和面板的临时密钥留在本机。

## 从旧版升级

先结束正在执行的任务，核实分身、游戏及启动项恢复状态。适用于从本项目 GitHub 市场的 `main` 分支安装的用户。

```sh
codex plugin marketplace upgrade star-rail-tools
codex plugin list --marketplace star-rail-tools --json
```

如果升级后仍是旧版或尚未安装，执行 `codex plugin add star-rail@star-rail-tools --json` 并再次核对版本。若已是目标版本且启用，跳过重复安装。从新版本的插件目录完成[初始化并验收](#3-初始化并验收)，再开新对话。升级插件会保留个人数据，不会替你启用预览、安装服务或更改登录保护。

## 从 ZIP 安装

1. 下载 [star-rail-codex-v0.9.7.zip](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.9.7/star-rail-codex-v0.9.7.zip) 和 [SHA256SUMS.txt](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.9.7/SHA256SUMS.txt)。请使用插件压缩包，GitHub 自动生成的 Source code 是完整开发仓库。
2. Windows 在下载目录运行 `Get-FileHash .\star-rail-codex-v0.9.7.zip -Algorithm SHA256`，比对校验文件。macOS 可运行 `shasum -a 256 -c SHA256SUMS.txt`。校验不一致时停止安装。
3. 将压缩包完整解压到准备长期保留的目录，包含隐藏的 `.agents`。在该目录执行以下命令，然后完成[初始化并验收](#3-初始化并验收)。

```sh
codex plugin marketplace add . --json
codex plugin add star-rail@star-rail-tools --json
codex plugin list --marketplace star-rail-tools --json
```

本地目录来源不跟随 GitHub 刷新。升级时确认原来源，备份旧插件目录，在原市场目录中换入新包的文件后重新安装并核对版本。不要把个人设置或登录数据放进安装目录。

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

面板自身不发游戏输入。当前对话按委托连接云游戏或本地分身，再执行任务。暂停或终止会阻止之后的托管输入，已发出的操作需要重新核对。只有 daily、stage 可设置普通开拓力预算。设为 0 代表不刷本。遗器、位面饰品、花萼按副本设置和队伍分别核对。补充、支付及抽取不在工作流里。

差分宇宙支持已识别主题的连续房间，货币战争覆盖普通节点和战后续接。模拟宇宙仅覆盖已支持的模式。剧情、阵容、活动小游戏和未识别的分支需要 Agent 核实，必要时交回用户。主线必须明确委托。版本、界面语言和延迟会影响可执行范围。

## 货币战争

在面板的资料库中选择 4.8 标准博弈，按类别筛选或搜索名称和效果。比如同名的商店效果、敌方词缀会分开列出。命令行在插件目录执行以下查询。批查保持输入顺序，未知条目返回 `null`。

```sh
node cli.mjs currency 4.8 standard 环境/头彩 策略/买断制 角色/灵砂
node cli.mjs currency 4.8 standard --search 追加攻击
```

本地资料包含已核实、当局未选择的选项。它和当前账号在游戏内的解锁进度分别记录。查询不会改变收录状态。Windows 简中分身可在同一张预览上[读取投资与光环卡片](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/README.md#货币战争卡片识别)。只查看局内攻略页签，不点会启动外部浏览器的「查看攻略详情」。

在新对话中选择星轨助手，告诉它要续局还是新开、使用哪种模式，以及打到哪里停。例如「继续货币战争标准博弈的存档，按局内攻略整备，打到本局结算后停下」。

4.8 简中和英文普通商店支持连续整备。先看局内攻略，核对本局交易策略、前后台、装备和战报。先收球再购物，备战席满时由 Agent 决定腾出哪个位置。Agent 将可以预见的买卖、升级、上阵、穿装和开战合成一份计划，脚本连续执行并核对回执。实际支持的动作取决于游戏语言、布局和当前页面。

简中 Windows 分身还可核验投资、遭遇路线和补给选择。补给页由 Agent 一次看完角色、装备和剩余刷新次数，决定保留当前组合或换一批。刷新后出现新货、奖励需要选择或执行异常时，Agent 再看新画面。

全新安装自带 70 条 4.8 标准博弈资料，涵盖投资、主角光环、装备、消耗品、羁绊和商店效果。整备时会汇总识别到的货位。核实新卡面时，未选候选也可以收录。仅出现名称的条目会保留待补状态。个人练度、局内取舍和截图留在本机。[连续整备与资料收录](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/automation/README.md#货币战争连续整备)

## 自动安装与模型

- Windows x64、Apple Silicon macOS 和 Linux x64 有自动环境配置。首次使用先检查现有 StarRailVision。缺少运行环境时下载并核验 uv，在用户数据目录准备 Python 3.12、固定哈希的依赖及 PyTorch。保留兼容的 CUDA 环境。新 Windows 和 Linux 默认安装 CPU 依赖，Apple Silicon 会试用 MPS。已有但不兼容的环境不会被重建。其他平台仍可使用规则、内置分类器及自行准备的兼容环境。
- 内置的是 16 类线性分类器，只包含量化后的类别参数。训练工具 `tools/plugin/distill_screen.py` 会剔除底部特征并合并低样本类别。452 张样本的五折复核共采纳 327 个建议，其中 322 个正确。同一批样本可能包含近似帧，不代表独立实机准确率。私有版分类器包含逐帧特征，只在本地导入。首次配置前使用 `node cli.mjs import-screen <绝对路径>` 可保留自己的版本。
- 首次准备会从 [公开权重发布页](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.4.0) 取通用界面、差分宇宙和离线星琼模型。仅处理固定 SHA-256 的 NPZ 参数，不加载外部提供的训练检查点。安装需要网络和额外磁盘容量，首次安装比后续连接慢。模型会先试载再启用，推理失败时保留规则识别。离线星琼图标不会授权点击或产生回执。
- `node cli.mjs models` 核对设置，`node cli.mjs prepare` 重试全部，单独安装用 `prepare ui` 等。自动准备保留显式关闭的项目。用 `model du off` 关闭。模型处于 idle 代表按需等待。实际调用由已绑定任务的 usage 记录，试载与成功推理分开。
- 原创代码使用 MIT。可选 YOLO 参数和包含 Ultralytics 与参数的组合遵循 [AGPL-3.0](AGPL-3.0.txt)。游戏及各第三方资料保留各自权利。插件不含账号、截图、训练样本、Python 解释器或 Lumine 2 权重。

## 本地分身和实验室

### 首次连接 Windows 分身

Windows x64 需要已安装的游戏和可用的 Windows 子会话。主桌面和分身共用同一个用户配置，部分应用仍可能随 Windows 登录打开。先完成只读检查，确认启动保护范围后再登录。

1. 打开「工具 → Windows 本地分身 → 检查隔离与保护」。也可以让 Codex 运行 `node cli.mjs desktop check`。这一步不登录、不启动游戏、不修改自启项。已有安全连接时优先复用，发现待恢复记录时先处理。
2. 在「应用自启保护」里重新扫描。启用保护后，新建分身前会扫描当前用户已启用的常规项、启动文件夹及打包应用。仅在登录期间临时暂停，等 Windows 启动队列完成后逐项恢复。原本关闭的项目、全机组件、服务和策略保持原状。[保护与异常恢复](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/README.md#当前用户应用自启保护)
3. 可另选[华硕降噪与技嘉内存保护](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/README.md#可选的华硕与技嘉登录任务保护)。只处理已启用且通过身份核验的 `\ASUS\NoiseCancelingEngine` 和 `\AIMemoryBoost`，暂停期间可能影响同时登录的其他用户。只开分身时可选“每次确认”或“短时复用”，后者在同一 Windows 会话中最多 30 分钟、3 次启动。
4. 选择 **启动分身和游戏**，或者只用 **接入本地分身**。首次需要核实本机 `StarRail.exe` 的路径，按提示由用户确认 Windows 提权。没有安装服务时，符合条件的设备会[合并本轮启动确认](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/README.md#新建分身并启动游戏)。等待自启项恢复、隔离自测和游戏窗口核验后再执行任务。
5. 结束时点 **安全收尾**，让 Codex 核实本次游戏和分身已退出、自启项及计划任务已恢复、会话标记已清理。不要手动删除会话目录或重放主桌面的自启动命令。

### 主桌面实时预览

在「工具 → Windows 本地分身」选 **启用自动预览**。首次使用默认关闭，开关按设备保存。开启后，新建或重连分身时会在主桌面打开只读窗口。等分身桌面就绪后开始显示画面。

| 操作 | 面板或命令 | 结果 |
| --- | --- | --- |
| 以后自动开窗 | 启用自动预览 · `node cli.mjs desktop preview-on` | 下次新建或重连时自动打开 |
| 重新打开 | 打开当前预览 · `node cli.mjs desktop preview-open` | 只连接已核验的当前分身 |
| 只关这次 | 关闭预览窗口 | 保留游戏和分身，下次仍自动打开 |
| 关闭自动预览 | 关闭自动预览 · `node cli.mjs desktop preview-off` | 结束当前预览，取消以后自动开窗 |

窗口显示整个分身桌面，可能包括系统通知和登录提示。画面为 1280×720，目标每秒 30 帧，实际帧率随负载变化。预览仅在本机传输，不转发键鼠，不传音频，不录屏。分身注销后窗口随之关闭。此功能无需安装启动服务或 Lumine 2。[预览原理与状态检查](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/README.md#主桌面实时预览)

### 可选的分身启动服务

这项功能适合经常 **新建分身并启动游戏** 的 Windows 用户。安装时由用户确认一次管理员提示。以后符合条件的组合启动会使用已核验的服务，省去每轮确认。只开分身、单独启动游戏、接回控制器和维护系统组件仍按各自的授权流程处理。

**先点「工具 → 应用自启保护 → 分身启动服务 → 检查安装条件」。** 这个按钮仅请求检查。v0.9.7 支持以下组合。

- 当前登录的是本机管理员账户，Windows 同账号子会话和当前用户自启保护已就绪。
- 已选择上述厂商任务保护，并且当前至少有一项匹配的登录任务需要暂停。
- 已核验并保存原版游戏路径 `%ProgramFiles%\miHoYo Launcher\games\Star Rail Game\StarRail.exe`，目录、文件和签名通过检查。

确认需要安装后，再委托 Codex 安装。如果预检显示 `FolderProtectionRequired=True`，需要另行同意收紧星铁目录和上级目录的替换权限，安装器会备份原权限。游戏更新时可能需要管理员确认。服务按需启动，只处理固定的游戏启动请求，不更改 Windows 的 [UAC 策略](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/user-account-control/how-it-works)。

安装后在空闲时检查 `node cli.mjs desktop check`。同时看到 `result.startup.service=ready` 和 `result.startup.gameLaunch=service`，才表示本次可以通过服务启动。游戏更新后若提示 `update-required`，先停止启动，按下方步骤核验原目录保护和新版游戏文件。只有用户明确选择核验更新后才运行 `ReviewUpdate`，由用户处理 Windows 提示。卸载前先安全收尾，然后点 **卸载分身服务**，由用户确认并核对原权限恢复结果。卸载 Codex 插件不会自动卸载 Windows 服务。[安装、验证与还原步骤](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/README.md#可选的-windows-分身启动服务)

### 可选模型和训练

插件附带源码组件。运行 `node cli.mjs suite` 可将组件展开到私有数据目录，同步当前开关。需要操作原生脚本时，在返回的 `root` 中运行。以下插件命令仍从 `installedPath` 执行。

- [Lumine 2](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/native/lumine/README.md) 限符合条件的 Windows 本地客户端。模型约 19.3 GB，需要 Git、上游安装条件、至少 14 GiB 可用显存和 CUDA 计算能力 8.9。仅在用户明确选择后安装。已有文件用 `node cli.mjs desktop verify` 检查。通过 `desktop on` 开启结构化静默寻路，`desktop off` 使用规则。浏览器不会启用它。`desktop install` 专用于下载 Lumine 2。
- 训练采样默认关闭。按[训练说明](https://github.com/Naihe0/star-rail-cloud-assistant/blob/v0.9.7/vision/README.md)在本机归档、预标、人工复核并独立验证。可运行 `lab status`、`lab collect YYYY-MM-DD`、`lab triage YYYY-MM-DD`、`lab train YYYY-MM-DD`、`lab validate`。训练不会自动部署。

## 数据目录和升级

每台机器独立保存偏好、模型和凭证。Windows 默认使用 %LOCALAPPDATA% 下的 StarRailAssistant，Mac 使用 ~/Library/Application Support/StarRailAssistant。视觉环境默认在 Windows 的 %LOCALAPPDATA% 或 Mac 的主目录下的 StarRailVision。登录资料、个人设置和授权不跨设备同步。

若浏览器只能写项目目录，在当前设备无进行中任务时，从私有项目根目录运行一次 `node <插件路径>/cli.mjs link-workspace`。以后 MCP、CLI 和面板会跟随该项目的 .local/plugin-state。旧目录保留，历史不相加。每次使用 `entry` 返回的 home 并先核实可写。临时单独使用 `--workspace` 的记录保持独立。请勿让两台设备或两个目录同时控制同一账号。

升级请按[从旧版升级](#从旧版升级)操作。卸载时，若已安装 Windows 分身启动服务且不再需要，请先按上面的步骤单独卸载服务。再执行 `codex plugin remove star-rail@star-rail-tools`。个人数据与模型会保留。

## 常见问题

| 遇到的情况 | 建议操作 |
| --- | --- |
| 新对话找不到星轨助手 | 用 `codex plugin list --marketplace star-rail-tools --json` 核对来源、版本和启用状态。打开新对话，仍未刷新时重启 Codex。 |
| 面板只返回文字 | 请 Codex 运行安装版 `node cli.mjs panel`，打开本机返回的地址并保持进程运行。不要转发带临时密钥的链接。 |
| 显示 idle 或本次调用为 0 | 先看 `node cli.mjs models` 的校验结果。模型按需加载，规则已经识别的画面可能不需要模型。 |
| 同版本安装提示无法备份缓存目录 | 先核对已安装版本和 `entry`。已就绪时无需覆盖。确需更新时先结束占用旧插件的会话，再重启 Codex 并重试。保留个人数据目录。 |
| 已开启自动预览，当前仍没有窗口 | 已连接的分身可选「打开当前预览」。未连接时，预览会等下次启动。用 `desktop check` 核对 `result.startup.livePreview`。 |
| 启动服务已安装，仍要求确认 | 检查是否为新建分身和游戏的组合请求，再核对游戏版本、保护范围及 `startup.gameLaunch`。遇到 `blocked` 时先解决阻塞原因。 |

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
