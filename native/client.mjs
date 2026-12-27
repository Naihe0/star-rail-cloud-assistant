// Read-only until the caller verifies a current frame. The worker independently
// verifies child session, game process, window, geometry and one-use ticket.
import { createConnection } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import { setTimeout as wait } from 'node:timers/promises';
import { decodePreviewJpeg, decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { hasNetworkSpinner, inspectBattleFrame, hasClosedCurrencyHeader, isCurrencyStageBanner, isLockedCurrencyPayout, isOpeningCurrencyShop, isOpeningCurrencyChoice } from '../automation/battle-vision.mjs';
import { singleObscuredFieldSlot } from '../automation/currency-placement.mjs';
import { openGameSession } from '../session.mjs';
import { consumeCurrencyTransfer, readCaptureParts, emptyCurrencyFrame } from './currency-prep.mjs';
import { copyViewportForReview } from '../automation/tab-observer.mjs';
import { createRouteModel, movement } from './lumine/client.mjs';
import { driveAction, extended } from './lumine/continuous.mjs';

// Frame ownership never crosses a JSON boundary. A new observation, including
// one from a concurrent caller, invalidates the preceding motion proof.
export { hasNetworkSpinner };
const stamp = Symbol('native-observation');
const motions = new WeakMap();
import { readNativeFeatures } from './lumine-toggle.mjs';
export { readNativeFeatures } from './lumine-toggle.mjs';

// The top-right magnifier on 4.8's guide detail screen opens a browser
// outside the game. Check only that small click zone, on the verified frame.
// An in-game guide list, lineup tabs and the back button remain usable.
export function guideLinkZone([x,y],width,height) {
  const scale=height/720, u=(x-width/2)/scale+640,v=y/scale;
  return u>=1080 && u<=1250 && v>=84 && v<=124;
}
export function hasExternalGuide({width,height,data}) {
  const scale=height/720;
  const ratio=(l,t,r,b,match)=>{
    let hits=0,n=0;
    for(let y=t;y<b;y+=2)for(let x=l;x<r;x+=3){
      const col=Math.floor(width/2+(x-640)*scale),row=Math.floor(y*scale);
      n++;
      if(col<0||col>=width||row<0||row>=height)continue;
      const i=(row*width+col)*4;
      if(match(data[i],data[i+1],data[i+2]))hits++;
    }
    return hits/n;
  };
  const blue=(r,g,b)=>b>100 && b>r+38 && b>g+38;
  const dark=(r,g,b)=>Math.max(r,g,b)<80;
  const white=(r,g,b)=>Math.min(r,g,b)>155;
  return ratio(1095,95,1234,113,white)>.44 &&
    ratio(1100,78,1230,91,dark)>.82 && ratio(1100,118,1230,132,dark)>.82 &&
    ratio(150,12,1080,65,blue)>.66 && ratio(60,138,1230,144,blue)>.60 &&
    ratio(75,168,1200,197,dark)>.68;
}

function send(pipe, line, passiveRead=false) {
  if (process.platform !== 'win32' || !/^RailLocal-[a-f0-9]{32}$/.test(pipe)) throw Error('invalid-native-pipe');
  return new Promise((resolve, reject) => {
    const socket = createConnection('\\\\.\\pipe\\' + pipe);
    // An isolated read-only preview can be queued behind the worker. This
    // is a transport timeout. It cannot make a click or a ticket live longer.
    const passive=passiveRead===true && /^(?:status|frame(?: \d{3,4})?)$/.test(line);
    const timer = setTimeout(() => socket.destroy(Error('native-request-timeout')), passive?24000:8000);
    let response = '', received = false;
    socket.setEncoding('utf8');
    socket.once('connect', () => socket.write(line + '\n'));
    socket.on('data', chunk => {
      if (received) return;
      response += chunk;
      if (response.length > 12_000_000) return socket.destroy(Error('native-frame-limit'));
      if (!response.endsWith('\n')) return;
      received = true;
      socket.end('1');
      try {
        const reply = JSON.parse(response);
        if (reply.ok !== true) throw Error(reply.error || 'native-action-failed');
        resolve(reply);
      } catch (error) { reject(error); }
    });
    socket.once('close', () => {
      clearTimeout(timer);
      if (!received) reject(Error('native-channel-closed'));
    });
    socket.once('error', reject);
  });
}

// One contiguous gesture inside its verified region. No
// standalone button-down/up, coordinates outside the region or replay input.
function dragPoints(path, region, width, height) {
  if (
    !Array.isArray(path) ||
    path.length < 2 ||
    path.length > 16 ||
    !Array.isArray(region) ||
    region.length !== 4 ||
    !Array.from(region).every(Number.isSafeInteger)
  )
    return;
  const [left, top, w, h] = region;
  if (w < 16 || h < 16 || left < 0 || top < 0 || left + w > width || top + h > height) return;
  const coords = [];
  let previous,
    length = 0;
  for (const p of path) {
    if (!Array.isArray(p) || p.length !== 2) return;
    const [x, y] = p;
    if (
      !Number.isSafeInteger(x) ||
      !Number.isSafeInteger(y) ||
      x < left ||
      y < top ||
      x >= left + w ||
      y >= top + h
    )
      return;
    if (previous) {
      const span = Math.hypot(x - previous[0], y - previous[1]);
      if (span < 3) return;
      length += span;
    }
    coords.push(x, y);
    previous = [x, y];
  }
  if (length <= Math.min(2200, 1.5 * width)) return coords.join(' ');
}

function checkBinding(identity) {
  const { parent, session, pid, epoch, replay } = identity;
  if (![parent, session, pid].every(n => Number.isSafeInteger(n) && n > 0) ||
      parent === session || typeof replay !== 'boolean' || typeof epoch !== 'string' ||
      !/^\d{17,19}$/.test(epoch)) throw Error('invalid-session-binding');
  return value => value?.pid === pid && value.session === session && value.parent === parent &&
    value.epoch === epoch && value.replay === replay;
}

// The Windows encoder writes baseline JPEG. Verify the declared dimensions
// before giving any bytes to a verifier, even in the raw preview adapter.
function verifyJpeg(bytes, width, height) {
  if (bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) throw Error('not-jpeg');
  let sizeSeen = false;
  for (let i = 2; i + 4 < bytes.length - 2;) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1], length = bytes.readUInt16BE(i + 2);
    if (length < 2 || i + length + 2 >= bytes.length - 2) break;
    if (marker === 0xc0) {
      if (sizeSeen || length < 11 || bytes[i + 4] !== 8 ||
          bytes.readUInt16BE(i + 5) !== height || bytes.readUInt16BE(i + 7) !== width) break;
      sizeSeen = true;
    }
    if (marker === 0xda) {
      if (sizeSeen && length >= 8) return;
      break;
    }
    i += length + 2;
  }
  throw Error('invalid-child-frame');
}

// A new node briefly shows the board heading before the store settles.
// Return a complete shop, a reward choice or an unfamiliar screen at once.
function previewCue(image,revealing=false,entering=false) {
  if(emptyCurrencyFrame(image))return 'blackout';
  if(hasNetworkSpinner(image))return 'network';
  const v=inspectBattleFrame(image);
  if((!v || v.kind==='preparation' && v.shopOpen===undefined && !v.alternate &&
      !v.pendingChoice && !v.quickEquip && !v.placement?.warnings?.length) &&
      isLockedCurrencyPayout(image))return 'payout';
  if(v?.kind==='preparation' && v.entering && v.readOnly)return 'locked-board';
  if(isOpeningRolePage(v,image))return 'board';
  if((!v || v.kind==='preparation' && v.family==='currency' && v.alternate==='protagonist' &&
      v.guideAvailable && !v.slots && v.shopOpen===undefined && !v.level) &&
      isOpeningCurrencyShop(image))return 'opening-shop';
  if(!v && isOpeningCurrencyChoice(image))return 'board';
  if(!v && (entering || isCurrencyStageBanner(image)))return 'battle-entry';
  if(isRolePortraitFlash(v,image))return 'role-flash';
  if(currencyPreviewFlash(v,image))return 'opening-shop';
  if(singleObscuredFieldSlot(v))return 'board';
  if(revealing && justRevealedCurrencyBoard(v))return 'revealing';
  if(v?.kind==='preparation' && v.family==='currency' && v.guideAvailable===true &&
      v.shopOpen===undefined && !v.slots && !v.level && !v.alternate &&
      !v.pendingChoice && !v.quickEquip && !v.placement?.warnings?.length)return 'locked-board';
}

// On the protagonist page the cards and seat precede both refresh
// buttons. Wait only on this identified opening, before either button
// is visible. An enlarged card or a character's details return at once.
export function isOpeningRolePage(v,image) {
  if(v?.kind!=='currencyNotice' || v.family!=='currency' || v.phase!=='plot-armor' ||
      image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return false;
  const {data}=image;
  const fraction=(x,y,w,h,match)=>{
    let hit=0;
    for(let j=y;j<y+h;j+=2)for(let i=x;i<x+w;i+=2) {
      const k=(j*1280+i)*4;
      if(match(data[k],data[k+1],data[k+2]))hit++;
    }
    return hit*4/(w*h);
  };
  const light=(r,g,b)=>Math.min(r,g,b)>156;
  return fraction(615,271,50,44,(r,g,b)=>Math.max(r,g,b)<80)>.93 &&
    fraction(501,587,260,20,(r,g,b)=>r>135 && r-g>53 && r-b>42)>.55 &&
    [192,912].every(x=>fraction(x,499,150,18,light)<.08 &&
      fraction(x+11,521,150,18,light)<.08);
}

// A newly unlocked board can precede the automatic store by a few
// frames, even after its banner has vanished. An ordinary still board
// has no such history and is returned without any extra captures.
export function justRevealedCurrencyBoard(v) {
  return v?.kind==='preparation' && v.family==='currency' && v.language==='zh' &&
    v.guideAvailable===true && v.shopOpen===false && !v.shop && v.level?.readOnly===true &&
    v.slots?.readOnly===true && v.rewards?.readOnly===true && Array.isArray(v.rewards.drops) &&
    !v.pendingChoice && !v.alternate && !v.quickEquip && !v.placement?.warnings?.length;
}

// A protagonist halo briefly replaces the portrait with a cyan star.
// Its lower glint can turn one worn item into three. Only postpone a
// passive preview. This isn't a new node, so don't wait for a shop.
export function isRolePortraitFlash(v,image) {
  if(!justRevealedCurrencyBoard(v) || !v.rewards.clear || v.rewards.drops.length ||
      image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return false;
  const {data}=image;
  for(const [row,count,left,cy] of [['front',4,496,267],['back',6,v.slots.extraBack==='peppy'?351:399,441]]){
    const seats=v.slots[row];
    if(seats?.length!==count || !/^[+.]+$/.test(seats))continue;
    for(let i=0;i<count;i++){
      if(seats[i]!=='+')continue;
      const cx=left+97*i;
      let light=0,blue=0,core=0,dark=0;
      for(let y=-32;y<=32;y+=2)for(let x=-32;x<=32;x+=2){
        const p=4*((cy+y)*1280+cx+x),r=data[p],g=data[p+1],b=data[p+2];
        if(b>=207 && g>=180 && r>88)light++;
        if(b>=210 && g>=170 && b-r>45)blue++;
        if(g<130)dark++;
        if(Math.abs(x)<=6 && Math.abs(y)<=6 && g<112)core++;
      }
      if(light>=890 && blue>=580 && dark<100 && core>=6)return true;
    }
  }
  return false;
}

// A purchase can light up the reserve before its bonus copy has landed.
// A violet base and the white horizontal flare must occupy the SAME
// portrait. This only disqualifies a preview, not a payment receipt.
export function benchLandingFlash(v,image) {
  const bench=v?.slots?.bench;
  if(v?.family!=='currency' || v.kind!=='preparation' || !v.shopOpen ||
      v.shop?.language!=='zh' || !v.slots?.readOnly || !/^[+.]{9}$/.test(bench) ||
      image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return false;
  const {data}=image;
  for(let slot=0;slot<9;slot++){
    if(bench[slot]!=='+')continue;
    const x=292+83*slot;
    let lit=0,base=0;
    for(let y=586;y<640;y+=2)for(let u=x-30;u<=x+30;u+=2){
      const i=(y*1280+u)*4,r=data[i],g=data[i+1],b=data[i+2];
      if(y<616 && g>210 && b>221 && r>170)lit++;
      if(y>=608 && r>95 && g>93 && b>219 && b-g>48)base++;
    }
    if(lit>=150 && base>=180)return true;
  }
  return false;
}

// Two transient effects have recognizable geometry. Both can make a
// preview stale before it reaches the planner. This only postpones a
// passive handoff, never a purchase verification or a click.
export function currencyArrivalEffect(v,image){
  if(v?.kind!=='preparation' || v.family!=='currency' || !v.slots?.readOnly ||
      v.alternate || v.pendingChoice || v.quickEquip || v.placement?.warnings?.length ||
      image?.width!==1280 || image.height!==720 || image.data?.length!==1280*720*4)return false;
  const {data}=image;
  const hits=(x,y,w,h,ok)=>{
    let n=0;
    for(let j=y;j<y+h;j+=2)for(let i=x;i<x+w;i+=2){
      const p=4*(1280*j+i);
      if(ok(data[p],data[p+1],data[p+2]))n++;
    }
    return n;
  };
  if(v.shopOpen===false && v.language==='zh' && v.guideAvailable && !v.level &&
      v.rewards?.readOnly && v.rewards.clear && !v.rewards.drops?.length){
    const cyan=(r,g,b)=>g>150 && b>191 && g-r>32 && b-r>60;
    // The supply star has a filled centre and four distant points.
    return hits(619,305,42,44,cyan)>275 && [548,690].every(x=>hits(x,316,42,20,cyan)>=22) &&
      [240,375].every(y=>hits(628,y,24,38,cyan)>=25);
  }
  const shop=v.shop;
  if(v.shopOpen!==true || shop?.language!=='zh' || !shop.readOnly || !v.level?.readOnly ||
      shop.unresolved?.length!==1 || !/^s[1-5]$/.test(shop.unresolved[0]) ||
      shop.offers?.length+shop.soldOut?.length!==4 || v.redShelf?.cards?.length)return false;
  // One offer can be behind the talent black hole. A normal purple
  // border lacks both the horizontal beam and the two dark regions.
  const x=Math.round(326+179*(Number(shop.unresolved[0][1])-1));
  const dark=(r,g,b)=>r<95 && g<48 && b<95;
  return hits(x-56,125,109,12,(r,g,b)=>r>213 && b>210 && g>185)>=75 &&
    hits(x-56,74,109,110,(r,g,b)=>r>150 && b>153 && b-g>46 && r-g>45)>=500 &&
    hits(x-27,91,54,28,dark)>=144 && hits(x-26,142,48,21,dark)>=110;
}

// The countdown banner can fade over a single field cell while rewards
// are visible and the store is about to open. This is a passive cue only.
// Never treat a board with drops as a clear board for an actual gesture.
export function currencyPreviewFlash(v,image) {
  if(benchLandingFlash(v,image) || currencyArrivalEffect(v,image))return true;
  const s=v?.slots,shop=v?.shop;
  // A single empty tile can resolve before the sliding shelf stops.
  // Stay within the original opening window even after a long banner.
  if(v?.kind==='preparation' && v.family==='currency' && v.shopOpen===true && s?.readOnly &&
      v.level?.readOnly && !v.alternate && !v.pendingChoice && !v.quickEquip && !v.placement?.warnings?.length &&
      shop?.language==='zh' && shop.readOnly && !v.redShelf?.cards?.length &&
      shop.unresolved?.length>=4 && shop.offers?.length===0 &&
      shop.unresolved.length+shop.soldOut?.length===5 && Number.isSafeInteger(shop.coins) &&
      (shop.refreshCost===2 || shop.refreshDisabled===true && [0,1].includes(shop.coins)))return true;
  // After picking a supply, the field is already readable while the
  // cyan banner contracts. Both outer panes and the centre must still
  // span the gutter. A flash above one character is insufficient.
  if((v?.kind==='preparation' && v.family==='currency' && v.language==='zh' &&
      v.shopOpen===false && v.guideAvailable && !shop && s?.readOnly &&
      !v.pendingChoice && (!v.alternate || v.alternate==='protagonist' &&
        v.level?.readOnly && v.rewards?.readOnly && v.rewards.drops?.length) &&
      !v.quickEquip && !v.placement?.warnings?.length ||
      !v && image?.width===1280 && image.height===720 && hasClosedCurrencyHeader(image)) &&
      image?.width===1280 && image.height===720 && image.data?.length===1280*720*4){
    const {data}=image;
    const panel=x=>{
      let lit=0;
      for(let y=326;y<350;y+=2)for(let u=x;u<x+18;u+=2){
        const p=(y*1280+u)*4,r=data[p],g=data[p+1],b=data[p+2];
        if(g>80 && b>145 && g-r>27 && b-r>71)lit++;
      }
      return lit>=80;
    };
    if(panel(576) && panel(632) && panel(696))return true;
    // The contracting centre diamond outlives both wings of the banner
    // after an investment. Do not read the transient board as the shop.
    if(v?.rewards?.readOnly && v.rewards.drops?.length && v.level?.readOnly){
      let middle=0,tail=0;
      for(let y=315;y<377;y+=2)for(let x=612;x<668;x+=2){
        const i=4*(1280*y+x),r=data[i],g=data[i+1],b=data[i+2];
        if(g>=145 && b>182 && g-r>=28 && b-r>=50){
          if(y<355)middle++;
          else if(x>=620 && x<660)tail++;
        }
      }
      if(middle>=270 && tail>=44)return true;
    }
  }
  const shelf=v?.shopOpen===true && shop?.language==='zh' && shop.readOnly && shop.unresolved?.length===1;
  const drops=v?.shopOpen===false && !shop && v.language==='zh' &&
    v.rewards?.readOnly===true && v.rewards.drops?.length>0;
  return v?.kind==='preparation' && v.family==='currency' && (shelf || drops) &&
    v.level?.readOnly && !v.pendingChoice && !v.alternate && !v.quickEquip &&
    !v.placement?.warnings?.length && s?.readOnly && s.deployed===null &&
    /^[+.]{9}$/.test(s.bench) && /^[+.?]{4}$/.test(s.front) && /^[+.?]{6}$/.test(s.back) &&
    (s.front+s.back).split('?').length===2;
}

export function previewTransition(image,afterCurrencyEncounter=false) {
  const cue=previewCue(image,afterCurrencyEncounter===true);
  return ['locked-board','blackout','opening-shop','payout','revealing','battle-entry'].includes(cue)?'board':cue;
}

export function previewBoardDelay(kind,boards,elapsed,age) {
  if(kind==='battle-entry')return boards<20 && elapsed<6000?Math.max(0,300-age):undefined;
  if(kind==='payout')return boards<32 && elapsed<12000?Math.max(0,Math.min(445,175+boards*40)-age):undefined;
  // A previous banner can consume all four ordinary transition reads
  // before the store starts sliding in.
  if(kind==='opening-shop')return boards<12 && elapsed<2300?Math.max(0,170-age):undefined;
  if(kind==='revealing')return boards<8 && elapsed<1200?Math.max(0,245-age):undefined;
  const locked=kind==='locked-board';
  if((!locked && kind!=='board') || boards>=(locked?16:4) || elapsed>=(locked?5000:1600))return;
  return Math.max(0,(locked?Math.min(380,160+boards*32):160)-age);
}

export function createChildAdapter(identity, request, { now = Date.now, verify } = {}) {
  const { parent, session, pid, epoch, replay } = identity;
  const matches = checkBinding(identity);
  let busy = false, frame, stopped = false, account, cycle, frozen = false;
  let navigating = false, generation = 0, holding = false;
  function invalidate() { generation++; frame = undefined; }
  const defined = value => typeof value === 'string' && value.trim().length > 0;
  const check = data => {
    if (!matches(data)) { stopped = true; throw Error('wrong-native-window'); }
  };
  async function exclusive(fn) {
    if (busy || stopped || frozen) throw Error(stopped ? 'native-stopped' : frozen ? 'native-paused' : 'native-busy');
    busy = true;
    try { return await fn(); }
    catch (e) { frame = undefined; throw e; }
    finally { busy = false; }
  }
  async function state(passiveRead=false) {
    if(passiveRead)invalidate();
    const result = await request('status',passiveRead);
    check(result);
    if (result.status !== 'active') throw Error(result.status || 'wrong-native-window');
    return { ...result, backend: 'child', parent, epoch };
  }
  async function read(preferredWidth, captureOnly = false) {
    invalidate();
    const requested = generation;
    if (preferredWidth !== undefined && (!Number.isSafeInteger(preferredWidth) ||
        preferredWidth < 768 || preferredWidth > 4096)) throw Error('invalid-request-width');
    const passive=captureOnly===true && verify===undefined;
    const line=preferredWidth===undefined ? 'frame' : 'frame '+preferredWidth;
    const began=now();
    let capturedAt,requestStart,data;
    for(let attempt=0;;attempt++){
      capturedAt=now();
      requestStart=performance.now();
      try {
        data=await request(line,passive);
        break;
      } catch(e) {
        const end=now();
        if(!passive || e.message!=='frame-changed' || end-capturedAt<2500 ||
            end-began>=18000 || attempt>=2 || generation!==requested || frozen || stopped)throw e;
        const live=await request('status',true);
        check(live);
        if(live.status!=='active' || now()-began>=18000 ||
            generation!==requested || frozen || stopped)throw e;
      }
    }
    check(data);
    const { width, height, ticket } = data;
    const jpegWidth = Math.min(preferredWidth ?? width, width);
    const jpegHeight = Math.round(height * jpegWidth / width);
    if (![width, height].every(Number.isSafeInteger) ||
        data.jpegWidth !== jpegWidth || data.jpegHeight !== jpegHeight ||
        width < 768 || width > 4096 || height < 400 || height > 2400 ||
        typeof ticket !== 'string' || !/^[a-f0-9]{32}$/.test(ticket) ||
        typeof data.jpeg !== 'string' || data.jpeg.length > 11_000_000) {
      throw Error('invalid-child-frame');
    }
    const screenshot = Buffer.from(data.jpeg, 'base64');
    verifyJpeg(screenshot, jpegWidth, jpegHeight);
    const parts=readCaptureParts(data.captureParts,data.elapsed);
    const info = Object.freeze({ backend: 'child', parent, session, pid, epoch, replay,
      width, height, jpegWidth, jpegHeight, capturedAt,
      ...(parts?{captureParts:parts}:{}),
      captureMs: data.elapsed, requestMs: performance.now()-requestStart, coordinateSpace: 'tab-click' });
    const evidence = await verify?.(info, copyViewportForReview(screenshot));
    if (['expired', 'captcha', 'remoteLogin'].includes(evidence?.auth)) stopped = true;
    if (!stopped && requested !== generation) throw Error('native-frame-cancelled');
    if (!stopped && !frozen && evidence?.auth === 'ready' && evidence.blocker === 'none' &&
        evidence.screenVerified === true && defined(evidence.sessionId) && defined(evidence.cycleId)) {
      account ??= evidence.sessionId;
      cycle ??= evidence.cycleId;
      if (account !== evidence.sessionId || cycle !== evidence.cycleId) {
        stopped = true;
        throw Error('native-account-or-cycle-changed');
      }
      const gesture = evidence.taskDrag;
      const attack = evidence.taskAttack;
      const flight = evidence.taskFlight;
      const altitude = !replay && flight?.costFree===true && flight.reversible===true &&
        flight.objectiveVerified===true && flight.flightHud===true && flight.bothControls===true &&
        ['up','down'].includes(flight.direction) && !gesture && attack===undefined && !evidence.navigation &&
        !evidence.taskStep && !evidence.taskHotkey ? flight.direction : undefined;
      const fieldAttack = !replay && attack?.kind === 'basic' && attack.costFree === true &&
        attack.objectiveVerified === true && attack.enemyLocked === true && attack.attackIcon === true &&
        attack.inRange === true && !gesture && !evidence.navigation && !evidence.taskHotkey && !evidence.taskStep;
      const transfer=evidence.currencyTransfer;
      const wear=transfer!==undefined && !replay && !gesture && consumeCurrencyTransfer(transfer);
      const drag = wear ? dragPoints(transfer.path,transfer.region,width,height) :
        !replay && gesture?.costFree===true && gesture.reversible===true
        ? dragPoints(gesture.path,gesture.region,width,height) : undefined;
      if (!captureOnly && evidence.readOnly !== true && (transfer===undefined || wear && drag) &&
          (attack === undefined || fieldAttack) &&
          (flight===undefined || altitude)) frame = {
        ticket, width, height, capturedAt, stamp: {}, drag, fieldAttack, altitude, wear,
        guideJpeg:replay?undefined:data.jpeg,
        taskHotkey: evidence.taskHotkey, stride: evidence.navigation?.allowStride === true,
        continuous: evidence.navigation?.continuous === true,
        taskStep: evidence.taskStep,
      };
    }
    return { state: { ...info, [stamp]:frame?.stamp, evidence: evidence && Object.freeze({ ...evidence }) }, screenshot };
  }
  async function preview(width,captureOnly,waitForNetwork,waitForBoard,afterCurrencyEncounter) {
    let current=await read(width,captureOnly);
    if((!waitForNetwork && !waitForBoard) || captureOnly!==true || verify!==undefined || replay || width!==1280 ||
        current.state.jpegWidth!==1280 || current.state.jpegHeight!==720)return current;
    const first=current.state;
    // Confirming a route can land directly on the board, skipping the
    // visible payout banner. Reuse the bounded reveal wait on that one
    // passive observation. Ordinary closed boards have no added delay.
    let spinner=0,boards=0,firstBoard,consecutive=0,revealing=afterCurrencyEncounter===true;
    // A 3 s payout must not exhaust the separate 1.2 s reveal check.
    // One clock per phase, never restarted on flicker or repeat visits.
    // The total cap below is always measured from the first capture.
    const phases=new Map();
    for(let n=0;n<48;n++) {
      const token=generation;
      const cue=previewCue(await decodePreviewJpeg(current.screenshot),revealing,phases.has('battle-entry'));
      if(token!==generation || stopped || frozen)throw Error('native-frame-cancelled');
      // A cleared network overlay ends the incident, even on a dark frame.
      if(cue==='blackout' && consecutive)break;
      const kind=cue==='blackout'?(phases.has('battle-entry')?'battle-entry':'board'):cue;
      let delay;
      if(kind==='network' && waitForNetwork){
        consecutive++;
        delay=Math.min(1000,380+120*spinner++);
      }
      else if(['board','locked-board','revealing','opening-shop','payout','battle-entry','role-flash'].includes(kind) && waitForBoard){
        consecutive=0;
        if(cue!=='blackout' && cue!=='role-flash')revealing=true;
        firstBoard??=current.state.capturedAt;
        if(['revealing','opening-shop','battle-entry','role-flash'].includes(kind)){
          const phase=phases.get(kind)??{at:current.state.capturedAt,reads:0};
          phases.set(kind,phase);
          delay=previewBoardDelay(kind==='role-flash'?'revealing':kind,phase.reads++,now()-phase.at,now()-current.state.capturedAt);
        }else delay=previewBoardDelay(kind,boards,now()-firstBoard,now()-current.state.capturedAt);
        if(delay===undefined)break;
        boards++;
      }else break;
      // Some reconnects are still showing the same spinner at 12 s.
      // Extend only a confirmed series of read-only previews. No ticket,
      // input, or renewed timeout; a changed screen returns immediately.
      const limit=consecutive>=3?24000:kind==='payout' && spinner>=3?28000:12000;
      if(now()+delay-first.capturedAt>=limit)break;
      await wait(delay);
      if(token!==generation || stopped || frozen)throw Error('native-frame-cancelled');
      if(now()-first.capturedAt>=limit)break;
      const next=await read(width,true);
      if(first.width!==next.state.width || first.height!==next.state.height ||
         next.state.capturedAt<=current.state.capturedAt)throw Error('native-preview-changed');
      current=next;
      current.state.settling={spinner,boards,elapsedMs:now()-first.capturedAt};
    }
    return current;
  }
  function perform(action, motion = false) {
    return exclusive(async () => {
      if (navigating !== motion) throw Error('input-owner-changed');
      const current = frame;
      frame = undefined;
      const age = current && now() - current.capturedAt;
      if (!current || !Number.isSafeInteger(age) || age < 0 || age > 3000) throw Error('missing-or-expired-verification');
      const input = action(current);
      if (current.wear && !input.startsWith('drag ')) throw Error('equipment-only-frame');
      if (current.fieldAttack && !input.startsWith('field-attack ')) throw Error('attack-only-frame');
      if (current.altitude && !input.startsWith('altitude ')) throw Error('altitude-only-frame');
      if(current.guideJpeg && input.startsWith('click ') &&
         guideLinkZone(input.split(' ').slice(2).map(Number),current.width,current.height)){
        const token=generation;
        const image=await decodeTrainingJpeg(Buffer.from(current.guideJpeg,'base64'));
        if(hasExternalGuide(image))throw Error('external-guide-link-blocked');
        if(stopped||frozen||generation!==token||now()-current.capturedAt>3000)
          throw Error('native-frame-cancelled');
      }
      let reply;
      try { reply = await request(input); }
      catch (error) { stopped = true; throw error; }
      if (!matches(reply)) { stopped = true; throw Error('child-changed-after-input'); }
      if (input.startsWith('drive ')) return reply;
    });
  }
  const tab = Object.freeze({
    getAXState: options => exclusive(()=>state(options?.passiveRead===true)),
    getAXStateAndScreenshot: ({ preferredWidth, captureOnly, waitForNetwork=true, waitForBoard=true,
        afterCurrencyEncounter=false } = {}) =>
      exclusive(() => preview(preferredWidth,captureOnly,waitForNetwork,waitForBoard,afterCurrencyEncounter)),
    click: point => perform(({ width, height, ticket }) => {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isSafeInteger) ||
          point[0] < 0 || point[0] >= width || point[1] < 0 || point[1] >= height) throw Error('invalid-client-point');
      return 'click ' + ticket + ' ' + point.join(' ');
    }),
    fieldAttack: (...args) => perform(({ticket,fieldAttack,capturedAt}) => {
      if (args.length || !fieldAttack || now()-capturedAt>650) throw Error('unverified-field-attack');
      return 'field-attack ' + ticket + ' once';
    }),
    changeAltitude: (...args) => perform(({ticket,altitude,capturedAt}) => {
      if (args.length || !altitude || now()-capturedAt>650) throw Error('unverified-flight');
      return 'altitude ' + ticket + ' ' + altitude;
    }),
    drag: path => perform(({width,height,ticket,drag}) => {
      if (!drag || dragPoints(path,[0,0,width,height],width,height)!==drag) throw Error('unverified-task-drag');
      return 'drag ' + ticket + ' ' + drag;
    }),
    step: key => perform(({ticket,taskStep}) => {
      if (replay || !['A','D','S','W'].includes(key) || taskStep?.key !== key ||
          taskStep.costFree !== true || taskStep.reversible !== true) throw Error('unverified-task-step');
      return 'walk ' + ticket + ' ' + key + ' 165';
    }),
    pressKey: (target, key, options = {}) => perform(({ ticket, taskHotkey }) => {
      const taskKey = !replay && taskHotkey === key && ['R','J','M','Space'].includes(key);
      if (target !== null || (!taskKey && !['F4','Escape','V','F'].includes(key)) || Object.keys(options).length) {
        throw Error('unsupported-local-key');
      }
      return 'key ' + ticket + ' ' + key;
    }),
    stop() { frame = undefined; stopped = true; },
  });
  const move = async (value, observation) => {
    let pulse = false;
    const reply = await perform(current => {
      if (current.stamp !== observation?.[stamp]) throw Error('different-motion-frame');
      if (value?.kind === 'drive') {
        const a = driveAction(value, true);
        if (replay || !current.continuous || !a || now()-current.capturedAt > 500)
          throw Error('unsupported-local-drive');
        // Short, straight key presses need no mouse schedule. Keep the same
        // ticket, duration and focus checks and wait for the actual key-up.
        if (!holding && !a.dx && !a.start && a.ms <= 198) {
          pulse = true;
          return 'walk ' + current.ticket + ' W ' + a.ms;
        }
        // Arm cleanup before sending. Even a lost acknowledgement may mean
        // that the worker is holding W on its independent, expiring timer.
        holding = extended(a);
        return ['drive', current.ticket, a.start, a.ms, a.dx].join(' ');
      }
      if (holding) throw Error('release-before-motion');
      if (!replay && current.stride && value?.kind === 'stride' && value.ms === 396 &&
          Object.keys(value).length === 2) return 'stride ' + current.ticket + ' 396';
      const action = movement(value);
      if (action?.kind === 'walk') return 'walk ' + current.ticket + ' ' + action.key + ' ' + action.ms;
      if (action?.kind === 'look' && !replay) return 'look ' + current.ticket + ' ' + action.dx;
      throw Error('unsupported-local-motion');
    }, true);
    return pulse ? { active:false, renewed:false, transport:'walk' } : reply;
  };
  async function brake() {
    if (!holding) return;
    holding = false;
    try {
      // Release does not consume a movement ticket or authorize new input.
      const reply = await request('brake');
      if (!matches(reply) || reply.active !== false || !Number.isSafeInteger(reply.heldMs) || reply.heldMs < 0)
        throw Error('unknown-release');
      return reply;
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  motions.set(tab, {
    move,
    brake,
    freeze(value) { frozen = value; invalidate(); },
    async withMotionFrames(run) {
      if (navigating || busy || frozen || stopped) throw Error('native-not-available');
      invalidate();
      navigating = true;
      try { return await run(); }
      finally {
        try { await brake(); }
        finally { navigating = false; invalidate(); }
      }
    },
  });
  return tab;
}

async function endpoint(replay) {
  if (process.platform !== 'win32') throw Error('windows-required');
  const file = join(process.env.LOCALAPPDATA, 'StarRailNative', 'active', replay ? 'replay.json' : 'pipe.json');
  const identity = JSON.parse(await readFile(file,'utf8'));
  if (identity.replay !== replay) throw Error('wrong-native-mode');
  checkBinding(identity);
  return identity;
}

export async function connectChild({ verify, replay = false } = {}) {
  const identity = await endpoint(replay);
  return createChildAdapter(identity, (cmd,passive) => send(identity.pipe, cmd,passive), { verify });
}

export async function disconnectChild({ replay = false, closeGame = false, expected } = {}) {
  if (typeof closeGame !== 'boolean' || (replay && closeGame)) throw Error('invalid-close-mode');
  const identity = await endpoint(replay);
  if (expected && !checkBinding(expected)(identity)) throw Error('native-binding-changed');
  if (closeGame && !expected) throw Error('explicit-game-binding-required');
  const status = await send(identity.pipe, 'status');
  if (!checkBinding(identity)(status)) throw Error('wrong-native-window');
  if (closeGame && status.status !== 'active') throw Error('game-not-active');
  return send(identity.pipe, closeGame ? 'close-game' : 'stop');
}

// This is not a general fallback for a failed click or failed CloseGame.
// It requires a separate invocation and a matching live game binding.
export async function closeBehindGuide(expected) {
  if(!expected || expected.replay!==false)throw Error('explicit-game-binding-required');
  const identity=await endpoint(false);
  if(!checkBinding(expected)(identity))throw Error('native-binding-changed');
  const status=await send(identity.pipe,'status');
  if(!checkBinding(identity)(status) || status.status!=='window-not-active-in-child')
    throw Error('unexpected-game-state');
  return send(identity.pipe,'close-behind-guide');
}

export async function openNativeSession({ verify, replay = false, nativeResize = false,
  routeAssist = false, expectedTakeover, ...options } = {}) {
  if (typeof routeAssist !== 'boolean' || (routeAssist && replay)) throw Error('invalid-route-mode');
  if (['lumineMode','travelLumineMode','routeLumineMode','lumineTakeover'].some(k=>Object.hasOwn(options,k)))
    throw Error('invalid-lumine-mode: use the local takeover toggle');
  if (typeof verify !== 'function') throw new TypeError('需要核验当前客户端画面、账号和周期。');
  if (typeof replay !== 'boolean') throw TypeError('invalid-replay-option');
  const defaults = replay ? {} : await readNativeFeatures();
  const takeover = routeAssist && defaults.lumineTakeover === true;
  if (expectedTakeover !== undefined && expectedTakeover !== takeover) throw Error('lumine-toggle-changed');
  if (options.uiObjectAssist === undefined) options.uiObjectAssist = defaults.uiObjectAssist;
  const tab = await connectChild({ verify, replay });
  if (typeof nativeResize !== 'boolean') throw TypeError('Expected a boolean nativeResize option');
  const captureViewport = nativeResize ? preferredWidth =>
    tab.getAXStateAndScreenshot({ preferredWidth }) : undefined;
  if (!replay && options.captureSession === undefined) {
    options.captureSession = new Intl.DateTimeFormat('sv-SE').format(new Date()) + '-native';
  }
  const game = await openGameSession(tab, replay
    ? { ...options, captureTraining:false, currencyIndexFile:false, profileFile: new URL('../config/profile.example.json', import.meta.url) } : options);
  const observe = game.createObserver(state => {
    const { evidence, width, height, coordinateSpace } = state;
    if (evidence?.screenVerified !== true) return { ...evidence, screenVerified: false };
    return { ...evidence, width, height, coordinateSpace, [stamp]:state[stamp] };
  }, { captureViewport });
  const session = { game, tab, observe };
  if (routeAssist) {
    const { makeRouteRunner } = await import('./route-view.mjs');
    if (takeover) {
      const segment = createRouteModel({home:options.trainingHome});
      session.routeModel = { prepare:segment.prepare, close:segment.close };
      session.travel = makeRouteRunner({ game, tab, motion:motions.get(tab), home:options.trainingHome, segment });
    } else {
      session.travel = makeRouteRunner({ game, tab, motion:motions.get(tab), home:options.trainingHome });
    }
  }
  return session;
}
