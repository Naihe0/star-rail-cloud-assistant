// Execute a single reviewed choice. The operator supplies the decision,
// never a point. A refresh and a second choice require a new review.
import { hasChineseInvestmentHeader, inspectStrategyFrame } from '../automation/strategy-vision.mjs';
import { validCurrencyResultScope } from '../automation/currency.mjs';
import { decodeReviewViewport } from '../automation/tab-observer.mjs';
import { inspectBattleFrame } from '../automation/battle-vision.mjs';
import { readEncounterRoutes, sameEncounterRoutes } from './currency-encounter.mjs';
import { arrivingSupplyChoices, readSupplyChoice, sameSupplyChoices, supplyCenter } from './currency-supply.mjs';

const sides=['left','middle','right'],centers=[307,640,972];
const fields=['version','season','runMode','goal','pendingChoice','finalNode','reserve'];
const identity=['parent','session','pid','epoch','replay','width','height'];
function bright(data,x,y,w,h) {
  let n=0;
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const p=4*(j*1280+i);
    if(Math.min(data[p],data[p+1],data[p+2])>200)n++;
  }
  return n/(w*h);
}

// Return -1 for a completely unselected page, the selected index for
// exactly one bright frame with an active Confirm, otherwise undefined.
export function investmentHighlight(image) {
  if(image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4 ||
      !hasChineseInvestmentHeader(image))return;
  const d=image.data;
  let selected=-1;
  for(const [i,x] of centers.entries()){
    const rim=[bright(d,x-100,126,200,6),bright(d,x-141,147,6,345),
      bright(d,x+135,147,6,345),bright(d,x-108,541,216,8)];
    if(rim.every(f=>f<.05))continue;
    if(selected>=0 || rim[0]<.4 || rim.some(f=>f<.25))return;
    selected=i;
  }
  const button=bright(d,534,643,209,20),ink=bright(d,615,642,7,20);
  if(selected<0)return button<.04?-1:undefined;
  if(button>.72 && button<.94 && ink>.08 && ink<.40 &&
      bright(d,537,645,45,18)>.80 && bright(d,691,645,45,18)>.80)return selected;
}

// Compare each emblem, name and description with its own original.
// The selected card brightens slightly. Its text never moves.
export function unchangedInvestments(a,b) {
  return sameInvestmentCards(a,b);
}
function sameInvestmentCards(a,b,omit=-1) {
  const compare=(x,y,w,h,limit)=>{
    let contrast=0,sum=0,changed=0;
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
      const p=4*(j*1280+i),u=a.data,v=b.data;
      if(Math.min(u[p],u[p+1],u[p+2])>=134)contrast++;
      const delta=Math.abs(u[p]-v[p])+Math.abs(u[p+1]-v[p+1])+Math.abs(u[p+2]-v[p+2]);
      sum+=delta;
      if(delta>135)changed++;
    }
    return contrast>=120 && contrast<w*h*.72 && sum<=3*w*h*limit && changed<w*h*.012;
  };
  return centers.every((x,i)=>i===omit || compare(x-110,314,220,26,17) &&
    compare(x-117,347,234,150,17) && compare(x-47,197,94,83,26));
}

export function createInvestmentPick(meta,reference,request,matchesPreview,now=Date.now) {
  const c=request.currency;
  const pick=c.investmentPick,index=sides.indexOf(pick?.side),name=pick?.name;
  if(!reviewedScope(meta,request,'investmentPick') || index<0 || pick.verified!==true ||
      typeof name!=='string' || !name.trim() || name.length>48 ||
      Object.keys(pick).some(k=>!['side','name','verified'].includes(k)) ||
      investmentHighlight(reference)!==-1 || !unchangedInvestments(reference,reference))
    throw Error('invalid-investment-choice');
  const known=inspectStrategyFrame(reference)?.candidates?.[index]?.name;
  if(known && known!==name)throw Error('investment-name-conflict');
  return reviewedPair(meta,request,now,{index,points:[[centers[index],324],[640,654]],type:'investment',
    inspect(image,afterConfirm){
      const state=investmentHighlight(image);
      const same=unchangedInvestments(reference,image);
      // The selected card flashes white *after* Confirm. Keep observing
      // only while the other two cards and the selection remain intact.
      // Never use a flash as a choice, confirmation or exit receipt.
      const glow=afterConfirm && state===index && !same &&
        bright(image.data,centers[index]-47,197,94,83)>.28 &&
        sameInvestmentCards(reference,image,index);
      return {state,match:same && matchesPreview(reference,image,false),
        glow,
        transitioning:state===undefined && same && hasChineseInvestmentHeader(image),
        next:state===-1 && !same && unchangedInvestments(image,image)?'investment':undefined};
    }});
}

function reviewedScope(meta,request,field){
  const c=request.currency;
  return meta.replay===false && meta.jpegWidth===1280 && meta.jpegHeight===720 &&
    meta.width*9===meta.height*16 && Number.isSafeInteger(meta.capturedAt) &&
    request.fromCurrency===undefined && validCurrencyResultScope(c) && c.version==='4.8' &&
    c.runMode==='standard' && c.goal.kind==='rank' && !c.finalNode && (c.reserve??0)===0 &&
    Object.keys(c).every(k=>k===field || fields.includes(k));
}

export function createEncounterPick(meta,reference,request,matchesPreview,now=Date.now){
  const pick=request.currency.encounterPick,index=['left','right'].indexOf(pick?.side);
  const routes=readEncounterRoutes(reference);
  if(!reviewedScope(meta,request,'encounterPick') || index<0 || pick.verified!==true ||
      Object.keys(pick).some(k=>!['side','tier','verified'].includes(k)) ||
      routes?.selected!==-1 || routes.tiers[index]!==pick.tier)throw Error('invalid-encounter-choice');
  return reviewedPair(meta,request,now,{index,points:[[index?835:444,326],[721,603]],type:'encounter',
    inspect(image){
      const page=readEncounterRoutes(image);
      // The whole background changes on selection. Require both fixed
      // encounter titles, difficulty marks, both reward strips and counts.
      const notice=!page ? inspectBattleFrame(image) : undefined;
      return {state:page?.selected,transitioning:!page && notice?.phase==='encounter',
        occluded:!page && !notice,
        match:sameEncounterRoutes(routes,page) &&
        (page.selected===index || matchesPreview(reference,image,false))};
    }});
}

export function createSupplyPick(meta,reference,request,matchesPreview,now=Date.now){
  const pick=request.currency.supplyPick;
  if(!reviewedScope(meta,request,'supplyPick') || pick?.verified!==true ||
      !Number.isSafeInteger(pick.slot) || pick.slot<1 || pick.slot>5 ||
      Object.keys(pick).some(k=>!['slot','name','item','verified'].includes(k)) ||
      ![pick.name,pick.item].every(t=>typeof t==='string' && t.trim() && t.length<=48) ||
      readSupplyChoice(reference)?.selected!==-1 || !sameSupplyChoices(reference,reference,-1))
    throw Error('invalid-supply-choice');
  const index=pick.slot-1;
  let settled;
  return reviewedPair(meta,request,now,{index,points:[[supplyCenter(index),271],[1128,655]],type:'supply',
    inspect(image){
      const page=readSupplyChoice(image);
      if(page?.selected===-1 && !settled && matchesPreview(reference,image,false) &&
          (sameSupplyChoices(reference,image,-1) || arrivingSupplyChoices(reference,image)))settled=image;
      return {state:page?.selected,transitioning:page ? page.selected===index && page.flash :
        inspectBattleFrame(image)?.phase==='supply',
        match:!!page && !page.flash && !!settled && sameSupplyChoices(settled,image,page.selected) &&
          (page.selected===index || matchesPreview(reference,image,false))};
    }});
}

function reviewedPair(meta,request,now,{index,points,inspect,type}){
  const {sessionId,cycleId}=request,label={encounter:'遭遇路线',investment:'投资',supply:'补给'}[type];
  const proof={auth:'ready',blocker:'none',screenVerified:true,sessionId,cycleId};
  let used=false,last=meta.capturedAt,phase=0,reads=0,frames=0,until=0,postReads=0;
  let checkingExit=false,nextPage,settling=0,selectedAt=0,failure;
  const changed=Error('changed-'+type+'-page');
  async function verify(info,bytes){
    if(!used || (checkingExit ? phase!==2 || postReads>=7 : phase>1 || reads>=2) ||
        identity.some(k=>meta[k]!==info[k]) ||
        info.jpegWidth!==1280 || info.jpegHeight!==720 || !Number.isSafeInteger(info.capturedAt) ||
        info.capturedAt<=last || now()<info.capturedAt || now()-meta.capturedAt>75000 ||
        now()>until)throw Error('stale-'+type+'-page');
    last=info.capturedAt;
    const image=await decodeReviewViewport(bytes);
    const {state,match,next,transitioning,glow,occluded}=inspect(image,checkingExit);
    frames++;
    if(checkingExit){
      // Confirm may return before the highlight disappears. Wait only on
      // the exact same selection. Nothing here can authorize a third click.
      postReads++;
      if(state===index && (match || glow))
        return {readOnly:true,awaitingExit:true};
      if(next)nextPage=next;
      else if(type==='encounter' && investmentHighlight(image)===-1 && unchangedInvestments(image,image))
        nextPage='investment';
      else if(type==='investment' && readEncounterRoutes(image)?.selected===-1)
        nextPage='encounter';
      else {
        const view=inspectBattleFrame(image);
        if(view?.kind==='preparation' && view.family==='currency')nextPage='preparation';
      }
      return {readOnly:true};
    }
    if(now()>until || now()-info.capturedAt>1200)throw Error('stale-'+type+'-page');
    // Between the tap and a stable highlight, a moving border can be
    // incomplete. Only discard pre-verification frames on this same page.
    // A readable new quantity, wrong side or second-read change stops.
    // The blue burst may obscure even the encounter header just after a
    // pick. A blank frame is only a bounded wait before the first read.
    // Still require two complete matching pages to confirm the choice.
    const burst=type==='encounter' && occluded && now()-selectedAt<=650;
    // The checkmark can settle before the selected icon finishes glowing.
    // Use the same pre-read window as the flash. An incomplete match can
    // never count as either of the two required identity checks.
    const rising=type==='supply' && state===index && !match;
    // Five quick supply captures can all land in the same 0.8 s glow.
    // Stop waiting as soon as the first clean frame arrives. Keep the
    // elapsed limit, independent of capture rate, before that first read.
    if(phase===1 && !reads && (type==='supply' || settling<5) && now()-selectedAt<=1500 &&
        (transitioning || burst || rising || match && state===-1)){
      settling++;
      return {readOnly:true,awaitingHighlight:true};
    }
    if(!match || state!==(phase===0?-1:index)){
      failure={phase:phase?'confirm':'select',sample:reads+1,match:!!match,seen:state??'incomplete',
        transitioning:!!transitioning,...(phase?{sinceSelectMs:info.capturedAt-selectedAt}:{})};
      throw changed;
    }
    return ++reads===1 ? {...proof,readOnly:true} : {...proof,[type]:points[phase]};
  }
  verify.run=async({tab})=>{
    if(used)throw Error('currency-review-used');
    used=true;
    const actions=[],inputs=[];
    const result=(reason,kind)=>({mode:'agent',reason,handoff:{kind},actions,
      stats:{frames,confirmed:nextPage?2:phase===2?1:0,settling,postReads,...(nextPage?{nextPage}:{}),
        ...(failure?{failure}:{})},
      inputTrace:{readOnly:true,width:1280,height:720,inputs}});
    for(;phase<2;phase++){
      reads=0;
      until=now()+2600;
      let frame;
      try{
        let first=await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly:true});
        while(first.state.evidence?.awaitingHighlight)
          first=await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly:true});
        frame=await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly:false});
      }catch(e){
        if(e!==changed)throw e;
        return result(label+(phase?'已点选，高亮或候选有变化，未确认。':'候选有变化，未点选。'),'review');
      }
      const at=points[phase],sentAt=now();
      if(reads!==2 || frame.state.evidence?.[type]!==at || sentAt>until)
        throw Error('unverified-'+type+'-page');
      await tab.click([Math.round(at[0]*meta.width/1280),Math.round(at[1]*meta.height/720)]);
      const returnedAt=now();
      if(!phase)selectedAt=returnedAt;
      last=Math.max(returnedAt,last);
      inputs.push({sentAt,returnedAt,at});
      actions.push({kind:type+(phase?'-confirm':'-select'),inputMs:returnedAt-sentAt});
      await tab.getAXState({emit:false});
    }
    checkingExit=true;
    until=Math.min(last+2400,meta.capturedAt+75000);
    try{
      while(postReads<7 && now()+320<until){
        const frame=await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly:true});
        if(frame.state.evidence?.awaitingExit!==true)break;
      }
    }finally{checkingExit=false;}
    return nextPage ? result(label+'已切换至下一页。','decision')
      : result(label+'已提交，下一页待核实，请勿重复确认。','review');
  };
  return verify;
}
