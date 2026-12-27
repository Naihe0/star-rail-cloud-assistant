// Read-only 4.8 shop observations. A red card can be an item or an effect.
// Never add these hints to shop.offers, resolve a slot or authorize a click.
// The masks retain only the bright strokes on the two strips, no artwork.
import { Buffer } from 'node:buffer';

const decode=rows=>rows.map(([key,data])=>[key,Buffer.from(data,'base64')]);
const observed=new WeakMap();
// An archived JSON view, user-supplied text or an OCR guess cannot add a
// new source to the observation journal. Only fixed-vocabulary matches.
export const witnessedRedShelf=shop=>observed.get(shop);
const labels=decode([
  ['开幕叠甲','AAAAAAAAAAAAAAAAAAAaHwAAAEh8fJQAACDw8dMDAMDP508JAAASPz89AAAA/HwQAAAQQPFBAAAAAAAAAAAAAAAAAAAA'],
  ['幸运连环','AAAAAAAAAAAAAAAAAAQcCAAAAHwE/GQAAPjjw5AAAIBCYe8HAAAfFRktAAD8tCQsAABA+PuLAAAAAAAAAAAAAAAAAAAA'],
  ['阿哈亮相','AAAAAAAAAAAAAAAAAAAIBAEAAM5efJwAANjq89EDAOCvgMcJAIC+vqA9AAC+niiUAAAIw5PTAwAAAAAAAAAAAAAAAAAA'],
  ['优秀新人','AAAAAAAAAAAAAAAAAAEcIwAAADQQLBAAAPDjsEAAAGBDzA4DAAANjw8KAAC0SD5MAAAwk1kIAgAAAAAAAAAAAAAAAAAA'],
  ['幸运星','AAAAAAAAAAAAAAAAAAAAHwAAAHwERAAAAPjjEwEAAIBAQQEAAAAfFR8AAAAwtHwAAABA+PMBAAAAAAAAAAAAAAAAAAAA'],
  ['阿哈·冶金炉','AAAAAAAAAAAAAAAAAAAIABAAAM5GQKHRA9hiw+/vAeAAAAAEPYAunnx8FACOjiBQMQAIw6PPrwAAAAAAAAAAAAAAAAAA'],
  ['光能电池','AAAAAAAAAAAAAAAAAAABAAAAAFR8fCwAAECAQuADAODPxccKAAACLxU6AACkPJAIAACYw8PKAwAAAAAAAAAAAAAAAAAA'],
  ['以太钻头','AAAAAAAAAAAAAAAAAAAECAAAABAQ7ggAAADwmRAAAAAEQYYCAAASigc/AABkTBQwAABAWvIzAgAAAAAAAAAAAAAAAAAA'],
  ['敲敲打打','////////AwAAAAAAAAAAAAAAAAAAAAAAAPy86NsDAHDz9vIGAMDPn4gRAAB/XyZOAAD+/I0cAQD48yNiBABgX9+MHQAA'],
  ['敲敲打打','AAAAAAAAAAAAAAAAAAMCAQEAAMzMTEwAAHBxEREBAMDOysQEAAC/v5ERAABcXEREAADg65ORAQAAAAAAAAAAAAAAAAAA'],
  ['难度削减','AAAAAAAAAAAAAAAAABQEAhAAAPz83P4AAHj58/MBAMCvZ88MAAC9n70fAABeer76AADo+0uSAgAAAAAAAAAAAAAAAAAA'],
  ['阿哈·拆装扳手','AAAAAAAAAAAAAAAAAAAAAAAAAHwSNB6cBxCwOEgOCMBAwIdwMQAGr4xv8wMEB0gTCQCA4RiQXgQAAAAAAAAAAAAAAAAA'],
  ['阿哈·简易武装箱','AAAAAAAAAAAAAAAAAAAAAAAAADyExgGAAgAoAgdZAgAAABTAOACCw/kE5wAAAKJ4lgIAAAAAAAAAAAAAAAAAAAAAAAAA'],
  ['简单午夜魔术','AAAAAAAAAAAAAAAAAAAAAAAAAH4+vp8PB/CpJBQ+HoClwnD5MICfD+Pn4wF+fghNTwmAISBMfwQAAAAAAAAAAAAAAAAA'],
  ['惊喜午夜魔术','AAAAAAAAAAAAAAAAAAAAAAAAAHwevp8PB/j5JBQ+HiDkw3D5MACdD+Pn4wFsPghNTwnQ+CBMfwQAAAAAAAAAAAAAAAAA'],
  ['惊喜午夜魔术','AAAAAAAAAAAAAAAAAAAAAAAAAHw+vp8PBfj5BBQ+P2Dkw3D5MACdz+/n4wFsPgxNTwnQ+CBMfwQAAAAAAAAAAAAAAAAA'],
  ['新人报到','AAAAAAAAAAAAAAAAACMEHQAAACwQnqwAALBAUNECAMAOw88KAIAPCg0vAAA+RFSIAABQCNp6AgAAAAAAAAAAAAAAAAAA'],
  ['新人报到','AAAAAAAAAAAAAAAAACEAHAAAADwQnKwAALBAUNECAMAOw88LAIAPCg0vAAA+TFSIAABYCNp6AgAAAAAAAAAAAAAAAAAA'],
  ['生命之花','AAAAAAAAAAAAAAAAAAAMBAoAADxMfPwAAFD4AwEAAAABBkIGAAAMLoYNAAAAmAQcAAD4k+GTAwAAAAAAAAAAAAAAAAAA'],
  ['量产型装甲','AAAAAAAAAAAAAAAAAB8EAAAAAHz8FGiUAPAh8LBRA8DHTwBBCQAfAAAePQB8AHxsEADwCfBjQwAAAAAAAAAAAAAAAAAA'],
  ['轮滑鞋','AAAAAAAAAAAAAAAAAAkcAAAAAG4c/gAAAFDiMwEAAODF6A8AAAAJlhsAAAAeUEwAAACAC9EDAAAAAAAAAAAAAAAAAAAA'],
  ['和平手枪','AAAAAAAAAAAAAAAAAAIAEAgAAOQQFGQAAHhSwXACAEAIAcEPAACnP78VAACkEBAEAACAQ0BAAgAAAAAAAAAAAAAAAAAA'],
  ['垄断亮相','AAAAAAAAAAAAAAAAABoABAEAAPw+fJwAAPCr8NEDAMDvjscJAACEr6A9AAAQKiiUAAD4e5LTAwAAAAAAAAAAAAAAAAAA'],
  ['完美投影','AAAAAAAAAAAAAAAAAAQABAcAAP78VH4AAPDxQfAAAADA7+8FAAA/BAoPAAAoOKScAACQs5u7AQAAAAAAAAAAAAAAAAAA'],
  ['开幕放大','AAAAAAAAAAAAAAAAAAAbCQQAAGx8/hAAACDx0fIDAODPxwcBAAATPxoOAABE/mpIAAAQUXkaAgAAAAAAAAAAAAAAAAAA'],
  ['明星汇演','AAAAAAAAAAAAAAAAAAAfPAgAAL58HIwAAOgTCcgBAOBJgYAPAIA+HwI/AACefBT8AABA+8trAwAAAAAAAAAAAAAAAAAA'],
  ['教练热身？！','AAAAAAAAAAAAAAAAAAAAAAAAAHx6H5+DAHh8KHwIAuCns/MRCICLzekHAABueAAegABwcJQ2AAAAAAAAAAAAAAAAAAAA'],
  ['浅浅小憩','AAAAAAAAAAAAAAAAABwEABsAAPT0ELwAAEhIUPEDAIDPT+EPAAAYmKQ/AAA0NJLcAACou2PoAwAAAAAAAAAAAAAAAAAA'],
  ['火与钢','AAAAAAAAAAAAAAAAAAQAPAAAABD8ngAAAFAR+AMAAADDTwsAAAAOoD8AAABI/NQAAAAYAnECAAAAAAAAAAAAAAAAAAAA'],
  ['阿哈·特权赋予卡','AAAAAAAAAAAAAAAAAAAAAAAAADwEAAAcAAAongExCAAA4ILmewCC4ksagAAAAID5AAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
]);
const prices=decode([
  [0,'AAAAAAA4ANgAEAEgA0AEgA0ADgAAAAAA'],
  [3,'AAAAAAA4AEAAAACAAQAAAAgADgAAAAAA'],
  [5,'AAAAAAB8ABgAMADgAwAGAAwADgAAAAAA'],
  [3,'AAAAAAA4ANAAgAGAAQAGAAwADgAAAAAA'],
  [3,'AAAAAAA4ANAAgAGAAQAGAAwAHgAAAAAA'],
  [7,'AAAAAAB8ANgAgACAAQABAAIABgAAAAAA'],
  [4,'AAAAAAAgACAAQABAAYACgA8AGAAAAAAA'],
  [4,'AAAAAAAwACAAYABAAYAGgA8AGAAAAAAA'],
  [4,'AAAAAAAAACAAQABAAIACgA8ACAAAAAAA'],
  [0,'//8BAAAAAAAAwAOADAAZADIAZADIAPAA'],
  [0,'AAAAAAA4ANgAsAFgA8AGgA0ADgAAAAAA'],
  [0,'AAAAAAA4AAgAEAEgAkAEgAAADgAAAAAA'],
  [1,'AAAAAAAwAGAAgAAAAQACAAQACAAAAAAA'],
  [30,'AAAAAMA5QNoANAFuAtAEoA14HgAAAAAA'],
  [6,'AAAAAAAwACAAYADAAcAGgAkAHgAAAAAA'],
  [10,'AAAAAMA4gNkAsgFkA8gGkA0gDgAAAAAA'],
  [2,'AAAAAAA4ANgAgAEAAQABAAEAHwAAAAAA'],
  [12,'AAAAAMA4gNkAggEEAQgBEAEgHwAAAAAA'],
]);

function nearest(bits,bank,limit) {
  let best=1,next=1,hit;
  for(const [key,mask] of bank){
    let delta=0,ink=0;
    for(let i=0;i<bits.length;i++){
      for(let n=bits[i]^mask[i];n;n&=n-1)delta++;
      for(let n=bits[i]|mask[i];n;n&=n-1)ink++;
    }
    const score=ink===0?1:delta/ink;
    if(key===hit){best=Math.min(best,score);continue}
    if(score<best){next=best;best=score;hit=key}
    else next=Math.min(next,score);
  }
  if(best<=limit && next-best>=.14)return hit;
}

// Calibrated on the simplified Chinese native client. Do not extrapolate
// to a resized viewport. A red quote can be dimmed while the title is clear.
export function inspectRedShelf({data,width,height}={},shop) {
  if(width!==1280 || height!==720 || data?.length!==width*height*4 ||
      shop?.readOnly!==true || shop.language!=='zh' || shop.complete!==false ||
      !Array.isArray(shop.unresolved) || shop.unresolved.length<1 || shop.unresolved.length>5)return;
  const cards=[];
  for(const id of shop.unresolved){
    if(typeof id!=='string' || !/^s[1-5]$/.test(id))return;
    const left=Math.round(245+179.05*(Number(id[1])-1));
    const at=(x,y)=>4*((34+y)*width+left+x);
    let red=0;
    for(let y=157;y<177;y+=3)for(let x=10;x<156;x+=3){
      const i=at(x,y),r=data[i];
      if(r>95 && r-data[i+1]>65 && r-data[i+2]>35)red++;
    }
    if(red<145)continue;
    // The shuffle animation can fill the whole slot with a red mask.
    // Even an unfamiliar card must have a visible title of its own.
    let white=0;
    for(let y=158;y<180;y++)for(let x=6;x<60;x++){
      const p=at(x,y);
      if(Math.min(data[p],data[p+1],data[p+2])>170)white++;
    }
    if(white<24)continue;
    const strokes=(x0,w)=>{
      const out=new Uint8Array(Math.ceil(11*w/16));
      let i=0;
      for(let y=158;y<180;y+=2)for(let x=x0;x<x0+w;x+=2){
        let sum=0;
        for(let p of [at(x,y),at(x+1,y),at(x,y+1),at(x+1,y+1)])
          sum+=Math.min(data[p+1],data[p+2]);
        if(sum>=532)out[i>>3]|=1<<(i%8);
        i++;
      }
      return out;
    };
    const name=nearest(strokes(6,100),labels,.26);
    const quote=name && nearest(strokes(128,34),prices,.17);
    // Unknown titles are collected by position only. A zero is a real
    // observation and must not be conflated with a missing price.
    cards.push({id,...(name?{name}:{}),...(quote!==undefined?{quote}:{})});
  }
  if(cards.length){
    const result=Object.freeze({readOnly:true,kind:'shop-effect',
      cards:Object.freeze(cards.map(card=>Object.freeze(card)))});
    observed.set(shop,result);
    return result;
  }
}
