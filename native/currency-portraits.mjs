import { readFile, stat } from 'node:fs/promises';
import { currencyIndexFile } from '../automation/currency-index.mjs';
import { createCurrencyPortraitReader, currencyNameConflicts } from '../automation/currency-portraits.mjs';

const standard={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
const active=plan=>Object.keys(standard).every(k=>standard[k]===plan?.[k]);

export function portraitFile(index=currencyIndexFile(new URL('../.local/profile.json',import.meta.url),undefined,'4.8')){
  if(!index.endsWith('4.8-voyage.json'))throw Error('wrong-portrait-index');
  return index.slice(0,-5)+'.portraits.json';
}

// An optional local calibration. Never build a model from an active account
// during a decision, and never give a model access to the game client.
export async function openPortraitHints(plan,index){
  if(!active(plan))return;
  try{
    const file=portraitFile(index);
    if((await stat(file)).size>65536)return;
    const model=JSON.parse(await readFile(file,'utf8'));
    return createCurrencyPortraitReader(standard,model);
  }catch{return}
}

export function checkPortraitPlan(hints,plan){
  if(!active(plan))return;
  const tasks=[plan.sell,plan.deploy,plan.loadout,plan.benchMoves];
  if(tasks.some(v=>v!==undefined && (!Array.isArray(v)||v.length>12||v.some(x=>!x || typeof x!=='object'))))return;
  const conflicts=currencyNameConflicts(hints,plan);
  if(!conflicts.length)return;
  const label={front:'前排',back:'后排',bench:'备战席'};
  const slots=conflicts.map(c=>label[c.row]+c.slot+' 疑似'+c.visible).join('，');
  // Do not echo untrusted plan text, including the player's custom nickname.
  return {readOnly:true,reason:'portrait-name-conflict',message:slots+'。请按当前画面核对整批角色，尚未发送动作。'};
}

export async function checkReviewedPortraits(image,plan){
  if(!active(plan) || !plan.sell?.length && !plan.deploy?.length && !plan.loadout?.length && !plan.benchMoves?.length)return;
  const read=await openPortraitHints(plan);
  if(read)return checkPortraitPlan(read(image),plan);
}
