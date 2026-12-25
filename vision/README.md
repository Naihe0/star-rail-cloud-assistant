# 视觉模型安装与本地训练

基础工作流可直接使用规则识别。需要视觉辅助时，可安装三款已训练的检测器，也可以用自己的压缩截图训练。截图、逐图标注和训练报告保存在本机。

| 模型 | 用途 | 获取方式 |
| --- | --- | --- |
| [差分宇宙目标检测器](#差分宇宙目标检测) | 在本机 Python 进程中识别门、敌人、宝箱和交互实体，辅助导航 | 安装发布权重或本机训练 |
| [星琼图标检测器](#预筛待审核截图) | 离线筛选待审核的奖励截图 | 安装发布权重或本机训练 |
| [界面分类器](#离线界面分类) | 由 Node.js 读取，辅助复核页面类型 | 导出包包含逐张训练特征，需本机训练并保留在本机 |
| [通用界面检测器](#通用界面区域检测) | 复核任务、交互、遮挡和开拓力设置 | 安装发布权重或本机训练，按需开启 |

## 首次设置

在项目根目录运行 `node setup.mjs` 完成[基础设置](../README.md#第一次使用)。如需自定义模型和训练数据的存放位置，先把环境变量 `STAR_RAIL_VISION_HOME` 设为绝对路径。安装器、Node 采样器和 Python 命令共用此目录。若浏览器宿主不能读取该变量，请在 `openGameSession` 中传入相同的 `trainingHome`。

### Windows

准备 Python 3.12，在项目根目录用 PowerShell 运行以下命令。默认数据目录为 `%LOCALAPPDATA%\StarRailVision`。下例安装 CPU 版。使用兼容 CUDA 12.8 的 NVIDIA 显卡时可去掉 `-Cpu`。只需准备本地训练环境时，省略 `-Models`。

```powershell
$python = .\vision\setup.ps1 -Cpu -Models | Select-Object -Last 1
& $python vision/task.py status
```

如果已经安装依赖，可单独下载发布权重。

```powershell
$visionHome = if ($env:STAR_RAIL_VISION_HOME) { $env:STAR_RAIL_VISION_HOME } else { Join-Path $env:LOCALAPPDATA 'StarRailVision' }
$python = Join-Path $visionHome 'venv/Scripts/python.exe'
& $python vision/release_models.py install
```

Windows 安装器还会为本地训练下载并校验 [YOLO 官方初始权重](https://github.com/ultralytics/assets/releases/tag/v8.3.0)。环境准备好后可离线训练和验证。

### Linux 和 macOS

默认数据目录为 `~/StarRailVision`。差分宇宙检测器会从数据目录下的 `venv/bin/python` 启动推理进程。请在这里创建虚拟环境，使用该环境的 Python 按[官方指南](https://pytorch.org/get-started/locally/)安装适合设备的 PyTorch 和 torchvision，再安装项目依赖与权重。

```sh
vision_home="${STAR_RAIL_VISION_HOME:-$HOME/StarRailVision}"
python3.12 -m venv "$vision_home/venv"
python="$vision_home/venv/bin/python"
# 先用 "$python" -m pip 按官方指南安装 torch 和 torchvision
"$python" -m pip install -r vision/requirements.txt
"$python" vision/release_models.py install
```

### 发布权重与本机设置

安装器从 [GitHub Release v0.4.0](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.4.0) 下载三个 `.npz` 文件，并逐个核对 SHA-256。参数包与 v0.3.0 相同，沿用 `pretrained/v0.3.0/` 目录。升级时优先复用校验通过的本地权重，也兼容 v0.2.0 的差分宇宙和星琼模型。文件只含模型参数。三款 YOLO 模型沿用上游 AGPL-3.0 许可，项目原创代码采用 MIT 许可。详见[模型说明](../docs/models.md)。

- **差分宇宙**　没有选定本机模型时，安装器写入 `.local/du/model.json`，并将 `.local/profile.json` 的 `duObjectAssist` 设为 `true`。已有模型选择时，保留原选择和开关。重新建立游戏会话后，调用 `await game.prepareDuDetector()` 检查返回值的 `status` 字段。值为 `ready` 时可用。需要关闭时将 `duObjectAssist` 设为 `false` 并重建会话。
- **通用界面**　安装器在 `.local/ui/model.json` 缺失时写入发布模型指针，保留已有选择。要启用检测，可将 `.local/profile.json` 中的 `uiObjectAssist` 设为 `true`，也可仅在 Windows 分身的 `.local/native/features.json` 中开启。见[接入说明](../automation/README.md#通用界面检测)。
- **星琼图标**　`vision/triage.py` 优先使用 `last-completed.json` 指向的本机实验。仅当该文件不存在时才使用已安装的发布权重。预筛结果供本地审核使用，实际到账仍由游戏回执确认。

## 在游戏任务结束时使用

从项目根目录运行。

```powershell
$visionHome = if ($env:STAR_RAIL_VISION_HOME) { $env:STAR_RAIL_VISION_HOME } else { Join-Path $env:LOCALAPPDATA 'StarRailVision' }
$python = Join-Path $visionHome 'venv/Scripts/python.exe'
$session = Get-Date -Format yyyy-MM-dd
& $python vision/task.py collect --session $session
& $python vision/review.py --data (Join-Path $visionHome 'data')
& $python vision/task.py after-task --session $session
```

采集器读取项目的 `.local/receipts/<会话>`、兼容的 `凭证/<会话>` 和训练目录下的 `incoming/<会话>`。已审核的相同图片保留原标注。审核窗口里可拖框并保存、确认整张图没有目标，或跳过。命令行审核可用 `dataset.py pending --data <数据目录>` 查看队列，并用 `annotate --data <数据目录> --id <图片ID> --boxes-file <JSON>` 提交。文件内容为 `[["stellar_jade_icon",中心x,中心y,宽,高]]`，坐标范围为 0 到 1。传 `[]` 表示已审核的负例。

首次训练需要两个分别含已标注正例的会话。默认留出日期最早的合格会话，也可用 `--val-session` 指定。首轮训练成功后，后续训练沿用这组验证会话。训练门槛默认是新增或修正 8 张已审核训练图，用 `--min-new` 调整。达到门槛后，`after-task` 用完整已审核训练集重新训练，保存一个新实验。只想采样时运行 `collect`。登录失效、验证码、异地登录沿用游戏任务的立即停止规则。

### 预筛待审核截图

安装发布权重或成功完成一次本机训练后，可在 `collect` 之后运行。省略 `--session` 会扫描全部待审会话，固定验证会话始终单独保留。

```powershell
$result = & $python vision/triage.py --session $session | ConvertFrom-Json
$result.sheets
& $python vision/review.py --data (Join-Path $visionHome 'data') --suggestions $result.summary
```

筛选器先核对所用权重的 SHA-256，按权重、输入尺寸和截图内容缓存推理结果。输出位于训练目录的 `triage/`。在 `summary.json` 中，`items` 按置信度列出候选，近似帧移到后面并用 `similar_to` 指向优先查看的样本。`preview` 指向压缩的图标与邻近数量区域，`proposals` 记录每个框的归一化左右边界与上下边界（`x1,y1,x2,y2`）。预览可辅助查找奖励页，实领金额仍需核对到账画面。

`sheets` 列出本次生成的 JPEG 拼图，每页最多 16 个局部预览。每格标明截图 ID 前缀、图标序号与置信度。先浏览拼图，按 ID 找出值得精标的整图。近似帧仍保留在 `items` 中，可能对应不同的金额。列表底部被裁切或淡出的图标容易漏检，优先留取滚动后显示完整图标的画面。

审核窗口在整张图上预填可撤销的框，人工补齐漏检、移除误检后点「保存标注」。跳过会保留待审状态。候选包含低至 0.05 的弱信号，`above_threshold` 另计达到验证报告阈值的图片数。定期用普通审核入口抽查未命中的画面，补充漏检和负例。筛选过程只在本地生成建议。

### 离线界面分类

采集后可在同一环境中运行下面的独立流程。界面审核只需要 Pillow，训练和预填建议还需要 NumPy。使用已有完整截图，按中心 16:9 游戏区域提取颜色、亮度和边缘特征，用核岭回归分类。原始图片和图标框不变。

```powershell
$batch = & $python vision/screens.py prepare --session $session | ConvertFrom-Json
$batch.sheets
$batch.queue
```

按拼图编号从左到右、从上到下核对，每格在 `queue.json` 同目录的 `labels.txt` 填一个字符。每行最多 10 格，`-` 表示暂时跳过。当前类别表保存在队列的 `classes` 字段。

| 类别 | 字符 |
| --- | --- |
| 实训、到账、补给、派遣 | t、r、u、p |
| 活动指南、生存索引、周积分 | a、g、w |
| 饰品准备、其他关卡设置、编队、挑战结算 | z、f、l、v |
| 场景或交互、地图、对话、任务、战斗 | h、m、d、q、b |
| 货币战争准备、策略选项、其他 | c、s、x |

有待审图时提交标签。更正已有标注须指定 `--replace`。训练时，选一个有已审核图片的日期替换示例日期。可多次传入 `--val-day`，同日所有子会话一并留出。其余日期至少应有两类训练样本。

```powershell
& $python vision/screens.py label --queue $batch.queue
$fit = & $python vision/screens.py train --val-day 2026-01-05 | ConvertFrom-Json
$fit
& $python vision/screens.py prepare --report $fit.report
```

实验保存在训练目录的 `screens/runs` 中。训练前排除跨组相同和近似图片。报告分别统计首选命中数 `top1_correct`、给出建议的数量 `suggested` 和其中正确的数量 `correct`。分数用于排序，低分、前两类接近或判为其他时不建议。带报告预筛会核对权重校验和，跳过验证日，仅将建议显示在拼图和队列中。请用新会话检验模型对新场景、语言和分辨率的适应性。

### 辅助识别与回放

用上节的 `$fit.report` 或指定某次界面实验的 `report.json`。先导出和测试候选包，再选择是否更换本机模型。脚本核对类别、训练标签和权重哈希。推理包含训练特征与系数，请保留在本机的 `.local/` 目录。

```powershell
$report = $fit.report
$candidate = '.local/vision/candidate/screen-model.bin'
& $python vision/export_screen.py --report $report --out $candidate
node vision/replay-assist.mjs --report $report --model $candidate --rounds 3
node vision/replay-assist.mjs --report $report --model $candidate --stable --rounds 1
node vision/replay-assist.mjs --report $report --model $candidate --daily
```

回放按实验报告的验证集读取原始 JPEG，检查文件哈希和训练集隔离。自定义数据目录可传 `--data`。所有模式只操作模拟标签页，不包含网络、游戏动画或 Agent 思考耗时。

- 默认每类先预热一次，再交替运行开关模型的两组 `game.scan`。每张图只读一帧，计时包括解码、规则、按需推理和生成复核图，排除加载和文件读取。
- `--stable` 用同一张图模拟静止的标签页，按实际观察器缩放并最多轮询三次，计入 240 毫秒的轮询间隔。轮换测试重复解码的原规则 `doubleDecode`、复用解码的规则 `rules`、复用解码并开启模型的 `assisted`。前两组的页面、路由、复核图大小和轮询次数应一致。
- `--daily` 单独测试从全部实训图开始的 `runDailyClaims`。每张图固定不变，假设已领补给并允许核对派遣。读取到首个模拟点击就停止，分别记录首个动作、执行前交接、已完成以及动作差异。只衡量起步情况。连续流程需要按原顺序复核动作和回执。

对比 `review`（需要复核的路由）、`imageRequests`（实际回传的压缩图数）、`reviewBytes`、`observations` 与 `meanMs`。两类复核可能重合。`modeAgent` 是只读扫描返回次数，执行工作流交回 Agent 的次数需要用连续操作单独测量。若用某些截图选择复查尺寸，请用后续新会话另测泛化。

审核后运行以下命令安装选定的包。若已有同名文件，确认更新时追加 `--replace`。新训练不会切换运行中的会话。

```powershell
& $python vision/export_screen.py --report $report --out .local/vision/screen-model.bin
```

在 `.local/profile.json` 设置 `"screenAssist": true` 并重新建立会话。正常时 `game.screenModel.modelId` 应与报告的 `sha256` 一致。脚本仅采纳首选分数至少 0.45、领先至少 0.25 且类别可用的建议。分数只用于筛选。识别范围与交接见[本地辅助识别](../automation/README.md#本地辅助识别)。

### 差分宇宙目标检测

使用[发布权重](#发布权重与本机设置)时可直接查看[连续演算](../automation/README.md#连续演算)。以下步骤用于训练和选用自己的模型。

训练目录与星琼图标检测器隔离。每份私有标注是 JSON 数组，每行包含项目相对路径 `file`、整段路线名 `group` 和 `boxes`。每个框为 `[类别,x1,y1,x2,y2]`，相对于整图归一化，包含可见物体本身，排除浮动文字。类别用 `door`、`enemy`、`chest`、`entity`。未开宝箱单独标注，事件画框、机台和可交互设施归为实体。已复核的负例填空数组。把同次接近过程归为一组，留出整组验证，导出时再排除跨组相同或近似图。

下例使用本机已有的可信 YOLO11n 初始权重。替换实验名、标注文件名和验证组名。可多次传入 `--val`。每次训练使用新目录。

```powershell
$id = 'du-experiment-01'
$du = Join-Path $visionHome "du/$id"
& $python vision/du_dataset.py .local/du/labels.json --out "$du/snapshot" --val heldout-room
& $python vision/train.py --data "$du/snapshot/data.yaml" --output "$du/run" --weights "$visionHome/base/yolo11n.pt" --imgsz 832 --epochs 78 --batch 16 --confidence 0.20
& $python vision/du_check.py "$du/run"
```

检查 `validation_report.json`、`du_check.json` 和 `review/`。验证集也用于选择检查点与候选阈值。用新房间检查误检和漏检。仅选用自己信任的本地训练结果，校验和用于识别文件变化。以下命令会替换当前模型选择。确认切换后执行，并将 `.local/profile.json` 的 `duObjectAssist` 设为 `true`。

```powershell
$report = Get-Content -Raw -Encoding utf8 "$du/run/validation_report.json" | ConvertFrom-Json
$selection = @{run=$id; sha256=$report.checkpoint_sha256} | ConvertTo-Json
$folder = New-Item -ItemType Directory -Path .local/du -Force
[IO.File]::WriteAllText((Join-Path $folder.FullName 'model.json'), $selection, [Text.UTF8Encoding]::new($false))
```

推理使用本机 Python 训练环境。会话通过标准输入传送已有的 JPEG 并读取检测框。见[连续演算](../automation/README.md#连续演算)。星琼检测的 `after-task` 不会替换此模型。

### 在观察器里留样

已有领奖凭证可直接导入。按[实机启动示例](../automation/README.md)给驱动传入 `{ trainingCapture: record }`，并在观察结果的 `jpeg` 字段传入同一帧的完整游戏画面。日常、宇宙和货币战争可共用一个采样器。需要放大一行文字时，另从同一帧裁剪读数。训练图保留奖励列表上下文和边缘的小图标。

```js
import { createTrainingCapture, withTrainingCapture } from './vision/capture.mjs';
const record = createTrainingCapture({ session });
// 手动做活动时，把已有读图函数包装一次。该函数返回整图 jpeg、screen 和当帧 observation。
const readActivity = withTrainingCapture(observeActivity, record);
const state = await readActivity(gameTab);
```

自动采样读取 `observation.auth`、`screenVerified`、`blocker` 和 `stateKey`，只收本帧已确认的正常游戏界面。按界面与有意义的状态变化留图，例如同一活动的奖励页和已领页，或周积分列表的不同页。动画、时间戳和连续战斗帧使用相同的状态键。需要专门留样时可在观察结果中给出 `trainingSample: { jpeg, reason: 'hard-negative' }`，其他原因包括 `unfamiliar-ui` 和 `action-result`。同一采样器内相同状态和原因只收一次，相同 JPEG 按内容去重。每个会话目录默认最多 60 张。采样错误会提示，游戏流程仍可继续。

### 从另一台设备合并截图

两端只交换已审核的游戏画面。发送端用 Python 3.10 以上和 Pillow 运行 [export_frames.py](export_frames.py)。接收端使用本项目的 [import_frames.py](import_frames.py)。同步工具只负责传递带校验值的 ZIP。数据库、模型、审核标签、原始截图和账号配置都留在各自设备上。传输目录使用个人私有文件夹，与项目、训练目录和截图目录分开。不要把训练目录放进网盘。

1. 发送端按日期核对当日回执和 `incoming` 样本。先在本机看压缩拼图和必要的详情，排除登录、验证码、二维码、支付、个人资料、聊天、桌面、裁剪图以及任何无法确认的画面。程序只遮住常规及居中 16:9 游戏区域的左下角。确认 UID 没有出现在其他地方，检查其他可识别个人的信息。文件名过滤只作补充。
2. 用私有 JSON 数组列出确认过的文件。每一项是 `{"path":"daily.jpg","kind":"daily","sha256":"原始文件的64位小写SHA256"}`，只写相对源目录的路径。类别可选 `daily assignments supply stage battle reward du currency event quest field guide`，只用于查找素材。修改过的文件需要重新审核。
3. 先导出到本机独立的暂存目录，检查生成的 JPEG 与遮罩，再把审核过的包复制到同步目录。每天以本机日期加设备名作为会话名。保留原暂存包，重复执行会按内容跳过已有画面，只补本日新增。只同步 ZIP，白名单和原文件不进入同步区。

```sh
python vision/export_frames.py --root "$receipts" --approved "$reviewed" --out "$staging" --session 2026-12-18-mac
```

4. 在接收端运行以下命令。默认来源为 `mac`，也可指定 `--device windows` 或 `--device linux`，只核对某天时加 `--session 2026-12-18-mac`。`--check` 全量验包且不写入。常规导入只读取新包，整包校验失败时保留原件并报告，待同步完成再运行。请仅从可信设备导入。

```powershell
& $python vision/import_frames.py --from-dir $transferFolder --check
& $python vision/import_frames.py --from-dir $transferFolder
& $python vision/task.py status
```

导入保留画幅、黑边与采样日期，按脱敏后 JPEG 的内容去重，现有标注不变。分类标签仅表示截图来源，新图仍需逐张审核才可进入训练。保留跨设备的独立测试会话，避免用同一张图的不同尺寸充当独立样本。导入不启动游戏、定时任务或训练。

### 数据与验证约定

- 当前类别是物品「星琼」的图标，框住图标本身。检查整张图，包括余额栏、列表和奖励弹窗。星形评分、古老梦华、数量文字单独出现时均不算星琼图标。金额识别属于另一项任务。
- 周积分已领勾可能遮住原图标。预筛按已知的 3600 和 12600 两档位置、暗底、金色覆盖和蓝色细节检查候选。疑似遮挡的整帧单列在 `summary.json` 的 `obscured` 中，保留原预测和待审状态，跳过自动预填。无法确定图标边界时保留待审。是否可领由周奖励档位状态判定。
- 导入时纠正方向、缩放至最长边不超过 1600 像素、剥离元数据并按内容去重。审核状态独立存储。待审样本不参与训练和验证。
- 按完整会话留出，跨组的相同或检测出的近重复图会出现在快照的 `manifest.json` 排除记录中。固定会话用于跨实验对照。如果要判断对全新版本或分辨率的泛化，用新的未参与挑选权重的会话另做测试。
- `classes.txt` 是本实验的类别表，数据库会固定它。增加交互提示或任务标记时，建立新数据目录并按新类别审核，避免把旧图中遗漏的新类别误作负例。
- 每次实验的 `validation_report.json` 记录单类 AP50、固定置信度的精确率与召回率、样本支持数、环境和校验和。`image_results.json` 保存逐图结果，`review/` 优先列出误差最多的截图，绿框为人工标注，橙框为模型预测。`last-completed.json` 指向最近一次完成的实验。检查点位于 `runs/<实验>/weights/best.pt`。

### 画幅与分辨率

导入时保留传入图片的全部内容和长宽比。局部截图只包含当时截下的区域。默认训练与项目复评使用 768 像素输入，复评时等比缩放后补边。项目训练还使用小幅缩放、平移和颜色变化。

游戏分辨率、窗口比例或 UI 缩放首次变化时，保留新设置下的完整奖励页、周积分列表和一张无星琼的相似界面。用可区分真实设置的状态键留样。要验证对新设备的适应效果，把该设置的实机画面保留为单独的测试会话，先评价现有权重再将其他会话用于训练。

对现有本地权重单独复评，可运行以下命令，把占位符替换为实际路径。输出目录应为新路径。

```powershell
& $python vision/train.py --evaluate-only --weights '检查点.pt' --data '快照/data.yaml' --imgsz 768 --output '新结果目录'
& $python -m unittest discover -s vision
node --test vision/capture.test.mjs
```

## 通用界面区域检测

[当前版本](ui_signals.py)共有 11 类。训练、回放和本机选定相互分开。模型只处理压缩游戏整帧。工作流用[只读证据](../automation/ui-signals.mjs)定位候选，再经过键帽、颜色、位置、遮挡和[独立数字识别](../automation/ui-amounts.mjs)复核。

| 范围 | 类别及标注原则 |
| --- | --- |
| 任务与导航 | `mission_tracker` 标左侧追踪区域，`objective_marker` 只标场景内蓝色菱形，排除小地图。距离标签紧随标记单独读取，无法稳定辨认就留空 |
| 交互 | `interaction_prompt` 标含 F 键的完整提示，单独核对键帽和提示词 |
| 红点与遮挡 | `notice_dot` 标 HUD 顶部或小地图区域提示点，`modal_dialog` 标中央对话框，`reward_overlay` 标奖励浮层。遮挡时不标被盖住的背景按钮 |
| 体力与批次 | 左右成对标 `reserve_counter` 与 `power_counter`。用 `action_pill` 标亮色宽按钮外形，用 `power_quote` 标其中的体力图标与总价，用 `run_selector` 标次数和滑条。抽取、商店标价不属于体力报价 |

### 审核和训练

清单采用 JSON 数组。每项含相对数据根目录的 `file`、采集组 `group`、可选 `scene` 和 `boxes`。每个框为 `[类别, 左, 上, 右, 下]`，使用原 JPEG 的归一化坐标。核对所有类别后，无目标的整帧也应保留，使用空数组。确保同一场次使用相同组名。另留一批从未参加训练和选模的场次用于复测。

```powershell
$visionHome = if ($env:STAR_RAIL_VISION_HOME) { $env:STAR_RAIL_VISION_HOME } else { Join-Path $env:LOCALAPPDATA 'StarRailVision' }
$python = Join-Path $visionHome 'venv/Scripts/python.exe'
$root = Join-Path $visionHome 'data'
$ui = Join-Path $visionHome 'ui-lab/my-ui'
& $python vision/ui_signals.py snapshot .local/ui/dev.json --root $root --val validation-session --out "$ui/source"
& $python vision/ui_augment.py "$ui/source" --out "$ui/snapshot" --markers 112 --dialogs 32 --seed 47
& $python vision/train.py --data "$ui/snapshot/data.yaml" --weights "$visionHome/base/yolo11n.pt" --imgsz 896 --epochs 48 --batch 8 --workers 0 --device 0 --confidence 0.35 --output "$ui/run"
& $python vision/ui_signals.py evaluate .local/ui/audit.json --root $root --run "$ui/run" --device 0 --out "$ui/evaluation"
& $python vision/ui_signals.py pin --home "$visionHome" --run "$ui/run" --out .local/ui/model.json
node vision/replay-ui.mjs --frames .local/ui/audit.json --root "$root" --evaluation "$ui/evaluation" --model .local/ui/model.json
```

将会话占位符改成清单内真实组名。无 CUDA 时用 `--device cpu`。增强可选，仅对训练组做标记和弹窗合成，清单保留来源哈希。省略增强时直接训练 `source/data.yaml`。复测检查训练和验证快照、场次、整帧哈希及近重复缩略图。复测结果已用于调参的批次只能算回归。部分标注时，在每一行给出相同的 `review_classes` 数组，只汇报这些类别，不得将这批标注作为完整训练数据。

`pin` 只创建新指针，核对本地实验、11 类顺序与 SHA-256。只选用自己信任的本机训练产物。既有配置不会被替换。比较其他实验时用不同的指针文件并传入 `--model`。已装本机界面分类器时，回放可加 `--screen .local/vision/screen-model.bin`。若手工复核了数字，可在每帧提供 `amounts`，字段包括 `power`、`capacity`、`reserve`、`quote`、`runs`、`maximum`。整数表示画面实值，`null` 表示确认未出现，省略表示未审核。按[接入说明](../automation/README.md#通用界面检测)开启只读识别。

### 已有本地参数包

使用 `-Models` 安装后可跳过本节。只下载了[界面参数包](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.4.0/ui-yolo11n.npz)时，可离线创建新的本机指针。先把包放到本机 `.local/ui/` 下。若已有指针，给 `--out` 另选新文件并通过 `uiModelFile` 在单次会话中复测。导入不会改动任何开关。

```powershell
& $python vision/release_models.py import-ui .local/ui/ui-yolo11n.npz --out .local/ui/model.json
```

[校验清单与复现方式](../docs/models.md#本地界面参数包)。离线导入与安装器使用同一份校验值。

### 在日常采样后预标

启用 `captureTraining` 后，保留已核对且压缩过的整帧。采样键区分新的方向、键帽和弹窗，忽略坐标抖动与实际距离。复用正常归档的 `collect`，再为新会话生成待审核拼图。

```powershell
& $python vision/task.py collect --session $session
$cache = Join-Path $visionHome 'ui-lab/preview-cache'
$review = Join-Path $ui ("review-" + $session + "-" + [guid]::NewGuid().ToString('N'))
& $python vision/ui_signals.py suggest --root $root --run "$ui/run" --session $session --out $review --cache $cache --device 0
```

`$session` 使用本次采样会话名。先看 `preview-*.jpg` 和 `proposals.json` 的类别顺序，再查看候选整帧，核对漏检、误报及没有任何候选的负例。逐帧改正 `review.json` 的框并将已审核行设为 `reviewed: true`。含未核实行或图片已变化的清单会被拒绝。默认每批至多 60 帧，可用 `--limit` 调到 500。此步骤不改变运行中的模型，也不混入星琼图标训练集。

已安装发布权重时，可把 `--run "$ui/run"` 换成 `--pack "$visionHome/pretrained/v0.3.0/ui-yolo11n.npz"`。在其他应用占用显卡时可用 `--device cpu`。同一设备可反复指定同一个本地 `--cache` 目录，每次换一个全新的 `--out`，保留此前已审核文件。

缓存按模型校验值、输入尺寸、设备、类别、预测设置和 JPEG 内容区分。空检测也能复用。全部命中时仍检查权重并生成新拼图，跳过推理引擎初始化。缓存不带审核状态，损坏或不完整的条目会重新推理。实测 CPU 预标 58 帧，全量重算耗时 8.16 秒，命中 57 帧时 5.08 秒，全部命中时 0.85 秒，包含 Python 启动和输出拼图。三次的 118 个候选框文件校验值相同。

### 11 类回放结果

YOLO11n，输入 896，351 张训练原图加 144 张训练组合成图，31 张验证图。另有 213 张中英文回归图，未参与梯度训练，参与过规则调整与标注复核。按 IoU 0.5 一对一匹配。原模型统一阈值 0.35 时，菱形检出 8/11，额外 1 个，中央弹窗检出 4/4，额外 4 个。按类别调整阈值并核对颜色、布局后，追踪栏 23/23、菱形 11/11、交互条 34/34、弹窗 4/4、奖励浮层 25/25、红点 227/227，另有 1 个红点误报。副本报价框 28/28，次数条 17/17。另取 70 张不同页面复核 7 个类别，13 个标注中命中 11 个，遗漏同一张过渡帧的报价和次数条。两个批次分开报告。

同一批 213 张 JPEG 轮换运行三种配置，均开启同一个本机界面分类器，预热后每次只扫描一帧。每组有 23 次 `next: review`、58 次回图请求，界面类型保持一致。

| 配置 | 目标检测调用 | 整帧回图 | 复核 JPEG 总字节 | 中位耗时 | P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原流程 | 0 | 23 | 4,439,671 | 36.21 ms | 53.44 ms |
| 按需检测 | 94 | 9 | 2,980,031 | 41.15 ms | 76.04 ms |
| 强制检测 | 213 | 9 | 2,980,031 | 56.86 ms | 80.91 ms |

按需模式少回传 14 张整帧，复核字节减少 32.9%，扫描中位耗时增加 4.94 毫秒。回放未测到实际人工接管次数。上表为本机 GPU 和原始参数。另用可移植参数包复测，GPU、CPU 的识别结果和回图量一致，按需扫描中位耗时分别为 40.53 和 39.53 毫秒，P95 为 78.31 和 92.65 毫秒。仅 CPU 上独立测量检测器，中位数 26.29 毫秒，P95 为 35.72 毫秒。

数字复核中，后备 38/38、普通余额和上限 38/38、报价 28/28、次数和上限 17/17 读对。将这 38 张压缩图分别变换为 880×495、960×540、1280×720、1366×600、1024×768，居中补边后复测。后备 190/190、普通 182/190、报价 140/140、次数 80/85 读对，其余留空。15 张本地原生 1920×1080 历史图中核对了 12 组余额、8 个报价、6 个次数，未出现误读或漏读。这两组参与过小字采样调校，实际界面重排需要重新验证。

本地客户端另取同一金色追踪场景的实际压缩帧。在 880、960、1120、1200、1280、1600、1920 七种采集宽度下都读到金色追踪、7 个红点、零个蓝色目标。该次未操作画面，见[只读记录](../docs/lumine2-plan.md#本地客户端只读验证)。

### 早期三类离线实验

[`ui_review.py`](ui_review.py) 是独立的离线实验。可从已经压缩的完整截图中提出两类局部图，分别用于读体力和看清宽按钮上的内容。输出只含区域和文件名，标记为 `readOnly`。权重不自动接入游戏，数值、控件含义和是否授权交给后续识别与核验。

用首节创建的环境和自己的 JPEG 运行。标注清单是 JSON 数组。每张图提供 `file`（相对数据根目录）、`group`（采集场次）、可选 `scene` 和经人工核对的 `boxes`。每个框依次写类别、左、上、右、下，坐标按整帧宽高归一化。普通与后备体力必须成对，左边是 `reserve_counter`，右边是 `power_counter`。`action_pill` 包含下半屏宽而亮的填色按钮，排除任务卡小按钮、描边和暗色禁用项。空数组表示已审核的负样本。

```powershell
$ui = Join-Path $visionHome 'ui-lab/new-experiment'
$root = Join-Path $visionHome 'data'
& $python vision/ui_review.py snapshot .local/ui/dev.json --root $root --val validation-session --out "$ui/snapshot"
& $python vision/train.py --data "$ui/snapshot/data.yaml" --output "$ui/run" --weights "$visionHome/base/yolo11n.pt" --imgsz 512 --epochs 30 --batch 4 --confidence 0.35 --device cpu
& $python vision/ui_review.py evaluate --run "$ui/run" --root $root --test .local/ui/heldout.json --out "$ui/heldout" --crops
& $python vision/ui_review.py suggest --run "$ui/run" --image .local/native/preview.jpg --out "$ui/review-01"
```

`--val` 填开发清单里的实际组名，可多次传入。完整保留另一场采集作独立测试。每次输出到新目录。仅使用自己信任的本地训练记录与权重。评测检查文件哈希、类别顺序、开发快照，并拒绝与开发集完全重复或缩略图过于相似的测试帧。相同玩法仍可能有近似布局，应按设备、时间和页面分组看结果。

### 首轮结果

英文开发集去重后含 106 张训练图、49 张验证图。随后用 45 张留出图调试几何和亮度筛选，再以独立采集的 53 张简中本地客户端截图测试。置信度 0.35，IoU 0.5。

| 目标 | 原始检出 | 额外检测 | 筛选和扩边后完整覆盖 |
| --- | ---: | ---: | ---: |
| 后备与普通体力 | 30 / 30 | 0 | 15 / 15 对 |
| 宽按钮 | 31 / 31 | 14 | 31 / 31 |

原始框在 42 / 53 张图上完全匹配，误检主要来自实训卡。筛选后本批没有额外裁图。体力裁图的 JPEG 合计 53,261 字节，对应 15 张整帧共 2,204,769 字节。单线程 CPU 两次测试的热推理中位数约 29–30 毫秒，首次预测约 1.3 秒，均不含 Python 启动和权重加载。样本集中在同一客户端与布局。指标衡量区域覆盖，不衡量数字正确率或实际减少的接管次数。

三类权重只供旧实验复现，不能用作当前 11 类模型。对付费提示、登录异常和资源来源保留独立核验。

## 迁入已有人工标注

`vision/task.py seed` 会导入本机可选的 `.local/vision/annotations.json`。每条记录含 `session`、相对项目根目录的 `image` 和 `boxes`，每个框含 `class` 和归一化的 `xywh`。图片放在相应会话的凭证目录。新用户可直接从 `collect` 和审核开始。
