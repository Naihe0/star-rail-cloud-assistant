import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rmdir, unlink, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const local = name => fileURLToPath(new URL(name, import.meta.url));
const native = name => local('../native/windows/'+name);

test('isolated guide shutdown can only request a normal close of the original game',async()=>{
  const game=await readFile(native('Worker.Game.cs'),'utf8');
  const pipe=await readFile(native('Worker.Pipe.cs'),'utf8');
  const client=await readFile(local('../native/client.mjs'),'utf8');
  const close=game.slice(game.indexOf('static bool CloseGameBehindGuide()'),game.indexOf('static IntPtr GameWindow()'));
  for(const proof of ['Guard();','!RegularDesktop()','!InSession(game.Id,child)',
    'game.StartTime.ToFileTimeUtc()!=startStamp','Process.GetProcessesByName("StarRail").Length!=1',
    '!IsWindowEnabled(hwnd)','!IsWindowVisible(hwnd)','pid!=game.Id','"UnityWndClass"','"Chrome_WidgetWin_1"',
    'browser.SessionId!=child','browser.ProcessName!="chrome"','browser.MainWindowHandle!=fg',
    'browser.StartTime.ToFileTimeUtc()<=startStamp','Isolation.GetForegroundWindow()!=fg','game.MainWindowHandle!=hwnd'])
    assert.ok(close.includes(proof),proof);
  assert.match(close,/return game\.CloseMainWindow\(\);/);
  assert.doesNotMatch(close,/browser\.Close|\.Kill\(|SendInput|SendMessage|PostMessage|SetForegroundWindow|keybd_event|mouse_event/);
  assert.match(pipe,/line=="close-behind-guide" && replayHandle==IntPtr\.Zero\) \{\s+ticket=null;\s+return new \{ok=CloseGameBehindGuide\(\)\}/);
  assert.match(pipe,/line=="close-game" && replayHandle==IntPtr\.Zero\) \{\s+ticket=null;\s+GameWindow\(\);/);
  const caller=client.slice(client.indexOf('export async function closeBehindGuide'),client.indexOf('export async function openNativeSession'));
  assert.match(caller,/expected\.replay!==false[\s\S]*!checkBinding\(expected\)\(identity\)[\s\S]*!checkBinding\(identity\)\(status\)[\s\S]*status\.status!=='window-not-active-in-child'/);
});

test('Windows frame guard checks a live process, its session, image name and exact start time',
  {skip:process.platform!=='win32'},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'rail-frame-check-'));
    const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    const src=join(dir,'Probe.cs'),worker=join(dir,'LocalWorker.cs');
    const exe=join(dir,'IdentityFixture.exe'),other=join(dir,'WrongImage.exe');
    try {
      const code=await readFile(native('Worker.cs'),'utf8');
      assert.ok(code.includes('Isolation.CheckPair(parent,child,epoch);'));
      await writeFile(worker,code.replace('"RailHost.exe"','"IdentityFixture.exe"'));
      await writeFile(src,`using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
namespace RailLocal {
internal static partial class Worker {
    static bool SameSamples(int sw,int sh,int w,int h) {
        var fmt=PixelFormat.Format24bppRgb;
        using(var src=new Bitmap(sw,sh,fmt))
        using(var dst=new Bitmap(w,h,fmt)) {
            var a=src.LockBits(new Rectangle(Point.Empty,src.Size),ImageLockMode.WriteOnly,fmt);
            int pitch=a.Stride;
            byte[] bytes=new byte[pitch*sh];
            new Random(409).NextBytes(bytes);
            Marshal.Copy(bytes,0,a.Scan0,bytes.Length);
            src.UnlockBits(a);
            Resize(src,dst);
            var b=dst.LockBits(new Rectangle(Point.Empty,dst.Size),ImageLockMode.ReadOnly,fmt);
            int stride=b.Stride;
            byte[] result=new byte[stride*h];
            Marshal.Copy(b.Scan0,result,0,result.Length);
            dst.UnlockBits(b);
            double dx=(double)sw/w,dy=(double)sh/h;
            for(int y=0;y<h;y++)for(int x=0;x<w;x++)for(int c=0;c<3;c++) {
                int t=(int)((y+.25)*dy)*pitch,u=(int)((y+.75)*dy)*pitch;
                int l=(int)((x+.25)*dx)*3+c,r=(int)((x+.75)*dx)*3+c;
                int expected=(bytes[t+l]+bytes[t+r]+bytes[u+l]+bytes[u+r]+2)>>2;
                if(result[y*stride+x*3+c]!=expected)return false;
            }
            return true;
        }
    }
    public static int Probe(bool goodName) {
        using(var p=Process.GetCurrentProcess()) {
            int id=p.Id, s=p.SessionId;
            long birth=p.StartTime.ToFileTimeUtc();
            if(MatchesLiveHost(id,s,birth)!=(s>0 && goodName))return 1;
            if(MatchesLiveHost(id,s+1,birth) || MatchesLiveHost(id,s,birth+1))return 2;
            if(InSession(0,s) || InSession(id,s+1) || InSession(id,s)!=(s>0))return 3;
            if(MatchesLiveHost(0,s,birth))return 4;
            if(!SameSamples(1920,1080,1280,720) || !SameSamples(99,51,66,34) ||
               !SameSamples(1919,1080,1280,720) || !SameSamples(1920,1080,1280,721))return 5;
            long due=0;
            if(StraightDragPause(0,ref due)!=18 || due!=18 ||
               StraightDragPause(22,ref due)!=14 || due!=36 ||
               StraightDragPause(151,ref due)!=8 || due!=159 ||
               StraightDragPause(160,ref due)!=17 || due!=177)return 6;
            long tick=0;
            due=0;
            for(int j=0;j<96;j++) {
                tick+=j%7;
                int pause=StraightDragPause(tick,ref due);
                if(pause<8 || pause>18 || tick+pause!=18*(j+1))return 7;
                tick+=pause;
            }
            Console.WriteLine("verified");
            return 0;
        }
    }
}
internal static class Probe {
    public static int Main(string[] args) { return Worker.Probe(args.Length==0); }
}
}`);
      const related=(await readdir(native(''))).filter(s=>/^Worker\..*\.cs$/.test(s));
      const files=[worker,src,...[...related,'Host.Reconnect.cs','Isolation.cs','VendorGuard.cs',
        'VendorTasks.cs','VendorLink.cs'].map(native)];
      const common=['/nologo','/platform:x64','/optimize+','/target:exe','/main:RailLocal.Probe',
        '/codepage:65001','/reference:System.Security.dll'];
      for(const image of [exe,other]){
        const service=image===other;
        const options=service?['/define:RAIL_SERVICE','/reference:System.ServiceProcess.dll',
          ...['Contract.cs','Approved.cs','GameTrust.cs'].map(n=>native('service/'+n))]:[];
        await run(compiler,[...common,'/out:'+image,...options,...files],{windowsHide:true});
        const answer=await run(image,service?['wrong-image']:[],{windowsHide:true});
        assert.equal(answer.stdout.trim(),'verified');
      }
    } finally {
      for(const file of [exe,other,src,worker])await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
      await rmdir(dir);
    }
  });

test('profile guard precedes login, startup writes, game launch and UAC', async () => {
  const load = name => readFile(native(name),'utf8');
  const [ctl, host, worker, game, shared, ps] = await Promise.all(
    ['control.ps1','Host.cs','Worker.cs','Worker.Game.cs','Isolation.cs','profile-guard.ps1'].map(load));
  const before = (code, check, target) => {
    assert.ok(code.includes(check) && code.includes(target) && code.indexOf(check) < code.indexOf(target), check+' before '+target);
  };
  for (const stage of ['build.ps1','pauseSteamStartup','Start-Process','[IO.File]::WriteAllText($gameFile']) {
    before(ctl,"if ($decision -eq 'blocked')",stage);
  }
  before(host,'ProfileGuard.OpensSession(args[0])','File.WriteAllText(LogPath');
  before(host,'ProfileGuard.RequireUnprotected();','StartNewChild(pauseSteam)');
  before(host,'ProfileGuard.RequireUnprotected();','control.Connect();');
  before(host,'apps.Begin(selectedApps);','void TickHost()');
  before(host,'SteamShellEvidence.Completed(shell,apps.WasLaunched)','Note(ready);');
  before(ctl,"if ($decision -eq 'blocked')","($PauseStartupApps -join ',')");
  for(const source of [ctl,host,worker,game,shared])
    assert.doesNotMatch(source,/GameOnlyOnce|connect-game-once|play-once/i);
  before(worker,'ProfileGuard.Current','Dispatch(args[0])');
  before(game,'ProfileGuard.RequireUnprotected();','game=Process.Start(');
  for (const source of [shared,ps]) assert.match(source,/profile-protected\.v1/);
  assert.doesNotMatch(ps,/Start-Process|Set-ItemProperty|\.SetValue\(|Stop-Process|Remove-Item/);
});

test('recovery can only attach an existing, tested game in the original live session', async () => {
  const [ctl,worker,game] = await Promise.all(['control.ps1','Worker.cs','Worker.Game.cs'].map(n=>readFile(native(n),'utf8')));
  const preflight=ctl.slice(ctl.indexOf('if ($resumeOnly) {'),ctl.indexOf('$dispatcher = Start-Process'));
  for(const check of ['$binding.Child -ne $ExistingChild','$game.Count -ne 1','$game[0].Id -ne $ExistingGame',
    'selftest pass session=', 'bound game=', 'steam-startup.pending','user-startup.pending',
    'Get-AuthenticodeSignature','resume-worker $ExistingChild $ExistingGame $birth']) assert.ok(preflight.includes(check),check);
  assert.ok(ctl.includes('if ($resumeOnly -and -not $binding)'));
  assert.ok(preflight.includes('if (-not $resumeOnly) { [IO.File]::WriteAllText($gameFile'));
  const recovery=worker.slice(worker.indexOf('if (resume) {'),worker.indexOf('} else if (ready.Groups[5].Success)'));
  for (const check of ['new ReconnectTarget','target.Epoch!=epoch','target.VerifySession(false)','target.VerifyGame()']) {
    assert.ok(recovery.includes(check),check);
  }
  assert.ok(worker.includes('if(args[1]=="resume-worker" && args.Length!=9) return 2'));
  const binding=game.slice(game.indexOf('if (args.Length==9) {'),game.indexOf('} else if (games.Length==0)'));
  assert.ok(binding.includes('games[0].Id!=pid') && binding.includes('Isolation.GameBirth(pid,child)!=birth'));
  assert.doesNotMatch(binding,/Process\.Start/);
});

test('child inspection waits for pointer and occlusion diagnostics on the bound game', async () => {
  const [ctl, game] = await Promise.all(['control.ps1','Worker.Game.cs'].map(n=>readFile(native(n),'utf8')));
  assert.match(game,/game-active=[\s\S]*game-pointer=[\s\S]*EnumChildWindows\(hwnd,visit,hwnd\)[\s\S]*inspection-complete game=/);
  assert.match(ctl,/\$inspectionTarget = Get-RailPipe 'pipe'[\s\S]*inspection-complete game=[\s\S]*\$inspectionTarget\.pid/);
});

test('controller replacement keeps the original worker until Windows consent and identity checks', async () => {
  const [ctl,worker,game]=await Promise.all(['control.ps1','Worker.cs','Worker.Game.cs'].map(n=>readFile(native(n),'utf8')));
  assert.ok(ctl.includes("if ($ReplaceWorker -and -not $resumeOnly)"));
  const switchCode=ctl.slice(ctl.indexOf('$dispatcher = Start-Process @startArgs'),ctl.indexOf('if (-not $dispatcher.WaitForExit'));
  const stop=switchCode.indexOf('StopWorker $binding.Parent');
  for(const item of ['replace-ready dispatcher=','-not $confirmed','$currentPipe.pipe -ne $priorPipe.pipe',
    '$currentWorkers[0].Id -ne $priorId','Test-Path -LiteralPath $manual']) {
    assert.ok(switchCode.indexOf(item)>0 && switchCode.indexOf(item)<stop,item);
  }
  assert.doesNotMatch(switchCode,/CloseGame|Stop-Process|\bPlay\b/);
  const swap=worker.slice(worker.indexOf('if (replaceWorker>0)'),worker.indexOf('originalGame=String.Format'));
  assert.match(swap,/prior.SessionId!=child[\s\S]*replace-ready dispatcher=[\s\S]*prior.WaitForExit\(15000\)[\s\S]*target.VerifyGame\(\)/);
  assert.doesNotMatch(swap,/\.Kill\(|\.CloseMainWindow\(/);
  const attack=game.slice(game.indexOf('static void FieldAttack'),game.indexOf('static void Act('));
  assert.match(attack,/replayHandle!=IntPtr.Zero[\s\S]*LockedAimPoint[\s\S]*mouseFlags=2[\s\S]*finally[\s\S]*mouseFlags=4/);
  assert.doesNotMatch(attack,/SetCursorPos/);
});

test('a startup trial requires an explicit complete selection and a fresh single-use receipt', async () => {
  const [ctl,host,worker] = await Promise.all(['control.ps1','Host.cs','Worker.cs'].map(n=>readFile(native(n),'utf8')));
  assert.ok(ctl.includes("$Mode -notin 'Connect','Play'"));
  assert.ok(ctl.includes('$PauseStartupApps.Count -ne 9 -or $controller.Count -gt 0'));
  assert.ok(ctl.includes("$StartupTrial -and $argument -ne 'connect-pause-steam'"));
  assert.ok(host.includes('!pauseSteam || target!=null || UserStartupPause.SelectApps(selectedApps).Length!=9'));
  const verified = host.indexOf('!steam.VerifyPaused() || !apps.VerifyPaused(9)');
  assert.ok(verified>0 && verified<host.indexOf('control.Connect();'));
  const shell = host.indexOf('SteamShellEvidence.Completed(shell,apps.WasLaunched)');
  const restored = host.indexOf('RestoreStartup();',shell);
  const token = host.indexOf('ProfileGuard.TrialPath(');
  assert.ok(shell>0 && restored>shell && token>restored && token<host.indexOf('Note(ready);'));
  for(const evidence of ['MatchHost();','ProfileGuard.RequireTrialProfile();','ProfileGuard.TrialPath(Dir,hostPid,epoch)',
    'FileAttributes.ReparsePoint','TimeSpan.FromMinutes(30)','trial-session-changed','FileOptions.DeleteOnClose',
    'steam-startup.pending','user-startup.pending','token.ReadByte()!=10']) assert.ok(worker.includes(evidence), evidence);
});

test('startup preview is separate from login and explicit recovery, with no implicit app list', async () => {
  const [ctl,apps] = await Promise.all(['control.ps1','Host.UserStartup.cs'].map(name=>readFile(native(name),'utf8')));
  const preview = ctl.slice(ctl.indexOf("if ($Mode -eq 'PreviewStartup')"), ctl.indexOf("if ($Mode -eq 'Status')"));
  assert.match(preview,/StartupPreview\]::Count/);
  assert.doesNotMatch(preview,/Start-Process|\.Begin\(|\.RestorePending\(|Set-ItemProperty|Connect/);
  assert.match(ctl,/\[string\[\]\]\$PauseStartupApps,/);
  assert.match(ctl,/UserStartupPending=/);
  assert.match(ctl,/SteamStartupPending=/);
  assert.match(ctl,/if \(\$restoring\) \{ throw 'Let the active host/);
  assert.doesNotMatch(apps,/LocalMachine|OpenSubKey\(Run,\s*true\)|CreateSubKey|Start-Process|Process\.Start/);
  assert.match(apps,/OpenSubKey\(Approval,true\)/);
});

test('Windows profile protection works independently of the active session and Steam setting',
  { skip:process.platform !== 'win32' }, async () => {
    const dir = await mkdtemp(join(tmpdir(),'rail-profile-test-'));
    const exe = join(dir,'Guard.exe');
    const compiler = join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    try {
      await run(compiler,['/nologo','/target:exe','/platform:x64','/out:'+exe,native('Isolation.cs'),
        local('windows/ProfileGuardTests.cs')],{windowsHide:true});
      const result = await run(exe,[],{windowsHide:true});
      assert.equal(result.stdout.trim(),'verified');
      const profile = await run('powershell.exe',['-NoProfile','-NonInteractive','-File',
        local('windows/profile-guard-fixture.ps1'),'-Scratch',dir],{windowsHide:true});
      assert.equal(profile.stdout.trim(),'verified');
    } finally {
      await unlink(exe).catch(e=>{ if(e.code!=='ENOENT') throw e; });
      await rmdir(dir);
    }
  });
