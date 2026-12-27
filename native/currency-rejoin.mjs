// A reviewed re-entry is independent of the interrupted turn. Never carry a
// pending plan, a prior click or a decision about that turn across a reconnect.
import { setTimeout as delay } from 'node:timers/promises';
import { inspectCurrencyRejoin } from '../automation/currency-rejoin.mjs';
import { decideCurrency, standardRankRun, validCurrencyResultScope } from '../automation/currency.mjs';
import { decodeReviewViewport } from '../automation/tab-observer.mjs';

const binding=['parent','session','pid','epoch','replay','width','height','jpegWidth','jpegHeight'];
const fields=new Set(['version','season','runMode','goal','pendingChoice','goalSatisfied','finalNode',
  'runId','reserve','resumeSaved']);
const steps=[
  ['field','interact','F'],
  ['hub','open-modes',[1060,648]],
  ['save','resume-save',[1128,641]],
  ['plane','enter-plane',[640,641]],
];

export function createCurrencyRejoin(meta,reference,request,matchesPreview,now=Date.now,resampleHub) {
  const {currency:c,sessionId,cycleId}=request;
  const saved=c?.resumeSaved, node=saved?.node;
  if(request.flow!=='currency-prep' || request.fromCurrency!==undefined || !c || !validCurrencyResultScope(c) ||
     !standardRankRun(c) || c.finalNode || Object.keys(c).some(k=>!fields.has(k)) ||
     typeof node!=='string' || !/^[1-3]-[1-9]$/.test(node) || Object.keys(saved).length!==1 ||
     meta.replay!==false || binding.some(k=>meta[k]===undefined) || meta.parent===meta.session ||
     meta.jpegWidth!==1280 || meta.jpegHeight!==720 ||
     !Number.isSafeInteger(meta.width) || meta.width<1280 || meta.width>4096 || meta.width*9!==meta.height*16 ||
     !Number.isSafeInteger(meta.capturedAt))throw Error('invalid-currency-rejoin');
  const first=inspectCurrencyRejoin(reference);
  const startAt=steps.findIndex(([phase])=>phase===first?.phase);
  if(startAt<0 || startAt>2 || first.node && first.node!==node)throw Error('unverified-rejoin-page');
  const proof={auth:'ready',blocker:'none',screenVerified:true,sessionId,cycleId};
  const passive=Object.freeze({readOnly:true});
  let used=false,reading=false,last=meta.capturedAt,index=startAt,streak=0,armed,view,hubReads=0;
  const active=()=>index<steps.length;
  async function verify(info,bytes) {
    if(!reading || binding.some(k=>info[k]!==meta[k]) || !Number.isSafeInteger(info.capturedAt) ||
        info.capturedAt<=last || info.capturedAt>now() || now()-meta.capturedAt>150000)
      throw Error('stale-or-different-rejoin');
    reading=false;
    last=info.capturedAt;
    const image=await decodeReviewViewport(bytes);
    view=inspectCurrencyRejoin(image);
    if(!view && !active()){
      const {inspectStrategyFrame}=await import('../automation/strategy-vision.mjs');
      if(inspectStrategyFrame(image)?.choiceKind==='investment')view={phase:'decision'};
    }
    if(now()-last>1600)throw Error('stale-rejoin-frame');
    if(index===startAt && (view?.phase!==first.phase || !matchesPreview(reference,image,false))){
      if(first.phase==='hub' && view?.phase==='hub' && hubReads<2 &&
          resampleHub?.(reference,image,steps[index][2],hubReads)){
        hubReads++;
        streak=0;
        return passive;
      }
      throw Error('changed-rejoin-preview');
    }
    if((view?.phase==='save' && view.node!==node) || (view?.phase==='plane' && view.plane!==Number(node[0])))
      throw Error('different-saved-node');
    if(!active() || view?.phase!==steps[index][0]){
      streak=0;
      return passive;
    }
    if(++streak<2)return passive;
    if(view.phase==='save' && decideCurrency({...c,screen:'mode-select',savedMode:'standard',
        savedNode:view.node,buttons:['resume']}).action!=='currency.resume')throw Error('unverified-resume');
    armed=Object.freeze({phase:view.phase,at:last});
    return {...proof,rejoin:armed};
  }
  verify.run=async({tab})=>{
    if(used)throw Error('currency-review-used');
    used=true;
    const actions=[],inputs=[],started=now(),cap=started+36000;
    let frames=0,network=0,confirmed=0,until=started+4500,released=started,finalSpinners=0;
    const finish=(reason,decision=false)=>({mode:'agent',reason,
      handoff:{kind:decision?'decision':'review',reason},actions,
      report:{node,phase:view?.phase??'unknown',recheckBoard:true},
      stats:{frames,network,confirmed,elapsedMs:now()-started,...(hubReads?{hubReads}:{})},
      inputTrace:{readOnly:true,width:1280,height:720,inputs}});
    try {
      while(frames<90 && now()<Math.min(cap,until)){
        reading=true;
        const captureOnly=!active() || !streak;
        const {state}=await tab.getAXStateAndScreenshot({preferredWidth:1280,captureOnly});
        frames++;
        if(reading || now()>=Math.min(cap,until))break;
        if(view?.phase==='network'){
          network++;
          // After entering the plane there are no inputs left. A sequence
          // of spinners can warrant a few more read-only frames, without
          // resetting the last release time or extending the global cap.
          if(!active())finalSpinners++;
          until=Math.max(until,released+(finalSpinners>=3?21000:14000));
        }else finalSpinners=0;
        if(!active() && ['board','decision'].includes(view?.phase)){
          confirmed=actions.length;
          return finish('saved-run-returned',true);
        }
        if(view && view.phase!=='network' && view.phase!==steps[index]?.[0] &&
           view.phase!==steps[index-1]?.[0])return finish('different-rejoin-page');
        if(!armed){
          if(!streak)await delay(view?.phase==='network'?300:85);
          continue;
        }
        if(captureOnly || state.evidence?.rejoin!==armed || armed.phase!==steps[index][0] ||
           armed.at!==last || now()-last>1600)throw Error('unverified-rejoin-action');
        armed=undefined;
        const [,kind,target]=steps[index];
        confirmed=actions.length;
        const sentAt=now(),action={kind,atMs:sentAt-started};
        actions.push(action);
        // No retry, even if the transport loses the acknowledgement.
        if(target==='F')await tab.pressKey(null,'F');
        else await tab.click(target.map(n=>Math.round(n*meta.width/1280)));
        released=now();
        inputs.push({sentAt,returnedAt:released,...(target==='F'?{key:'F'}:{at:target.slice()})});
        action.inputMs=released-sentAt;
        if((await tab.getAXState({emit:false}))?.status!=='active')throw Error('inactive-rejoin');
        last=Math.max(last,released);
        index++;streak=0;
        // Restoring the last plane can take longer than four seconds even
        // without a visible spinner. This last wait is observation only.
        until=released+(active()?6500:6000);
        await delay(2);
      }
      return finish('rejoin-needs-fresh-preview');
    } catch(error) {
      const reason=error.message;
      if(['different-saved-node','changed-rejoin-preview','stale-rejoin-frame'].includes(reason))
        return finish(reason);
      // An uncertain input or a changed child may not be dispatched again.
      // Keep the attempted steps even if the worker lost its reply.
      return {...finish(reason),mode:'stop',handoff:{kind:'stop',reason}};
    } finally {reading=false;armed=undefined;}
  };
  return verify;
}
