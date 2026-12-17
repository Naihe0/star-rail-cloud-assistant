// Opt-in diagnostic only. Does not start a game, request elevation, or open
// an input-capable native client. Keep evidence out of the training inbox.
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {compareState,verifyCapture} from './check.mjs';

const exec=promisify(execFile);
const [mode='state',id,n,...extra]=process.argv.slice(2);
const count=Number(n??'1');
const bound=['capture','ping','fixture'].includes(mode);
if(extra.length || !bound && mode!=='state' ||
    (bound ? !/^[1-9]\d{0,9}$/.test(id) || Number(id)>0x7fffffff : id!==undefined) ||
    (n!==undefined && (mode!=='capture'|| !/^([1-9]|1[0-2])$/.test(n))))
  throw Error('Usage: node native/background/probe.mjs state | ping <pid> | fixture <pid> | capture <pid> [1-12]');
if(process.platform!=='win32') throw Error('Windows required');
const options={windowsHide:true,maxBuffer:25_000_000,timeout:30000};
const build=fileURLToPath(new URL('build.ps1',import.meta.url));
const exe=(await exec('powershell.exe',['-NoProfile','-NonInteractive','-File',build], options)).stdout.trim();
const folder=new URL('../../.local/background/'+Date.now()+'-'+randomUUID()+'/',import.meta.url);
async function run(...args) {
  let line;
  try { line=(await exec(exe,args,options)).stdout; }
  catch(e) {
    // Never dump binary frames or partial JSON into the console.
    let reason;
    try {reason=JSON.parse(e.stdout).error;} catch {}
    throw Error(reason||'window-probe-failed');
  }
  return JSON.parse(line);
}
const before=await run('state');
if(mode==='state') console.log(JSON.stringify(before));
else {
  if(before.childHosts!==0) throw Error('child-running');
  if(before.gameCount!==1) throw Error('unique-local-game-required');
  const args=[mode,id];
  if(mode==='capture') args.push(String(count));
  const data=await run(...args);
  const after=await run('state');
  let summary, images;
  if(mode==='capture') {
    const checked=await verifyCapture(data, Number(id), count);
    summary={...checked.receipt,...compareState(before,after)};
    images=checked.images;
  } else summary={...data,...compareState(before,after),gameInputVerified:false};
  await mkdir(folder,{recursive:true});
  if(images) {
    await writeFile(new URL('last.jpg',folder),images.at(-1),{flag:'wx'});
    if(images.length>1) await writeFile(new URL('first.jpg',folder),images[0],{flag:'wx'});
  }
  await writeFile(new URL('receipt.json',folder),JSON.stringify({mode,before,after,summary},null,2),{flag:'wx'});
  const {samples,...rest}=summary;
  console.log(JSON.stringify({mode,...rest,samples:Array.isArray(samples)?samples.length:samples,
    directory:fileURLToPath(folder)}));
  if(summary.focusStable!==true||summary.clipStable!==true||!summary.steamProcessUnchanged||
      !summary.defaultAudioUnchanged.every(Boolean)||after.childHosts!==0||
      (mode==='ping' && !summary.reachable)||
      (mode==='fixture' && (!summary.expectedColors||summary.fixtureMessages!==4||summary.coveredOf25!==25)))
    process.exitCode=2;
}
