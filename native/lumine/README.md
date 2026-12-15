# 本地客户端的 Lumine 2 导航实验

本模块只在 Windows 本地分身中使用。稳定流程直接调用原有脚本。卡住时，先用规则和 YOLO 核对目标，再决定是否值得启动模型。对照回放显示模型经常等待或给出不符合目标的方向，建议长会话按需使用只读模式。浏览器会话没有此导航接口。

## 准备

先按[视觉环境](../../vision/README.md#首次设置)安装本地 Python 3.12 环境，并按[通用界面检测](../../vision/README.md#通用界面区域检测)选定界面模型。Lumine 2 使用独立环境，依赖与工具链见[上游 Windows 安装说明](https://github.com/LumineResearch/Lumine2/blob/main/server/docs/INSTALL.md#native-windows)。这里选用适合简中客户端的[标准版](https://huggingface.co/LumineResearch/Lumine2)。[版本清单](model.json)固定上游提交、模型修订、各文件大小和 SHA-256。下载约 19.3 GB，另需上游 Windows 环境和缓存空间。

```powershell
# 首次安装才需要 -Install。已有环境的只读检查使用第二行。
.\native\lumine\setup.ps1 -Install
.\native\lumine\setup.ps1
```

根目录由 `STAR_RAIL_VISION_HOME` 决定，默认在 `%LOCALAPPDATA%\StarRailVision\lumine2`。安装时只检出上游 server 目录。推理前复核提交、源码与模型文件，使用独立 Windows 虚拟环境运行。此适配器要求 CUDA 计算能力至少 8.9，启动时检查可用显存至少 14 GiB。进程通过标准输入输出串行收发，采用[上游推理引擎](https://github.com/LumineResearch/Lumine2/blob/main/server/docs/API.md)的无状态即时动作模式，不监听端口。推理时关闭在线模型查询。每次只传入当前压缩游戏帧、内置目标和可选的整百分比位置，丢弃其他生成内容。

## 模式和授权

将 [配置示例](../../config/native-features.example.json) 的内容写入本机 `.local/native/features.json`。已有文件时合并设置，保留其他本机选项。

```json
{
  "uiObjectAssist": true,
  "lumineMode": "shadow"
}
```

- `off` 是初始值。设置 `shadow` 仅创建按需加载的接口。日常流程不会预热模型。
- `shadow` 复查建议、记录耗时，永远不发动作。[预览复核命令](../README.md#只读检查与导航建议)只支持这一档。
- `assist` 只能由持有当前画面核验回调的宿主显式传给 `openNativeSession`，个人配置不能打开它。还需当次 `allowMovement: true` 和明确授权。真实游戏的转向尚未标定，不能仅凭测试窗的光标位移开启转向。
- 模型不可用、验证失败或无法可靠跟上时，交还现有工作流、Agent 或用户。禁止由模型点击、按 F、确认选择、购买、消耗资源、启动主线或操作浏览器。

## 宿主调用

先用可靠的 `verify(info, jpeg)` 确认当前账号、周期、画面与授权。每帧除原有核验字段外，需返回 `navigation`，包含可核实的 `kind`、`sceneId`、`freeRoam`、`reversible`、`costFree`。后三项都为真才可继续。不要固定返回通过。可选的 `distance` 应来自同一目标的本帧读数。非宇宙场景的 F 提示只有在宿主核对对象并返回 `promptVerified: true` 时才报告就绪。

```js
import { openNativeSession } from './native/client.mjs'
const { game, tab, navigation } = await openNativeSession({
  verify, nativeResize: true, uiObjectAssist: true, lumineMode: 'shadow'
})
try {
  const ready = await navigation.prepare()
  if (ready.status === 'ready') {
    const result = await navigation.run({ sessionId, cycleId, sceneId, kind, goal, signal })
    // 查看 result.mode、result.reason、result.stats。建议只供定位。
  }
} finally {
  tab.stop()
  await navigation.close()
  await game.closeUiDetector()
  await game.closeDuDetector()
}
```

| 已核实目标 | 允许提出的动作 |
| --- | --- |
| `adventure` 或 `activity` 的 `approach` | 蓝色任务栏及唯一高置信菱形，同时独立确认处于自由场景。只允许向近中线的目标短按 W |
| 同类场景的 `align` | 已验证转向语义且传入 `turnVerified: true` 时，允许水平相对位移，绝对值上限 120。方向须与目标一致 |
| `universe` 的 `landmark` | 独立核对宇宙 HUD、唯一门目标和门的几何特征，禁止据红点或 F 键推断门。任意门提示已核实后停止，交互归原工作流 |

动作按 33 毫秒为单位，单次行走上限 198 毫秒。模型只能提出一个连续动作，混合操作整批拒绝。建议后读取另一张新画面，核对目标、窗口尺寸和场景。最初观察至执行前最多 1250 毫秒，最后一帧最多 450 毫秒。只发送一次，松开后再看反馈。输入确认丢失、场景变化、计时不足或反馈不明均不重发。相同卡点复用同一导航器和场景编号。最多三次尝试或连续两次无改进，等待、拒绝和方向冲突也占辅助尝试额度。只读对照不消耗移动额度。

`mode: 'done'` 仅表示看到了经核实的交互提示。遇到 `agent` 时依据新证据接管。遇到 `user` 时本地适配器会暂停，用户明确交回后调用 `navigation.resume({userContinued:true})` 并重新核验。旧场景预算不会重置。宿主也可立即调用 `navigation.pause()` 取消尚未发出的建议。登录异常直接锁停，结束本次会话。不要重新创建导航器来延长同一卡点的尝试。

有时限时必须传入 `timing`。用实测的整段闭环毫秒数组 `feedbackMs`、反应窗口 `windowMs`、剩余时间 `remainingMs` 和剩余步骤 `steps`。至少 20 个可比较的样本，取 P95 加采样与抖动余量。连续操作另需 `continuous: true`、至少 20 个 `frameGapsMs` 及间隔上限 `periodMs`。冷启动、样本不足或超时直接交还用户。这里没有验证需要连续实时操作的小游戏。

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

需要验证真实的子会话传输时，先按[分身回放](../README.md)创建无游戏的测试窗。清单前两帧为同一扇门的不同新画面，依次设 `next` 为 `frame` 和 `walk`，第二项另设 `key` 为 `W`。第三帧用同尺寸的门提示，设 `next` 为 `end`。运行 `node native/replay-navigation.mjs --shadow` 只读，省略 `--shadow` 时也只允许回放测试窗接收一次短移动。

测传输时间可按相同格式串联多组三帧样本。除最后一张外，各组第三帧设为 `frame`。用 `--trials 20` 测 20 组，最多 33 组。每组都要核实三次观察和一次按键，等待、冲突或反馈失败就结束测试，不补发。每次重新准备序列，结束后按分身文档关闭。实际结果及限制见[测试记录](../../docs/lumine2-plan.md#当前验收记录)。
