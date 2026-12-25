import { Buffer } from 'node:buffer';
import { battleTemplates } from './battle-templates.mjs';

// The bright frame and diamond indicate speed. A slash only reports a
// temporary lock. The adjacent auto button has an independent gold glow.
const icons = {};
for (const name of ['speed', 'speedOn', 'speedOff', 'speedLocked', 'auto', 'autoLeft', 'autoLocked',
  'autoOff', 'autoLeftOff', 'pause']) {
  const icon = battleTemplates[name] ?? battleTemplates[name.slice(0,-3)];
  // The bottom two rows of the lit Auto reference contain the diamond.
  // Compare only the bow tie when checking its unlit state.
  const { x, y, width, pixels } = icon;
  const height = icon.height - (name==='autoOff'||name==='autoLeftOff' ? 2 : 0);
  const raw = Buffer.from(pixels, 'base64').subarray(0,width*height);
  const mean = raw.reduce((a,b) => a+b,0) / raw.length;
  const values = Float32Array.from(raw, n => n - mean);
  icons[name] = { x, y, width, height, values, norm:Math.hypot(...values) };
}

// Sample only the three controls of a centred, full game capture.
function readStrip({ data, width, height }, scale) {
  const gray = new Float32Array(148 * 32), gold = new Uint8Array(gray.length);
  const left = (width - 880*scale)/2, top = (height - 495*scale)/2;
  for (let y=7; y<39; y++) for (let x=730; x<878; x++) {
    const ix = left + (x+.5)*scale - .5, iy = top + (y+.5)*scale - .5;
    const u = Math.floor(ix), v = Math.floor(iy), dx = ix-u, dy = iy-v;
    const sample = k => {
      const a = (v*width + u)*4 + k, b = a + width*4;
      return (1-dy)*((1-dx)*data[a]+dx*data[a+4]) + dy*((1-dx)*data[b]+dx*data[b+4]);
    };
    const r = sample(0), g = sample(1), b = sample(2);
    const i = (y-7)*148+x-730;
    gray[i] = (77*r + 150*g + 29*b)/256;
    gold[i] = r>155 && g>128 && r-b>25 ? 1 : 0;
  }
  return { gray, gold, left, top, scale };
}

function score({gray}, name, radius=3) {
  const { x, y, width, height, values, norm } = icons[name];
  let best = { value:0, dx:0, dy:0 };
  for (let dy=-2; dy<=2; dy++) for (let dx=-radius; dx<=radius; dx++) {
    let sum=0, sq=0, dot=0, n=0;
    for (let j=0; j<height; j++) {
      let i = (y-7+j+dy)*148 + x-730+dx;
      for (let k=0; k<width; k++) {
        const a=gray[i++];
        sum+=a; sq+=a*a; dot+=values[n++]*a;
      }
    }
    const energy = sq - sum*sum/n;
    if (energy < 100*n) continue;
    const value = dot / (norm * Math.sqrt(energy));
    if (value > best.value) best = { value, dx, dy };
  }
  return best;
}

function border({gray,gold},cx) {
  const at = (x,y) => (y-7)*148+x-730;
  const side = sign => {
    let best = 0;
    for (let x=cx+sign*17-3; x<=cx+sign*17+3; x++) {
      let s=0;
      for (let y=16; y<27; y++) {
        const i=at(x,y);
        s += gray[i] - (gray[i-2]+gray[i+2])/2;
      }
      best=Math.max(best,s/11);
    }
    return best;
  };
  let shine = 0, tip=0, peak=0;
  for (let y=15;y<29;y++) for (let x=cx-10; x<=cx+10; x++) {
    const i=at(x,y);
    shine+=gold[i]; peak=Math.max(peak,gray[i]);
  }
  for (let y=28; y<=31; y++) for (let x=cx-3; x<=cx+3; x++) {
    const i=at(x,y);
    tip=Math.max(tip,gray[i]-(gray[i-6]+gray[i+6])/2);
  }
  return { left:side(-1), right:side(1), tip, peak, shine };
}

function classify(bar, isSpeed, shift) {
  const radius = Math.max(3,Math.abs(shift)+1);
  const off = isSpeed ? score(bar,'speedOff',radius) : {
    value:Math.max(score(bar,'autoOff',radius).value,score(bar,'autoLeftOff',radius).value) };
  const on = score(bar,isSpeed?'speedOn':'autoLeft',radius);
  const plain = isSpeed ? score(bar,'speed') : score(bar,'auto',radius);
  const locked = score(bar,isSpeed?'speedLocked':'autoLocked',6);
  const { left,right,tip,peak,shine } = border(bar,(isSpeed?762:808) + shift);
  const visible = Math.max(on.value,plain.value,off.value);
  // Effects can flash behind the buttons. Require a clear unlit outline
  // and no diamond before ever treating a button as off.
  if (!isSpeed && shine>=30 && visible>.71 && left>15 && right>15 && peak>152) return 'on';
  if (isSpeed && visible>.60 && left>25 && right>25 && tip>45 && peak>167) return 'on';
  if (locked.value>.69 && locked.value>visible-.025) return 'locked';
  if (visible<.72) return 'unknown';
  if (left>18 && right>18 && tip>25 && peak>150 && (isSpeed || shine>=25)) return 'on';
  if (Math.abs(shift)<=1 && off.value>=.87 && visible-locked.value>.10 && left<9 && right<9 &&
      tip<17 && peak>68 && shine<12) return 'off';
  return 'unknown';
}

export function readBattleControls(image) {
  const { width, height, data } = image ?? {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || data?.length !== width*height*4) return;
  const scale = Math.min(width/880,height/495);
  if (scale < .9) return;
  const bar = readStrip(image,scale);
  const pause = score(bar,'pause',6);
  if (pause.value < .78) return;
  const speed = classify(bar,true,pause.dx), auto = classify(bar,false,pause.dx);
  if (speed==='unknown' && auto==='unknown') return;
  return { speed, auto };
}

// One instance per battle, also across observation timeouts. The caller
// owns authentication, fresh complete frames and the actual input channel.
// A request is spent when issued: a lost click acknowledgment is ambiguous.
export function createBattleControlCheck() {
  const issued = new Set();
  let prior, pending, done = false;
  return function check(image, capturedAt) {
    const view = readBattleControls(image);
    const result = (mode, reason, control) => ({ mode, reason, view,
      ...(control ? {control} : {}), attempted:[...issued] });
    if (done) return result('done','confirmed');
    if (!view || !Number.isSafeInteger(capturedAt) || capturedAt < 0 ||
        ['unknown','locked'].includes(view.speed) || ['unknown','locked'].includes(view.auto)) {
      prior = undefined;
      return result('wait', !view ? 'no-hud' :
        view.speed==='locked' || view.auto==='locked' ? 'locked' : 'unclear');
    }
    const key = [image.width, image.height, view.speed, view.auto].join('/');
    const stable = prior?.key===key && capturedAt>prior.time && capturedAt-prior.time<=1600;
    prior = {key, time:capturedAt};
    if (!stable) return result('wait','confirm');
    if (pending) {
      if (view[pending]!=='on') return result('review','not-confirmed',pending);
      pending = undefined;
    }
    const next = view.speed==='off' ? 'speed' : view.auto==='off' ? 'auto' : undefined;
    if (!next) {
      done=true;
      return result('done','confirmed');
    }
    if (issued.has(next)) return result('review','already-attempted',next);
    prior=undefined;
    issued.add(next);
    pending=next;
    return result('candidate','two-off-frames',next);
  };
}
