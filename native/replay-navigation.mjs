// Exercise the real child-session capture and model on an isolated form only.
// The fixture must contain two verified views of the same open door followed
// by an F prompt. A rendered fixture measures transport, not game progress.
import { parseArgs } from 'node:util';
import { openNativeSession } from './client.mjs';

const {values}=parseArgs({options:{model:{type:'string'},shadow:{type:'boolean'},
  trials:{type:'string',default:'1'}}});
const trials=Number(values.trials);
if (!Number.isSafeInteger(trials) || trials<1 || trials>33 || (values.shadow && trials>1)) {
  throw Error('expected 1-33 isolated trials, shadow permits just one');
}
const intent={kind:'universe',sceneId:'replay-door',sessionId:'offline',cycleId:'fixture',
  goal:'landmark',allowMovement:!values.shadow};
const {game,navigation}=await openNativeSession({
  replay:true,nativeResize:true,lumineMode:values.shadow?'shadow':'assist',
  uiObjectAssist:true,uiModelFile:values.model,
  verify(info) {
    if (!info.replay || info.backend!=='child') throw Error('isolated-replay-required');
    return {auth:'ready',screenVerified:true,blocker:'none',sessionId:intent.sessionId,cycleId:intent.cycleId,
      navigation:{kind:intent.kind,sceneId:intent.sceneId,freeRoam:true,costFree:true,reversible:true}};
  },
});
try {
  const ready=await navigation.prepare();
  if(ready.status!=='ready') throw Error(ready.reason);
  const results=[];
  for (let index=0;index<trials;index++) {
    // Each successful synthetic example ends on a verified door prompt.
    // Never reset a stalled budget or keep driving an unconfirmed sequence.
    intent.sceneId='fixture-door-'+index;
    const {mode,reason,stats}=await navigation.run(intent);
    results.push({mode,reason,stats});
    if (mode!=='done' || reason!=='interaction-ready' || stats.inputs!==1 || stats.observations!==3) break;
  }
  const complete=results.filter(v=>v.mode==='done' && v.stats.inputs===1 && v.stats.observations===3);
  const elapsed=complete.map(v=>v.stats.feedbackMs).sort((a,b)=>a-b);
  const quantile=p=>elapsed[Math.ceil(elapsed.length*p)-1];
  const mid=Math.floor(elapsed.length/2);
  const medianMs=elapsed.length ? (elapsed[mid]+elapsed[elapsed.length-1-mid])/2 : undefined;
  const report=trials===1 ? results[0] : {requested:trials,complete:complete.length,
    medianMs,p95Ms:quantile(.95),results};
  console.log(JSON.stringify({simulation:true,ready,...report}));
} finally {
  await navigation.close();
  await game.closeUiDetector();
}
