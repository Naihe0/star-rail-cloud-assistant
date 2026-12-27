import { Buffer } from 'node:buffer';

// A passive preview can inspect the same bytes twice (settling and the
// caller's review). Keep at most one image, never a decision or a ticket.
// Compare *all* bytes and hand the private pixel copy to only one reader.
let preview;
export async function decodePreviewJpeg(jpeg) {
  const bytes=Buffer.from(jpeg);
  const image=await decode(bytes);
  preview=new WeakMap([[jpeg,{bytes,image:{...image,data:new Uint8Array(image.data)}}]]);
  return image;
}
export async function decodeTrainingJpeg(jpeg) {
  const last=preview?.get(jpeg);
  if(last) {
    preview=undefined;
    if(last.bytes.equals(jpeg))return last.image;
  }
  return decode(jpeg);
}

// Use the same compressed screenshot that the observer collects. Load the
// decoder only when an observation actually needs pixels.
async function decode(jpeg) {
  const { default: codec } = await import('jpeg-js');
  return codec.decode(jpeg, {
    useTArray: true,
    formatAsRGBA: true,
    maxResolutionInMP: 16,
    maxMemoryUsageInMB: 256,
  });
}
