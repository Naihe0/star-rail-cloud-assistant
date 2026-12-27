// Read-only evidence for the Chinese 4.8 standard save route, in the
// native 1280x720 review image. The small masks encode text strokes only.
import { Buffer } from 'node:buffer';
import { readCurrencySavedNode } from './currency-coins.mjs';
import { hasNetworkSpinner, inspectBattleFrame } from './battle-vision.mjs';
import { inspectFieldFrame } from './field-vision.mjs';
import { hasInteractionKey } from './interaction-vision.mjs';
import { makeUniverseCanvas } from './universe-room-vision.mjs';

// x, y, columns, rows, signed ink threshold, one bit per 2x2 sample.
// Negative thresholds indicate dark type on a light control.
export const returnLabels = Object.freeze({
  prompt:[808,397,36,12,135,'AAAAAAAAAAAApIBI4WADghUJpPjI20NGggA0VCSVQUJBQgg2bKT8QgAAABACAAAAAAAAAAAA'],
  ongoing:[58,119,25,9,193,'AAAAoAggQAn4giKQRGUkiYpIEhERBAAiCAAAAAA='],
  standard:[390,92,38,12,-68,'AAAAAIAHAAAA8Ac5KfrE44CLCOzQR6IKO0yAqMKOEXgChEMVgD7hEJEnxQ8AAADgAAAAAAAAAAAA'],
  progress:[1030,570,31,9,82,'AAAAgKCgEED9fX7gfCs/QD6/BzifygeQ6pQBiMY7AwAAAAA='],
  resume:[1092,630,36,10,-155,'AAAAAAAAAAAA6OgJ+IGfH54K6MkNqICair8A6OEruIHLnUMO4CHgCwAAAAAA'],
  settle:[896,630,36,10,-148,'AAAAAAAgAABI3h+N3l8g/FX8nhrJng/4/Qn4GgfJGj2piTj9EgIAEgAAAAAA'],
  blank:[579,631,61,10,144,'AAAAAAAAAAAAAAAAAAAAAAEBwUWCBQIwIAAA4NxcABEEEYA4HQEggiAgYnAzAAAAEAAMWGBAlAqCCMaJAAAAAAAAAAAAAAAAAAAAAAA='],
  plane:[278,217,18,9,182,'AAAAACACggBMC1QNUSVFlQRVYtQB'],
});
const labels=Object.fromEntries(Object.entries(returnLabels).map(([name,[x,y,w,h,t,bits]])=>
  [name,{x,y,w,h,t,mask:Buffer.from(bits,'base64')}]));

function score(data,name,shift=0) {
  const {x,y,w,h,t,mask}=labels[name];
  const lum=i=>data[i]+2*data[i+1]+data[i+2];
  let expected=0,observed=0,both=0;
  for(let j=0,k=0;j<h;j++){
    let i=((y+j*2)*1280+x+shift)*4;
    for(let u=0;u<w;u++,k++,i+=8){
      const value=lum(i)+lum(i+4)+lum(i+5120)+lum(i+5124);
      const bit=(mask[k>>3]>>(k%8))&1;
      const ink=Number(t>0?value>t*16:value<-t*16);
      expected+=bit;observed+=ink;both+=bit*ink;
    }
  }
  return 2*both/(expected+observed);
}

function activePlane(data) {
  let active;
  for(let i=0;i<3;i++){
    const x=296+i*344;
    let gold=0;
    for(let v=275;v<345;v+=3)for(let u=x-35;u<=x+35;u+=3){
      const p=4*(v*1280+u);
      if(data[p]>200 && data[p+1]>145 && data[p]-data[p+2]>60)gold++;
    }
    if(gold<30)continue;
    if(active || gold<370 || score(data,'plane',i*344)<.78)return;
    active=i+1;
  }
  return active;
}

// This path has its own classifier. A choice or loading screen must not
// become a navigation target simply because light controls are present.
export function inspectCurrencyRejoin(image) {
  const d=image?.data;
  if(image?.width!==1280 || image.height!==720 || d?.length!==1280*720*4 ||
      !ArrayBuffer.isView(d) || d.BYTES_PER_ELEMENT!==1)return;
  const page=(phase,extras)=>({family:'currency',kind:'currencyRejoin',phase,readOnly:true,...extras});
  if(hasNetworkSpinner(image))return page('network');
  if(score(d,'prompt')>.87){
    const canvas=makeUniverseCanvas(image);
    if(hasInteractionKey(canvas) && inspectFieldFrame(image,canvas)?.kind==='field')return page('field');
    return;
  }
  // The two white buttons are neighbours. Require both texts and the
  // same horizontal offset for every anchor on the selected save page.
  for(const shift of [0,-1,1]){
    if(score(d,'resume',shift)<.84 || score(d,'settle',shift)<.84 ||
        score(d,'progress',shift)<.83 || score(d,'standard',shift)<.76 ||
        score(d,'ongoing',shift)<.68)continue;
    const node=readCurrencySavedNode(image);
    if(node)return page('save',{node});
    return;
  }
  if(score(d,'blank')>.83){
    const plane=activePlane(d);
    if(plane)return page('plane',{plane});
  }
  const v=inspectBattleFrame(image);
  if(v?.kind==='currencyHub' && !v.language)return page('hub');
  if(v?.family==='currency' && v.kind==='preparation' && typeof v.shopOpen==='boolean')
    return page('board');
  if(v?.family==='currency' && ['choice','currencyBox','currencyBattle'].includes(v.kind) ||
      v?.kind==='currencyNotice' && v.phase!=='plane')return page('decision');
}
