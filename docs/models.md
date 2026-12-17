# v0.4.0 可选检测模型

三款检测器使用 Ultralytics YOLO11n。v0.4.0 沿用 v0.3.0 的参数包、校验值和缓存目录。已安装的用户无需重复下载。运行游戏默认只需 Node.js 和能控制已授权游戏标签页的 Agent。需要视觉辅助时再按[安装说明](../vision/README.md#首次设置)下载。界面分类器依赖逐张截图的训练特征，仅供本机训练使用。

| [发布附件](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.4.0) | 作用 | SHA-256 |
| --- | --- | --- |
| [`ui-yolo11n.npz`](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.4.0/ui-yolo11n.npz) | 11 类界面区域、交互提示与开拓力设置 | `8deeb0b4f7c87b6aa82744dea36cb361bd0086da2c3be9ccd56e7242b52e3d1b` |
| [`du-yolo11n.npz`](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.4.0/du-yolo11n.npz) | 差分宇宙导航候选框 | `23265645c6fec991f7b4230122501d90f5b2c2045b1bf4d8dae9a0483d9d5f06` |
| [`jade-yolo11n.npz`](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.4.0/jade-yolo11n.npz) | 离线预筛星琼图标 | `86afd2464574714825a7e23efbff793d9da5f74a774138cc2037d42b870053c6` |

[安装器](../vision/release_models.py)在下载和推理前核验文件。手动下载时可对照 [SHA256SUMS.txt](https://github.com/Naihe0/star-rail-cloud-assistant/releases/download/v0.4.0/SHA256SUMS.txt)。模型存放在训练根目录的 `pretrained/v0.3.0/`，每个文件只含 499 个数值数组，加载时禁用 pickle。原始检查点、训练日志、个人截图和逐图特征均不在发布附件内。校验失败时先确认版本和下载是否完整，勿关闭校验。重新安装保留已有的模型选择与开关。

## 验证结果与适用范围

下表使用差分宇宙和星琼图标的英文画面验证集。界面模型的中英文测试见 [11 类回放结果](../vision/README.md#11-类回放结果)。差分宇宙使用 158 张训练图、46 张验证图。星琼图标使用 249 张训练图、18 张验证图。按 IoU 0.50 匹配，置信度阈值分别为 0.20 和 0.25。验证集参与了模型选择。新赛季、其他语言或画幅的表现需另测。

| 类别 | 命中 / 标注 | 误报 | 召回率 |
| --- | ---: | ---: | ---: |
| 门 | 34 / 35 | 6 | 97.1% |
| 敌人 | 3 / 9 | 3 | 33.3% |
| 宝箱 | 9 / 14 | 1 | 64.3% |
| 交互实体 | 23 / 38 | 7 | 60.5% |
| 星琼图标 | 15 / 16 | 0 | 93.8% |

导出时逐层核对了模型参数。将两款模型的输出阈值统一降至 0.05 后，在上述 64 张验证图上复查，导出前后的 190 个候选框、分数、类别逐项相同。

导航仍要用新画面确认门已开启、目标可交互或已接敌。敌人样本少，漏检较多，接敌继续依赖现有规则和 Agent。星琼模型只用于筛图，实际到账须看游戏回执。离线检测指标不能用作实机自动过关率。

## 训练与导出

原始架构和初始参数来自 [Ultralytics YOLO11n](https://github.com/ultralytics/assets/releases/tag/v8.3.0)。差分宇宙与星琼图标模型于 2026 年 12 月分别微调并导出，使用 Python 3.12、PyTorch 2.9.1 和 Ultralytics 8.4.225。训练配置在 [train.py](../vision/train.py)，两次实验均用 AdamW、初始学习率 0.001、随机种子 17 和 0 个数据加载进程。差分宇宙输入 832，批量 16，训练 78 轮。星琼输入 768，批量 2，训练 45 轮。

使用自己的标注按[训练说明](../vision/README.md)准备数据。对自己信任的本机实验，可使用以下命令导出参数。传入的实验目录须包含 `weights/best.pt` 和 `validation_report.json`。替换示例路径即可。导出不会改动发布清单或上传文件。

```sh
python vision/release_models.py export du path/to/du/run path/to/export
python vision/release_models.py export jade path/to/jade/run path/to/export
```

## 本地界面参数包

从 v0.3.0 起，安装器一并下载 11 类界面检测器，默认保留 `uiObjectAssist` 的设置。也可[离线导入](../vision/README.md#已有本地参数包)。[校验值](../vision/release_models.py)固定为 `8deeb0b4f7c87b6aa82744dea36cb361bd0086da2c3be9ccd56e7242b52e3d1b`。参数包 5,391,192 字节，内含 418 个 float16 数组和 81 个 int64 数组。导出时仅保留网络参数，加载时禁用 pickle。

已有匹配的本地实验时可导出并与原始权重对照。复评使用同一份原始训练报告、开发集和审核清单。下列命令需要先按[通用界面区域检测](../vision/README.md#通用界面区域检测)设置变量。其他权重会产生不同哈希，仍可用本机 `pin` 选定原实验。

```powershell
& $python vision/release_models.py export ui "$ui/run" "$ui/pack"
& $python vision/ui_signals.py evaluate .local/ui/audit.json --root $root --run "$ui/run" --pack "$ui/pack/ui-yolo11n.npz" --out "$ui/pack-evaluation" --device 0
Get-FileHash "$ui/evaluation/predictions.json", "$ui/pack-evaluation/predictions.json"
```

在 213 张回归图上，原始权重与参数包的逐框预测文件哈希相同。使用同一版本的 Node.js 工作流复查，候选、金额、局部图总字节和请求数一致。加载开销及推理时间与运行环境有关。该参数包沿用项目可选 YOLO 模型的分发许可。

## 许可与源码

项目原创代码继续按 [MIT](../LICENSE) 提供。可选的三款微调模型按 [GNU AGPL-3.0](AGPL-3.0.txt) 发布。包含 Ultralytics 与这些模型的组合版本按 AGPL-3.0 提供，独立使用本项目的 MIT 源码仍可沿用 MIT。分发组合版本或通过网络提供修改后的程序时，请遵守适用的源代码提供等义务。[Ultralytics 许可说明](https://www.ultralytics.com/license)

对应的[完整项目源码与配置](https://github.com/Naihe0/star-rail-cloud-assistant/tree/v0.4.0)、[训练与推理脚本](../vision)、[上游 Ultralytics 8.4.225 源码](https://github.com/ultralytics/ultralytics/tree/v8.4.225)及上述参数文件均公开提供。上游库使用原版，游戏名称、素材和第三方数据的权利保留给各自权利人。
