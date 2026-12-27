import { perfectProjectorRGB } from './battle-templates.mjs';
import { identifyGearTile, isGlassesIcon, isCopyModIcon, isFirewallIcon, countedStormShape } from './currency-gear-ids.mjs';
// Only equipment already tracked in-game is eligible for this shortcut.
// The check is bound to this observer. JSON, OCR and a copied recommendation
// cannot recreate the evidence. Sample the icons, never names or the UID.
const tracked=new WeakMap(), boards=new WeakMap(), shelves=new WeakMap();
function sample({data,stride,left,top,scale},x,y,width) {
  const rgb=[];
  for(let j=0;j<6;j++)for(let i=0;i<6;i++) {
    let r=0,g=0,b=0;
    for(const u of [.15,.5,.85])for(const v of [.15,.5,.85]) {
      const p=Math.floor(top+(y+((j+u)/6-.5)*width)*scale)*stride+
        4*Math.floor(left+(x+((i+v)/6-.5)*width)*scale);
      r+=data[p];g+=data[p+1];b+=data[p+2];
    }
    rgb.push(r/9,g/9,b/9);
  }
  return rgb;
}
const distance=(a,b)=>a.reduce((total,v,i)=>total+Math.abs(v-b[i]),0)/a.length;
function match(patch,canvas,x,y,s,d=2) {
  let score=Infinity;
  for(const u of [-d,0,d])for(const v of [-d,0,d]) {
    score=Math.min(score,distance(patch,sample(canvas,x+u,y+v,s)));
  }
  return score;
}

// Called only after the fixed Equipment Tracking title, first recommendation
// and active Cancel button have been independently recognized.
export function captureCurrencyTracking(canvas) {
  const handle=Object.freeze({readOnly:true,row:1});
  tracked.set(handle,{portrait:sample(canvas,285,206,26),
    items:[327,356,385].map(x=>sample(canvas,x,215,20))});
  return handle;
}

export function bindCurrencyGearBoard(slots,canvas,shopOpen=false) {
  // A plan can hold its original slots through a long fight. Keep only the
  // geometry and a weak pixel reference, never the frame's template cache.
  const {stride,left,top,scale,data}=canvas;
  (shopOpen?shelves:boards).set(slots,{stride,left,top,scale,data:new WeakRef(data)});
}

// The closed Chinese board shows one column of loose gear. Retain only
// transient samples for the requested rows, never a screenshot or an ID.
const samplesByBoard=new WeakMap();
const columnByBoard=new WeakMap();
// Recognize the individual green token, only on the shifted fourth
// consumable. The small lower-right counter must actually show one.
const token=Buffer.from('0e18jZhikZiccnp8pq17tOBN0OpocoVuipCGhId7k5mhiZ5dpr1YbK0udrovgaJng4iEhpCNjqlPbcEZMpUHTKMJi6R0eY1Pj6ZSkNYidcQRjr48f5lPn81HqdRQiqdIlbdAf5xQebw2gbA9','base64');
// Choosing a protagonist aura uses the same gesture as the green token,
// but its blue star must match independently, including the quantity.
export const fourthAuraRGB='Y8T8SarRO6DHacHRSa3eWcHoSbPxP7PLTsXtbNTuZs/pTbvaR6bTQL/nKoXAUpzPT67pa7LcN5fUJnjbYGzMTF7FlY7sVJbRULHvhXbWdV/opo3idXTWZp7NXKf0UK/zPHXEhJTQS6nvTo7P';
const aura=Buffer.from(fourthAuraRGB,'base64');
const auraDigit=[Buffer.from('083828080c0c0c0c0c0800','hex')];
// The high fourth slot has a different crop and counter from the low
// privilege card. Aha's red version is a separate item and target.
export const highPrivilegeRGB='PzpDWE5Ed2xVmo5NWk4wX1ZFm4tcs5xMrYorw541q4g5oI1cvJ885bhFwJgsrogpp4Eun4pQtp9K6MFD0qY1tYwtr4ktnIlUmYdjwKtKwJ8/u5Y0tKBgjnxbQj5Din5Tf288f3JJVExFMy81';
const highPrivilege=Buffer.from(highPrivilegeRGB,'base64');
// Only the tracked lower fourth tile can overlap the silver reward scan.
// Match the red corner, the tool and its independent count together.
export const fourthWrenchRGB='99Th9drhtqi3oqSpmZ+fW1tw4bDA9dXfr5qpgIaTbXCEbGuCiHiMloeVp6u0o6y3k5ikfH+LYmZ5gouXm6GrmqKrjZSejI+edn+MhY6XipKfl5qsg4aYcHSFfHWJcHWCb3CFZWV7enqOVFdl';
const fourthWrench=Buffer.from(fourthWrenchRGB,'base64');
export function hasFourthAhaWrench({data,width,height}){
  if(width!==1280 || height!==720 || data?.length!==1280*720*4)return false;
  const canvas={data,stride:5120,scale:1,top:0,left:0};
  return distance(fourthWrench,sample(canvas,1076,125,37))<=6 && stackDigit(data,1092,137)===1;
}
export const choiceConsumable=item=>item==='好运令牌' || item==='幻造·主角光环' || item==='特权赋予卡' || item==='拆装扳手';
export function hasFourthToken({data,width,height},item='好运令牌'){
  if(width!==1280 || height!==720 || data?.length!==1280*720*4)return false;
  const canvas={data,stride:5120,scale:1,top:0,left:0};
  if(!choiceConsumable(item) || item==='拆装扳手')return false;
  if(item==='特权赋予卡')
    return distance(highPrivilege,sample(canvas,1076,109,37))<=8 && stackDigit(data,1092,121)===1;
  const star=item==='幻造·主角光环';
  return distance(star?aura:token,sample(canvas,1076,125,37))<=(star?8:12) &&
    stackDigit(data,1092,137,star?auraDigit:undefined)===1;
}
const privilege=Buffer.from('/Nbi+NbhsqSPnI9XXFE1VE5I66679NjUwotHv5szrIo+no1ey6JY5btqwpYttJEspH8upY9ks6NP58NLzqkzuI8nqIc4q5dgloRrxa5Qw51FwJ5Ds6BhhHNcSDg9g3lef3I1gXVOUEhINzU7','base64');
export function hasFourthPrivilege({data,width,height}){
  if(width!==1280 || height!==720 || data?.length!==1280*720*4)return false;
  const canvas={data,stride:5120,scale:1,top:0,left:0};
  return distance(privilege,sample(canvas,1076,125,37))<=12 && stackDigit(data,1092,137)===1;
}
export function hasFifthPrivilege(image){
  if(!hasFourthToken(image))return false;
  const {data}=image,canvas={data,stride:5120,scale:1,top:0,left:0};
  return distance(privilege,sample(canvas,1025,125,37))<=12 &&
    stackDigit(data,1041,137,[Buffer.from('1838380808080808080800','hex')])===1;
}
export function tokenOnBoard(slots,item,lower=item!=='特权赋予卡'){
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || frame.left || frame.top || frame.scale*880!==1280 || frame.stride!==5120 ||
      typeof lower!=='boolean')return false;
  if(item==='好运令牌' && !lower)
    return distance(token,sample({...frame,data,scale:1},1076,109,37))<=10 &&
      stackDigit(data,1092,121)===1;
  return lower===(item!=='特权赋予卡') && hasFourthToken({data,width:1280,height:720},item);
}

// A 10 x 10 RGB signature of the perfect projector. Other one-use items
// occupy the same tray. Never infer a projector merely from an occupied
// slot, an orange colour, or the order in which an item was awarded.
const projectorIcon=Buffer.from(perfectProjectorRGB,'base64');
const projectors=new WeakMap();
// The blue employee projector is restricted to low-cost units. Its own
// signature and stack must both match. Never use a generic blue tile.
export const employeeProjectorRGB='a4G8T5TsZ9L4cdn/WqrzYLX2Y8L3UY3lUYvqb4jATIfqWqr0b+P6cOr6a8j7ddn+cOT6UaTyU4zlUorlUY3oVar2bdb8c9/9X7X2W7H7Z8r4U6n1T4vmT4XaYb35cOH/W633Xrj4e+b8cdz7cOD9VbjuUY3cS33PXrTzatf8ZML6bNP6der8e+P6ZNT5R6nxVofiSW/EUY7kTKH1buD+bdz6htv63Pz90fT2mMPPaJ21SpK8V5HiS4vpUKToaNDy3Pr+3/n60PH4qMDPkqGsW5GoU4jhV4ncUYvbda7FvdXZwtrjs8XSqrzIVGh7OVtqQmiwOmuwSI3Gp7TAp7vKsMTKy9XisLnALTpUcWpqXW6ZOluhPHOtTYKVPVZrLEJchIyVi5eiNWJ9Xmdp';
const employeeIcon=Buffer.from(employeeProjectorRGB,'base64'),employees=new WeakMap();
// Negative example only. This second blue tile shares the bottom scroll
// with the employee projector. Its face replaces the paw at the top.
export const otherBlueTileRGB='ZoK/S4bpUI/gYKntfNL4TprjS4bmUojkT4vhbYrCSIzkVKDigNn9heH/ec74e875TJPrS5XoVIriU4zrZLX4fd35fdD5U5/sU5bsYbbuhdj4VKnsUovlUIbaRZDneM/8S5fqVZnuUpjsTJbqdsH0TZrkVYniSYDVRIrkaLnwXqnwVZ3tX6Hgp933fLXrVqvwWYreR3XGSYvgd8X5ecj6ca/ryvH87Pj7zeT2o83VcaK6S4+1UZDjQ4PlTpPfZ7TpzeTw2uv33e/2s8fQnKm5XY2XVYnkVYveUorcc63IyN/lzNzqs8zWrr/LWnWENVxlQWmvO2y0TYvOobC9s73Iss3WzdPesrzJN0ZXcXF3XW+ZOFygO3WtU4SSNVFnN0teg4ybn6i7Nmh5UGFt';
const otherBlueTile=Buffer.from(otherBlueTileRGB,'base64');
function employeeCell(data,cy,col) {
  const paw=projectorError(data,employeeIcon,cy,col);
  if(paw>24)return 'other';
  const face=projectorError(data,otherBlueTile,cy,col);
  if(face<=6 && face+6<paw)return 'other';
  return paw<=8 && paw+5<face?'employee':'unclear';
}

// Isolate the 8 x 11 white count inside a confirmed item, below the
// inventory artwork. Only single digit quantities seen in this layout.
const stackDigits=['083c2c0c0c080808080c00','3c46020604081830207e00',
  '3c4404040c0c0404047c38','08101030204444fefe0400'].map(s=>Buffer.from(s,'hex'));
// The fractional horizontal pitch changes the raster of the third tile.
// Compare against the verified glyphs for that tile at the same threshold.
const lowerThirdDigits=['0818080808080808080800','1c66020606081830207e00',
  '386606060c0c0606467c38'].map(s=>Buffer.from(s,'hex'));
function stackDigit(data,left=1092,top=121,variants=[],digits=stackDigits) {
  const distance=digits.map(()=>0);
  const alt=variants.map(()=>0);
  for(let y=0;y<11;y++)for(let x=0;x<8;x++){
    const p=(1280*(top+y)+left+x)*4;
    const white=Math.min(data[p],data[p+1],data[p+2])>154;
    for(let n=0;n<digits.length;n++)if(!!(digits[n][y]&(128>>x))!==white)distance[n]++;
    for(let n=0;n<variants.length;n++)if(!!(variants[n][y]&(128>>x))!==white)alt[n]++;
  }
  alt.forEach((d,n)=>distance[n]=Math.min(distance[n],d));
  const best=Math.min(...distance);
  if(best<=5 && distance.filter(d=>d<best+6).length===1)return distance.indexOf(best)+1;
}
// The ordinary wrench always uses the first cell. Do not confuse it
// with the fourth-cell red Aha tool or an unlimited gold tool.
export const ordinaryWrenchRGB='Y2V5Y2R4gYOTpamwkZWaVldsb2+Gf4OSoqqzdnyIamyAbGuCcXGHgoWUqrK7n6azlpymfH+LaGl6iY+al6Gpm6KsjZOchombc3iEipOfjJGflpmrhIaYaWp8e4COb3WDbW+CZ2h9enqNeXmC';
const ordinaryWrench=Buffer.from(ordinaryWrenchRGB,'base64');
const wrenchDigits=['001c1c0404040404040400','1c222202060c0810307e00','1c260606060e0602023e1c',
  '000818101026667e7e0600','3e2020203c260202023e1c'].map(s=>Buffer.from(s,'hex'));
export function ordinaryWrenchCount(slots){
  const f=boards.get(slots),data=f?.data.deref();
  if(!data || f.left || f.top || f.scale*880!==1280 || f.stride!==5120)return;
  if(distance(ordinaryWrench,sample({...f,data,scale:1},1230,125,37))<=5)
    return stackDigit(data,1245,137,[],wrenchDigits);
}
export function projectorQuantity(slots) {
  readPerfectProjector(slots);
  return projectors.get(slots)?.quantity;
}
export function readPerfectProjector(slots) {
  if(projectors.has(slots))return projectors.get(slots).slot;
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || frame.top || frame.left || frame.scale*880!==1280 || frame.stride!==5120)return;
  const image={data,width:1280,height:720};
  const high=projectorSlot(image),low=projectorSlot(image,projectorIcon,125);
  if(high===undefined || low===undefined || high && low)return;
  const result=high||low;
  const quantity=result===4 ? stackDigit(data,1092,low?137:121) :
    low===3 ? stackDigit(data,1143,137,lowerThirdDigits) : result===0 ? 0 : undefined;
  // Shifted trays require a legible count at a verified position.
  if(low && !quantity)return;
  projectors.set(slots,{slot:result,quantity,lower:!!low});
  return result;
}
export function readProjector(slots,item) {
  if(item==='完美投影仪'){
    readPerfectProjector(slots);
    const result=projectors.get(slots);
    return result && {...result};
  }
  if(item!=='员工投影仪')return;
  if(employees.has(slots))return employees.get(slots);
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || frame.top || frame.left || frame.scale*880!==1280 || frame.stride!==5120)return;
  const image={data,width:1280,height:720};
  const high=projectorSlot(image,employeeIcon,109),low=projectorSlot(image,employeeIcon,125);
  if(high===undefined || low===undefined || high && low)return;
  const slot=high||low,lower=!!low;
  const quantity=slot?stackDigit(data,Math.floor(1246-51.2*(slot-1)),lower?137:121,
    lower && slot===3?lowerThirdDigits:[]):0;
  const result=Object.freeze({slot,quantity,lower});
  employees.set(slots,result);
  return result;
}
function projectorError(data,signature,cy,col) {
  const x=1230-Math.round(51.2*(col-1));
  let best=Infinity;
  for(let dx=-2;dx<=2;dx++){
    let error=0;
    for(let j=0;j<10;j++)for(let k=0;k<10;k++)for(let c=0;c<3;c++){
      let sum=0;
      const pos=5120*(cy-20+4*j)+4*(x+dx+4*k-20)+c;
      for(let v=0;v<4;v++)for(let u=0;u<4;u++)sum+=data[pos+v*5120+4*u];
      error+=Math.abs(sum/16-signature[3*(10*j+k)+c]);
    }
    best=Math.min(best,error/signature.length);
  }
  return best;
}
// The fourth tile and its count can explain a clipped loot tray. This
// test alone does not establish which item can be used.
export function fourthBlueInventoryTile({data,width,height}){
  return width===1280 && height===720 && data?.length===1280*720*4 &&
    employeeCell(data,125,4)==='employee' && !!stackDigit(data,1092,137);
}
export function projectorSlot({data,width,height},signature=projectorIcon,cy=109) {
  if(width!==1280 || height!==720 || data?.length!==1280*720*4)return;
  const cells=[];
  for(let col=1;col<=7;col++){
    if(signature===employeeIcon){
      const label=employeeCell(data,cy,col);
      if(label==='unclear')return;
      if(label==='employee')cells.push({col,best:0});
      continue;
    }
    const best=projectorError(data,signature,cy,col);
    if(best<=24)cells.push({col,best});
  }
  return cells.length===0?0:cells.length===1 && cells[0].best<=12?cells[0].col:undefined;
}

// A pink Aha tag covers part of the bottom right rim. Measure inside
// the tile, never across the border of the next row.
function ahaTag({data,stride},y,cx=1230) {
  let red=0,pink=0;
  for(let j=Math.round(y)+8;j<Math.round(y)+23;j++)for(let x=cx+7;x<cx+23;x++){
    const p=j*stride+4*x,r=data[p],g=data[p+1],b=data[p+2];
    if(r>174 && r-g>74 && r-b>36)red++;
    if(r>155 && r-g>52 && b-g>22)pink++;
  }
  return red>=45 && pink>=52;
}

// After a transfer, equal neighbouring components can leave the source
// looking unchanged. Count independently framed cells, then sample the
// centre of each one. A hole, a partial border or an overlay is unknown.
export const gearTileY=(source,lower=false)=>(lower?181:165)+51.2*(source-2);
// Original slots. A row of consumables can shift the column down by
// 16 pixels but never changes the index of the first piece (2).
const namedTiles=new WeakMap();
function countedStorm(canvas,y){
  if(ahaTag(canvas,y) || !countedStormShape(sample(canvas,1230,y,37),sample(canvas,1230,y,34)))return false;
  // The counter is outside the artwork, on the lower left edge. Require
  // both side strokes and a continuous dark centre, not just a white rim.
  const {data,stride}=canvas;
  const bright=(x,d)=>{
    const i=stride*(Math.round(y)+d)+4*x;
    return Math.min(data[i],data[i+1],data[i+2])>148;
  };
  let sides=0,middle=0,caps=0;
  for(let d=18;d<=24;d++){
    if((bright(1208,d)||bright(1209,d)) && bright(1213,d))sides++;
    const i=stride*(Math.round(y)+d)+4*1210;
    if(Math.max(data[i],data[i+1],data[i+2])<85)middle++;
  }
  for(let x=1210;x<=1212;x++)if((bright(x,16)||bright(x,17)) && (bright(x,25)||bright(x,26)))caps++;
  return sides>=5 && middle>=5 && caps>=2;
}
export function knownGearTiles(slots){
  if(namedTiles.has(slots))return namedTiles.get(slots);
  const frame=boards.get(slots)??shelves.get(slots),data=frame?.data.deref();
  if(!data || frame.scale*880!==1280 || frame.left || frame.top || frame.stride!==5120)return;
  const canvas={...frame,data,scale:1},items={};
  for(let from=2;from<=7;from++){
    const name=identifyGearTile(sample(canvas,1230,gearTileY(from),37),
      sample(canvas,1230,gearTileY(from,true),37));
    if(name)items[from]=name;
    else if(countedStorm(canvas,gearTileY(from,true)))items[from]='火力风暴潮';
  }
  namedTiles.set(slots,Object.freeze(items));
  return items;
}
const lowerColumns=new WeakSet();
// Receipt evidence only. The gold corner marker can enter the outer row
// of the 37 px sample. Keep the two inset votes bound to the actual tile,
// never to its slot number or to a caller-supplied name.
const insetReceipts=new WeakMap();
// Coarse 6 x 6 colour signature of the orange upgraded Elation cassette.
// A purple tile, a similar upgrade or the pink Aha tag alone is insufficient.
const elationPlusRGB=Buffer.from('qnS40YVstGdhxnOOsnKqi1mbyHpW8bun5aiRyn5a+Lmj23ZB23VE672u4ZuF4JV98sq8zmo4zVo16YVt6X9g7Zt/5pN0v2U6okEgyVoyv08nx1Qt2Ida7MCfiFiTqXSBpm91yIFZ6M63561+','base64');
const elationPlusTile=tile=>tile?.length===108 && distance(tile,elationPlusRGB)<=13;
const trayLayouts=new WeakMap();
const taggedSamples=new WeakSet();
export const sameTrayTile=(a,b)=>!!a && !!b && taggedSamples.has(a)===taggedSamples.has(b) && distance(a,b)<=12;
// Aha-only tiles are dividers in an otherwise ordinary sequence. Keep
// their position for compaction checks, never as a permitted drag source.
function taggedFrame({data,stride},x,y){
  const edge=(u,v,vertical)=>{
    let best=0;
    for(let d=-2;d<=2;d++){
      let n=0;
      for(let k=-18;k<=18;k+=2){
        const p=Math.round(v+(vertical?k:d))*stride+4*(u+(vertical?d:k));
        const r=data[p],g=data[p+1],b=data[p+2];
        if(r>155 && r-g>48 && b-g>15 && r-b>24)n++;
      }
      best=Math.max(best,n);
    }
    return best;
  };
  const sides=[edge(x,y-24,false),edge(x-24,y,true),edge(x+24,y,true)];
  const bottom=edge(x,y+24,false);
  // On the expanded board the lower-right emblem can mask half of
  // the lower rim. Require three uninterrupted sides in that case.
  return bottom>=12 && sides.every(n=>n>=12) || bottom>=7 && sides.every(n=>n>=18);
}
// These hints explain unsupported plans. A partial column never becomes
// evidence for a transfer, even when the individual badges are readable.
export function gearTrayHints(slots){
  const frame=boards.get(slots)??shelves.get(slots),data=frame?.data.deref();
  if(!data || frame.scale*880!==1280 || frame.left || frame.top || frame.stride!==5120)return;
  const canvas={...frame,data,scale:1};
  const column=gearColumn(slots,canvas),lower=trayLayouts.get(slots);
  if(!lower && !column?.length)return;
  const tagged=[];
  for(let n=2;n<=7;n++)if(ahaTag(canvas,gearTileY(n,lower)))tagged.push(n);
  if(lower && ahaTag(canvas,181,1178))tagged.push(8);
  if(tagged.length || column?.length>6)
    return {tagged,wholeColumn:!!column?.length,maxFrom:7};
}
function emptyTraySky(patch,index) {
  const smooth=skip=>[0,1,2].every(k=>{
    const values=patch.filter((_,j)=>j%3===k && Math.floor(j/3)!==skip);
    return Math.max(...values)-Math.min(...values)<=35;
  });
  if(smooth(-1))return true;
  // The diagonal railing clips only the bottom-left of the sixth
  // cell. All 35 remaining samples must show the same blue sky.
  const corner=5*6,blue=corner*3+2;
  return index===4 && patch[blue]<patch[blue+3] && patch.every((v,p)=>
    p%3!==2 || p===blue || (v>150 && v-Math.max(patch[p-1],patch[p-2])>=25)) && smooth(corner);
}

function gearColumn(slots,canvas) {
  if(columnByBoard.has(slots))return columnByBoard.get(slots);
  const {data,stride}=canvas,icons=[];
  const append=(tile,tagged)=>{
    if(tagged)taggedSamples.add(tile);
    icons.push(tile);
  };
  function border(x,y,vertical,ridge=false) {
    let best=0;
    for(let d=-2;d<=2;d++){
      let n=0;
      for(let k=-18;k<=18;k+=2){
        const p=Math.round(y+(vertical?k:d))*stride+4*(x+(vertical?d:k));
        const light=Math.min(data[p],data[p+1],data[p+2]);
        if(light<=74)continue;
        if(ridge){
          const s=3*(vertical?4:stride);
          if(light<=Math.min(data[p-s],data[p-s+1],data[p-s+2],
            data[p+s],data[p+s+1],data[p+s+2])+32)continue;
        }
        n++;
      }
      best=Math.max(best,n);
    }
    return best;
  }
  // With the consumable tray extended the first item is 16 px lower.
  // Its illustration can itself look like a bright horizontal border.
  // Require four actual edges, including contrast with the neighbouring
  // pixels, before switching layouts. A bright background alone fails.
  const firstEdges=[border(1230,157,false,true),border(1230,205,false,true),
    border(1206,181,true,true),border(1254,181,true,true)];
  // The emblem or copy mod rim can merge with the rail on its right.
  // Accept one weak side only if both crops identify the same family,
  // and the other height has no competing frame.
  const clippedBadge=()=>{
    if(firstEdges[3]<14 || firstEdges[3]>=16 || firstEdges.slice(0,3).some(v=>v<18) ||
        ahaTag(canvas,181) || border(1230,141,false,true)>=16)return false;
    const a=sample(canvas,1230,181,37),b=sample(canvas,1230,181,34);
    if(firstEdges.slice(0,3).every(v=>v>=18) && border(1230,141,false,true)<10 &&
        isCopyModIcon(a) && isCopyModIcon(b))return true;
    const name=identifyGearTile(a,a);
    return name?.endsWith('星徽') && identifyGearTile(b,b)===name;
  };
  const clippedCounter=firstEdges[0]>=16 && firstEdges[1]>=13 && firstEdges[2]>=18 &&
    firstEdges[3]>=14 && firstEdges[3]<16 && border(1230,141,false,true)<10 && countedStorm(canvas,181);
  const lower=firstEdges.every(v=>v>=16) || clippedBadge() || clippedCounter ||
    ahaTag(canvas,181) && taggedFrame(canvas,1230,181) && border(1230,208,false,true)>=16 &&
      border(1230,256,false,true)>=16 && border(1206,232,true,true)>=16 && border(1254,232,true,true)>=16;
  trayLayouts.set(slots,lower);
  let gap=false,valid=true;
  for(let i=0;i<6;i++){
    const y=gearTileY(i+2,lower);
    const edges=[border(1230,y-24,false,lower),border(1230,y+24,false,lower),
      border(1206,y,true,lower),border(1254,y,true,lower)];
    const tagged=ahaTag(canvas,y);
    // The open store puts a bright blue sky behind the short tray.
    // Absolute brightness alone turns the empty tail into gold squares.
    // A tail must start with a smooth, unmarked cell lacking all three
    // independent ridges. A later rim or recognizable tile is still a gap.
    if(!lower && !tagged && icons.length && edges.slice(1).some(n=>n>=10)){
      const ridges=[border(1230,y+24,false,true),border(1206,y,true,true),border(1254,y,true,true)];
      if(ridges.filter(n=>n>6).length<2 && !knownGearTiles(slots)?.[i+2]){
        if(ridges.every(n=>n<=6) && (gap || emptyTraySky(sample(canvas,1230,y,37),i))){
          gap=true;
          continue;
        }
        valid=false;
        break;
      }
    }
    const marked=tagged && (edges[3]>=12 && edges.slice(0,3).every(n=>n>=15) ||
      lower && taggedFrame(canvas,1230,y));
    // The cyan rim of the special bag is dim on three sides. Require
    // its actual artwork, top edge and the lowered column together.
    const bag=lower && (edges[0]>=15 || edges.slice(0,3).every(n=>n>=13)) && edges.every(n=>n>=3) &&
      edges.some(n=>n<15) && knownGearTiles(slots)?.[i+2]==='金垃圾袋';
    // A glowing purple border may hide part of a ridge from the white
    // detector. Keep all four ridges and require independent artwork in
    // this exact cell. No interpolation across a gap or a special tag.
    let framed=edges.every(n=>n>=15) || marked || bag || i===0 && clippedCounter;
    // On the open shop the sky can blend with a gold tile's right rim.
    // Keep three strong ridges and two separately identified insets.
    // The closed tray and the recipient must still pass their own checks.
    if(!framed && shelves.has(slots) && lower && !gap && !tagged &&
        edges[3]>=6 && edges.slice(0,3).every(n=>n>=18)){
      const outer=sample(canvas,1230,y,37),inner=sample(canvas,1230,y,34);
      const name=identifyGearTile(outer,outer);
      framed=!!name && identifyGearTile(inner,inner)===name;
    }
    // The dark railing can cross just one horizontal edge in the last
    // two cells. Require all other edges and matching, independent crops.
    if(!framed && !gap && !lower && !tagged && i>=4 && Math.min(edges[0],edges[1])>=8 &&
        Math.max(edges[0],edges[1])>=18 && edges[2]>=17 && edges[3]>=15){
      const outer=sample(canvas,1230,y,37),inner=sample(canvas,1230,y,34);
      const label=identifyGearTile(outer,outer);
      framed=!!label && identifyGearTile(inner,inner)===label;
    }
    // The counter on a granted 杀红眼 covers part of the right edge.
    // Require the original portrait, all three opposite rims and
    // enough of the fourth to distinguish it from an empty slot.
    if(!framed && !lower && !gap && !tagged && edges[3]>=12 &&
        edges.slice(0,3).every(n=>n>=17)){
      const tile=sample(canvas,1230,y,37);
      framed=identifyGearTile(tile,tile)==='杀红眼';
    }
    if(!framed && lower && !gap && edges[0]>=18 && edges.every(n=>n>=8) &&
        edges.reduce((s,n)=>s+n,0)>=50 && !ahaTag(canvas,y)){
      const tile=sample(canvas,1230,y,37);
      framed=!!identifyGearTile(tile,tile) || isGlassesIcon(tile) || isCopyModIcon(tile) || isFirewallIcon(tile) || elationPlusTile(tile) ||
        countedStorm(canvas,y);
    }
    if(!gap && framed)append(sample(canvas,1230,y,37),tagged);
    else if(edges.slice(1).every(n=>n<10))gap=true;
    else {valid=false;break;}
  }
  // When a full column wraps, its last cell is immediately refilled.
  // Read consecutive overflow tiles for the deletion comparison only.
  // A source in the second column is still invalid even after a shift.
  if(valid && icons.length===6)for(let i=0;i<6;i++){
    const y=gearTileY(i+2,lower),tagged=ahaTag(canvas,y,1178);
    const edges=[border(1178,y-24,false,true),border(1178,y+24,false,true),
      border(1154,y,true,true),border(1202,y,true,true)];
    const framed=edges.every(n=>n>=17) ||
      !tagged && i>0 && edges.every(n=>n>=15) && edges.filter(n=>n>=18).length>=3;
    const marked=tagged && taggedFrame(canvas,1178,y);
    // A bright overlay can lower the contrast of the overflow edges.
    // Require two separate inner crops to corroborate the framed item.
    const clipped=!lower && !tagged && (edges.every(n=>n>=10) && edges.filter(n=>n>=18).length>=3 ||
      i>0 && edges.every(n=>n>=13) && edges.filter(n=>n>=18).length>=2 && edges.reduce((a,b)=>a+b,0)>=65);
    if(!framed && !marked && !clipped)break;
    const next=sample(canvas,1178,y,37);
    if(!framed && clipped){
      const inner=sample(canvas,1178,y,34),label=identifyGearTile(next,next);
      if(!label || identifyGearTile(inner,inner)!==label)break;
    }
    if(!tagged && !identifyGearTile(next,next) && !isGlassesIcon(next) && !isCopyModIcon(next) && !elationPlusTile(next))break;
    append(next,tagged);
  }
  if(lower)lowerColumns.add(icons);
  const value=valid?icons:undefined;
  columnByBoard.set(slots,value);
  return value;
}

// The right-hand tray stays visible while the shop is open. Remember its
// actual contents without granting permission to wear anything on that page.
export function bindTrayComparison(slots,sources) {
  // Extra columns are comparison anchors, never draggable sources.
  if(!Array.isArray(sources) || sources.some(n=>!Number.isSafeInteger(n) || n<2 || n>7))return;
  const read=s=>{
    const frame=shelves.get(s)??boards.get(s),data=frame?.data.deref();
    if(!data || frame.scale*880!==1280 || frame.left!==0 || frame.top!==0)return;
    const canvas={...frame,data,scale:1},column=gearColumn(s,canvas);
    if(!column?.length || sources.some(n=>!column[n-2] ||
       ahaTag(canvas,gearTileY(n,lowerColumns.has(column)))))return;
    return column;
  };
  const first=read(slots);
  if(!first)return;
  const matches=current=>{
    const next=read(current);
    return !!next && next.length===first.length && lowerColumns.has(first)===lowerColumns.has(next) &&
      first.every((rgb,i)=>sameTrayTile(rgb,next[i]));
  };
  // Deployment grants can sort ahead of an existing mod. Report the
  // single insertion only if every old item remains in order. This
  // is a handoff, never a remapping of a previously authorized drag.
  matches.appended=current=>{
    const next=read(current);
    if(!next || next.length!==first.length+1 || next.length>6 ||
       lowerColumns.has(first)!==lowerColumns.has(next))return;
    const possible=next.flatMap((_,at)=>first.every((rgb,i)=>
      sameTrayTile(rgb,next[i+(i>=at?1:0)]))?[at]:[]);
    if(possible.length!==1)return;
    const from=possible[0]+2,item=knownGearTiles(current)?.[from];
    if(item)return {from,item,...(from<next.length+1?{shifted:{first:from,last:first.length+1,by:1}}:{})};
  };
  return matches;
}
// Each additional badge moves the row 14–15 px to the left and adds a
// matching pair of textured strips on the outside. Read both sides. A
// dim, asymmetric or partly hidden badge row must never imply a free slot.
function countWorn({data,stride},x,y) {
  let count=0;
  for(let band=0;band<3;band++) {
    const edge=7+15*band;
    let full=0,clear=0;
    for(const dx of [-edge,edge]) {
      let span=0;
      for(let c=0;c<3;c++) {
        let lo=255,hi=0;
        for(let j=y-8;j<=y+8;j++)for(let i=x+dx-4;i<=x+dx+4;i++) {
          const v=data[j*stride+i*4+c];
          lo=Math.min(lo,v);
          hi=Math.max(hi,v);
        }
        span=Math.max(span,hi-lo);
      }
      if(span>=110)full++;
      if(span<=60)clear++;
    }
    if(full===2 && count===band)count++;
    else if(clear!==2)return;
  }
  return count;
}

// A reserve portrait may carry items after a swap. Show a hint on the
// returned board only. A missing badge is never evidence of an empty slot.
// The sale dialog still has to independently prove the exact refund.
export function benchGearHints(slots) {
  const frame=boards.get(slots)??shelves.get(slots),data=frame?.data.deref();
  if(!data || frame.scale*880!==1280 || frame.top!==0 || frame.left!==0 ||
      frame.stride!==5120 || !/^[+.]{9}$/.test(slots?.bench))return;
  const canvas={data,stride:frame.stride},hints={};
  for(let i=0;i<9;i++){
    if(slots.bench[i]!=='+')continue;
    const x=292+Math.round(83.2*i),y=661;
    const count=countWorn(canvas,x,y);
    if(!count)continue;
    const badges=Array.from({length:count},(_,n)=>x+Math.round(14.5*(2*n+1-count)));
    if(badges.every(cx=>finishedRim(canvas,cx,y)))hints[i+1]=count;
  }
  if(Object.keys(hints).length)return hints;
}

// A single loose component has a different rim. Read the lower edge of
// the existing gold piece, allowing for a small counter on its left.
function finishedRim({data,stride},x,y) {
  for(const dy of [10,9,11,2,1,3,-12,-13,-20,-21]){
    let run=0;
    for(let u=x-11;u<=x+11;u++){
      const p=(y+dy)*stride+4*u;
      run=data[p]>=data[p+1]-2 && data[p+1]>123 && data[p]-data[p+2]>40 &&
        data[p+2]<185?run+1:0;
      if(run>=11)return true;
    }
  }
  return [0,-8].some(d=>countedRim({data,stride},x,y+d));
}

function countedRim({data,stride},x,y) {
  // A counted, locked finished item (e.g. 杀红眼) can have a violet
  // border instead of a gold one. Require the gold top, violet frame,
  // dark-backed counter and lock together at a single card height.
  const count=(l,r,t,b,test)=>{
    let n=0;
    for(let j=t;j<=b;j++)for(let i=l;i<=r;i++){
      const p=(y+j)*stride+4*(x+i);
      if(test(data[p],data[p+1],data[p+2]))n++;
    }
    return n;
  };
  const violet=(r,g,b)=>r>143 && r-g>40 && b-g>7;
  const white=(r,g,b)=>Math.min(r,g,b)>179;
  return count(-11,11,-12,-12,violet)>=16 &&
    count(-10,8,-11,-10,(r,g,b)=>r>176 && g>120 && r-b>38)>=23 &&
    count(1,11,9,10,violet)>=16 &&
    count(4,11,1,8,white)>=22 && count(-10,-3,1,11,white)>=12 &&
    count(-10,-3,1,11,(r,g,b)=>Math.max(r,g,b)<72)>=12;
}
// A two-star glow can spill over the upper edge of the empty badge row.
// Require an uninterrupted strip of the actual blue playfield through
// every possible badge centre. Never overrule a positive item count.
function bareFieldStrip({data,stride},x,y) {
  for(let j=y-5;j<=y+5;j++)for(let i=x-38;i<=x+38;i++){
    const p=j*stride+i*4,r=data[p],g=data[p+1],b=data[p+2];
    if(b<119 || b-r<62 || b-g<73 || r<25 || g<18 || r>132 || g>136)return false;
  }
  return true;
}
function badgeX(slots,row,slot){
  return (row==='front'?496:slots.extraBack==='peppy'?351:399)+97*(slot-1);
}

// A new bond can raise a fully equipped front portrait and draw a
// horizontal flare across the top half of all three badges. The bottom
// halves must still match in order. The final component has a smaller
// inset than a gold-framed emblem, so use exactly one geometry per type.
function litThirdSlot(canvas,x,before,icon,component){
  const {data,stride}=canvas;
  const flare=[309,310,311,312].some(y=>{
    let light=0,warm=0;
    for(let u=x-36;u<=x+36;u++){
      const p=y*stride+4*u;
      if(data[p]>=205 && data[p+1]>137)light++;
      if(data[p]>data[p+2]+46)warm++;
    }
    return light>=60 && warm>=36;
  });
  if(!flare)return false;
  const refs=[before.badges[1],before.badges[3],icon];
  for(const [j,dx] of [-28,0,27].entries()){
    const patch=(component && j===2 ? sample(canvas,x+28,314,18) :
      sample(canvas,x+dx,j===2?316:315,21)).slice(54);
    const score=t=>distance(t.slice(54),patch);
    const own=score(refs[j]);
    if(own>(j===2?27:22) || refs.some((t,k)=>k!==j && score(t)<own+8) ||
        j===2 && before.column.some(t=>distance(t,icon)>16 && score(t)<own+12))return false;
  }
  return true;
}

// Filling the last slot cancels equipment tracking. The notification
// masks only the bottom edge of the three front-row badges. Match the
// visible five rows of both earlier pieces and the new emblem's centre.
export function matchesFullRowNotice(slots,step,before,after,component=false){
  const f=boards.get(slots),data=f?.data.deref(),icon=before.column?.[step.source-2];
  if(!data || !icon || step.row!=='front' || step.equipped!==2 || before.equipped!==2 ||
      after.equipped!==3 || identifyGearTile(icon,icon)!==step.item ||
      [0,2,4].some(i=>after.contrast[i]<=110))return false;
  const x=badgeX(slots,'front',step.slot);
  if(component || step.item?.endsWith('星徽')){
    const lit=litThirdSlot({...f,data,scale:1},x,before,icon,component);
    if(component || lit)return lit;
  }
  if(!before.pair)return false;
  for(let y of [332,337])for(let u=x-36;u<=x+36;u+=3){
    const p=y*f.stride+4*u;
    if(Math.max(data[p],data[p+1],data[p+2])>=75)return false;
  }
  if(![0,1].every(i=>distance(before.badges[2*i+1].slice(0,90),after.badges[2*i].slice(0,90))<=14))
    return false;
  const canvas={...f,data,scale:1};
  const score=t=>match(t,canvas,x+27,320,18,1);
  const best=score(icon);
  return best<=23 && !before.column.some(t=>distance(t,icon)>16 && score(t)<best+12);
}

export function readLooseGear(slots,source,row,slot) {
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!frame || frame.scale*880!==1280 || frame.top!==0 || frame.left!==0 ||
      !Number.isInteger(source) || source<2 || source>7 || !['front','back'].includes(row) ||
      !Number.isInteger(slot) || slots[row]?.[slot-1]!=='+')return;
  const key=source+'/'+row+slot;
  let cache=samplesByBoard.get(slots);
  if(cache?.has(key))return cache.get(key);
  if(!data)return;
  const canvas={...frame,data,scale:1};
  const x=badgeX(slots,row,slot),y=row==='front'?323:497;
  const cy=Math.round(gearTileY(source,true));
  const item=sample(canvas,1230,cy,37);
  const badges=[-29,-14,0,14,29].map(dx=>sample(canvas,x+dx,y,21));
  const range=a=>Math.max(...[0,1,2].map(k=>{
    const ch=a.filter((_,i)=>i%3===k);
    return Math.max(...ch)-Math.min(...ch);
  }));
  // An Aha-only tag at the lower right opens a different recipe popup.
  let red=0,orange=0;
  for(let j=cy+8;j<cy+23;j++)for(let i=1237;i<1253;i++) {
    const off=j*frame.stride+i*4;
    if(data[off]>174 && data[off]-data[off+1]>74 && data[off]-data[off+2]>36)red++;
    if(data[off]>210 && data[off+1]>115 && data[off+1]-data[off+2]>48)orange++;
  }
  // The saw has a red field in two opposite corners. A red lower-right
  // *tag* alone is never enough. Check both ends of the diagonal silver
  // blade and leave the generic ordinary-item rule unchanged.
  const cell=(x,y,fn)=>{const i=3*(6*y+x);return fn(item[i],item[i+1],item[i+2]);};
  const crimson=(r,g,b)=>r>126 && r-g>83 && r-b>72;
  const steel=(r,g,b)=>Math.min(r,g,b)>91 && Math.max(r,g,b)-Math.min(r,g,b)<47;
  const detailed=range(item)>=105;
  const redBlade=detailed && red>=30 && red<112 &&
    cell(0,0,crimson) && cell(1,1,crimson) && cell(0,1,crimson) &&
    cell(5,5,crimson) && cell(4,5,crimson) &&
    cell(1,4,steel) && cell(1,3,steel) && cell(4,1,steel);
  // Hacker mods occupy a corner socket. The pointer can lift the card
  // by eight pixels, independently of the row of normal badges.
  const corner=[-84,-76].map(dy=>sample(canvas,x-26,y+dy,17));
  // On the compact Chinese card the glyph is inset from the purple
  // frame. Measure its centre at both settled and raised heights too.
  for(const dy of [-92,-91,-84,-83])
    corner.push(sample(canvas,x-23,y+dy,dy%2?16:14));
  // The edge of the card has a narrower pitch than the lower badges.
  // A meal and a copy mod can both sit on this edge, also when raised.
  const foodX=(row==='front'?468:slots.extraBack==='peppy'?325:372)+95*(slot-1);
  const foodCorner=[-92,-84].map(dy=>sample(canvas,foodX,y+dy,16));
  // The 15 px glyph sits inside the frame, at the same two hover heights.
  const copyCorner=row==='front'?[-91,-84].map(dy=>sample(canvas,x-27,y+dy,15)):undefined;
  const equipped=countWorn(canvas,x-2,y);
  const pair=framedPair(canvas,x-2,y,equipped);
  const haloClear=!pair && equipped===undefined && bareFieldStrip(canvas,x,y);
  const column=gearColumn(slots,canvas),lower=lowerColumns.has(column),mid=gearTileY(source,lower);
  const tagged=ahaTag(canvas,mid);
  const centred=column?.[source-2];
  // The red book cover fills the lower right of the icon. Require the
  // named centred tile as well as an independent negative Aha tag check.
  const manual=!tagged && red>=30 && centred && identifyGearTile(centred,centred)==='战场进化手册';
  // The gold armour can trip the red-corner filter. Both centre crops
  // must agree on this item and the independent tag check still applies.
  const armor=!tagged && red>=30 && centred && identifyGearTile(centred,centred)==='幻造巨铠' &&
    identifyGearTile(sample(canvas,1230,mid,34),sample(canvas,1230,mid,34))==='幻造巨铠';
  if(equipped===2 && centred && !tagged && !insetReceipts.has(centred)){
    let name=identifyGearTile(centred,centred);
    if(!name){
      const a=sample(canvas,1230,mid,34),b=sample(canvas,1230,mid,36);
      const inner=identifyGearTile(a,a);
      if(inner && identifyGearTile(b,b)===inner)name=inner;
    }
    if(!name && countedStorm(canvas,mid))name='火力风暴潮';
    insetReceipts.set(centred,name);
  }
  // The older pointer sample is 16 px low and can include the top of
  // the next tagged item. Require both framed cells and an independently
  // clear source. Never mark the special item itself as ordinary.
  const spill=red>=30 && column?.[source-1] && ahaTag(canvas,mid+51.2) &&
    range(column[source-2])>=105 && red<60 &&
    column[source-2].every((c,i,rgb)=>i%3!==0 || c<174 || c-rgb[i+1]<74 || c-rgb[i+2]<36);
  const glasses=lower && orange>=60 && !tagged && isGlassesIcon(column?.[source-2]);
  const copyMod=lower && !tagged && isCopyModIcon(column?.[source-2]);
  const elationPlus=lower && !tagged && orange>=40 && elationPlusTile(column?.[source-2]);
  const out={item,badges,corner,foodCorner,copyCorner,pair,column,lower,contrast:badges.map(range),
    ...(manual?{manual:true}:{}),
    ...(armor?{armor:true}:{}),
    ...(equipped===1 && !pair && finishedRim(canvas,x-2,y)?{finishedRim:true}:{}),
    ...(haloClear?{haloClear:true}:{}),
    ...(glasses?{glasses:true}:{}),
    ...(copyMod?{copyMod:true}:{}),
    ...(elationPlus?{elationPlus:true}:{}),
    ordinary:detailed && !tagged && (red<30 || !!spill),redBlade:redBlade && !tagged,
    equipped};
  if(!cache)samplesByBoard.set(slots,cache=new Map());
  cache.set(key,out);
  return out;
}

export const gearDifference=distance;

// The two normal pieces keep both positions during a corner mod swap.
// Do not count the red flame around the portrait as a third badge.
function framedPair(canvas,x,y,equipped) {
  const {data,stride}=canvas;
  for(const lift of [0,8]){
    const gold=(u,dy=10)=>{
      const p=(y+dy-lift)*stride+u*4;
      return data[p]>=data[p+1]-2 && data[p+1]>123 && data[p]-data[p+2]>40 && data[p+2]<185;
    };
    const pair=[x-14,x+14];
    if(gold(x) && gold(x-1))continue;
    const rims=pair.map(u=>{
      let lit=0;
      for(let k=u-10;k<=u+10;k++)if(gold(k))lit++;
      return lit;
    });
    // A counter can cover part of the left gold rim. The right item
    // may have a purple rim. In this case require an independent
    // two-icon count, a full right rim and a break between the two.
    const mixed=!rims.every(n=>n>=19);
    // A purple faction badge can be first. The second gold armour has
    // a counter across the bottom-left edge. Check both upper borders,
    // the purple lower rim, the gap and two scales of the armour itself.
    if(mixed && equipped===2 && rims[0]<11 && rims[1]>=8 &&
        !gold(x,-12) && !gold(x-1,-12)){
      let top=0,bottom=0,right=0;
      const purple=(u,dy)=>{
        const p=(y+dy-lift)*stride+4*u;
        return data[p]>140 && data[p]-data[p+1]>39 && data[p+2]-data[p+1]>7;
      };
      for(let k=-10;k<=10;k++){
        if(purple(x-14+k,-12))top++;
        if(purple(x-14+k,10))bottom++;
        if(gold(x+14+k,-12))right++;
      }
      if(top>=15 && bottom>=18 && right>=19 && !purple(x,10) &&
          [18,19].every(w=>{
            const a=sample(canvas,x+15,y-lift-1,w);
            return identifyGearTile(a,a)==='幻造巨铠';
          }))return pair.map(u=>sample(canvas,u,y-lift,20));
    }
    // Light artwork can wash out a few pixels along a gold lower edge.
    // Require both full upper rims, a break on both edges and a separate
    // two-item count. Never infer a second badge solely from its artwork.
    if(mixed && equipped===2 && rims.every(n=>n>=15) &&
        !gold(x,-12) && !gold(x-1,-12) && pair.every(u=>{
          let top=0;
          for(let k=u-10;k<=u+10;k++)if(gold(k,-12))top++;
          return top>=19;
        }))return pair.map(u=>sample(canvas,u,y-lift,20));
    if(equipped===2 && rims[1]>=11 && countedRim(canvas,x-14,y-lift)){
      let top=0;
      for(let u=x+4;u<=x+24;u++){
        const p=(y-12-lift)*stride+4*u;
        if(data[p]>=data[p+1]-2 && data[p+1]>123 && data[p]-data[p+2]>40 && data[p+2]<185)top++;
      }
      if(top>=18 || rims[1]>=19)return pair.map(u=>sample(canvas,u,y-lift,20));
    }
    if(mixed){
      if(equipped!==2 || rims[0]<11)continue;
      const purple=u=>{
        const p=(y+10-lift)*stride+u*4;
        return data[p+2]>140 && data[p+2]-data[p]>10 && data[p]>104;
      };
      let lit=0;
      for(let u=x+4;u<=x+24;u++)if(purple(u))lit++;
      if(lit<19 || [x-1,x].every(u=>purple(u) || gold(u)))continue;
    }
    const centre=y-lift-(mixed && lift?1:0);
    return pair.map(u=>sample(canvas,u,centre,20));
  }
}

// On hover the original badge and the card lift by exactly 8 px.
// Require the same single, centred item with its count still visible.
export function sameRaisedBadge(slots,row,slot,before){
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || before.equipped!==1 || before.pair || !before.badges?.[2])return false;
  const canvas={...frame,data,scale:1};
  const x=badgeX(slots,row,slot),y=(row==='front'?323:497)-8;
  // Count on the regular scan line below the highlight. Raising the
  // count window too would include the white bottom edge of the card.
  return countWorn(canvas,x-2,y+8)===1 && distance(before.badges[2],sample(canvas,x,y,21))<=13;
}

// When a socket changes on a full card, the glow can tint the upper
// halves of all three badges. Compare the intact lower halves in order,
// rejecting a swapped pair even if the tint itself is almost identical.
export function sameRaisedTriple(slots,row,slot,before){
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || before.equipped!==3 || !(before.glasses || before.copyMod || before.elationPlus))return false;
  const canvas={...frame,data,scale:1};
  const x=badgeX(slots,row,slot),y=(row==='front'?323:497)-8;
  const badges=[0,2,4].map(i=>before.badges[i]);
  return badges.every((old,i)=>{
    const current=sample(canvas,x+29*(i-1),y,21);
    const cost=b=>distance(b.slice(54),current.slice(54));
    const full=distance(old,current),lower=cost(old);
    if(full<=37 && lower<=22 && !badges.some(other=>cost(other)+6<lower))return true;
    // The orange glow of an upgraded mod can cover one upper corner.
    // The clean lower half must identify a unique position. On the
    // cassette also verify the bottom two rows and a larger margin.
    if(before.elationPlus)return full<=45 && lower<=18 &&
      distance(old.slice(-36),current.slice(-36))<=13 &&
      badges.every((other,j)=>i===j || lower+20<cost(other));
    return !!before.copyMod && full<=40 && lower<=17 &&
      badges.every((other,j)=>i===j || lower+14<cost(other));
  });
}

// Two lucky stars produce a green die and two random items. This cue
// identifies the die only, never the other items or a drag target.
export function hasLuckyDie(slots,row,slot) {
  const f=boards.get(slots),data=f?.data.deref();
  if(!data || f.stride!==5120 || f.top || f.left || f.scale*880!==1280 ||
      !['front','back'].includes(row) || slots[row]?.[slot-1]!=='+')return false;
  const x=badgeX(slots,row,slot)-31;
  for(const lift of [0,8]){
    const y=(row==='front'?323:497)-lift;
    let green=0,centre=0,rim=0;
    for(let j=-10;j<=10;j++)for(let i=-10;i<=10;i++){
      const p=(y+j)*f.stride+4*(x+i),r=data[p],g=data[p+1],b=data[p+2];
      if(g-r>23 && g>98 && b>=r+10 && g>b-15){
        green++;
        if(i*i+j*j<36)centre++;
      }
      if(Math.max(Math.abs(i),Math.abs(j))>=9 && r>157 && g>115 && r-b>40)rim++;
    }
    if(green>=113 && green<=239 && centre>=68 && rim>=104)return true;
  }
  return false;
}

// A resumed second recipe must bind the component already on the right.
// The hovered row rises eight pixels. Match both inset sizes at one height.
export function readWornPair(slots,row,slot){
  const f=boards.get(slots),data=f?.data.deref();
  if(!data || f.left || f.top || f.stride!==5120 || f.scale*880!==1280 ||
      !['front','back'].includes(row) || slots[row]?.[slot-1]!=='+')return;
  const c={...f,data,scale:1},x=badgeX(slots,row,slot)+13;
  let pair;
  for(const lift of [0,8]){
    const y=(row==='front'?322:496)-lift;
    const nameAt=u=>{
      const a=sample(c,u,y,18),b=sample(c,u,y,19);
      const name=identifyGearTile(a,a);
      return name && identifyGearTile(b,b)===name ? name : undefined;
    };
    const right=nameAt(x);
    if(!right)continue;
    const left=nameAt(x-29);
    if(pair && (pair.right!==right || pair.left!==left))return;
    pair={left,right};
  }
  return pair;
}

export function hasRightComponent(slots,row,slot,name){
  return !!name && readWornPair(slots,row,slot)?.right===name;
}

// A hovered unit can rise 8 px and light both edges of the card. This
// is a transfer receipt, never permission to equip a glowing card.
export function matchesRaisedRow(slots,row,slot,before,n,source,item) {
  const frame=boards.get(slots),data=frame?.data.deref();
  const icon=before.column?.[source-2]??before.item;
  if(!data || !icon || before.equipped!==n || ![1,2].includes(n))return false;
  const canvas={...frame,data,scale:1};
  const x=badgeX(slots,row,slot)-2,y=(row==='front'?323:497)-8;
  const gold=(u,v)=>{
    const p=v*frame.stride+u*4;
    return data[p]>=data[p+1]-2 && data[p+1]>123 && data[p]-data[p+2]>40 && data[p+2]<185;
  };
  const centres=Array.from({length:n+1},(_,j)=>x+Math.round(14.5*(2*j-n)));
  const goldRims=[y+9,y+10,y+11].some(v=>centres.every((u,j)=>{
    let lit=0;
    for(let k=u-10;k<=u+10;k++)if(gold(k,v))lit++;
    return lit>=19 && (!j || !gold(u-14,v) || !gold(u-15,v));
  }));
  const target=centres[n];
  const best=item=>Math.min(match(item,canvas,target,y,21),match(item,canvas,target,y,18));
  const score=best(icon);
  if(before.column?.some(other=>distance(other,icon)>16 && best(other)+8<score))return false;
  // A counter or a blue rarity border can break the gold rim. Require
  // an identified source, an exact count and tight matches for every
  // old item at the new centres as well as the appended piece.
  const identified=identifyGearTile(icon,icon);
  const inset=n===2 && !!item && !!before.column && !identified && score<=24 && insetReceipts.get(icon)===item &&
    !before.column.some(other=>distance(other,icon)>16 && best(other)<score+12);
  // A numbered rear item can cover the lower scan line when the card
  // lifts. Only accept the upper line if the regular count is unreadable,
  // both source samples identify the same item and both old/new badges
  // match tightly. A competing tray item or a third badge still blocks.
  const count=countWorn(canvas,x,y+8);
  if(count===undefined && n===1 && row==='back' && item && before.column && identified===item &&
      identifyGearTile(before.item,before.item)===item && score<=24 && best(before.item)<=24 &&
      !before.column.some(other=>distance(other,icon)>16 && best(other)<score+12) &&
      countWorn(canvas,x,y+6)===2 && match(before.badges[2],canvas,centres[0]+2,y,21,1)<=13)
    return true;
  if(item && score<=27 && (identified===item || inset) &&
      count===n+1 && centres.slice(0,n).every((u,j)=>
        match(before.badges[3-n+2*j],canvas,u+2,y,21,1)<=15))return true;
  if(!before.column)return false;
  if(!goldRims){
    if(n!==1 || row!=='back')return false;
    const purple=(u,v)=>{
      const p=v*frame.stride+u*4,r=data[p],b=data[p+2];
      return b>140 && b-r>10 && r>104;
    };
    if(!centres.every(u=>[y+9,y+10,y+11].some(v=>{
      let lit=0;
      for(let k=u-10;k<=u+10;k++)if(purple(k,v) || gold(k,v))lit++;
      return lit>=18 && !purple(x,v) && !gold(x,v);
    })))return false;
  }
  for(let j=0;j<n;j++){
    const old=before.badges[3-n+2*j];
    if(match(old,canvas,centres[j]+2,y,21,1)>23)return false;
  }
  return score<=44;
}

// A card rises under the pointer and settles again when it leaves. Compare
// the actual destination with the source icon at both badge heights and
// reject a better match to a different item from the reviewed inventory.
export function matchesWornIcon(slots,row,slot,icon,others,equipped=0) {
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || !icon || ![0,1,2].includes(equipped))return false;
  const canvas={...frame,data,scale:1};
  const x=badgeX(slots,row,slot)+14*equipped,y=row==='front'?323:497;
  const patches=[];
  for(const dx of [-4,-2,0])for(const lift of [-10,-8,-2,0])for(const size of [17,20])
    patches.push(sample(canvas,x+dx,y+lift,size));
  const best=item=>Math.min(...patches.map(p=>distance(item,p)));
  const score=best(icon);
  return score<=60 && !others.some(item=>distance(icon,item)>16 && best(item)+8<score);
}

// A protagonist's flame can invalidate the count even when both old
// frames are fully visible. A counter on the new item also shifts the
// best-fitting inset. Prove the original pair twice, its shift into the
// first two positions, and a separate, tight match at the new position.
// Removal, wearer, alternate source icons and a second frame are still
// checked by the regular loadout workflow.
export function recenteredPairReceipt(slots,step,before,after) {
  if(step.row!=='front' || step.equipped!==2 || step.combine || step.socketEmpty ||
      before.equipped!==undefined || before.pair?.length!==2 || !before.ordinary ||
      after.equipped!==3 || ![0,2,4].every(i=>after.contrast[i]>110) ||
      distance(before.item,after.badges[4])>46)return false;
  const frame=boards.get(slots),data=frame?.data.deref();
  if(!data || frame.scale*880!==1280 || frame.top!==0 || frame.left!==0)return false;
  for(let i=0;i<2;i++){
    const prev=before.badges[i*2+1],next=after.badges[i*2];
    if(distance(prev,next)>17 || distance(before.pair[i],next)>24 ||
        distance(before.pair[i],after.badges[i*2+2])<30)return false;
  }
  const canvas={...frame,data,scale:1},x=badgeX(slots,'front',step.slot)+27;
  // The counter at lower left and privilege symbol at lower right need
  // to coexist on this frame. Plain artwork or a purple border alone
  // must not compensate for the bad initial count.
  let digits=0,backing=0,symbol=0,purple=0;
  for(let j=323;j<=327;j++)for(let i=-13;i<=13;i++){
    const p=j*frame.stride+4*(x+i),r=data[p],g=data[p+1],b=data[p+2];
    if(i<-2){
      if(Math.min(r,g,b)>165)digits++;
      if(Math.max(r,g,b)<75)backing++;
    }
    if(i>=2 && Math.min(r,g,b)>165)symbol++;
    if(r>139 && b>115 && r-g>20)purple++;
  }
  return digits>=9 && backing>=11 && symbol>=16 && purple>=21 &&
    match(before.item,canvas,x,323,18)<=30 && match(before.item,canvas,x,323,21)<=36;
}

export const knownCurrencyTracking=handle=>tracked.has(handle);

export function checkTrackedGear(slots,step,offered) {
  const plan=tracked.get(step.tracking), frame=boards.get(slots);
  const data=frame?.data.deref();
  const item=plan?.items[step.item-1];
  if (!data || !item || slots[step.row]?.[step.slot-1]!=='+') return 'review';
  const board={...frame,data};
  const units=[];
  for(const row of ['front','back'])for(let i=0;i<slots[row].length;i++){
    if(slots[row][i]!=='+') continue;
    const x=(row==='front'?343.1:slots.extraBack==='peppy'?246.2:278.5)+64.6*i;
    const y=row==='front'?186:305;
    units.push({row,slot:i+1,x,y,score:match(plan.portrait,board,x,y,36)});
  }
  units.sort((a,b)=>a.score-b.score);
  const best=units[0];
  if (best.row!==step.row || best.slot!==step.slot || best.score>22 ||
      units[1] && units[1].score-best.score<4) return 'review';
  if (offered) {
    const target=match(plan.portrait,board,810,89,18,1);
    const incoming=sample(board,764,89,24);
    const cost=distance(item,incoming);
    if (target>22 || cost>22 || plan.items.some((other,i)=>i!==step.item-1 &&
        distance(other,incoming)<cost+8)) return 'review';
  }
  // One badge is centered, two are at +/- 10, three at +/- 20 and 0.
  // Review any pre-existing matching icon or unresolved replacement.
  const count=step.equipped+(offered?0:1);
  const baseX=440+(best.x-440)*1.02;
  const scores=Array.from({length:count},(_,i)=>{
    const x=baseX+20*(i-(count-1)/2);
    return Math.min(...[-4,-2,0,2].map(lift=>match(item,board,x,best.y+37+lift,13,1)));
  });
  if (offered) return scores.every(score=>score>30)?'offered':'review';
  return scores.filter(score=>score<=30).length===1?'equipped':'review';
}
