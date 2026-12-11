// Relative geometry of an open Everywhere Door: two dark circular pupils with
// bright rims, on a pink panel bisected by a darker vertical stripe. Pixel
// templates and doorway position are deliberately absent from this detector.
const W = 880, H = 495;
const rayDirections = [[1,0],[-1,0],[0,1],[0,-1],[0.71,0.71],[-0.71,0.71],[0.71,-0.71],[-0.71,-0.71]];
const index = (x,y) => Math.round(y) * W + Math.round(x);
const gray = (c,x,y) => c.gray[index(x,y)];

function pink(c, x, y) {
  const k = 3 * index(x,y), r = c.rgb[k], g = c.rgb[k + 1], b = c.rgb[k + 2];
  return r > g + 14 && b > g - 6 && r + b > 2 * g + 34;
}

function pupil(c, x, y, r) {
  if (y < 3 * r || y + 2 * r >= H || x < 2 * r || x + 2 * r >= W) return null;
  if ((x < 215 && y < 166) || (x > 712 && y < 285)) return null;
  const center = (gray(c,x,y) + gray(c,x-0.3*r,y) + gray(c,x+0.3*r,y) +
    gray(c,x,y-0.3*r) + gray(c,x,y+0.3*r)) / 5;
  let surroundings = 0;
  for (const [dx,dy] of [[0,-2],[0,2],[-1.75,-0.55],[1.75,-0.55]]) {
    if (pink(c,x+dx*r,y+dy*r)) surroundings++;
  }
  if (surroundings < 2) return null;
  let valid = 0, totalContrast = 0;
  for (const [dx,dy] of rayDirections) {
    let brightest = 0;
    for (const k of [1,1.14,1.29,1.43,1.57]) {
      brightest = Math.max(brightest, gray(c,x+dx*r*k,y+dy*r*k));
    }
    const contrast = brightest - center;
    if (brightest >= 123 && contrast >= 36) valid++;
    totalContrast += Math.min(180, Math.max(0, contrast));
  }
  if (valid < 7) return null;
  return { x,y,r, strength: totalContrast / 8 + 4 * valid };
}

function hasDoorPanel(c, left, right) {
  const x = (left.x + right.x) / 2, y = (left.y + right.y) / 2;
  const gap = right.x - left.x, r = (left.r + right.r) / 2;
  // Above the pupils, the central dark stripe is flanked by the colored door.
  let bands = 0;
  for (const shift of [1.50,1.9,2.3,2.65]) {
    const row = y - shift * r;
    const a = x - 0.38 * gap, b = x + 0.38 * gap;
    if (!pink(c, a, row) || !pink(c, b, row)) continue;
    const dark = Math.min(gray(c,x,row), gray(c,x-r*0.2,row),gray(c,x+r*0.2,row));
    if ((gray(c,a,row) + gray(c,b,row)) / 2 > dark + 23) bands++;
  }
  if (bands < 2) return false;
  // A monster in front of a sleeping door can carry two metallic circles.
  // Require the continuous pink panel on both sides below the eyes as well.
  return [1.6,2,2.5,3].some(shift => {
    const row = y + shift * r;
    return pink(c,x-gap*0.33,row) && pink(c,x+gap*0.33,row);
  });
}

export function findOpenDoorGeometry(c) {
  const eyes = [];
  for (const threshold of [55,86,116,146]) {
    for (let y = 30; y < H * 0.72; y += 2) {
      let start = -1;
      for (let x = 25; x < W - 25; x++) {
        if (c.gray[y * W + x] < threshold) {
          if (start < 0) start = x;
          continue;
        }
        if (start < 0) continue;
        const width = x - start;
        if (width >= 5 && width <= 84) {
          const cand = pupil(c, (x + start - 1) / 2, y, width / 2);
          if (cand) {
            const same = eyes.find(e => Math.abs(e.x-cand.x) < cand.r*0.65 &&
              Math.abs(e.y-cand.y) < cand.r*0.65);
            if (!same) eyes.push(cand);
            else if (cand.strength > same.strength) Object.assign(same, cand);
          }
        }
        start = -1;
      }
    }
  }
  eyes.sort((a,b) => a.x - b.x);
  let best, score = -1;
  for (let i = 0; i < eyes.length; i++) {
    for (let j = i + 1; j < eyes.length; j++) {
      const a = eyes[i], b = eyes[j], r = (a.r + b.r) / 2, dx = b.x - a.x;
      if (Math.min(a.strength,b.strength) < 113 || a.strength + b.strength < 250 ||
          dx > 7.9*r || dx < 3.8*r || Math.abs(a.y-b.y) > Math.max(2.5, 0.46*r) ||
          Math.min(a.r,b.r) < 0.68 * Math.max(a.r,b.r) || !hasDoorPanel(c,a,b)) continue;
      const quality = a.strength + b.strength - 2 * Math.abs(a.y-b.y);
      if (quality <= score) continue;
      score = quality;
      best = { x: (c.left + c.scale * (a.x+b.x)/2) / c.width,
        y: (c.top + c.scale * (a.y+b.y)/2) / c.height, size: Math.min(1, 3.13*dx/H) };
    }
  }
  return best ?? null;
}
