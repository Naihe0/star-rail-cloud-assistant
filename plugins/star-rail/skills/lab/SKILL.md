---
name: lab
description: 星轨助手的本机视觉模型、游戏资料查询、压缩采样、样本审核、界面分类、三类 YOLO 的训练与验证、离线回放及故障诊断。
---

先按[首次设置](../setup/SKILL.md)核对本机路径、模型和运行环境。用 rail_library 检索中英文名称或编号，detail=true 查详情。历史版本记录与本期规则分别核实。资料保留在设备上。

- 仅用户明确选择时用 rail_behavior 设置 captureTraining。默认关闭。开启后只采集工作流压缩帧，禁止采集登录信息和验证码。敏感页面、对照测速和禁用采样的实测传 captureTraining:false。会话名称使用 YYYY-MM-DD 或附加小写英文、数字、横线、下划线。当前插件提供 `node cli.mjs suite` 返回的 root，在下列所有流程里使用这个目录和同一台设备的 StarRailVision 环境。
- 数据状态、归档、离线预标、训练和最近实验核验分别用 rail_lab 的 status、collect、triage、train、validate，或同步执行 `node cli.mjs lab <操作> [会话]`。耗时操作通过 rail_overview.operation 验收。星琼图标模型只供离线复核，绝不用于游戏输入。已有实验先校验权重和独立验证报告。训练显式委托后才开始，训练和部署分开。
- 使用 root/vision/README.md 的完整管线。先检查压缩拼图，抽查漏检和误检，用 review.py 审核。仅使用人工已核验标签和独立验证会话。界面分类用 screens.py、export_screen.py，界面与差分宇宙检测采用 ui_review.py、ui_signals.py、du_dataset.py、du_check.py。训练后报告验证集数量、准确率、召回和误差，不替换实机配置。
- 离线回放用 root/vision/replay-assist.mjs、replay-ui.mjs 或 root/native/lumine 中的 replay 工具。原生 Instant 仅用于离线对照。把回放和实机接管次数分别报告。
- 只在本人授权范围内操作数据。禁止上传私有模型、特征、会话、截图、个人配置或凭据。
