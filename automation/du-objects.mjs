import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { resizeViewport } from './tab-observer.mjs';
import { inspectDuRoom, createDuRoomInspector } from './du-room.mjs';
import { inspectCombatFrame } from './universe-encounter.mjs';

// Candidate floors only. A bounding box cannot indicate an unlocked door,
// an unopened chest, the chosen event colour or permission to cast.
export const floors = Object.freeze({ door: .40, chest: .25, enemy: .30, entity: .40 });
const family = { door: 'door', wealthDoor: 'door', wealthChest: 'chest',
  event: 'entity', goldEvent: 'entity', wealthMachine: 'entity' };

export function candidates(rows) {
  if (!Array.isArray(rows) || rows.length > 24) return [];
  return rows.filter(row => {
    if (!row || !Object.hasOwn(floors, row.kind) || !Number.isFinite(row.score) ||
        row.score < floors[row.kind] || row.score > 1 || !Array.isArray(row.box) ||
        row.box.length !== 4 || !Array.from(row.box).every(x => Number.isFinite(x) && x >= 0 && x <= 1)) return false;
    const [a,b,c,d] = row.box;
    return c-a > .012 && d-b > .03 && c-a < .85 && d-b < .98 && (a+c)/2 > .08 &&
      (a+c)/2 < .92 && (b+d)/2 > .10 && (b+d)/2 < .85;
  });
}

function agrees(boxes, kind, target) {
  if (!target || !Number.isFinite(target.size) || target.size <= 0 || target.size > 1) return false;
  return boxes.some(({ kind: label, box: [a,b,c,d] }) => label === kind &&
    Math.abs(target.x - (a+c)/2) <= Math.min(.08, .018 + (c-a)*.38) &&
    target.y >= b-.025 && target.y <= d+.025 &&
    target.size >= (d-b)*.35 && target.size <= (d-b)*2.8);
}

const key = { door:'door', wealthDoor:'door', wealthChest:'chest', event:'event', goldEvent:'event' };
function roomGoal(view, chestOpened) {
  if (!view?.index || view.index === 13 || view.prompt || view.kind !== 'room' || view.doorOccluded) return;
  if (view.roomKind === 'wealth') return chestOpened ? 'wealthDoor' : 'wealthChest';
  if (['occurrence', 'aberration'].includes(view.roomKind) && !view.door) return view.event?.kind ?? 'event';
  if (['combat','respite','blank','reward','occurrence','aberration','store'].includes(view.roomKind)) return 'door';
}

// All geometry returned to navigation comes from the room inspector. The
// detector chooses where to recheck a missing anchor on this same viewport.
export function createDuObjectAssist(detect, { roomRule = inspectDuRoom, combatRule = inspectCombatFrame } = {}) {
  const rewardPanel = createDuRoomInspector({ objective: 'event' });
  const stats = { calls: 0, errors: 0, reads: 0, matched: 0, recovered: 0, ms: 0,
    candidates: { door: 0, chest: 0, entity: 0, enemy: 0 } };
  let failed = false;
  async function detectFrame(jpeg) {
    if (failed) return [];
    const start = performance.now();
    stats.calls++;
    try {
      const boxes = candidates(await detect(jpeg));
      for (const b of boxes) stats.candidates[b.kind]++;
      return boxes;
    } catch {
      failed = true;
      stats.errors++;
      return [];
    } finally { stats.ms += Math.round(performance.now() - start); }
  }
  function prove(rgba, boxes, goal, index, domain, selecting = false) {
    if (index === 13 || !domain || !index || !key[goal] || !boxes.some(b => b.kind === family[goal])) return;
    // The detector sees the whole placard even when particles break its
    // coloured horizontal runs. Seed the existing two-rail artwork matcher
    // on the original image. Never infer colour or an F prompt from a box.
    if (domain === 'reward' && goal === 'event') {
      const entities = boxes.filter(b => b.kind === 'entity');
      // One panel remains after the first event in a paired Reward room.
      // In either layout require the artwork, rails and detector to agree.
      if (entities.length === 2 || entities.length === 1) {
        for (const candidate of entities.sort((a,b) => Math.abs(a.box[0]+a.box[2]-1)-Math.abs(b.box[0]+b.box[2]-1))) {
          if (candidate.score < .68) continue;
          const [x1,y1,x2,y2] = candidate.box;
          for (const variant of ['purple', 'green', 'flame', 'moon', 'theatre']) {
            const hint = { kind: goal, x: (x1+x2)/2, y: (y1+y2)/2, variant,
              size: (y2-y1) * Math.max(1, rgba.height * 16 / (rgba.width * 9)) };
            stats.reads++;
            const r = roomRule(rgba, undefined, goal, hint);
            if (r?.index === index && r.roomKind === domain && !r.prompt && !r.door && !r.chest &&
                r.event?.variant === variant && agrees([candidate], 'entity', r.event)) {
              stats.recovered++;
              return { ...r.event };
            }
          }
        }
      }
      if (entities.length !== 1 || entities[0].score < .65) return;
      const [x1,y1,x2,y2] = entities[0].box;
      const hint = { kind: goal, x: (x1+x2)/2, y: (y1+y2)/2, variant: 'blue', modelProposal: true,
        size: (y2-y1) * Math.max(1, rgba.height * 16 / (rgba.width * 9)) };
      stats.reads++;
      const result = roomRule(rgba, undefined, goal, hint);
      if (result?.index === index && result.roomKind === domain && !result.prompt && !result.door &&
          !result.chest && result.event?.variant === 'blue' && agrees(entities, 'entity', result.event)) {
        stats.recovered++;
        return { ...result.event };
      }
      return;
    }
    if (['occurrence', 'aberration'].includes(domain) && family[goal] === 'entity') {
      for (const candidate of boxes.filter(b => b.kind === 'entity').slice(0, 2)) {
        const [x1,y1,x2,y2] = candidate.box;
        const hint = { kind: goal, x: (x1+x2)/2, y: (y1+y2)/2,
          ...(goal === 'event' && candidate.score >= .72 ? { modelProposal: true } : {}),
          ...(goal === 'event' && candidate.score >= .72 && y2-y1 >= .20 ? { variant: 'red' } : {}),
          size: (y2-y1) * Math.max(1, rgba.height * 16 / (rgba.width * 9)) };
        stats.reads++;
        const result = roomRule(rgba, undefined, goal, hint);
        if (!result || result.index !== index || result.roomKind !== domain || result.door ||
            result.prompt || result.doorOccluded || result.blockingMachine) return;
        if (result.event?.kind === goal && agrees([candidate], 'entity', result.event)) {
          stats.recovered++;
          return { ...result.event };
        }
      }
    }
    for (const width of [1080, 960]) {
      if (width >= rgba.width) continue;
      stats.reads++;
      const result = roomRule(resizeViewport(rgba, width), undefined, goal === 'goldEvent' ? goal : undefined);
      if (!result) continue;
      if (result.index !== index || result.roomKind !== domain || result.prompt || result.doorOccluded) return;
      if (goal === 'wealthDoor' && (result.chest || result.blockingMachine)) return;
      if (key[goal] === 'event' && result.door) return;
      const target = result[key[goal]];
      const expected = selecting && goal === 'event' && target?.kind === 'goldEvent' ? 'goldEvent' :
        goal === 'wealthDoor' ? 'door' : goal;
      if (!target || target.kind !== expected) continue;
      if (agrees(boxes, family[goal], target)) {
        stats.recovered++;
        return { ...target };
      }
    }
  }
  return {
    stats,
    // Some Wealth layouts credit fragments directly, with no reward panel.
    // Only called after a named chest interaction. Require the open centre
    // door and two separate machines, and veto even a weak remaining chest.
    async clearedChest(jpeg, index) {
      const r = roomRule(await decodeTrainingJpeg(jpeg));
      if (r?.kind !== 'room' || r.roomKind !== 'wealth' || r.index !== index || r.prompt ||
          r.chest || r.blockingMachine || r.doorOccluded || r.door?.kind !== 'door' ||
          !(Math.abs(r.door.x - .5) < .055 && r.door.size >= .12 && r.door.size < .30)) return false;
      const boxes = await detectFrame(jpeg);
      if (boxes.some(b => b.kind === 'chest') ||
          !agrees(boxes.filter(b => b.score >= .8), 'door', r.door)) return false;
      // At the station the status panel covers most of the left cabinet.
      // Require both silhouettes as well as the independently verified
      // base, card stack, ticket gates, central door and bare floor.
      if (r.clearedStation) {
        const machines = boxes.filter(b => b.kind === 'entity' && b.box[1] < r.door.y + .04 &&
          b.box[3] > r.door.y && b.box[3] - b.box[1] > .2);
        if (machines.length === 2 && machines.some(b => b.score >= .45 && b.box[2] < r.door.x - .14) &&
            machines.some(b => b.score >= .72 && b.box[0] > r.door.x + .14)) return true;
      }
      const sides = boxes.filter(b => b.kind === 'entity' && b.score >= .75 &&
        b.box[1] < r.door.y + .04 && b.box[3] > r.door.y && b.box[3]-b.box[1] >= .12);
      // The party HUD can hide the left machine. The court rule has then
      // checked its blue base, the right cabinet, the doorway and bare floor.
      if (r.clearedCourt && sides.length === 1 && sides[0].score >= .9 &&
          sides[0].box[0] > r.door.x + .10 && sides[0].box[3]-sides[0].box[1] > .19) return true;
      return sides.length === 2 && sides.some(b => b.box[2] < r.door.x - .06) &&
        sides.some(b => b.box[0] > r.door.x + .06);
    },
    async room(view, frame, snapshot) {
      if (view?.kind !== 'room' || !view.roomKind || !view.index || view.prompt ||
          view.index !== snapshot.index || snapshot.nextDomain) return view;
      const boxes = await detectFrame(frame.jpeg);
      // In Reward domains a locked door often sits behind the floating card.
      // Single-card geometry or paired artwork must verify an entity.
      // A door box alone never establishes that the gate has opened.
      if (view.roomKind === 'reward' && !view.door && !view.event && !view.chest &&
          boxes.some(b => b.kind === 'entity')) {
        const panel = await rewardPanel(frame.jpeg);
        stats.reads++;
        if (boxes.filter(b => b.kind === 'entity').length === 1 && panel.scene === 'room' && !panel.uiKind && !panel.prompt &&
            agrees(boxes.filter(b => b.score >= .65), 'entity', panel.target)) {
          stats.recovered++;
          return { ...view, event: { ...panel.target, kind: 'event' },
            detection: { boxes, recovered: 'event' } };
        }
        const event = prove(frame.rgba, boxes, 'event', view.index, 'reward', true);
        if (event) return { ...view, event, detection: { boxes, recovered: 'event' } };
      }
      const goal = roomGoal(view, snapshot.chestOpened);
      const field = key[goal];
      const info = { boxes };
      if (goal && view[field] && agrees(boxes, family[goal], view[field])) stats.matched++;
      if (goal && !view[field] && !view.blockingMachine && !view.boss) {
        const target = prove(frame.rgba, boxes, goal, view.index, view.roomKind, true);
        if (target) return { ...view, [field]: target, detection: { boxes, recovered: target.kind } };
      }
      return { ...view, detection: info };
    },
    async navigate(view, jpeg, goal, index, domain) {
      if (view?.scene !== 'room' || view.prompt || view.uiKind || view.sidePrompt ||
          view.blockingMachine || !family[goal] || !domain || index === 13) return view;
      if (view.roomKind !== domain && !(['occurrence', 'aberration'].includes(domain) && view.roomKind === 'gymOccurrence')) return view;
      if (view.target) return view;
      const boxes = await detectFrame(jpeg);
      if (!boxes.some(b => b.kind === family[goal])) return view;
      const target = prove(await decodeTrainingJpeg(jpeg), boxes, goal, index, domain);
      if (!target) return view;
      return { ...view, target: { ...target, kind: goal }, detection: { boxes, recovered: goal } };
    },
    async combat(view, jpeg) {
      if (view?.scene !== 'combatRoom' || view.canUseTechnique || !view.layout ||
          !view.silverWolf || !view.summon || !(view.techniquePoints > 0)) return view;
      const boxes = (await detectFrame(jpeg)).filter(b => b.kind === 'enemy');
      if (boxes.length < 2 || !boxes.some(a => boxes.some(b => a.box[2] < b.box[0]))) return view;
      const rgba = await decodeTrainingJpeg(jpeg);
      for (const width of [1080, 960]) {
        if (rgba.width <= width) continue;
        stats.reads++;
        const next = combatRule(resizeViewport(rgba, width));
        if (next?.scene === 'combatRoom' && next.layout === view.layout &&
            next.techniquePoints === view.techniquePoints && next.canUseTechnique &&
            next.normalEnemies.includes('left') && next.normalEnemies.includes('right')) {
          stats.recovered++;
          return { ...next, detection: { boxes, recovered: 'enemy' } };
        }
      }
      return view;
    },
  };
}
