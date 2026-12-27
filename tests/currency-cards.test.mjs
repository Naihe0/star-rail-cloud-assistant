import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { possibleCurrencyCards, currencyCardTitles, matchCurrencyCards,
  openCurrencyCardReader } from '../native/currency-cards.mjs';

const slot=(x,s,y=319)=>({x,s,y});
const heading=[slot(575,'请选择投资策略',58)];
const catalog=['幻月游戏星徽','买断制','精密拆装·金'].map(name=>({kind:'investment',name,effect:'说明'+name,
  fields:{ignored:true},source:'private',unlocked:true}));
const row=[slot(289,catalog[0].name),slot(613,'买断制'),slot(920,'精密拆装•金')];

test('currency card gate rejects other dimensions and never treats color alone as a choice',async()=>{
  const image={width:1280,height:720,data:new Uint8ClampedArray(1280*720*4)};
  assert.equal(possibleCurrencyCards(image),false);
  for(let y=46;y<95;y++)for(let x=390;x<900;x++){
    image.data.set(x>600&&x<715?[210,210,210,255]:[50,58,212,255],4*(1280*y+x));
  }
  assert.equal(possibleCurrencyCards(image),true);
  assert.equal(possibleCurrencyCards({...image,width:1278}),false);
  assert.equal(possibleCurrencyCards({...image,data:[]}),false);
  assert.equal(currencyCardTitles([slot(575,'请选择投资策',58)]),undefined);
  assert.equal(currencyCardTitles([slot(575,'请选择投资策略',119)]),undefined);
  assert.equal(currencyCardTitles([...heading,slot(603,'投资环境',58)]),undefined);
  assert.equal(await matchCurrencyCards([slot(572,'遭遇节点',58)],catalog,()=>assert.fail()),undefined);
});

test('a full card row is read once in visual order, with display facts only',async()=>{
  let n=0;
  const out=await matchCurrencyCards(heading,catalog,async(...a)=>{
    assert.deepEqual(a,[319,6,2]);
    n++;
    return [...row].reverse();
  });
  assert.equal(n,1);
  assert.deepEqual(out,{kind:'investment',readOnly:true,cards:catalog.map(({name,effect})=>({name,effect}))});
  assert.deepEqual(catalog[0].fields,{ignored:true});
});

test('preserve unknown slots, discard conflicts and never retrieve another category',async()=>{
  const entries=[...catalog,{kind:'plot-armor',name:'光环',effect:'A'}];
  let n=0;
  const out=await matchCurrencyCards(heading,entries,async()=>{
    n++;
    return [row[0],slot(633,'光环'),n===1?row[2]:slot(953,'买断制'),slot(630,'买断制',353)];
  });
  assert.equal(n,3);
  assert.deepEqual(out.cards.map(c=>c?.name),[catalog[0].name,undefined,undefined]);
  assert.deepEqual(out.reviewSlots,[2,3]);
  const collision=[...catalog,{kind:'investment',name:'精密拆装.金'}];
  const ambiguous=await matchCurrencyCards(heading,collision,async()=>row);
  assert.equal(ambiguous.cards[2],null);
});

test('a fully unseen row still flags visible slots without storing or repeating raw OCR',async()=>{
  const unknown=[slot(290,'未收录甲'),slot(970,'未收录乙')];
  const all=await matchCurrencyCards(heading,[],async y=>y===319?unknown:[]);
  assert.deepEqual(all,{kind:'investment',readOnly:true,cards:[null,null,null],reviewSlots:[1,3]});
  assert.equal(await matchCurrencyCards(heading,[],async()=>[]),undefined);
  assert.equal(await matchCurrencyCards(heading,[],async()=>[slot(640,'…')]),undefined);
  for(const value of ['0/12','143','95%']){
    const covered=await matchCurrencyCards([slot(544,'选择一个角色获得主角光环',52)],[],
      async y=>[slot(266,'未知光环',y),slot(1030,value,y)]);
    assert.deepEqual(covered.reviewSlots,[1]);
  }
  const entries=[catalog[0],{kind:'investment',name:'买断制'}];
  const partial=await matchCurrencyCards(heading,entries,async()=>row);
  assert.deepEqual(partial.reviewSlots,[2,3]);
  assert.deepEqual(partial.cards[1],{name:'买断制'});
  assert.equal(partial.cards[2],null);
});

test('tall, shifted and standard cards cannot merge across rows',async()=>{
  const heights=[];
  const hit=await matchCurrencyCards(heading,catalog,async y=>{
    heights.push(y);
    return y===372?row.map(c=>({...c,y})):[];
  });
  assert.deepEqual(heights,[319,372]);
  assert.equal(hit.cards.length,3);
  const partial=await matchCurrencyCards(heading,catalog,async y=>{
    assert.equal(y,319);
    return [row[0]];
  });
  assert.deepEqual(partial.cards.slice(1),[null,null]);
  const shifted=await matchCurrencyCards([slot(576,'请选择投资策略',78)],catalog,async y=>{
    assert.equal(y,334);
    return row.map(c=>({...c,y}));
  });
  assert.equal(shifted.cards.length,3);
});

test('the two plot choices are independent of compatibility and environment choices',async()=>{
  const entries=['plot-armor','investment-environment'].map(kind=>({kind,name:'同名',effect:kind}));
  const armor=await matchCurrencyCards([slot(544,'选择一个角色获得主角光环',52)],entries,
    async y=>[slot(250,'同名',y),slot(639,'同名',y)]);
  assert.deepEqual(armor.cards,[{name:'同名',effect:'plot-armor'},null]);
  const env=await matchCurrencyCards([slot(603,'投资环境',58)],entries,async y=>[slot(627,'同名',y)]);
  assert.deepEqual(env.cards,[null,{name:'同名',effect:'investment-environment'},null]);
});

test('title helper is opt-in, versioned, and has no screen capture, write or control path',async()=>{
  for(const opts of [{},{version:'4.7'},{version:'4.8',runMode:'other',season:'Voyage Into the Canvas'}]){
    const reader=openCurrencyCardReader({...opts,index:()=>assert.fail()});
    assert.equal(reader.status,'unavailable');
    assert.equal(await reader.read(Buffer.alloc(8)),undefined);
    reader.close();
    assert.equal(reader.status,'closed');
  }
  const source=await readFile(new URL('../native/windows/CurrencyCards.ps1',import.meta.url),'utf8');
  assert.match(source,/InMemoryRandomAccessStream/);
  assert.match(source,/PixelWidth -ne 1280/);
  assert.doesNotMatch(source,/Add-Type\s+-TypeDefinition|GetFileFromPath|ScreenCapture|WriteAll|SendInput|Start-Process|Invoke-Expression|WebRequest|Set-Content/i);
});
