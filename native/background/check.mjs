import {createHash} from 'node:crypto';
import {decodeTrainingJpeg} from '../../automation/decode-jpeg.mjs';

const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const decimal = v => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v);

export function compareState(a, b) {
  if (![a,b].every(s => typeof s?.steam === 'string' && /^[0-9A-F]{16}$/.test(s.steam) &&
      Array.isArray(s.audio) && s.audio.length === 6 &&
      s.audio.every(id => typeof id === 'string' && /^(?:absent|[0-9A-F]{16})$/.test(id))))
    throw Error('incomplete-device-snapshot');
  return {
    steamProcessUnchanged:a.steam === b.steam,
    defaultAudioUnchanged:a.audio.map((id, i) => id === b.audio[i]),
  };
}

export async function verifyCapture(batch, pid, count) {
  const {width,height,frames} = batch ?? {};
  if (!integer(pid,1,0x7fffffff) || pid!==batch?.pid ||
      !decimal(batch.born) || !decimal(batch.hwnd) ||
      !integer(width,640,7680) || !integer(height,360,4320) ||
      !integer(batch.visibleOf25,0,25) || !integer(count,1,12) ||
      !Array.isArray(frames) || frames.length!==count) throw Error('invalid-window-receipt');
  if (batch.focusStable!==true || batch.clipStable!==true || typeof batch.background!=='boolean')
    throw Error('desktop-changed');
  let previous=0n, elapsed=0;
  const images=[], samples=[];
  for(const shot of frames) {
    if(!decimal(shot?.frameTime) || BigInt(shot.frameTime)<=previous ||
        !integer(shot.atMs,elapsed,30000) || typeof shot.jpeg!=='string' || shot.jpeg.length>4000000)
      throw Error('invalid-frame-receipt');
    elapsed=shot.atMs;
    previous=BigInt(shot.frameTime);
    const jpeg=Buffer.from(shot.jpeg,'base64');
    if(jpeg.length<4 || jpeg[0]!==255 || jpeg[1]!==216 || jpeg.at(-2)!==255 || jpeg.at(-1)!==217)
      throw Error('invalid-jpeg');
    const image=await decodeTrainingJpeg(jpeg);
    const expected=Math.min(width,1280);
    if(image.width!==expected || Math.abs(image.height-height*expected/width)>.501)
      throw Error('wrong-client-size');
    let low=255, high=0;
    for(let y=0;y<image.height;y+=9) for(let x=0;x<image.width;x+=9) {
      const i=4*(y*image.width+x), v=(image.data[i]+image.data[i+1]+image.data[i+2])/3;
      low=Math.min(low,v); high=Math.max(high,v);
    }
    if(high-low<12) throw Error('blank-frame');
    images.push(jpeg);
    samples.push({atMs:shot.atMs, frameTime:shot.frameTime, bytes:jpeg.length,
      sha256:createHash('sha256').update(jpeg).digest('hex')});
  }
  if(!integer(batch.elapsedMs,elapsed,31000)) throw Error('invalid-elapsed-time');
  const {frames:omitted,...metadata}=batch;
  return {images, receipt:{...metadata,samples,
    cursorUnchanged:batch.cursorUnchanged===true && frames.every(f=>f.cursorUnchanged===true),
    distinctImages:new Set(samples.map(f=>f.sha256)).size,
    meanIntervalMs:count>1?Math.round((elapsed-frames[0].atMs)*10/(count-1))/10:null,
    readOnly:true, gameInputVerified:false}};
}
