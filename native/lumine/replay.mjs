// Explicit, local, input-free inference on compressed gameplay recordings.
// A replay scores suggestions, never the unobserved outcome of an action.
import { readFile, realpath } from 'node:fs/promises';
import { resolve,relative,isAbsolute,sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createLumineWorker,goals } from './client.mjs';

function times(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  const quantile=p=>sorted[Math.max(0,Math.ceil(values.length*p)-1)];
  return {count:values.length,median:quantile(.5),p95:quantile(.95)};
}

export async function benchmarkLocal({manifest,root,rounds=1,home}) {
  const folder=await realpath(root);
  const entries=JSON.parse((await readFile(manifest,'utf8')).replace(/^\uFEFF/,''));
  if (!Array.isArray(entries) || !entries.length || entries.length>120 ||
      !Number.isSafeInteger(rounds) || rounds < 1 || rounds > 5) throw Error('bounded-local-replay-required');
  const frames=[];
  for (const {file,goal,expected,target} of entries) {
    if (!goals.includes(goal) || !['left','right','forward','stop'].includes(expected)) throw Error('invalid-case');
    const path=await realpath(resolve(folder,file));
    const rel=relative(folder,path);
    if (isAbsolute(rel) || rel.split(sep)[0]==='..') throw Error('outside-frame-directory');
    const jpeg=await readFile(path);
    if (jpeg.length>8_000_000 || jpeg.readUInt16BE(0)!==0xffd8) throw Error('jpeg-required');
    frames.push({jpeg,goal,expected,target});
  }
  const worker=await createLumineWorker({home});
  try {
    const observations=[];
    for (let round=0;round<rounds;round++) for (const [index,{jpeg,goal,expected,target}] of frames.entries()) {
      const {proposal:a,engineMs,totalMs,peakMiB}=await worker.suggest(jpeg,goal,target);
      const label=a.kind==='look' ? (a.dx>0?'right':'left') :
        a.kind==='walk' ? (a.key==='W'?'forward':'other') : a.kind;
      observations.push({round,index,goal,expected,label,grounded:Boolean(target),engineMs,totalMs,peakMiB,
        agreed: expected==='stop' ? ['wait','decline'].includes(label) : expected===label});
    }
    const warm=observations.slice(1);
    return {modelId:worker.modelId,engine:worker.engine,loadMs:worker.loadMs,peakMiB:worker.peakMiB,
      warmMs:times(warm.map(v=>v.totalMs)),inputs:0,observations};
  } finally {
    await worker.close();
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values}=parseArgs({options:{root:{type:'string'},manifest:{type:'string'},
    home:{type:'string'},rounds:{type:'string',default:'1'}}});
  console.log(JSON.stringify(await benchmarkLocal({...values,rounds:Number(values.rounds)}),null,2));
}
