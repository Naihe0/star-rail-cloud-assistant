# 本地视觉模型训练

本工具采集压缩画面、审核标注、训练 YOLO11n，并按会话验证检测效果。所有截图、标注、训练权重和报告都保存在本机。游戏脚本可以单独使用，接入采样时再安装训练环境。

## 首次设置

Windows 需要 Python 3.12。在项目根目录运行。下面使用 CPU；有兼容 CUDA 12.8 的 NVIDIA 显卡时可去掉 `-Cpu`。

```powershell
$python = .\vision\setup.ps1 -Cpu | Select-Object -Last 1
& $python vision/task.py status
```

默认数据目录是 Windows 的 `%LOCALAPPDATA%/StarRailVision`。自定义时先设置环境变量 `STAR_RAIL_VISION_HOME` 为绝对路径，安装器、Node 采样器和 Python 命令都会使用它。如果 CUA 会话没有环境变量，创建采样器时显式传入相同的 `home`。Linux 和 macOS 的脚本默认使用 `~/StarRailVision`；可在自己的 Python 环境安装 Pillow 以采集和测试，训练还需要适合设备的 PyTorch 和 `vision/requirements.txt`。

Windows 安装器下载并校验官方初始权重。已安装的环境可离线训练和验证。[PyTorch 安装](https://pytorch.org/get-started/locally/) · [YOLO 官方初始权重](https://github.com/ultralytics/assets/releases/tag/v8.3.0)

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

### 数据与验证约定

- 当前类别是物品「星琼」的图标，框住图标本身。检查整张图，包括余额栏、列表和奖励弹窗。星形评分、古老梦华、数量文字单独出现时均不算星琼图标。金额识别属于另一项任务。
- 导入时纠正方向、缩放至最长边不超过 1600 像素、剥离元数据并按内容去重。审核状态独立存储。待审样本不参与训练和验证。
- 按完整会话留出，跨组的相同或检测出的近重复图会出现在快照的 `manifest.json` 排除记录中。固定会话用于跨实验对照。如果要判断对全新版本或分辨率的泛化，用新的未参与挑选权重的会话另做测试。
- `classes.txt` 是本实验的类别表，数据库会固定它。增加交互提示或任务标记时，建立新数据目录并按新类别审核，避免把旧图中遗漏的新类别误作负例。
- 每次实验的 `validation_report.json` 记录单类 AP50、固定置信度的精确率与召回率、样本支持数、环境和校验和。`image_results.json` 保存逐图结果，`review/` 优先列出误差最多的截图，绿框为人工标注，橙框为模型预测。`last-completed.json` 指向最近一次完成的实验。检查点位于 `runs/<实验>/weights/best.pt`。

### 画幅与分辨率

导入时保留传入图片的全部内容和长宽比。局部截图只包含当时截下的区域。默认训练与项目复评使用 768 像素输入，复评时等比缩放后补边。项目训练还使用小幅缩放、平移和颜色变化。

游戏分辨率、窗口比例或 UI 缩放首次变化时，保留新设置下的完整奖励页、周积分列表和一张无星琼的相似界面。用可区分真实设置的状态键留样。要验证对新设备的适应效果，把该设置的实机画面保留为单独的测试会话，先评价现有权重再将其他会话用于训练。

对现有本地权重单独复评，可运行以下命令，把占位符替换为实际路径。输出目录应为新路径。

```powershell
& $python vision/train.py --evaluate-only --weights <检查点.pt> --data <快照/data.yaml> --imgsz 768 --output <新结果目录>
& $python -m unittest discover -s vision
node --test vision/capture.test.mjs
```

## 迁入已有人工标注

`vision/task.py seed` 会导入本机可选的 `.local/vision/annotations.json`。每条记录含 `session`、相对项目根目录的 `image` 和 `boxes`，每个框含 `class` 和归一化的 `xywh`。图片放在相应会话的凭证目录。新用户可直接从 `collect` 和审核开始。
