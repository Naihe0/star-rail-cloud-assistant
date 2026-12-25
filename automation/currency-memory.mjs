import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { currencyBudget } from './currency-coins.mjs';
import { supportsCurrencySeason } from './currency.mjs';

// Private facts from one game. Never merge these into the shared Data Bank.
// The account alias and IDs are used for isolation, never written in clear.
const label=x=>typeof x==='string' && x.trim() && x.length<=140;
function project(record) {
  const {interest,investments=[],guide,tracking=[],targets=[],tradeStrategy,effects=[]}=record;
  if(![investments,tracking,targets,effects].every(a=>Array.isArray(a) &&
      a.length<=32 && [...a].every(label)) || guide!==undefined && !label(guide) ||
      !(interest || interest===null && (tradeStrategy || guide || investments.length || effects.length)) ||
      tradeStrategy!==undefined && !label(tradeStrategy)) {
    throw new TypeError('核对当前局投资、攻略和追踪项。');
  }
  // An early strategy choice can be verified before the interest tooltip
  // appears. Null is explicit, never interpreted as zero interest.
  const {maxInterest,coinsPerInterest}=interest??{};
  if(interest)currencyBudget({coins:0,maxInterest,coinsPerInterest});
  return {interest:interest?{maxInterest,coinsPerInterest}:null,investments:[...investments],
    ...(tradeStrategy?{tradeStrategy}:{}),effects:[...effects],
    ...(guide?{guide}:{}),tracking:[...tracking],targets:[...targets]};
}

export function createCurrencyMemory(root) {
  const cache=new Map();
  let pending=Promise.resolve();
  async function dispatch(scope) {
    const {op='read',sessionId,runId,season,version,runMode,coins,finalNode=false}=scope;
    if(!supportsCurrencySeason(scope) || !['standard','overclock'].includes(runMode) ||
        !label(sessionId) || !label(runId) || !['save','read'].includes(op)) {
      throw new TypeError('请使用本次账号别名、存档编号、赛季与模式。');
    }
    const key=createHash('sha256').update(JSON.stringify([sessionId,runId,season,version,runMode])).digest('hex');
    const file=root && join(root,'runs',key+'.json');
    let value=cache.get(key);
    if(op==='save') {
      if(scope.verified!==true)throw new TypeError('先核对本局投资说明。');
      value=project(scope);
      if(runMode==='overclock' && value.interest?.maxInterest)throw new TypeError('核对本局是否有利息。');
      if(file) {
        await mkdir(dirname(file),{recursive:true});
        const temp=file+'.'+randomUUID()+'.tmp';
        await writeFile(temp,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
        await rename(temp,file);
      }
    } else if(!value && file) {
      try { value=project(JSON.parse(await readFile(file,'utf8'))); }
      catch(error){ if(error.code!=='ENOENT') throw error; }
    }
    if(!value) return {readOnly:true,status:'missing'};
    cache.set(key,value);
    const budget=coins===undefined || !value.interest?undefined:currencyBudget({...value.interest,coins,finalNode});
    return {readOnly:true,status:'known',...structuredClone(value),budget};
  }
  return request=>{
    const copy=structuredClone(request);
    const next=pending.then(()=>dispatch(copy));
    pending=next.catch(()=>{});
    return next;
  };
}
