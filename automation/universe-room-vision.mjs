import { Buffer } from 'node:buffer';
import { decodeTrainingJpeg } from './decode-jpeg.mjs';
import { roomTemplates } from './universe-room-templates.mjs';
import { findWealthChest } from './universe-wealth-vision.mjs';
import { findOpenDoorGeometry } from './universe-door-geometry.mjs';

const WIDTH = 880;
const HEIGHT = 495;
const patches = Object.fromEntries(Object.entries(roomTemplates).map(([id, patch]) => {
  const pixels = Buffer.from(patch.pixels, 'base64');
  if (!patch.rgb) return [id, { ...patch, pixels }];
  const luminance = new Float32Array(pixels.length / 3);
  let sum = 0, sq = 0;
  for (let i = 0; i < luminance.length; i++) {
    const k = i * 3;
    const val = (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) / 4;
    luminance[i] = val;
    sum += val; sq += val * val;
  }
  return [id, { ...patch, pixels, luminance, mean: sum / luminance.length,
    variance: sq - (sum * sum / luminance.length) }];
}));

// UI labels are fixed relative to the game, including on a letterboxed Chrome tab.
function makeCanvas(image) {
  const scale = Math.min(image.width / WIDTH, image.height / HEIGHT);
  const left = (image.width - WIDTH * scale) / 2;
  const top = (image.height - HEIGHT * scale) / 2;
  if (scale < 0.65) return null;
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  const gray = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const sourceY = Math.floor(top + (y + 0.5) * scale);
    for (let x = 0; x < WIDTH; x++) {
      const sourceX = Math.floor(left + (x + 0.5) * scale);
      const i = 4 * (sourceY * image.width + sourceX);
      const dest = y * WIDTH + x;
      const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2];
      rgb[dest * 3] = r;
      rgb[dest * 3 + 1] = g;
      rgb[dest * 3 + 2] = b;
      gray[dest] = (77 * r + 150 * g + 29 * b) / 256;
    }
  }
  return { rgb, gray, left, top, scale, width: image.width, height: image.height };
}

function labelScore(c, patch, dx, dy) {
  const [left, top, w, h] = patch.box;
  const [cols, rows] = patch.grid;
  let a = 0, b = 0, aa = 0, ab = 0, bb = 0, error = 0;
  for (let j = 0, k = 0; j < rows; j++) {
    const y = Math.floor(top + dy + (j + 0.5) * h / rows);
    for (let i = 0; i < cols; i++, k++) {
      const x = Math.floor(left + dx + (i + 0.5) * w / cols);
      const ref = patch.pixels[k];
      const val = (c.gray[y * WIDTH + x] * 2 + c.gray[y * WIDTH + x - 1] +
        c.gray[(y + 1) * WIDTH + x]) / 4;
      a += ref; b += val; aa += ref * ref; bb += val * val; ab += ref * val;
      error += Math.abs(ref - val);
    }
  }
  const n = cols * rows;
  if (error > n * 32 || bb - b * b / n < n * 160) return 0;
  return (ab - a * b / n) / Math.sqrt((aa - a * a / n) * (bb - b * b / n));
}

export { makeCanvas as makeUniverseCanvas, labelScore as scoreUniversePatch };

function label(c, id, threshold = 0.79, xOffsets = [0], radius = 1) {
  const patch = patches[id];
  if (!patch) return false;
  for (const offset of xOffsets) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (labelScore(c, patch, offset + dx, dy) >= threshold) return true;
      }
    }
  }
  return false;
}

// The translucent title bar passes colored balloons behind the white letters.
// Compare local letter edges so a moving background does not hide “Wealth”.
function wealthTitleVisible(c, offsets) {
  const patch = patches.wealthTitleDark;
  const [left,top,w,h] = patch.box, [cols,rows] = patch.grid;
  for (const dx of offsets) {
    for (const dy of [-1,0,1]) {
      let refSq = 0, viewSq = 0, product = 0, consistent = 0, edges = 0;
      for (let row=0; row<rows; row++) {
        const y = Math.floor(top+dy+(row+.5)*h/rows);
        let previous = 0;
        for(let col=0;col<cols;col++) {
          const k=row*cols+col, x=Math.floor(left+dx+(col+.5)*w/cols);
          const val=(c.gray[y*WIDTH+x]*2+c.gray[y*WIDTH+x-1]+c.gray[(y+1)*WIDTH+x])/4;
          if (col) {
            const a=patch.pixels[k]-patch.pixels[k-1], b=val-previous;
            if(Math.abs(a)>=19) {
              edges++;
              if(a*b>0) consistent++;
              refSq+=a*a; viewSq+=b*b; product+=a*b;
            }
          }
          previous=val;
        }
      }
      if (edges > 40 && consistent/edges >= .77 && product >= .66*Math.sqrt(refSq*viewSq) &&
          viewSq > 10*edges) return true;
    }
  }
  return false;
}

// Match the fragment icon on the HUD and a green positive amount above it.
export function fragmentGainVisible(c, afterChest = false) {
  for (let dy=-122; dy<=82; dy++) {
    if (labelScore(c,patches.fragmentHudIcon,0,dy)<.80) continue;
    for(let dx=-12;dx<=12;dx++) {
      // The green popup slides upward a few pixels while the icon stays
      // still. Allow this only after a verified named chest interaction.
      const shifts = afterChest ? [0, -1, -2, -3, 1] : [0];
      const shift = shifts.find(s => labelScore(c,patches.fragmentGainPlus,dx,dy+s) >= (afterChest ? .70 : .80));
      if (shift === undefined) continue;
      let greenDigits=0;
      for(let y=208+dy+shift;y<=219+dy+shift;y++) {
        for(let x=148+dx;x<=169+dx;x++) {
          const k=3*(y*WIDTH+x);
          if(c.rgb[k+1]>112 && c.rgb[k+1]>c.rgb[k]+24 && c.rgb[k+1]>c.rgb[k+2]+6) greenDigits++;
        }
      }
      if (greenDigits >= (afterChest ? 26 : 8)) return true;
    }
  }
  return false;
}

// Match the colored face and the silhouette together. Positions and object scale
// follow the current frame, so a centered sprite alone cannot authorize a move.
function landmarkScore(c, p, x, y, w, h) {
  const [cols, rows] = p.grid;
  let error = 0, b = 0, bb = 0, ab = 0;
  for (let j = 0, k = 0; j < rows; j++) {
    const base = Math.floor(y + (j + 0.5) * h / rows) * WIDTH;
    for (let i = 0; i < cols; i++, k++) {
      const idx = 3 * (base + Math.floor(x + (i + 0.5) * w / cols));
      const r = c.rgb[idx], g = c.rgb[idx + 1], blue = c.rgb[idx + 2];
      const val = (r + 2 * g + blue) / 4;
      b += val; bb += val * val; ab += p.luminance[k] * val;
      const ref = k * 3;
      error += Math.abs(r - p.pixels[ref]) + Math.abs(g - p.pixels[ref + 1]) +
        Math.abs(blue - p.pixels[ref + 2]);
    }
  }
  const n = rows * cols;
  const variance = bb - b * b / n;
  if (variance < n * 20 || error > n * 3 * 41) return 0;
  const correlation = (ab - p.mean * b) / Math.sqrt(p.variance * variance);
  return correlation - 0.003 * error / (3 * n);
}

function insidePurpleFrame(c, x, y, w, h) {
  const idx = (px,py) => 3 * (Math.round(py) * WIDTH + Math.round(px));
  const violet = k => c.rgb[k + 2] - c.rgb[k + 1];
  let colored = 0;
  for (let j = 1; j <= 6; j++) {
    for (let i = 1; i <= 5; i++) {
      const k = idx(x + i*w/6, y + j*h/7);
      if (violet(k) > 17 && c.rgb[k] > c.rgb[k+1] + 5) colored++;
    }
  }
  if (colored < 17) return false;
  // The question-mark artwork sits inside two dark vertical frame rails.
  // Purple particles, floor marks and character details have no such rails.
  let leftHits = 0, rightHits = 0;
  const edge = (inside, outside) => violet(inside) > violet(outside) + 9 ||
    c.gray[inside/3] > c.gray[outside/3] + 9;
  for (const at of [0.1,0.28,0.43,0.6,0.78,0.92]) {
    const row = y + at*h;
    if (edge(idx(x + 0.14*w,row), idx(x - 0.11*w,row))) leftHits++;
    if (edge(idx(x + 0.86*w,row), idx(x + 1.10*w,row))) rightHits++;
  }
  return leftHits >= 3 && rightHits >= 3;
}

// Particle overlays can cover individual pixels of the frame. Require two thirds
// of the complete picture including its rails. Penalize discarded pixels so
// a plain surface with a matching color cannot stand in for the artwork.
function scoreGymPlacard(c, pattern, x, y, w, h) {
  const [cols, rows] = pattern.grid;
  let sumRef = 0, sumView = 0, refSq = 0, viewSq = 0, product = 0;
  let totalError = 0, count = 0;
  for (let j = 0; j < rows; j++) {
    const row = Math.floor(y + (j + 0.5) * h / rows) * WIDTH;
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i, ref = k * 3;
      const ix = 3 * (row + Math.floor(x + (i + 0.5) * w / cols));
      const error = Math.abs(c.rgb[ix] - pattern.pixels[ref]) +
        Math.abs(c.rgb[ix + 1] - pattern.pixels[ref + 1]) +
        Math.abs(c.rgb[ix + 2] - pattern.pixels[ref + 2]);
      if (error > 165) continue;
      const a = pattern.luminance[k], b = (c.rgb[ix] + 2 * c.rgb[ix + 1] + c.rgb[ix + 2]) / 4;
      sumRef += a; sumView += b; refSq += a*a; viewSq += b*b; product += a*b;
      totalError += error; count++;
    }
  }
  const visible = count / (rows * cols);
  if (visible < 0.67) return 0;
  const norm = Math.sqrt((refSq - sumRef*sumRef/count) * (viewSq - sumView*sumView/count));
  if (!norm) return 0;
  return (product - sumRef*sumView/count) / norm - 0.002 * totalError/(3*count) - 0.45 * (1-visible);
}

const purpleProbes = [[0.3,0.28],[0.67,0.27],[0.36,0.53],[0.71,0.52],[0.50,0.68]];

const goldProbes = [[0.30,0.38],[0.47,0.37],[0.69,0.42],[0.35,0.57],[0.58,0.56]];

// A golden sunburst surrounds a brown disk inside two dark vertical rails.
function goldArtwork(c,x,y,w,h) {
  const pixel = (u,v) => 3 * (Math.floor(y + v*h) * WIDTH + Math.floor(x + u*w));
  let warm = 0, rails = 0;
  for (const [u,v] of goldProbes) {
    const k = pixel(u,v);
    if (c.rgb[k] > c.rgb[k+1]+10 && c.rgb[k+1] > c.rgb[k+2]+7) warm++;
  }
  for (const v of [0.24,0.36,0.52,0.63,0.74]) {
    const a = pixel(0.07,v)/3, b = pixel(0.93,v)/3, inside = pixel(0.60,v)/3;
    if (c.gray[inside] > c.gray[a]+12 && c.gray[inside] > c.gray[b]+12) rails++;
  }
  return warm >= 3 && rails >= 2;
}

// A lit storefront can have the same warm centre and dark frame. Require
// alternating rays inside the picture and the darker red central disc.
export function verifyGoldPainting(c, x, y, w, h) {
  if (!goldArtwork(c, x, y, w, h)) return false;
  let peaks = 0, valleys = 0, disc = 0;
  for (let j = 2; j <= 8; j++) {
    let first, middle;
    for (let k = 2; k <= 10; k++) {
      const t = Math.floor(y + j * h / 10) * WIDTH + Math.floor(x + k * w / 12);
      const v = c.gray[t];
      if (j >= 4 && j <= 6 && k >= 4 && k <= 7 && c.rgb[3*t] - c.rgb[3*t+1] > 27 && v < 160) disc++;
      if (k >= 4 && middle > Math.max(first, v) + 18) peaks++;
      if (k >= 4 && middle < Math.min(first, v) - 18) valleys++;
      first = middle;
      middle = v;
    }
  }
  return peaks >= 4 && valleys >= 3 && disc >= 4;
}

function findGymPlacard(c, gold = false) {
  const p = gold ? patches.gymGoldFrame : patches.gymEventFrame;
  const validArt = gold ? goldArtwork :
    (c,x,y,w,h) => insidePurpleFrame(c,x+.13*w,y+.14*h,.74*w,.72*h);
  let best = 0.655, pose = null;
  for (let w = 28; w < 280; w *= 1.065) {
    const h = w * p.box[3] / p.box[2];
    const step = Math.max(2, Math.round(w * 0.032));
    for (let y = 25; y < Math.min(300, HEIGHT - h); y += step) {
      for (let x = 32; x < WIDTH - w - 32; x += step) {
        const cx = x + w/2, cy = y + h/2;
        if ((cx < 218 && cy < 170) || (cx > (gold ? 800 : 706) && cy < 294)) continue;
        if (gold) {
          if (!goldArtwork(c,x,y,w,h)) continue;
        } else {
          let purple = 0;
          for (const [u,v] of purpleProbes) {
            const k = 3 * (Math.round(y + v*h) * WIDTH + Math.round(x + u*w));
            if (c.rgb[k+2] > c.rgb[k+1] + 18 && c.rgb[k] > c.rgb[k+1] + 5) purple++;
          }
          if (purple < 3) continue;
        }
        const score = scoreGymPlacard(c,p,x,y,w,h);
        if (score <= best || (!gold && !validArt(c,x,y,w,h))) continue;
        best = score;
        pose = { cx, cy, w, h };
      }
    }
  }
  if (!pose) return null;
  // A short approach can grow the placard less than one full scale interval.
  const coarse = pose;
  for (const factor of [0.95, 0.975, 1, 1.025, 1.05]) {
    const w = coarse.w * factor, h = coarse.h * factor;
    for (const dx of [-1,0,1]) {
      for (const dy of [-1,0,1]) {
        const cx = coarse.cx + dx, cy = coarse.cy + dy;
        const x = cx - w/2, y = cy - h/2;
        if (x < 0 || y < 0 || x + w >= WIDTH || y + h >= HEIGHT) continue;
        const score = scoreGymPlacard(c,p,x,y,w,h);
        if (score <= best || !validArt(c,x,y,w,h)) continue;
        best = score;
        pose = { cx, cy, w, h };
      }
    }
  }
  if (best < 0.695) return null;
  // The party portraits sometimes share the disk colors. Require the complete
  // framed sunburst to correlate as well as its unoccluded regions.
  if (gold && landmarkScore(c,p,pose.cx-pose.w/2,pose.cy-pose.h/2,pose.w,pose.h) < 0.45) return null;
  return { x:(c.left + pose.cx*c.scale)/c.width, y:(c.top + pose.cy*c.scale)/c.height,
    size:pose.h/HEIGHT, scaleBasis:'gym-full-frame', ...(gold ? { kind:'goldEvent' } : {}) };
}

function findLandmark(c, p, minScore = 0.56) {
  if (!p) return null;
  const ratio = p.box[3] / p.box[2];
  let best = minScore, pose = null;
  for (let w = 24; w <= 330; w *= 1.14) {
    const h = w * ratio;
    const stepX = Math.max(2, Math.round(w * 0.043));
    const stepY = Math.max(2, Math.round(h * 0.055));
    for (let y = 36; y < Math.min(HEIGHT - h - 2, 325); y += stepY) {
      for (let x = 34; x < WIDTH - w - 34; x += stepX) {
        const cx = x + w / 2, cy = y + h / 2;
        if ((cx < 218 && cy < 170) || (cx > 706 && cy < 294)) continue;
        const center = 3 * (Math.floor(y + h * 0.45) * WIDTH + Math.floor(x + w * 0.5));
        const refCenter = 3 * (Math.floor(p.grid[1]*0.45)*p.grid[0] + Math.floor(p.grid[0]*0.5));
        // Quick color rejection keeps broad, multi-scale search inexpensive.
        if (Math.abs(c.rgb[center+2] - p.pixels[refCenter+2]) > 74 ||
            Math.abs(c.rgb[center] - p.pixels[refCenter]) > 70 ||
            Math.abs((c.rgb[center+2] - c.rgb[center+1]) -
              (p.pixels[refCenter+2] - p.pixels[refCenter+1])) > 43) continue;
        const score = landmarkScore(c, p, x, y, w, h);
        if (score > best) {
          best = score;
          pose = { x: cx, y: cy, width: w };
        }
      }
    }
  }
  if (!pose) return null;
  // A short step often grows the target less than one coarse scale bin. Refine
  // locally so the movement controller can observe progress between such steps.
  const coarse = pose;
  const stepX = Math.max(1, Math.round(coarse.width * 0.018));
  const stepY = Math.max(1, Math.round(coarse.width * ratio * 0.022));
  for (const factor of [0.92, 0.95, 0.975, 1, 1.025, 1.05, 1.08]) {
    const w = coarse.width * factor, h = w * ratio;
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const cx = coarse.x + i * stepX, cy = coarse.y + j * stepY;
        if (cy - h / 2 < 0 || cx - w / 2 < 0 || cx + w / 2 >= WIDTH || cy + h / 2 >= HEIGHT) continue;
        const score = landmarkScore(c, p, cx - w / 2, cy - h / 2, w, h);
        if (score > best) {
          best = score;
          pose = { x: cx, y: cy, width: w };
        }
      }
    }
  }
  return { x: (c.left + pose.x * c.scale) / c.width, y: (c.top + pose.y * c.scale) / c.height,
    size: Math.min(1, pose.width * ratio / HEIGHT) };
}

function findWealthMachine(c) {
  // The blue marquee sits directly above the blue-and-yellow prize poster.
  // Body height is estimated from the face because the character can cover
  // the payout tray and the bottom half even in the entry view.
  const face = findLandmark(c, patches.wealthMachineFace, .51);
  if (!face) return null;
  const h = face.size * HEIGHT;
  const w = h * patches.wealthMachineFace.box[2] / patches.wealthMachineFace.box[3];
  const cx = (face.x * c.width - c.left) / c.scale;
  const cy = (face.y * c.height - c.top) / c.scale;
  let blueHeader = 0, yellowPoster = 0;
  for (const dy of [-.43,-.39,-.35]) {
    for (const dx of [-.39,-.26,-.13,.13,.26,.39]) {
      const k = 3 * (Math.floor(cy + dy*h) * WIDTH + Math.floor(cx + dx*w));
      if (c.rgb[k+1] > c.rgb[k]+35 && c.rgb[k+2] > c.rgb[k+1]+25) blueHeader++;
    }
  }
  for (const dy of [-.08,.02,.11,.20,.30,.40]) {
    for (const dx of [-.37,-.27,.27,.37]) {
      const k = 3 * (Math.floor(cy + dy*h) * WIDTH + Math.floor(cx + dx*w));
      if (c.rgb[k] > c.rgb[k+2]+15 && c.rgb[k+1] > c.rgb[k+2]+12) yellowPoster++;
    }
  }
  if (blueHeader < 10 || yellowPoster < 3) return null;
  return { x:face.x, y:(c.top + (cy + .65*h)*c.scale)/c.height, size:face.size*2.30,
    kind:'wealthMachine', scaleBasis:'wealth-machine' };
}

export function createRoomInspector({ objective }) {
  if (!['event', 'goldEvent', 'wealthChest', 'wealthMachine', 'wealthDoor', 'door'].includes(objective)) throw new TypeError('Unknown room objective');
  return async jpeg => {
    const result = { scene: 'other', target: null, prompt: null };
    let c;
    try { c = makeCanvas(await decodeTrainingJpeg(jpeg)); }
    catch { return result; }
    if (!c) return result;
    if (objective === 'wealthMachine' && label(c,'curioWheelTitle',.79,[0],2) &&
        label(c,'startLuckyDraw',.79,[0],2)) {
      return {...result,scene:'choice',uiKind:'wealthMachineOffer'};
    }
    for (const kind of ['route', 'blessing', 'eventChoice']) {
      if (!label(c, kind)) continue;
      if (objective === 'wealthDoor' && kind === 'route' && !label(c,'waypointPasses',.78,[0],2)) {
        return result;
      }
      if (objective === 'goldEvent' && kind === 'eventChoice' && label(c,'collabTitle',0.78,[0],2) &&
          goldArtwork(c,207,110,173,230) && landmarkScore(c,patches.gymGoldFrame,207,110,173,230) >= 0.48) {
        return { ...result, scene: 'choice', uiKind: 'goldEventChoice' };
      }
      return { ...result, scene: 'choice', uiKind: kind };
    }
    if (objective === 'door' || objective === 'wealthDoor') {
      // These independent game-relative labels also work for other masks,
      // reward values, card rarities and backgrounds. Wait out level animations.
      const tagged = id => label(c, id, 0.78, [-4,0,4], 2);
      if (tagged('wishpowerObtained') && tagged('levelAdvanced') &&
          label(c, 'maskLeveledUp', 0.65, [-4,0,4], 2)) {
        return { ...result, scene: 'choice', uiKind: 'maskLevelUp' };
      }
      if (tagged('wishpowerMaxed') && tagged('selectMiracle')) {
        return { ...result, scene: 'choice', uiKind: 'miracleSelection' };
      }
    }
    if (!label(c, 'hudExit') || !label(c, 'hudIndex')) return result;
    result.scene = 'room';
    const titleOffsets = [0, 3, 6, 9, 12, 15, 18, 21, 24, -3, -6];
    const secondPlane = objective !== 'door' && label(c, 'secondPlane', 0.70);
    const gymOccurrence = secondPlane && (label(c, 'occurrenceDomain', 0.69, titleOffsets) ||
      label(c, 'occurrenceGym', 0.70, titleOffsets));
    if (['wealthChest','wealthMachine','wealthDoor'].includes(objective)) {
      if (!label(c,'wealthTitle',0.78,titleOffsets,2) && !label(c,'wealthTitleDark',0.78,titleOffsets,2) &&
          !wealthTitleVisible(c,titleOffsets)) {
        return { ...result, scene:'other' };
      }
      result.roomKind = 'wealth';
      if (objective !== 'wealthChest') {
        const machine=findWealthMachine(c);
        if (objective === 'wealthDoor') {
          const door=findOpenDoorGeometry(c);
          if (machine) result.blockingMachine=machine;
          if (door) result.target={...door,kind:'wealthDoor'};
        } else result.target=machine;
        if (label(c,'promptKey',.79,[0],2) || label(c,'eventKey',.79,[0],2)) {
          if (result.target?.kind === 'wealthDoor' && result.target.size >= .35 &&
              label(c,'doorPrompt',.79,[0],2)) return {...result,prompt:'wealthDoor'};
          const centerTolerance = objective === 'wealthDoor' ? .35 : .18;
          const machineInRange = machine && machine.size >= .34 && Math.abs(machine.x-.5) <= centerTolerance;
          if (machineInRange && label(c,'dreamySlotsPrompt',.79,[0],2)) {
            return {...result,prompt:'wealthMachine'};
          }
          return {...result,scene:'other',target:null,uiKind:'unverifiedWealthInteraction'};
        }
        return result;
      }
      const chest = findWealthChest(c);
      if (label(c,'promptKey',0.79,[0],2) || label(c,'eventKey',0.79,[0],2)) {
        if (chest && chest.size >= 0.25 && Math.abs(chest.x-0.5) <= 0.16 &&
            label(c,'preciousTreasurePrompt',0.78,[0],2)) {
          return { ...result, prompt:'wealthChest' };
        }
        return { ...result, scene:'other', uiKind:'unverifiedWealthInteraction' };
      }
      if (fragmentGainVisible(c) && findWealthChest(c,true)) {
        return { ...result, scene:'choice', uiKind:'wealthChestReward' };
      }
      result.target = chest;
      return result;
    }
    if (objective === 'goldEvent') {
      if (!gymOccurrence) return { ...result, scene: 'other' };
      const gold = findGymPlacard(c, true);
      if (label(c, 'promptKey', 0.79, [0], 2) || label(c, 'eventKey', 0.79, [0], 2)) {
        // Both pictures show exactly “F Occurrence”. Verify the nearby sunburst
        // in the same frame, rather than binding this label to the last target.
        if (gold && gold.size >= 0.27 && Math.abs(gold.x - 0.5) <= 0.14 &&
            label(c, 'eventPrompt', 0.79, [0], 2)) {
          return { ...result, roomKind: 'gymOccurrence', prompt: 'goldEvent' };
        }
        return { ...result, scene: 'other', uiKind: 'unverifiedGoldEvent' };
      }
      result.target = gold;
      // The header alone also occurs in other room layouts.
      if (result.target) result.roomKind = 'gymOccurrence';
      return result;
    }
    const promptVisible = id => label(c, id, 0.79, [0], 2);
    if (promptVisible('promptKey') || promptVisible('eventKey')) {
      result.prompt = ['door', 'event'].find(kind => promptVisible(kind + 'Prompt')) ?? null;
      if (!result.prompt) return { ...result, scene: 'other', uiKind: 'unverifiedInteraction' };
      if (result.prompt === 'event' && objective === 'event' && (secondPlane || !label(c, 'rewardDomain', 0.78, titleOffsets))) {
        const purple = gymOccurrence && findGymPlacard(c);
        if (!purple || purple.size < 0.27 || Math.abs(purple.x - 0.5) > 0.14) {
          return { ...result, scene:'other', prompt:null, uiKind:'unverifiedPurpleEvent' };
        }
      }
      // At interaction range the player frequently obscures most of the object.
      // The verified key and label already supply the complete positioning signal.
      return result;
    }
    // The known placard occurs in reward / occurrence domains. Combat banners
    // can have a similar purple portrait but do not open a reward event.
    // "Second Plane" and a two-digit domain index shift the following room
    // name horizontally; the name itself remains the required anchor.
    if (objective === 'door') {
      result.target = findOpenDoorGeometry(c);
      if (!result.target && findLandmark(c, patches.lockedDoor, 0.63)) result.uiKind = 'lockedDoor';
    } else if (gymOccurrence) {
      result.target = findGymPlacard(c);
    } else if (!secondPlane && (label(c, 'rewardDomain', 0.78, titleOffsets) ||
        label(c, 'occurrenceDomain', 0.78, titleOffsets))) {
      result.target = findLandmark(c, patches.eventLandmark);
    }
    return result;
  };
}
