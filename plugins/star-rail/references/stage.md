# 普通开拓力

先核对普通余额、加成、目标、等级、次数、报价、快捷补充和队伍。偏好只参与排序。未明确指定时使用当前已确认能完成的队伍。先核实快捷补充关闭，绝不选后备、燃料、星琼或其他替代资源。无法区分时停止输入。

先用 `game.scan({sessionId,cycleId,observe,scope:'stage',afterInputAt})` 检查设置页。优先使用 connect 返回的 batch。它为本批创建独立的 daily 工作流，只允许一次设置、一次入场和确实出现的敌人接触。一次挑战界面没有可调次数时，核实单次报价。没有显示双倍活动且确认普通场次时填 0。有加成就按已核实的剩余次数填。

```js
const run = batch({sessionId,cycleId,kind,stageId,teamPresetId,runs,budget})
let ticket = await run.review()
if(ticket.jpeg) await nodeRepl.emitImage(ticket.jpeg)
// at 是该压缩图上按钮文字中心的 [x,y]。anchors 是至少两块独立的
// [x,y,宽,高]，框紧标题、报价数字、次数和快捷补充状态等静态文字。
let result = await run.submit({reviewId:ticket.reviewId,phase:'setup',stageId,kind,at,anchors,
  ordinaryPower,selectedRuns,quotedCost,powerSource:'ordinary',quickRefill:false,doubleRemaining})
```

实际读到并核实的字段才可传入。只读画面不点击，出现补充选项先核对。每次 submit 会重新取帧，核对同一账号、周期、尺寸、按钮和锚点并将坐标换算至标签点击空间。90 秒内一次使用。失败原因 frame-changed 时要重新 review。遇到未知报价和控件不得绕开核验。

setup 返回 daily.startStage 后等待队伍页，重新 `ticket=await run.review()` 并看图，重新选本帧的 at 和 anchors，至少框住队伍和挑战按钮文字。party 页使用同样的字段并加 `phase:'party',selectedPresetId,teamVerified:true`。仅当当前队伍页没有重列报价，且上一步同副本同次数的报价在三分钟内、当前已逐项确认依然适用时，允许用 `sameQuote:true` 继承那次的余额、报价、次数、来源和加成，保留所有本页可见的字段。有相反证据立即停。已进入战斗则省略后续输入。确实需要主动接敌时再复核新图，传入 `{reviewId:ticket.reviewId,phase:'encounter',stageId,kind,at,anchors,enemyVerified:true}`。

普通遗器和位面饰品每次 40，花萼每次 10。每批需同时满足实际普通余额和用户预算。开战后核对自动战斗，用 game.watchBattle 观察，或用 `game.runBattleResume({sessionId,cycleId,observe,afterInputAt,family:kind,selectedStageId:stageId})` 处理胜利结算。按实际胜利、奖励回执和新余额核对，考虑自然恢复，未确认不得重复入场。
