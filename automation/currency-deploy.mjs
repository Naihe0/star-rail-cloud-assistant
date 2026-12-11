import { setTimeout as sleep } from 'node:timers/promises';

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
  const cdp = await cloudTab.capabilities.get('cdp');
  let [x, y] = fromBench;
  const put = (type, button, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1,
  });
  await put('mouseMoved', 'none', 0);
  try {
    await put('mousePressed', 'left', 1);
    await wait(300);
    for (let step = 1; step <= 12; step++) {
      x = Math.round(fromBench[0] + (toEmptySlot[0] - fromBench[0]) * step / 12);
      y = Math.round(fromBench[1] + (toEmptySlot[1] - fromBench[1]) * step / 12);
      await put('mouseMoved', 'left', 1);
      await wait(35);
    }
    await wait(180);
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
