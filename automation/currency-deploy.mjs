import { setTimeout as sleep } from 'node:timers/promises';
import { checkCurrencyPlacement } from './currency-roles.mjs';

// Agent selects one visible bench unit and an empty formation slot in the same
// full-frame capture. cloudTab and gameTab are two handles to the same game tab.
export async function deployFromBench(cloudTab, gameTab, frame, { now = Date.now, wait = sleep } = {}) {
  const { width, height, fromBench, toEmptySlot, count, capacity } = frame;
  const age = now() - frame.capturedAt;
  const inside = point => Array.isArray(point) && point.length === 2 &&
    point.every(Number.isSafeInteger) && point[0] >= 0 && point[0] < width &&
    point[1] >= 0 && point[1] < height;
  if (frame.screen !== 'preparation' || frame.auth !== 'ready' || frame.blocker !== 'none' ||
      frame.coordinateSpace !== 'tab-click' || !Number.isSafeInteger(frame.capturedAt) ||
      !Number.isFinite(age) || age < 0 || age > 15_000 ||
      !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      !Number.isSafeInteger(count) || !Number.isSafeInteger(capacity) || count < 0 || count >= capacity ||
      !inside(fromBench) || !inside(toEmptySlot) ||
      (fromBench[0] === toEmptySlot[0] && fromBench[1] === toEmptySlot[1])) {
    throw new Error('需要从当前整备截图核对上阵人数、后备角色和空位。');
  }
  // The destination is measured on the closed board. Never let a mismatched
  // declared row bypass a unit's actual on/off-field restriction.
  const scale=Math.min(width/880,height/495);
  const targetY=(toEmptySlot[1]-(height-scale*495)/2)/scale;
  const row=Math.abs(targetY-183)<31 ? 'front' : Math.abs(targetY-300)<31 ? 'back' : null;
  const check=checkCurrencyPlacement({...frame,row});
  if (frame.shopOpen!==false || (frame.row!==undefined && frame.row!==row) ||
      check.status!=='compatible') throw new Error('整备时先收起商店，核对角色详情和目标行。');
  // On a bound browser, use one native gesture. Never pre-move or repeat
  // the drag on a missing acknowledgement. Read the new board first.
  if (typeof gameTab.drag==='function') {
    try { await gameTab.drag(fromBench,toEmptySlot); }
    finally { await gameTab.getAXState({emit:false}); }
    return {expectedCount:count+1};
  }
  const cdp = await cloudTab.capabilities.get('cdp');
  const careful=frame.dragPace==='careful';
  const distance=Math.hypot(toEmptySlot[0]-fromBench[0],toEmptySlot[1]-fromBench[1])/scale;
  const steps=careful ? 12 : Math.max(6,Math.min(10,Math.ceil(distance/50)));
  let [x, y] = fromBench;
  const put = (type, button, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1,
  });
  await put('mouseMoved', 'none', 0);
  try {
    await put('mousePressed', 'left', 1);
    await wait(careful?300:150);
    for (let step = 1; step <= steps; step++) {
      x = Math.round(fromBench[0] + (toEmptySlot[0] - fromBench[0]) * step / steps);
      y = Math.round(fromBench[1] + (toEmptySlot[1] - fromBench[1]) * step / steps);
      await put('mouseMoved', 'left', 1);
      await wait(careful?35:18);
    }
    await wait(careful?180:90);
  } finally {
    try {
      await put('mouseReleased', 'left', 0);
    } finally {
      await gameTab.getAXState({ emit: false });
    }
  }
  // A new screenshot must confirm this count before the next drag or battle.
  return { expectedCount: count + 1 };
}
