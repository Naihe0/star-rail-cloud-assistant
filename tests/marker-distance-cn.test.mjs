import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceCaption } from '../automation/marker-distance.mjs';
import { findCompanionMarker } from '../native/lumine/companion-marker.mjs';
import { hasChineseDistanceLabel } from '../automation/marker-distance-cn.mjs';

// Synthetic seven-pixel-pitch labels on a neutral background.
const glyphs = {
  0: ['01110', '11011', '10001', '10001', '10001', '10001', '11011', '01110'],
  1: ['00110', '01110', '10110', '00110', '00110', '00110', '00110', '00110'],
  2: ['01110', '11011', '00001', '00011', '00110', '01100', '11000', '11111'],
  7: ['11111', '10001', '00010', '00010', '00100', '00100', '01000', '01000'],
  米: [
    '010010010',
    '010010010',
    '001010100',
    '000010000',
    '111111111',
    '000111000',
    '001010100',
    '010010010',
    '100010001',
  ],
};
function caption(text, withUnit = true, scale = 1) {
  const w = 144 * scale,
    h = 104 * scale;
  const image = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(42) };
  const unit = 72 + Math.round(text.length * 3.4 - 0.65);
  for (const [i, g] of [...(text + (withUnit ? '米' : ''))].entries()) {
    const x = g === '米' ? unit - 4 : unit - 11 - (text.length - i - 1) * 7;
    for (const [j, line] of glyphs[g].entries()) {
      for (let k = 0; k < line.length; k++)
        if (line[k] === '1') {
          const left = (x + k) * scale,
            y = (j + 42) * scale;
          for (let v = y; v < y + scale; v++)
            for (let u = left; u < left + scale; u++) {
              const pos = (v * w + u) * 4;
              image.data.set([231, 235, 242, 255], pos);
            }
        }
    }
  }
  return image;
}

test('Chinese caption checks keep one to three digits at both supported sample scales', () => {
  for (const scale of [1, 2]) {
    for (const label of ['1', '2', '7', '10', '12', '17', '20', '27', '72', '77', '102', '127']) {
      const image = caption(label, true, scale);
      for (const offset of [-1, 0, 1]) {
        const value = distanceCaption(image, 72 * scale, 24 * scale + offset, (1280 / 880) * scale);
        assert.equal(value?.meters, Number(label));
      }
    }
  }
});
test('a bare number, a coloured mark and an incomplete patch stay unknown', () => {
  const read = (image, x = 72, y = 24) => distanceCaption(image, x, y, 1280 / 880);
  for (const text of ['1', '12', '127']) {
    assert.equal(read(caption(text, false)), undefined);
    assert.equal(hasChineseDistanceLabel(caption(text, false),72,24,1280/880), false);
    const im = caption(text);
    for (let i = 0; i < im.data.length; i += 4) im.data[i] = 33;
    assert.equal(read(im), undefined);
    assert.equal(read(caption(text), 9), undefined);
    assert.equal(read(caption(text), 72, 84), undefined);
  }
});

test('a purple effect alone cannot substitute for a companion marker with a distance', () => {
  const image = {width:1280, height:720, data:new Uint8Array(1280*720*4).fill(42)};
  const label = caption('12');
  function star(x,y) {
    for(let i=-9;i<=9;i++)for(let j=-9;j<=9;j++) {
      const r=Math.abs(i)+Math.abs(j);
      if (r<=9 && r>=4) image.data.set([176,107,246,255],((y+j)*1280+x+i)*4);
    }
  }
  function write(x,y) {
    for(let j=0;j<16;j++)
      image.data.set(label.data.subarray((j+39)*144*4,(j+40)*144*4),((y+j+15)*1280+x-72)*4);
  }
  star(38,197);
  star(470,285);
  assert.equal(findCompanionMarker(image),undefined);
  write(470,285);
  const m=findCompanionMarker(image);
  assert.equal(m?.meters,12);
  assert.equal(m?.x,470/1280);
  star(845,185);
  write(845,185);
  assert.equal(findCompanionMarker(image)?.ambiguous,true);
});
