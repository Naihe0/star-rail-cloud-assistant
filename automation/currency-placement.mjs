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

// A diagonal streak from the shop animation can obscure one cell.
// Ask for another observation. Never guess whether the cell is empty.
export function singleObscuredFieldSlot(v) {
  const s=v?.slots;
  if(v?.family!=='currency' || v.kind!=='preparation')return false;
  const shop=v.shopOpen===true &&
    v.shop?.readOnly===true && v.shop.complete===true && Array.isArray(v.shop.offers) &&
    Array.isArray(v.shop.soldOut) && Array.isArray(v.shop.unresolved) && !v.shop.unresolved.length;
  const tray=v.shopOpen===false && !v.shop && v.rewards?.readOnly===true &&
    v.rewards.clear===true && v.rewards.drops?.length===0;
  return (shop || tray) && v.level?.readOnly===true && !v.alternate && !v.pendingChoice && !v.quickEquip &&
    !v.placement?.warnings?.length && s?.readOnly===true && s.deployed===null &&
    /^[+.]{9}$/.test(s.bench) && /^[+.?]{4}$/.test(s.front) && /^[+.?]{6}$/.test(s.back) &&
    (s.front+s.back).split('?').length===2;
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

// Peppy grants her own seat. The six ordinary rear slots move half a
// pitch to the left, while the front row and the paid level stay put.
// Only match the fixed extra portrait, never infer this from empty seats.
const peppyPatch=[
  '22422132228921f122deba222b6eec221ceb9c222cccca2227aaaa8934555555',
  '22422122227621c222cc6a122aaeea222dec9a222cccd72238abba7724566556',
  '2222222321151043315846122278851234877512347774123255555432554552'
].map(s=>Uint8Array.from(s,c=>parseInt(c,16)));
export function hasPeppySeat({data,stride,left,top,scale},shopOpen){
  if(typeof shopOpen!=='boolean' || !data || stride!==5120 || left || top || scale*880!==1280)return false;
  return peppyAt(data,stride,shopOpen?866:923,shopOpen?457:442,shopOpen?32:40,peppyPatch[+shopOpen],82);
}
export function hasPeppyRoleSeat(image){
  return image?.width===1280 && image.height===720 && image.data?.length===1280*720*4 &&
    peppyAt(image.data,5120,836,505,32,peppyPatch[2],42);
}
function peppyAt(data,stride,x,y,r,ref,limit){
  for(const lift of [0,8]){
    let diff=0,i=0;
    for(let j=-7;j<=7 && diff<=limit;j+=2)for(let k=-7;k<=7;k+=2){
      const p=(y+j*r/8-lift)*stride+4*(x+k*r/8);
      let g=0;
      for(let dy=-2;dy<=2;dy+=2)for(let dx=-2;dx<=2;dx+=2)g+=data[p+dy*stride+4*dx+1];
      diff+=Math.abs(Math.min(15,Math.round(g/144))-ref[i++]);
    }
    if(diff<=limit)return true;
  }
  return false;
}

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
  const extra=hasPeppySeat(view,shopOpen);
  for (const [row, count, first, step, y, pitch] of shopOpen ? open : closed) {
    const front = row === 'front';
    for (let n = 0; n < count; n++) {
      if (redPip(view, first + (n-(!front && extra ? 0.5 : 0))*step, front ? y+pitch : y, pitch, front ? -1 : 1)) {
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
const openFields=new WeakMap();
const observedOffers=new WeakMap();
// Two gold stars above a portrait show a possible two-star merge. They
// describe the original shelf only. Selling a copy or buying a duplicate
// can change this during the plan, so never infer a bench or an input.
export function inspectMergeOffers(canvas,shop) {
  if(canvas?.scale*880!==1280 || canvas.left!==0 || canvas.top!==0 || canvas.stride!==5120 ||
      shop?.language!=='zh' || !shop.readOnly || !Array.isArray(shop.offers))return;
  const {data}=canvas,ids=[],crescent=[];
  for(const offer of shop.offers){
    if(!/^s[1-5]$/.test(offer.id))continue;
    const x=326+179*(Number(offer.id[1])-1);
    // Aha's additional copies show a pink crescent and a count instead
    // of the usual two stars. A shop banner above y=36 is not proof.
    if(offer.name==='星神★阿哈'){
      let red=0,pink=0,number=0;
      for(let dx=-32;dx<=32;dx++)for(let y=36;y<=58;y++){
        const p=y*5120+4*(x+dx),r=data[p],g=data[p+1],b=data[p+2];
        if(r>=200 && r-g>60 && r-b>32 && b>45)red++;
        if(r>236 && g>166 && b>215 && b-g>=18)pink++;
        if(dx>=8 && r>=210 && r-g>90 && r-b>54)number++;
      }
      if(red>=300 && number>=55 && pink>=14){
        ids.push(offer.id);
        crescent.push(offer.id);
      }
      continue;
    }
    let bright=0,gold=0,left=false,right=false;
    for(let dx=-27;dx<=27;dx++){
      let core=0;
      for(let y=36;y<=56;y++){
        const p=y*5120+4*(x+dx),r=data[p],g=data[p+1],b=data[p+2];
        if(r>=236 && g>215 && b>136){
          bright++;
          if(y>=44 && y<=50)core++;
        }
        if(r>221 && g>153 && r-b>54)gold++;
      }
      if(core>=6 && dx>=-12 && dx<=-6)left=true;
      if(core>=6 && dx>=6 && dx<=12)right=true;
    }
    if(left && right && bright>125 && bright<400 && gold>250 && gold<850)ids.push(offer.id);
  }
  if(ids.length)return {readOnly:true,ids,...(crescent.length?{crescent}:{})};
}

// Chinese shop cards show two small squares independent of their bonds.
// A hollow square has four light edges and a dark centre. Require the
// surrounding dark panel, the separating gap and at least one filled row.
export function inspectOfferRows(canvas,shop) {
  if(canvas?.scale*880!==1280 || canvas.left!==0 || canvas.top!==0 || canvas.stride!==5120 ||
      shop?.language!=='zh' || !shop.readOnly || !Array.isArray(shop.offers))return;
  const {data}=canvas;
  const light=(x,y)=>{
    const i=5120*y+4*x;
    return Math.min(data[i],data[i+1],data[i+2]);
  };
  const square=(x,y)=>{
    let solid=0,dark=0;
    for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
      const c=light(x+i,y+j);
      if(c>=205)solid++;
      if(c<=37)dark++;
    }
    for(const sign of [-1,1]){
      let side=0,cap=0;
      for(let i=-2;i<=2;i++){
        if(Math.max(...[3,4,5,6].map(k=>light(x+sign*k,y+i)))>75)side++;
        if(Math.max(...[3,4,5,6].map(k=>light(x+i,y+sign*k)))>75)cap++;
        if(light(x+sign*8,y+i)>51)return;
      }
      if(side<4 || cap<4)return;
    }
    if(solid===25)return true;
    if(dark>=22)return false;
  };
  const bySlot={},evidence=new Map();
  for(const o of shop.offers){
    if(!/^s[1-5]$/.test(o.id))continue;
    const x=Math.round(388.6+179.1*(Number(o.id[1])-1));
    if([-3,0,3].some(dx=>light(x+dx,61)>51))continue;
    const front=square(x,55),back=square(x,67);
    if(front===undefined || back===undefined || !front&&!back)continue;
    const rows=front?(back?['front','back']:['front']):['back'];
    bySlot[o.id]=rows;
    evidence.set(o.id,{name:o.name,rows:[...rows]});
  }
  if(!evidence.size)return;
  observedOffers.set(shop,evidence);
  return {readOnly:true,bySlot};
}
export function witnessedOfferRows(shop,offer) {
  const entry=observedOffers.get(shop)?.get(offer.id);
  if(entry && entry.name===offer.name)return [...entry.rows];
}
// One reviewed but unreadable slot may be left untouched during purchases
// from fully recognized neighbours. Keep the original art and label samples
// private to the actual board. An unreadable price can never be a target.
const skippedOffers=new WeakMap();
export function bindSkippedOffer(slots,view,shop) {
  if(shop?.language!=='zh' || shop.complete!==false || shop.unresolved?.length!==1 ||
      !/^s[1-5]$/.test(shop.unresolved[0]) || view.scale<1)return;
  const {data,scale,stride,left,top}=view,id=shop.unresolved[0];
  const cx=225+123.1*(Number(id[1])-1);
  const sample=(x0,x1,y0,y1,pitch)=>{
    const out=[];
    for(let y=y0;y<y1;y+=pitch)for(let x=x0;x<x1;x+=pitch){
      const p=Math.floor(top+(y+.5)*scale)*stride+4*Math.floor(left+(cx+x+.5)*scale);
      out.push(data[p],data[p+1],data[p+2]);
    }
    return Uint8Array.from(out);
  };
  const icon=sample(-32,32,47,106,3),label=sample(-48,50,132,147,2);
  if(Math.max(...icon)-Math.min(...icon)<90 || Math.max(...label)-Math.min(...label)<90)return;
  skippedOffers.set(slots,{id,icon,label});
}
export function sameSkippedOffer(a,b,id) {
  const x=skippedOffers.get(a),y=skippedOffers.get(b);
  return !!x && !!y && x.id===id && y.id===id &&
    difference([x.icon],[y.icon])<=8 && difference([x.label],[y.label])<=6;
}
function samples({data,stride,left,top,scale},cx,cy,wide=false,ratio=1) {
  // Selected portraits can rise a few pixels between frames.
  const half=wide?20:15, step=wide?4:5, topRow=wide?-13:-9;
  return [-5,0,4].map(lift=>{
    const vector=[];
    for(let y=topRow;y<=(wide?15:11);y+=step)for(let x=-half;x<=half;x+=step) {
      let r=0,g=0,b=0;
      for(let dy=-2;dy<=2;dy+=2)for(let dx=-2;dx<=2;dx+=2) {
        const i=Math.floor(top+(cy+(lift+y+dy)*ratio+.5)*scale)*stride+
          4*Math.floor(left+(cx+(x+dx)*ratio+.5)*scale);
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

// A projector copies a reviewed target into an empty bench seat.
// Require both portrait samples from the current board, even if there
// are several identical copies elsewhere.
export function sameBenchCopy(first,last,row,slot,destination) {
  if(!['front','back','bench'].includes(row) || first?.[row]?.[slot-1]!=='+' ||
     first.bench?.[destination-1]!=='.' || last?.bench?.[destination-1]!=='+')return false;
  return samePortraitPair(first,last,row+slot,'bench'+destination);
}

function samePortraitPair(first,last,src,to) {
  const a=faces.get(first),b=faces.get(last);
  return difference(a?.get(src),b?.get(to))<=19 &&
    difference(a?.get('wide-'+src),b?.get('wide-'+to))<=19;
}

// A diagonal bond ray may cross one face. Require agreement in every
// quadrant of the wider portrait, so a single matching fringe is insufficient.
// This score never labels a unit or authorizes a drag by itself.
function matchingInterior(a,b) {
  if(!a || !b)return false;
  for(const x of a)for(const y of b){
    if(x.length!==264 || y.length!==264)continue;
    const region=[0,0,0,0];
    let total=0,clipped=0,hits=0;
    for(let i=0;i<264;i+=3){
      const d=Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2]);
      total+=d;
      clipped+=Math.min(d,96);
      if(d<=87){
        hits++;
        region[Number(i%33>=15)+2*Number(i>=132)]++;
      }
    }
    if(total<=24*264 && clipped<=18*264 && hits>=61 && region.every(n=>n>=12))return true;
  }
  return false;
}

// The protagonist's crown and mod cover the edge of a field portrait.
// A final receipt can use the unchanged centre and four matching regions
// only when every other visible unit is well separated on both samples.
// Never use this to authorize another copy.
export function distinctiveFinalCopy(first,last,row,slot,destination){
  if(!['front','back'].includes(row) || first?.[row]?.[slot-1]!=='+' ||
     first.bench?.[destination-1]!=='.' || last?.bench?.[destination-1]!=='+' ||
     !sameFieldPortrait(first,last,row,slot))return false;
  const a=faces.get(first),b=faces.get(last),field=row+slot,to='bench'+destination;
  const center=b?.get(to),wide=b?.get('wide-'+to);
  if(!a || !center || !wide)return false;
  const gap=difference(a.get(field),center),edge=difference(a.get('wide-'+field),wide);
  if(gap>17 || edge>21 || !matchingInterior(a.get('wide-'+field),wide))return false;
  for(const [k,ref] of a){
    if(k===field || k.startsWith('wide-'))continue;
    if(difference(ref,center)<gap+14 || difference(a.get('wide-'+k),wide)<edge+14)return false;
  }
  return true;
}

// One known employee projector disappeared and precisely one new card
// appeared. If a beam covers the field, require another identical bench
// copy that was already present, as well as both field/bench comparisons.
export function repeatedBenchCopy(first,last,row,slot,destination) {
  if(!['front','back'].includes(row) || first?.[row]?.[slot-1]!=='+' ||
     first.bench?.[destination-1]!=='.' || last?.bench?.[destination-1]!=='+')return false;
  const a=faces.get(first),b=faces.get(last),field=row+slot,to='bench'+destination;
  if(!a || !b || difference(a.get(field),b.get(to))>22 ||
      !matchingInterior(a.get('wide-'+field),b.get('wide-'+to)))return false;
  return [...first.bench].some((mark,i)=>{
    if(mark!=='+' || last.bench[i]!=='+')return false;
    const k='bench'+(i+1);
    return difference(a.get(k),b.get(to))<=10 && difference(a.get('wide-'+k),b.get('wide-'+to))<=10 &&
      difference(a.get(field),a.get(k))<=22 && matchingInterior(a.get('wide-'+field),a.get('wide-'+k));
  });
}

// A freshly copied one-star unit can merge with two existing one-stars
// immediately. The disappearing card, upgraded card and original target
// must depict the same character. The remaining bench stays in place.
export function projectedUpgrade(before,after,{row,slot}) {
  const a=before.slots,b=after.slots;
  if(a.benchUsed!==b.benchUsed+1 || !after.benchUpgrades?.readOnly ||
      b.bench.includes('?') || a.bench.includes('?'))return;
  const star=(v,n)=>v.benchUpgrades?.bySlot?.[n];
  const lost=[],upgraded=[];
  for(let i=1;i<=9;i++){
    if(a.bench[i-1]==='.'){
      if(b.bench[i-1]!=='.')return;
      continue;
    }
    if(b.bench[i-1]==='.'){
      if(star(before,i))return;
      lost.push(i);
    }else{
      if(!sameBenchPortrait(a,b,i))return;
      if(!star(before,i) && star(after,i)===2)upgraded.push(i);
      else if(star(before,i)!==star(after,i))return;
    }
  }
  if(lost.length!==1 || upgraded.length!==1 ||
      !samePortraitPair(a,a,row+slot,'bench'+lost[0]) ||
      !samePortraitPair(a,b,row+slot,'bench'+upgraded[0]))return;
  return upgraded[0];
}

// After a merge an investment or mod can award another copy on the
// vacated seat. Only a clearly retained pair can trigger a re-plan.
export function retainedPair(first,last,a,b) {
  const face=(s,i)=>faces.get(s)?.get('bench'+i);
  if(a===b || ![a,b].every(i=>Number.isInteger(i) && i>0 && i<=9) ||
      first?.bench!==last?.bench || !/^[+.]{9}$/.test(first?.bench) ||
      first.bench[a-1]!=='+' || first.bench[b-1]!=='+')return false;
  const ref=face(first,a);
  return difference(ref,face(first,b))<=14 && difference(ref,face(last,a))<=14 &&
    difference(ref,face(last,b))<=14 && [...first.bench].every((c,i)=>
      c==='.' || sameBenchPortrait(first,last,i+1));
}

// When a bonus arrives after the shop has closed, both closed boards
// also have wide samples. Require the whole pair to agree on both.
export function stableBenchTwins(first,last,a,b) {
  return retainedPair(first,last,a,b) && [first,last].every(slots=>
    samePortraitPair(slots,slots,'bench'+a,'bench'+b));
}

// Two matching reserves and a newly bought copy can merge into the first
// empty square. Check the lost pair and the one new portrait independently.
// This evidence is for a pending purchase, never for a future drag or sale.
export function relocatedBenchPair(first,last,expected) {
  if(![first?.bench,last?.bench,expected].every(m=>typeof m==='string' && /^[+.]{9}$/.test(m)))return;
  const to=first.bench.indexOf('.')+1;
  if(!to || last.bench[to-1]!=='+')return;
  const lost=[],face=(s,i)=>faces.get(s)?.get('bench'+i);
  const survivor=face(last,to);
  if(!survivor)return;
  for(let i=1;i<=9;i++){
    const old=first.bench[i-1],now=last.bench[i-1];
    if(old==='.'){
      if(expected[i-1]!=='.' || i!==to && now!=='.')return;
    }else if(now==='.'){
      if(i<to || difference(face(first,i),survivor)>14)return;
      lost.push(i);
    }else if(expected[i-1]!=='+' || !sameBenchPortrait(first,last,i) ||
        difference(face(last,i),survivor)<23)return;
  }
  if(lost.length!==2 || lost.filter(i=>expected[i-1]==='+').length!==1 ||
      difference(face(first,lost[0]),face(first,lost[1]))>14)return;
  return {to,lost};
}

// Two purchased copies can merge onto the first *new* square instead
// of the old unit. Require its portrait in both candidate squares before
// the merge, an unambiguous surviving portrait, and unchanged bystanders.
// Cached JSON or slot marks without samples can never prove a relocation.
export function sameMergedPortrait(first,pair,last,from,to) {
  const get=(slots,i)=>faces.get(slots)?.get('bench'+i);
  if(![from,to].every(n=>Number.isInteger(n) && n>=1 && n<=9) || to>=from ||
      first?.bench?.[from-1]!=='+' || first.bench[to-1]!=='.' ||
      pair?.bench?.[from-1]!=='+' || pair.bench[to-1]!=='+' ||
      last?.bench?.[from-1]!=='.' || last.bench[to-1]!=='+')return false;
  const original=get(first,from),survivor=get(last,to);
  if(difference(original,get(pair,from))>14 || difference(original,get(pair,to))>14 ||
      difference(original,survivor)>14 || difference(get(pair,to),survivor)>14)return false;
  for(let i=1;i<=9;i++){
    if(i===from || i===to)continue;
    if(first.bench[i-1]!==pair.bench[i-1] || pair.bench[i-1]!==last.bench[i-1])return false;
    if(last.bench[i-1]==='+' && (!sameBenchPortrait(first,last,i) ||
        !sameBenchPortrait(pair,last,i) || difference(original,get(last,i))<23))return false;
  }
  return true;
}

export function sameFieldPortrait(first,last,row,slot) {
  if(!['front','back'].includes(row))return false;
  const key=row+slot;
  return difference(faces.get(first)?.get(key),faces.get(last)?.get(key))<=19;
}

// Closing the shop scales the board up. Sample only the actual wearers
// requested by the plan, keeping the ordinary slot reader inexpensive.
export function bindFieldRecipient(slots,row,slot) {
  const key=row+slot;
  if(!['front','back'].includes(row) || slots?.[row]?.[slot-1]!=='+')return;
  const field=openFields.get(slots);
  if(!field)return next=>samePortraitPair(slots,next,key,key);
  const data=field.data.deref();
  if(!data)return;
  const x=(row==='front'?362.75:slots.extraBack?285.5:311.25)+51.5*(slot-1),y=row==='front'?223:319;
  const central=samples({...field,data},x,y,false,51.5/64.6);
  const wide=samples({...field,data},x,y,true,51.5/64.6);
  return next=>difference(central,faces.get(next)?.get(key))<=19 &&
    difference(wide,faces.get(next)?.get('wide-'+key))<=19;
}

// Only for a delayed move into an empty square. Both the centre and a
// wider sample must follow the unit. A lookalike elsewhere is ambiguous.
export function matchedLanding(before,after,{source,row,slot}) {
  if(!['front','back'].includes(row) || before?.bench?.[source-1]!=='+' ||
     after?.bench?.[source-1]!=='.' || before[row]?.[slot-1]!=='.' ||
     after[row]?.[slot-1]!=='+')return false;
  const a=faces.get(before),b=faces.get(after),from='bench'+source,to=row+slot;
  if(!a || !b || difference(a.get(from),b.get(to))>19)return false;
  const origin=a.get('wide-'+from),score=difference(origin,b.get('wide-'+to));
  if(score>19)return false;
  for(const [key,other] of b) {
    if(key.startsWith('wide-') && key!=='wide-'+to && difference(origin,other)<score+6)return false;
  }
  return true;
}

// A uniform glow or a tinted copy can change the RGB gap without changing
// the drawing. Reject that case at every sampled vertical alignment.
function distinctPattern(a,b) {
  for(const x of a)for(const y of b) {
    let l=0,r=0,ll=0,rr=0,lr=0;
    for(let i=0;i<x.length;i+=3) {
      const u=x[i]+x[i+1]+x[i+2],v=y[i]+y[i+1]+y[i+2];
      l+=u; r+=v; ll+=u*u; rr+=v*v; lr+=u*v;
    }
    const n=x.length/3, left=ll-l*l/n,right=rr-r*r/n;
    if(Math.min(left,right)<n*36*36 || lr-l*r/n>=.85*Math.sqrt(left*right))return false;
  }
  return true;
}

// Pale portraits can share the same bright centre. Check the differences
// between red/blue and green separately from the spatial light pattern.
// At least one alignment must pass all tests, including all four quadrants.
function compareTint(a,b){
  let closest=Infinity,match=false,agree=0;
  for(const x of a)for(const y of b){
    if(x.length!==264 || y.length!==264)continue;
    let u=0,v=0,uu=0,vv=0,uv=0,tint=0,delta=0;
    for(let i=0;i<264;i+=3){
      const p=x[i]+x[i+1]+x[i+2],q=y[i]+y[i+1]+y[i+2];
      u+=p;v+=q;uu+=p*p;vv+=q*q;uv+=p*q;
      const r=x[i]-y[i],g=x[i+1]-y[i+1],b=x[i+2]-y[i+2];
      tint+=Math.abs(r-g)+Math.abs(b-g);
      delta+=Math.abs(r)+Math.abs(g)+Math.abs(b);
    }
    const n=88,l=uu-u*u/n,r=vv-v*v/n;
    closest=Math.min(closest,tint/(2*n));
    if(tint<=8*2*n && delta<=20*264 && Math.min(l,r)>=n*60*60 &&
        uv-u*v/n>=.82*Math.sqrt(l*r)){
      agree++;
      if(matchingInterior([x],[y]))match=true;
    }
  }
  return {closest,match:match && agree>=2};
}

function paleExchange(u,f,r,v){
  if(difference(u,f)<24 || difference(r,v)<24 || !distinctPattern(u,f) || !distinctPattern(r,v) ||
     matchingInterior(u,f) || matchingInterior(r,v) ||
     compareTint(u,f).closest<18 || compareTint(r,v).closest<18)return;
  const hold=compareTint(u,r),stay=compareTint(f,v);
  const enter=compareTint(u,v),leave=compareTint(f,r);
  if(hold.match && stay.match && Math.min(enter.closest,leave.closest)>=18 &&
      Math.max(difference(u,r),difference(f,v))<=12)return 'unchanged';
  if(enter.match && leave.match && Math.min(hold.closest,stay.closest)>=18 &&
      difference(u,v)+3.5<difference(f,v) && difference(f,r)+3.5<difference(u,r))return 'swapped';
}

export function checkCurrencySwap(before,after,{source,row,slot}) {
  const a=faces.get(before), b=faces.get(after);
  if (!a || !b || !['front','back'].includes(row)) return 'review';
  const key=row+slot;
  const unit=a.get('bench'+source), incumbent=a.get(key);
  const replacement=b.get(key), returned=b.get('bench'+source);
  if(!unit || !incumbent || !replacement || !returned)return 'review';
  const gap=difference(unit,incumbent);
  if(gap<30){
    // Similar pale centres can belong to very different portraits.
    // A wider interior patch must disambiguate both endpoints. Never
    // accept identical centres, a covered edge or a one-sided change.
    const u=a.get('wide-bench'+source),f=a.get('wide-'+key);
    const r=b.get('wide-bench'+source),v=b.get('wide-'+key);
    if(gap>=19 && gap<27 && u && f && r && v && difference(replacement,returned)>=19){
      const result=paleExchange(u,f,r,v);
      if(result==='unchanged' && difference(unit,returned)<=12 && difference(incumbent,replacement)<=12 ||
         result==='swapped' && difference(unit,replacement)<=17 && difference(incumbent,returned)<=17)
        return result;
    }
    if(gap<22 || !u || !f || !r || !v)return 'review';
    const original=difference(u,f),current=difference(r,v);
    const close=Math.min(original,current)<32;
    if(close && (Math.min(original,current)<29 || Math.min(gap,difference(replacement,returned))<27 ||
       matchingInterior(u,f) || matchingInterior(r,v) ||
       !distinctPattern(u,f) || !distinctPattern(r,v) ||
       !distinctPattern(unit,incumbent) || !distinctPattern(returned,replacement)))return 'review';
    const enter=difference(u,v),leave=difference(f,r);
    const hold=difference(u,r),stay=difference(f,v);
    // Two pale units with close colours need stronger spatial evidence,
    // a clean two-way crossing and a clear margin over staying in place.
    if(close || original<34){
      if(gap<25 || difference(replacement,returned)<25)return 'review';
      if(hold<=12 && stay<=12 && hold+18<leave && stay+18<enter &&
         difference(unit,returned)<=12 && difference(incumbent,replacement)<=12 &&
         matchingInterior(u,r) && matchingInterior(f,v))return 'unchanged';
      const limit=close?17:20;
      if(enter<=limit && leave<=limit && enter+13<stay && leave+13<hold &&
         difference(unit,replacement)<=19 && difference(incumbent,returned)<=19 &&
         matchingInterior(u,v) && matchingInterior(f,r))return 'swapped';
      return 'review';
    }
    if(enter<=21 && leave<=21 && enter+13<stay && leave+13<hold &&
        difference(unit,replacement)<=22 && difference(incumbent,returned)<=22)return 'swapped';
    if(hold<=17 && stay<=17 && hold+13<leave && stay+13<enter &&
        difference(unit,returned)<=17 && difference(incumbent,replacement)<=17)return 'unchanged';
    return 'review';
  }
  const incoming=difference(unit,replacement), outgoing=difference(incumbent,returned);
  const still=difference(unit,returned), remained=difference(incumbent,replacement);
  if (incoming<=25 && outgoing<=25 && incoming+10<remained && outgoing+10<still) return 'swapped';
  // A badge or a highlighted corner can narrowly miss the centre margin.
  // Require a stronger independent match across both wider interiors.
  if(incoming<=22 && outgoing<=22 && incoming+8<remained && outgoing+8<still) {
    const u=a.get('wide-bench'+source),f=a.get('wide-'+key);
    const r=b.get('wide-bench'+source),v=b.get('wide-'+key);
    if(u && f && r && v && difference(u,f)>=32 && difference(r,v)>=32) {
      const enter=difference(u,v),leave=difference(f,r);
      if(enter<=18 && leave<=18 && enter+13<difference(f,v) &&
          leave+13<difference(u,r))return 'swapped';
    }
  }
  if (still<=20 && remained<=20) return 'unchanged';
  return 'review';
}

// Only report strong multi-star badges. In particular an obscured or absent
// pair does not imply a one-star unit. These hints can veto a sale, never
// authorize it. Keep them out of the board signature during hover animations.
export function readBenchUpgrades({data,stride,left,top,scale},slots) {
  const k=scale*880/1280;
  if(k<.95 || !slots?.bench)return;
  const pixel=(x,y)=>Math.floor(top+(y+.5)*k)*stride+4*Math.floor(left+(x+.5)*k);
  function tip(x,y) {
    const i=pixel(x,y);
    return data[i]>227 && data[i+1]>180 && data[i]-data[i+2]>18;
  }
  function star(x,y) {
    const i=pixel(x,y);
    return data[i]>=239 && data[i+1]>=220 && data[i+2]>=150 &&
      tip(x-2,y) && tip(x+2,y) &&
      (tip(x,y+2) || tip(x+1,y+2)) && (tip(x,y-2) || tip(x+1,y-2)) &&
      !tip(x-3,y+3) && !tip(x+3,y+3);
  }
  const bySlot={};
  for(let i=0;i<slots.bench.length;i++){
    if(slots.bench[i]!=='+')continue;
    const center=292+83.2*i;
    for(const y of [635,634,636,628,627,629]){
      const badge=dx=>[-1,0,1].some(j=>star(Math.round(center+dx)+j,y));
      if(badge(-11) && badge(0) && badge(11)){bySlot[i+1]=3;break;}
      if(badge(-5.5) && badge(5.5) && !badge(0)){bySlot[i+1]=2;break;}
    }
  }
  if(Object.keys(bySlot).length)return {readOnly:true,bySlot};
}

export function readCurrencySlots(view, shopOpen,emptyShuffle) {
  if (typeof shopOpen!=='boolean' || view.scale<.90) return;
  const row = (n, first, pitch, y, bench=false) => Array.from({length:n},
    (_,i)=>slotMark(view,first+pitch*i,y,bench)).join('');
  const front=shopOpen ? row(4,362.75,51.5,222) : row(4,343.1,64.6,183);
  const extra=hasPeppySeat(view,shopOpen);
  const rear=extra?246.2:278.5;
  const back=shopOpen ? row(6,extra?285.5:311.25,51.5,318) : row(6,rear,64.6,300);
  const raw=row(9,201,57.2,416,true);
  const bench=emptyShuffle?[...raw].map((mark,i)=>i<6 && mark!=='.' && emptyShuffle(i)?'.':mark).join(''):raw;
  const count=s=>s.includes('?') ? null : s.split('+').length-1;
  const slots={ readOnly:true, front, back, bench, deployed:count(front+back), benchUsed:count(bench) };
  if(extra)slots.extraBack='peppy';
  {
    const tiles=new Map();
    for(const [key,cx,pitch,y] of [['front',343.1,64.6,184],['back',rear,64.6,302],['bench',201,57.2,415]]){
      if(shopOpen && key!=='bench') continue;
      for(let i=0;i<slots[key].length;i++)if(slots[key][i]==='+'){
        tiles.set(key+(i+1),samples(view,cx+pitch*i,y));
        if(!shopOpen)tiles.set('wide-'+key+(i+1),samples(view,cx+pitch*i,y,true));
      }
    }
    faces.set(slots,tiles);
    if(shopOpen && view.data){
      const {stride,scale,left,top}=view;
      openFields.set(slots,{stride,scale,left,top,data:new WeakRef(view.data)});
    }
  }
  return slots;
}
