// A one-way preview of verified navigation observations. The viewer has no
// window handle, session identity, action tickets, input bridge or network.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export function previewFeed(output, now = Date.now) {
  let open = true, busy = false, queued, started, last, sent = 0, skipped = 0;
  const disable = () => { open = false; queued = undefined; };
  output.on('error', disable);
  output.on('close', disable);
  function send(info) {
    if (!open) return;
    if (busy) {
      if (queued) skipped++;
      queued = info;
      return;
    }
    if (now() - info.at > 1500) { skipped++; return; }
    busy = true;
    sent++;
    try {
      output.write(JSON.stringify({...info,jpeg:info.jpeg.toString('base64')})+'\n', error=>{
        busy = false;
        if (error) return disable();
        const next = queued;
        queued = undefined;
        if (next) send(next);
      });
    } catch { disable(); }
  }
  return {
    start() { started=now(); last=undefined; queued=undefined; },
    input(action) { last = action; },
    frame(jpeg, v) {
      const at=v?.capturedAt;
      if (!open || started === undefined || !v?.verified || v.covered!==false || v.mode ||
          !Number.isSafeInteger(at) || at<started || at>now() || !Buffer.isBuffer(jpeg) ||
          jpeg.length<4 || jpeg.length>1500000 || jpeg.readUInt16BE(0)!==0xffd8 ||
          jpeg.readUInt16BE(jpeg.length-2)!==0xffd9) return;
      const pct = n => Number.isFinite(n) && n>0 && n<1 ? n : -1;
      const key = last?.kind==='stride'?'W':last?.key;
      const small = (n,limit) => Number.isInteger(n) && n>=0 && n<=limit ? n : 0;
      send({at,elapsed:at-started,x:pct(v.x),y:pct(v.y),meters:small(v.meters,999),
        key:['W','A','S','D'].includes(key)?key:'',dx:Number.isInteger(last?.dx) && Math.abs(last.dx)<=120?last.dx:0,
        hold:small(last?.ms,660), jpeg});
    },
    stats() {return {sent,skipped,open};},
    close() { disable(); output.end(); },
  };
}

export async function openTravelWatch({check=false}={}) {
  if (process.platform!=='win32') throw Error('windows-required');
  const dir=await mkdtemp(join(tmpdir(),'rail-watch-'));
  const exe=join(dir,'RouteView.exe');
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  async function clean() {
    await unlink(exe).catch(e=>{if(e.code!=='ENOENT')throw e;});
    await rmdir(dir);
  }
  try {
    await promisify(execFile)(compiler,['/nologo','/platform:x64','/target:exe','/codepage:65001',
      '/out:'+exe,fileURLToPath(new URL('./windows/RouteView.cs',import.meta.url))],{windowsHide:true});
  } catch (err) { await clean(); throw err; }
  const child = spawn(exe,check?['--check']:[],{windowsHide:true,stdio:['pipe',check?'pipe':'ignore','ignore']});
  let report='';
  child.stdout?.on('data',d=>{if(report.length<2048)report+=d;});
  child.on('error',()=>child.stdin.destroy());
  const ended=new Promise(resolve=>child.once('close',resolve));
  const feed=previewFeed(child.stdin);
  return {...feed,async close(){
    feed.close();
    const timer=setTimeout(()=>child.kill(),3000);
    const code=await ended;
    clearTimeout(timer);
    await clean();
    return {...feed.stats(),code,...(check&&code===0?JSON.parse(report):{})};
  }};
}
