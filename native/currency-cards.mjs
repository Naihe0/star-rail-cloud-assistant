// Optional read-only hints for a verified 4.8 standard run. No gameplay client,
// window handle, ticket, selection or record-writing method reaches this worker.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const standard={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
const layouts={
  'investment-environment': {centers:[294,640,986]},
  investment: {centers:[307,640,972]},
  'plot-armor': {centers:[280,1000]},
};
const key=s=>s.normalize('NFKC').replaceAll(/[•.．]/g,'·').replaceAll(/\s/g,'').toLowerCase();

// Eliminate ordinary boards and battles cheaply. A positive here is insufficient
// to name a choice. Require an independently read header and an exact catalog hit.
export function possibleCurrencyCards(image) {
  const {data,width,height}=image??{};
  if(width!==1280 || height!==720 || data?.length!==width*height*4)return false;
  const teal=(r,g,b)=>r<154 && b>140 && g>140 && g>r+55 && b>r+55;
  const dim=(r,g,b)=>r<80 && g<88 && b<105;
  const blue=(r,g,b)=>b>103 && b>r*1.35 && b>g*1.25;
  const bright=(r,g,b)=>r>175 && g>175 && b>175;
  const frac=(l,t,r,b,test,sx=4)=>{
    let hits=0,n=0;
    for(let y=t;y<b;y+=2)for(let x=l;x<r;x+=sx){
      const i=4*(x+y*width);
      n++;
      if(test(data[i],data[i+1],data[i+2]))hits++;
    }
    return hits/n;
  };
  if(frac(541,51,738,68,teal,2)>.045 && frac(536,82,744,98,teal)>.55 &&
     frac(507,49,539,70,dim)>.6)return true;
  if(frac(572,56,709,98,bright,2)<=.045)return false;
  if(frac(400,46,540,76,blue)>.48 && frac(750,45,860,74,blue)>.48)return true;
  return frac(378,53,551,85,dim)>.86 && frac(740,52,970,84,dim)>.86 &&
    frac(599,54,680,89,bright,2)>.055 && frac(170,198,360,259,blue)>.38;
}

export function currencyCardTitles(rows) {
  const found=[];
  for(const {x,y,s} of rows){
    if(!Number.isInteger(x)||!Number.isInteger(y)||y<45||y>85)continue;
    if(s==='请选择投资策略' && Math.abs(x-575)<12)
      found.push({kind:'investment',y:y>69?334:319});
    if(s==='选择一个角色获得主角光环' && Math.abs(x-544)<12)
      found.push({kind:'plot-armor',y:284});
    if(s==='投资环境' && Math.abs(x-603)<12)
      found.push({kind:'investment-environment',y:254});
  }
  if(found.length===1)return found[0];
}

export async function matchCurrencyCards(header,directory,readStrip) {
  const cue=currencyCardTitles(header);
  if(!cue)return;
  const {kind}=cue, {centers}=layouts[kind];
  const known=new Map();
  for(const entry of directory){
    if(entry.kind!==kind||typeof entry.name!=='string'||!entry.name.trim())continue;
    const label=key(entry.name);
    // Distinct entries that collapse to the same OCR spelling are ambiguous.
    if(known.has(label)){known.set(label,null);continue}
    known.set(label,{name:entry.name,...(entry.effect?{effect:entry.effect}:{})});
  }
  const cards=centers.map(()=>null),conflicts=new Set(),visible=new Set();
  const readRow=async (y,pad,scale)=>{
    const rows=await readStrip(y,pad,scale);
    for(const [i,center] of centers.entries()){
      const title=rows.filter(t=>Math.abs(t.x-center)<112 && Math.abs(t.y-y)<10)
        .sort((a,b)=>a.x-b.x).map(t=>t.s).join('');
      // A whole row may be absent from a new user's library. Retain only
      // the position for human review, never the untrusted OCR string.
      const text=key(title);
      // A character detail panel in front of the second card shows numeric
      // stats or fractions at the same height as the missing title.
      if(text.length>=2 && text.length<=28 && /\p{L}/u.test(text))visible.add(i);
      const card=known.get(text);
      if(!card||conflicts.has(i))continue;
      if(cards[i] && card.name!==cards[i].name){
        conflicts.add(i);
        cards[i]=null;
      }else cards[i]=card;
    }
  };
  // Some layout variants use taller cards. Never merge different rows.
  let y=cue.y;
  await readRow(y,6,kind==='plot-armor'?3:2);
  if(cards.every(c=>!c) && kind==='investment' && y===319){
    y=372;
    await readRow(y,6,2);
  }
  if(cards.some(c=>!c))await readRow(y,15,2);
  if(cards.some(c=>!c))await readRow(y,6,kind==='plot-armor'?2:3);
  const reviewSlots=centers.flatMap((_,i)=>visible.has(i)&&!cards[i]?.effect?[i+1]:[]);
  if(cards.some(Boolean)||reviewSlots.length)
    return {readOnly:true,kind,cards,...(reviewSlots.length?{reviewSlots}:{})};
}

const helper=fileURLToPath(new URL('./windows/CurrencyCards.ps1',import.meta.url));
function startWorker() {
  const exe=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-File',helper],
    {windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  child.on('error',()=>child.stdout.destroy());
  child.stdin.on('error',()=>child.stdout.destroy());
  let ready=false;
  const next=async()=>{
    const {done,value}=await lines.next();
    if(done || value.length>8192)throw Error('card-ocr-unavailable');
    return value;
  };
  const ask=async text=>{
    child.stdin.write(text+'\n');
    const response=JSON.parse(await next());
    if(!Array.isArray(response)||response.length>40)throw Error('card-ocr-unavailable');
    return response;
  };
  return {
    async read(jpeg,lookup) {
      if(!ready){
        if(await next()!=='ready')throw Error('card-ocr-unavailable');
        ready=true;
      }
      let header=await ask(jpeg.toString('base64'));
      try {
        // A partial word may justify one more read, never a category match.
        if(!currencyCardTitles(header) && header.some(t=>/环境|投资|策略|主角|光环/u.test(t.s)))
          header=await ask('header');
        if(!currencyCardTitles(header))return;
        const entries=await lookup({...standard,op:'directory'});
        return await matchCurrencyCards(header,entries,(y,pad,scale)=>ask([y,pad,scale].join(' ')));
      } finally { child.stdin.write('done\n') }
    },
    close(){child.stdin.end()},
    cancel(){child.kill()},
  };
}

// Reuse a single hidden language engine. No queued or delayed hints if busy.
// A missing language pack, policy restriction or timeout leaves ordinary review intact.
export function openCurrencyCardReader({version,season,runMode,index}={}) {
  const supported=process.platform==='win32' && version===standard.version &&
    season===standard.season && runMode===standard.runMode && typeof index==='function';
  let worker,busy=false,closed=false,disabled=!supported;
  return {
    get status(){return closed?'closed':disabled?'unavailable':busy?'reading':worker?'ready':'idle'},
    async read(jpeg,image){
      if(busy || closed || disabled || !Buffer.isBuffer(jpeg) || jpeg.length>1048576 ||
          jpeg.length<16 || jpeg.readUInt16BE(0)!==0xffd8 || jpeg.readUInt16BE(jpeg.length-2)!==0xffd9 ||
          !possibleCurrencyCards(image))return;
      busy=true;
      let timer;
      try{
        const cold=!worker;
        worker??=startWorker();
        timer=setTimeout(()=>worker.cancel(),cold?4500:1200);
        const out=await worker.read(jpeg,index);
        if(!closed)return out;
      }catch{
        disabled=true;
        worker?.close();
      }finally{
        clearTimeout(timer);
        busy=false;
        if(closed)worker?.close();
      }
    },
    close(){closed=true;if(!busy)worker?.close()},
  };
}
