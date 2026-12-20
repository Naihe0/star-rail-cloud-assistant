// Inference for the kernel ridge classifier trained by screens.py. No I/O,
// image decoding, game actions or frame retention. Inputs are decoded RGBA.
const WIDTH = 192, HEIGHT = 108;
const COLORS = 16 * 9 * 3, CELLS = 32 * 18, FEATURES = COLORS + 5 * CELLS;
const UNIT = 2 ** 22;

// Pillow downsamples with a widened filter, rounding after each axis. The
// first resize uses a triangle, the small 16 x 9 colour map uses bicubic.
function taps(length, target, crop, cubic = false) {
  const left = Math.fround(crop);
  const scale = (Math.fround(length - crop) - left) / target;
  const filter = Math.max(scale, 1), radius = filter * (cubic ? 2 : 1);
  return Array.from({ length: target }, (_, i) => {
    const center = left + (i + .5) * scale;
    const start = Math.max(0, Math.floor(center - radius + .5));
    const end = Math.min(length, Math.floor(center + radius + .5));
    const coefficients = new Float64Array(end - start);
    let sum = 0;
    for (let j = 0; j < coefficients.length; j++) {
      const x = Math.abs((start + j + .5 - center) / filter);
      const v = !cubic ? Math.max(0, 1 - x) :
        x < 1 ? ((1.5 * x - 2.5) * x) * x + 1 :
        x < 2 ? ((-.5 * x + 2.5) * x - 4) * x + 2 : 0;
      sum += v;
      coefficients[j] = v;
    }
    const weights = Int32Array.from(coefficients, n => Math.round(n / sum * UNIT));
    return { start, weights };
  });
}

const colorX = taps(WIDTH, 16, 0, true), colorY = taps(HEIGHT, 9, 0, true);

function resize(input, width, channels, columns, rows) {
  const w = columns.length, h = rows.length;
  const first = rows[0].start, last = rows[h - 1];
  const count = last.start + last.weights.length - first;
  const temp = new Uint8ClampedArray(w * count * 3);
  const output = new Uint8ClampedArray(w * h * 3);
  let k = 0;
  for (let y = first; y < first + count; y++) {
    for (let x = 0; x < w; x++) {
      const { start, weights } = columns[x];
      let pos = (y * width + start) * channels;
      let r = UNIT / 2, g = UNIT / 2, b = UNIT / 2;
      for (let j = 0; j < weights.length; j++, pos += channels) {
        const a = weights[j];
        r += input[pos] * a;
        g += input[pos + 1] * a;
        b += input[pos + 2] * a;
      }
      temp[k++] = r >> 22;
      temp[k++] = g >> 22;
      temp[k++] = b >> 22;
    }
  }
  k = 0;
  for (let y = 0; y < h; y++) {
    const { start, weights } = rows[y];
    for (let x = 0; x < w * 3; x++) {
      let sum = UNIT / 2, pos = (start - first) * w * 3 + x;
      for (let j = 0; j < weights.length; j++, pos += w * 3) sum += temp[pos] * weights[j];
      output[k++] = sum >> 22;
    }
  }
  return output;
}

function normalize(vec, start, length, gain = 1) {
  let sum = 0;
  for (let i = start; i < start + length; i++) sum += vec[i] * vec[i];
  const factor = gain / Math.max(Math.sqrt(sum), 1e-5);
  for (let i = start; i < start + length; i++) vec[i] *= factor;
}

function descriptor(rgb) {
  const v = new Float32Array(FEATURES);
  const colors = resize(rgb, WIDTH, 3, colorX, colorY);
  let sum = 0;
  for (let i = 0; i < COLORS; i++) sum += colors[i];
  for (let i = 0; i < COLORS; i++) v[i] = colors[i] - sum / COLORS;
  normalize(v, 0, COLORS);

  const gray = new Uint8Array(WIDTH * HEIGHT);
  sum = 0;
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (19595 * rgb[i * 3] + 38470 * rgb[i * 3 + 1] + 7471 * rgb[i * 3 + 2] + 32768) >> 16;
    sum += gray[i];
  }
  // Pool in 6 x 6 cells. Block normalization cancels the common factors
  // 1/36 and 1/255, so accumulation can stay in integer pixel units.
  for (let y = 0, i = 0; y < HEIGHT; y++) {
    const row = COLORS + Math.floor(y / 6) * 32;
    for (let x = 0; x < WIDTH; x++, i++) {
      const k = row + Math.floor(x / 6);
      const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
      v[k] += gray[i];
      v[k + CELLS] += x === 0 ? Math.abs(gray[i + 1] - gray[i]) :
        x === WIDTH - 1 ? Math.abs(gray[i] - gray[i - 1]) : Math.abs(gray[i + 1] - gray[i - 1]) / 2;
      v[k + 2 * CELLS] += y === 0 ? Math.abs(gray[i + WIDTH] - gray[i]) :
        y === HEIGHT - 1 ? Math.abs(gray[i] - gray[i - WIDTH]) : Math.abs(gray[i + WIDTH] - gray[i - WIDTH]) / 2;
      v[k + 3 * CELLS] += gray[i] > 204 ? 1 : 0;
      v[k + 4 * CELLS] += Math.max(r, g, b) - Math.min(r, g, b);
    }
  }
  for (let i = COLORS; i < COLORS + CELLS; i++) v[i] -= sum / CELLS;
  for (let j = 0; j < 5; j++) normalize(v, COLORS + j * CELLS, CELLS, j === 4 ? .6 : 1);
  normalize(v, 0, v.length);
  return v;
}

function matrix(rows, cols) {
  const flat = new Float32Array(rows.length * cols);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!(row instanceof Float32Array) || row.length !== cols) throw new TypeError('界面分类模型矩阵维度错误。');
    for (let j = 0; j < cols; j++) {
      if (!Number.isFinite(row[j])) throw new TypeError('界面分类模型存在无效参数。');
      flat[i * cols + j] = row[j];
    }
  }
  return flat;
}

export function createScreenPredictor({ refs, weights, codes, classes, coefficients: linear }) {
  if ((!linear && (!Array.isArray(refs) || !refs.length || refs.length > 4096 || !Array.isArray(weights) || refs.length !== weights.length)) ||
      !Array.isArray(codes) || codes.length < 2 || codes.length > 26 || !classes || new Set(codes).size !== codes.length ||
      !Array.from(codes).every(c => typeof c === 'string' && /^[a-z]$/.test(c) && Object.hasOwn(classes, c) &&
        typeof classes[c] === 'string' && classes[c].trim())) throw new TypeError('界面分类模型的参数或标签无效。');
  const names = codes.map(c => classes[c]), other = codes.indexOf('x');
  if (linear && (!(linear instanceof Float32Array) || linear.length !== names.length * FEATURES ||
      !linear.every(Number.isFinite))) throw TypeError('invalid-screen-head');
  const vectors = linear ?? matrix(refs, FEATURES), coefficients = linear ? null : matrix(weights, names.length);
  let priorWidth, priorHeight, columns, rows;
  return function predict({ width, height, data }) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 16 || height < 9 ||
        !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 ||
        data.length !== width * height * 4) throw new TypeError('需要完整的 RGBA 游戏截图。');
    if (width !== priorWidth || height !== priorHeight) {
      const scale = Math.min(width / 16, height / 9);
      columns = taps(width, WIDTH, (width - 16 * scale) / 2);
      rows = taps(height, HEIGHT, (height - 9 * scale) / 2);
      priorWidth = width;
      priorHeight = height;
    }
    const v = descriptor(resize(data, width, 4, columns, rows));
    const scores = new Float64Array(names.length);
    for (let start = 0, k = 0; start < vectors.length; start += FEATURES) {
      let dot = 0;
      // Dot products dominate model scoring. FEATURES is divisible by four.
      for (let i = 0; i < FEATURES; i += 4) {
        const j = start + i;
        dot += vectors[j] * v[i] + vectors[j + 1] * v[i + 1] +
          vectors[j + 2] * v[i + 2] + vectors[j + 3] * v[i + 3];
      }
      if (linear) { scores[start / FEATURES] = dot; continue; }
      const response = Math.exp(4 * (Math.min(1, Math.max(-1, dot)) - 1));
      for (let j = 0; j < scores.length; j++) scores[j] += coefficients[k++] * response;
    }
    let first = 0, second = -Infinity;
    for (let j = 1; j < scores.length; j++) {
      if (scores[j] > scores[first]) {
        second = scores[first];
        first = j;
      } else if (scores[j] > second) second = scores[j];
    }
    const top = names[first], score = scores[first], margin = score - second;
    const accepted = score >= (linear ? .55 : .45) && margin >= (linear ? .3 : .25) && first !== other;
    return { top, suggestion: accepted ? top : null, score: +score.toFixed(4), margin: +margin.toFixed(4) };
  };
}
