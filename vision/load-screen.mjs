import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { endianness } from 'node:os';

// SRVIEW01 mirrors export_screen.py. The vocabulary is pinned here rather
// than supplied by the model. A changed descriptor needs a new format ID.
const classes = Object.freeze({
  t: 'training', r: 'itemsObtained', u: 'supply', p: 'assignments',
  a: 'activityGuide', g: 'survivalIndex', w: 'weeklyRewards',
  z: 'planarSetup', f: 'stageSetup', l: 'party', v: 'challengeResult',
  h: 'field', m: 'map', d: 'dialogue', q: 'missions', b: 'battle',
  c: 'preparation', s: 'strategy', x: 'other',
});
const sha = bytes => createHash('sha256').update(bytes).digest();
const classHash = sha(JSON.stringify(classes, Object.keys(classes).sort()));
const headerSize = 100, features = 3312, maxRows = 4096, maxClasses = Object.keys(classes).length;
const maxBytes = headerSize + maxRows * (features + maxClasses) * 4 + 32;

function check(valid) {
  if (!valid) throw new Error('本地界面分类模型格式或校验失败。');
}

// Read one bounded local file, even if a different file replaces it mid-load.
async function readPackage(path) {
  if (typeof path !== 'string' && !(path instanceof URL && path.protocol === 'file:')) {
    throw new TypeError('需要本地推理包路径或文件 URL。');
  }
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.size >= headerSize + 32 && stat.size <= maxBytes);
    const bytes = Buffer.allocUnsafeSlow(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      check(bytesRead > 0);
      offset += bytesRead;
    }
    return bytes;
  } finally {
    await file.close();
  }
}

export async function loadScreenModel(path) {
  const bytes = await readPackage(path);
  const rows = bytes.readUInt32LE(8), columns = bytes.readUInt32LE(12);
  const linear = bytes.toString('latin1', 0, 8) === 'SRLIN001';
  check((linear ? rows === columns : bytes.toString('latin1', 0, 8) === 'SRVIEW01') && rows >= 2 && rows <= maxRows &&
    columns >= 2 && columns <= maxClasses && columns <= rows &&
    bytes.length === headerSize + (linear ? (features + 4) * rows : (features + columns) * rows * 4) + 32);
  check(sha(bytes.subarray(0, -32)).equals(bytes.subarray(-32)) &&
    classHash.equals(bytes.subarray(48, 80)) && bytes.subarray(80 + columns, headerSize).every(v => v === 0));
  const modelId = bytes.toString('hex', 16, 48);
  const codes = [...bytes.toString('latin1', 80, 80 + columns)];
  check(codes.every((code, i) => Object.hasOwn(classes, code) && (!i || code > codes[i - 1])));

  const data = bytes.subarray(headerSize, -32);
  if (linear) {
    check(sha(Buffer.concat([bytes.subarray(80, 80 + columns), data])).toString('hex') === modelId);
    const coefficients = new Float32Array(columns * features);
    for (let i = 0; i < columns; i++) {
      const scale = data.readFloatLE(i * 4);
      check(scale > 0 && scale < 1);
      for (let j = 0; j < features; j++) {
        coefficients[i * features + j] = scale * data.readInt8(columns * 4 + i * features + j);
      }
    }
    return { coefficients, codes, classes, modelId };
  }
  if (endianness() === 'BE') data.swap32();
  const floats = new Float32Array(data.buffer, data.byteOffset, data.length / 4);
  const refs = [], weights = [];
  // Unit-normalized features. Ridge regularization of 0.1 bounds the
  // coefficient magnitude by 10 * sqrt(rows), allowing rounding error.
  const limit = 10.01 * Math.sqrt(rows);
  for (let i = 0; i < rows; i++) {
    const ref = floats.subarray(i * features, (i + 1) * features);
    const start = rows * features + i * columns;
    const weight = floats.subarray(start, start + columns);
    let squared = 0;
    for (let j = 0; j < features; j++) squared += ref[j] * ref[j];
    check(squared <= 1.001 && weight.every(v => Math.abs(v) <= limit));
    refs.push(ref);
    weights.push(weight);
  }
  return { refs, weights, codes, classes, modelId };
}
