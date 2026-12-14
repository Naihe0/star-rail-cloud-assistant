import assert from 'node:assert/strict';
import test from 'node:test';
import { createScreenPredictor } from './screen-model.mjs';

const classes = { h: 'field', b: 'battle', x: 'other' };
const codes = ['h', 'b'];

function pattern(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data[p++] = (x + 5 * y) % 256;
      data[p++] = (x * 9 + y * 7) % 256;
      data[p++] = (x * y) % 256;
      data[p++] = 255;
    }
  }
  return { width, height, data };
}

test('screen predictions follow Python descriptor and kernel on uneven center crops and dimension changes', () => {
  const refs = [23, 97].map(base =>
    Float32Array.from({ length: 3312 }, (_, i) => (i % base - (base - 1) / 2) / 2400));
  // Deliberately amplify small differences between synthetic reference vectors.
  const weights = [Float32Array.of(750, -490), Float32Array.of(-740, 510)];
  const predict = createScreenPredictor({ refs, weights, codes, classes });
  // Expected values from screens.predict(..., screens.descriptor(image)[None, :]).
  const cases = [
    [411, 177, 'battle', null, .355, .1482],
    [320, 180, 'battle', 'battle', .4723, .4358],
    [190, 150, 'battle', 'battle', .4888, .4829],
    [205, 121, 'field', null, .4382, .2467],
  ];
  for (const [w, h, top, suggestion, score, margin] of cases) {
    const actual = predict(pattern(w, h));
    assert.equal(actual.top, top);
    assert.equal(actual.suggestion, suggestion);
    assert.ok(Math.abs(actual.score - score) < .001);
    assert.ok(Math.abs(actual.margin - margin) < .0025);
  }
});

test('model suggestions require score, margin and a non-other class, with no actions', () => {
  const sample = pattern(192, 108);
  const refs = [new Float32Array(3312), new Float32Array(3312)];
  function constant(first, second, label = 'h') {
    // Zero references give a constant exp(-4) kernel response.
    const w = Float32Array.of(first * Math.exp(4), second * Math.exp(4));
    const predict = createScreenPredictor({ refs, weights: [w, Float32Array.of(0, 0)], codes: [label, 'b'], classes });
    w.fill(0); // Inference must retain the original model, not mutable caller arrays.
    return predict(sample);
  }
  assert.deepEqual(constant(.7, .4), { top: 'field', suggestion: 'field', score: .7, margin: .3 });
  assert.equal(constant(.44999, .1).suggestion, null);
  assert.equal(constant(.7, .45001).suggestion, null);
  assert.equal(constant(.7, .7).suggestion, null);
  assert.equal(constant(.7, .4, 'x').suggestion, null);
});

test('reject malformed models and incomplete or mismatched RGBA input', () => {
  const input = { refs: [new Float32Array(3312)], weights: [Float32Array.of(1, 2)], classes, codes };
  const predict = createScreenPredictor(input);
  for (const invalid of [
    { codes: ['h', 'h'] }, { codes: ['h', 'a'] }, { weights: [] },
    { refs: [new Float32Array(100)] }, { weights: [Float32Array.of(1, NaN)] },
  ]) assert.throws(() => createScreenPredictor({ ...input, ...invalid }), TypeError);
  const good = pattern(192, 108);
  assert.throws(() => predict({ ...good, height: 107 }), TypeError);
  assert.throws(() => predict({ ...good, data: new Uint16Array(good.data) }), TypeError);
});
