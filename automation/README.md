# 实机接入

本地 Windows 客户端先看[子会话启动、预览和收尾](../native/README.md)。本页的工作流同时供两种入口调用。浏览器使用标签页坐标，本地使用子会话游戏客户区坐标，识别用的 JPEG 可以更小。

## 连接到已经打开的游戏标签页

1. 在项目根目录运行 `node setup.mjs`。已初始化的检出用 `node setup.mjs --entry` 查看导入语句，运行目录可以含空格或非 ASCII 字符。
2. 在能操作浏览器的 Agent 中选中用户指定的云游戏标签页。Codex 的 CUA 工具首次调用按其文档执行。如果当次没有给出 tab ID，先单独调用 `await cua.getState()`，再用列表中的真实浏览器和 ID 取得 tab。可从 `.local/profile.json` 的 `browserProfile` 辅助选定浏览器。每个会话重新绑定。
3. 把设置程序打印的 `openGameSession` 导入语句放进**绑定了该标签的同一个会话**。以下用 `gameTab` 表示游戏标签适配器。日常点击需要 `click([x, y])`、`getAXState({emit:false})`。如果宿主使用其他方法名，在绑定时适配。房内导航还会用带时长的按键输入，参考 [drive-universe-room.mjs](drive-universe-room.mjs)。

```js
const game = await openGameSession(gameTab);
const step = game.start({ flow: 'daily', sessionId, cycleId, plan: {} });
```

`sessionId` 是本次确认的账号别名，`cycleId` 来自当前游戏周期。在归档时区跨日和游戏刷新之间有时间差时，以游戏画面为准。首次核对每日使用空计划即可；当次允许刷本时，在 `plan.stageIds` 写入已获准的关卡与难度 ID，`plan.teamPresetId` 写入已核实的队伍。本机 `preferredStageKinds` 只参与排序。指定单批测试可加 `maxRunsPerBatch: 1, maxPowerPerBatch: 40, stopAfterBatch: true`。

## 连续领奖与战斗观察

英文界面的免费补给、每日实训与派遣可连续处理。先在当前标签核实账号、刷新周期、登录状态和遮挡。宿主提供 `verifyCurrentTab(state, capturedAt)`，每帧依据本次浏览器状态和已核实的会话返回 `{ sessionId, cycleId, auth, blocker }`。账号、周期或遮挡存疑时返回未知状态。发生登录失效、验证码或异地登录时，分别返回 `auth` 值 `expired`、`captcha` 或 `remoteLogin`。不要把核验函数写成恒定的成功值。

下例适用于提供 `getAXStateAndScreenshot({emit:false, disableDiffing:true})` 的标签页。返回值应含 `state` 和整幅 JPEG 字节 `screenshot`。默认截图像素与点击区域一一对应。缩放宿主由核验函数同时提供实际点击区的 `width` 和 `height`。其他宿主也可自建 `observe({preferredWidth})`，返回下节格式的 `{jpeg, observation}`，每次从标签重新截图。

```js
const observe = game.createObserver(verifyCurrentTab);
const { mkdir, writeFile } = await import('node:fs/promises');
const archive = new URL('./.local/receipts/' + archiveDate + '/', sessionUrl); // 本机归档日期 YYYY-MM-DD
await mkdir(archive, { recursive: true });
const daily = await game.runDailyClaims({
  sessionId, cycleId, observe,
  allowSupply: true, checkAssignments: true, // 按当次授权打开，默认均关闭
  supplyStatus, // 已核对时用 'claimed' 或 'notEntitled'，未知时省略
  async onReceipt({ source, jade, capturedAt }, jpeg) {
    const name = [source, jade ?? 'items', capturedAt].join('-') + '.jpg';
    await writeFile(new URL(name, archive), jpeg, { flag: 'wx' });
  },
});
nodeRepl.write(daily);
```

- 从实训页、待领补给或派遣页接入。脚本逐次读取任务卡、五档和回执，只给本段已发出的领取动作记账。补给核清后从主界面进入实训时，把本周期已核实的 `daily.supplyStatus` 传给下一段。金额取自 `receipts`，预计档位总额只用于交叉核对。派遣核验四个物品图标，允许换序，`jade` 为 `null`。
- 读数模糊时先复核同帧的数字边缘，再用另一宽度重新截图。单段最多观察 56 帧，输入后等待变化最多 10 秒。遇到陌生回执、金额冲突、体力消耗或队伍选择时，从 `reason` 和当前新画面接手。核实补给后再判断每日是否完成。
- 需要查看一张已压缩整图时，可用 `await game.inspect(jpeg, {scope: 'daily'})`。也支持 `'battle'` 和默认的 `'all'`。此接口仅返回识别结果，不检查账号或执行输入。

副本、差分宇宙或货币战争进入自动战斗后，复用同一个观察器。下面这段只观察画面。默认间隔 1.5 秒，技能动画短暂遮住控件时最多快速复查三次。结果中的 `view` 可标明自动战斗后的遗器胜利、饰品结算、货币战争准备或胜利页。观察超时、未知画面和已识别的结算均交回 Agent。继续操作前在新帧绑定该工作流的控件。

```js
const battle = await game.watchBattle({ sessionId, cycleId, observe, timeoutMs: 120_000 });
nodeRepl.write(battle);
```

同一会话一次执行一段。遇到 `stop` 立即结束，后续调用保留停止状态。截图的有效期从请求发起时计算，点击前请求的画面不能作为下一次点击的依据。

## 战后续接

当前委托已允许结束副本时，沿用开战时核实的关卡、计划和账号信息。下例中的 `family` 取 `relic`、`ornament` 或 `calyx`。传入本次已授权的 `plan.stageIds` 和当前 `selectedStageId`。

```js
const result = await game.runBattleResume({
  sessionId, cycleId, observe, family, selectedStageId, plan, timeoutMs: 120000,
  onReceipt: async ({ family, capturedAt }, jpeg) => {
    await writeFile(new URL(family + '-' + capturedAt + '.jpg', archive), jpeg, { flag: 'wx' });
  },
});
nodeRepl.write([result.mode, result.next, result.actions, result.stats]);
```

脚本连续核验两帧胜利界面，最多执行一次退出并等待新页面。已执行时先检查 `actions`，旧画面滞留时不要重复点。回执仅证明已看到胜利页，物品实领与体力余额另按界面确认。脚本不会选择再战或补充资源。

货币战争改传 `family: 'currency'` 和 `currency: {version, season, runMode, goal, finalNode: false, pendingChoice: false}`。最后两项须从当前节点确认。仅在普通节点继续，遇到投资页返回 `mode: 'agent'` 和 `next: 'choice'`。可同时传入下节的 `strategy` 读取建议。

## 本地辅助识别

按[导出与回放说明](../vision/README.md#辅助识别与回放)准备本机推理包，在 `.local/profile.json` 开启 `screenAssist`。也可以在 `openGameSession(tab, { screenAssist: true, screenModelFile })` 指定本地路径。每个会话只加载一次。`game.screenModel.status` 为 `ready` 时可用，`off` 或 `unavailable` 时继续运行原规则。已加载的会话可以在某次调用传 `screenAssist: false`。采样开关 `captureTraining` 与它相互独立。

1. `inspect`、`scan` 先读原图。规则无法识别且目标范围允许时，本地分类器可建议实训、场景、地图或任务页。脚本缩小同一帧并用原规则复查，类别、目标和范围都吻合才返回带 `view.assist.readOnly` 的结果。它没有可执行坐标。实训页的 `cardsComplete` 单独检查。
2. `runDailyClaims` 仅在没有待核验操作且宿主确认画面时保留建议。原来两种尺寸都未认出实训页时，才尝试建议尺寸的新截图，控件由驱动重新绑定。`watchBattle` 和 `runBattleResume` 在已确认自动战斗、连续看不清且模型仍提示战斗时，最多增加一次观察。普通副本退出后可用模型协助定位返回页。胜负、退出按钮、选择和金额都要由原流程核实。
3. 仍未确认时查看 `next`、`reason` 和复核图。调用过模型时，`stats.assist` 分别记录推理次数 `calls`、高分建议数 `suggestions`、规则复核命中数 `confirmed`、推理异常数 `errors` 和额外战斗观察数 `extraPolls`（发生时才有）。没有该字段时按零处理。

观察器和工作流使用同一份未缩放的 JPEG 时，脚本可复用本次观察已解码的像素。此优化与模型开关独立。复用前先核验会话、时效和原图字节，每帧限一次。缩放后重新编码的 JPEG 仍按最终文件解码。

### 通用界面检测

按[训练与选定说明](../vision/README.md#通用界面区域检测)准备好模型。共享配置 `uiObjectAssist` 默认关闭。只给 Windows 分身启用时，在 `.local/native/features.json` 设置，保留浏览器配置。会话按需加载，长会话建议在取帧前预热。

```js
try {
  const status = await game.prepareUiDetector()
  const result = await game.scan({ sessionId, cycleId, observe, scope: 'story', onReview })
  const evidence = result.view?.ui
  // status.status、result.stats.ui 和 evidence 仅用于本帧复核。
} finally {
  await game.closeUiDetector()
}
```

已启用的会话默认只在最后一张已核实的未匹配画面、场景、任务、交互或副本设置页检测。传 `uiObjectAssist: false` 跳过本次检测，传 `true` 强制检查已知页，适合对照测试。传 `reviewUi: true` 可额外查看已认识的场景或交互局部图。检测器不可用时保留规则。直接复核已获准的压缩图可用 `await game.inspectUiObjects(jpeg)`。

| 本帧信息 | 用法 |
| --- | --- |
| `view.ui.covered` | 弹窗会遮住后台候选，先核对弹窗。没有识别到遮挡也要检查真实画面 |
| `trackerTone`、`markerCount`、`objects` | 查看任务栏颜色、菱形位置、`direction` 和可读的 `meters`。距离模糊时返回 `null`。标记丢失时先换视角或复核快捷导航 |
| `hasKey`、`notice_dot` | 键位和红点仅提示复核区域，目标名称、可操作性和奖励另查 |
| `amounts` | `reserve.value`、`power.value`、`power.capacity`、`quote.value`、`runs.value` 和 `runs.maximum` 均可缺失。缺失表示未读清，不能当成零。相似度不代表正确概率 |

所有 `box` 均以压缩整帧归一化，`region` 是该 JPEG 的像素区域。不得作为点击坐标或用来补全 `daily` 授权。界面模型只辅助定位，未确认的页面仍会请求复核。`stats.ui.calls` 统计成功推理次数，`stats.reviews` 统计实际回传压缩图的次数。

## 切页与局部复核

首次绑定后可用 `game.scan({ sessionId, cycleId, observe })` 判断当前界面。按下菜单快捷键后，云端可能连续几帧显示上一页。此时传入预期页面，脚本会等待它出现。以下示例接在一次已完成的外部菜单操作之后。

```js
const afterInputAt = Date.now();
const result = await game.scan({
  sessionId, cycleId, observe, afterInputAt,
  expect: ['training', 'survivalIndex'],
  onReview: async jpeg => nodeRepl.emitImage(jpeg),
});
nodeRepl.write(result);
```

- `scan` 全程只读。指定 `expect` 时默认最多观察 5 帧，省略时最多 3 帧。默认间隔 240 毫秒。已认出标题但数字、档位或卡名读不全时，换宽度复读一次，结果只使用同一帧。外部输入完成时间会沿用到后续工作流。
- 先处理 `mode: 'stop'`。正常返回 `mode: 'agent'`，`matched` 表示认出了目标页面。检查 `next` 和 `view` 再决定如何续接。`next: 'review'` 时查看缺失项或核实当前状态，超时仍停留在旧页时不要重复按键。点击前重新绑定当前控件。
- `onReview(jpeg, {kind, regions})` 最多返回一次。需要读图时优先拼接不清楚的行、候选卡或队伍与资源区域。未匹配且没有局部图时，仅在宿主独立确认 `screenVerified: true` 后返回当前整图。缺局内条件时看 `view.advice.missing`。裁片坐标属于压缩整图，不能用于点击。`stats` 记录观察、重复、跳过、回传次数和字节数。
- `scope` 默认为 `all`。已知任务类型时可缩小范围，确认范围覆盖预期目标。`game.inspect(jpeg, {scope})` 可在离线回放中复用识别器，跳过等待和输入。

| scope | expect 可用的页面 | 核对重点 |
| --- | --- | --- |
| daily | training、assignments、supply、itemsObtained | 已核实授权后续接 `runDailyClaims`。只有到账页可计实收。 |
| weekly | weeklyRewards | 当前支持 0、15000、18000 三个积分读数和 18000 上限。进度线、已领勾与红点分别判断。未知时 `unclaimedJade` 为 `null`，库存可能已满。 |
| activity | activityGuide | 英文 Journey Highlights 的完整可见行。排除主线、未开放、已结束内容，`candidates` 仅表示值得查看。 |
| field | field、map、missions | 仅判断所在页面，任务类别和追踪状态需另行核实。 |
| story | story | `phase` 区分 `missions`、`trackedMission`、`dialogue`。给出标签、导航状态或选项候选，不执行输入。 |
| duResult | duResult | 只读核对英文周期演算 13/13 成功报告，`next` 为 `receipt`。保存和返回由 Agent 判断。 |
| stage | survivalIndex、stageSetup、planarSetup、party | 复核难度、资源、报价和队伍。 |
| battle | battle、battleResult、planarResult、preparation、choice、bossPreview、planeTransition | 长时间等待用 `watchBattle`。花萼或通用胜利页的类型不能证明已获得某件物品。 |
| interaction | interaction | 差分宇宙的 F 提示和地标分别读取。移动由房间导航脚本核验。 |
| strategy | strategy | 已收录的祝福、奇物、路牌和投资卡。保留残缺候选交给 Agent。 |

需要比较三张候选时，把当前已确认的版本、模式和局内状态放入 `strategy`。例如 4.8 版《乐园漫记》可传 `{version:'4.8', family:'divergent', expansion:'arcadian_chronicles', state:{preferredDomain:'wealth'}}`。只在本次明确优先财富域时使用这个偏好。货币战争超频博弈用 `family:'currency'`、`season:'Voyage Into the Canvas'` 和 `runMode:'overclock'`。部分投资只记录了条件和数值，查看 `advice.candidates[].effects`。候选不全、资料缺失时不排行，最终选择仍由 Agent 负责。

标准博弈升段使用 `plan: {kind:'rank', runMode:'standard'}`。确认本场普通节点已开战后，传 `verifiedBattleEntry:true` 给 `runBattleResume`，允许在过场期间多观察，仍需两帧胜利和同一可用按钮。奇美拉、首领预告和位面切换交给 Agent，查看 `view.choiceKind`、`view.kind` 和 `view.plane`。进入整备页后还可能弹出投资或商店，必须在新帧确认所有选择处理完毕。末节点禁用普通续接。

4.8 标准博弈投资可传 `runMode:'standard'`、`kind:'investment'` 和本帧三张卡的完整英文名及独立 id。核实触发条件后按本局目标指定 `state.investmentGoal`。已支持 `wave-vulnerability`、`one-cost-defense`、`encounter-rewards`、`weapon-master`、`later-investment`、`delayed-damage`、`role-model`、`four-cost-upgrade`、`lucky-strike`。只读建议不执行输入。未确认的候选不排名。

货币战争超频博弈投资页可在 `strategy.state.investmentGoal` 指定本轮目标，例如 `guaranteed-coins`、`experience`、`free-refreshes`、`lucky-strike`、`on-field-eidolons`。立即收益和条件收益分开比较。补给和换人需要从当前画面提供候选。下例比较两种已观察的换人方案。

```js
const advice = await game.adviseChoice({
  version: '4.8', family: 'currency', season: 'Voyage Into the Canvas', runMode: 'overclock',
  kind: 'lineup',
  state: { preferredBond: 'AoE ATK', bondCounts: { 'AoE ATK': 2, 'Galactic Voyager': 2 } },
  candidates: [
    { id: 'keep', bondDeltas: { 'AoE ATK': 0, 'Galactic Voyager': 0 } },
    { id: 'swap', bondDeltas: { 'AoE ATK': 2, 'Galactic Voyager': 0 } },
  ],
});
nodeRepl.write(advice);
```

`bondDeltas` 填每个受跟踪羁绊的净变化，未变填零。优先保留其他羁绊的已激活档位。补给用 `kind: 'supply'`、`state: {preferredBond, supportingBonds}` 和 `candidates: [{id, name}]`。检查 `missing`、`preferredIds` 和每个候选的得分理由。以上比较不发出游戏输入。

任务页与对话可直接用 `game.scan({sessionId, cycleId, observe, scope: 'story', expect: 'story'})`。默认全页识别沿用 `field` 和 `missions` 的路由，在 `view.story` 补充信息。蓝色导航和跳过候选不能确定任务归属，先核实任务名和用户的剧情授权。

## 连续演算

可按[差分宇宙目标检测](../vision/README.md#差分宇宙目标检测)准备本机四类检测器。启用 `duObjectAssist` 后，首次调用 `game.runDuRooms` 自动加载。建议在获取入场画面前调用 `await game.prepareDuDetector()` 预热。检查 `game.duModel.status` 是否为 `ready`，其他状态沿用原规则。传 `duObjectAssist: false` 可为本次演算关闭，最后调用 `await game.closeDuDetector()`。独立检查一帧可用 `await game.inspectDuObjects(jpeg)`，框为整张 JPEG 的归一化左右上下边界 `[x1,y1,x2,y2]`。

仅在确认房间后执行辅助定位。缺少目标时，在同一画面上换尺寸重读，核对房号、类型、提示和目标位置。原规则仍要独立确认开放的门、宝箱或对应颜色的画框。敌人框只引导复读，角色、秘技点、敌群和布局仍按原条件验证。模型不会点击检测框、选择选项或将框当作 F 提示。运行日志中 `stats.detector` 记录调用次数、有效候选数、复查次数和恢复次数，`recovered` 表示额外定位次数，连续过房数取 `stats.fullRooms.length`。

事件域红框和奖励域蓝框都可能挡住出口。复核时先确认域类型，再检查画框颜色、大小和位置。财富域可能在开箱后直接增加碎片。脚本对宝箱按过 F 后，若没有弹窗，可根据同房间的中央开放门和左右各一台游乐机确认宝箱已消失。需要两张不同的画面，采集间隔至少 500 毫秒。任何一帧仍有宝箱候选时继续等待。该判据只允许导航到门，不能推算到账数量。

回放对照时，保留首个分歧帧和当时的输入。一组脚本开始执行录像中没有的移动后，后续旧帧无法验证这次移动的效果。实机中途重新接入的片段可单独统计到达目标的次数，不能拼成整关。

适用于英文界面 4.7 和 4.8 版「差分宇宙·乐园漫记」。从旅情事记进入，核实存档、队伍、当前域编号、模式和用户授权后接入。用户只要求移动、代看选项或保留选择时，继续使用单目标导航或只读 `scan`。连续演算会自动处理已验证的免费选项。

```js
const result = await game.runDuRooms({
  sessionId, cycleId, observe, version: '4.8', expansion: 'arcadian_chronicles',
  startIndex: currentRoomNumber, maxRooms: 3, timeoutMs: 580000,
  enemyAssist: false,
  state: {
    preferredDomain: 'combat', preferredPaths: ['elation', 'hunt'],
    autoFreeEvents: true, autoWindow: true,
  },
});
nodeRepl.write({ mode: result.mode, reason: result.reason, current: result.index,
  confirmed: result.completed, stats: result.stats, last: result.trace?.at(-1) });
```

在 `.local/profile.json` 设置 `duStrategyMode`，或给 `runDuRooms` 传入单次 `strategyMode`。旧配置自动使用 `hybrid`。

| 模式 | 工作流行为 |
| --- | --- |
| `hybrid` | 按偏好处理已核实的免费选择，陌生组合、同分和效果不明时交给 Agent。 |
| `agent` | 选择、事件对话和信标落点交给 Agent。唯一且与房号匹配的首领或休整路牌可以自动通过。 |
| `default` | 未提供偏好时补入战斗域偏好、路线顺序、祝福类别和符合条件的免费祝福平局规则。未识别的画面和花费不会自动确认。 |

出现 `mode: 'agent'` 时，先看 `handoff.kind`。策略页为 `strategy`，移动和接敌分别为 `navigation`、`battle`。其余分类包括 `receipt`、`verification`、`limit` 和 `unknown`。模式为 `stop` 时终止会话。复核过的免费分支可以交给 Agent 选择后再恢复。跨调用的 `fromEntry`、奖励来源和选中状态均需独立核实。

- 示例偏好用于演示。按当前目标和方程填入 `state`。房间编号填左上角分母 13 前的数字。若从已开箱的财富域中途恢复，核实开箱回执后再传 `chestOpened: true`。新房会自动清除这个标记。
- 方程尚未展开且卡面进度可读时，可传入 `state.equation` 和 `state.paths`。例如 `{ equation: 'The Wellerman', paths: { elation: 3, hunt: 6 } }` 会优先补齐最后一张欢愉。脚本在方程确认并切页后更新需求，重新计算祝福分数。额外获得或损失未知祝福时清除旧计数，避免沿用过期信息。分数表达当前偏好，不代表胜率。
- `autoFreeEvents` 只开启已有完整校验的免费事件分支。`autoWindow` 开启已知的 Window of Fortune 分支。强制替换需在本次调用中有相符的获取记录，来源不明的奇物页交给 Agent。可选的 `skipOptionalRisks`、`noRewrite` 等按本局计划设置。
- 第十三域支持已有实测的若干入口和首领。核实近景、锁定环和攻击控件后只尝试一次普通攻击。成功报告不触发保存或返回。
- 新观察先核对会话、周期、遮挡和截图时间。只有同一段里已选中、重新识别一致、确认按钮可用的候选才会被确认。默认不刷新。显式设置 `freeRouteRedraw` 或 `freeMiracleRerolls` 后，脚本可按已核验的免费次数和卡面变化刷新。商店交易、付费机台和资源弹窗留给 Agent。
- 财富域先找箱子，再绕过机台。已开门的场景按门的相对位置和大小调整脚步，停稳且确认 F 文案后交互。普通战斗域仅在已有敌群、银狼和秘技点证据满足时执行一次秘技。首领接近和开战只覆盖已验证布局。
- 战斗中等待自动战斗指示、锁定状态和演出。战后根据最新画面区分方程、祝福、面具、奇迹、通知和路牌。评分只比较当前可确认的候选。方程按剩余祝福缺口排序，路牌考虑域偏好、等级和已知增益。未知效果、同分或候选变化时交回 Agent。
- 普通域在确认路牌后连续两次读到下一域编号和匹配类型才计入 `completed`。第十三域要求本段已交互终点门，且连续两帧看到普通或周期演算 13/13 成功报告，返回 `du-success`。从结算页直接接入会返回 `already-complete`，没有新增通关。
- 从出生点开始时传 `fromEntry: true`。默认首域按中途接入处理。`stats.rooms` 记录每个已确认房间的耗时，`stats.fullRooms` 只列同一次调用中完整运行的房间。多个片段或拼接回放分开汇报。`stats.timing` 区分采集压缩、输入与浏览器状态刷新、轮询等待和其余处理。战斗期间的动画按较低频率采样，出现房间或菜单后恢复快速核验。
- 单段有输入数和时间上限。遇到 `agent` 先检查 `trace` 最后几步并复核当前画面。若已出现选中态，不要跨段复用旧确认。可传入 `signal` 中断或用 `onFrame(entry, jpeg)` 在本机留存回放，常规任务使用默认按状态留样即可。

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

实机凭证保存至 `.local/receipts/<会话>/`。设 `captureTraining: true` 后，`game.record` 会复用观察器已取得的整幅 JPEG。需要自定义训练路径时可传 `openGameSession(gameTab, { trainingHome })`。对照测试可在创建会话时传 `captureTraining: false`，保留个人配置。分身默认在本机日期后加 `-native`，分身回放始终关闭采样。同一会话、同一画面状态复用状态键，变动的列表、档位和到账弹窗分别记录。复核与离线训练见[视觉训练说明](../vision/README.md)。
