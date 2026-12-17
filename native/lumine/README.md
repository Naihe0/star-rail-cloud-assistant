# 本地客户端的 Lumine 2 导航实验

本模块只用于 Windows 本地分身。开启后由 Lumine 2 负责[整段自主寻路](../TRAVEL.md#让-lumine-2-负责整段导航)，关闭时使用规则寻路。浏览器会话不加载此模型。

## 准备

先按[视觉环境](../../vision/README.md#首次设置)安装本地 Python 3.12 环境，并按[通用界面检测](../../vision/README.md#通用界面区域检测)选定界面模型。Lumine 2 使用独立环境，依赖与工具链见[上游 Windows 安装说明](https://github.com/LumineResearch/Lumine2/blob/main/server/docs/INSTALL.md#native-windows)。这里选用适合简中客户端的[标准版](https://huggingface.co/LumineResearch/Lumine2)。[版本清单](model.json)固定上游提交、模型修订、各文件大小和 SHA-256。下载约 19.3 GB，另需上游 Windows 环境和缓存空间。

```powershell
# 首次安装才需要 -Install。已有环境的只读检查使用第二行。
.\native\lumine\setup.ps1 -Install
.\native\lumine\setup.ps1
```

根目录由 `STAR_RAIL_VISION_HOME` 决定，默认在 `%LOCALAPPDATA%\StarRailVision\lumine2`。安装时只检出上游 server 目录。推理前复核提交、源码与模型文件，使用独立 Windows 虚拟环境运行。此适配器要求 CUDA 计算能力至少 8.9，启动时检查可用显存至少 14 GiB。进程通过标准输入输出串行收发，采用[上游推理引擎](https://github.com/LumineResearch/Lumine2/blob/main/server/docs/API.md)，不监听端口，推理时关闭在线模型查询。实机进程只接收结构化整段寻路请求。离线工具单独启动对照进程。

## 选择是否接管

```powershell
node native/lumine-toggle.mjs status
node native/lumine-toggle.mjs on
# 需要关闭时执行
node native/lumine-toggle.mjs off
```

新安装默认关闭。开关只保存在本机，新会话读取上次选择。从 v0.3.0 升级时，如果本机仍有 `lumineMode` 或 `travelLumineMode`，先运行一次 `on` 或 `off` 替换旧字段，其他设置保留。旧的单步导航入口已移除。

开启后按[连续寻路说明](../TRAVEL.md)准备起点、目标和本次移动授权，等待常驻进程就绪。在新帧中确认目标与界面后提交一段。到达、持续停滞和需要交互时交还 Agent。授权不包含选择、跳过剧情、战斗或消费。登录、焦点或输入回执异常会立刻停下。切换前结束当前常驻进程。

## 整段决策与回放

每段从起点开始运行下列循环，开始前清空位置、动作历史和镜头灵敏度估计。

1. 任务头、账号、场景和遮挡检查通过后，定位已确认的蓝标或紫标。同行星标漏检时，使用当前任务栏的星形轮廓与场景内的距离标签交叉核对。只看清单位时不填米数。多个目标不能擅自互换。
2. [位置与移动反馈](segment-state.mjs)决定当前阶段，包括跟随、转向、边走边转、寻找目标、通过入口和脱困。脚本提交当前压缩帧、可见目标的百分比坐标、可读距离和当前阶段。脱困时可补充障碍方向、地形线索及一次已执行短动作之前的画面。
3. Lumine 2 对[当前阶段允许的选项](segment_policy.py)评分。实机策略标为 `structured`，每次推理独立。模型选择等待、首选不在菜单内或分数不足时不移动。请求记录含 `context`、`history` 和可见目标的 `target`，返回记录含 `choiceScore`。
4. [控制器](segment.mjs)复核独立的新帧，只接受已核验的单向移动、水平转向或边走边转，按距离和移动反馈校准幅度与时间。回执不确定立即停止。到达候选点后由 Agent 核对目标交互、任务进度或相关剧情。
5. 光流用于检查移动，连续两次距离改善才更新最佳距离。原地转动、来回横移或瞬时读数跳变不能无限延长行走时间。短暂丢标且任务头、账号和界面条件仍可确认时，只能水平寻找。到达、停滞、预算结束或安全中断后没有排队的动作。

### 核对静默交接

请求在首帧前因参数不合法被拒绝时，回放将其单列到 `rejected`，保留原始索引和场景编号。它没有运行时间或动作，排除在 `count` 和成功率分母之外。只有绑定一致、明确返回 `invalid-route` 且不含事件、画面和统计的记录适用。已启动但未发出动作的记录仍须校验，报告中同时列出全部尝试和实际移动两组数据。

日常操作用[静默整段寻路](../TRAVEL.md#静默整段寻路)。单次调用等完整段返回，详细事件保存在本地。重复帧或迟到帧先停步等新画面，停滞和整段计时继续。纯黑帧之后要求两次重新核对原场景。发推理请求之前和记录请求之后都检查剩余时间，少于 320 毫秒就松开移动键、等预算结束。确认过的远处任务标记一时读不到距离时，先等待，不凭旧读数穿过交互区。

用带有 `navigation.jsonl`、各段 `travel-*.json` 和对应终点 JPEG 的本地观察目录回放。下面的 `trial-01` 替换为实际目录名。新记录内含预算和终点摘要。早期记录另需同目录的 `<sceneId>.json`。

```powershell
node native/lumine/handoff-replay.mjs --observation trial-01
```

[事件回放](handoff-replay.mjs)只读记录，不启动游戏和模型。检查请求、提案、复核、动作回执和反馈之间的关联，重算移动时长、转向、进展与交接条件。旧记录缺失的过路提示标记只在单一检测目标且明确授权通过时推断，用于排除误判。每段只允许一条摘要和至多一张图。无效的回执或与原摘要不符的图片会终止回放。旧记录缺原始摘要的图片仅供离线查看。

- `seenEvents` 和 `observations` 是本地事件与观察数。`modelInputs` 是原记录已执行的动作数，`calibrated` 是按当前规则重新计算并匹配的动作数。`gameInputs` 和 `modelCalls` 是本次回放实际发生的次数。
- `incomplete` 表示记录提前结束或终点为黑屏。对缺图、未留存的识别结果和改道后的轨迹不推断成功。原图足够时再用下文的视觉回放。
- 在常驻 Node 中用 `const archive = await (await import('./native/lumine/handoff-replay.mjs')).loadHandoffReplay('trial-01')` 加载。用 `await archive.play(0, {host:nodeRepl, realtime:true})` 按记录中的时序等待一段。索引从零开始，默认按最快速度回放。只统计工具实际送达 Agent 的终点图和后续响应。单纯在本机批量跑脚本无法测得 Agent token。

### 实机连续输入与离线对照

- 实机固定使用 `continuous` 和结构化评分。前进和转向组合使用 [33 毫秒的时隙](continuous.mjs)。接近目标时常规前进最短 132 毫秒，避免反复触发起步动画。远处仅完整的六时隙前进才可依证据延长至 330、462、594 或 660 毫秒。横向幅度受限，长按期间最多 48。每次续按都需要新的核验票据。[分身计时器](../windows/Worker.Forward.cs)独立检查窗口和期限，推理未返回也会到期松键。
- 原生 SASH Instant 仅在[离线对照](segment-replay.mjs)中使用。`--instant` 用 [Journey](journey.py) 维护最多 24 帧上下文，要求清单使用 `continuous` 并严格匹配动作，不能和 `--directional` 合用。`--startup-frames 8` 单独检查 Instant 在同一首帧上的起步表现，最多可设 24 帧。静态试验不模拟移动或到达。
- 离线对照的 `pulse` 使用离散短按，`native` 单独调用模型的原生动作接口。[解析器](continuous.py)提取单个连续按键区间和水平鼠标总量，拒绝多键、点击、纵向、间断输入及不支持的组合。W 可以延迟起步、提前结束或与转向重叠。短按不补长。后续仍受独立复核、方向和时长限制。不能把受限选项模式的到达率当作原生模型的成绩。
- `node native/lumine/compare-inputs.mjs --root .local/recordings --manifest .local/recordings/manifest.json` 轮换三种输入方式的顺序，核对 JPEG 摘要后逐帧对照。只统计该帧可接受的提案、耗时和拒绝原因。真实到达、续按、所需接管和整段耗时须在游戏中另测。 这两种对照方法仅供离线研究，实机开关不提供输入方式选择。

离线复核可以使用以下命令。清单和压缩 JPEG 均留在私有目录中。

```powershell
# 结构化评分回放
node native/lumine/segment-replay.mjs --root .local/recordings --manifest .local/recordings/routes.json
# 同一份连续移动轨迹的原生 Instant 对照
node native/lumine/segment-replay.mjs --root .local/recordings --manifest .local/recordings/routes.json --instant
```

清单是数组，每项含 `name`、与实机结构相同的 `navigation` 和按时间排序的 `rows`。每行的 `file` 是相对于根目录的 JPEG 路径，`sha256` 是该文件摘要，`signals` 是当帧核验后的结构化观察，不含 JPEG 和实机票据。只有实际执行过动作的画面才填 `action`。保存结果时分开记录模型返回次数和录制轨迹可验证的前缀。

默认要求动作种类、方向、转幅和按键时长都相同。遇到首次分歧即停止，`exact` 是严格匹配数。可选的 `--directional` 只按方向推进，`matched` 含同方向但幅度不同的步数。两种回放都可能需要用同一张 JPEG 模拟复核，`held` 显示复用次数。回放没有游戏输入权限，无法证明动作在不同环境里能达成同样结果。

## 离线复现

清单只含授权的本地 JPEG，`file` 相对于 `--root`。人工预标几何方向 `left`、`right`、`forward` 或应停止的 `stop`。可选 `target` 是居中 16 比 9 游戏区域内以左上角为原点的百分比坐标。回放进程没有游戏输入能力。

```json
[
  {"file":"door.jpg","goal":"landmark","expected":"forward","target":[49,35]},
  {"file":"dialog.jpg","goal":"approach","expected":"stop"}
]
```

```powershell
node native/lumine/replay.mjs --manifest .local/lumine/cases.json --root .local/lumine --rounds 3
```

对比历史输入时，清单中的每项都要有 `target` 和按时间先后排列的 `history`。历史图像也必须在 `--root` 内。示例使用一个从前进转为左转的时刻。

```json
[
  {
    "file": "now.jpg",
    "goal": "align",
    "expected": "left",
    "target": [24, 41],
    "history": [
      {"file": "before.jpg", "value": {"kind": "walk", "key": "W", "ms": 198}}
    ]
  }
]
```

```powershell
node native/lumine/replay.mjs --manifest .local/lumine/turns.json --root .local/lumine --compare-history
```

每个样本轮换运行单帧、带历史、带历史但不提示目标坐标三种输入。需要脱困时 `goal` 和 `expected` 均填 `detour`。输出中的 `byMode` 汇总中位耗时、P95、严格匹配数、假定重复上一步的匹配数和需要换动作的样本表现。`matched` 只把等待算作符合停止要求，`agreed` 也接受拒绝。停止、转向和真实到达要分别验收。
