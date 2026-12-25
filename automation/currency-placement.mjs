// Check eligibility before moving a unit. Only explicit positions count:
// a Defender bond, a suggested role or one observed deployment cannot resolve a row.
const standardRows = ['front','back'];
const nameKey = name => typeof name==='string' ?
  name.normalize('NFKC').replaceAll('•','·').trim().toLowerCase() : '';
const validRows = rows => Array.isArray(rows) && rows.length>0 && rows.length<=2 &&
  new Set(rows).size===rows.length && rows.every(r=>standardRows.includes(r));

export function createCurrencyPlacementCheck({version:catalogVersion,records}) {
  const byName=new Map();
  for(const item of records) {
    if(item.mode!=='currency_index_voyage' || item.kind!=='lineup-character' ||
        !validRows(item.fields?.positions)) continue;
    const entry={name:item.zh,positions:[...item.fields.positions]};
    for(const label of [item.zh,item.en,...(item.aliases??[])]) {
      const key=nameKey(label);
      if(!key) continue;
      const old=byName.get(key);
      if(old===null || old && (old.name!==entry.name ||
          old.positions.join()!==entry.positions.join())) byName.set(key,null);
      else byName.set(key,entry);
    }
  }
  return function checkCurrencyPlacement(input={}) {
    const {version,season,runMode,name,row,detailVerified,currentPositions}=input??{};
    const review=reason=>({readOnly:true,status:'review',reason});
    if(!['4.7','4.8'].includes(version) || season!=='Voyage Into the Canvas' ||
        !['standard','overclock'].includes(runMode) || !standardRows.includes(row) ||
        !nameKey(name)) return review('核对版本、赛季、角色形态和目标行。');
    if(currentPositions!==undefined || detailVerified!==undefined) {
      if(detailVerified!==true || !validRows(currentPositions)) return review('核对本局角色详情的生效位置。');
    }
    const entry=byName.get(nameKey(name));
    const positions=currentPositions ?? entry?.positions;
    if(!positions) return review('未找到唯一站位记录，查看当前角色详情。');
    return {readOnly:true, status:positions.includes(row)?'compatible':'blocked',
      name:entry?.name??name, row, positions:[...positions],
      source:currentPositions?'detail':'catalog', sourceVersion:currentPositions?version:catalogVersion};
  };
}

// The paired squares in a portrait's corner show on-field (top) and
// off-field (bottom) eligibility. A red pip across from a hollow pip is a
// reason to check the current placement. Never use a blank as a free slot.
const closed = [
  ['front', 4, 361.5, 64.6, 162, 5.6],
  ['back', 6, 297.8, 64.5, 281, 5.6],
];
const open = [
  ['front', 4, 377, 51.7, 205, 4.5],
  ['back', 6, 326.9, 51.4, 298, 4.5],
];

function redPip({data, stride, scale, left, top}, cx, cy, pitch, direction) {
  const at = (x,y) => Math.floor(top+(y+.5)*scale)*stride + 4*Math.floor(left+(x+.5)*scale);
  const light = (x,y) => {
    const i = at(x,y);
    return (data[i] + data[i+1]*2 + data[i+2]) / 4;
  };
  let total = 0, xs = 0, ys = 0;
  // A selected portrait can lift a little. Ignore colors outside the badge.
  for (let y = cy - 7; y <= cy + 3; y++) {
    for (let x = cx - 3; x <= cx + 3; x++) {
      const i = at(x,y);
      if (data[i] > 157 && data[i] - Math.max(data[i+1],data[i+2]) > 67 &&
          Math.abs(data[i+1]-data[i+2]) < 54) {
        total++; xs += x; ys += y;
      }
    }
  }
  if (total < pitch*pitch*.24 || total > pitch*pitch) return false;
  const x = xs/total, y = ys/total;
  let other = y + pitch * direction;
  // At 486p a lifted card can place the nominal centre on the outline.
  // Search one row inward, still requiring the four edges and dark frame.
  if(scale<1 && light(x,other)>76 && light(x,other-direction)<55) other-=direction;
  if (Math.abs(x-cx) > 1.85 || Math.abs(y-cy) > 5.9 || light(x,other) > 86) return false;
  // Require a dark frame on both sides of both squares, and a visible
  // outline on the unfilled square to exclude a red portrait or status icon.
  for (const dy of [y,other]) {
    if (light(x-pitch*.72,dy) > 76 || light(x+pitch*.72,dy) > 76) return false;
  }
  const r = pitch*.32;
  const edge = light(x-r,other) + light(x+r,other) + light(x,other+r) + light(x,other-r);
  return edge > 168 && edge < 780;
}

export function currencyPlacementWarnings(view, shopOpen = false) {
  const warnings = [];
  if (view.scale < .9) return warnings;
  for (const [row, count, first, step, y, pitch] of shopOpen ? open : closed) {
    const front = row === 'front';
    for (let n = 0; n < count; n++) {
      if (redPip(view, first + n*step, front ? y+pitch : y, pitch, front ? -1 : 1)) {
        warnings.push({ row, slot:n+1, check:front ? 'back' : 'front' });
      }
    }
  }
  return warnings;
}

// Only describe visible content. Items can occupy bench slots, and a quiet
// patch alone is never proof of deployment capacity or a permitted move.
function slotMark({ data, stride, left, top, scale }, x, y, bench) {
  let r=0, g=0, b=0, square=0, n=0;
  for (let j=-13; j<14; j+=2) {
    const row = Math.floor(top+(y+j)*scale)*stride;
    for (let i=-13; i<14; i+=2) {
      const k=row + 4*Math.floor(left+(x+i)*scale);
      r+=data[k]; g+=data[k+1]; b+=data[k+2];
      const intensity=(data[k]+data[k+1]+data[k+2])/3;
      square+=intensity*intensity;
      n++;
    }
  }
  r/=n; g/=n; b/=n;
  const mean=(r+g+b)/3;
  const variance=square/n-mean*mean;
  if (variance>20**2 && mean>73) return '+';
  const quiet = bench ?
    r>21 && r<38 && Math.abs(r-g)<6 && b-r>3 && b-r<17 :
    r>29 && r<54 && g>20 && g<44 && b>77 && b<115 && b-r>39;
  return quiet && variance<10**2 ? '.' : '?';
}

// A swap leaves the occupancy marks unchanged. Retain a small, transient
// sample of the centre of occupied portraits, excluding labels, level and
// equipment. No screenshot, portrait data or account identifier is serialized.
const faces=new WeakMap();
function samples({data,stride,left,top,scale},cx,cy) {
  // Selected portraits can rise a few pixels between frames.
  return [-5,0,4].map(lift=>{
    const vector=[];
    for(let y=-9;y<=11;y+=5)for(let x=-15;x<=15;x+=5) {
      let r=0,g=0,b=0;
      for(let dy=-2;dy<=2;dy+=2)for(let dx=-2;dx<=2;dx+=2) {
        const i=Math.floor(top+(cy+lift+y+dy+.5)*scale)*stride+
          4*Math.floor(left+(cx+x+dx+.5)*scale);
        r+=data[i];g+=data[i+1];b+=data[i+2];
      }
      vector.push(r/9,g/9,b/9);
    }
    return Uint8Array.from(vector);
  });
}

function difference(a,b) {
  let min=Infinity;
  if(a && b)for(const x of a)for(const y of b) {
    let error=0;
    for(let i=0;i<x.length;i++)error+=Math.abs(x[i]-y[i]);
    min=Math.min(min,error/x.length);
  }
  return min;
}

export function bindSelectedUnit(sale,canvas) {
  faces.set(sale,new Map([['bench'+sale.slot,samples(canvas,201+57.2*(sale.slot-1),410)]]));
}

export function sameBenchPortrait(first,last,slot) {
  const key='bench'+slot;
  return difference(faces.get(first)?.get(key),faces.get(last)?.get(key))<=19;
}

export function checkCurrencySwap(before,after,{source,row,slot}) {
  const a=faces.get(before), b=faces.get(after);
  if (!a || !b || !['front','back'].includes(row)) return 'review';
  const key=row+slot;
  const unit=a.get('bench'+source), incumbent=a.get(key);
  const replacement=b.get(key), returned=b.get('bench'+source);
  if(!unit || !incumbent || !replacement || !returned ||
      difference(unit,incumbent)<30) return 'review';
  const incoming=difference(unit,replacement), outgoing=difference(incumbent,returned);
  const still=difference(unit,returned), remained=difference(incumbent,replacement);
  if (incoming<=25 && outgoing<=25 && incoming+10<remained && outgoing+10<still) return 'swapped';
  if (still<=20 && remained<=20) return 'unchanged';
  return 'review';
}

export function readCurrencySlots(view, shopOpen) {
  if (typeof shopOpen!=='boolean' || view.scale<.90) return;
  const row = (n, first, pitch, y, bench=false) => Array.from({length:n},
    (_,i)=>slotMark(view,first+pitch*i,y,bench)).join('');
  const front=shopOpen ? row(4,362.75,51.5,222) : row(4,343.1,64.6,183);
  const back=shopOpen ? row(6,311.25,51.5,318) : row(6,278.5,64.6,300);
  const bench=row(9,201,57.2,416,true);
  const count=s=>s.includes('?') ? null : s.split('+').length-1;
  const slots={ readOnly:true, front, back, bench, deployed:count(front+back), benchUsed:count(bench) };
  {
    const tiles=new Map();
    for(const [key,cx,pitch,y] of [['front',343.1,64.6,184],['back',278.5,64.6,302],['bench',201,57.2,415]]){
      if(shopOpen && key!=='bench') continue;
      for(let i=0;i<slots[key].length;i++)if(slots[key][i]==='+'){
        tiles.set(key+(i+1),samples(view,cx+pitch*i,y));
      }
    }
    faces.set(slots,tiles);
  }
  return slots;
}
