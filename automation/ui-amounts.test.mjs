import assert from 'node:assert/strict';
import { test } from 'node:test';
import { amountHints } from './ui-amounts.mjs';

// Deliberately low resolution synthetic lettering independent of screenshots.
const strokes={
  '0':['035530','252252','250052','250052','250052','250052','155551','023320'],
  '1':['013420','034520','002420','001420','001420','001420','001420','000210'],
  '2':['034430','142251','010151','001441','003410','034200','155441','133331'],
  '3':['134431','132351','001341','002541','001341','110152','144441','024320'],
  '4':['001310','003300','014210','033231','142241','254453','122342','000120'],
  '6':['001310','003300','014200','035431','143242','241042','144341','013320'],
  '/':['000341','001430','001520','003410','014300','015200','035100','023000'],
  '×':['000000','000000','011121','024431','014520','023331','011110','000000'],
};
const width=1760,height=990,scale=2;
function mock(){
  const image={width,height,data:new Uint8Array(width*height*4)};
  const objects=[];
  function pixel(x,y,v){
    if(x>=0&&y>=0&&x<width&&y<height)image.data.set([v,v,v,255],(y*width+x)*4);
  }
  function label(kind,l,t,w,h){
    const price=kind==='power_quote';
    const x0=kind==='reserve_counter'?l+w:l;
    objects.push({kind,box:[l*2/width,t*2/height,(l+w)*2/width,(t+h)*2/height]});
    if(price)for(let y=2*t;y<2*(t+h);y++)for(let x=l*2;x<(l+w)*2;x++)pixel(x,y,251);
    return (letter,x)=>{
      const left=Math.round(2*(x0+x)-6);
      for(let y=0;y<16;y++)for(let dx=0;dx<12;dx++){
        const value=Number(strokes[letter][y>>1][dx>>1])*39;
        pixel(left+dx,2*t+h-8+y,price?251-value:value);
      }
    };
  }
  return {image,objects,label,read:()=>amountHints(image,objects,scale)};
}

test('small-font counters read a real separator and preserve zero, with no implicit cap',()=>{
  const f=mock();
  const reserve=f.label('reserve_counter',630,16,70,22);
  for(const [i,ch] of [...'1234'].entries())reserve(ch,-32+i*6);
  const power=f.label('power_counter',710,16,92,22);
  power('0',26.5);
  for(const [i,ch] of [...'240'].entries())power(ch,39.25+i*6);
  assert.equal(f.read().power,undefined);
  power('/',33);
  const hints=f.read();
  assert.equal(hints.readOnly,true);
  assert.equal(hints.power?.value,0);
  assert.equal(hints.power?.capacity,240);
  assert.equal(hints.reserve?.value,1234);
});

test('a price needs a multiplication mark, clear digits and a single region',()=>{
  const f=mock();
  const price=f.label('power_quote',610,434,58,28);
  for(const [i,ch] of [...'160'].entries())price(ch,36+i*6);
  assert.equal(f.read().quote,undefined);
  price('×',29);
  assert.equal(f.read().quote?.value,160);
  assert.equal(f.read().runs,undefined);
  f.objects.push(f.objects[0]);
  assert.equal(f.read().quote,undefined);
});
