import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadScreenModel } from './load-screen.mjs';

const classHash = '7f7df3fd05dc1cec4da6fafec5b72adf7cabd55d69b193d00132699d3cc6a0c2';
const modelId = '17'.repeat(32);
const weightOffset = 100 + 2 * 3312 * 4;

function pack(change) {
  const data = Buffer.alloc(weightOffset + 16);
  data.write('SRVIEW01');
  data.writeUInt32LE(2, 8);
  data.writeUInt32LE(2, 12);
  data.write(modelId, 16, 'hex');
  data.write(classHash, 48, 'hex');
  data.write('bh', 80);
  data.writeFloatLE(1, 100);
  data.writeFloatLE(1, 100 + 3313 * 4);
  [.5, .75, -.5, .25].forEach((v, i) => data.writeFloatLE(v, weightOffset + 4 * i));
  change?.(data);
  return Buffer.concat([data, createHash('sha256').update(data).digest()]);
}

async function localFile(t) {
  const root = await mkdtemp(join(tmpdir(), 'screen-runtime-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return join(root, 'screen.bin');
}

test('load local screen descriptor rows and matching class columns from a file or file URL', async t => {
  const file = await localFile(t);
  await writeFile(file, pack());
  for (const path of [file, pathToFileURL(file)]) {
    const model = await loadScreenModel(path);
    assert.deepEqual(model.codes, ['b', 'h']);
    assert.equal(model.classes.h, 'field');
    assert.equal(model.classes.b, 'battle');
    assert.equal(model.modelId, modelId);
    assert.equal(model.refs.length, 2);
    assert.equal(model.refs[1].length, 3312);
    assert.equal(model.refs[1][1], 1);
    assert.equal(model.refs[0][1], 0);
    assert.ok(model.refs[0] instanceof Float32Array);
    assert.deepEqual(model.weights, [Float32Array.of(.5, .75), Float32Array.of(-.5, .25)]);
  }
});

test('fail closed on damage, unknown format, schema drift and out-of-range model data', async t => {
  const file = await localFile(t);
  const changed = pack();
  changed[weightOffset + 1] ^= 1;
  for (const bytes of [
    changed, Buffer.alloc(120), pack().subarray(1), pack().subarray(0, -1),
    pack(b => b.write('SRVIEW02')),
    pack(b => b.writeUInt32LE(0xffffffff, 8)),
    pack(b => b.writeUInt32LE(1, 12)),
    pack(b => b.fill(0, 48, 80)),
    pack(b => b.write('aa', 80)),
    pack(b => b.write('hb', 80)),
    pack(b => b.write('b?', 80)),
    pack(b => b.write('bhr', 80)),
    pack(b => b.writeFloatLE(.9, 104)),
    pack(b => b.writeFloatLE(NaN, 104)),
    pack(b => b.writeFloatLE(1e15, weightOffset)),
    pack(b => b.writeFloatLE(Infinity, weightOffset)),
  ]) {
    await writeFile(file, bytes);
    await assert.rejects(loadScreenModel(file), /校验失败/);
  }
  await assert.rejects(loadScreenModel(new URL('https://example.org/model.bin')), TypeError);
});
