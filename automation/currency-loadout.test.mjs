import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { prepareCurrencyTurn,createCurrencyPreparation,currencyBoardNotes } from './currency-prep.mjs';
import { sameLoadoutGesture, loadoutLimits, checkLoadoutOrders } from './currency-loadout.mjs';
import { bindSelectedUnit, bindSkippedOffer, readCurrencySlots } from './currency-placement.mjs';
import { bindCurrencyGearBoard, employeeProjectorRGB, fourthAuraRGB, highPrivilegeRGB, otherBlueTileRGB, readProjector, knownGearTiles } from './currency-gear.mjs';
import { identifyGearTile } from './currency-gear-ids.mjs';
import { standardGearOptions, standardGearProduct } from './currency-standard.mjs';
import { locateCurrencyAction } from './currency-run.mjs';
import { perfectProjectorRGB } from './battle-templates.mjs';
import { ordinaryWrenchCount, ordinaryWrenchRGB } from './currency-gear.mjs';
import { readPerfectProjector, projectorQuantity, readLooseGear, gearDifference, bindTrayComparison, sameTrayTile, matchesFullRowNotice, recenteredPairReceipt, matchesRaisedRow } from './currency-gear.mjs';

// Synthetic patches only. No client, account or private board required.
test('the permanent extra rear seat shifts six playable slots without raising paid deployment',()=>{
  const screen={width:1280,height:720},scale=1280/880;
  const swap={kind:'swap',row:'back',source:1,slot:1};
  const dog=[
    '22422132228921f122deba222b6eec221ceb9c222cccca2227aaaa8934555555',
    '22422122227621c222cc6a122aaeea222dec9a222cccd72238abba7724566556'
  ];
  for(const open of [true,false])for(const lift of [0,8]){
    const data=new Uint8Array(1280*720*4),canvas={data,scale,stride:5120,top:0,left:0};
    const paint=(x,y,rgb)=>data.set(rgb,(x+1280*y)*4);
    for(let y=350;y<540;y++)for(let x=275;x<1020;x++)paint(x,y,[44,34,95]);
    for(let y=226;y<351;y++)for(let x=405;x<875;x++)paint(x,y,[44,34,95]);
    const normal=readCurrencySlots(canvas,open);
    assert.equal(normal.extraBack,undefined);
    assert.equal(locateCurrencyAction(screen,swap,normal).end[0],405);
    const cx=open?866:923,cy=(open?457:442)-lift,pitch=open?4:5;
    let n=0;
    for(let j=-7;j<=7;j+=2)for(let i=-7;i<=7;i+=2){
      const c=16*parseInt(dog[+open][n++],16);
      for(let y=-2;y<=2;y+=2)for(let x=-2;x<=2;x+=2)
        paint(cx+i*pitch+x,cy+j*pitch+y,[c,c,c]);
    }
    const slots=readCurrencySlots(canvas,open);
    assert.equal(slots.extraBack,'peppy');
    assert.equal(slots.back,'......');
    assert.equal(slots.deployed,0);
    assert.equal(locateCurrencyAction(screen,swap,slots).end[0],358);
    assert.equal(locateCurrencyAction(screen,{...swap,slot:6},slots).end[0],828);
    const front={...swap,row:'front'};
    assert.deepEqual(locateCurrencyAction(screen,front,normal),locateCurrencyAction(screen,front,slots));
  }
});

const canvasByBoard=new WeakMap();
test('a shifted pair needs two distinct prior badges, the exact third inset and the complete counter',()=>{
  const {slots}=board();
  const {data}=canvasByBoard.get(slots);
  const tile=(r,g=r,b=g)=>Array(36).fill([r,g,b]).flat();
  const a=tile(31),b=tile(91),c=tile(165,119,158);
  const step={row:'front',slot:1,equipped:2};
  const before={badges:[null,a,null,b],pair:[a,b],ordinary:true,item:c};
  const after={badges:[a,null,b,null,c],equipped:3,contrast:[136,0,152,0,137]};
  const check=(s={},u={},v={})=>recenteredPairReceipt(slots,{...step,...s},{...before,...u},{...after,...v});
  for(let y=309;y<=337;y++)for(let dx=-14;dx<=14;dx++)
    data.set([165,119,158],4*(1280*y+523+dx));
  assert.equal(check(),false);
  for(let y=323;y<=327;y++)for(let dx=-13;dx<=13;dx++){
    if(dx<=-6)data.set(dx<-9?[40,40,40]:[210,210,210],4*(1280*y+523+dx));
    if(dx>=8)data.set([206,206,206],4*(1280*y+523+dx));
  }
  assert.equal(check(),true);
  for(const patch of [{row:'back'},{slot:2},{combine:true},{equipped:1},{socketEmpty:true}])
    assert.equal(check(patch),false);
  for(const patch of [{ordinary:false},{pair:[b,a]},{equipped:2},{item:a},{badges:[null,b,null,a]}])
    assert.equal(check({},patch),false);
  for(const patch of [{equipped:2},{badges:[a,null,a,null,c]},{contrast:[136,0,110,0,137]}])
    assert.equal(check({},{},patch),false);
  // A matching descriptor on its own must not pass after the icon changes.
  for(let y=309;y<=322;y++)data.fill(7,4*(1280*y+509),4*(1280*y+538));
  assert.equal(check(),false);
});

function board({bag=['a','b','c'],badge,other,changed=false,worn,corner,lift=0,framed=false,rim}={}) {
  const data=new Uint8Array(1280*720*4);
  const paint=(x,y,r,kind)=>{
    if(!kind)return;
    const tint={a:[60,0,10],b:[0,60,5],c:[13,0,60]}[kind];
    for(let u=-r;u<=r;u++)for(let v=-r;v<=r;v++){
      data.set(tint.map(n=>n+(u<0?25:190)),4*(x+u+1280*(y+v)));
    }
  };
  paint(499,267,31,changed?'b':'a');
  paint(593,267,31,'c');
  paint(470,247-lift,9,corner);
  bag.forEach((kind,i)=>paint(1230,(framed===true?169:181)+i*51,20,kind));
  if(framed)bag.forEach((kind,i)=>{
    if(!kind)return;
    const y=Math.round((framed==='lower'?181:165)+i*51.2);
    for(let k=-21;k<=21;k++)for(const d of [-24,24]){
      data.set([145,145,145],4*(1230+k+1280*(y+d)));
      data.set([145,145,145],4*(1230+d+1280*(y+k)));
    }
  });
  paint(494,323,9,badge);
  if(worn)worn.forEach((kind,i)=>{
    const x=495+Math.round(14.5*(2*i+1-worn.length));
    const y=323-(rim??0);
    paint(x,y,11,kind);
    for(let u=-10;u<=10;u++)data.set([18,18,28],4*(x+u+1280*(y-4)));
    for(let u=-10;u<=10;u++)data.set([244,219,211],4*(x+u+1280*(y-7)));
    if(rim!==undefined)for(let u=-11;u<=11;u++)data.set([241,215,110],4*(x+u+1280*(y+10)));
  });
  paint(591,323,9,other);
  const canvas={data,stride:1280*4,scale:1280/880,top:0,left:0};
  const slots=Object.assign(readCurrencySlots(canvas,false),{front:'++..',back:'......',
    bench:'.........',deployed:2,benchUsed:0});
  bindCurrencyGearBoard(slots,canvas);
  canvasByBoard.set(slots,canvas);
  return {kind:'preparation',family:'currency',language:'zh',shopOpen:false,boardCoins:22,slots,
    level:{readOnly:true,capacity:4},rewards:{readOnly:true,drops:[],clear:true}};
}
test('reserve badge notes require occupied slots, textured icons and a matching rim on each item',()=>{
  for(const count of [1,2,3]){
    const v=board();
    v.slots.bench='.+.......';
    const canvas=canvasByBoard.get(v.slots),{data}=canvas;
    const centres=Array.from({length:count},(_,i)=>375+Math.round(14.5*(2*i+1-count)));
    for(const x of centres)for(let i=-11;i<=11;i++)for(let j=-8;j<=8;j++){
      data.set(j<0?[220,64,95]:[10,12,28],4*(x+i+1280*(661+j)));
    }
    assert.equal(currencyBoardNotes(v)?.benchGear,undefined);
    for(const x of centres)for(let i=-11;i<=11;i++)data.set([239,194,123],4*(x+i+1280*671));
    const notes=currencyBoardNotes(v);
    assert.deepEqual(notes?.benchGear,{2:count});
    assert.match(notes.saleReminder,/returnEquipment/);
    assert.equal(currencyBoardNotes({...v,ui:{covered:true}}),undefined);
    assert.equal(currencyBoardNotes(structuredClone(v))?.benchGear,undefined);
    assert.equal(currencyBoardNotes({...v,pendingChoice:true}),undefined);
    v.slots.bench='.........';
    assert.equal(currencyBoardNotes(v)?.benchGear,undefined);
    v.slots.bench='.+.......';
    bindCurrencyGearBoard(v.slots,{...canvas,left:1});
    assert.equal(currencyBoardNotes(v)?.benchGear,undefined);
  }
});
const first={from:2,name:'花火',row:'front',slot:1,item:'幸运星',verified:true};
const second={from:4,name:'绯英',row:'front',slot:2,item:'光能电池',verified:true};
const plan=(changes={})=>({version:'4.8',season:'Voyage Into the Canvas',runMode:'standard',
  pendingChoice:false,review:{drops:'none'},before:board(),loadout:[first,second],...changes});
const after=()=>board({bag:['b','c'],badge:'a'});
test('a visible clear reward tray suffices for an ordinary non-battle transfer only',()=>{
  const p=plan({review:undefined});
  assert.equal(prepareCurrencyTurn(p)(board(),40).mode,'wait');
  for(const patch of [{review:{}},{startBattle:true},{before:{...board(),rewards:undefined}},
    {before:{...board(),benchItems:[{kind:'equipment-box',slot:1}]}},
    {before:{...board(),rewards:{readOnly:true,drops:[{tone:'blue'}],clear:false}}},
    {before:{...board(),assist:{readOnly:true}}},{before:{...board(),ui:{covered:true}}}])
    assert.throws(()=>prepareCurrencyTurn({...p,...patch}));
  const different={...first,item:'病毒防火墙LV.1',name:'银狼LV.999',socketEmpty:true,equipped:1};
  assert.throws(()=>prepareCurrencyTurn(plan({before:board({worn:['c']}),loadout:[different]})));
});
test('one review lists wrapped, tagged and third-recipe constraints without splitting the order',()=>{
  const v=board({framed:'lower',bag:['a','b','c','a','b','c']});
  const {data}=canvasByBoard.get(v.slots);
  for(let i=0;i<6;i++)for(let dy of [-21,21]){
    const p=4*(1208+1280*(Math.round(181+i*51.2)+dy));
    data.fill(0,p,p+45*4);
  }
  for(const [x,y] of [[1230,335],[1178,181]])for(let dy=8;dy<23;dy++)
    for(let dx=7;dx<23;dx++)data.set([245,50,138],4*(x+dx+1280*(y+dy)));
  const loadout=[{...first,equipped:2},{...first,from:3,equipped:2,combine:true},{...second,from:8}];
  assert.deepEqual(currencyBoardNotes(v).tray.tagged,[5,8]);
  assert.match(currencyBoardNotes(v,plan()).taggedRecipe,/阿哈头像.*推荐/);
  assert.equal(currencyBoardNotes(v,{...plan(),version:'4.7'}).taggedRecipe,undefined);
  assert.equal(loadoutLimits(loadout,v.slots).length,3);
  assert.throws(()=>prepareCurrencyTurn(plan({before:v,loadout})),/第二列只读.*红标第 5、8 格.*合成第三件/);
  assert.deepEqual(loadoutLimits([first],v.slots),[]);
  assert.equal(currencyBoardNotes(board({framed:'lower'}))?.tray,undefined);
});
test('two wrapped icons remain ordered evidence across a marked tile, never new drag targets',()=>{
  function make(changed=false,cover=0){
    const v=board({framed:'lower',bag:['a','b','c','a','b','c']});
    const {data}=canvasByBoard.get(v.slots);
    for(let i=0;i<6;i++)for(let dy of [-21,21]){
      const p=4*(1208+1280*(Math.round(181+i*51.2)+dy));
      data.fill(0,p,p+45*4);
    }
    for(let [x,y] of [[1230,335],[1178,181],[1178,232]]){
      const red=y!==232 && !(changed && y===335);
      for(let k=-21;k<=21;k++)for(let d of [-24,24]){
        const rgb=red?[221,34,134]:[145,145,145];
        data.set(rgb,4*(x+k+1280*(y+d)));
        data.set(rgb,4*(x+d+1280*(y+k)));
      }
      if(red)for(let dy=9;dy<21;dy++)for(let dx=9;dx<21;dx++)
        data.set([229,40,135],4*(x+dx+1280*(y+dy)));
      if(red && cover)for(let dx=19-cover;dx<=19;dx++)data.set([25,18,24],4*(x+dx+1280*(y+24)));
    }
    const p='5643226889766ab899225887223687222487';
    for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const a=16*parseInt(p[Math.floor(y*6/37)*6+Math.floor(x*6/37)],16);
      data.set([a,a,a+35],4*((213+y)*1280+1159+x));
    }
    return v;
  }
  const a=make(),b=make(),c=make(true);
  const col=v=>readLooseGear(v.slots,2,'front',1).column;
  assert.equal(col(a).length,8);
  assert.ok(gearDifference(col(a)[3],col(c)[3])<=12);
  assert.equal(sameTrayTile(col(a)[3],col(c)[3]),false);
  const stable=bindTrayComparison(a.slots,[2,7]);
  assert.equal(stable(b.slots),true);
  assert.equal(stable(make(false,22).slots),true);
  assert.equal(stable(make(false,31).slots),false);
  assert.equal(stable(c.slots),false);
  assert.equal(bindTrayComparison(a.slots,[5]),undefined);
  for(const from of [1,2.5,'2',8,9])assert.equal(bindTrayComparison(a.slots,[2,from]),undefined);
  assert.equal(bindTrayComparison(a.slots,[])(b.slots),true);
  assert.throws(()=>prepareCurrencyTurn(plan({before:a,loadout:[{...first,from:9}]})),/第二列只读/);
});
test('a bright empty shop background has no tile ridges and cannot extend the tray',()=>{
  const tray=(bright=false,extra=false)=>{
    const v=board({bag:['a','b'],framed:true});
    const canvas=canvasByBoard.get(v.slots);
    if(bright){
      for(let y=242;y<453;y++)for(let x=1198;x<=1263;x++)
        canvas.data.set([109,121,235],4*(1280*y+x));
      if(extra)for(let u=-20;u<=20;u++)for(let d of [-24,24]){
        canvas.data.set([224,224,224],4*(1280*(318+d)+1230+u));
        canvas.data.set([224,224,224],4*(1280*(318+u)+1230+d));
      }
      bindCurrencyGearBoard(v.slots,canvas,true);
    }
    return v.slots;
  };
  const first=tray(true),compare=bindTrayComparison(first,[2,3]);
  assert.equal(compare(tray()),true);
  assert.equal(bindTrayComparison(first,[4]),undefined);
  assert.equal(bindTrayComparison(tray(true,true),[2]),undefined);
  assert.equal(compare(tray(true,true)),false);
});

test('the railing can clip the bottom-left sky sample under four items but cannot obscure another tile',()=>{
  const make=(x,extra=false)=>{
    const {slots}=board({framed:true,bag:['a','b','c','c']});
    const canvas=canvasByBoard.get(slots);
    for(let y=345;y<453;y++)for(let u=1198;u<1264;u++)
      canvas.data.set([120,128,200],(1280*y+u)*4);
    for(let y=382;y<389;y++)for(let u=x;u<x+6;u++)
      canvas.data.set([33,28,40],(1280*y+u)*4);
    if(extra)for(let y=355;y<385;y++)
      canvas.data.set([203,209,216],(1280*y+1206)*4);
    bindCurrencyGearBoard(slots,canvas,true);
    return bindTrayComparison(slots,[2,3,4,5]);
  };
  assert.equal(typeof make(1211),'function');
  assert.equal(make(1224),undefined);
  assert.equal(make(1211,true),undefined);
});

test('a bright card rim cannot hide a completely bare strip or an intervening badge',()=>{
  const glowing=obstacle=>{
    const b=board(),{data}=canvasByBoard.get(b.slots);
    for(let y=312;y<=334;y++)for(let x=454;x<538;x++){
      const color=y<=316?[130,127,252]:[64,51,155];
      data.set(color,4*(1280*y+x));
    }
    if(obstacle)for(let y=321;y<=325;y++)for(let x=481;x<=488;x++)
      data.set([245,203,115],4*(1280*y+x));
    return b;
  };
  const before=glowing(false);
  assert.equal(readLooseGear(before.slots,2,'front',1).haloClear,true);
  const run=prepareCurrencyTurn(plan({before,loadout:[first]}));
  assert.equal(run(before,100).mode,'wait');
  assert.equal(run(glowing(false),300).kind,'wear');
  const obscured=glowing(true);
  assert.equal(readLooseGear(obscured.slots,2,'front',1).haloClear,undefined);
  assert.throws(()=>prepareCurrencyTurn(plan({before:obscured,loadout:[first]})));
});
test('a wrapped seventh icon can verify a refill but cannot be ordered directly',()=>{
  const make=(frame,known,upper=false)=>{
    const v=board({framed:upper||'lower',bag:['a','b','c','a','b','c']});
    const {data}=canvasByBoard.get(v.slots);
    const cy=upper?165:181;
    for(let i=0;i<6;i++)for(let dy of [-21,21]){
      const pos=4*(1208+1280*(Math.round(cy+i*51.2)+dy));
      data.fill(0,pos,pos+45*4);
    }
    if(frame)for(let j=-21;j<=21;j++)for(const d of [-24,24]){
      data.set([145,145,145],4*(1178+j+1280*(cy+d)));
      if(!upper || d>0 || j<=5)data.set([145,145,145],4*(1178+d+1280*(cy+j)));
    }
    const p='5643226889766ab899225887223687222487';
    if(known)for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const a=16*parseInt(p[Math.floor(y*6/37)*6+Math.floor(x*6/37)],16);
      data.set([a,a,a+35],4*((cy-19+y)*1280+1159+x));
    }
    return v;
  };
  const wrapped=make(true,true);
  const count=v=>readLooseGear(v.slots,2,'front',1).column.length;
  assert.equal(count(wrapped),7);
  assert.equal(count(make(true,true,true)),7);
  assert.equal(count(make(false,true,true)),6);
  assert.equal(count(make(true,false,true)),6);
  assert.equal(count(make(false,true)),6);
  assert.equal(count(make(true,false)),6);
  assert.throws(()=>prepareCurrencyTurn(plan({before:wrapped,loadout:[{...first,from:8}]})));
});
test('the 36 ordinary recipes are symmetric, distinct and scoped to 4.8 standard',()=>{
  const parts=['量产型装甲','和平手枪','幸运星','以太钻头','折叠小刀','生命之花','轮滑鞋','光能电池'];
  const scope=plan(),results=new Set();
  for(const a of parts)for(const b of parts){
    const product=standardGearProduct(scope,a,b);
    assert.ok(product);
    assert.equal(product,standardGearProduct(scope,b,a));
    results.add(product);
  }
  assert.equal(results.size,36);
  assert.equal(standardGearProduct(scope,'量产型装甲','光能电池'),'光能盾牌');
  assert.equal(standardGearProduct(scope,'生命之花','量产型装甲'),'痛觉阻断芯片');
  assert.equal(standardGearProduct(scope,'高周波电锯','幸运星'),undefined);
  const bag={1:'轮滑鞋',2:'折叠小刀',3:'幸运星',4:'幸运星',5:'光能电池',6:'高周波电锯',8:'生命之花'};
  assert.deepEqual(standardGearOptions(scope,bag),{
    '2+3':'高周波电锯','2+5':'战场进化手册','3+4':'随便骰子','3+5':'冷笑话引擎'});
  assert.deepEqual(standardGearOptions(scope,bag,[2,3]),{'4+5':'冷笑话引擎'});
  assert.equal(standardGearOptions(scope,bag,[2,3,4]),undefined);
  for(const mod of [{season:''},{version:'4.7'},{runMode:'overclock'}])
    assert.equal(standardGearOptions({...scope,...mod},bag),undefined);
});

test('a conflicting label anywhere in the original column vetoes the entire plan',()=>{
  const before=board({framed:'lower'}),{data}=canvasByBoard.get(before.slots);
  // Synthetic grey patches with a blue cast. No bitmap fixture needed.
  const pattern=['564322','688976','6ab899','225887','223687','222487'];
  for(let y=0;y<37;y++)for(let x=0;x<37;x++){
    const m=16*parseInt(pattern[Math.floor(y*6/37)][Math.floor(x*6/37)],16);
    for(const top of [163,214])data.set([m,m,m+35],4*((top+y)*1280+1212+x));
  }
  assert.equal(knownGearTiles(before.slots)[3],'和平手枪');
  assert.equal(currencyBoardNotes(before).gear[3],'和平手枪');
  assert.equal(currencyBoardNotes(before).gearOptions,undefined);
  assert.deepEqual(currencyBoardNotes(before,plan()).gearOptions,{'2+3':'天基轨道炮'});
  assert.throws(()=>prepareCurrencyTurn(plan({before,loadout:[first,{...second,from:3,item:'胜利之旗'}]})),
    /扳手占第 1 格.*第 3 格和平手枪/);
  assert.equal(knownGearTiles(structuredClone(before.slots)),undefined);
  const grey=Array(108).fill(73);
  assert.equal(identifyGearTile(grey,grey),undefined);
  assert.equal(identifyGearTile([],grey),undefined);
  assert.throws(()=>prepareCurrencyTurn(plan({loadout:[{...first,item:'金垃圾袋'}]})));
});
test('a purple hunter affix on an ordinary Firestorm does not imply privileged stats',()=>{
  const icon=[...Buffer.from('c0a966a0a48577776b8a8f68aaa36ece9f48bcb482586a5c656e625f6a615f6d62a7a57295956c64726f636c5f6a725f6a7264817e5d717756606a6f727867686c5e6c6a646d696c696b4a6973784c5b58475055947d9cd3bad45d62503946453a464562605dc4a3c6dfa2ed','hex')];
  assert.equal(identifyGearTile(icon,icon),'火力风暴潮');
  assert.equal(identifyGearTile(Array(108).fill(73),icon),'火力风暴潮');
  const {slots}=board(),{data}=canvasByBoard.get(slots);
  slots.back='....+.';
  const at=(x,y)=>4*(1280*y+x);
  const old=Array(108).fill(65);
  const before={equipped:1,item:icon,column:[icon],badges:[null,null,old]};
  const valid=(patch={})=>matchesRaisedRow(slots,'back',5,{...before,...patch},1,2,'火力风暴潮');
  for(let y=0;y<18;y++)for(let x=0;x<18;x++){
    const first=3*(6*Math.floor(y/3)+Math.floor(x/3));
    data.set(icon.slice(first,first+3),at(791+x,480+y));
  }
  for(let y=478;y<=499;y++)for(let x=762;x<784;x++)data.set([65,65,65],at(x,y));
  for(const d of [-22,-7,7,22])data.set([255,255,255],at(785+d,501));
  // A light counter at the edge of the lower scan, outside both icons.
  data.set([222,222,222],at(822,505));
  assert.equal(valid(),true);
  assert.equal(valid({item:old}),false);
  assert.equal(valid({badges:[null,null,Array(108).fill(215)]}),false);
  data.set([228,228,228],at(822,500));
  assert.equal(valid(),false);
  data.set([226,226,226],at(748,500));
  assert.equal(valid(),false);
});
test('a dim rim still requires a recognized centre, four edges and the original slot order',()=>{
  function read(right,known=true) {
    const v=board({framed:'lower'}),{data}=canvasByBoard.get(v.slots);
    if(known){
      const p='5643226889766ab899225887223687222487';
      for(let y=0;y<37;y++)for(let x=0;x<37;x++){
        const a=16*parseInt(p[Math.floor(y*6/37)*6+Math.floor(x*6/37)],16);
        data.set([a,a,a+35],4*((214+y)*1280+1212+x));
      }
    }
    for(let j=-21;j<=21;j++)if(Math.abs(j)>right)
      data.set([0,0,0],4*(1254+(232+j)*1280));
    return readLooseGear(v.slots,3,'front',1)?.column?.length;
  }
  assert.equal(read(10),3);
  assert.equal(read(10,false),undefined);
  assert.equal(read(0),undefined);
});
test('a single fourth-slot token can only request an equipment choice for one checked field unit',()=>{
  const spec={item:'好运令牌',name:'花火',row:'front',slot:1,verified:true};
  const token=(count=true,changed=false,shift=0)=>{
    const b=board({changed}),{data}=canvasByBoard.get(b.slots);
    const colors='de7896999777aa7be4de678689888799a895ab56a27b28a68888988a46c13904a08a77848a59d27c18b37949c4ad58a49b47957b38b3';
    for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const k=3*(6*Math.floor(6*y/37)+Math.floor(6*x/37));
      data.set([...colors.slice(k,k+3)].map(c=>16*parseInt(c,16)+8),4*(1057+x+(106+y+shift)*1280));
    }
    const digit=Buffer.from(count?'083c2c0c0c080808080c00':'3c46020604081830207e00','hex');
    for(const [j,line] of digit.entries())for(let i=0;i<8;i++){
      const p=4*((137+j+shift)*1280+1092+i);
      data.fill(line&(128>>i)?255:0,p,p+3);
    }
    return b;
  };
  const make=(options={})=>prepareCurrencyTurn(plan({before:token(),loadout:[spec],...options}));
  for(const options of [{before:board()},{before:token(false)},{loadout:[spec,first]},{startBattle:true},
    {loadout:[{...spec,row:'bench'}]},{loadout:[{...spec,from:4}]},{loadout:[{...spec,verified:false}]}])
    assert.throws(()=>make(options));
  const run=make();
  assert.equal(run(token(),15).reason,'confirm');
  const step=run(token(),167);
  assert.equal(step.reason,'verified-token');
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},step),{at:[1076,125],end:[499,266]});
  assert.ok(!sameLoadoutGesture(token(),token(false),step));
  assert.ok(!sameLoadoutGesture(token(),token(true,true),step));
  const high=()=>token(true,false,-16);
  const upper=make({before:high()});
  upper(high(),20);
  const raised=upper(high(),180);
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},raised),{at:[1076,109],end:[499,266]});
  assert.ok(!sameLoadoutGesture(high(),token(),raised));
  assert.ok(!sameLoadoutGesture(token(),high(),step));
  assert.throws(()=>make({before:token(false,false,-16)}));
  assert.equal(run(token(),370).mode,'review');
  const stale=make();
  stale(token(),30);
  assert.equal(stale(token(),1780).mode,'review');
});
test('a single confirmed privilege card needs three stable badges and yields a choice only',()=>{
  const spec={item:'特权赋予卡',name:'花火',row:'front',slot:1,verified:true,equipped:3};
  const card=({worn=['a','b','c'],shift=0,count=1,changed=false}={})=>{
    const v=board({worn,changed}),{data}=canvasByBoard.get(v.slots);
    const colors=Buffer.from(highPrivilegeRGB,'base64');
    for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const k=3*(6*Math.floor(6*y/37)+Math.floor(6*x/37));
      data.set(colors.subarray(k,k+3),4*(1057+x+(90+y+shift)*1280));
    }
    const digit=Buffer.from(count===1?'083c2c0c0c080808080c00':'3c46020604081830207e00','hex');
    for(const [j,line] of digit.entries())for(let i=0;i<8;i++){
      const p=4*((121+j+shift)*1280+1092+i);
      data.fill(line&(128>>i)?255:0,p,p+3);
    }
    return v;
  };
  const start=(extra={})=>prepareCurrencyTurn(plan({before:card(),loadout:[spec],...extra}));
  assert.equal(currencyBoardNotes(card())?.choiceItem,'特权赋予卡');
  assert.match(currencyBoardNotes(card()).choiceReminder,/equipped:3/);
  assert.equal(currencyBoardNotes(card({count:2}))?.choiceItem,undefined);
  for(const extra of [{before:card({worn:['a','c']})},{before:card({shift:16})},
      {before:card({count:2})},{loadout:[{...spec,from:4}]},{loadout:[{...spec,equipped:2}]},
      {loadout:[{...spec,item:'阿哈·特权赋予卡'}]},{loadout:[spec,first]},{startBattle:true}])
    assert.throws(()=>start(extra));
  const run=start();
  assert.equal(run(card(),20).reason,'confirm');
  const next=run(card(),220);
  assert.equal(next.reason,'verified-token');
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},next),{at:[1076,109],end:[499,266]});
  assert.ok(sameLoadoutGesture(card(),card(),next));
  for(const bad of [card({count:2}),card({shift:16}),card({changed:true}),card({worn:['b','a','c']})])
    assert.equal(sameLoadoutGesture(card(),bad,next),false);
  assert.equal(run(card(),530).reason,'token-check');
});
test('one protagonist item opens only the reviewed choice, never a second drag',()=>{
  const spec={item:'幻造·主角光环',name:'绯英',row:'front',slot:1,verified:true};
  const make=(digit='083828080c0c0c0c0c0800')=>{
    const b=board(),{data}=canvasByBoard.get(b.slots);
    const colors=Buffer.from(fourthAuraRGB,'base64');
    for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const k=3*(6*Math.floor(6*y/37)+Math.floor(6*x/37));
      data.set(colors.subarray(k,k+3),4*(1057+x+(106+y)*1280));
    }
    for(const [j,line] of Buffer.from(digit,'hex').entries())for(let i=0;i<8;i++){
      const p=4*((137+j)*1280+1092+i);
      data.fill(line&(128>>i)?255:0,p,p+3);
    }
    return b;
  };
  const begin=(more={})=>prepareCurrencyTurn(plan({before:make(),loadout:[spec],...more}));
  assert.equal(currencyBoardNotes(make())?.choiceItem,'幻造·主角光环');
  assert.equal(currencyBoardNotes(make(''))?.choiceItem,undefined);
  assert.equal(currencyBoardNotes({...make(),rewards:{readOnly:true,clear:false,drops:[{}]}})?.choiceItem,undefined);
  for(const extra of [{before:make('')},{before:make('3c46020604081830207e00')},{startBattle:true},
    {loadout:[spec,first]},{loadout:[{...spec,item:'好运令牌'}]}])assert.throws(()=>begin(extra));
  const run=begin();
  assert.equal(run(make(),45).reason,'confirm');
  const s=run(make(),217);
  assert.equal(s.reason,'verified-token');
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},s).at,[1076,125]);
  assert.equal(sameLoadoutGesture(make(),make(),s),true);
  assert.equal(sameLoadoutGesture(make(),make(''),s),false);
  assert.equal(run(make(),700).mode,'review');
});
test('blue projector binds a readable stack, low cost recipient and exact tray height',()=>{
  const item='员工投影仪',icon=Buffer.from(employeeProjectorRGB,'base64');
  const make=(digit='386606060c0c0606467c38',cols=[3],cy=125,other)=>{
    const b=board(),{data}=canvasByBoard.get(b.slots);
    for(const col of cols){
      const cx=1230-Math.round(51.2*(col-1));
      const tile=col===3 && other?other:icon;
      for(let y=0;y<40;y++)for(let x=0;x<40;x++){
        const k=3*(10*Math.floor(y/4)+Math.floor(x/4));
        data.set(tile.subarray(k,k+3),4*(1280*(y+cy-20)+cx+x-20));
      }
      const mask=Buffer.from(digit,'hex');
      for(let y=0;y<11;y++)for(let x=0;x<8;x++){
        const p=4*(1280*(y+cy+12)+Math.floor(1246-51.2*(col-1))+x);
        data.fill(mask[y]&(128>>x)?255:0,p,p+3);
      }
    }
    return b;
  };
  const spec={item,name:'景元',row:'front',slot:1,verified:true,copies:3};
  const run=(before=make(),s=spec)=>prepareCurrencyTurn(plan({before,loadout:[s]}));
  assert.equal(icon.length,300);
  assert.deepEqual(readProjector(make().slots,item),{slot:3,quantity:3,lower:true});
  for(const b of [make(''),make(undefined,[2,3]),structuredClone(make()),make(undefined,[])])
    assert.throws(()=>run(b));
  for(const change of [{name:'白厄'},{name:'星神★阿哈'},{copies:4},{verified:false},{item:'完美投影仪'}])
    assert.throws(()=>run(make(),{...spec,...change}));
  const check=run();
  assert.equal(check(make(),20).mode,'wait');
  const s=check(make(),190);
  assert.equal(s.reason,'verified-projector');
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},s).at,[1128,125]);
  assert.ok(sameLoadoutGesture(make(),make(),s));
  assert.ok(!sameLoadoutGesture(make(),make(),{...s,lower:false}));
  assert.ok(!sameLoadoutGesture(make(),make('1c66020606081830207e00'),s));
  assert.equal(check(make(),400,290).mode,'wait');
  assert.equal(check(make(),4500,290).reason,'projector-check-copy');
  const high=make('3c46020604081830207e00',[3],109);
  assert.deepEqual(readProjector(high.slots,item),{slot:3,quantity:2,lower:false});
  const face=Buffer.from(otherBlueTileRGB,'base64'),one='08382c0c0c0c0c08080800';
  const mixed=icon.map((value,i)=>(value+face[i])/2);
  assert.deepEqual(readProjector(make(one,[3,4],125,face).slots,item),{slot:4,quantity:1,lower:true});
  assert.equal(readProjector(make(one,[3],125,face).slots,item).slot,0);
  assert.equal(readProjector(make(one,[3,4],125,mixed).slots,item),undefined);
  assert.equal(readProjector(make(one,[3,4]).slots,item),undefined);
});
test('a single verified perfect projector binds the tray and recipient, then stops for the new bench',()=>{
  const icon=Buffer.from(perfectProjectorRGB,'base64');
  const make=(cols=[4],copy=false,dy=0,one=false)=>{
    const b=board(),canvas=canvasByBoard.get(b.slots),{data}=canvas;
    for(const col of cols){
      const x=1230-Math.round(51.2*(col-1));
      for(let y=0;y<40;y++)for(let i=0;i<40;i++){
        const k=3*(10*Math.floor(y/4)+Math.floor(i/4));
        data.set(icon.subarray(k,k+3),4*(1280*(y+89+dy)+x+i-20));
      }
    }
    const third=cols[0]===3, left=third?1143:1092;
    if(one)for(const [y,line] of Buffer.from(third?'0818080808080808080800':'083c2c0c0c080808080c00','hex').entries())
      for(let x=0;x<8;x++)data.fill(line&(128>>x)?255:0,4*(1280*(y+121+dy)+left+x),4*(1280*(y+121+dy)+left+x)+3);
    if(copy){
      const count=Number(copy);
      for(let n=0;n<count;n++)for(let y=-41;y<=41;y++)for(let i=-39;i<=39;i++){
        const p=4*(1280*(268+y)+499+i);
        data.set(data.subarray(p,p+4),4*(1280*(604+y)+292+Math.round(n*83.2)+i));
      }
      const slots=readCurrencySlots(canvas,false);
      assert.equal(slots.bench.slice(0,count),'+'.repeat(count));
      b.slots=Object.assign(slots,{front:'++..',back:'......',deployed:2,bench:'+'.repeat(count).padEnd(9,'.'),benchUsed:count});
      bindCurrencyGearBoard(slots,canvas);
    }
    return b;
  };
  const spec={item:'完美投影仪',name:'大黑塔',row:'front',slot:1,verified:true};
  const offer={before:make(),loadout:[spec]};
  const start=()=>prepareCurrencyTurn(plan(offer));
  assert.equal(readPerfectProjector(offer.before.slots),4);
  const shifted=()=>make([4],false,16,true);
  const below=prepareCurrencyTurn(plan({...offer,before:shifted()}));
  assert.equal(below(shifted(),20).reason,'confirm');
  const moved=below(shifted(),165);
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},moved),{at:[1076,125],end:[499,266]});
  assert.equal(sameLoadoutGesture(shifted(),make(),moved),false);
  const third=()=>make([3],false,16,true);
  assert.deepEqual(readProjector(third().slots,spec.item),{slot:3,quantity:1,lower:true});
  const project=prepareCurrencyTurn(plan({...offer,before:third()}));
  assert.equal(project(third(),20).reason,'confirm');
  const use=project(third(),165);
  assert.equal(use.reason,'verified-projector');
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},use),{at:[1128,125],end:[499,266]});
  assert.ok(sameLoadoutGesture(third(),third(),use));
  assert.ok(!sameLoadoutGesture(third(),shifted(),use));
  assert.throws(()=>prepareCurrencyTurn(plan({...offer,before:make([3],false,16)})));
  assert.throws(()=>prepareCurrencyTurn(plan({...offer,before:make([4],false,16)})));
  for(const change of [{before:make([])},{before:make([3,4])},{before:structuredClone(offer.before)},
      {loadout:[spec,second]},{startBattle:true},{loadout:[{...spec,verified:false}]},
      {loadout:[{...spec,from:4}]},{loadout:[{...spec,row:'bench'}]}])
    assert.throws(()=>prepareCurrencyTurn(plan({...offer,...change})));
  const run=start();
  assert.equal(run(make(),20).reason,'confirm');
  const step=run(make(),170);
  assert.equal(step.reason,'verified-projector');
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},step),{at:[1076,109],end:[499,266]});
  assert.ok(sameLoadoutGesture(make(),make(),step));
  assert.ok(!sameLoadoutGesture(make(),make([3]),step));
  assert.equal(run(make(),500,350).mode,'wait');
  assert.equal(run(make([],true),920,350).mode,'wait');
  const res=run(make([],true),1140,350);
  assert.deepEqual([res.mode,res.reason,res.count,res.report?.extra],['review','new-bench',1,1]);
  assert.equal(run(make(),2000).reason,'new-bench');
  const wrong=start();
  assert.equal(wrong(make([3]),20).reason,'projector-changed');
  const missing=start();
  missing(make(),20);missing(make(),170);
  assert.equal(missing(make(),4700,300).reason,'projector-check-copy');
  const bench=(initial,stars)=>({...make(initial?[4]:[],initial?3:2),
    benchUpgrades:{readOnly:true,bySlot:stars?{1:2,2:2}:{1:2}}});
  const merge=()=>{
    const run=prepareCurrencyTurn(plan({before:bench(true),loadout:[{...spec,row:'bench',name:'翡翠'}]}));
    run(bench(true),20);
    const step=run(bench(true),180);
    assert.deepEqual(locateCurrencyAction({width:1280,height:720},step).end,[292,596]);
    return run;
  };
  const flash=bench(false);
  flash.slots.bench='+++?.....';
  flash.slots.benchUsed=null;
  const projection=merge();
  assert.equal(projection(flash,4010,2750).reason,'projecting');
  assert.equal(projection(bench(false,true),4510,2750).reason,'confirm');
  const receipt=projection(bench(false,true),4730,2750);
  assert.deepEqual([receipt.reason,receipt.count,receipt.report.upgraded],['new-bench',1,2]);
  const uncertain=merge();
  uncertain(bench(false),4010,2750);
  assert.equal(uncertain(bench(false),4730,2750).mode,'wait');
  assert.equal(uncertain(bench(false),6250,2750).reason,'projector-check-copy');
  const change=merge();
  assert.equal(change({...flash,boardCoins:23},4010,2750).reason,'projector-board-changed');
});
test('a counted projector stack requires a fresh single decrement and the same target before each drag',()=>{
  const glyphs=['083c2c0c0c080808080c00','3c46020604081830207e00',
    '3c4404040c0c0404047c38','08101030204444fefe0400'];
  const stack=(n,changed=false)=>{
    const b=board({changed});
    if(!n)return b;
    const {data}=canvasByBoard.get(b.slots);
    const icon=Buffer.from(perfectProjectorRGB,'base64');
    for(let y=0;y<40;y++)for(let x=0;x<40;x++){
      const i=3*(Math.floor(y/4)*10+Math.floor(x/4));
      data.set(icon.subarray(i,i+3),4*(1280*(89+y)+1056+x));
    }
    const bits=Buffer.from(glyphs[n-1]??'0000000000000000000000','hex');
    for(let y=0;y<11;y++)for(let x=0;x<8;x++){
      const c=bits[y]&(128>>x)?237:15;
      data.set([c,c,c,255],4*(1280*(121+y)+1092+x));
    }
    return b;
  };
  const opt={item:'完美投影仪',name:'星神★阿哈',verified:true,row:'front',slot:1,copies:4};
  const run=(copies=4,n=4)=>prepareCurrencyTurn(plan({before:stack(n),loadout:[{...opt,copies}]}));
  for(const i of [1,2,3,4])assert.equal(projectorQuantity(stack(i).slots),i);
  for(const i of [-1,0,1.2,5])assert.throws(()=>run(i));
  assert.throws(()=>run(4,3));
  assert.throws(()=>run(2,5));
  const check=run();
  let t=100;
  for(const n of [4,3,2,1]){
    assert.equal(check(stack(n),++t).mode,'wait');
    const next=check(stack(n),t+=160);
    assert.deepEqual([next.mode,next.quantity,next.count],['candidate',n,4-n]);
    assert.equal(sameLoadoutGesture(stack(n),stack(n-1),next),false);
    assert.equal(check(stack(n),t+=250).mode,'wait');
  }
  assert.equal(check(stack(0),t+=190).mode,'wait');
  const done=check(stack(0),t+=175);
  assert.deepEqual([done.reason,done.count,done.report.remaining],['new-bench',4,0]);
  assert.equal(check(stack(4),t+120),done);
  for(const n of [0,2]){
    const gap=run();gap(stack(4),20);gap(stack(4),180);
    assert.equal(gap(stack(n),920).reason,'projector-quantity-changed');
    assert.equal(gap(stack(3),1130).mode,'review');
  }
  const noChange=run();noChange(stack(4),20);noChange(stack(4),200);
  assert.equal(noChange(stack(4),1600).mode,'wait');
  assert.equal(noChange(stack(4),4800).reason,'projector-check-copy');
  const moved=run();moved(stack(4),20);moved(stack(4),200);
  moved(stack(3,true),360);
  assert.equal(moved(stack(3,true),3800).reason,'projector-check-copy');
  const other=prepareCurrencyTurn(plan({before:stack(4),loadout:[{...opt,name:'翡翠'}]}));
  other(stack(4),20);other(stack(4),200);
  other(stack(3),360);
  assert.equal(other(stack(3),3800).reason,'projector-check-copy');
  const project=()=>{
    const f=run();f(stack(4),10);f(stack(4),170);
    return f;
  };
  const flash=()=>{
    const b=stack(3);
    Object.assign(b.slots,{front:'?+..',deployed:null});
    return b;
  };
  const f=project();
  assert.equal(f(stack(3),880,500).reason,'confirm');
  assert.equal(f(flash(),1732,500).reason,'projecting');
  assert.equal(f(flash(),2578,500).count,0);
  assert.equal(f(stack(3),2760,500).reason,'confirm');
  assert.equal(f(stack(3),2980,500).quantity,3);
  const stale=project();
  assert.equal(stale(flash(),2580,500).mode,'wait');
  assert.equal(stale(flash(),3710,3600).reason,'projector-board-changed');
  for(const change of [b=>b.slots.front='+?..',b=>b.slots.front='??..',b=>b.slots.back='.....+',
    b=>Object.assign(b.slots,{bench:'++.......',benchUsed:2}),b=>b.boardCoins++,b=>b.level.capacity++,
    b=>b.pendingChoice=true,b=>b.rewards.clear=false,b=>b.quickEquip=true,b=>b.shopOpen=true]){
    const v=flash();change(v);
    assert.equal(project()(v,2578,500).reason,'projector-board-changed');
  }
});

test('framed equipment beside an Aha item never changes the special tile into a normal item',()=>{
  const b=board({bag:['a','b'],framed:true});
  const {data}=canvasByBoard.get(b.slots);
  for(let y=223;y<=238;y++)for(let x=1237;x<1253;x++)
    data.set([237,57,138],4*(1280*y+x));
  const item=readLooseGear(b.slots,3,'front',1);
  assert.equal(item.ordinary,false);
  assert.equal(item.redBlade,false);
  assert.throws(()=>prepareCurrencyTurn(plan({before:b,loadout:[{...first,from:3}]})));
});

test('a pending protagonist choice names the blocker before any equipment gesture',()=>{
  assert.throws(()=>prepareCurrencyTurn(plan({before:{...board(),alternate:'protagonist'}})),
    /主角选择.*适配角色.*主角槽/);
});
test('a finished item fills only the verified second or third slot and keeps the existing badges in order',()=>{
  for(const worn of [['b'],['c','a']]){
    const item={...first,equipped:worn.length,item:'痛觉阻断芯片'};
    const initial=()=>board({worn});
    const add=()=>board({bag:['b','c'],worn:[...worn,'a']});
    const run=prepareCurrencyTurn(plan({before:initial(),loadout:[item]}));
    assert.equal(run(initial(),2).mode,'wait');
    const s=run(initial(),130);
    assert.equal(s.kind,'wear');
    assert.equal(s.equipped,worn.length);
    assert.equal(sameLoadoutGesture(initial(),initial(),s),true);
    assert.equal(sameLoadoutGesture(initial(),add(),s),false);
    assert.equal(run(add(),450,300).reason,'confirm');
    assert.equal(run(initial(),601,300).reason,'loadout-receipt');
    assert.equal(run(add(),750,300).reason,'confirm');
    assert.equal(run(add(),951,300).mode,'done');
  }
});

test('a partial row, changed existing piece, full slot, wrong receipt or basic component cannot authorize a top-up',()=>{
  const existing=()=>board({worn:['b']});
  const item={...first,equipped:1,item:'星航履'};
  const make=(before,entry=item)=>prepareCurrencyTurn(plan({before,loadout:[entry]}));
  for(const extra of [{equipped:0},{equipped:2},{equipped:3},{equipped:'1'},{combine:true},{item:'幸运星'}])
    assert.throws(()=>make(existing(),{...item,...extra}));
  assert.throws(()=>make(board({worn:['a','b','c']})));
  const partial=existing();
  const {data}=canvasByBoard.get(partial.slots);
  for(let j=312;j<=334;j++)data.fill(0,4*(494+1280*j),4*(511+1280*j));
  assert.throws(()=>make(partial));
  for(const bad of [
    {bag:['b','c'],worn:['b']},
    {bag:['b','c'],worn:['c','a']},
    {bag:['b','c'],worn:['b','c']},
    {worn:['b','a']},
  ]) {
    const run=make(existing());
    run(existing(),10);
    const step=run(existing(),120);
    assert.equal(step.kind,'wear');
    assert.equal(sameLoadoutGesture(existing(),board({worn:['c']}),step),false);
    for(let t=400;t<=900;t+=250)assert.equal(run(board(bad),t,220).mode,'wait');
    assert.equal(run(board(bad),3970,220).reason,'loadout-missing-receipt');
  }
});
function start(p=plan()){
  const check=prepareCurrencyTurn(p);
  assert.equal(check(board(),1).mode,'wait');
  const move=check(board(),100);
  assert.equal(move.kind,'wear');
  assert.equal(move.source,2);
  assert.equal(sameLoadoutGesture(board(),board(),move),true);
  assert.equal(sameLoadoutGesture(board(),board({changed:true}),move),false);
  return check;
}
test('a reviewed tray compacts after a verified move and waits for both receipts',()=>{
  const check=start();
  assert.equal(check(board({bag:['b','c']}),200).mode,'wait');
  assert.equal(check(after(),300).mode,'wait');
  const move=check(after(),400);
  assert.deepEqual([move.kind,move.from,move.source,move.count],['wear',4,3,1]);
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},move),{at:[1230,232],end:[593,266]});
  const end=()=>board({bag:['b'],badge:'a',other:'c'});
  assert.equal(check(end(),600).mode,'wait');
  assert.equal(check(end(),700).mode,'done');
  assert.equal(check(board(),800).count,2);
});
test('a centred tray proves the next piece when its lower neighbour was just removed',()=>{
  const tray=(bag,badge)=>board({bag,badge,framed:true});
  const initial=()=>{
    const b=tray(['a','b','c']);
    const {data}=canvasByBoard.get(b.slots);
    // Bright top rim of the third tile, outside the second tile's centre.
    for(let y=243;y<=249;y++)for(let x=1210;x<1250;x++)
      data.set([236,225,203],4*(1280*y+x));
    return b;
  };
  const fresh=()=>tray(['a','b'],'c');
  const a=readLooseGear(initial().slots,3,'front',2),b=readLooseGear(fresh().slots,3,'front',2);
  assert.ok(gearDifference(a.item,b.item)>12);
  assert.ok(gearDifference(a.column[1],b.column[1])<=12);
  const make=()=>{
    const check=prepareCurrencyTurn(plan({before:initial(),loadout:[{...first,from:4},{...second,from:3}]}));
    assert.equal(check(initial(),1).mode,'wait');
    assert.equal(check(initial(),100).source,4);
    return check;
  };
  const check=make();
  assert.equal(check(fresh(),300).reason,'confirm');
  const move=check(fresh(),520);
  assert.deepEqual([move.kind,move.source,move.count],['wear',3,1]);
  assert.equal(sameLoadoutGesture(fresh(),fresh(),move),true);
  assert.equal(move.framed,true);
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},move),{at:[1230,216],end:[593,266]});
  assert.equal(sameLoadoutGesture(fresh(),tray(['c','b'],'c'),move),false);
  assert.equal(sameLoadoutGesture(fresh(),board({bag:['a','b'],badge:'c'}),move),false);
  assert.throws(()=>prepareCurrencyTurn(plan({before:initial(),loadout:[{...first,framed:true}]})));
  for(const bad of [tray(['b','a'],'c'),tray(['a','c'],'c'),tray(['a','b','c'],'c'),tray(['a','b'])]){
    const guard=make();
    assert.equal(guard(bad,300).mode,'wait');
    assert.equal(guard(bad,540).mode,'wait');
    assert.equal(guard(bad,3900).reason,'loadout-missing-receipt');
  }
});
test('identical gear must compact the whole tray and change the intended unit twice',()=>{
  const tray=(bag,badge,framed=true)=>board({bag,badge,framed});
  const initial=()=>tray(['a','a','a','b']);
  const fresh=()=>tray(['a','a','b'],'a');
  const startPair=()=>{
    const pair=[first,{...first,from:3,combine:true}];
    const run=prepareCurrencyTurn(plan({before:initial(),loadout:pair}));
    assert.equal(run(initial(),1).mode,'wait');
    assert.equal(run(initial(),101).kind,'wear');
    return run;
  };
  const run=startPair();
  assert.equal(run(fresh(),340).reason,'confirm');
  assert.equal(run(fresh(),540).source,2);
  assert.equal(run(tray(['a','b'],'c'),740).reason,'confirm');
  assert.equal(run(tray(['a','b'],'c'),940).mode,'done');
  for(const bad of [tray(['a','a','b']),tray(['a','a','a','b'],'a'),tray(['a','b'],'a'),
    tray(['a','a','c'],'a'),tray(['a',null,'b'],'a'),tray(['a','a','b'],'a',false)]){
    const check=startPair();
    assert.equal(check(bad,310).mode,'wait');
    assert.equal(check(bad,510).mode,'wait');
    assert.equal(check(bad,4400).reason,'loadout-missing-receipt');
  }
});
test('a lucky die plus two random items needs two matching receipts and returns before battle',()=>{
  const initial=()=>board({framed:'lower',worn:['a']});
  const setup=()=> {
    const run=prepareCurrencyTurn(plan({before:initial(),
      loadout:[{...first,combine:true,combineWith:'幸运星'}]}));
    run(initial(),5);
    assert.equal(run(initial(),150).kind,'wear');
    return run;
  };
  function receipt(x=465,bag=['b','c']){
    const v=board({bag,framed:'lower',worn:['a','b','c']});
    const {data}=canvasByBoard.get(v.slots);
    for(let i=-10;i<=10;i++)for(let j=-10;j<=10;j++){
      const gold=Math.max(Math.abs(i),Math.abs(j))>=9;
      data.set(gold?[238,195,45]:i*i+j*j<49?[33,160,118]:[40,20,30],4*(x+i+1280*(323+j)));
    }
    return v;
  }
  const run=setup();
  assert.equal(run(receipt(),450).reason,'confirm');
  const result=run(receipt(),650);
  assert.equal(result.reason,'new-gear');
  assert.equal(result.count,1);
  assert.deepEqual(result.report.dice,[{name:'花火',row:'front',slot:1}]);
  for(const bad of [receipt(494),receipt(465,['a','b','c']),initial()]){
    const stopped=setup();
    assert.equal(stopped(bad,450).mode,'wait');
    assert.equal(stopped(bad,650).mode,'wait');
    assert.equal(stopped(bad,4600).reason,'loadout-missing-receipt');
  }
});
test('two identical items on a lowered tray use the visible borders for deletion and drag',()=>{
  const tray=(bag,badge,framed='lower')=>board({bag,badge,framed});
  const initial=()=>tray(['a','a']);
  const fresh=()=>tray(['a'],'a');
  const run=prepareCurrencyTurn(plan({before:initial(),loadout:[first]}));
  run(initial(),1);
  const step=run(initial(),130);
  assert.equal(step.lower,true);
  assert.equal(step.framed,true);
  assert.deepEqual(locateCurrencyAction({width:1280,height:720},step).at,[1230,181]);
  assert.equal(sameLoadoutGesture(initial(),tray(['a','a'],undefined,true),step),false);
  assert.equal(sameLoadoutGesture(initial(),initial(),step),true);
  let at=130;
  for(const bad of [initial(),tray(['a','a'],'a'),tray(['b'],'a'),tray(['a']),tray(['a'],'a',true)])
    assert.equal(run(bad,at+=150).reason,'loadout-receipt');
  assert.equal(run(fresh(),at+=150).reason,'confirm');
  assert.equal(run(fresh(),at+=150).mode,'done');
});

test('an insertion in front of a mod reports the shift and never rebinds the reviewed source',()=>{
  const tray=(bag,insert=[])=>{
    const {slots}=board({bag,framed:'lower'});
    const canvas=canvasByBoard.get(slots);
    const patch='5643226889766ab899225887223687222487';
    for(const i of insert)for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const a=16*parseInt(patch[Math.floor(y*6/37)*6+Math.floor(x*6/37)],16);
      canvas.data.set([a,a,a+35],4*((Math.round(181+51.2*i)-18+y)*1280+1212+x));
    }
    return slots;
  };
  const check=bindTrayComparison(tray(['a','b']),[3]),grant=tray(['a','c','b'],[1]);
  assert.equal(check(grant),false);
  assert.deepEqual(check.appended(grant),{from:3,item:'和平手枪',shifted:{first:3,last:3,by:1}});
  assert.equal(check.appended(tray(['b','c','a'],[1])),undefined);
  assert.equal(check.appended(tray(['a','c','b'])),undefined);
  const duplicate=bindTrayComparison(tray(['a','c'],[1]),[3]);
  assert.equal(duplicate.appended(tray(['a','c','c'],[1,2])),undefined);
});

test('one explicitly skipped red offer stays bound until closing the shop to wear',()=>{
  const red=(tone=0)=>{
    const v=board({bag:['a','b'],framed:true});
    delete v.boardCoins;delete v.rewards;
    v.shopOpen=true;
    v.shop={language:'zh',readOnly:true,coins:22,complete:false,offers:[],
      unresolved:['s5'],soldOut:['s1','s2','s3','s4']};
    v.redShelf={readOnly:true,kind:'shop-effect',cards:[{id:'s5'}]};
    const data=new Uint8Array(880*495*4);
    for(let y=42;y<150;y++)for(let x=665;x<770;x++)data.set([180,tone,20],4*(x+880*y));
    bindSkippedOffer(v.slots,{data,scale:1,left:0,top:0,stride:880*4},v.shop);
    return v;
  };
  const input=()=>plan({before:red(),reserve:0,review:{drops:'none',unknownOffersChecked:true},loadout:[first]});
  const run=prepareCurrencyTurn(input());
  assert.equal(run(red(),1).mode,'wait');
  assert.equal(run(red(),200).kind,'hide');
  assert.equal(prepareCurrencyTurn(input())(red(109),1).reason,'changed-skip');
  for(const change of [{review:{drops:'none'}},{before:{...red(),redShelf:undefined}},
    {before:structuredClone(red())},{xpBuys:1},{refresh:{cost:2}},{buy:[{id:'s5',cost:2,name:'花火'}]}])
    assert.throws(()=>prepareCurrencyTurn({...input(),...change}));
});

test('merge glows defer a close receipt without changing the confirmed recipient',()=>{
  const card={id:'s2',name:'星神★阿哈',cost:4};
  function frame(open,bought,changed=false){
    const v=board({bag:['a','b'],framed:'lower',changed});
    v.level.cost=4;
    if(!open)return v;
    if(!bought)Object.assign(v.slots,{bench:'+........',benchUsed:1});
    delete v.boardCoins;delete v.rewards;
    v.shopOpen=true;
    v.shop={readOnly:true,language:'zh',coins:bought?22:26,complete:true,offers:bought?[]:[card],
      soldOut:bought?['s1','s2','s3','s4','s5']:['s1','s3','s4','s5'],unresolved:[]};
    return v;
  }
  for(const duration of ['brief','persistent','wrong-balance']){
    const run=prepareCurrencyTurn(plan({before:frame(true,false),reserve:0,
      buy:[{...card,afterBench:'.........'}],loadout:[{...first,name:card.name}]}));
    assert.equal(run(frame(true,false),10).mode,'wait');
    assert.equal(run(frame(true,false),150).kind,'buy');
    assert.equal(run(frame(true,true),400).mode,'wait');
    assert.equal(run(frame(true,true),600).kind,'hide');
    const flash=frame(false,true,true);
    if(duration==='wrong-balance'){
      flash.boardCoins=21;
      run(flash,900);
      assert.equal(run(flash,1100).reason,'unexpected-close');
      continue;
    }
    assert.equal(run(flash,900).reason,'loadout-star-overlay');
    assert.equal(run(flash,1200).reason,'loadout-star-overlay');
    if(duration==='persistent'){
      run(flash,2800);
      assert.equal(run(flash,2990).reason,'loadout-target-changed');
      continue;
    }
    assert.equal(run(frame(false,true),1600).mode,'wait');
    assert.equal(run(frame(false,true),1800).reason,'confirm');
    assert.equal(run(frame(false,true),2050).kind,'wear');
  }
});

test('a reviewed shop closes, verifies the original item, then wears it without reopening',()=>{
  const tray=(bag=['a','b'],badge,changed=false)=>board({bag,badge,changed,framed:'lower'});
  const closed=()=>({...tray(),level:{readOnly:true,capacity:3,cost:4}});
  const open=()=>{
    const v=closed();
    delete v.boardCoins;delete v.rewards;
    v.shopOpen=true;
    v.shop={readOnly:true,language:'zh',coins:22,complete:true,offers:[],
      soldOut:['s1','s2','s3','s4','s5'],unresolved:[]};
    return v;
  };
  const input=()=>plan({before:open(),loadout:[first],reserve:0});
  const begin=()=>{
    const run=prepareCurrencyTurn(input());
    assert.equal(run(open(),1).mode,'wait');
    assert.equal(run(open(),110).kind,'hide');
    return run;
  };
  const run=begin();
  assert.equal(run(closed(),310).mode,'wait');
  assert.equal(run(closed(),490).reason,'confirm');
  assert.equal(run(closed(),680).kind,'wear');
  const receipt=()=>({...closed(),...tray(['b'],'a'),level:closed().level});
  assert.equal(run(receipt(),820).reason,'confirm');
  const end=run(receipt(),990);
  assert.equal(end.mode,'done');
  assert.equal(end.count,2);
  assert.equal(run(open(),1230),end);
  for(const [v,reason] of [[tray(['b','a']),'loadout-tray-changed'],[tray(['a','b'],undefined,true),'loadout-target-changed']]){
    v.level=closed().level;
    const guard=begin();
    guard(v,320);
    const stopped=guard(v,520);
    assert.equal(stopped.reason,reason);
    assert.equal(stopped.count,1);
    assert.equal(guard(closed(),800),stopped);
  }
  for(const patch of [{refresh:{cost:2}},{box:{}},{search:{}},{collect:true},
    {loadout:[{...first,from:5}]},{loadout:[{...first,verified:false}]},{loadout:[{...first,slot:3}]},
    {loadout:[first,first]},{loadout:[{...first,item:'完美投影仪'}]},{review:{}},{before:structuredClone(open())}])
    assert.throws(()=>prepareCurrencyTurn({...input(),...patch}));
});

test('after closing the shop a verified sale can lead directly to a guarded wear, never a second sale',()=>{
  function make(sold=false,worn=false,changed=false){
    const v=board({bag:worn?['b']:['a','b'],framed:'lower',badge:worn?'a':undefined,changed});
    v.boardCoins=sold?24:22;
    const canvas=canvasByBoard.get(v.slots);
    if(!sold){
      for(let x=-29;x<30;x++)for(let y=-29;y<30;y++)
        canvas.data.set(x<0?[80,17,181]:[177,230,166],4*(1280*(596+y)+292+x));
      v.slots=Object.assign(readCurrencySlots(canvas,false),v.slots,{bench:'+........',benchUsed:1});
      bindCurrencyGearBoard(v.slots,canvas);
    }
    const sale={slot:1,stars:1,refund:2,equipped:0,emptyEquipment:true};
    bindSelectedUnit(sale,canvas);
    return {v,unit:{kind:'currencyUnit',family:'currency',language:'zh',sale}};
  }
  const {v:before,unit}=make();
  const sample=plan({before,reserve:0,sell:[{from:1,name:'流萤',verified:true}],loadout:[first]});
  const start=()=>{
    const run=prepareCurrencyTurn(sample);
    assert.equal(run(before,1).mode,'wait');
    assert.equal(run(before,151).kind,'inspect-sale');
    return run;
  };
  const wrong=start();
  assert.equal(wrong({...unit,sale:{...unit.sale,refund:3}},350).reason,'check-sale');
  for(const [late,network,balance,accept] of [
    [16300,true,24,true],[16300,false,24,false],[16300,true,25,false],[20600,true,24,false]]){
    const run=start();
    assert.equal(run(unit,360).reason,'confirm-sale');
    assert.equal(run(unit,510).kind,'sell');
    const after={...make(true).v,boardCoins:balance};
    const read=at=>run(after,at,700,false,false,network);
    if(!accept){
      assert.equal(read(late).reason,'missing-receipt');
      continue;
    }
    assert.equal(read(late).reason,'confirm');
    assert.equal(read(late+175).reason,'confirm');
    assert.equal(read(late+350).kind,'wear');
  }
  for(const changed of [true,false]){
    const run=start();
    assert.equal(run(unit,360).reason,'confirm-sale');
    assert.equal(run(unit,510).kind,'sell');
    const after=make(true,false,changed).v;
    assert.equal(run(after,710).mode,'wait');
    const next=run(after,900);
    if(changed){
      assert.equal(next.reason,'loadout-target-changed');
      assert.equal(run(before,1200),next);
      continue;
    }
    assert.equal(next.reason,'confirm');
    assert.equal(run(after,1090).kind,'wear');
    assert.equal(run(make(true,true).v,1250).mode,'wait');
    const end=run(make(true,true).v,1430);
    assert.deepEqual([end.mode,end.returned,end.count],['done',2,3]);
    assert.equal(run(before,1590),end);
  }
  for(const patch of [{buy:[]},{collect:true},{sell:[{...sample.sell[0],returnEquipment:1}]},
    {maxXp:1},{refresh:{cost:2}},{before:{...before,quickEquip:true}}])
    assert.throws(()=>prepareCurrencyTurn({...sample,...patch}));
});

test('one shopping decision buys, closes, deploys, wears and reaches battle on the verified recipient',()=>{
  const card={id:'s1',name:'花火',cost:2};
  const make=(phase,wrong=false,grant=false,covered=false)=>{
    const open=phase<2,bench=phase===1 || phase===2,landed=phase>=3;
    const v=board({framed:'lower',bag:grant?['a','b','c']:phase===4?['b']:['a','b'],badge:phase===4?'a':undefined,
      changed:landed && wrong});
    const canvas=canvasByBoard.get(v.slots);
    if(grant===true){
      const p='5643226889766ab899225887223687222487';
      for(let y=0;y<37;y++)for(let x=0;x<37;x++){
        const a=16*parseInt(p[Math.floor(y*6/37)*6+Math.floor(x*6/37)],16);
        canvas.data.set([a,a,a+35],4*((265+y)*1280+1212+x));
      }
    }
    // Use the actual seat geometry. The occupied bench slot must
    // disappear and the same two portrait patches must land on the field.
    for(let dx=-33;dx<=33;dx++)for(let dy=-32;dy<=32;dy++){
      const p=((267+dy)*1280+499+dx)*4;
      if(bench)canvas.data.set(canvas.data.subarray(p,p+4),((604+dy)*1280+292+dx)*4);
      if(!landed)canvas.data.fill(0,p,p+4);
    }
    if(covered)for(let y=235;y<275;y++)for(let x=563;x<624;x++)
      canvas.data.set([250,177,20],4*(1280*y+x));
    v.slots=Object.assign(readCurrencySlots(canvas,false),{front:landed?'++..':'.+..',
      back:'+.....',bench:bench?'+........':'.........',deployed:landed?3:2,benchUsed:bench?1:0});
    bindCurrencyGearBoard(v.slots,canvas,open);
    v.shopOpen=open;
    v.level={readOnly:true,capacity:3,cost:4};
    if(open){
      delete v.boardCoins;delete v.rewards;
      v.shop={readOnly:true,language:'zh',complete:true,coins:phase?22:24,
        offers:phase?[]:[card],soldOut:[...(phase?['s1']:[]),'s2','s3','s4','s5'],unresolved:[]};
    }
    return v;
  };
  const input=()=>plan({before:make(0),reserve:0,review:{node:'ordinary',drops:'collected',
    boxes:'none',equipment:'checked',bench:'checked'},startBattle:true,formationReady:true,
    goalConditionsMet:true,finalNode:false,afterBattle:'collect',buy:[card],loadout:[first],
    deploy:[{from:card.id,name:card.name,row:'front',slot:1}]});
  for(const wrong of [true,false]){
    const run=prepareCurrencyTurn(input());
    let at=0;
    const snap=phase=>run(make(phase,wrong),at+=200);
    for(const [phase,kind] of ['buy','hide','deploy'].entries()){
      assert.equal(snap(phase).mode,'wait');
      assert.equal(snap(phase).kind,kind);
    }
    assert.equal(snap(3).mode,'wait');
    const closed=snap(3);
    if(wrong){
      assert.equal(closed.reason,'loadout-landing-changed');
      assert.equal(closed.count,3);
      assert.equal(snap(4),closed);
      continue;
    }
    assert.equal(closed.reason,'confirm');
    assert.equal(snap(3).kind,'wear');
    assert.equal(snap(4).reason,'confirm');
    const end=snap(4);
    assert.equal(end.mode,'ready');
    assert.equal(end.count,4);
    assert.equal(end.spent,2);
  }
  assert.throws(()=>prepareCurrencyTurn({...input(),loadout:[{...first,name:'灵砂'}]}));
  // The card may already be on the bench after a separate decision.
  // Reuse the closed board and its checked shelf; no opening or buying.
  const {buy,...original}=input();
  const closed={...original,before:make(2),deploy:[{...original.deploy[0],from:1}],
    review:{...original.review,shop:make(1).shop}};
  for(const wrong of [true,false]){
    const run=prepareCurrencyTurn(closed);
    let at=0;
    const step=n=>run(make(n,wrong),at+=200);
    assert.equal(step(2).mode,'wait');
    assert.equal(step(2).kind,'deploy');
    assert.equal(step(3).mode,'wait');
    if(wrong){
      assert.equal(step(3).reason,'loadout-landing-changed');
      continue;
    }
    assert.equal(step(3).reason,'confirm');
    assert.equal(step(3).kind,'wear');
    assert.equal(step(4).mode,'wait');
    const end=step(4);
    assert.deepEqual([end.mode,end.count,end.spent],['ready',2,0]);
  }
  for(const shop of [undefined,{...closed.review.shop,coins:23}])
    assert.throws(()=>prepareCurrencyTurn({...closed,review:{...closed.review,shop}}));
  // The newly deployed character is in slot 1. A team-wide bond animation
  // masks the old recipient in slot 2, even after the new portrait settles.
  for(const permanent of [false,true]){
    const run=prepareCurrencyTurn({...closed,loadout:[{...second,item:first.item,from:2}]});
    const flash=()=>make(3,false,false,true);
    run(make(2),20);
    assert.equal(run(make(2),150).kind,'deploy');
    assert.equal(run(flash(),1350,1200).reason,'loadout-landing-overlay');
    assert.equal(run(flash(),1500,1200).reason,'loadout-landing-overlay');
    const now=permanent?3850:1850;
    const snap=at=>run(permanent?flash():make(3),at,1200);
    assert.equal(snap(now).mode,'wait');
    const result=snap(now+190);
    if(permanent)assert.equal(result.reason,'loadout-target-changed');
    else{
      assert.equal(result.reason,'confirm');
      assert.equal(snap(now+380).kind,'wear');
    }
  }
  for(const timedOut of [true,false]){
    const run=prepareCurrencyTurn(input());
    let at=0;
    for(let phase=0;phase<=2;phase++){
      run(make(phase),at+=200);
      assert.equal(run(make(phase),at+=200).mode,'candidate');
    }
    const snap=(grant,wait=200)=>run(make(3,false,grant),at+=wait);
    snap('animating');
    assert.equal(snap('animating').reason,'loadout-grant');
    assert.equal(snap(true).mode,'wait');
    const end=snap(true,timedOut?1900:300);
    assert.equal(end.mode,'review');
    assert.equal(end.reason,timedOut?'loadout-tray-changed':'new-gear');
    if(!timedOut)assert.deepEqual(end.report,{added:{from:4,item:'和平手枪'},unstarted:1});
    assert.equal(end.count,3);
    assert.equal(snap(false),end);
  }
  for(const permanent of [true,false]){
    const run=prepareCurrencyTurn(input());
    let at=0;
    for(const [phase,kind] of ['buy','hide','deploy'].entries()){
      run(make(phase),at+=200);
      assert.equal(run(make(phase),at+=200).kind,kind);
    }
    const sent=at+400;
    for(const t of [230,540,890])
      assert.equal(run(make(3,true),sent+t,sent).reason,'loadout-landing-overlay');
    const now=sent+(permanent?2500:1050);
    assert.equal(run(make(3,permanent),now,sent).mode,'wait');
    const next=run(make(3,permanent),now+190,sent);
    if(permanent)assert.equal(next.reason,'loadout-landing-changed');
    else {
      assert.equal(next.reason,'confirm');
      assert.equal(run(make(3),now+380,sent).kind,'wear');
    }
  }
});
test('only an explicitly confirmed pair of basic pieces can combine on a new target',()=>{
  const combine={...first,from:3,item:'以太钻头',combine:true};
  const check=start(plan({loadout:[first,combine]}));
  check(after(),300);
  const step=check(after(),400);
  assert.deepEqual([step.kind,step.source,step.combine],['wear',2,true]);
  const end=()=>board({bag:['c'],badge:'b'});
  assert.equal(check(end(),550).mode,'wait');
  assert.equal(check(end(),650).mode,'done');
  for(const patch of [{combine:false},{name:'绯英'},{item:'天基轨道炮'}])
    assert.throws(()=>prepareCurrencyTurn(plan({loadout:[first,{...combine,...patch}]})));
});
test('a reviewed single basic badge can resume a recipe without replaying the first drag',()=>{
  const initial=()=>board({bag:['b','c'],worn:['a']});
  const piece={...first,item:'以太钻头',combine:true,combineWith:'幸运星'};
  const make=(entry=piece,before=initial())=>prepareCurrencyTurn(plan({before,loadout:[entry]}));
  const run=make();
  assert.equal(run(initial(),20).mode,'wait');
  const step=run(initial(),130);
  assert.deepEqual([step.kind,step.source,step.combineWith],['wear',2,'幸运星']);
  assert.equal(sameLoadoutGesture(initial(),initial(),step),true);
  const other=()=>board({bag:['b','c'],worn:['c']});
  assert.equal(sameLoadoutGesture(initial(),other(),step),false);
  const changed=make();
  assert.equal(changed(other(),20).reason,'loadout-target-changed');
  const missing=()=>board({bag:['c'],worn:['a']});
  const two=()=>board({bag:['c'],worn:['a','b']});
  for(const [i,v] of [initial(),missing(),two()].entries())
    assert.equal(run(v,250+100*i).reason,'loadout-receipt');
  const worn=()=>board({bag:['c'],worn:['c']});
  assert.equal(run(worn(),900).reason,'confirm');
  assert.equal(run(worn(),1060).mode,'done');
  for(const patch of [{combine:false},{equipped:1},{combineWith:'胜利之旗'},{item:'胜利之旗'},
    {combineWith:''},{combineWith:undefined}])assert.throws(()=>make({...piece,...patch}));
  for(const v of [board(),board({worn:['a','b']}),board({worn:['a','c','b']})])
    assert.throws(()=>make(piece,v));
  assert.throws(()=>prepareCurrencyTurn(plan({loadout:[first,{...piece,from:3}]})));
});
test('a final transfer can chain into an independently verified battle but never skip its checks',()=>{
  function full(options){
    const view=board(options);
    Object.assign(view.slots,{back:'++....',deployed:4});
    return view;
  }
  const shop={readOnly:true,language:'zh',coins:22,soldOut:['s1','s2','s3','s4','s5'],unresolved:[],offers:[]};
  const review={shop,node:'ordinary',drops:'collected',equipment:'checked',boxes:'none',bench:'checked'};
  const p=plan({before:full(),loadout:[first],review,reserve:0,formationReady:true,goalConditionsMet:true,
    startBattle:true,finalNode:false,afterBattle:'collect'});
  const boss=prepareCurrencyTurn({...p,review:{...review,node:'boss'}});
  assert.equal(boss(full(),1).mode,'wait');
  assert.equal(boss(full(),101).kind,'wear');
  for(const patch of [{review:{...review,shop:{...shop,coins:26}}},{review:{...review,bench:undefined}},
    {before:board()},{finalNode:true},{formationReady:false}])
    assert.throws(()=>prepareCurrencyTurn({...p,...patch}));
  const next=prepareCurrencyTurn(p);
  assert.equal(next(full(),1).mode,'wait');
  assert.equal(next(full(),101).kind,'wear');
  const worn=()=>full({bag:['b','c'],badge:'a'});
  assert.equal(next(worn(),220).mode,'wait');
  let result=next(worn(),360);
  if(result.mode==='wait')result=next(worn(),480);
  assert.deepEqual([result.mode,result.count],['ready',1]);
});
test('no replay on a missing receipt, changed tray, wrong badge, moved unit or unexpected page',()=>{
  for(const v of [board(),board({badge:'a'}),board({bag:['b','c'],badge:'b'})]){
    const check=start();
    assert.equal(check(v,300).mode,'wait');
    assert.equal(check(v,4700).reason,'loadout-missing-receipt');
    assert.equal(check(after(),4800).count,0);
  }
  for(const changed of [{boardCoins:21},{quickEquip:true},{shopOpen:true},{pendingChoice:true},
    {kind:'currencyBox'},{rewards:{readOnly:true,clear:false,drops:[{}]}}])
    assert.equal(start()({...after(),...changed},300).mode,'review');
  assert.equal(start()(board({changed:true}),300).reason,'loadout-target-changed');
  const check=start();
  const wrong=()=>board({bag:['b','b'],badge:'a'});
  check(wrong(),300);
  assert.equal(check(wrong(),400).reason,'loadout-source-changed');
});
test('release flash can cover the target or two adjacent blanks but cannot confirm a transfer',()=>{
  const flash=()=>board({bag:['b','c'],badge:'a',changed:true});
  const blanks=(row='??....')=>{
    const v=after();
    v.slots.back=row;v.slots.deployed=null;
    return v;
  };
  const highlight=()=>{
    const v=blanks();
    Object.assign(v.slots,{bench:'?.?......',benchUsed:null,front:'+?..'});
    return v;
  };
  const fieldOnly=blanks();
  fieldOnly.slots.front='+?..';
  for(const view of [flash(),blanks(),highlight(),fieldOnly]){
    const run=start();
    assert.equal(run(view,300,190).reason,'loadout-animating');
    assert.equal(run(after(),480,190).reason,'confirm');
    assert.equal(run(after(),650,190).kind,'wear');
  }
  const slow=start();
  assert.equal(slow(flash(),310,190).mode,'wait');
  assert.equal(slow(flash(),880,860).reason,'loadout-target-changed');
  const delayed=start();
  assert.equal(delayed(highlight(),300,190).mode,'wait');
  assert.equal(delayed(highlight(),880,860).reason,'loadout-board-changed');
  for(const tweak of [v=>v.slots.bench='?+?......',v=>v.slots.front='??..',
    v=>v.slots.back='??.+..',v=>v.pendingChoice=true,v=>v.boardCoins--,v=>v.quickEquip=true]){
    const v=highlight();
    tweak(v);
    assert.equal(start()(v,300,190).mode,'review');
  }
  for(const view of [blanks('?.?...'),blanks('??+...'),{...blanks(),pendingChoice:true},
    {...blanks(),boardCoins:20},{...blanks(),quickEquip:true}])
    assert.equal(start()(view,300,190).mode,'review');
});
test('a long release obscuring the field gets just one new read with an intact bench',()=>{
  const lit=(front,back)=>{
    const v=after();
    Object.assign(v.slots,{front,back,deployed:null});
    return v;
  };
  for(const v of [lit('?+..','......'),lit('+???','......'),lit('???+','??....')]){
    const next=start();
    assert.equal(next(v,1830,1650).reason,'loadout-animating');
    assert.equal(next(after(),2110,1650).reason,'confirm');
    assert.equal(next(after(),2440,1650).kind,'wear');
  }
  const v=lit('?+..','......'),twice=start();
  assert.equal(twice(v,1830,1650).mode,'wait');
  assert.equal(twice(v,1920,1650).mode,'review');
  assert.equal(start()(v,2210,1650).mode,'review');
  for(const bad of [lit('?.??','??....'),lit('??++','??....'),{...v,boardCoins:24},
    {...v,pendingChoice:true},{...v,slots:{...v.slots,bench:'+........',benchUsed:1}}])
    assert.equal(start()(bad,1830,1650).mode,'review');
});

test('a capture in the first release frame cannot count as an equipment receipt',()=>{
  const obscured=()=>{
    const v=after();
    v.level=undefined;
    Object.assign(v.slots,{back:'...??.',deployed:null});
    return v;
  };
  for(const wide of [false,true]){
    const v=obscured();
    if(wide)Object.assign(v.slots,{front:'?+..',bench:'...??....',benchUsed:null});
    const next=start();
    assert.equal(next(v,1654,1650).reason,'loadout-animating');
    assert.equal(next(after(),2000,1650).reason,'confirm');
    assert.equal(next(after(),2210,1650).kind,'wear');
    const twice=start();
    twice(v,1654,1650);
    assert.equal(twice(v,1690,1650).mode,'review');
    assert.equal(start()(v,1880,1650).mode,'review');
    for(const change of [{boardCoins:24},{pendingChoice:true},{shopOpen:true},
        {slots:{...v.slots,front:'++.+',benchUsed:1,bench:'+........'}}])
      assert.equal(start()({...v,...change},1653,1650).mode,'review');
  }
});

test('a flying item may hide a neighbour or level but never counts as a wear receipt',()=>{
  const dim=()=>{
    const v=after();
    v.slots.front='+?..';v.slots.deployed=null;
    return v;
  };
  for(const v of [dim(),{...after(),level:undefined}]){
    const next=start();
    assert.equal(next(v,250,188).reason,'loadout-animating');
    assert.equal(next(after(),480,188).reason,'confirm');
    assert.equal(next(after(),680,188).kind,'wear');
    const late=start();
    assert.equal(late(v,200,180).mode,'wait');
    assert.equal(late(v,1380,1350).reason,'loadout-board-changed');
  }
  const before=prepareCurrencyTurn(plan());
  assert.equal(before(dim(),1).mode,'review');
  for(const change of [v=>v.slots.front='?+..',v=>v.slots.front='+??.',
    v=>v.slots.front='+?+.',v=>v.level.capacity++,v=>v.boardCoins++,v=>v.pendingChoice=true,
    v=>v.rewards.clear=false,v=>v.shopOpen=true,v=>v.level=undefined]){
    const v=dim();
    change(v);
    assert.equal(start()(v,250,188).reason,'loadout-board-changed');
  }
});

test('a first incomplete read after a confirmed release only buys one fresh check',()=>{
  const dim={...after(),level:undefined};
  const lost=structuredClone(after());
  for(const [view,at] of [[dim,2150],[lost,395]]){
    const next=start();
    assert.equal(next(view,at,200).reason,'loadout-animating');
    assert.equal(next(after(),at+180,200).reason,'confirm');
    assert.equal(next(after(),at+380,200).kind,'wear');
    const repeat=start();
    assert.equal(repeat(view,at,200).mode,'wait');
    assert.equal(repeat(view,at+200,at+180).mode,'review');
    assert.equal(start()(view,at).mode,'review');
    for(const change of [{boardCoins:100},{pendingChoice:true},{shopOpen:true},{quickEquip:true},
        {slots:{...view.slots,bench:'...+.....',benchUsed:1}}])
      assert.equal(start()({...view,...change},at,200).mode,'review');
  }
  assert.equal(start()(lost,852,200).mode,'review');
  assert.equal(start()(dim,2501,200).mode,'review');
  assert.equal(start()({...dim,xpProgress:{}},2150,200).mode,'review');
});
test('a lit row keeps both previous badges and proves the new emblem below the flare',()=>{
  const icon=[...Buffer.from('hqRcf6dZeaRUeq5gdaZSboREjYlAfqxIQIgvXpZVbJVIiXI0oKJYXqlllMWi0ejZcrN2e4U5lpRPOqE7bLR3j8iePKBBiZY4gYxGaJQ9SLFKd8d9XalBjHMwjIxQf281eXU2mKdFink6o34p','base64')];
  const left=Array(108).fill(218),middle=Array(108).fill(37);
  const prior={equipped:2,column:[icon],badges:[null,left,null,middle]};
  const next={equipped:3,contrast:[152,0,166,0,182]};
  const step={source:2,row:'front',slot:1,equipped:2,item:'追击星徽'};
  function receipt({items=[left,middle,icon],glow=true,change={},before=prior}={}){
    const {slots}=board(),{data}=canvasByBoard.get(slots);
    for(const [j,x] of [468,496,523].entries())for(let y=315;y<327;y++)for(let dx=-11;dx<=11;dx++){
      const row=Math.min(5,Math.floor(3+(y-(j===2?316:315)+.5)/3.5));
      const col=Math.min(5,Math.max(0,Math.floor(3+(dx+.5)/3.5)));
      const p=3*(row*6+col);
      data.set(items[j].slice(p,p+3),4*(x+dx+1280*y));
    }
    if(glow)for(let x=460;x<=532;x++)data.set([255,188,74],4*(x+1280*310));
    return matchesFullRowNotice(slots,{...step,...change},before,next);
  }
  assert.equal(receipt(),true);
  for(const patch of [{glow:false},{items:[middle,left,icon]},{items:[left,middle,middle]},
    {change:{item:'连击星徽'}},{change:{equipped:1}},{change:{row:'back'}},
    {before:{...prior,column:[icon,icon.map((n,i)=>i<54?255-n:n)]}}])
    assert.equal(receipt(patch),false);
  for(const item of ['追击星徽','连击星徽','群攻星徽','守护星徽'])
    assert.throws(()=>prepareCurrencyTurn(plan({loadout:[{...first,item}]})));
});
test('a crafted emblem waits through the faction banner and needs two new clear receipts',()=>{
  const order=plan({loadout:[{...first,item:'仙舟舰队星徽'}]});
  const banner=()=>({...after(),rewards:{readOnly:true,clear:false,drops:[]}});
  const run=start(order);
  assert.equal(run(after(),1200,1050).reason,'confirm');
  assert.equal(run(banner(),2300,1050).reason,'loadout-emblem-banner');
  assert.equal(run(after(),3200,1050).reason,'confirm');
  assert.equal(run(after(),3400,1050).reason,'loadout-complete');
  assert.equal(start(order)(banner(),3900,1050).mode,'review');
  assert.equal(start()(banner(),1200,1050).mode,'review');
  for(const change of [{pendingChoice:true},{boardCoins:21},{quickEquip:true},
    {rewards:{readOnly:true,clear:false,drops:[{id:'d1'}]}}])
    assert.equal(start(order)({...banner(),...change},1400,1050).mode,'review');
  assert.throws(()=>prepareCurrencyTurn(plan({loadout:[{...first,item:'红钻'}]})));
});
test('a long drag can hide two occupied bench cards and one empty field square on release',()=>{
  const full=v=>{Object.assign(v.slots,{bench:'++.......',benchUsed:2});return v;};
  const begin=()=>{
    const check=prepareCurrencyTurn(plan({before:full(board())}));
    assert.equal(check(full(board()),1).mode,'wait');
    assert.equal(check(full(board()),100).kind,'wear');
    return check;
  };
  const overlay=()=>{
    const v=after();
    delete v.level;
    Object.assign(v.slots,{bench:'??.......',benchUsed:null,back:'?.....',deployed:null});
    return v;
  };
  const run=begin();
  assert.equal(run(overlay(),2340,2200).reason,'loadout-animating');
  assert.equal(run(full(after()),2550,2200).reason,'confirm');
  assert.equal(run(full(after()),2740,2200).kind,'wear');
  const repeat=begin();
  assert.equal(repeat(overlay(),2340,2200).mode,'wait');
  assert.equal(repeat(overlay(),2450,2200).mode,'review');
  for(const mutate of [v=>v.slots.back='?....+',v=>v.slots.front='?..+',v=>v.slots.bench='??+......',
    v=>v.xpProgress={},v=>v.boardCoins++,v=>v.quickEquip=true]){
    const v=overlay();
    mutate(v);
    assert.equal(begin()(v,2340,2200).mode,'review');
  }
});
test('a first flash masking an occupied neighbour and mixed bench cells never proves wear',()=>{
  const fill=v=>{
    Object.assign(v.slots,{back:'++....',bench:'+...+++..',benchUsed:4,deployed:4});
    return v;
  };
  const begin=()=>{
    const check=prepareCurrencyTurn(plan({before:fill(board())}));
    assert.equal(check(fill(board()),1).mode,'wait');
    assert.equal(check(fill(board()),100).kind,'wear');
    return check;
  };
  const dim=()=>{
    const v=fill(after());
    delete v.level;
    Object.assign(v.slots,{bench:'??..+++..',benchUsed:null,back:'?+....',deployed:null});
    return v;
  };
  const run=begin();
  assert.equal(run(dim(),2250,2150).reason,'loadout-animating');
  assert.equal(run(fill(after()),2440,2150).reason,'confirm');
  assert.equal(run(fill(after()),2610,2150).kind,'wear');
  const again=begin();
  assert.equal(again(dim(),2250,2150).mode,'wait');
  assert.equal(again(dim(),2350,2150).mode,'review');
  assert.equal(begin()(dim(),2560,2150).mode,'review');
  for(const alter of [v=>v.slots.back='?.....',v=>v.slots.front='?+..',v=>v.slots.bench='??..+.+..',
    v=>v.boardCoins--,v=>v.pendingChoice=true,v=>v.xpProgress={},v=>v.shopOpen=true]){
    const v=dim();
    alter(v);
    assert.equal(begin()(v,2250,2150).mode,'review');
  }
});
test('a wide native release flash is discarded without authorizing a second drag',()=>{
  const dim=after();
  Object.assign(dim.slots,{front:'+??.',back:'??....',bench:'...?+?...',deployed:null,benchUsed:null});
  const run=start();
  assert.equal(run(dim,1830,1750).reason,'loadout-animating');
  assert.equal(run(after(),2070,1750).reason,'confirm');
  assert.equal(run(after(),2270,1750).kind,'wear');
  const late=start();
  assert.equal(late(dim,1830,1750).mode,'wait');
  assert.equal(late(dim,2200,2150).mode,'review');
  assert.equal(start()(dim,300,254).mode,'review');
  for(const p of [{shopOpen:true},{boardCoins:13},{pendingChoice:true},{quickEquip:true}])
    assert.equal(start()({...dim,...p},1830,1750).mode,'review');
});
test('a single empty bench seat and level can flash together after a long transfer',()=>{
  const flash=after();
  Object.assign(flash.slots,{bench:'?........',benchUsed:null});
  delete flash.level;
  const run=start();
  assert.equal(run(flash,2940,2760).reason,'loadout-animating');
  assert.equal(run(after(),3300,2760).reason,'confirm');
  assert.equal(run(after(),3510,2760).kind,'wear');
  assert.equal(start()(flash,3300,2760).mode,'review');
  for(const p of [{boardCoins:10},{pendingChoice:true},{quickEquip:true},{shopOpen:true},
      {slots:{...flash.slots,bench:'?+.......'}}])
    assert.equal(start()({...flash,...p},2940,2760).mode,'review');
});
test('a long guarded drag does not consume the icon animation window or permit an unbounded wait',()=>{
  const run=start();
  assert.equal(run(board(),3260,3100).reason,'loadout-receipt');
  assert.equal(run(after(),4100,3100).reason,'confirm');
  assert.equal(run(after(),4400,3100).kind,'wear');
  const stale=start();
  assert.equal(stale(board(),3260,3100).mode,'wait');
  assert.equal(stale(board(),6800,6777).reason,'loadout-missing-receipt');
  assert.equal(start()(after(),7900,7600).reason,'loadout-missing-receipt');
  assert.equal(start()(after(),4200,4600).reason,'loadout-missing-receipt');
});
test('a socket order after a second recipe is reserved for the same verified wearer',()=>{
  const a={...first,name:'银狼LV.999',equipped:1,item:'光能电池'};
  const b={...a,from:3,combine:true,item:'折叠小刀'};
  const mod={...a,from:4,socketEmpty:true,item:'病毒防火墙LV.1',equipped:2};
  const check=(last,second=b)=>checkLoadoutOrders([a,second,last],()=>true);
  assert.doesNotThrow(()=>check(mod));
  for(const bad of [{from:3},{verified:false},{equipped:1},{socketEmpty:false},
      {item:'高周波电锯'},{combine:true},{name:'星期日'}])
    assert.throws(()=>check({...mod,...bad}));
  assert.throws(()=>check(mod,{...b,combine:false}));
  assert.throws(()=>check(mod,{...b,slot:2}));
  assert.throws(()=>checkLoadoutOrders([{...b,combineWith:a.item},mod],()=>true));
});

test('hacker mods need a matching new corner icon twice, not a normal equipment badge',()=>{
  for(const item of ['数据拷贝仪LV.1','数据拷贝仪LV.2','炫酷墨镜LV.1','星核猎手卡带'])for(const lift of [0,8]){
    const mod={...first,item};
    const bag=['b','c'];
    const run=start(plan({loadout:[mod]}));
    const equipped=()=>board({bag,corner:'a',lift});
    const wrong=[board({bag}),board({corner:'a',lift}),after(),board({bag,corner:'c',lift})];
    for(const [i,v] of wrong.entries())assert.equal(run(v,200+150*i).reason,'loadout-receipt');
    assert.equal(run(equipped(),900).reason,'confirm');
    assert.equal(run(equipped(),1100).mode,'done');
    assert.throws(()=>prepareCurrencyTurn(plan({before:board({corner:'a',lift}),loadout:[mod]})));
    assert.throws(()=>prepareCurrencyTurn(plan({before:board({worn:['b']}),loadout:[{...mod,equipped:1}]})));
  }
});
test('a single unchanged normal badge permits an independently verified Silver Wolf socket',()=>{
  const mod={...first,name:'银狼LV.999',item:'数据拷贝仪LV.2',equipped:1,socketEmpty:true};
  const initial=()=>board({framed:true,worn:['b']});
  const filled=(extra={})=>board({framed:true,worn:['b'],bag:['b','c'],corner:'a',...extra});
  const make=(patch={})=>prepareCurrencyTurn(plan({before:initial(),loadout:[{...mod,...patch}]}));
  for(const patch of [{socketEmpty:false},{socketEmpty:undefined},{name:'花火'},{equipped:2},{item:'胜利之旗'}])
    assert.throws(()=>make(patch));
  const run=make();
  assert.equal(run(initial(),10).mode,'wait');
  const next=run(initial(),130);
  assert.equal(next.kind,'wear');
  assert.ok(sameLoadoutGesture(initial(),initial(),next));
  for(const [i,bad] of [{corner:null},{corner:'c'},{worn:['c']},{worn:[]},{worn:['b','c']},{bag:['a','b','c']}].entries())
    assert.equal(run(filled(bad),400+i*160,280).mode,'wait');
  assert.equal(run(filled(),1500,280).reason,'confirm');
  assert.equal(run(filled(),1800,280).mode,'done');
  const raised=make();
  raised(initial(),10);
  assert.equal(raised(initial(),130).kind,'wear');
  for(const [i,change] of [{corner:'c'},{worn:['a']},{bag:['a','b','c']}].entries())
    assert.equal(raised(filled({rim:8,lift:8,...change}),400+i*160,280).mode,'wait');
  assert.equal(raised(filled({rim:8,lift:8}),1040,280).reason,'confirm');
  assert.equal(raised(filled({rim:8,lift:8}),1350,280).mode,'done');
});
test('a counted gold badge and a purple badge still need two distinct rims and the new socket glyph',()=>{
  const mod={...first,name:'银狼LV.999',item:'数据拷贝仪LV.2',equipped:2,socketEmpty:true};
  const initial=(bad=false,installed=false)=>{
    const v=board({framed:true,worn:['b','c'],bag:installed?['b','c']:['a','b','c'],rim:0});
    const {data}=canvasByBoard.get(v.slots);
    for(let x=470;x<480;x++)data.set([15,15,15],4*(333*1280+x));
    for(let x=494;x<=518;x++)data.set([164,63,224],4*(333*1280+x));
    data.set(bad?[164,63,224]:[36,36,36],4*(333*1280+493));
    if(installed)for(let y=224;y<=238;y++)for(let x=466;x<=480;x++)
      data.set(x<473?[85,25,35]:[250,190,200],4*(1280*y+x));
    return v;
  };
  const begin=(bad=false)=>prepareCurrencyTurn(plan({before:initial(bad),loadout:[mod]}));
  assert.throws(()=>begin(true));
  const run=begin();
  assert.equal(run(initial(),10).mode,'wait');
  assert.equal(run(initial(),180).kind,'wear');
  assert.equal(run(initial(false,true),450,310).reason,'confirm');
  assert.equal(run(initial(false,true),680,310).mode,'done');
});
test('only a verified bare LV.999 can group one copy mod with one independent finished item',()=>{
  const gear={...first,name:'银狼LV.999',item:'杀红眼'};
  const mod={...gear,item:'数据拷贝仪LV.1',from:3};
  const check=list=>checkLoadoutOrders(list,()=>true);
  for(const list of [[gear,mod],[mod,gear]]){
    const requested=structuredClone(list);
    assert.deepEqual(check(list),[mod,gear]);
    assert.deepEqual(list,requested);
    // Without the two independently identified icons the plan stops.
    assert.throws(()=>prepareCurrencyTurn(plan({loadout:list})),/核实银狼/);
  }
  for(const list of [[gear,{...mod,from:2}],[gear,{...mod,combine:true}],
    [gear,{...mod,verified:false}],[gear,{...mod,item:'星核猎手卡带'}],
    [{...gear,equipped:1},mod],[{...gear,item:'幸运星'},mod],
    [gear,mod,{...gear,from:4}],[{...gear,name:'花火'},{...mod,name:'花火'}]])
    assert.throws(()=>check(list));
});

test('a locked badge with a counter requires the complete frame before a second recipe',()=>{
  const pair=[{...first,equipped:1},{...first,from:3,item:'折叠小刀',equipped:1,combine:true}];
  function trial(skip){
    const v=board({framed:true,worn:['c']});
    const {data}=canvasByBoard.get(v.slots);
    const fill=(kind,l,r,t,b,rgb)=>{
      if(skip===kind)return;
      for(let i=l;i<=r;i++)for(let j=t;j<=b;j++)data.set(rgb,4*(494+i+(323+j)*1280));
    };
    const violet=[186,85,216],white=[250,250,250];
    fill('top',-11,11,-12,-12,violet);
    fill('gold',-10,8,-11,-10,[232,183,62]);
    fill('base',1,11,9,10,violet);
    fill('shade',4,11,1,8,[121,65,128]);
    fill('lock',4,10,1,8,white);
    fill('counter',-10,-3,1,11,[24,20,23]);
    fill('counter',-8,-6,1,11,white);
    return prepareCurrencyTurn(plan({before:v,loadout:pair}));
  }
  assert.doesNotThrow(()=>trial());
  for(const key of ['top','gold','base','lock','counter'])assert.throws(()=>trial(key),Error,key);
});
test('a second recipe keeps one finished piece and combines only the new pair of materials',()=>{
  const start=()=>board({framed:'lower',worn:['c'],rim:0});
  const next=(old='c',loose='a')=>board({framed:'lower',worn:[old,loose],bag:['b','c'],rim:0});
  const last=(old='c',product='b')=>board({framed:'lower',worn:[old,product],bag:['c'],rim:0});
  const a={...first,equipped:1},b={...a,from:3,item:'折叠小刀',combine:true};
  const make=(loadout=[a,b],before=start())=>prepareCurrencyTurn(plan({before,loadout}));
  for(const bad of [[a],[a,{...b,equipped:0}],[a,{...b,slot:2}],[a,b,{...b,from:4}]])
    assert.throws(()=>make(bad));
  assert.throws(()=>make([a,b],board({framed:'lower',worn:['c']})),/成装边框/);
  const run=make();
  assert.equal(run(start(),100).mode,'wait');
  const one=run(start(),230);
  assert.equal(one.kind,'wear');
  assert.equal(sameLoadoutGesture(start(),start(),one),true);
  assert.equal(run(next(),600,410).reason,'confirm');
  const two=run(next(),850,410);
  assert.equal(two.kind,'wear');
  assert.equal(two.source,2);
  assert.equal(sameLoadoutGesture(next(),next(),two),true);
  assert.equal(sameLoadoutGesture(next(),start(),two),false);
  assert.equal(run(last('a'),1200,1010).mode,'wait');
  assert.equal(run(last('c','a'),1450,1010).mode,'wait');
  assert.equal(run(last(),1750,1010).reason,'confirm');
  assert.equal(run(last(),1950,1010).mode,'done');
});
describe('confirmed component pairs on a single recipient',()=>{
  const cannon='4554986adab778bea6699bd57aa8949a8894877778877989998799';
  const pistol='5643226889766ab899225887223687222487888888889aa99aa999';
  const drill='3332224887632689972569a82378a42244538888888889a99a9999';
  const product='cac8efdb897dcab9a9b9ceaa889bcd979acc667767676988888989';
  // Synthetic 6x6 tiles. Preserve the colour bins at both inset sizes.
  function state({lift=0,left=cannon,right=pistol,bag=true,changed=false,progress=2}={}){
    const tray=bag?[drill,pistol,cannon].slice(0,3-progress):[];
    const v=board({framed:'lower',worn:['a','b'].slice(0,progress),rim:lift,bag:tray.map(()=>'b'),changed});
    const {data}=canvasByBoard.get(v.slots);
    function tile(cx,cy,d,hash){
      const bins=Array.from(hash,k=>parseInt(k,16)),r=Math.ceil(d/2);
      const cell=x=>Math.max(0,Math.min(5,Math.floor(6*((x+.5)/d+.5))));
      for(let x=-r-1;x<=r;x++)for(let y=-r-1;y<=r;y++){
        const a=cell(x),b=cell(y),i=(a>>1)+3*(b>>1);
        const red=(bins[36+i]-8)*25,blue=(bins[45+i]-8)*25;
        const green=16*bins[6*b+a]-(red+blue)/4;
        const rgb=[green+red,green,green+blue].map(z=>Math.max(0,Math.min(255,Math.round(z))));
        data.set(rgb,4*(cx+x+1280*(cy+y)));
      }
    }
    if(progress===1){
      tile(496,323-lift,21,left);
      for(let u=-11;u<=11;u++)data.set([241,215,110],4*(495+u+1280*(333-lift)));
    }
    if(progress===2){
      tile(480,322-lift,18,left);
      tile(509,322-lift,18,right);
    }
    tray.forEach((item,i)=>tile(1230,181+51*i,37,item));
    return v;
  }
  test('an ordinary wrench can only return the single reviewed finished piece once',()=>{
    function make(left=cannon,glyph='3e2020203c260202023e1c',x=1230){
      const v=state({left,progress:1});
      const {data}=canvasByBoard.get(v.slots),rgb=Buffer.from(ordinaryWrenchRGB,'base64');
      for(let y=-19;y<19;y++)for(let u=-19;u<19;u++){
        const cell=z=>Math.max(0,Math.min(5,Math.floor(6*((z+.5)/37+.5))));
        const k=3*(6*cell(y)+cell(u));
        data.set(rgb.subarray(k,k+3),4*(x+u+(125+y)*1280));
      }
      for(const [j,b] of Buffer.from(glyph,'hex').entries())
        for(let i=0;i<8;i++)data.fill(b&(128>>i)?253:10,4*(1245+i+(137+j)*1280),4*(1245+i+(137+j)*1280)+3);
      return v;
    }
    const spec={name:first.name,row:'front',slot:1,item:'拆装扳手',remove:'天基轨道炮',verified:true};
    const create=(before=make(),extra={})=>prepareCurrencyTurn(plan({before,loadout:[spec],...extra}));
    const digits=['001c1c0404040404040400','1c222202060c0810307e00','1c260606060e0602023e1c',
      '000818101026667e7e0600','3e2020203c260202023e1c'];
    digits.forEach((s,i)=>assert.equal(ordinaryWrenchCount(make(cannon,s).slots),i+1));
    const run=create();
    assert.equal(run(make(),1).reason,'confirm');
    const move=run(make(),300);
    assert.equal(move.kind,'wear');
    assert.deepEqual(locateCurrencyAction({width:1280,height:720},move),{at:[1230,125],end:[499,266]});
    assert.ok(sameLoadoutGesture(make(),make(),move));
    assert.ok(!sameLoadoutGesture(make(),make(cannon,digits[1]),move));
    assert.equal(run(make(),450).mode,'review');
    for(const v of [make(cannon,'0000000000000000000000'),make(cannon,digits[0],1076),
        make(product),make(drill),state()])assert.throws(()=>create(v));
    for(const p of [{verified:false},{from:1},{slot:2},{remove:'火力风暴潮'},{remove:undefined}])
      assert.throws(()=>create(make(),{loadout:[{...spec,...p}]}));
    for(const p of [{startBattle:true},{loadout:[spec,first]},{buy:[]}])assert.throws(()=>create(make(),p));
  });
  test('a named basic piece can occupy the second slot beside one known finished piece',()=>{
    const start=()=>state({progress:1});
    const item={...first,from:3,item:'和平手枪',equipped:1};
    const make=(before=start(),patch={})=>prepareCurrencyTurn(plan({before,loadout:[{...item,...patch}]}));
    const issue=()=>{
      const run=make();
      assert.equal(run(start(),2).reason,'confirm');
      const move=run(start(),202);
      assert.equal(move.kind,'wear');
      assert.equal(sameLoadoutGesture(start(),start(),move),true);
      assert.equal(sameLoadoutGesture(start(),state({progress:1,left:drill}),move),false);
      return run;
    };
    for(const bad of [state({progress:1,left:drill}),state({progress:1,bag:false}),state()])
      assert.throws(()=>make(bad));
    for(const patch of [{from:2},{item:'幸运星'},{combine:true},{slot:2}])
      assert.throws(()=>make(start(),patch));
    for(const bad of [state({left:product}),state({right:drill}),state({bag:false,progress:1})]){
      const run=issue();
      run(bad,700,430);
      assert.notEqual(run(bad,950,430).mode,'done');
    }
    const run=issue();
    assert.equal(run(state(),700,430).reason,'confirm');
    assert.equal(run(state(),950,430).mode,'done');
  });
  test('one remaining component can fill a third slot after two identified finished pieces',()=>{
    const start=()=>state({right:product});
    const item={...first,item:'以太钻头',equipped:2};
    const make=(before=start(),extra={})=>prepareCurrencyTurn(plan({before,loadout:[{...item,...extra}]}));
    const run=make();
    assert.equal(run(start(),2).mode,'wait');
    const move=run(start(),200);
    assert.equal(move.kind,'wear');
    assert.equal(move.equipped,2);
    assert.equal(sameLoadoutGesture(start(),start(),move),true);
    for(const bad of [state(),state({left:drill,right:product}),state({right:product,bag:false})])
      assert.throws(()=>make(bad));
    for(const patch of [{from:3},{item:'和平手枪'},{combine:true},{slot:2}])
      assert.throws(()=>make(start(),patch));
  });
  test('one plan equips a finished piece and combines two materials, preserving the balance and recipient',()=>{
    const start=()=>state({progress:0}),one=()=>state({progress:1});
    const last=()=>state({lift:8,bag:false,right:product});
    const list=[{...first,from:4,item:'天基轨道炮'},{...first,from:3,item:'和平手枪',equipped:1},
      {...first,item:'以太钻头',equipped:1,combine:true}];
    const make=(loadout=list,before=start())=>prepareCurrencyTurn(plan({before,loadout}));
    for(const patch of [{item:'幸运星'},{slot:2},{name:'绯英'},{combine:true}])
      assert.throws(()=>make([{...list[0],...patch},...list.slice(1)]));
    assert.throws(()=>make(list,one()));
    function issued(){
      const run=make();
      assert.equal(run(start(),100).reason,'confirm');
      assert.equal(run(start(),260).source,4);
      assert.equal(run(one(),700,510).reason,'confirm');
      assert.equal(run(one(),890,510).source,3);
      assert.equal(run(state(),1390,1150).reason,'confirm');
      assert.equal(run(state(),1550,1150).source,2);
      return run;
    }
    const run=issued();
    assert.equal(run(last(),2090,1780).reason,'confirm');
    assert.equal(run(last(),2290,1780).reason,'loadout-complete');
    assert.equal(issued()({...last(),boardCoins:16},2090,1780).reason,'loadout-board-changed');
  });
  test('resuming a second recipe binds both badges across a hover shift and rejects a different wearer or product',()=>{
    const order={...first,equipped:1,item:'以太钻头',combine:true,combineWith:'和平手枪'};
    const make=(item=order)=>prepareCurrencyTurn(plan({before:state(),loadout:[item]}));
    assert.throws(()=>make({...order,combineWith:'幸运星'}));
    const run=make();
    assert.equal(run(state(),100).reason,'confirm');
    assert.equal(run(state(),230).kind,'wear');
    const received={lift:8,bag:false,right:product};
    let at=450;
    for(const patch of [{left:drill},{right:pistol},{right:drill},{bag:true}]){
      assert.equal(run(state({...received,...patch}),at+=150,410).reason,'loadout-receipt');
    }
    assert.equal(run(state(received),1250,410).reason,'confirm');
    assert.equal(run(state(received),1500,410).reason,'loadout-complete');
    const wrong=make();
    wrong(state(),100);
    wrong(state(),230);
    assert.equal(wrong(state({...received,changed:true}),1150,410).reason,'loadout-target-changed');
  });
});
test('the orange Elation cassette requires its artwork, an empty socket and the reviewed Silver Wolf',()=>{
  const tile='a7bc86b66c78a7a859c75ebada9c75fbad74d74ebad98d97ecbc63c53e86e76e97e97b63a42c53b52c53d85eb9859a78a77c85ecbea7';
  const sample=(swap=false)=>{
    const v=board({framed:'lower',worn:['a','b','c']}),{data}=canvasByBoard.get(v.slots);
    for(let y=0;y<37;y++)for(let x=0;x<37;x++){
      const i=3*(6*Math.floor(6*y/37)+Math.floor(6*x/37));
      const rgb=[0,1,2].map(k=>17*parseInt(tile[i+k],16));
      data.set(swap?rgb.reverse():rgb,4*((162+y)*1280+1211+x));
    }
    return v;
  };
  const mod={...first,name:'银狼LV.999',item:'欢愉卡带+',equipped:3,socketEmpty:true};
  const check=(patch={},before=sample())=>prepareCurrencyTurn(plan({before,loadout:[{...mod,...patch}]}));
  const run=check();
  assert.equal(run(sample(),100).mode,'wait');
  const step=run(sample(),250);
  assert.equal(step.kind,'wear');
  assert.equal(sameLoadoutGesture(sample(),sample(),step),true);
  assert.equal(sameLoadoutGesture(sample(),sample(true),step),false);
  for(const patch of [{name:'真珠'},{socketEmpty:undefined},{item:'星核猎手卡带+'},{from:3},{equipped:2}])
    assert.throws(()=>check(patch));
  assert.throws(()=>check({},sample(true)));
});
test('three equipped pieces leave only the verified Silver Wolf socket available',()=>{
  const mod={...first,name:'银狼LV.999',item:'数据拷贝仪LV.3',equipped:3,socketEmpty:true};
  const values={framed:'lower',worn:['a','b','c']};
  const begin=(patch={})=>prepareCurrencyTurn(plan({before:board(values),loadout:[{...mod,...patch}]}));
  for(const bad of [{socketEmpty:undefined},{equipped:2},{item:'武器大师'},{name:'花火'},
    {item:'炫酷墨镜LV.3'}])assert.throws(()=>begin(bad));
  const run=begin();
  assert.equal(run(board(values),22).mode,'wait');
  assert.equal(run(board(values),142).kind,'wear');
  const after=extra=>board({...values,corner:'a',bag:['b','c'],...extra});
  assert.equal(run(after({worn:['a','c','b']}),515,330).mode,'wait');
  assert.equal(run(after(),740,330).reason,'confirm');
  assert.equal(run(after(),965,330).mode,'done');
});
test('a partially faded lower gold edge needs two full, separate upper rims',()=>{
  const check=(lower,top,joined=false)=>{
    const v=board({framed:true,rim:0,worn:['b','c']});
    const {data}=canvasByBoard.get(v.slots);
    const gold=[241,215,110];
    for(let k=0;k<21;k++){
      data.set(k<lower?gold:[22,18,75],4*(498+k+1280*333));
      data.set(k<top?gold:[22,18,75],4*(498+k+1280*311));
      data.set(gold,4*(470+k+1280*311));
    }
    if(joined)for(const x of [493,494])data.set(gold,4*(x+1280*311));
    const read=readLooseGear(v.slots,2,'front',1);
    assert.equal(read.equipped,2);
    return read.pair?.length;
  };
  assert.equal(check(17,21),2);
  assert.equal(check(14,21),undefined);
  assert.equal(check(17,18),undefined);
  assert.equal(check(17,21,true),undefined);
});

test('a reviewed empty mod socket is independent of the two intact equipment icons',()=>{
  for(const item of ['数据拷贝仪LV.3','星核猎手卡带+']){
    const mod={...first,name:'银狼LV.999',item,equipped:2,socketEmpty:true};
    const initial=()=>board({framed:true,rim:0,worn:['b','c']});
    const filled=(extra={})=>board({framed:true,rim:8,worn:['b','c'],bag:['b','c'],corner:'a',lift:8,...extra});
    const make=(patch={})=>prepareCurrencyTurn(plan({before:initial(),loadout:[{...mod,...patch}]}));
    for(const patch of [{socketEmpty:false},{name:'花火'},{equipped:1},{item:'胜利之旗'}])assert.throws(()=>make(patch));
    const run=make();
    assert.equal(run(initial(),10).mode,'wait');
    const next=run(initial(),130);
    assert.equal(next.kind,'wear');
    assert.ok(sameLoadoutGesture(initial(),initial(),next));
    for(const [n,change] of [{corner:null},{corner:'c'},{worn:['c','b']},{bag:['a','b','c']},{rim:undefined}].entries())
      assert.equal(run(filled(change),400+n*180,280).mode,'wait');
    assert.equal(run(filled(),1500,280).reason,'confirm');
    assert.equal(run(filled(),1800,280).mode,'done');
  }
});

test('a new item in the last slot after a confirmed mod returns the inventory before any battle',()=>{
  const mod={...first,from:4,name:'银狼LV.999',item:'星核猎手卡带+',equipped:2,socketEmpty:true};
  const initial=()=>board({framed:true,rim:0,worn:['b','c'],bag:['b','c','a']});
  const next=(extra={})=>board({framed:true,rim:8,worn:['b','c'],corner:'a',lift:8,bag:['b','c','b'],...extra});
  const start=()=>{
    const run=prepareCurrencyTurn(plan({before:initial(),loadout:[mod,{...second,from:2}]}));
    run(initial(),20);
    assert.equal(run(initial(),160).kind,'wear');
    return run;
  };
  const run=start();
  assert.equal(run(next(),410,290).reason,'confirm');
  const r=run(next(),610,290);
  assert.deepEqual([r.mode,r.reason,r.report.settled,r.count],['review','new-gear',mod.item,1]);
  assert.equal(run(initial(),880).reason,'new-gear');
  for(const change of [{corner:null},{bag:['b','c','a']},{bag:['c','c','b']},{worn:['b','a']}]){
    const guarded=start();
    guarded(next(change),410,290);
    assert.equal(guarded(next(change),680,290).mode,'wait');
  }
});
test('reviewed standard recipe outputs can go on an empty unit and can never be combined again',()=>{
  for(const item of ['武器大师','胜利之旗','很硬的甲','碎星斩舰刀','高周波电锯']){
    const gear={...first,item};
    const run=start(plan({loadout:[gear]}));
    run(after(),300);
    assert.equal(run(after(),500).mode,'done');
    assert.throws(()=>prepareCurrencyTurn(plan({loadout:[gear,{...first,from:3,combine:true}]})));
    assert.throws(()=>prepareCurrencyTurn(plan({loadout:[first,{...gear,from:3,combine:true}]})));
  }
});
test('no gestures from a copied board, unreviewed item, ambiguous target, other plan or Aha slot',()=>{
  const p=plan();
  for(const patch of [{before:structuredClone(p.before)},{before:board({badge:'b'})},
    {review:{}},{version:'4.7'},{runMode:'overclock'},{startBattle:true},{collect:true},
    {deploy:[{}]},{xpBuys:1},{buy:[]},{loadout:[]},{loadout:[first,first]},
    ...[{from:1},{from:7},{x:1},{combine:true},{slot:3},{item:'?'},{name:'?'},{verified:false}]
      .map(x=>({loadout:[{...first,...x}]}))]){
    assert.throws(()=>createCurrencyPreparation({...p,...patch}));
    assert.throws(()=>prepareCurrencyTurn({...p,...patch}));
  }
});

test('red backgrounds require a verified saw with silver blade, never just the red corner',()=>{
  const saw={...first,item:'高周波电锯'};
  function patch({blade=true,tag=false}={}){
    const b=board(),{data}=canvasByBoard.get(b.slots);
    for(let i=-20;i<=20;i++)for(let j=-20;j<=20;j++){
      const corner=i>=7 && j>=8,red=[211,30,44],dim=[93,20,30];
      const rgb=tag && corner ? red : blade && Math.abs(i+j)<=10 ? [166,172,183] :
        corner && i<18 && j<18 || !corner && i+j<-10 ? red : dim;
      data.set(rgb,4*(1230+i+1280*(181+j)));
    }
    return b;
  }
  const p=before=>plan({before,loadout:[saw]});
  const check=prepareCurrencyTurn(p(patch()));
  assert.equal(check(patch(),1).mode,'wait');
  const step=check(patch(),100);
  assert.equal(step.kind,'wear');
  assert.equal(sameLoadoutGesture(patch(),patch(),step),true);
  assert.equal(sameLoadoutGesture(patch(),patch({tag:true}),step),false);
  assert.throws(()=>prepareCurrencyTurn(p(patch({tag:true}))));
  assert.throws(()=>prepareCurrencyTurn(p(patch({blade:false}))));
  assert.throws(()=>prepareCurrencyTurn({...p(patch()),loadout:[first]}));
});
