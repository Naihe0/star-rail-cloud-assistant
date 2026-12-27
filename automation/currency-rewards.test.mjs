import test from 'node:test';
import assert from 'node:assert/strict';
import {readCurrencyDrops,createCurrencyGather} from './currency-rewards.mjs';
import {createCurrencyPreparation} from './currency-prep.mjs';
import {locateCurrencyAction} from './currency-run.mjs';
import {perfectProjectorRGB} from './battle-templates.mjs';
import {employeeProjectorRGB,fourthBlueInventoryTile,fourthWrenchRGB,hasFourthAhaWrench} from './currency-gear.mjs';

const drops=[{x:912,y:151,tone:'gold'},{x:977,y:205,tone:'blue'},{x:1037,y:158,tone:'silver'}];
function image(pad=0,orbs=drops){
  const width=1280+2*pad,height=720,data=new Uint8Array(width*height*4);
  const put=(x,y,rgb)=>data.set([...rgb,255],4*(y*width+pad+x));
  for(let y=78;y<327;y++)for(let x=820;x<1110;x++)put(x,y,[44,36,99]);
  for(const {x,y,tone} of orbs) {
    const [r,color]=({gold:[29,[246,200,32]],blue:[22,[31,141,239]],silver:[13,[173,174,184]]})[tone];
    for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++)
      if(Math.hypot(dx,dy)<=r)put(x+dx,y+dy,color);
  }
  return {width,height,data};
}
function board({open=false,orbs=[],bench='..+......',items=[],clear=!orbs.length}={}) {
  return {kind:'preparation',family:'currency',shopOpen:open,language:'zh',
    slots:{readOnly:true,front:'+++.',back:'++....',bench},benchItems:items,
    ...(open?{shop:{readOnly:true,language:'zh',coins:22}}:{boardCoins:22,rewards:{readOnly:true,drops:orbs,clear}})};
}
const plan={before:board({open:true}),version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',
  collect:true,reserve:10,finalNode:false,pendingChoice:false};

test('one large prismatic reward needs its bands and rim, then a fresh box in the first vacant seat',()=>{
  const render=(variant='orb')=>{
    const pic=image(0,[]);
    for(let dy=-40;dy<=40;dy++)for(let dx=-40;dx<=40;dx++){
      if(variant!=='square' && Math.hypot(dx,dy)>39)continue;
      const rgb=dy<-18 && Math.abs(dx)<17 && variant!=='cyan' ? [124,57,203] :
        dy>21 ? [218,246,229] : [38,202,251];
      pic.data.set(rgb,4*(969+dx+(185+dy)*1280));
    }
    return pic;
  };
  const v=board(),pic=render(),tray=readCurrencyDrops(pic,v);
  assert.equal(tray.drops.length,1);
  assert.equal(tray.drops[0].tone,'prismatic');
  assert.ok(Math.hypot(tray.drops[0].x-969,tray.drops[0].y-185)<5);
  for(const key of ['cyan','square'])assert.deepEqual(readCurrencyDrops(render(key),v).drops,[]);
  for(const patch of [{language:'en'},{alternate:'tea-break'},{pendingChoice:true},{shopOpen:true}])
    assert.ok(!readCurrencyDrops(pic,{...v,...patch})?.drops.length);
  const level={capacity:5,readOnly:true},start={...v,level,rewards:tray};
  const arrived={...board({bench:'+.+......',items:[{slot:1,kind:'equipment-box'}],clear:false}),level};
  const gather=()=>{
    const run=createCurrencyGather({...plan,before:start});
    assert.equal(run(start,50).mode,'wait');
    assert.equal(run(start,220).kind,'drop');
    return run;
  };
  for(const changed of [{boardCoins:21},{benchItems:[{slot:2,kind:'equipment-box'}]},
      {benchItems:[]},{slots:{...arrived.slots,front:'++..'}},{ui:{covered:true}}]){
    const run=gather(),other={...arrived,...changed};
    run(other,500);
    assert.equal(run(other,700).reason,'changing');
  }
  const run=gather();
  assert.equal(run(arrived,500).mode,'wait');
  const box=run(arrived,700);
  assert.deepEqual([box.kind,box.source,box.collected],['box',1,1]);
  assert.equal(run({family:'currency',kind:'currencyBox'},950).reason,'choose-box-item');
});

test('a post-drop tracking offer is dismissed once, then the original tray must show exactly what remains',()=>{
  const closed=(orbs=drops)=>({...board({orbs}),level:{readOnly:true,capacity:5}});
  const popup=()=>({...closed([]),quickEquip:{readOnly:true,canDismiss:true}});
  const make=()=>{
    const run=createCurrencyGather({...plan,before:closed()});
    run(closed(),10);
    assert.equal(run(closed(),180).kind,'drop');
    return run;
  };
  const run=make();
  assert.equal(run(popup(),350).mode,'wait');
  assert.equal(run(popup(),550).kind,'dismiss-tracking');
  assert.equal(run(popup(),750).mode,'wait');
  assert.equal(run(closed(drops.slice(1)),980).mode,'wait');
  const next=run(closed(drops.slice(1)),1190);
  assert.deepEqual([next.kind,next.count,next.collected,next.drop],['drop',2,1,drops[1]]);
  const double=make(),pair=popup();
  pair.quickEquip.rows=2;
  assert.equal(double(popup(),300).reason,'tracking-prompt');
  assert.equal(double(pair,500).reason,'tracking-prompt');
  const dismiss=double(pair,700);
  assert.equal(dismiss.kind,'dismiss-tracking');
  assert.equal(dismiss.rows,2);
  const screen={width:880,height:495};
  assert.deepEqual(locateCurrencyAction(screen,dismiss).at,[817,160]);
  assert.throws(()=>locateCurrencyAction(screen,{...dismiss,rows:3}),/unverified-tracking-layout/);
  assert.equal(double(pair,940).reason,'tracking-closing');
  assert.equal(double(closed(drops.slice(1)),1060).mode,'wait');
  assert.equal(double(closed(drops.slice(1)),1300).kind,'drop');
  assert.equal(make()({...pair,quickEquip:{...pair.quickEquip,rows:3}},480).mode,'review');
  const stuck=make();
  stuck(popup(),300);
  stuck(popup(),500);
  assert.equal(stuck(popup(),2100).reason,'check-tracking');
  assert.equal(stuck(closed(),2400).mode,'review');
  for(const changes of [{language:'en'},{alternate:'shop'},{quickEquip:{readOnly:true}},
    {quickEquip:{canDismiss:true}},{shopOpen:true},{pendingChoice:true},{assist:{readOnly:true}},
    {level:undefined},{boardCoins:null},{slots:board({bench:'++++.....'}).slots}]){
    assert.equal(make()({...popup(),...changes},480).mode,'review');
  }
  const initial=createCurrencyGather({...plan,before:popup()});
  assert.equal(initial(popup(),50).mode,'review');
  const wrong=make();
  wrong(popup(),360);wrong(popup(),540);
  assert.equal(wrong({...closed([]),boardCoins:21},740).reason,'check-tracking');
});

test('an equipment recommendation covering the fifth offer can only be dismissed once and never bought',()=>{
  const closed=()=>({...board(),level:{readOnly:true,capacity:5}});
  const prompt=()=>{
    const v=board({open:true});
    v.level={readOnly:true,capacity:5};
    v.quickEquip={readOnly:true,canDismiss:true,overShop:true};
    Object.assign(v.shop,{complete:false,unresolved:['s5'],offers:[],soldOut:['s1','s2','s3','s4']});
    return v;
  };
  const start=()=>{
    const open=prompt(),check=createCurrencyGather({...plan,before:open});
    assert.equal(check(open,50).reason,'tracking-prompt');
    assert.equal(check(prompt(),280).kind,'dismiss-tracking');
    return check;
  };
  const check=start();
  assert.equal(check(prompt(),440).reason,'tracking-closing');
  assert.equal(check(closed(),710).reason,'confirm');
  assert.equal(check(closed(),950).kind,'show');
  assert.equal(check(prompt(),1300).reason,'check-tracking');
  assert.equal(start()(prompt(),2200).reason,'check-tracking');
  assert.equal(start()({...closed(),boardCoins:21},670).reason,'check-tracking');
  const again=createCurrencyGather({...plan,before:closed()});
  again(closed(),50);
  assert.equal(again(closed(),280).kind,'show');
  assert.equal(again(prompt(),620).reason,'tracking-prompt');
  assert.equal(again(prompt(),830).kind,'dismiss-tracking');
  for(const change of [v=>v.quickEquip.canDismiss=false,v=>v.quickEquip.overShop=false,
      v=>v.shop.unresolved=['s1'],v=>v.shop.soldOut.pop(),v=>v.shop.coins++,
      v=>v.ui={covered:true},v=>v.alternate='tea-break',v=>v.placement={warnings:['unknown']}]){
    const input=prompt(),guard=createCurrencyGather({...plan,before:prompt()});
    change(input);
    assert.equal(guard(input,500).mode,'review');
  }
});

test('a verified win can bridge the payout and a newly opened shop with a gifted bench card',()=>{
  const field=(values={})=>{
    const v=board(values);
    v.level={readOnly:true,capacity:5,cost:4};
    v.slots.deployed=5;
    if(v.shop)v.shop.complete=true;
    return v;
  };
  const win=field(),fade=board(),shop=field({open:true,bench:'+++.++...'});
  const gather=createCurrencyGather({...plan,before:fade},win);
  assert.equal(gather(fade,1).reason,'returning');
  assert.equal(gather(fade,170).reason,'returning');
  assert.equal(gather(shop,370).mode,'wait');
  assert.equal(gather(shop,525).kind,'hide');
  const closed=field({bench:shop.slots.bench,orbs:drops});
  assert.equal(gather(closed,830).mode,'wait');
  assert.equal(gather(closed,990).kind,'drop');
  for(const changed of [field({bench:'.........'}),field({bench:'?++......'}),
      {...shop,slots:{...shop.slots,front:'.+++'}}, {...shop,level:{readOnly:true,capacity:4}}]) {
    const check=createCurrencyGather({...plan,before:fade},win);
    assert.equal(check(changed,1).mode,'wait');
    assert.equal(check(changed,3370).reason,'different-board');
  }
  assert.equal(play(fade)(shop).reason,'different-board');
  assert.equal(createCurrencyGather(plan,win)({...shop,pendingChoice:true},1).reason,'check-screen');
  assert.equal(createCurrencyGather(plan,win)({...shop,quickEquip:true},1).reason,'check-screen');
});
test('a delayed automatic shelf cannot intercept a post-victory pick on the first pair of frames',()=>{
  function field(changes){
    const b=board(changes);
    b.level={readOnly:true,capacity:5,cost:4};
    b.slots.deployed=5;
    if(b.shop)b.shop.complete=true;
    return b;
  }
  const exposed=field({orbs:drops}),open=field({open:true}),formation=field();
  const gather=createCurrencyGather({...plan,before:exposed},formation);
  for(const at of [10,155,325,614])assert.equal(gather(exposed,at).reason,'returning-tray');
  assert.equal(gather(open,681).mode,'wait');
  assert.equal(gather(open,855).kind,'hide');
  assert.equal(gather(exposed,1090).mode,'wait');
  assert.equal(gather(exposed,1260).kind,'drop');
  const steady=createCurrencyGather({...plan,before:exposed},formation);
  for(const at of [100,348,552])assert.equal(steady(exposed,at).mode,'wait');
  assert.equal(steady(exposed,890).kind,'drop');
  assert.equal(steady(open,1100).mode,'wait');
  assert.equal(steady(open,1270).reason,'check-store');
  const ordinary=createCurrencyGather({...plan,before:exposed});
  ordinary(exposed,10);
  assert.equal(ordinary(exposed,160).kind,'drop');
  const empty=createCurrencyGather({...plan,before:formation},formation);
  empty(formation,10);
  assert.equal(empty(formation,150).kind,'show');
});

function play(before=plan.before) {
  const next=createCurrencyPreparation({...plan,before});
  let at=0;
  return (view,ms=150)=>{
    const a=next(view,at+=ms);
    return a.mode==='wait' && a.reason==='confirm'?next(view,at+=140):a;
  };
}

test('a late orb recipient needs two identical complete shelves and only one new bench seat',()=>{
  const check=mutate=>{
    const before=board({orbs:drops.slice(0,1)}),shop=board({open:true,bench:'+.+......'});
    Object.assign(shop.shop,{complete:true,offers:[],soldOut:['s1','s2','s3','s4','s5'],unresolved:[]});
    const run=createCurrencyGather({...plan,before});
    run(before,10);
    assert.equal(run(before,220).kind,'drop');
    run(board(),430);
    assert.equal(run(board(),600).kind,'show');
    mutate?.(shop);
    assert.equal(run(shop,900).mode,'wait');
    return run(shop,1110);
  };
  const r=check();
  assert.equal(r.reason,'plan-turn');
  assert.deepEqual(r.report,{extra:1,reason:'reward-seat'});
  assert.equal(r.collected,1);
  for(const mutate of [v=>v.shop.coins++,v=>v.shop.complete=false,v=>v.slots.front='++..',
      v=>v.slots.bench='+++......',v=>v.slots.bench='.++......'])
    assert.equal(check(mutate).reason,'changed-board');
});

test('a complete matching shop can end a free gather on its first receipt, without authorizing any purchase',()=>{
  const check=(change,at=600)=>{
    const before=board(),shop=board({open:true});
    Object.assign(shop.shop,{complete:true,offers:[{id:'s1'},{id:'s3'},{id:'s5'}],soldOut:['s2','s4'],unresolved:[]});
    const run=createCurrencyGather({...plan,before});
    assert.equal(run(before,100).mode,'wait');
    assert.equal(run(before,220).kind,'show');
    change?.(shop);
    return run(shop,at);
  };
  assert.equal(check().reason,'plan-turn');
  assert.equal(check().mode,'review');
  assert.equal(check(undefined,2040).mode,'wait');
  for(const mutate of [v=>v.shop.coins++,v=>v.shop.complete=false,v=>v.shop.soldOut.pop(),
      v=>v.shop.offers[1].id='s1',v=>v.shop.unresolved.push('s2'),v=>v.slots.bench='...+.....',
      v=>v.slots.back='?+....',v=>v.benchItems.push({slot:3}),v=>v.placement={warnings:['blocked']}]){
    assert.equal(check(mutate).reason,'confirm');
  }
  assert.equal(check(v=>v.pendingChoice=true).reason,'check-screen');
});

test('the shop cannot turn two covered frames into a changed formation or a repeat show',()=>{
  const field=open=>{
    const v=board({open});
    v.level={readOnly:true,capacity:5};
    v.slots.deployed=5;
    if(open)Object.assign(v.shop,{complete:true,offers:[],soldOut:['s1','s2','s3','s4','s5']});
    return v;
  };
  const open=()=>{
    const before=field(false),run=createCurrencyGather({...plan,before});
    run(before,1);
    assert.equal(run(before,160).kind,'show');
    return run;
  };
  for(const [front,deployed] of [['+++?',null],['++++',6]]){
    const v=field(true);
    Object.assign(v.slots,{front,deployed});
    if(deployed)v.level=undefined;
    const run=open();
    for(const t of [430,580])assert.equal(run(v,t).reason,'opening');
    assert.equal(run(field(true),805).reason,'plan-turn');
    const late=open();
    late(v,510);
    assert.equal(late(v,2100).mode,'wait');
    assert.equal(late(v,2250).reason,'changed-board');
  }
  const run=open(),changed=field(true);
  changed.slots.front='.+++';
  assert.equal(run(changed,430).reason,'confirm');
  assert.equal(run(changed,570).reason,'changed-board');
});
test('only a closed tray can supply actual orb positions in the content viewport',()=>{
  for(const pad of [0,90]) {
    const src=image(pad);
    const actual=readCurrencyDrops(src,board());
    assert.equal(actual.clear,false);
    assert.equal(actual.drops.length,3);
    for(const [i,d] of actual.drops.entries()){
      assert.equal(d.tone,drops[i].tone);
      assert.ok(Math.hypot(d.x-drops[i].x,d.y-drops[i].y)<5);
    }
    assert.equal(readCurrencyDrops(src,board({open:true})),undefined);
    assert.equal(readCurrencyDrops(src,{...board(),family:'other'}),undefined);
    assert.equal(readCurrencyDrops(image(pad,[]),board()).clear,true);
  }
});

test('fourth projector clears only its own overlap in both inventory layouts',()=>{
  const tile=Buffer.from(perfectProjectorRGB,'base64');
  function make(cy,orbs=[],good=true){
    const frame=image(0,orbs);
    for(let y=0;y<40;y++)for(let x=0;x<40;x++){
      const k=3*(10*Math.floor(y/4)+Math.floor(x/4));
      frame.data.set(good?tile.subarray(k,k+3):[239,193,54],4*(1280*(y+cy-20)+1056+x));
    }
    return frame;
  }
  for(const cy of [109,125]){
    const plain=make(cy);
    assert.equal(readCurrencyDrops(plain,board()).clear,true);
    assert.equal(readCurrencyDrops(make(cy,[],false),board()).clear,false);
    const full=readCurrencyDrops(make(cy,drops),board());
    assert.equal(full.clear,false);
    assert.equal(full.drops.length,3);
    for(let x=1052;x<1074;x++)for(let y=cy+26;y<cy+52;y++)
      plain.data.set([225,195,90],4*(1280*y+x));
    assert.equal(readCurrencyDrops(plain,board()).clear,false);
  }
});

test('the tracked Aha wrench needs its own icon and count, leaving real silver drops intact',()=>{
  const paint=(real=[],count=true)=>{
    const pic=image(0,real),colors=Buffer.from(fourthWrenchRGB,'base64');
    for(let j=0;j<6;j++)for(let i=0;i<6;i++)for(const u of [.15,.5,.85])for(const v of [.15,.5,.85]){
      const x=Math.floor(1076+((i+u)/6-.5)*37),y=Math.floor(125+((j+v)/6-.5)*37);
      const n=3*(j*6+i);
      pic.data.set(colors.subarray(n,n+3),4*(x+1280*y));
    }
    const glyph=Buffer.from('083c2c0c0c080808080c00','hex');
    for(const [j,line] of glyph.entries())for(let i=0;i<8;i++){
      const n=4*((137+j)*1280+1092+i);
      pic.data.fill(count && line&(128>>i)?255:0,n,n+3);
    }
    return pic;
  };
  assert.equal(hasFourthAhaWrench(paint()),true);
  assert.equal(hasFourthAhaWrench(paint([],false)),false);
  assert.equal(readCurrencyDrops(paint(),board()).clear,true);
  const v=readCurrencyDrops(paint([drops[2]]),board());
  assert.equal(v.clear,false);
  assert.deepEqual(v.drops.map(x=>x.tone),['silver']);
  const corner=readCurrencyDrops(image(0,[{x:1073,y:121,tone:'silver'}]),board());
  assert.equal(corner.drops[0]?.tone,'silver');
});

test('a fourth blue inventory tile clears only its own corner with an exact count',()=>{
  const colors=Buffer.from(employeeProjectorRGB,'base64');
  function tray(orbs=[],count=true,shift=0) {
    const v=image(0,orbs);
    for(let y=0;y<40;y++)for(let x=0;x<40;x++){
      const index=3*(10*(y>>2)+(x>>2));
      v.data.set(colors.subarray(index,index+3),4*(1056+x+shift+(105+y)*1280));
    }
    const glyph=Buffer.from('08382c0c0c0c0c08080800','hex');
    for(const [j,line] of glyph.entries())for(let i=0;i<8;i++){
      const pos=4*((137+j)*1280+1092+i+shift);
      v.data.fill(count && line&(128>>i)?255:0,pos,pos+3);
    }
    return v;
  }
  assert.equal(fourthBlueInventoryTile(tray()),true);
  assert.equal(readCurrencyDrops(tray(),board()).clear,true);
  assert.equal(readCurrencyDrops(tray([],false),board()).clear,false);
  assert.equal(readCurrencyDrops(tray([],true,-12),board()).clear,false);
  const v=readCurrencyDrops(tray([drops[1]]),board());
  assert.equal(v.clear,false);
  assert.equal(v.drops.length,1);
});

test('a privilege card beside a token, then in its vacant slot, cannot cover an unrelated orb',()=>{
  const select='de7896999777aa7be4de678689888799a895ab56a27b28a68888988a46c13904a08a77848a59d27c18b37949c4ad58a49b47957b38b3';
  const special='fdefdeba8985553544eabfddc84b93a83985ca5eb6c92b92a72a86ba4ec4ca3b82a83a96986ca5c94c94ba6875433875773874544333';
  const put=(src,colors,fifth=false)=>{
    const cx=fifth?1025:1076;
    for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const i=3*(6*Math.floor(6*y/37)+Math.floor(6*x/37));
      src.data.set([...colors.slice(i,i+3)].map(c=>16*parseInt(c,16)+8),4*(cx-19+x+(106+y)*1280));
    }
    const digit=Buffer.from(fifth?'1838380808080808080800':'083c2c0c0c080808080c00','hex');
    for(const [j,line] of digit.entries())for(let i=0;i<8;i++){
      const p=4*((137+j)*1280+cx+16+i);
      src.data.fill(line&(128>>i)?255:0,p,p+3);
    }
    return src;
  };
  const occupied=(orbs=[])=>put(put(image(0,orbs),select),special,true);
  assert.equal(readCurrencyDrops(occupied(),board()).clear,true);
  assert.equal(readCurrencyDrops(put(image(0,[]),special),board()).clear,true);
  assert.equal(readCurrencyDrops(put(image(0,[]),special,true),board()).clear,false);
  assert.equal(readCurrencyDrops(put(put(image(0,[]),select),select,true),board()).clear,false);
  assert.equal(readCurrencyDrops(occupied([drops[0]]),board()).drops.length,1);
  assert.equal(readCurrencyDrops(occupied([drops[0]]),board()).clear,false);
});

test('overlapping blue drops retain both independently visible rims without double counting one orb',()=>{
  const top={x:1046,y:175,tone:'blue'},bottom={x:1049,y:208,tone:'blue'};
  for(const pad of [0,58]){
    const find=orbs=>readCurrencyDrops(image(pad,orbs),board()).drops;
    const both=find([top,bottom]);
    assert.equal(both.length,2);
    for(const d of [top,bottom]){
      assert.ok(both.some(hit=>Math.hypot(hit.x-d.x,hit.y-d.y)<5));
      assert.equal(find([d]).length,1);
    }
    assert.equal(find([top,{...top,x:1050}]).length,1);
  }
});

test('two strong blue rims ten samples apart keep the remaining orb through pickup',()=>{
  const top={x:1034,y:175,tone:'blue'},bottom={x:1028,y:205,tone:'blue'};
  for(const pad of [0,58]){
    const tray=orbs=>board({orbs:readCurrencyDrops(image(pad,orbs),board()).drops});
    const before=tray([top,bottom]);
    assert.deepEqual(before.rewards.drops,[bottom,top]);
    const check=createCurrencyGather({...plan,before});
    assert.equal(check(before,100).mode,'wait');
    assert.deepEqual(check(before,360).drop,bottom);
    assert.equal(check(before,550).mode,'wait');
    const next=check(tray([top]),800);
    assert.equal(next.collected,1);
    assert.deepEqual(next.drop,top);
    for(const other of [top,{...top,y:202},{...top,x:1040}]){
      assert.equal(tray([top,other]).rewards.drops.length,1);
    }
  }
});

test('a silver orb behind a blue one stays in the tray through the first pickup',()=>{
  const blue={x:926,y:202,tone:'blue'},silver={x:947,y:187,tone:'silver'};
  const side={x:1034,y:172,tone:'blue'};
  for(const pad of [0,58]){
    const tray=orbs=>board({orbs:readCurrencyDrops(image(pad,orbs),board()).drops});
    const before=tray([silver,blue,side]),after=tray([silver,side]);
    assert.deepEqual(before.rewards.drops.map(x=>x.tone),['blue','silver','blue']);
    const check=createCurrencyGather({...plan,before});
    assert.equal(check(before,100).mode,'wait');
    assert.equal(check(before,300).drop.tone,'blue');
    assert.equal(check(before,500).mode,'wait');
    const next=check(after,800);
    assert.equal(next.collected,1);
    assert.equal(next.drop.tone,'silver');
    assert.equal(check(tray([side]),1100).drop.tone,'blue');
    assert.equal(tray([blue]).rewards.drops.length,1);
    assert.equal(tray([{...silver,x:blue.x+4,y:blue.y},blue]).rewards.drops.length,1);
  }
});

test('a closing store waits for the tray instead of handing off during the scale animation',()=>{
  const ready=board({orbs:drops}),fade=board();
  delete fade.rewards;
  fade.slots.front='?++?';
  const run=play();
  assert.equal(run(plan.before).kind,'hide');
  assert.equal(run(fade).reason,'uncovering');
  assert.equal(run({...fade,rewards:ready.rewards}).reason,'uncovering');
  assert.equal(run(ready).kind,'drop');
  const late=play();
  late(plan.before);
  assert.equal(late(fade,1800).reason,'check-drops');
  const blocked=play();
  blocked(plan.before);
  assert.equal(blocked({...fade,pendingChoice:true}).reason,'check-screen');
  assert.equal(play(ready)(fade).reason,'check-drops');
});

test('one gather plan closes, collects each verified orb once and brings up the shop for a decision',()=>{
  const p=play();
  assert.equal(p(plan.before).kind,'hide');
  for(const [i,d] of drops.entries()){
    const seen=board({orbs:drops.slice(i)});
    const candidate=p(seen);
    assert.deepEqual(candidate.drop,d);
    assert.equal(candidate.kind,'drop');
    assert.equal(p(seen).mode,'wait');
  }
  const done=p(board());
  assert.equal(done.kind,'show');
  assert.equal(done.collected,3);
  const end=p(plan.before);
  assert.equal(end.reason,'plan-turn');
  assert.equal(end.count,5);
  assert.equal(end.spent,0);
  assert.equal(p(board()),end);
});

test('gather orbs before opening a box while the bench has room',()=>{
  const items=[{slot:3,kind:'equipment-box'}];
  const v=board({items,orbs:[drops[0]]});
  const next=play(v);
  assert.equal(next(v).kind,'drop');
  const r=next(board({items}));
  assert.deepEqual([r.kind,r.collected,r.source],['box',1,3]);
});

test('only a precise orb disappearance can chain immediately through coin animations',()=>{
  const tray=board({orbs:drops});
  const begin=()=>{
    const next=createCurrencyGather({...plan,before:tray});
    assert.equal(next(tray,1).mode,'wait');
    assert.equal(next(tray,170).drop,drops[0]);
    return next;
  };
  const next=begin();
  assert.equal(next(tray,440).mode,'wait');
  const a=next({...tray,boardCoins:23,rewards:{...tray.rewards,drops:drops.slice(1)}},610);
  assert.deepEqual([a.kind,a.drop,a.count],['drop',drops[1],1]);
  const b=next({...tray,boardCoins:24,rewards:{...tray.rewards,drops:drops.slice(2)}},1060);
  assert.deepEqual([b.kind,b.drop,b.count],['drop',drops[2],2]);
  assert.equal(next(board(),1510).mode,'wait');
  assert.equal(next(board(),1680).kind,'show');
  for(const change of [{orbs:[drops[1]]},{orbs:[drops[0],drops[1]]},
      {orbs:[{...drops[1],x:921},drops[2]]},
      {orbs:drops.slice(1),bench:'++++++++.'},{orbs:drops.slice(1),bench:'?.+......'},
      {orbs:drops.slice(1),items:[{kind:'equipment-box',slot:3}]}]){
    assert.equal(begin()(board(change),620).mode,'wait');
  }
  assert.equal(begin()(board({orbs:drops.slice(1)}),2350).mode,'wait');
  const tight=board({bench:'++++++++.',orbs:drops});
  const cautious=createCurrencyGather({...plan,before:tight});
  cautious(tight,1);cautious(tight,100);
  assert.equal(cautious(board({bench:'++++++++.',orbs:drops.slice(1)}),600).mode,'wait');
});

test('a full bench or an uncovered equipment choice cannot be skipped or implicitly sold',()=>{
  const full=board({bench:'+++++++++',orbs:drops});
  assert.equal(play(full)(full).reason,'free-bench');
  for(const kind of ['equipment-box','basic-weapon-box']){
    const box={...full,benchItems:[{slot:3,kind}]};
    const p=play(box);
    const step=p(box);
    assert.equal(step.kind,'box');
    assert.equal(step.source,3);
    const end=p({kind:'currencyBox',family:'currency',item:kind});
    assert.equal(end.reason,'choose-box-item');
    assert.equal(end.count,1);
    assert.equal(p(full),end);
  }
  assert.throws(()=>createCurrencyGather({...plan,startBattle:true}));
  for(const k of ['order','sell','buy','refresh','search','equip','lock','deploy','box'])
    assert.throws(()=>createCurrencyGather({...plan,[k]:{}}));
});

test('ambiguous, stale and rearranged drops never cause another click',()=>{
  const tray=board({orbs:drops});
  const p=play(tray);
  assert.equal(p(tray).kind,'drop');
  assert.equal(p(tray,5600).reason,'missing-receipt');
  const old=createCurrencyGather({...plan,before:tray});
  assert.equal(old(tray,100).mode,'wait');
  assert.equal(old(tray,100).reason,'old-frame');
  const shifted=play(tray);
  assert.equal(shifted(tray).kind,'drop');
  assert.equal(shifted(board({orbs:[{...drops[1],x:888}]})).reason,'check-drops');
  assert.equal(play(tray)(board({orbs:[{...drops[0],x:300}]})).reason,'check-drops');
  assert.equal(play(tray)(board({clear:false})).reason,'check-drops');
  assert.equal(play(tray)(board({bench:'+++......'})).reason,'different-board');
  assert.equal(play(tray)({...tray,pendingChoice:true}).reason,'check-screen');
});
