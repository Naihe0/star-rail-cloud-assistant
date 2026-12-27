// Shared game facts only. A shop sighting is a lead, never evidence of
// ownership, an unlock, an upgrade or permission to interact with a control.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import data from './content/local-records.mjs';
import { supportsCurrencySeason } from './currency.mjs';
import { standardCard, standardCards } from './currency-standard.mjs';
import { witnessedOfferRows } from './currency-placement.mjs';
import { witnessedRedShelf } from './currency-shelf.mjs';

const mode = 'currency_index_voyage';
const version = '4.7', season = 'Voyage Into the Canvas';
const rows = data.records.filter(r => r.mode === mode && r.source);
export const indexKinds = Object.freeze([...new Set(rows.map(r => r.kind))]);
const normal = s => s.normalize('NFKC').replaceAll('•','·').replace(/\s/gu,'').toLowerCase();
const key = (kind, name) => kind + '/' + normal(name);
const validName = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 60 &&
  /^[\p{L}\p{N} .·•★&+！!？?，,：:「」()（）'-]+$/u.test(s) && !/\d{6}/.test(s);
const seed = new Map(rows.map(r => [key(r.kind,r.zh), r]));
const validCount = n => Number.isInteger(n) && n > 0 && n <= 20;
const unique = (a, test) => Array.isArray(a) && a.length > 0 && a.length <= 16 &&
  new Set(a).size === a.length && [...a].every(test);
const oneOf = (...values) => x => values.includes(x);
const fields = {
  'lineup-character': {shopCost:validCount, positions:x=>unique(x,oneOf('front','back')),
    roles:x=>unique(x,oneOf('damage','support','sustain')),bondsZh:x=>unique(x,validName),
    targetsAlly:x=>typeof x==='boolean'},
  bond: {thresholds:x=>unique(x,validCount) && x.every((n,i)=>!i||x[i-1]<n),exactCounts:x=>typeof x==='boolean'},
};
const item = {purpose:oneOf('damage','tempo','support','sustain','defense'),
  positions:fields['lineup-character'].positions,appliesStatus:validName,
  requiresAllyTarget:x=>typeof x==='boolean',preventsEnergyRecovery:x=>typeof x==='boolean',
  components:x=>Array.isArray(x)&&x.length===2&&[...x].every(validName)};
const rules = { ...fields, 'currency-equipment':item, 'plot-armor':item,
  consumable:{maxTargetCost:validCount,createsStars:validCount,createsCount:validCount},
  investment:{planes:x=>unique(x,n=>[1,2,3].includes(n)), immediateCoins:validCount,
    grantItem:validName,grantCharacter:validName,immediateExperience:validCount},
  'investment-environment':{startingBond:validName,freeRefreshesByPlane:x=>Array.isArray(x)&&x.length===3&&[...x].every(validCount)} };
function validRow(row) {
  if (!row || !indexKinds.includes(row.kind) || !validName(row.name) ||
      !['data-bank','in-game'].includes(row.source) || !row.fields || typeof row.fields !== 'object' ||
      Object.keys(row).some(k=>!['kind','name','source','fields'].includes(k))) return false;
  const facts = Object.entries(row.fields);
  return facts.length && facts.every(([k,v]) => Object.hasOwn(rules[row.kind],k) && rules[row.kind][k](v));
}

export function supportsCurrencyIndex(scope) {
  return supportsCurrencySeason(scope) && data.version === version;
}

export function currencyIndexFile(profile, storageHome, gameVersion=version) {
  if (!supportsCurrencyIndex({version:gameVersion,season})) throw Error('unverified-currency-season');
  const filename=gameVersion+'-voyage.json';
  // An uninitialized plugin reads its bundled example profile. That folder
  // must never become writable storage shared by unrelated plugin homes.
  if (storageHome) return join(storageHome,'currency',filename);
  let dir = dirname(profile instanceof URL ? fileURLToPath(profile) : profile);
  // The installed native component is content-addressed and changes on upgrade.
  if (basename(dir) === '.local' && /^[0-9a-f]{20}$/.test(basename(dirname(dir))) &&
      basename(dirname(dirname(dir))) === 'components') dir = dirname(dirname(dirname(dir)));
  return join(dir,'currency',filename);
}

const empty = (gameVersion) => ({version:gameVersion,season,checked:[],pending:[],entries:[]});
const counters = source => Object.fromEntries(indexKinds.map(k=>[k,source.filter(r=>r.kind===k).length]));
const validPending = p => p && indexKinds.includes(p.kind) && validName(p.name) &&
  Object.keys(p).every(k=>k==='name'||k==='kind');
function validDisk(o,gameVersion) {
  return supportsCurrencyIndex(o) && o.version===gameVersion && Object.keys(o).every(k=>Object.hasOwn(empty(gameVersion),k)) &&
    ['checked','pending','entries'].every(k=>Array.isArray(o[k])) &&
    o.checked.every(k=>indexKinds.includes(k)) && o.pending.every(validPending) && o.entries.every(validRow);
}

// A mode-specific effect need not have an equivalent data-bank field.
// Keep these descriptions separate so older releases can still open the
// shared price/role journal. They are facts, never choices or input plans.
const effectKinds=new Set([...indexKinds,'shop-effect','encounter','node-rule']);
const effectScope=r=>r.version==='4.8' && r.runMode==='standard' && r.season===season;
const validEffect=row=>row && effectKinds.has(row.kind) && validName(row.name) &&
  (row.kind!=='lineup-character'||seed.has(key(row.kind,row.name))) &&
  Object.keys(row).every(k=>['kind','name','effect'].includes(k)) &&
  typeof row.effect==='string' && row.effect.length<=380 && /\p{Script=Han}/u.test(row.effect) &&
  /^[\p{L}\p{N} %％·★&+，,。！!？?：:「」【】、（）()《》~～.\-]+$/u.test(row.effect) &&
  !/(?:\d{6}|uid|账号|昵称|玩家名|用户目录|密码|验证码)/iu.test(row.effect+row.name);
async function writeJournal(file,db) {
  await mkdir(dirname(file),{recursive:true});
  const tmp=file+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,JSON.stringify(db,null,2)+'\n',{flag:'wx',mode:0o600});
  await rename(tmp,file);
}
async function standardIndex(file,request) {
  const writing=request.op==='recordEffects';
  if(writing && (!file || !effectScope(request) || request.confirmed!==true ||
    !Array.isArray(request.entries) || !request.entries.length || request.entries.length>100 ||
    ![...request.entries].every(validEffect))) throw Error('unverified-standard-effect');
  if(!effectScope(request))return request.op==='reference'?[]:undefined;
  const path=file && (file instanceof URL?fileURLToPath(file):file).replace(/(?:\.json)?$/i,'.effects.json');
  const saved=new Map();
  if(path) {
    try {
      const store=JSON.parse(await readFile(path,'utf8'));
      if(!store || !effectScope(store) || Object.keys(store).some(k=>!['version','season','runMode','entries'].includes(k)) ||
        !Array.isArray(store.entries) || !store.entries.every(validEffect))throw Error('invalid-standard-effects');
      for(const row of store.entries)saved.set(key(row.kind,row.name),row);
      if(saved.size!==store.entries.length)throw Error('invalid-standard-effects');
    } catch(e) { if(e.code!=='ENOENT')throw e; }
  }
  const all=standardCards(request);
  const byId=new Map(all.map(row=>[key(row.kind,row.name),row]));
  if(!writing)return [...all,...[...saved].filter(([id])=>!byId.has(id)).map(([,row])=>row)];
  const learned=[],seen=new Set();
  for(const row of request.entries) {
    const id=key(row.kind,row.name);
    if(seen.has(id))throw Error('duplicate-standard-effect');
    seen.add(id);
    const prior=byId.get(id)??saved.get(id);
    if(prior?.effect===row.effect)continue;
    if(prior && (byId.has(id)||request.replaceConfirmed!==true))throw Error('standard-effect-conflict');
    saved.set(id,row);
    learned.push(row.name);
  }
  if(learned.length)await writeJournal(path,{version:request.version,season,runMode:'standard',entries:[...saved.values()]});
  return {learned,recorded:saved.size,updated:learned.length>0};
}

// A local description can come from a choice the player never took. Only
// compare explicit names in the supplied snapshot. Never infer locked names
// by subtracting two counts, and never persist an account's unlock state.
function coverage(db,reference,seeded,catalogs=[]) {
  if(!Array.isArray(catalogs) || catalogs.length>indexKinds.length ||
      new Set(catalogs.map(c=>c?.kind)).size!==catalogs.length)throw Error('invalid-catalog-snapshot');
  const facts=new Map(),effects=new Set(reference.map(r=>key(r.kind,r.name)));
  if(seeded)for(const r of rows)facts.set(key(r.kind,r.zh),r.fields);
  for(const r of db.entries){
    const id=key(r.kind,r.name);
    facts.set(id,{...facts.get(id),...r.fields});
  }
  const known=new Set([...facts.keys(),...effects]);
  const pending=new Set(db.pending.map(r=>key(r.kind,r.name)).filter(id=>!known.has(id)));
  const byKind={};
  for(const kind of effectKinds){
    const belongs=id=>id.startsWith(kind+'/');
    const ids=[...known].filter(belongs),fields={};
    for(const id of ids)for(const field of Object.keys(facts.get(id)??{}))fields[field]=(fields[field]??0)+1;
    byKind[kind]={known:ids.length,withFields:ids.filter(id=>facts.has(id)).length,
      withEffect:ids.filter(id=>effects.has(id)).length,pending:[...pending].filter(belongs).length,fields};
  }
  const snapshots=catalogs.map(c=>{
    if(!indexKinds.includes(c?.kind) || !Number.isSafeInteger(c.total) || c.total<1 ||
       !Number.isSafeInteger(c.unlocked) || c.unlocked<0 || c.unlocked>c.total ||
       !Array.isArray(c.visible) || c.visible.length>c.total)throw Error('invalid-catalog-snapshot');
    const seen=new Set(),lockedKnown=[],unlockedMissing=[],missingText=[];
    let unlockedSeen=0,lockedSeen=0,matched=0,withEffect=0;
    for(const entry of c.visible){
      const kind=entry?.kind??c.kind;
      if(!validName(entry?.name) || kind!==c.kind && !(c.kind==='currency-equipment' && kind==='consumable') ||
          ![true,false,undefined].includes(entry?.unlocked))throw Error('invalid-catalog-member');
      const id=key(kind,entry.name);
      if(seen.has(id))throw Error('duplicate-catalog-member');
      seen.add(id);
      if(known.has(id))matched++;
      if(effects.has(id))withEffect++;
      else missingText.push(entry.name);
      if(entry.unlocked===true){
        unlockedSeen++;
        if(!known.has(id))unlockedMissing.push(entry.name);
      }else if(entry.unlocked===false){
        lockedSeen++;
        if(known.has(id))lockedKnown.push(entry.name);
      }
    }
    if(unlockedSeen>c.unlocked || lockedSeen>c.total-c.unlocked)throw Error('inconsistent-catalog-unlocks');
    return {kind:c.kind,total:c.total,unlocked:c.unlocked,visible:seen.size,unlockedSeen,lockedSeen,
      matched,withEffect,complete:seen.size===c.total,lockedKnown,unlockedMissing,missingText};
  });
  // The equipment page includes the consumable tab. A separate snapshot of
  // that tab is useful, but adding its denominator again would overstate the total.
  const mixed=snapshots.some(s=>s.kind==='currency-equipment') && snapshots.some(s=>s.kind==='consumable');
  let catalogTotals=null;
  if(snapshots.length && !mixed){
    const sum=fn=>snapshots.reduce((n,s)=>n+fn(s),0);
    const total=sum(s=>s.total),visible=sum(s=>s.visible);
    if(!Number.isSafeInteger(total))throw Error('invalid-catalog-snapshot');
    catalogTotals={total,visible,unseen:total-visible,unlocked:sum(s=>s.unlocked),
      matched:sum(s=>s.matched),withEffect:sum(s=>s.withEffect),
      lockedKnown:sum(s=>s.lockedKnown.length),unlockedMissing:sum(s=>s.unlockedMissing.length),
      unknownStatus:sum(s=>s.visible-s.lockedSeen-s.unlockedSeen)};
  }
  return {readOnly:true,version:db.version,known:known.size,withFields:facts.size,
    withEffect:effects.size,pending:pending.size,byKind,snapshots,catalogTotals};
}

// Every profile sharing a plugin home sees the same deltas. No screenshots,
// paths, account keys, collection counters or build data enter the file.
export function createCurrencyIndex(file,gameVersion=version) {
  // The embedded catalog remains a historical reference. In a new client,
  // record a confirmed fact even if it happens to equal last version's value.
  const seeded=gameVersion===data.version;
  let queue = Promise.resolve();
  async function transact(request) {
    if (!supportsCurrencyIndex(request) || request.version!==gameVersion) throw Error('unverified-currency-season');
    const {op='status',kind,name,confirmed} = request;
    let db = empty(gameVersion), initial = true;
    if (file) {
      try {
        db = JSON.parse(await readFile(file,'utf8'));
        if (!validDisk(db,gameVersion)) throw Error('invalid-currency-index');
        initial = false;
      } catch (e) { if (e.code!=='ENOENT') throw e; }
    }
    const before = JSON.stringify(db);
    const lookup = (kind, name) => {
      const id=key(kind,name);
      const base=seeded?seed.get(id):undefined;
      const delta=db.entries.find(r=>key(r.kind,r.name)===id);
      if (!base && !delta) return null;
      return { kind, name:base?.zh ?? delta.name, fields:structuredClone({...base?.fields,...delta?.fields}) };
    };
    const need = [], learned = [];
    if(op==='coverage'){
      const reference=await standardIndex(file,{...request,op:'reference'});
      return coverage(db,reference,seeded,request.catalogs);
    }
    if(op==='directory'){
      // One consistent set of displayable game facts. Do not expose sightings,
      // account unlocks, attribution, per-run data or internal scoring rules.
      if(!effectScope(request))throw Error('unverified-currency-season');
      const facts=new Map(db.entries.map(({kind,name,fields})=>
        [key(kind,name),{kind,name,fields:structuredClone(fields)}]));
      for(const {kind,name,effect} of await standardIndex(file,{...request,op:'reference'})){
        const id=key(kind,name);
        facts.set(id,{...(facts.get(id)??{kind,name,fields:{}}),effect});
      }
      return [...facts.values()];
    }
    if (op==='reference' || op==='recordEffects')return standardIndex(file,request);
    if (op==='lookup' || op==='lookupMany') {
      // Resolve the whole visible set from one journal read. Repeated names
      // and unknown cards retain their positions. Looking never records a sighting.
      const items=op==='lookup'?[{kind,name}]:request.items;
      if (!Array.isArray(items) || !items.length || items.length>100 || ![...items].every(r=>
          effectKinds.has(r?.kind) && validName(r.name) &&
          Object.keys(r).every(k=>k==='name'||k==='kind')))throw Error('invalid-index-query');
      const reference=await standardIndex(file,{...request,op:'reference'});
      const effects=new Map(reference.map(r=>[key(r.kind,r.name),r]));
      const resolved=items.map(({kind,name})=>{
        const current=lookup(kind,name),standard=effects.get(key(kind,name));
        return standard?{...(current??{kind,name:standard.name,fields:{}}),standard:structuredClone(standard)}:current;
      });
      return op==='lookup'?resolved[0]:resolved;
    }
    if (op==='context') {
      const context=structuredClone(db.entries);
      if(request.kind==='investment' && effectScope(request)) {
        const rows=await standardIndex(file,{...request,op:'reference'});
        for(const row of rows) {
          if(row.kind!=='investment' || standardCard(request,row.kind,row.name))continue;
          const match=context.find(r=>key(r.kind,r.name)===key(row.kind,row.name));
          if(match)match.standard=row;
          else context.push({kind:row.kind,name:row.name,source:'in-game',fields:{},standard:row});
        }
      }
      return context;
    }
    if (op==='checked') {
      if (confirmed!==true || !indexKinds.includes(kind)) throw Error('unverified-index-check');
      if (!db.checked.includes(kind)) db.checked.push(kind);
    } else if (op==='record') {
      if (!file || confirmed!==true || !Array.isArray(request.entries) || !request.entries.length ||
          request.entries.length>100 || ![...request.entries].every(validRow)) throw Error('unverified-index-entry');
      const changedKeys=new Set();
      for (const row of request.entries) {
        const id=key(row.kind,row.name);
        if (changedKeys.has(id)) throw Error('duplicate-index-entry');
        changedKeys.add(id);
        const existing=lookup(row.kind,row.name)?.fields ?? {};
        const updates=Object.entries(row.fields).filter(([k,v])=>JSON.stringify(existing[k])!==JSON.stringify(v));
        if (updates.some(([k])=>Object.hasOwn(existing,k)) && request.replaceConfirmed!==true)
          throw Error('currency-index-conflict');
        const prior=db.entries.find(r=>key(r.kind,r.name)===id);
        if (updates.length) {
          const next={...row,fields:{...prior?.fields,...Object.fromEntries(updates)}};
          if (prior) db.entries[db.entries.indexOf(prior)]=next;
          else db.entries.push(next);
          learned.push(row.name);
        }
        db.pending=db.pending.filter(p=>key(p.kind,p.name)!==id);
      }
    } else if (op==='observe') {
      if (!Array.isArray(request.seen) || !request.seen.every(validPending)) throw Error('invalid-index-sighting');
      for (const p of request.seen) {
        const id=key(p.kind,p.name);
        if (lookup(p.kind,p.name) || db.pending.some(x=>key(x.kind,x.name)===id)) continue;
        db.pending.push(p);
        need.push(p);
      }
    } else if (op!=='status') throw Error('invalid-index-operation');
    const changed=before!==JSON.stringify(db);
    if (file && (changed || initial))await writeJournal(file,db);
    const remaining=indexKinds.filter(k=>!db.checked.includes(k));
    return {readOnly:true,firstUse:initial,version:gameVersion,referenceVersion:data.version,
      seeded:seeded?seed.size:0,counts:counters(seeded?rows:[]),recorded:counters(db.entries),remaining,
      next:remaining.length?'check-data-bank':db.pending.length?'review-new':'guide',
      pending:db.pending,added:need,learned,updated:changed};
  }
  return request=>{
    const input=structuredClone(request);
    const p=queue.then(()=>transact(input));
    queue=p.catch(()=>{});
    return p;
  };
}

export function currencySightings(view) {
  if (view?.ui?.covered || view?.assist || view?.pendingChoice || view?.quickEquip) return [];
  let items,kind;
  if (view?.kind==='preparation' && view.family==='currency' && view.shopOpen && view.shop?.complete) {
    items=view.shop.offers; kind='lineup-character';
  } else if (view?.kind==='currencyIndex' && view.readOnly && validName(view.name)) {
    kind=view.category;
    if (kind==='currency-equipment' && seed.has(key('consumable',view.name))) kind='consumable';
    if (!indexKinds.includes(kind)) return [];
    items=[{name:view.name}];
  } else if (view?.kind==='strategy' && view.choiceKind==='investment' && view.complete) {
    items=view.candidates; kind='investment';
  }
  // Recognizers only supply public vocabulary. Do not persist unrecognized OCR.
  if (!Array.isArray(items) || !items.every(t=>validName(t?.name))) return [];
  return items.map(({name})=>({kind,name}));
}

// Only the caller can distinguish a hand-read page from a hypothetical
// comparison. The latter must leave the running journal alone.
export function reviewedCurrencyOptions(frame){
  if(frame?.observed!==true || frame.family!=='currency' || !supportsCurrencyIndex(frame) ||
      !['standard','overclock'].includes(frame.runMode) || frame.assist || frame.ui?.covered ||
      !Array.isArray(frame.candidates))return [];
  const found=new Map();
  const add=(kind,name)=>{
    if(!validName(name))return;
    const id=key(kind,name);
    // Never use a supplied account nickname as a new public character.
    if(kind==='lineup-character' && !seed.has(id))return;
    found.set(id,{kind,name:seed.get(id)?.zh??name});
  };
  if(frame.kind==='investment'){
    for(const c of frame.candidates)add('investment',c?.name);
  }else if(['shop','supply'].includes(frame.kind)){
    for(const c of frame.candidates){
      add('lineup-character',c?.name);
      if(frame.kind==='supply')add('currency-equipment',c?.equipment);
    }
  }else if(['equipment','plot-armor'].includes(frame.kind)){
    // The candidates here are possible wearers. The items are separate.
    const kind=frame.kind==='equipment'?'currency-equipment':'plot-armor';
    add(kind,frame.state?.item);
    if(Array.isArray(frame.visibleItems))for(const item of frame.visibleItems)add(kind,item);
  }
  return [...found.values()];
}

// Keep the entire shelf, including offers the planner does not buy. Do not
// hand the journal a frame, a user-provided roster, or any decision trace.
// One valid name is a lead. A price needs two independent reads of the
// same slot in a complete shop AND agreement with the reference catalog.
export function createCurrencyDiscovery(scope,index) {
  if(typeof index!=='function' || !supportsCurrencyIndex(scope))return;
  const book={version:scope.version,season:scope.season};
  const sightings=new Map(),confirmed=new Map(),positions=new Map(),specials=new Map();
  let last=-1,prior;
  function observe(view,observation) {
    const {auth,blocker,capturedAt,screenVerified}=observation??{};
    if(auth!=='ready'||blocker!=='none'||screenVerified!==true||
       !Number.isSafeInteger(capturedAt)||capturedAt<=last||view?.assist||
       view?.ui?.covered||view?.pendingChoice||view?.quickEquip){
      prior=undefined;
      return;
    }
    last=capturedAt;
    for(const lead of currencySightings(view))sightings.set(key(lead.kind,lead.name),lead);
    const shop=view?.shop;
    if(view?.kind!=='preparation'||view.family!=='currency'||view.shopOpen!==true||
       !shop?.readOnly||!Array.isArray(shop.offers)){prior=undefined;return;}
    // Include unbought and rerolled items in the batch receipt. Quotes
    // are observations only; never change a unit's normal shop cost or
    // turn an unfamiliar discount into a permanent effect description.
    if(effectScope(scope) && !view.placement?.warnings?.length){
      for(const card of witnessedRedShelf(shop)?.cards??[]){
        if(!card.name || !shop.unresolved?.includes(card.id))continue;
        const item=specials.get(card.name)??{kind:'shop-effect',name:card.name,quotes:[]};
        if(card.quote!==undefined && !item.quotes.includes(card.quote))item.quotes.push(card.quote);
        specials.set(card.name,item);
      }
    }
    const current=new Map();
    for(const o of shop.offers){
      if(!/^s[1-5]$/.test(o?.id)||!validName(o.name))continue;
      const kind='lineup-character',id=key(kind,o.name),known=seed.get(id);
      if(!known || known.fields.shopCost!==o.cost)continue;
      const name=known.zh;
      // Other unreadable slots must not discard a clearly matched card.
      sightings.set(id,{kind,name});
      if(!shop.complete || shop.unresolved?.length)continue;
      const rows=book.version==='4.8' && shop.language==='zh'?witnessedOfferRows(shop,o):undefined;
      current.set(o.id,{id,rows,shop});
      const old=prior?.cards.get(o.id);
      if(old?.id===id && capturedAt-prior.at<=2000){
        confirmed.set(id,{kind,name,source:'in-game',fields:{shopCost:o.cost}});
        if(rows && old.shop!==shop && rows.join()===old.rows?.join()){
          // A disagreement anywhere in this batch discards only the row fact.
          const same=!positions.has(id) || positions.get(id)?.join()===rows.join();
          positions.set(id,same?rows:null);
        }
      }
    }
    prior={at:capturedAt,cards:current};
  }
  async function flush(){
    const observed=specials.size?{specials:[...specials.values()]}:{};
    if(!sightings.size)return specials.size?{readOnly:true,seen:0,...observed}:undefined;
    const seen=[...sightings.values()];
    try {
      let status=await index({...book,op:'observe',seen});
      const added=status.added;
      const entries=[...confirmed.values()];
      if(positions.size){
        const known=new Map((await index({...book,op:'context'})).map(r=>[key(r.kind,r.name),r.fields]));
        for(const card of entries){
          const id=key(card.kind,card.name),rows=positions.get(id);
          if(rows && !known.get(id)?.positions)card.fields.positions=rows;
        }
      }
      if(entries.length)status=await index({...book,op:'record',confirmed:true,entries});
      return {readOnly:true,...observed,next:status.next,seen:seen.length,added:added.filter(p=>
        !confirmed.has(key(p.kind,p.name))),learned:status.learned};
    } catch {
      // A conflicting price or unreadable journal never changes the
      // execution outcome and never authorizes a second transaction.
      return {readOnly:true,...observed,next:'review-storage',seen:seen.length};
    }
  }
  return {observe,flush};
}
