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

## 入战检查

在云端确认进入受托战斗时就开始检查，尽量赶在第一段终结技前打开二倍速和自动战斗。把实际入战回执的唯一编号作为 `battleId`，和 `verifiedBattleEntry: true` 一起传给下面的战后流程。重接、观察超时和复核沿用同一个编号和会话。只观察或从结算页开始时省略这两个字段。

```js
const entry = { battleId: confirmedEntryId, verifiedBattleEntry: true, afterInputAt };
const result = await game.runBattleResume({
  sessionId, cycleId, observe, family, selectedStageId, plan, onReceipt, ...entry,
});
nodeRepl.write([result.stats.settings, result.actions]);
```

二倍速看双箭头外框和下方菱形，自动战斗独立核对。终结技的斜杠代表临时锁定，不能据此认定当前是一倍速。遇到斜杠、按钮消失、状态不明或画幅变化时丢弃之前的候选。仅在连续两张不同的新图都确认可用且关闭时操作，先二倍速，再自动。每个开关每战最多尝试一次，等新画面核实。记录在 `stats.settings.actions`，与结算动作分开。遇到剧情限制保持原状。重建标签会话后先查原回执，不能通过更换编号重新尝试。

不走结算流程的战斗可单独调用 `game.ensureBattleControls({sessionId, cycleId, observe, family, ...entry})`，结果看 `settings`。同一战斗只选一种入口。已安装组件若没有该方法，按原工作流复核。仅观察的 `watchBattle` 不发输入。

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

货币战争先核实赛季、模式、节点与待选项。普通胜利只点一次「继续挑战」，遇到投资页交回 Agent。终关胜利分开处理。以下两条路径互斥。

```js
const currency = {
  version: '4.8', season: 'Voyage Into the Canvas', runMode: 'standard',
  goal: { kind: 'rank', runMode: 'standard' }, finalNode, pendingChoice: false,
};
const request = { sessionId, cycleId, observe, currency, onReceipt, ...entry };
const result = finalNode
  ? await game.runCurrencyResults(request)
  : await game.runBattleResume({ ...request, family: 'currency' });
```

升段使用标准博弈。超频赛季目标改用 `runMode: 'overclock'` 和 `goal: {kind:'season',runMode:'overclock'}`。终关必须提供 `onReceipt(receipt, jpeg)`，按 `receipt.source` 保存胜利、评级、阵容、战报四页压缩图，失败时抛错。简中流程逐页复核「前往结算」「下一步」「下一页」「返回货币战争」，看到首页才算完成。标准博弈已识别的晋升动画自动等待。遇到未达成、额外选项或中断时核对新帧和 `actions`。前页已留凭证且已进入下一页时，按当前页给 `currency.resumeAt` 传 `rating`、`team` 或 `damage`，避免重复点击。

4.8 简中标准博弈升段时，「职级提升」的标题、徽章框和较低的「下一步」需同时出现。阵容页核对「晋升成功」或「晋升失败」的完整标题。「触发晋升赛」仍按普通结算处理。落败和成功路径各自保存对应页面，最后核实大厅职级。

4.8 英文标准博弈的 `Battle Rating` 动画只等待。晋级赛同时识别 `Rank Increased`、徽章下的装饰和较低的 `Next`。同一职级内升阶时核对左右并排的 `Battle Rating` 和 `Current Rank` 及较高的 `Next`。两种布局都把实际职级页存入 `currency-rating`。随后核实阵容、统计列、`Return to Currency Wars` 和大厅。两帧按钮位置不同、切换语言或出现新页面时先复核。已点击过的控件不要重发。

4.8 简中标准博弈冲段时，普通节点在已核实入战、委托 `startBattle:true, afterBattle:'collect'` 并提供 `onReceipt` 后，可按剩余生命区分继续挑战和出局。小队生命耗尽时核实结算按钮，按出局、评级、阵容和战报的顺序留图，回到大厅后读实际职级。出局回执标记 `outcome:'eliminated'`。单独接回已经出局的存档时，先核对画面和已完成的步骤，传 `finalNode:true, pendingChoice:false`，按当前页设置 `resumeAt:'eliminated'`、`'loss-rating'`、`'loss-team'` 或 `'damage'`。不清楚剩余生命、还有选择或页序不符时先交接。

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

需要比较三张候选时，把当前已确认的版本、模式和局内状态放入 `strategy`。例如 4.8 版《乐园漫记》可传 `{version:'4.8', family:'divergent', expansion:'arcadian_chronicles', state:{preferredDomain:'wealth'}}`。只在本次明确优先财富域时使用这个偏好。货币战争传 `family:'currency'`、`season:'Voyage Into the Canvas'` 及实际模式，读取 `view.candidates` 后直接查当季资料。

标准博弈升段使用 `plan: {kind:'rank', runMode:'standard'}`。确认本场普通节点已开战后，传 `verifiedBattleEntry:true` 给 `runBattleResume`，允许在过场期间多观察，仍需两帧胜利和同一可用按钮。奇美拉、首领预告和位面切换交给 Agent，查看 `view.choiceKind`、`view.kind` 和 `view.plane`。进入整备页后还可能弹出投资或商店，必须在新帧确认所有选择处理完毕。末节点禁用普通续接。

货币战争实机流程只返回当前货架、候选和执行回执。Agent 在一次看图中整合本局投资、攻略、战报、背包和阵容，按需批量查资料后提交整份计划。模拟比较工具 `game.adviseChoice` 可单独调用，默认扫描和整备不调用它。下列比较示例仅用于离线分析。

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

标准博弈和超频博弈都先打开局内攻略，按当前阵容选择一套运营思路。下列四种比较用相同的 `game.adviseChoice`，传入各自的 `runMode`。全部候选来自本次画面。保留金币根据本局的利息、血量和战力决定。

| kind | state | 每个候选的字段 |
| --- | --- | --- |
| guide | `{roster}`，已持有角色名数组 | `{id,core,front,back}`，核心、前台和后台各为角色名数组 |
| shop | `{guide,gold,reserve,freeBench}`，guide 为已采用的攻略 | `{id,name,cost,owned,upgrades}`，后两项分别表示已持有、买下即升星 |
| equipment / plot-armor | `{item,guideTarget}`，攻略无指定人选可省略后者 | `{id,name,position,role,freeSlots,damageRank,recommended}`，战报排名和适配标记可选，光环免填空槽 |

主角光环先看压缩全图，核对每张候选的整段效果、触发条件、底部 `Compatible Character` 头像和当前阵容。文字过小再放大包含头像的整张卡。逐个确认后传入 `state.compatibleVerified:true` 和 `state.compatibleCharacters`（当前光环列出的角色全名数组，区分形态）。缺图或未核实时，`game.adviseChoice` 不给首选。名单外保留给 Agent 复核，不据此推断游戏禁止佩戴。比较同羁绊增益要看实际受益者和下一档门槛。确认后查看角色详情里的已装备光环。

站位填 `front` 或 `back`，职责填 `damage`、`support` 或 `sustain`。标准博弈逐次核对，超频博弈资料缺失时也从本局确认说明。传 `state.purpose`（`damage`、`tempo`、`support`、`sustain` 或 `defense`）、`state.positions` 和 `state.effectVerified:true`。脚本先排除不生效的分配，再结合攻略、适配名单和战报排序。这四类比较通常要求最高分至少 4 分且领先至少 3 分。攻略同分时，已核实的适用练度优势可打破平局。信息缺失时查说明。每次购买或换人后重新读局内状态。

整备时先读 `view.placement?.warnings`。角色卡右上有上下两格，分别对应前台和后台。脚本按商店展开或收起时的布局，检查红色方格、相邻的空心方格和黑底。返回的 `row` 是当前行，`slot` 从左起按格子编号（含空位，从 1 开始），`check` 是需要核实的另一行。先查角色详情和站位要求，再考虑调整。缺少提示时仍要确认上阵人数和关键角色。这个字段只供观察，不能据此自动拖动或开战。

简中或英文整备页能确认商店开合时，`view.slots` 按从左到右的顺序提供 `front` 四格、`back` 六格和 `bench` 九格。每个字符表示一个格子的观察结果，`+` 是可见内容，`.` 是典型空格底色，`?` 是无法判断。场上可见数为 `deployed`，备战席占用数为 `benchUsed`，有疑问时对应数量为 `null`。投影仪等道具也占备战席。拖动后先核对来源、目标和人数的变化，再核实关键角色。交换、合成、自动上阵或延迟可能改变预期，不能仅凭格位自动重拖。

收取棋盘上方掉落前确认 `view.shopOpen === false` 和掉落对象。该值要求同时看见整备栏和右下角的 `Store` 按钮。字段缺失时先复核新图。单次买牌前后可用 `currency-coins.mjs` 的 `checkCurrencyPurchase(before, after, 's3')` 核对目标格、其他卡位和余额。`debited` 说明扣款吻合且该格售空，升星和角色去向另行核对。`unchanged` 或 `review` 时等稳定新图，勿凭旧画面再次购买。

### 货币战争连续整备

4.8 简中和英文普通商店可用 `game.runCurrencyPreparation` 一次执行一份已核实的计划。本机用[分身整备](../native/README.md#货币战争整备)从当次压缩预览读取 `before`。云端用 `game.scan` 返回的当前 `view`。已收店可从部署或开战开始，另传本次收店前的 `review.shop`。

先按本局交易策略、投资和当前阵容排顺序。先收球再购物。第一段用 `collect:true`，自动收店、收球、开箱和重开商店。满席先处理占位，手选物品先决定选哪件。拿到新棋盘后一次决定可预期的买卖、升级、换人、道具、装备和开战。刷新一次后重新看货架，原来仍有效的计划可沿用。明确搜索目标且没有其他临场取舍时才用限次搜索。若交易策略会改变花费、可用操作或产生随机奖励，先核实新规则，再给出可连续执行的部分。

例如八人满编、经验 16/72、余额 74 枚、风堇售价 4 枚。决定招募风堇、升一级、上后台后，只需给一次 `order`。脚本查找当前货位、备战席空位和后台空位，按实际报价买入，用最多 14 次经验购买升至九级，再收店、上阵、核对满编并开战。下例的经验缺口与金币下限仅适用于这张棋盘。

```js
const result = await game.runCurrencyPreparation({
  sessionId, cycleId, observe, planId, onReceipt,
  plan: {
    version:'4.8', season:'Voyage Into the Canvas', runMode:'standard',
    goal:{kind:'rank',runMode:'standard'}, before:view,
    finalNode:false, pendingChoice:false, reserve:14,
    review:{node:'ordinary',drops:'none',boxes:'none',bench:'checked',equipment:'checked'},
    order:{name:'风堇',row:'back',experienceLeft:56},
    formationReady:true, goalConditionsMet:true, startBattle:true,
  }
})
```

一次整备使用唯一的 `planId`，开战后也用作本场 `battleId`。省略不需要的操作。购买默认进入首个空格。计划内合星需填写该项的 `afterBench`（升星后九格，如 `'.+++.....'`），只允许移除已核实的副本。经验单价必须为 4 枚局内金币，简中确认掉落区已清空且能读到余额时也可在关店状态购买。`reserve` 始终是余额下限。部署的 `from` 可填本次新购货位，或当前已核实的备战席格号，从 1 开始。必须有可用的同标签页 `tab.drag(from,to)`。收店时检查原阵容及备战席，部署后检查原格消失、目标位出现且其他格不变。只收店可传 `hide:true`。

简中 1280×720 整备页的 `boardNotes.checkAfterBench` 列出货架上方出现两颗金星的货位。先看场上、备战席和准备出售的同名角色，再填合星后的九格。双星提示只反映首图。连续买入或升至三星时仍需按实际副本重算。未合星的单买若先扣款、后落位，`purchase-landing` 等待目标角色入席，核对原报价、已售格和预期九格后再继续，不补点。

若 `boardNotes.copyReminder` 指出星神★阿哈带有月牙和数字，先看场上是否已有本体。直接叠加时，`afterBench` 使用这次购买前的九格状态，包含同批此前买卖造成的变化。月牙只提示复核，不会改写计划。

`boardNotes.benchGear` 以备战席格号列出可能随出售返还的装备件数。若看到 `{"2":1}`，先在本图核实第 2 格确实带一件装备，决定出售时在该角色的 `sell` 项填写 `returnEquipment:1`。缺少提示时仍要检查头像下方。脚本独立核对实际出售界面，返还后按新背包安排穿装。

「粗星佩佩」会占用专属的第七个后排席位。`slots.extraBack` 为 `peppy` 时，用前四后六给普通角色编号，`slots.deployed` 和 `level.capacity` 都只计普通角色。部署、换位、装备和头像核验随实际布局对齐。若布局在批次内发生变化，先返回新图，禁止把专属位当成空位。

`order` 适用于招募一个能立即上场的角色。可选 `slot` 指定目标格，`levelTo` 指定当前级或下一级。知道升一级还差多少经验时填 `experienceLeft`，脚本按向上取整的笔数连买，遇到提前升级或异常报价即停。不填时每笔到账后再判断是否继续，上限 24 笔。已知会合星、多笔交易或替换在场单位时改用显式计划。各动作按表中顺序执行，跳过未指定的项。

| 操作 | 计划与回执 |
| --- | --- |
| 收掉落 | 传 `collect:true` 和本局目标、`reserve` 及节点状态。先收店，有空位先收球，满席可先开已识别的箱子。4.8 简中标准博弈中，单颗大彩球落入首个空位的装备箱可以连续打开。`choose-box-item` 选道具，`free-bench` 决定腾位。接续收集直到 `plan-turn`，用重开的商店和新棋盘决定购买。 |
| 开箱 | 独立传 `box:3` 这类已识别的武器或装备箱格号。进入选择页返回 `choose-box-item`，读实际选项后决定。 |
| 出售 | 简中可传 `sell:[{from:4,name:'流萤',verified:true},{from:3,name:'真珠',verified:true}],keep:[1,2]`。一次列出要卖的替补和保留格。脚本逐人核对选中边框、头像、星级、装备和报价，确认原格清空与等额到账后继续。接着买人或升级时会重开商店，比对货架。 |
| 购买和升级 | `buy:[{id:'s1',name:'真珠',cost:1}],levelTo:4,xpBuys:3` 确认买三笔经验并预计升到四级。只想预购、预计不升级可仅传 `xpBuys`。若仅知道最多可买三笔，改传 `levelTo:4,maxXp:3`，脚本按等级停手。 |
| 刷新 | `refresh:{cost:0}` 或 `refresh:{cost:2}`，按实际报价执行一次。新货架和扣款核实后返回 `new-shop`。锁店需看当前锁形与动作回执，暂不编入自动链。 |
| 搜索 | `search:{targets:['飞霄'],limit:2,paidCost:2,reserve:20}`。先核实免费或实际报价。命中目标即返回 `target-found` 与命中货位。由 Agent 按当前阵容决定购买、保留或继续搜牌。 |
| 装备 | `equip:{tracking,name:'遐蝶',row:'front',slot:4,item:2,equipped:1,verified:true}`。目前限英文云端同一会话。使用本次追踪页第一行的 `view.tracking`，检查目标、推荐件、快捷合成和穿戴后实际件数。 |
| 上阵 | `deploy:[{from:'s1',name:'真珠',row:'back',slot:2}]`。替换已上阵角色时另填 `replace` 为原角色名，检查交换双方头像。 |
| 备战席保留位 | 简中 4.8 标准博弈可传 `benchMoves:[{from:3,to:7,name:'银狼LV.999',verified:true}]`。可把左六格的角色移到右三格空位，最多三人，能和普通买卖、升级、上阵、开战同单。第九格被出售面板遮挡时，可单独把该格角色移到前八格之一的空位，核实新图后再决定是否出售。两种移动都不覆盖目标。 |

「乱成一锅粥+」会在进入新节点时随机替换左六格角色。右侧保留位只保护留在原位的角色。跨节点可能发放复制体并触发合星，要看实际落点，不能把移位成功当作保留成功。要用完这笔七次免费商店刷新，可用 `search:{targets:['银狼LV.999'],limit:7,reserve:30}`，省略 `paidCost`。命中目标或开始收费就会停。允许付费时单批仍限六次。

花费 2 金刷新的同时可能获得经验。等级被动效遮挡期间只读货架，连续看到与原来不同的同一组商品且余额恰好少 2 金，才会延长本次回执的等待。待完整等级和同一组商品再次稳定，才结算这次刷新并按原预算继续。人口变化、价格异常或超时会交回复核。

简中 4.8 标准博弈中，四张角色牌都没有目标，剩下一个货位已经看清并决定放弃时，可以单独提交 `search`，在 `review` 中写入 `unknownOffersChecked:true` 和已核实的 `drops`。这次搜索只执行一次免费刷新。脚本会复核原货位的图案、文字、报价和余额下限，至少两个原本可读的货位换人后才确认刷新。看到 `new-shop` 重新决策。原卡变化、转收费或出现第二个未知货位时不会继续刷新。七次上限只用于免费报价，即使带了下一轮的两金报价也不会自动转为收费。

商店红牌可能是装备、道具或效果。1280×720 简中画面中的 `view.redShelf.cards` 只报告可辨名称和报价。未读清时保留货位，报价缺失与 0 金分开处理。它们不会进入 `shop.offers`。整备结束后检查 `indexStatus.specials` 和 `gather.indexStatus.specials` 中出现过的商品、不同报价，包括未购买的商品。先核原图再用 `shop-effect` 查重和收录，保留历史报价，不改角色的基础身价。

简中 4.8 标准模式的独立搜牌计划，若仅第五格是本帧可辨名称和正报价的红牌，Agent 核实掉落和五格后可传 `review.unknownOffersChecked:true` 及 `search:{targets,limit,reserve,paidCost:2}`。脚本确认商店未锁、无目标角色、报价为 2 金且扣款后仍够保留金额，最多刷新一次。原图和新图分别核对，看到新货架再做决定。未识别的红牌和手抄记录不能启用这个付费分支。

简中收球时若弹出「装备追踪中」的合成建议，脚本核对标题、勾选图标和取消按钮，再仅关闭本次建议，核对刚收取的球消失后继续。装备分配仍放在后续整备计划里。需要闭店开战时，保留本轮收店前核实的 `review.shop`。期间若有购买、刷新、出售或余额变化，重新读取对应货架。

开战前如实记录 `review.node`（`ordinary`、`boss`、`final`）、掉落 `drops`（`collected` 或 `none`）、箱子 `boxes`（`opened` 或 `none`）、替补与装备。4.8 标准博弈遭遇战已选难度并进入整备后也可填 `encounter`。尚未识别的货位需看图核对后才可填 `unknownOffersChecked:true`。只在收起商店并看清目标后打开攻略或领取顶部掉落。遇到免战、未开箱、站位警告或人数不足时先处理。终关须提供 `onReceipt` 保存凭证。

按当局实际投资填写 `review.terms={maxInterest,coinsPerInterest}`。也可用 `game.currencyRun({sessionId,runId,version,season,runMode,op:'save',verified:true,interest,tradeStrategy,effects,investments,guide,tracking,targets})` 保存本局事实。每次保存完整的本局记录。已核实开局交易策略但利息未显示时可显式传 `interest:null`，暂不计算保息金额。后续整备传同一 `plan.runId`，决策时核对 `result.context` 和画面。读取时省略 `op`，传 `coins` 可得当前利息、保息本金和各支出档损失。Agent 结合预算确定是否保留余款和免费刷新。提交开战计划时无须说明保留理由。

简中整备中，Agent 从首张棋盘确认要卖的角色和格号，用 `verified:true` 标明已核实。支持备战席 1 至 8 格的一星角色，脚本按 1 至 5 金的原价核对返还。二星角色填 `stars:2`，一费至四费角色的 `refund` 分别为 3、5、8、11。脚本逐个核对两张新图中的报价、选中头像和星级，原格清空且金币等额增加后继续。分身回执中的 `report.benchStars` 只列出识别到的升星格，缺少标记时仍需核对星级。默认要求空装备，确实要让已知装备退回时填入预计件数，如 `returnEquipment:1`。第九格受面板遮挡。报价不符、选中错误或装备件数不对时停止。英文需显式给出 `refund`，限未装备、返还原价 1、3、4 金的替补。

换下的角色要上到另一空位时，可以在同一份 `deploy` 里接着使用刚才的备战席格号。例如 `[{from:1,name:'花火',replace:'托帕&账账',row:'front',slot:1},{from:1,name:'托帕&账账',row:'front',slot:2}]`。首图必须确认这两个人和空位。脚本核对交换双方的头像、原备战席落位和新位置。若出现复制、额外奖励或去向不明，按返回的新画面重新规划。

简中 4.8 标准博弈还支持连续两次换人。假设第 4 个备战格是首个空位，先买第 1 格的砂金·戏浪，再用 `deploy:[{from:'s1',name:'砂金·戏浪',row:'front',slot:2,replace:'绯英'},{from:4,name:'绯英',row:'back',slot:2,replace:'星期日'}]`。第二次必须紧接第一次，目标格不能重复。每次交换都要核对双方头像和余额。首图有合星、格号不明或新选择时先等交接。

若简中商店只有一个看不清或特殊的货位，先核实完整货架，在 `review` 中加 `unknownOffersChecked:true`。仅购买其余已确认角色，可接部署。脚本锁定跳过格的位置和图像，禁止在这批购买中出售、升级或刷新。若只需出售已核实的替补，可以在已确认掉落状态和所有特殊货位后，带同样的标记单独提交 `sell`。出售仍须核实完整备战席、角色和返还报价。

初始商店完整时，可先执行购买、定量升级和上阵，再按已核实的价格刷新一次。若重开商店时出现新道具或报价变化，先核对 `new-shop` 或中断原因。复制效果改变升星落点时，`new-bench` 只回报已核实的交易和新格子，下一次计划按新图重新定位。

当角色已经在备战席时，可在一份计划中给出 `reserve:20,levelTo:7,maxXp:4,deploy:[{from:5,name:'千冶·刃',row:'back',slot:2}]`。脚本在每次扣款后判断是否到达目标等级，升到七级就收店并部署。如果确认需要四笔，可将 `maxXp:4` 换成 `xpBuys:4`，四笔作为一组执行。Agent 等待整段结果。返回 `missing-receipt` 时先核实最后一笔和剩余预算，按新画面重建余下计划。不得重发已扣款动作。

经验加成动画会暂时盖住购买标题。批次中途只有在已按计划扣款、满编人数和等级数字一致、价格明确且阵容与货架未变时，才可用 `xpProgress` 继续。首笔和最终结算必须读到正常等级。诊断等待时看 `stats.xpWait` 和每笔 `debitMs`。前者按帧计数，后者含游戏反馈和画面复核。

4.8 标准博弈中，确认本轮「成长的烦恼」每笔经验额外扣 1 金时，将 `xpSurcharge:1` 放在计划顶层。按钮仍是 4 金换 4 点，脚本每笔预留并核对 5 金，局内扣费未到账时不再点。若当前为八级 35/72、余额 114，使用 `levelTo:9,xpBuys:10,xpSurcharge:1,reserve:64`。如果额外扣费未经核实，先查明规则，避免把它套用到其他节点。

本局已选「奇美成长记」且确定会升一级时，可传 `levelTo:6,xpBuys:4,xpLevelBonus:'奇美成长记'`。脚本先留足四笔经验的全价，升级后再核对容量和含 6 金返还的余额。返还或等级对不上时停止，不重发。换人触发「梦境交织」或银狼骇入时等待选项出现，交给 Agent 选择，按新棋盘继续余下步骤。

`runCurrencyPreparation` 会在购物前检查掉落。只有当轮已经收完或明确没有掉落时才填 `review.drops:'collected'` 或 `'none'`。商店遮住未查区域时自动关店。收过球即使金额未变也会重新开店并交回决策。空盘且原有阵容、货架与金币均匹配，静默接着执行原计划。满席且仍有球时不会自动卖人。

普通购买按同一货架上的不同卡位连续执行，遇到 `afterBench` 合星卡先结清前一组。数量明确的 `xpBuys` 为 1 到 24，最多跨一级。每次输入前用新画面检查页面、目标、报价和异常变动，允许已点卡位暂时被动画覆盖。组末用两张稳定图一次核对总扣款、售空格、等级和人员。日志中 `groupSize` 标记同批操作，`verifiedMs` 计到整组核实，时间有重叠，不能相加。刷新、出售报价和部署各自核实。缺少交易回执禁止补点。拖入空位未生效时，原头像和空位在新图中仍明确，脚本可更换落点再试一次。异常返回 `agent` 时看 `reason`、`actions`、`stats.confirmed` 及新画面，只规划剩余动作。开战后直接进入战后流程，整备计时、已确认笔数与重试次数在 `result.preparation`，与战斗等待分开统计。

简中 4.8 标准博弈的普通整备，已收球、完整开店、未锁店且报价明确时，Agent 可一次提交 `sell`、`buy`、确切 `xpBuys`、`deploy` 和有预算的 `search`。本批不另传收店、穿装或出战。脚本先执行已决定的上阵，再重开原商店，核对人员、货架、余额和刷新报价，最后按指定目标搜牌。出现新商品或命中目标时由 Agent 决定下一批。首图的 `boardNotes.benchStars` 只列识别到的多星格号。若购买后原格一直有卡或被遮住，`unexpected-purchase` 的 `report` 可携带实扣金额和备战席是否符合预期。交回时先核对新画面，禁止按原计划重复扣款。

批内由脚本等上一笔扣款和货位变化，收到回执就继续。遇到 `partial-purchase` 或 `partial-xp` 先读 `report.settled`、`unconfirmed` 和 `unsent`，分别对应已入账、已发出待核实和还没发出的部分。根据新画面重算缺口。商店合星涨价或刷新后只有部分货位清晰时，`new-shop` 交回新货架，原计划的余额和报价随即失效。「星神★阿哈」按本轮价格计算，变价不能覆盖图鉴基础价格。

在简中标准博弈，若计划先买两张同名同价牌合星，再上到空位，脚本可识别新二星牌移到更靠前的首个空格。核对两笔交易、合星前后的头像和星数、其余位置以及两张连续新图后，只调整本次上阵的来源格。卖人、换人、目标位置和预算保持原计划。未确认升星结果时停止。

局内金币不够时，红色单价只在姓名、头像、价格和余额一致的情况下参与货架核对。简中货架付 2 金刷新时，若分身在点击回执后识别到网络转圈，会短暂等待卡片出现。继续前要有两张能对应同一笔扣款的新货架画面。不会重复点击刷新，扣款不符、卡片不全或超时均交给 Agent。

#### 连续穿装

商店已收起时，若奖励已收完、背包和目标清晰，可以把出售无装备的替补、上阵或替换、普通穿装合成一份计划。不需要为这些动作重开商店。用首图格号核对来源和目标。装备栏、到账金额或角色落位与预期不符时停下复核。需要连着出战时提供本轮同一余额的 `review.shop` 和完整开战检查。返还装备、刷新和投影另行决策。

简中 4.8 标准博弈用常驻分身时，已核实的完整货架收店后可接零到多次正常上阵。若返回 `report.shopReceipt`，在同一 `nextReview` 上用 `review.shop:'receipt'` 引用收店前的报价，免去重开商店和抄写货架。原始报价仅保留 75 秒，核实余款和完整开战检查后可穿装、出战。也可单独提交 `search` 和该引用，付费搜索明确传 `paidCost:2`、保底金额、目标和次数。脚本开店后先比较五格、锁定状态、余额和刷新价，两帧一致才按预算继续。出现新货架、改价、收球、换图或过期时重新核实。`review.shop:'checked'` 无法提供报价。

最后一次购买触发合星时，收店后的光效可能遮住装备接收者。脚本在收店后的 2.1 秒内略过这类画面，重新核对余额、阵容和原头像。连续清晰画面通过后再穿装，超时仍不匹配时交回复核。

4.8 标准博弈的简中 1280×720 棋盘支持商店整备与穿装连做。看清完整货架和装备列后，核实 `review.drops`，把确定的卖出、购买、升级、上阵、穿装和开战合并提交。以下计划片段假定二号货位是爻光，后排第六格将给她，装备列第二格是幸运星。实际填写时按画面修改，并保留本局预算和节点检查。

```js
{
  buy:[{id:'s2',name:'爻光',cost:3}],
  deploy:[{from:'s2',name:'爻光',row:'back',slot:6}],
  loadout:[{from:2,item:'幸运星',name:'爻光',row:'back',slot:6,verified:true}]
}
```

脚本先执行交易与调阵，收店后比对原装备列、落位和目标，再穿装。普通战斗可加 `startBattle:true,afterBattle:'collect'`。刷新、搜卡、收球、开箱、锁店、退回装备或遇到新选择时先取得新画面。部分完成时仅补剩余动作，禁止重发整批。成组买经验时，`actions[].debitMs` 记录每次操作到读到对应扣款的时间，`stats.xpWait` 按原因统计等待帧数。

也可在收完奖励、收店、阵容落定后单独传 `loadout`。先看一张图，核实每件普通装备的原格、目标角色、已有件数，以及第二件基础件是否应自动合成。保留本局版本、赛季、模式、目标、节点与 `pendingChoice:false` 等字段。浏览器传原始观察结果 `before`，本地分身由预览绑定。以下为计划片段。

```js
{
  review:{drops:'collected'},
  loadout:[
    {from:6,item:'幸运星',row:'front',slot:2,name:'绯英',verified:true},
    {from:3,item:'以太钻头',row:'front',slot:2,name:'绯英',verified:true,combine:true},
    {from:5,item:'生命之花',row:'back',slot:1,name:'真珠',verified:true}
  ]
}
```

右侧自上向下编号，保留第 1 格。每次计划用首图的 2 至 7 格，不能重复填同一格。示例实际取第 6、3、4 格。名称和合成意图由 Agent 读图确认，脚本比对原物品图标、头像与徽章。第一件核对落点图标，合成核对两端变化及新徽章，成品属性仍以游戏为准。特殊配方、手选弹窗、重复图标导致的回执不清或背包顺序变化交回核实。交易和调阵要先完成。已满编、`review.shop` 有同一余额的已核实商店且满足全部开战检查时，可在穿装计划中加 `startBattle:true` 直接出战。支持范围见 [currency-loadout.mjs](currency-loadout.mjs)。

补穿一件已合成的普通成品时，用 `equipped` 填目标当前的装备件数 1 或 2。例如 `{from:4,item:'痛觉阻断芯片',row:'back',slot:3,name:'真珠',equipped:2,verified:true}`。省略时要求空栏。脚本核实旧徽章随居中排列平移、原物品离开背包、新徽章出现在末位。两张连续画面都满足才会继续。

能量星徽需先核对适配角色、空位和背包中的对应图标。上阵时羁绊动画可能同时遮住新上场者和原有目标，脚本会等待头像恢复。两件幸运星合成随便骰子后若出现两件随机装备，脚本先完成已绑定的其他独立目标，再以 `new-gear` 交接。根据 `report.dice` 核对佩戴者和新装备后决定是否开战。

已有一件金框成装时，可以在同一计划中用两件基础装备合成第二件。核清配方、第一件成装、原列顺序和目标后，两步连续写同一个角色和位置，均填 `equipped:1`。仅第二步填 `combine:true`。脚本先核对原成装保留、基础件落入右槽，再确认左槽不变、右槽变成新装备。

已有一件或两件已识别的成装时，可以单独追加一件普通基础装备，分别用 `equipped:1` 或 `equipped:2`，省略 `combine`。补第二格时可以从商店直接提交穿装和出战，脚本先关店，再核实成装边框、名称和背包材料。补第三格先收店。交付后核对旧装备和新图标。已有材料、红标专属物品和合成第三件仍需另行处理。

```js
const wearer = {name:'绯英', row:'back', slot:4, equipped:1, verified:true}
const loadout = [
  {...wearer, from:2, item:'幸运星'},
  {...wearer, from:3, item:'以太钻头', combine:true}
]
```

空装备栏也可以一次下达三步。先穿一件已识别的成装，再给同一人合成第二件。三件都用首图格号，第一步省略 `equipped`，后两步按上例填写。脚本等金色边框清晰才发下一步。若棋盘余额改变、材料未扣除或头像不符，先看返回结果。

已穿上第一件材料时只续合剩下的一件。用 `combine:true` 并在 `combineWith` 填已穿的材料名。只穿了一件材料时省略 `equipped`。左边保留一件成装、右边已有材料时单独传 `{from:2,item:'以太钻头',row:'back',slot:6,name:'不死途',equipped:1,combine:true,combineWith:'和平手枪',verified:true}` 这样的指令。脚本在常态和悬停两种高度核实徽章，确认背包减少一件、左侧成装保留和右边发生合成。不要重发已经穿上的材料。

右上角扳手始终按第 1 格计，下面的第一件普通装备填 `from:2`。开店连穿和单独穿装都会在首个动作前用图鉴特征查整列。格号与可辨认的物品冲突时，一次返回已识别的原格号和名称。先核实 `planOnly:true` 和 `attempted:0`，再按首图修正整份指令。遇到外观近似、动画或遮挡，名称识别可以留空。头像、物品、去向和原有徽章仍由实际穿装流程逐项验证。

4.8「入画奇航」简中标准博弈，向 `currencyBoardNotes(view,scope)` 传入当局的 `version`、`season` 和 `runMode`。有两件以上可辨认的普通材料时，先读 `gearOptions`。例如 `{"2+3":"光能盾牌","2+4":"闪光手榴弹"}` 表示两种选择共用第 2 格，只能选其一。相同成品只列一组首图格号。八种普通材料有 36 种两件配方，含两件相同材料。核对角色已有装备、空位和收益后，再按首图格号提交 `loadout`。单独查两个材料可用 `standardGearProduct(scope,a,b)`。这些提示不确定角色能否接收，也不证明合成成功。

同款装备补位时，脚本会核对从第一列到第二列可辨图标的次序。第二列和红标格只用于核对移位。可用 `currencyBoardNotes(view).tray` 的 `tagged`、`maxFrom` 和 `wholeColumn` 判断已识别的红标格、可指定的最大格号及整列读取状态。提示缺失时仍以画面为准。红标武器从左侧阿哈详情进入，核实「可合成」、高亮配方和「合成至」对应的头像后再选。单独出售、合成或激活羁绊后按实际的新图规划。

若红标配方列表显示不全，点左侧阿哈头像打开详情，选「推荐」，在目标装备图标下找「合成」。先核实材料、装备图标和可用栏位。看到成品就返回棋盘，避免重复合成。左侧「有装备可合成」仅作提示。

普通拆装扳手只支持已收店、首格银色扳手数量 1 至 5，且目标身上只有一件能识别的成装。核对角色及实际装备后单独提交 `loadout:[{item:'拆装扳手',row:'back',slot:5,name:'千冶·刃',remove:'战场进化手册',verified:true}]`。脚本只发一次拖动。核对角色空栏、扳手余量与装备返还，再按新格号决定给谁穿。不可与开战、换人或购买合并。阿哈专用扳手和精密拆装扳手另行判断。

银狼 LV.999 有一至三件普通装备时，核实左上角改件槽为空，给对应的骇客改件传 `socketEmpty:true` 和实际件数 `equipped`。三件普通装备时只允许独立改件槽。炫酷墨镜 LV.3 还需要墨镜图案与橙色等级标记同时清晰。脚本复核原装备仍在、角标变成目标改件和装备栏变化。如果羁绊生效后同一格立即出现新装备，`new-gear` 会在当前物品得到确认后交回新棋盘。先看新装备和目标，再决定是否开战。

银狼尚未穿普通装备时，首件数据拷贝仪省略 `equipped` 和 `socketEmpty`。有两件普通装备时，先核实两道金边和独立的装备数量，再比较改件前后的两枚图标。浅色图案遮住部分下边框时，要同时看清两件装备分开的上边框。

橙色「欢愉卡带+」还要核对卡带图案、升级角标和银狼的独立改件槽。投影仪触发升星并弹出改件选择时，先按当前羁绊选择，再核对背包实际位置。已发出穿戴动作但回执不清时，查看原格、角色左上角和下方普通装备。若角标已落位，不要重拖。

已合成的奇兽花园、仙舟舰队、幻月游戏、小小巨人星徽可作为成品穿戴。先从详情核实名称、适配角色、当前羁绊和下一档收益。红钻和材料仍由 Agent 核对配方及合成结果。头顶的餐食不占下方普通装备格。羁绊横幅遮挡掉落区时短暂等待，恢复后核对背包和目标徽章。

完美投影仪和员工投影仪单独提交。员工投影仪只用于一至三费，必须认清剩余数量。收球和收店后，核实备战席有空位、物品名称、目标角色和格号。下例复制备战席第一格的翡翠。也可用 `row:'front'` 或 `row:'back'` 指定场上目标。

```js
{
  review:{drops:'collected'},
  loadout:[{item:'完美投影仪',name:'翡翠',row:'bench',slot:1,verified:true}]
}
```

简中标准博弈的好运令牌和特权赋予卡各用一次独立计划。核实已收店、已收完奖励、横排第四格只有一枚目标道具。好运令牌支持上下两种高度，例如 `loadout:[{item:'好运令牌',name:'绯英',row:'back',slot:4,verified:true}]`。上排金色特权赋予卡还需要目标已有三件普通装备，例如 `loadout:[{item:'特权赋予卡',name:'银狼LV.999',row:'front',slot:3,equipped:3,verified:true}]`。脚本只发一次拖动，选项出现后再判断。普通收球和穿装流程不会顺带消耗道具。

默认只投影一次。简中 1280×720 背包下移时，完美投影仪已核实第 3、4 格。第 3 格在实机验证了单张使用，格号以扳手为第 1 格从右向左计数。脚本查找唯一的投影仪图标，不填 `from`，不与穿装、购买或开战混用。若目标已在场上，库存明确且要连用多次，可以一次提交目标和总数。下例只适用于已确认前台第四格是阿哈且有四张投影仪的棋盘。

```js
{
  review:{drops:'collected'},
  loadout:[{item:'完美投影仪',name:'星神★阿哈',row:'front',slot:4,verified:true,copies:4}]
}
```

`copies` 限 1 至 4。连续投影仅支持简中 4.8 标准博弈、已辨明数量的投影仪格位、同一场上目标及有空位的备战席。每次必须确认原目标、库存恰减一及两帧一致的结果。升星亮光只允许等待。阿哈可能先吸收复制，随后才在备战席出现同名角色。不能凭消耗次数推断星级或下次价格。完成或满席时看 `new-bench`、`report.remaining` 和新棋盘。数量跳变、目标变化或回执不全时停止，核清结果再做剩余计划。

普通装备每件仍填首图格号。右侧物品列边框完整时，脚本按格子中心起拖，核对已移除的物品和剩余图标的顺序。飞行动画或悬停造成的徽章抬升不算回执。带阿哈专属标记的组件需按其专属配方处理，不能混入普通穿装。读到 `new-gear` 时本件已核实，继续前先看新物品。

简中标准博弈的「幕后茶歇」使用 `alternate:'tea-break'`。只在已收完掉落、商店完整、价格明确时提交 `buy`、`search` 或 `refresh`。搜卡按本次报价、目标、刷新上限和保留金币执行，命中即停。此页不能开战。遇到「黑市主理人」或骇入选项，先比较当前商品或选项，处理后读取新盘面。

上阵开拓者出现「开拓商店」时，脚本等标题滑入并核对商店代币和底层棋盘，再以 `choiceKind:'trailblazer-store'` 交接。先看免费商品，再按商店专用余额决定是否换购。处理完按新图继续。普通商店里悬停放大的角色卡需要对应的白边、价格、名字和头像同时匹配。

普通节点确认要连续玩时可在开战计划加 `afterBattle:'collect'`。核验普通胜利或[仍可继续的失利](#战后续接)、保存回执、点击一次「继续挑战」、到达下一轮整备后，脚本以新画面独立收掉落，展开商店或停在第一处选择。下一轮不继承购买、替换、开战等动作。终关、出局、剧情、投资选择或其他界面不触发这一段。`preparation`、`stats`、`gather` 分别是开战前、战斗结算和下一轮领取的记录。

整备返回 `mode:'agent'` 时，`handoff.kind:'decision'` 表示有新信息待决定，`review` 表示动作或识别需核实。战斗期间优先调用 `runBattleResume` 或 `runCurrencyResults`。等待其他页面时，`scan` 的 `scope:'battle'` 发现货币战争战果会提前返回 `interruptedBy` 并保留 `matched:false`。刚操作过的旧页留出切换时间。`stats.outcome.capturedAt` 是首次拍到战果的时刻，`transitionMs` 是最后一次拍到战斗至该时刻的间隔，`animationMs` 记录已识别的生命值动画到结果页的时间，`toActionMs` 记录从首个战果到发出首次结算操作的时间。缺少画面时留空。

整备的 `stats.timing` 用毫秒分别记录取帧与验证 `readMs`、本地识别和判断 `planMs`、输入和回执 `inputMs`、主动轮询等待 `pollMs`。进入战斗后从 `preparation.stats.timing` 读取。模型调用、工具外层开销和战斗观察另行计算。

货币战争默认观察 240 秒。接近时限时，只有新的自动战斗画面才可续等 30 秒，通常最长 300 秒。分身从开战或正在战斗的画面续接时启用 `watchLongBattle:true`，最长 600 秒。`stats.battleExtensionMs` 记录续等时长。明确传入 `timeoutMs` 时按指定时限执行。战果动画、待确认按钮、未知画面和已提交的动作不会续时。

### 货币战争图鉴与增量收录

首次进入本赛季时，先在首页核实版本、赛季与模式。将下面的 `book` 换成本局已核实的信息。首次 `currency` 工作流也会在首个通过身份复核的对局帧返回 `indexStatus`。只领奖时不单独开局采集。

```js
const book = {version:'4.8',season:'Voyage Into the Canvas'}
const status = await game.currencyIndex(book)
const strategy = {...book, family:'currency', runMode, kind:'index'}
const page = await game.scan({sessionId,cycleId,observe,scope:'battle',
  expect:'currencyIndex',strategy,onReview})
```

- `check-data-bank` 时在首页打开「数据银行」，优先看 `remaining` 中未核对的分类。角色、羁绊、装备和消耗品、投资策略、投资环境、主角光环分别核对。装备页同时含装备和消耗品。已有条目按需抽查，优先补新名称、缺失字段和变化的效果。已在对局中时，等自然返回首页再补。不要为采集重置存档。
- 图鉴扫描优先用宽 1280 的压缩帧。`view.category` 标识页面，`view.name` 是候选名称。未确定时用 `onReview` 复核局部图。点击翻页与核对详情仍由 Agent 在新画面完成。已核对一个类别后调用 `await game.currencyIndex({...book,op:'checked',kind,confirmed:true})`。检查中断保留未核对的类别。
- `guide` 时直接查「攻略大全」。正常商店和投资页继续传 `strategy`，改用 `kind:'shop'` 或 `kind:'investment'` 及实际 `state`。脚本把确认画面中能读清、资料库缺少的名字加入 `indexStatus.pending`，重复出现只留一条。`review-new` 时就近读详情。完全陌生的字样需要 Agent 读图补名。只看到名字时用 `op:'observe',seen:[{kind,name}]`。

未选择的候选与已选的同等收录。`runCurrencyPreparation` 在现有的已验证画面里收集所有能认出的货位，组末写入，不额外采图。未识别的货位不妨碍其他已核实的卡片留下名称。两张独立完整货架中，同一格的名称与报价一致且与已知基础价格一致，才自动补 `shopCost`。一张图只能登记名称。`indexStatus` 报告看见、补录和待核对项。`gather.indexStatus` 对应下一节点。登录中断时放弃本次缓冲，写入失败时不重发游戏输入。

手读时将整页已核实名称按 `{kind,name}` 汇成 `seen`，用 `game.currencyIndex({version,season,op:"observe",seen})` 记录。投资、补给、商店、装备和主角光环均包含未选、未买和刷新前的候选。补给中的角色和装备分别记录。开拓者始终用通用名，模拟比较不写入资料库。

用 `await game.currencyIndex({...book,runMode:'standard',op:'reference'})` 列出 4.8 标准模式已核实的卡面效果。`op:'lookup'` 传相同的模式、`kind` 和 `name` 后查看 `standard.effect`。`observedPlanes` 仅记录实际见过的位面。`recorded` 与卡面说明有交集，统计时按类别和名字去重。其他模式不套用标准模式效果。 `kind:'shop-effect'` 用于「开幕雷击」等即时生效的商店卡，只读卡面说明，交易时重新看本局报价。

完整读到效果时，按 `{kind,name,effect}` 整理本屏全部可确认的卡，包含未选择的候选。核对版本和文本后，调用 `await game.currencyIndex({...book,runMode:'standard',op:'recordEffects',confirmed:true,entries})`。每批 1 至 100 条，仅保存可复用的中文效果，不能包含账号、昵称或当局选择。追加内容单独放在 `4.8-voyage.effects.json`。相同内容重复写入会跳过，冲突时复核原卡。只有本地补录的条目能在重新核实后用 `replaceConfirmed:true` 更新。只看到名字时仍用 `observe`。
- 先用 `op:'lookup',kind,name` 查当前共享字段。读到可复用的确切事实后写入，下一次比较自动使用。下例中的 `kind`、`name`、`fields` 来自当前详情，可用字段见 [currency-index.mjs](currency-index.mjs)。`source` 选 `data-bank` 或 `in-game`。模式专属效果和临时增益仅用于本局。字段冲突需重新查看原文，核实更正后才附 `replaceConfirmed:true`。`review-storage` 时保留原文件，沿用内置资料并复核建议。

```js
await game.currencyIndex({...book, op:'record', confirmed:true,
  entries:[{kind,name,fields,source:'data-bank'}]})
```

同一插件 home 下的账号共用相同版本的游戏事实。4.7 写入 `currency/4.7-voyage.json`，4.8 写入 `currency/4.8-voyage.json`。4.8 单独记录图鉴核查进度、公开名称线索和本版核实过的内容。旧版资料仍可作对照，遇到不一致时以当前局内详情为准。`referenceVersion` 标记内置资料的版本，`recorded` 为本版已补录条目数。昵称统一为「开拓者」，解锁数量、存档、养成和截图保留在个人目录。图鉴预览不证明账号已解锁或持有。

#### 核对本地收录进度

图鉴的解锁数只反映当前账号。没选的卡可能在游戏中仍是灰色，看到完整效果就照常收录。4.8 简中完整货架中，两个连续独立画面在两秒内读到同一格的角色、基础价格和相同的前后台标志时，可补缺失站位。同批读数冲突时只丢弃该站位，已有记录由详情复核后再更新。

```js
const report = await game.currencyIndex({...book,runMode:'standard',op:'coverage',
  catalogs:[{kind:'currency-equipment',total,unlocked,visible:[
    {kind:'consumable',name:'奇美拉投影仪',unlocked:false}
  ]}]})
```

`total` 和 `unlocked` 填同一版本、同一分类页面的总数和账号解锁数。`visible` 只列本次看清的条目，状态不明省略条目上的 `unlocked`。只查资料库时省略 `catalogs`。`byKind` 分列去重后的已知条目、有结构化字段、有描述和待核验条目。`snapshots` 对比同名条目，列出已知但未解锁、已解锁却未收录以及缺描述的名称。该查询只读，解锁状态留在本次对照里。装备总数含消耗品，不能重计。页面不全时只报可核实名单的匹配数或明确标注估算口径。商店即时效果、遭遇与节点规则单列。

整页查询使用 `op:'lookupMany'`，按画面顺序传入 1 至 100 个 `{kind,name}`。一次读取本地资料，只返回指定项目。未知项保留为 `null`，同名不同类别按各自的效果处理，重复卡保留原顺序。适用于同一轮的装备、备选角色、光环、投资和词缀。查询不登记见闻。

```js
const items = [
  {kind:'currency-equipment', name:'火力风暴潮'},
  {kind:'plot-armor', name:'前台专家'},
  {kind:'lineup-character', name:'灵砂'},
];
const cards = await game.currencyIndex({...book, runMode:'standard', op:'lookupMany', items});
```

如果当前安装的插件只能读取内置说明，在源码项目根目录运行 `node tools/currency-lookup.mjs 4.8 standard 策略/买断制 角色/灵砂 消耗品/奇美拉投影仪`。可用分类为角色、羁绊、装备、消耗品、策略、环境、光环、商店、事件、词缀。版本和模式必须与当局相同。路径沿用插件的 `dataHome()`，先和安装版 `cli.mjs entry` 的 `home` 核对。使用独立目录时为本次进程指定 `STAR_RAIL_ASSISTANT_HOME`。此命令只读共享资料，不开游戏，不调用安装或初始化流程，不变更插件版本。返回 `null` 的位置需核对原画面。

`coverage` 返回的 `catalogTotals` 按各分类汇总。`visible` 统计已看清名称的条目，`matched` 统计其中有本地字段或效果的条目，`withEffect` 只统计有效果说明的条目，`lockedKnown` 只算画面明确标记未收集且本地已有资料的条目。用同一批数据的 `total` 作分母。有未核实名单时，将匹配率标为已证实下限。`unknownStatus` 记录名称可读但解锁状态不清的数量。缺少分类快照或同时提交装备总页和消耗品子页时，汇总返回 `null`，保留分项明细。

### 货币战争局内比较

入画奇航的标准博弈先看局内攻略和已持有的角色，按实际练度选阵容。展开商店后，完整截图至少要有 880 × 495 像素的居中游戏区，建议保留 1280 × 720。用 `view.shop.coins` 读取局内金币余额。识别会同时检查金币图标位置、数字笔画和位数。缺值时由 Agent 确认，切勿按 0 处理。手工提供的 `state.gold` 和画面读数冲突时，`compareCurrencyShop` 会暂停推荐。

4.8 英文商店里，商品栏可能遮住整备页的标题。脚本用商店标题、刷新、收起和出战四处标签交叉核对。对每个卡位，先在已核实的 58 个角色中匹配头像的明暗变化，再独立验证标价。已读出的 `view.shop.offers` 使用中文名，`id` 从左至右为 `s1` 至 `s5`。名称接近、价格不符、折扣、售罄或画面被挡时可能只得到部分结果。优先复核 `unresolved` 中的槽位和准备购买的角色。仅凭剩余金币不能判断卡牌，不能把未读清的卡位视为已售罄。

同一货架的普通购买可合并核对售罄格、扣款与人员，涉及升星时单独核对升星结果。免费刷新、花金币刷新与买经验分别核对报价。遇到自动换货的商店，等待货架更新完成，重新核对角色后再买。站位和商店读数都不直接触发操作。

`shop` 扫描还要传 `state.owned` 和 `state.starReady`（已持有、买下即升星）。按需给出停止追卡的 `finished`、正在追的 `chasing`、可上阵人数 `openSlots` 及差一人的羁绊 `oneShort`。对照 `view.shop.soldOut`、`unresolved` 和 `view.advice`。售罄跳过，缺名或价格不清则复核。同一批买牌后一起复核棋盘与余额，合星时重新定位备战席。主角光环和装备可传上场伤害排名 `previousDamageRank`。辅助装需核对 `targetsAlly`，限制回能的装备核对 `needsEnergy`。

有本人的私有角色档案时，先核对相同账号和角色形态。用 `await game.inspectCurrencyRoster(roster,{accountVerified:true,version,names,current})` 比对基础面板六项和星魂。`current` 中标明本局的 `source`、`position`、`base`、`eidolon` 和已核实的 `requiredEidolon` 或实际 `traceLevel` 与 `trialTraceLevel`，确认后传 `verified:true`。只把返回的 `builds` 放进 `state.builds`。无档案时也可从本局直接核实同样的生效条件。试用、未确认或站位不符不加分。

任务页与对话可直接用 `game.scan({sessionId, cycleId, observe, scope: 'story', expect: 'story'})`。默认全页识别沿用 `field` 和 `missions` 的路由，在 `view.story` 补充信息。蓝色导航和跳过候选不能确定任务归属，先核实任务名和用户的剧情授权。

当实训页的礼盒光效遮住定位横条，或对勾颜色与红点相近时，`game.scan` 可分别复核两个页签、活跃度数字和五个图标。只有补充复核通过的读数标注 `view.readOnly: true`，不提供点击坐标或任务卡结论。实际领奖仍用 `runDailyClaims` 重新采集并核对控件。

连续搜索只在两次确认同一货架后交回目标。`hits` 保留命中货位、名称和实际报价。需要几张和买后是否继续刷新由 Agent 结合本局判断。`reserve` 约束整份计划，`search.reserve` 只限制刷新。

编排整备时，出售与上阵不能同时使用同一个原备战席格。普通新购可用商店货位指代，合成升星后按实际落点处理。若预检列出同批其他升星格，先核清每名拟售角色的星级、返还报价和保留名单。站位冲突时以当前形态和生效位置为准。

### 升级筹款与追星

4.8 简中标准博弈的 `boardNotes.levelBudget` 给出当前经验、下一级总经验、缺口、整笔数、总价和按现有余额还差的金币。识别不清或等级与分母不匹配时省略。先核实本局投资的附加扣费，再把计划内购卡、付费刷新和保留金额一起算进去。读数只供判断，脚本不会因此自动点击经验或出售。

```js
const budget = await game.currencyFunding({
  coins: 52, experienceLeft: 62, xpSurcharge: 0,
  purchases: 0, paidRolls: 0, reserve: 0,
  sales: [{from: 1, refund: 4}, {from: 2, refund: 4}, {from: 3, refund: 11}],
  keep: [3]
})
// xpBuys 16，xpCost 64，maxCoins 60，shortfall 4，feasible false
```

`sales` 填 Agent 考虑的完整卖出名单与返价，`keep` 排除要保留的格。脚本只合计这一份计划的花费与余额。未收的奖励和可能刷出的牌都不计收入。

Agent 结合已有张数、升星进度、复制机会、交易效果和剩余战斗决定卖谁。需要确保本批出售后能升级到指定目标时，可传 `keep:[3]` 与 `review.fundLevel:{levelTo:10,experienceLeft:62,from:3}`。只验证等级、保留格与整笔预算。

主角选择未完成时先处理主角槽，再给普通整备提交穿装计划。分身简中 4.8 标准博弈可按[本地整备说明](../native/README.md)单独传 `rolePreview`。核清整张卡、角色适配与场上物理格号后，未选卡时加 `selectCard:true` 一次完成选卡和拖入预览，卡已高亮时省略该字段。看新图核对主角槽后再确认。若选了「共生战衣」，按新图重新清点装备，普通三格锁定和左上角特殊改件槽分开判断。

分身简中 4.8 标准晋升赛的投资三选一，先核对整页、局内攻略和当局效果。确定要选的卡后，在尚未高亮的页面单独传 `investmentPick:{side:'middle',name:'长期主义',verified:true}`，可选 `left`、`middle`、`right`。脚本核实两次原卡，选中后比对三张图标、标题和说明，要求同一格高亮且确认按钮已亮的两帧才提交。提交后如仍显示原选择，脚本在 2.4 秒内最多只读 7 帧。查看 `stats.postReads` 和 `stats.nextPage`，下一页若为 `investment` 就重新比较新选项，若为 `preparation` 就按新棋盘整备。切换未核实时先读新画面，已提交的确认不重发。

同一模式的双卡「遭遇节点」先比较难度、奖励、生命值和阵容。若还要核对敌人详情或刷新，留在选择页。路线已确定且两边奖励数量清晰时，可在未选中的首图单独传 `encounterPick:{side:'left',tier:2,verified:true}`。`side` 取 `left` 或 `right`，`tier` 填该路线的难度标记数 1 到 4。脚本检查两侧难度、奖励图和数量，连续两帧核对选中边框及「选择」后提交。只处理本次路线。若已发 `encounter-select` 而未发 `encounter-confirm`，先看高亮和奖励。已提交就核对新页面。后续整备使用 `review.node:'encounter'`。

同一模式的「补给阶段」在 0/1 首图核对五组候选和刷新机会。刷新可用时，Agent 在同一次判断里比较拿下当前最合适的组合和放弃整页重刷的收益与风险。刷新后再看新候选，脚本不自行刷新。选择当前组合时单独传 `supplyPick:{slot:3,name:'千冶·刃',item:'折叠小刀',verified:true}`。从左往右编号 1 至 5。角色名和装备名由 Agent 读图填写，脚本绑定位置与五张卡的头像、名称区域和物品图标。点选后先等闪光退去。补给页在首帧稳定前按 1.5 秒的时间上限等待，避免高帧率下提前交回。连续两帧核对同一格高亮、1/1 计数和确认按钮才提交。如果只返回 `supply-select`，先核对当前画面。出现 `supply-confirm` 后不再点确认。刷新、已选、多选和后续整备另作决策。

需要优先提高本场战力时，例如再输一场就可能出局，可给 `shop` 传入本轮专用的 `state.powerNow`。不根据血量猜测交易策略。未启用时继续按普通攻略和追卡目标比较。

```js
state.powerNow = {
  field: ['飞霄', '真珠', '风堇'], // 当前上场且已经核实的角色，必须在 owned 中
  deploy: ['知更鸟'],             // 可选，确认本轮可直接补位或替换
  twoAway: ['风堇']              // 可选，当前上场且还要买两张才升星
}
```

只把场上可直接升星的角色、明确能上场的人选和已核实同店可成对升星的两张牌列为即时补强。允许实际阵容包含攻略以外的角色。单买一张只能囤牌时，`impact:'bench'` 不增加分数。需要两张且当前店只有一张时，按当次报价列出买后可用余额和再刷新一次买同价卡的最低需求。两张同店可负担时，`impact:'pair'` 和 `pair.otherId` 给出另一个货位，`pair.cost` 为两张合计。核对实际升星与仓位后再下达计划，建议本身不会购卡。若有免费刷新、变价、装备或特殊投资，以当局效果为准。每次阵容变化后更新 `owned`、`starReady` 和 `powerNow`。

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
