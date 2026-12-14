import assert from 'node:assert/strict';
import test from 'node:test';
import jpeg from 'jpeg-js';
import { roomGlyphs } from './du-room-text.mjs';
import { createDuRoomInspector, inspectDuRoom } from './du-room.mjs';
import { roomTemplates } from './universe-room-templates.mjs';

function room(index, title, { pad = 27, hud = true, denominator = true, plane } = {}) {
  const width = 880 + 2 * pad, height = 495;
  const image = { width, height, data: new Uint8Array(width * height * 4) };
  function box(x, y, w, h, rgb) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        image.data.set(rgb, ((y + j) * width + x + i + pad) * 4);
      }
    }
  }
  function label(name, x, y = 8) {
    const [w, source] = roomGlyphs[name] ?? Object.entries(roomGlyphs)
      .find(([key]) => key.startsWith(name + '-'))[1];
    const gray = Buffer.from(source, 'base64');
    for (let i = 0; i < gray.length; i++) {
      box(x + i % w, y + Math.floor(i / w), 1, 1, [gray[i], gray[i], gray[i]]);
    }
  }
  function stamp(name) {
    const { box: [x, y, w, h], grid: [cols, rows], pixels } = roomTemplates[name];
    const gray = Buffer.from(pixels, 'base64');
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const v = gray[Math.floor(j * rows / h) * cols + Math.floor(i * cols / w)];
        box(x + i, y + j, 1, 1, [v, v, v]);
      }
    }
  }
  const banner = plane ?? (index <= 4 ? 'first' : index <= 9 ? 'second' : 'third');
  const slash = { first: 95, second: 107, third: 103 }[banner];
  label(banner, 27);
  label(String(index), slash - (index >= 10 ? 13 : 7));
  if (denominator) label(banner === 'first' ? 'slash' : 'sep', slash);
  if (title) label(title, slash + 32);
  if (hud) {
    stamp('hudExit');
    stamp('hudIndex');
  }
  return { image, box, stamp, label };
}

test('room number and title are independent reads, both HUD icons and /13 are required', () => {
  for (const [index, kind] of [[1, 'combat'], [2, 'occurrence'], [3, 'reward'], [4, 'boss'],
    [5, 'wealth'], [6, 'combat'], [7, 'wealth'],
    [8, 'blank'], [9, 'boss'], [10, 'occurrence'], [11, 'combat'], [12, 'respite'], [13, 'boss']]) {
    const view = inspectDuRoom(room(index, kind).image);
    assert.equal(view?.roomKind, kind);
    assert.equal(view.index, index);
    assert.equal(view.prompt, null);
  }
  assert.equal(inspectDuRoom(room(6, null).image)?.roomKind, null);
  assert.equal(inspectDuRoom(room(3, 'combat', { plane: 'second' }).image)?.index, null);
  assert.equal(inspectDuRoom(room(7, 'wealth', { plane: 'first' }).image)?.index, null);
  assert.equal(inspectDuRoom(room(7, 'wealth', { hud: false }).image), null);
  assert.equal(inspectDuRoom(room(7, 'wealth', { denominator: false }).image), null);
  assert.equal(inspectDuRoom(null), null);
  assert.equal(inspectDuRoom(room(2, 'reward').image, {}), null);
});

test('the third plane can decode two digits and reject a missing prefix', () => {
  for (const unit of [1, 2, 3]) {
    const { label, box, image } = room(10, 'combat');
    label(String(unit), 96);
    assert.equal(inspectDuRoom(image)?.index, 10 + unit);
    box(90, 8, 6, 10, [0, 0, 0]);
    assert.equal(inspectDuRoom(image)?.index, null);
  }
});

test('a short Boss match on the Respite floor cannot start a boss encounter', () => {
  const bright = room(12, 'respite');
  bright.label('respite-greenWide', 135);
  drawDoor(bright, 461, 170);
  const respite = inspectDuRoom(bright.image);
  assert.equal(respite.index, 12);
  assert.equal(respite.roomKind, 'respite');
  assert.equal(respite.door?.kind, 'door');
  const { image, label } = room(10, 'boss');
  label('2', 96);
  const conflict = inspectDuRoom(image);
  assert.equal(conflict.index, 12);
  assert.equal(conflict.roomKind, null);
  label('3', 96);
  assert.equal(inspectDuRoom(image)?.roomKind, 'boss');
});

function drawDoor({ box }, center, cy) {
  box(center - 50, cy - 45, 100, 90, [222, 94, 168]);
  box(center - 3, cy - 45, 7, 90, [32, 32, 32]);
  for (const cx of [center - 30, center + 30]) {
    for (let y = -14; y <= 14; y++) {
      for (let x = -14; x <= 14; x++) {
        const d = Math.hypot(x, y);
        if (d < 14) box(cx + x, cy + y, 1, 1, d < 10 ? [5, 5, 5] : [245, 245, 245]);
      }
    }
  }
}

test('ring pairs on the character or equation list cannot be the room exit', () => {
  function rings(cy, side, center = 360) {
    const frame = room(4, 'boss');
    if (side) {
      frame.label('sideKey', 498, 277);
      frame.label(side, 531, 276);
    }
    drawDoor(frame, center, cy);
    return inspectDuRoom(frame.image);
  }
  assert.equal(rings(150).door?.kind, 'door');
  assert.equal(rings(310).door, null);
  assert.equal(rings(184, null, 80).door, null);
  for (const name of ['reviver', 'workbench']) {
    const side = rings(150, name);
    assert.equal(side.prompt, name);
    assert.equal(side.door?.kind, 'door');
  }
});

test('door tracking treats non-door prompts as obstacles and requires the named F key', async () => {
  const inspect = createDuRoomInspector({ objective: 'door' });
  const field = room(9, 'boss');
  const observe = () => inspect(jpeg.encode(field.image, 90).data);
  drawDoor(field, 440, 158);
  const free = await observe();
  assert.equal(free.target?.kind, 'door');
  assert.equal(free.prompt, null);
  field.label('sideKey', 498, 277);
  field.label('workbench', 531, 276);
  const bypass = await observe();
  assert.equal(bypass.sidePrompt, 'workbench');
  assert.equal(bypass.target?.kind, 'door');
  assert.equal(bypass.prompt, null);
  field.box(495, 267, 220, 32, [0, 0, 0]);
  field.stamp('promptKey');
  const unknown = await observe();
  assert.equal(unknown.uiKind, 'unverifiedInteraction');
  assert.equal(unknown.target, null);
  assert.equal(unknown.prompt, null);
  field.stamp('doorPrompt');
  assert.equal((await observe()).prompt, 'door');
});

test('a fading title may reuse only a verified name for the same room and current door', async () => {
  const inspect = createDuRoomInspector({ objective: 'door' });
  const scan = async (index, title, center) => {
    const field = room(index, title);
    if (center) drawDoor(field, center, 158);
    return inspect(jpeg.encode(field.image, 90).data);
  };
  assert.equal((await scan(8, null, 440)).target, null);
  assert.equal((await scan(8, 'blank', 440)).target?.kind, 'door');
  assert.equal((await scan(8, null, 450)).roomKind, 'blank');
  assert.equal((await scan(8, null, 260)).target, null);
  assert.equal((await scan(8, null)).target, null);
  assert.equal((await scan(9, null, 450)).target, null);
  assert.equal((await scan(8, null, 450)).target, null);
});

function halfBow(box) {
  const gold = [242, 158, 29], pink = [212, 31, 185];
  box(376, 185, 21, 19, gold);
  box(369, 180, 6, 24, pink);
  box(371, 207, 8, 17, pink);
  box(379, 209, 17, 13, [221, 23, 72]);
  box(377, 222, 13, 6, gold);
}

test('an occurrence needs its visible artwork, and an Occurrence prompt alone cannot name a color', () => {
  function drawFrame(frame, name, cx = 440) {
    const { grid: [cols, rows], pixels } = roomTemplates[name];
    const rgb = Buffer.from(pixels, 'base64');
    for (let j = 0; j < 186; j++) {
      for (let i = 0; i < 141; i++) {
        const offset = 3 * (Math.floor(j * rows / 186) * cols + Math.floor(i * cols / 141));
        frame.box(cx - 70 + i, 81 + j, 1, 1, rgb.subarray(offset, offset + 3));
      }
    }
  }
  for (const [name, color] of [['gymEventFrame', 'event'], ['gymGoldFrame', 'goldEvent']]) {
    const frame = room(5, 'occurrence');
    frame.stamp('eventKey');
    frame.stamp('eventPrompt');
    assert.equal(inspectDuRoom(frame.image)?.event, null);
    drawFrame(frame, name);
    const view = inspectDuRoom(frame.image);
    assert.equal(view?.prompt, 'event');
    assert.equal(view.event?.kind, color);
    assert.ok(Math.abs(view.event.x - .5) < .02);
    assert.ok(view.event.size > .3);
    assert.equal(inspectDuRoom(frame.image, undefined, color === 'event' ? 'goldEvent' : 'event').event, null);
    const tracked = inspectDuRoom(frame.image, undefined, color, view.event);
    assert.equal(tracked.event?.kind, color);
    frame.box(369, 80, 143, 188, [8, 9, 11]);
    assert.equal(inspectDuRoom(frame.image, undefined, color, tracked.event)?.event, null);
  }
  const combat = room(3, 'combat');
  drawFrame(combat, 'gymEventFrame');
  assert.equal(inspectDuRoom(combat.image).event, null);
});

test('partial chest needs a full side profile and a Wealth banner, never implies F', () => {
  const good = room(7, 'wealth');
  halfBow(good.box);
  const view = inspectDuRoom(good.image);
  assert.equal(view.occluded, true);
  assert.equal(view.chest.kind, 'wealthChest');
  assert.ok(Math.abs(view.chest.x - .465) < .01);
  assert.ok(view.chest.size > .09 && view.chest.size < .13);
  assert.equal(view.prompt, null);
  good.box(377, 222, 13, 6, [0, 0, 0]);
  assert.equal(inspectDuRoom(good.image).chest, null);
  const other = room(3, 'combat');
  halfBow(other.box);
  assert.equal(inspectDuRoom(other.image).chest, null);
  other.stamp('promptKey');
  assert.equal(inspectDuRoom(other.image), null);
});

test('a hidden wing needs a cabinet, paired tabs and a red clasp', () => {
  const { image, box } = room(7, 'wealth');
  box(375, 182, 24, 24, [243, 161, 33]);
  box(400, 184, 25, 17, [210, 18, 53]);
  box(404, 185, 5, 8, [13, 23, 28]);
  assert.equal(inspectDuRoom(image).chest, null);
  box(416, 185, 5, 8, [13, 23, 28]);
  assert.equal(inspectDuRoom(image).chest?.kind, 'wealthChest');
  box(397, 155, 35, 28, [225, 225, 225]);
  assert.equal(inspectDuRoom(image).chest, null);
});

test('a distant doorway above a cabinet needs both eyes and lit edges', () => {
  const { image, box } = room(7, 'wealth');
  box(406, 120, 42, 25, [183, 127, 174]);
  box(422, 120, 6, 25, [64, 76, 99]);
  box(404, 120, 3, 25, [232, 239, 255]);
  box(445, 120, 3, 25, [245, 200, 94]);
  for (const cx of [414, 435]) {
    box(cx - 5, 135, 11, 11, [231, 221, 242]);
    box(cx - 3, 137, 7, 7, [25, 25, 33]);
  }
  const view = inspectDuRoom(image);
  assert.equal(view.door?.behindCabinet, true);
  assert.equal(view.prompt, null);
  box(445, 120, 3, 25, [55, 55, 55]);
  assert.equal(inspectDuRoom(image).door, null);
  box(435 - 5, 135, 11, 11, [0, 0, 0]);
  assert.equal(inspectDuRoom(image).door, null);
});

test('a blocked pink panel identifies an obstruction but cannot replace the eyes', () => {
  const { image, box } = room(7, 'wealth');
  box(390, 87, 70, 43, [184, 125, 160]);
  box(420, 92, 10, 38, [67, 64, 78]);
  box(366, 130, 120, 138, [190, 204, 238]);
  box(380, 134, 81, 127, [29, 33, 57]);
  box(381, 135, 49, 7, [148, 114, 101]);
  const view = inspectDuRoom(image);
  assert.equal(view.doorOccluded, true);
  assert.equal(view.blockingMachine?.kind, 'wealthMachine');
  assert.equal(view.door, null);
  assert.equal(view.prompt, null);
  box(390, 87, 70, 43, [29, 34, 57]);
  assert.equal(inspectDuRoom(image).doorOccluded, false);
});

test('the navigation adapter keeps an invalid capture outside a known room', async () => {
  for (const objective of ['door', 'wealthDoor', 'wealthChest']) {
    const inspect = createDuRoomInspector({ objective });
    const view = await inspect(new Uint8Array([0, 11]));
    assert.equal(view.scene, 'other');
    assert.equal(view.target, null);
    assert.equal(view.prompt, null);
  }
});
