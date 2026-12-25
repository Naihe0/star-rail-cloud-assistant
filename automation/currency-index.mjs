// Shared game facts only. A shop sighting is a lead, never evidence of
// ownership, an unlock, an upgrade or permission to interact with a control.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import data from './content/local-records.mjs';
import { supportsCurrencySeason } from './currency.mjs';
import { standardCard, standardCards } from './currency-standard.mjs';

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
    if (op==='reference')return standardCards(request);
    if (op==='lookup') {
      // One-shot store cards have no inventory slot. Keep their definitions
      // mode-specific and out of the persistent data-bank categories.
      if (kind==='shop-effect' && validName(name)) {
        const standard=standardCard(request,kind,name);
        return standard?{kind,name,fields:{},standard}:null;
      }
      if (!validPending({kind,name})) throw Error('invalid-index-query');
      const current=lookup(kind,name);
      const standard=standardCard(request,kind,name);
      return standard?{...(current??{kind,name,fields:{}}),standard}:current;
    }
    if (op==='context') return db.entries.map(r=>structuredClone(r));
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
    if (file && (changed || initial)) {
      await mkdir(dirname(file),{recursive:true});
      const tmp=file+'.'+randomUUID()+'.tmp';
      await writeFile(tmp,JSON.stringify(db,null,2)+'\n',{flag:'wx',mode:0o600});
      await rename(tmp,file);
    }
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
  const sightings=new Map(),confirmed=new Map();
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
    const current=new Map();
    for(const o of shop.offers){
      if(!/^s[1-5]$/.test(o?.id)||!validName(o.name))continue;
      const kind='lineup-character',id=key(kind,o.name),known=seed.get(id);
      if(!known || known.fields.shopCost!==o.cost)continue;
      const name=known.zh;
      // Other unreadable slots must not discard a clearly matched card.
      sightings.set(id,{kind,name});
      if(!shop.complete || shop.unresolved?.length)continue;
      current.set(o.id,id);
      if(prior?.cards.get(o.id)===id && capturedAt-prior.at<=2000){
        confirmed.set(id,{kind,name,source:'in-game',fields:{shopCost:o.cost}});
      }
    }
    prior={at:capturedAt,cards:current};
  }
  async function flush(){
    if(!sightings.size)return;
    const seen=[...sightings.values()];
    try {
      let status=await index({...book,op:'observe',seen});
      const added=status.added;
      const entries=[...confirmed.values()];
      if(entries.length)status=await index({...book,op:'record',confirmed:true,entries});
      return {readOnly:true,next:status.next,seen:seen.length,added:added.filter(p=>
        !confirmed.has(key(p.kind,p.name))),learned:status.learned};
    } catch {
      // A conflicting price or unreadable journal never changes the
      // execution outcome and never authorizes a second transaction.
      return {readOnly:true,next:'review-storage',seen:seen.length};
    }
  }
  return {observe,flush};
}
