import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, readdir, unlink, rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run=promisify(execFile);
const path=name=>fileURLToPath(new URL(name,import.meta.url));
const windows=name=>path('../native/windows/'+name);

test('End verifies the same logged-off child and receipt before reporting success',async()=>{
  const [host,controller,store,isolation]=await Promise.all(
    ['Host.cs','control.ps1','Host.SessionMarkers.cs','Isolation.cs'].map(n=>readFile(windows(n),'utf8')));
  assert.match(host,/markers\.BeforeConnect\(\);[\s\S]*steam\.Begin\(/);
  assert.match(host,/CaptureMarkers\(child,epoch\)[\s\S]*Isolation\.CheckPair[\s\S]*WTSLogoffSession\(IntPtr.Zero,child,false\)/);
  assert.match(host,/CaptureMarkers\(candidate,logged\)[\s\S]*WTSLogoffSession\(IntPtr.Zero,candidate,true\)/);
  assert.match(host,/while \(!markers\.Complete\(Isolation\.Id,logoffRequested\)\)[\s\S]*logoffRequested \? 20000 : 2500[\s\S]*Thread\.Sleep\(150\)[\s\S]*end-verified child=/);
  assert.match(store,/if \(!ending\) return CompleteChecked\(console,loggedOff\)/);
  assert.match(store,/try \{ return loggedOff\(id\); \}[\s\S]*if \(error.NativeErrorCode!=5\) throw;/);
  assert.match(controller,/end-verified child=[^\r\n]+binding\.Child[^\r\n]+binding\.Epoch/);
  assert.match(controller,/SessionMarkersPending=/);
  assert.doesNotMatch(controller,/-notmatch 'end-requested'/);
  assert.match(isolation,/bool LoggedOff[\s\S]*child==ConsoleId\(\)[\s\S]*ConnectionState\(child\); return false;[\s\S]*p\.SessionId==child/);
  assert.doesNotMatch(store,/DeleteSubKeyTree|CreateSubKey|DeleteValue|SetValue|Registry\.LocalMachine|StartupApproved/);
  assert.match(store,/session\.DeleteSubKey\(name,true\)/);
});

test('Windows private registry hive exercises marker ownership, disconnect, logoff and crash recovery',
  {skip:process.platform!=='win32'},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'rail-markers-'));
    const exe=join(dir,'MarkerTests.exe');
    const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    try {
      await run(compiler,['/nologo','/target:exe','/platform:x64','/reference:System.Security.dll','/out:'+exe,
        windows('Host.SessionMarkers.cs'),path('windows/SessionMarkerTests.cs')],{windowsHide:true});
      const {stdout}=await run(exe,[],{windowsHide:true,timeout:20000});
      assert.match(stdout.trim(),/^verified [0-9]+$/);
      assert.ok(Number(stdout.trim().split(' ')[1])>=50);
    } finally {
      for(const name of await readdir(dir)){
        if(/^(MarkerTests\.exe|fixture\.dat(?:\.LOG[12]?)?|session-markers\.pending(?:\.[a-f0-9]+\.tmp)?)$/i.test(name))
          await unlink(join(dir,name));
      }
      await rmdir(dir);
    }
  });
