// One local choice. A setting selects the controller, never a movement ticket.
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const nativeFeaturesFile = new URL('../.local/native/features.json',import.meta.url);
const allowed = new Set(['uiObjectAssist','pauseSteamStartup','pauseAllUserStartup','lumineTakeover','pauseVendorTasks','reuseVendorGuard']);
export function validateFeatures(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      Object.entries(settings).some(([key,v])=>!allowed.has(key) || typeof v !== 'boolean') ||
      (settings.pauseVendorTasks && !settings.pauseAllUserStartup) ||
      (settings.reuseVendorGuard && !settings.pauseVendorTasks))
    throw TypeError('invalid-native-features');
  return settings;
}
export async function readNativeFeatures(file=nativeFeaturesFile) {
  let raw;
  try { raw=await readFile(file,'utf8'); }
  catch (e) { if (e.code==='ENOENT' && file===nativeFeaturesFile) return {}; throw e; }
  const settings=JSON.parse(raw.replace(/^\uFEFF/,''));
  if (settings?.lumineMode !== undefined || settings?.travelLumineMode !== undefined)
    throw Error('旧版导航设置已停用。请运行 node native/lumine-toggle.mjs on 或 off。');
  return validateFeatures(settings);
}
export async function setLumineTakeover(value, file=nativeFeaturesFile) {
  if (typeof value!=='boolean') throw TypeError('expected-boolean-takeover');
  const path=file instanceof URL ? fileURLToPath(file) : file;
  const raw=await readFile(path,'utf8').catch(e=>{ if(e.code!=='ENOENT') throw e; });
  const settings=JSON.parse(raw===undefined?'{}':raw.replace(/^\uFEFF/,''));
  if (settings && typeof settings==='object') {
    delete settings.lumineMode;
    delete settings.travelLumineMode;
  }
  validateFeatures(settings);
  settings.lumineTakeover=value;
  await mkdir(dirname(path),{recursive:true});
  const tmp=path+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,JSON.stringify(settings,null,2)+'\n',{flag:'wx'});
  try {
    if (raw===undefined) {
      await writeFile(path,JSON.stringify(settings,null,2)+'\n',{flag:'wx'});
    } else {
      if ((await readFile(path,'utf8'))!==raw) throw Error('settings-changed');
      await rename(tmp,path);
    }
  } finally { await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;}); }
  return value;
}
export function liveNavigation(q, enabled) {
  if (typeof enabled!=='boolean' || !q || typeof q!=='object' || Array.isArray(q)) throw TypeError('invalid-navigation');
  for (const key of ['controller','inputMode','lumineMode','travelLumineMode','assist','shadow','advise',
    'policy','journey','openJourney','instant']) {
    if (Object.hasOwn(q,key)) throw Error('choose-lumine-with-local-toggle-only');
  }
  if (q.clearance?.assist!==undefined) throw Error('retired-adviser');
  return enabled ? {...q,controller:'lumine',inputMode:'continuous'} : {...q};
}

if (import.meta.main) {
  const [arg='status',...extra]=process.argv.slice(2);
  if (!['on','off','status'].includes(arg) || extra.length) throw Error('node native/lumine-toggle.mjs [on|off|status]');
  const on=arg==='status' ? (await readNativeFeatures()).lumineTakeover===true : await setLumineTakeover(arg==='on');
  console.log('Lumine 2 整段寻路接管'+(on?'已开启':'已关闭')+'。新寻路会话生效。');
}
