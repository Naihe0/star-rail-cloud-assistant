import { isRoomInteractionResult, runUniverseNavigation } from './universe-navigation.mjs';
import { createRoomInspector } from './universe-room-vision.mjs';

const activeTabs = new WeakSet();

// Use the same tab, observed auth/blocker and full viewport JPEG as the main
// universe workflow. Keep only representative states; write them after the last
// input so local disk access cannot expire an otherwise usable control frame.
export async function driveUniverseRoom({
  goal, tab, observe, record, roomKey, onStep, turn, inspect, maxActions, signal, now, wait, continuous,
}) {
  if (!tab?.pressKey || !tab.getAXState || typeof observe !== 'function') {
    throw new TypeError('A bound game tab and its current screenshot observer are required.');
  }
  if (activeTabs.has(tab)) throw new Error('Room navigation is already running on this tab.');
  activeTabs.add(tab);
  try {
    if (!inspect) {
      inspect = createRoomInspector({ objective: goal });
    }
    let interacted = false;
    const samples = new Map();
    const result = await runUniverseNavigation({
      goal, inspect, maxActions, signal, now, wait, continuous,
      observe: () => observe(tab),
      press: async (key, durationMs) => {
        await tab.pressKey(null, key, { durationMs });
        if (key === 'f') interacted = true;
        await tab.getAXState({ emit: false });
      },
      turn: turn && (async (direction, offset) => {
        await turn(direction, offset);
        await tab.getAXState({ emit: false });
      }),
      onStep: async (entry, frame, view) => {
        if (record && ['room', 'choice'].includes(view?.scene)) {
          const exitObscured = goal === 'wealthDoor' && !view.target && view.blockingMachine?.kind === 'wealthMachine';
          const phase = view.scene === 'choice' ? (view.uiKind ?? 'choice') :
            (view.prompt ?? (view.target ? 'approach' : exitObscured ? 'exit-behind-machine' : 'no-target'));
          const stateKey = JSON.stringify(['universe.room', roomKey ?? '', goal, view.scene, phase]);
          if (!samples.has(stateKey)) {
            samples.set(stateKey, { jpeg: frame.jpeg, auth: frame.auth, stateKey,
              reason: interacted && isRoomInteractionResult(goal, view) ? 'action-result' : 'screen-change' });
          }
        }
        if (onStep) await onStep(entry, frame, view);
      },
    });

    const sampled = [];
    if (result.mode !== 'stop') {
      for (const sample of samples.values()) {
        try {
          sampled.push({ stateKey: sample.stateKey, status: await record(sample) });
        } catch (error) {
          sampled.push({ stateKey: sample.stateKey, status: 'error', message: String(error?.message ?? error) });
        }
      }
    }
    return { ...result, sampled };
  } finally {
    activeTabs.delete(tab);
  }
}
