# 实机接入

## 连接到已经打开的游戏标签页

1. 在项目根目录运行 `node setup.mjs`。已初始化的检出用 `node setup.mjs --entry` 查看导入语句，运行目录可以含空格或非 ASCII 字符。
2. 在能操作浏览器的 Agent 中选中用户指定的云游戏标签页。Codex 的 CUA 工具首次调用按其文档执行。如果当次没有给出 tab ID，先单独调用 `await cua.getState()`，再用列表中的真实浏览器和 ID 取得 tab。可从 `.local/profile.json` 的 `browserProfile` 辅助选定浏览器。每个会话重新绑定。
3. 把设置程序打印的 `openGameSession` 导入语句放进**绑定了该标签的同一个会话**。以下用 `gameTab` 表示游戏标签适配器。日常点击需要 `click([x, y])`、`getAXState({emit:false})`。如果宿主使用其他方法名，在绑定时适配。房内导航还会用带时长的按键输入，参考 [drive-universe-room.mjs](drive-universe-room.mjs)。

```js
const game = await openGameSession(gameTab);
const step = game.start({ flow: 'daily', sessionId, cycleId, plan: {} });
```

`sessionId` 是本次确认的账号别名，`cycleId` 来自当前游戏周期。在归档时区跨日和游戏刷新之间有时间差时，以游戏画面为准。首次核对每日使用空计划即可；当次允许刷本时，在 `plan.stageIds` 写入已获准的关卡与难度 ID，`plan.teamPresetId` 写入已核实的队伍。本机 `preferredStageKinds` 只参与排序。指定单批测试可加 `maxRunsPerBatch: 1, maxPowerPerBatch: 40, stopAfterBatch: true`。

## 向工作流提供一帧

每日实训页可传整幅游戏 JPEG，脚本会读活跃度、五档和完整可见的任务卡，点击可领控件。以下变量都来自当次观察器。示例中 `width`、`height` 是游戏标签的点击坐标范围，`capturedAt` 在取得原图时记录，`auth`、`blocker` 表示核实后的登录和遮挡状态。代码要求观察器独立提供账号别名和周期，以便和任务授权比对。

```js
const result = await step({
  jpeg: fullGameJpeg,
  observation: {
    sessionId: observedAccount, cycleId: observedCycle,
    capturedAt, width, height, coordinateSpace: 'tab-click', auth, blocker,
  },
  daily: { supplyStatus }, // 本周期已核实的状态，未知时可省略
});
nodeRepl.write(result);
```

在实训页之外，从当前画面读取可见动作、条件和按钮位置。在派遣界面，看到可领取的项和统一领取按钮时，可按下面的方式执行。

```js
const action = 'daily.collectAssignments';
const result = await step({
  screen: 'daily.assignments', jpeg: fullGameJpeg,
  daily: { readyCount, visibleActions: [action] },
  observation: {
    sessionId: observedAccount, cycleId: observedCycle, capturedAt, width, height,
    coordinateSpace: 'tab-click', auth, blocker,
    screenVerified: true, stateKey: JSON.stringify(['assignments', readyCount]),
  },
  controls: [{ action, at, capture, enabled: true }],
});
```

`at` 是当前分析图上的整数像素。压缩了整图时，`capture` 写作 `{width: jpegWidth, height: jpegHeight, left: 0, top: 0, sourceWidth: width, sourceHeight: height}`。裁剪区域还要填写原图起点与原区域大小。实训自动识别需要完整视口、与点击坐标对应的宽高比，并保留游戏黑边。输入后采集新帧；过期帧和重复点击由驱动拦截。角色锁鼠时先按 Esc 打开手机菜单，再绑定指南控件。

| 结果 | 接下来做什么 |
| --- | --- |
| `action` | 此步已执行（包括等待）；用新图核实结果并交给原来的 `step`。 |
| `agent` | 读 `reason`，从当前界面处理选择、遮挡、未知报价或超时；以核实后的原任务范围 `game.start(...)` 续接。 |
| `done` | 核对本轮目标和到账回执，再处理下一项。 |
| `stop` | 登录失效、验证码或异地登录，立即停止整项游戏操作。 |

免费列车补给需要当前页的 `supplyStatus: 'claimable'`、`freeClaim: true` 和核实的 `rewardJade: 90`。实训页每领一张卡就重新定位，封顶后的卡顶仍能显示任务是否完成。任务、关卡、队伍或报价不清时由 Agent 核实。参见三个工作流开头的输入字段说明。[每日](daily.mjs) · [宇宙](universe.mjs) · [货币战争](currency.mjs)

## 差分宇宙、饰品与货币战争

从 `game.start({ flow: 'universe', sessionId, cycleId, plan })` 或 `flow: 'currency'` 开始。宇宙的归一化画面放在 `view`，货币战争的字段放在帧顶层。只有自动观察器能提供全部必需字段时，才使用 [runWorkflow](workflow.mjs) 连续执行。

房内导航需要每次返回新 `{jpeg, capturedAt, auth, blocker}` 的观察器。以下 `sessionUrl` 是设置程序打印的入口文件 URL；相对该入口导入其他模块。

```js
const { driveUniverseRoom } = await import(new URL('./automation/drive-universe-room.mjs', sessionUrl));
const walk = await driveUniverseRoom({
  tab: gameTab, observe: observeGameFrame, record: game.record,
  goal: 'wealthMachine', roomKey: 'wealth-blue-arcade',
});
nodeRepl.write({ mode: walk.mode, reason: walk.reason, ui: walk.view?.uiKind });
```

| 画面与目标 | 调用方式与交接点 |
| --- | --- |
| 奖励／事件域 | `event` 寻找已确认的事件目标，`goldEvent` 寻找体育馆右侧金框。`door` 寻找通往下一域的任意门。 |
| 财富域 | `wealthChest` 打开中央宝箱；`wealthMachine` 到蓝色游乐机的报价页交回。关闭报价后用 `wealthDoor` 绕开机台，到后方任意门。 |
| 普通敌群 | [runCombatEncounter](universe-encounter.mjs) 核实房型、角色、秘技点和 Summon。如果转入祝福、战斗、升级或首领域，交由 Agent 接手。 |
| 饰品提取 | `universe` 的 `planar_extract` 核对关卡、难度、队伍、次数和普通开拓力。结算后从新画面确认已退出。 |
| 货币战争 | 先确定周积分、段位或赛季目标。策略、上阵与商店选择交回 Agent；可用 [deployFromBench](currency-deploy.mjs) 分段拖动，完毕后重新核对上阵人数。 |

房间导航在两张新帧中确认同名 F 提示，并等角色停稳再交互。若 `missing-target`、被遮挡或房型不匹配，检查实际位置。进入事件选项、花费、路牌、面具升级或奇迹选择页后，用可见候选、当局资源和版本作决定。[玩法选项比较](game-choices.mjs) · [资料检索](content/README.md)

识别英文饰品结算页可创建 `const observe = buildPlanarResultObserver()`。内置模板可直接使用，`observe(rgba)` 匹配时返回当帧 Exit 坐标。[饰品结算识别器](planar-result.mjs)

## 回放、采样与开发

从项目根目录运行，无需打开游戏。

```sh
node --test "automation/*.test.mjs" "vision/*.test.mjs" "tests/*.test.mjs"
node automation/replay.mjs automation/sample-daily.json
node automation/content/query.mjs --overview
node automation/replay-training-page.mjs --help
```

实机凭证保存至 `.local/receipts/<会话>/`。设 `captureTraining: true` 后，`game.record` 会复用观察器已取得的整幅 JPEG；需要自定义训练路径时可传 `openGameSession(gameTab, { trainingHome })`。同一会话、同一画面状态复用状态键，变动的列表、档位和到账弹窗分别记录。复核与离线训练见[视觉训练说明](../vision/README.md)。
