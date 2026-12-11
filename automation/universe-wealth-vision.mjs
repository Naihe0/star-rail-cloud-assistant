// The closed wealth chest is a wrapped present. The avatar can hide the
// middle of its bow. Match both yellow loops and their lower ribbon tips.
const width = 880;
const height = 495;

function ribbonPixels(canvas) {
  const binary = new Uint8Array(width * height);
  for (let y = 43; y < 420; y++) {
    for (let x = 20; x < 860; x++) {
      if ((x < 215 && y < 260) || (x > 796 && y < 299)) continue;
      const i = y * width + x, k = i * 3;
      const r = canvas.rgb[k], g = canvas.rgb[k + 1], b = canvas.rgb[k + 2];
      if (r > 178 && g > 103 && r > g + 12 && g > b + 49) binary[i] = 1;
    }
  }
  return binary;
}

function goldComponents(canvas) {
  const binary = ribbonPixels(canvas);
  const queue = new Int32Array(binary.length);
  const parts = [];
  for (let start = 0; start < binary.length; start++) {
    if (!binary[start]) continue;
    let first = 0, count = 1, left = width, right = 0, top = height, bottom = 0;
    queue[0] = start;
    binary[start] = 0;
    while (first < count) {
      const i = queue[first++], x = i % width, y = Math.floor(i / width);
      left = Math.min(left,x); right = Math.max(right,x);
      top = Math.min(top,y); bottom = Math.max(bottom,y);
      for (const next of [i-1,i+1,i-width,i+width]) {
        if (!binary[next]) continue;
        binary[next] = 0;
        queue[count++] = next;
      }
    }
    if (count >= 16) parts.push({ count, x:(left+right)/2, y:(top+bottom)/2,
      w:right-left+1, h:bottom-top+1 });
  }
  return parts;
}

function fabricAbove(canvas, foot, gap) {
  let colored = 0;
  for (const u of [-0.05,0,0.05]) {
    for (const v of [0.10,0.15,0.19,0.23]) {
      const i = 3 * (Math.round(foot.y - v*gap)*width + Math.round(foot.x + u*gap));
      const r = canvas.rgb[i], g = canvas.rgb[i+1], b = canvas.rgb[i+2];
      if (r > 120 && r > g+65 && (r > b+30 || b > g+60)) colored++;
    }
  }
  return colored >= 3;
}

function bowAbove(foot, gap, parts) {
  // The wing may be split by the avatar, its weapon or the F strip.
  return parts.some(p => p.count >= foot.count*.8 && p.h > foot.h*1.5 &&
    Math.abs(p.x-foot.x) < gap*.20 && p.y < foot.y-gap*.23 && p.y > foot.y-gap*.84);
}

function openingFlash(canvas,left,right) {
  const gap=right.x-left.x, base=(left.y+right.y)/2;
  let rows=0;
  for (const v of [.42,.46,.50,.54,.58,.62]) {
    const y=Math.round(base-gap*v);
    let leftWhite=0,rightWhite=0;
    for (const u of [-.10,-.05,0,.05,.10,.15]) {
      const bright = x => {
        const k=3*(y*width+Math.round(x));
        return canvas.rgb[k]>228 && canvas.rgb[k+1]>218 && canvas.rgb[k+2]>157;
      };
      if (bright(left.x+u*gap)) leftWhite++;
      if (bright(right.x-u*gap)) rightWhite++;
    }
    if (leftWhite>=3 && rightWhite>=3) rows++;
  }
  return rows>=2;
}

export function findWealthChest(canvas, opening = false) {
  const parts = goldComponents(canvas);
  const feet = parts.filter(p => p.count >= 30 && p.w >= 5 && p.h >= 5 &&
    p.w/p.h >= .65 && p.w/p.h <= 2.25 && p.count/(p.w*p.h) >= 0.42);
  const boxes = [];
  for (const left of feet) {
    for (const right of feet) {
      const gap = right.x-left.x, h = (left.h+right.h)/2;
      if (gap < h*3.3 || gap > h*8.8 || Math.abs(left.y-right.y) > Math.max(3,h*.41) ||
          Math.min(left.h,right.h) < .52*Math.max(left.h,right.h) ||
          !fabricAbove(canvas,left,gap) || !fabricAbove(canvas,right,gap)) continue;
      if (opening ? !openingFlash(canvas,left,right) :
          (!bowAbove(left,gap,parts) || !bowAbove(right,gap,parts))) continue;
      boxes.push({ x:(left.x+right.x)/2, y:(left.y+right.y)/2-gap*.47, h:gap*1.06 });
    }
  }
  if (boxes.length !== 1) return null;
  const center = boxes[0];
  return { x:(canvas.left + center.x*canvas.scale)/canvas.width,
    y:(canvas.top + center.y*canvas.scale)/canvas.height, size:center.h/height,
    kind:'wealthChest', scaleBasis:'wealth-chest' };
}
