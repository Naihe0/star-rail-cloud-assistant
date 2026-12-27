import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { Buffer } from 'node:buffer';

// Only an unchanged JPEG from this observer can reuse the checked pixels.
// The evidence is private and single-use, never trusted from the caller.
const originals = new WeakMap();
const reviewCopies = new WeakMap();

// Keep the verifier's JPEG separate from the transport. Only a copy made
// here can hand the decoded pixels back to this exact capture. The caller
// cannot supply pixels, and editing its decode cannot affect the observer.
export function copyViewportForReview(screenshot) {
  const copy = Buffer.from(screenshot);
  reviewCopies.set(copy, screenshot);
  return copy;
}

export async function decodeReviewViewport(jpeg) {
  const capture = reviewCopies.get(jpeg);
  if (!capture) return decodeTrainingJpeg(jpeg);
  reviewCopies.delete(jpeg);
  const bytes = Buffer.from(jpeg);
  const image = await decodeTrainingJpeg(bytes);
  originals.set(capture, {bytes, pixels: new WeakRef(image)});
  return { ...image, data: new Uint8Array(image.data) };
}

export function takeDecodedViewport(frame, jpeg) {
  const original = originals.get(frame);
  if (!original) return;
  originals.delete(frame);
  if (original.bytes.equals(jpeg)) return original.pixels.deref();
}

// The browser returns a compressed viewport. Keep its click-space dimensions
// while downsampling the full image, including any black borders.
export function resizeViewport(image, width) {
  const height = Math.round(image.height * width / image.width);
  const data = new Uint8Array(width * height * 4);
  const xScale = image.width / width, yScale = image.height / height;
  for (let y = 0; y < height; y++) {
    const top = Math.floor((y + 0.25) * yScale) * image.width;
    const bottom = Math.floor((y + 0.75) * yScale) * image.width;
    for (let x = 0; x < width; x++) {
      const left = Math.floor((x + 0.25) * xScale);
      const right = Math.floor((x + 0.75) * xScale);
      const index = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        data[index + c] = (image.data[4 * (top + left) + c] + image.data[4 * (top + right) + c] +
          image.data[4 * (bottom + left) + c] + image.data[4 * (bottom + right) + c] + 2) >> 2;
      }
      data[index + 3] = 255;
    }
  }
  return { width, height, data };
}

export async function compressViewport(image, quality = 88) {
  const { default: codec } = await import('jpeg-js');
  return codec.encode(image, quality).data;
}

export function createTabObserver(tab, verify, { captureViewport } = {}) {
  if (typeof tab?.getAXStateAndScreenshot !== 'function' || typeof verify !== 'function') {
    throw new TypeError('需要游戏标签页及当前登录、遮挡、账号和周期的核验函数。');
  }
  return async function observe({ preferredWidth = 1200 } = {}) {
    // A capture requested before a click can arrive after it. Date the request,
    // so buffered images and slow captures cannot renew their own lifetime.
    const capturedAt = Date.now();
    const { state, screenshot } = captureViewport
      ? await captureViewport(preferredWidth)
      : await tab.getAXStateAndScreenshot({ emit: false, disableDiffing: true });
    const evidence = await verify(state, capturedAt);
    if (evidence?.auth !== 'ready' || evidence.blocker !== 'none' || evidence.screenVerified === false) {
      return { observation: evidence };
    }
    const bytes = Buffer.from(ArrayBuffer.isView(screenshot) ? screenshot : new Uint8Array(screenshot));
    const image = takeDecodedViewport(screenshot, bytes) ?? await decodeTrainingJpeg(bytes);
    const { width = image.width, height = image.height, coordinateSpace = 'tab-click' } = evidence;
    if (coordinateSpace !== 'tab-click' || (evidence.width === undefined) !== (evidence.height === undefined) ||
        ![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
        Math.abs(image.width * height - image.height * width) > Math.max(width, height)) {
      throw new Error('请确认截图与标签页的点击坐标系和画幅。');
    }
    const observation = { ...evidence, capturedAt, width, height, coordinateSpace };
    if (!Number.isSafeInteger(preferredWidth) || preferredWidth < 768) throw new RangeError('截图宽度无效。');
    if (image.width <= preferredWidth) {
      const frame = { jpeg: screenshot, observation };
      originals.set(frame, { bytes, pixels: new WeakRef(image) });
      return frame;
    }
    const jpeg = await compressViewport(resizeViewport(image, preferredWidth));
    return { jpeg, observation };
  };
}
