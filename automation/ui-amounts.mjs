// Compact, quantized stroke profiles for the 6 x 8 condensed counter font.
// These are class averages from the training fold. No balance or quote table
// is stored. Read the separator and every digit, including the displayed cap.
const chars = '0123456789/×';
const patterns = [
  '035530 252352 251152 251152 251152 251152 154441 024420',
  '013420 014520 002420 001420 001420 001420 001420 000210',
  '034531 142252 010251 001441 003410 034200 155331 133331',
  '134431 132351 001341 002541 001341 110152 144441 024320',
  '001310 003300 014210 033231 142241 254453 122342 000120',
  '145541 153110 153310 155551 011152 010152 144451 023420',
  '001310 003300 014200 035431 143242 241042 144341 013320',
  '145552 142252 010241 001430 002510 003400 014200 013100',
  '025531 142252 142242 035541 142242 241043 144342 014420',
  '034531 252242 251143 144452 013531 002410 014300 012100',
  '000341 001430 001520 003410 014300 015200 035100 023000',
  '000000 000000 011121 024431 014520 023331 011110 000000',
].map(str => {
  const values = Array.from(str.replaceAll(' ',''), Number);
  const mean = values.reduce((a,b) => a+b,0)/values.length;
  const norm = Math.sqrt(values.reduce((s,v) => s+(v-mean)**2,0));
  return values.map(v => (v-mean)/norm);
});

function intensity(image, x, y, dark) {
  const u = Math.floor(x), v = Math.floor(y);
  if (u < 0 || v < 0 || u+1 >= image.width || v+1 >= image.height) return NaN;
  const {data} = image;
  // Red prices on a white pill lose contrast in the red channel.
  const ink = k => dark ? 255-data[k+1] : (data[k]+data[k+1]+data[k+2])/3;
  const top = 4*(v*image.width+u), bottom = top+4*image.width;
  x -= u; y -= v;
  return (1-y)*((1-x)*ink(top)+x*ink(top+4))+y*((1-x)*ink(bottom)+x*ink(bottom+4));
}

function reader(image, x0, y0, scale, price, radius = 0) {
  const cache = new Map(), values = new Float64Array(48);
  return function read(x,y) {
    const key = Math.round(x*4)+1024*Math.round(y*4);
    if (cache.has(key)) return cache.get(key);
    let sum=0, sq=0, k=0;
    for (let j=-3.5;j<=3.5;j++) for (let i=-2.5;i<=2.5;i++) {
      const cx = x0+(x+i)*scale, cy = y0+(y+j)*scale;
      // On a larger viewport the sampling grid can land between strokes.
      // Average four subpixels in the same glyph cell on the fine pass.
      const v = radius ? (
        intensity(image,cx-radius,cy-radius,price) + intensity(image,cx+radius,cy-radius,price) +
        intensity(image,cx-radius,cy+radius,price) + intensity(image,cx+radius,cy+radius,price)
      )/4 : intensity(image,cx,cy,price);
      values[k++] = v;
      sum += v;
      sq += v*v;
    }
    const energy = Math.sqrt(Math.max(0,sq-sum*sum/48));
    const result = {contrast:energy/Math.sqrt(48), best:0, margin:0};
    if (result.contrast >= 12) {
      let next = 0;
      for (let d=0; d<patterns.length; d++) {
        const pattern = patterns[d];
        let dot = 0;
        for (let n=0;n<48;n++) dot += pattern[n]*values[n];
        const score = dot/energy;
        if (score > result.best) {
          next = result.best;
          result.best = score;
          result.char = chars[d];
        } else if (score > next) next = score;
      }
      result.margin = result.best-next;
    }
    cache.set(key, result);
    return result;
  };
}

// Search only near the detected strip. Missing digits and ambiguous glyphs
// must be rejected, in particular an otherwise plausible suffix of a number.
function readStrip(image, object, scale, fine = false) {
  if (!object || !Number.isFinite(scale) || scale < .95 || scale > 5) return;
  const reserve = object.kind === 'reserve_counter', price = object.kind === 'power_quote';
  if (!reserve && !price && object.kind !== 'power_counter') return;
  const [left,top,right,bottom] = object.box;
  const x0 = (reserve ? right : left)*image.width-.5;
  const y0 = (top+bottom)*image.height/2-.5;
  const step = fine ? .25 : .5;
  const read = reader(image, x0, y0, scale, price, fine && scale > 1 ? scale*.25 : 0);
  const candidates = new Map();
  const range = price ? 2.5 : 3.5;
  for (let dy=-1.5;dy<=1.5;dy+=step) for (let dx=-range;dx<=range;dx+=step) {
    for (let count=price ? 2 : 1;count<=(reserve ? 4 : 3);count++) {
      const digits = [];
      if (price) {
        const cross = read(29+dx,dy);
        if (cross.char !== '×' || cross.best < .61) continue;
        for (let j=0;j<count;j++) digits.push(read(dx+(count===2?37.25:36)+6*j,dy));
        if (read(dx+(count===2 ? 49.25 : 54),dy).contrast > 14) continue;
      } else if (reserve) {
        if (read(dx-14-6*count,dy).contrast > 14) continue;
        for (let j=0;j<count;j++) digits.push(read(dx-14-6*(count-1-j),dy));
      } else {
        const slash = read(dx+27+count*6,dy);
        if (slash.char !== '/' || slash.best < .74) continue;
        // The space before the first digit is wide. A shifted reading that
        // silently drops the leading digit still has ink in this gap.
        let bright=0;
        for (let x=21.25; x<=22.75; x+=.75) for (let y=-3; y<=3; y++) {
          if (intensity(image, x0+(dx+x)*scale, y0+(dy+y)*scale, false) > 120) bright++;
        }
        if (bright > 2) continue;
        for (let j=0;j<count;j++) digits.push(read(dx+26.5+6*j,dy));
        for (let j=0;j<3;j++) digits.push(read(dx+27.25+6*(count+1+j),dy));
      }
      if (digits.some(d => !d.char || d.char > '9' || d.char < '0' || d.contrast < 15 || d.best < .66)) continue;
      const text = digits.map(d => d.char).join('');
      if (count > 1 && text[0] === '0' || text[count] === '0') continue;
      const score = digits.reduce((s,d)=>s+d.best,0)/digits.length;
      const margin = Math.min(...digits.map(d=>d.margin)), floor = Math.min(...digits.map(d=>d.best));
      if (score > (candidates.get(text)?.score ?? 0)) {
        candidates.set(text,{text,score,floor,margin,value:Number(text.slice(0,count)),
          ...(text.length > count ? {capacity:Number(text.slice(count))} : {})});
      }
    }
  }
  const [best,next] = [...candidates.values()].sort((a,b) => b.score-a.score);
  if (!best || best.score < .83 || best.floor < .73 || best.margin < .05 ||
      best.score-(next?.score ?? 0) < .04) {
    if (fine) return;
    const retry = readStrip(image, object, scale, true);
    if (retry && (!best || (best.value === retry.value && best.capacity === retry.capacity))) return retry;
    return;
  }
  if (price && !best.value) return;
  return {value:best.value, ...(best.capacity ? {capacity:best.capacity} : {}),
    similarity:Math.round(best.score*1000)/1000};
}

// A run count needs three independent features on the same row: a white
// thumb with an orange rim, a legible maximum and a matching selected digit.
// A compact slider, obscured handle or multi-digit selection stays unknown.
function readRuns(image, object, scale) {
  const [x1,,x2,y2] = object.box;
  const width = (x2-x1)*image.width/scale;
  if (width < 285 || width > 330 || scale < .95 || scale > 5) return;
  const x0 = (x1+x2)*image.width/2-.5, y0 = y2*image.height-.5;
  const {data} = image;
  const bright = (x,y) => intensity(image,x0+x*scale,y0+y*scale,false);
  let start=Infinity,end=-Infinity,ySum=0,count=0;
  for (let y=-21; y<=-7; y++) for (let x=-104; x<=107; x++) {
    const i=4*(Math.round(y0+y*scale)*image.width+Math.round(x0+x*scale));
    const r=data[i], g=data[i+1], b=data[i+2];
    if (r>180 && r-b>72 && r-g>20 && g>90) {
      start=Math.min(start,x);
      end=Math.max(end,x);
      ySum+=y;
      count++;
    }
  }
  if (count<20 || start < -103 || start> -84 || end-start<7 || end-start>197) return;
  let y=ySum/count;
  const thumb=end-4.5;
  if (bright(thumb,y)<163 || bright(thumb,y-1)<142) return;
  let span=0, middle=0;
  for (let j=-4;j<=4;j++) if (bright(thumb,y+j)>207) { middle+=j; span++; }
  if (span>=3) y+=middle/span;
  const font=.91;
  const read = reader(image,x0+start*scale,y0+y*scale,scale*font,false);
  const bestLabel = (x,y,labels,range) => {
    const list=[];
    for (let dx=-range;dx<=range;dx+=.5) for(let dy=-1.75;dy<=1.75;dy+=.5) {
      const glyphs = Array.from(labels,(_,i) =>
        read((x+dx)/font+(i-(labels.length-1)/2)*6,(y+dy)/font));
      if (glyphs.map(g=>g.char).join('') !== labels || glyphs.some(g=>g.contrast < 13 || g.margin < .02)) continue;
      list.push(Math.min(...glyphs.map(g=>g.best)));
    }
    return Math.max(0,...list);
  };
  // Relative to the left end of the track, not fixed screen coordinates.
  let columns = 0;
  for (let x=197; x<=213; x++) {
    let peak=0;
    for (let j=-4; j<=4; j++) peak=Math.max(peak,bright(start+x,y+j));
    const background=(bright(start+x,y-5)+bright(start+x,y+5))/2;
    if (peak-background>44) columns++;
  }
  const max = columns>=7 && columns<=12 ? 24 : columns>=3 && columns<=6 ? 6 : null;
  if (!max) return;
  const maximum = bestLabel(205,0,String(max),3.5);
  if (maximum<.73) return;
  const travel = thumb-start-4.5;
  const n = Math.round(travel*(max-1)/185)+1;
  if (n<1 || n>Math.min(max,9) || Math.abs(travel-185*(n-1)/(max-1)) > (max===6 ? 4 : 2.75)) return;
  const selected=bestLabel(120,-11,String(n),5);
  if (selected < .74) return;
  return {value:n,maximum:max,similarity:Math.round(Math.min(maximum,selected)*1000)/1000};
}

// No implicit conversion to daily policy inputs. The caller has to verify
// the currency, available resources, quick-refill switch and price as usual.
export function amountHints(image, objects, scale) {
  const hints = {readOnly:true};
  for (const [key,kind] of [['reserve','reserve_counter'], ['power','power_counter'], ['quote','power_quote']]) {
    const candidates = objects.filter(o => o.kind === kind);
    if (candidates.length !== 1) continue;
    const reading = readStrip(image,candidates[0],scale);
    if (reading) hints[key]=reading;
  }
  const selectors = objects.filter(o => o.kind === 'run_selector');
  if (selectors.length === 1 && hints.quote) {
    const runs = readRuns(image,selectors[0],scale);
    if (runs) hints.runs=runs;
  }
  return hints;
}
