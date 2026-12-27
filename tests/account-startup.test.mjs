import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,readdir,unlink,rmdir,writeFile,mkdir,rm} from 'node:fs/promises'
import {join,resolve,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {psEnv} from '../plugins/star-rail/lib/suite.mjs'

const run=promisify(execFile)
const src=file=>fileURLToPath(new URL('../native/windows/'+file,import.meta.url))
const localWindows=process.platform==='win32' && process.arch==='x64'
test('current-user protected start checks mode, full inventory, shell completion and recovery before publication',async()=>{
  const [ctl,host,worker,guard]=await Promise.all(['control.ps1','Host.cs','Worker.cs','Host.AccountStartup.cs'].map(file=>readFile(src(file),'utf8')))
  for(const token of ['PreviewStartup -AllUserStartup','pauseAllUserStartup','account-startup.pending','connect-all-user','AccountStartupPending='])assert.ok(ctl.includes(token),token)
  const connect=host.indexOf('control.Connect();')
  assert.ok(host.indexOf('else StartNewChild(pauseSteam);')<host.indexOf('!account.VerifyPaused()') && host.indexOf('!account.VerifyPaused()')<connect)
  const done=host.indexOf('SteamShellEvidence.Completed(shell,account.WasLaunched)')
  const restored=host.indexOf('RestoreStartup();',done)
  assert.ok(connect>0&&done>connect&&restored>done&&host.indexOf('!account.Restored')>restored)
  assert.ok(host.indexOf('!account.Restored')<host.indexOf('ProfileGuard.TrialPath('))
  assert.match(host,/if \(allUserStartup\) account\.Begin\(\);\s*else \{/)
  assert.match(worker,/account-startup.pending/)
  assert.match(worker,/reader\.ReadByte\(\)!=0x41/)
  assert.doesNotMatch(guard,/Registry\.LocalMachine|CreateSubKey|Process\.Start|Set-ItemProperty|DeleteSubKey|Schedule\.Service|TaskScheduler|OpenSubKey\(Root\+"Run",true\)/)
  assert.match(guard,/FileMode.CreateNew/)
  assert.match(guard,/if\(after==null \|\| !SignInEntry.Same\(next,after.State\)/)
})

test('Windows uses an app-private registry hive to verify dynamic pause, readback, conflicts, rollback and crash recovery',
{skip:!localWindows},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'rail-signin-'))
  const exe=join(dir,'AccountTests.exe')
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
  try{
    await run(compiler,['/nologo','/target:exe','/platform:x64','/out:'+exe,src('Host.AccountStartup.cs'),
      fileURLToPath(new URL('windows/AccountStartupTests.cs',import.meta.url))],{windowsHide:true})
    const {stdout}=await run(exe,[],{windowsHide:true,timeout:20000})
    assert.match(stdout.trim(),/^verified [0-9]+$/)
    assert.ok(Number(stdout.split(' ')[1])>=75)
  }finally{
    const folder=join(dir,'Startup')
    for(const item of ['Future.lnk','desktop.ini'])await unlink(join(folder,item)).catch(e=>{if(e.code!=='ENOENT')throw e})
    await rmdir(folder).catch(e=>{if(e.code!=='ENOENT')throw e})
    for(const name of await readdir(dir))await unlink(join(dir,name))
    await rmdir(dir)
  }
})

test('Windows PowerShell routes dynamic starts only with current consent and a clean last-minute preview',
{skip:!localWindows},async t=>{
  // Exercise the actual parameter checks in a throwaway copy that ENDS before
  // Start-Process. No host, game or registry implementation is present here.
  const base=resolve(tmpdir())
  const dir=await mkdtemp(join(base,'rail-preamble-'))
  t.after(async()=>{
    assert.equal(dirname(dir),base)
    assert.match(basename(dir),/^rail-preamble-[A-Za-z0-9]{6}$/)
    await rm(dir,{recursive:true,force:true})
  })
  const folder=join(dir,'native','windows')
  const prefs=join(dir,'.local','native')
  const active=join(dir,'StarRailNative','active')
  for(const d of [folder,prefs,active])await mkdir(d,{recursive:true})
  const raw=await readFile(src('control.ps1'),'utf8')
  const end=raw.indexOf('    $process = Start-Process')
  assert.ok(end>raw.indexOf("$argument = 'connect-all-user'"))
  const code=raw.slice(0,end)
    .replace(/^\$controller = .*$/m,'$controller = @()')
    .replace(/^\$game = .*$/m,'$game = @()')
    .replace(/@\(Get-Process -Name RailVendorGuard,RailWorker[^)]*?\)\.Count/, '[int]$env:FIXTURE_ACTIVE')
    .replace('$signed = Get-AuthenticodeSignature -LiteralPath $saved', [
      '$cert = [pscustomobject]@{}',
      "                $cert | Add-Member ScriptMethod GetNameInfo { return $env:FIXTURE_PUBLISHER }",
      '                $signed = [pscustomobject]@{ Status=$env:FIXTURE_SIGNED; SignerCertificate=$cert }'
    ].join('\n'))
    .replace(/^\s*if \(-not \('RailLocal.AccountStartupSummary'.*$/m,'')
    .replace(/    if \(-not \('RailLocal\.VendorPreview'[\s\S]*?    \[RailLocal\.VendorPreview\]::Preview\(\)/,
      '    [pscustomobject]@{ReadOnly=$true;Unknown=[int]$env:FIXTURE_VENDOR;WouldPause=1;Disabled=0;Missing=1}')
    .replace('[RailLocal.AccountStartupSummary]::Preview()',
      '[pscustomobject]@{ReadOnly=$true; Unknown=$env:FIXTURE_UNKNOWN -as [int]; WouldPause=19}')
  assert.doesNotMatch(code,/Start-Process|RailHost\.exe|RailWorker\.exe|AccountStartupSummary|\.Connect\(/)
  const guard=await readFile(src('profile-guard.ps1'),'utf8')
  const copy=guard.slice(guard.indexOf('function Test-RailProfileGuard'),guard.indexOf('function Enable-RailProfileGuard'))+
    guard.slice(guard.indexOf('function Get-RailProfileDecision'),guard.indexOf('function Get-RailStartupOutcome'))
  await writeFile(join(folder,'profile-guard.ps1'),"function Get-RailProfileGuardPath { Join-Path $env:LOCALAPPDATA 'sample-guard' }\n"+copy)
  await writeFile(join(folder,'build.ps1'),"return $PSScriptRoot\n")
  await writeFile(join(folder,'service.ps1'),"if ($args[0] -ne 'Check') {throw 'unexpected maintenance'};return $env:FIXTURE_SERVICE\n")
  await writeFile(join(folder,'preflight.ps1'),code+"  if ($serviceBin) { return 'service '+$argument };return $argument\n}\n")
  const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const fixture=join(dir,'test.ps1')
  await writeFile(fixture,[
    "$ErrorActionPreference='Stop'",
    "$ctl=Join-Path $PSScriptRoot 'native/windows/preflight.ps1'",
    "$prefs=Join-Path $PSScriptRoot '.local/native/features.json'",
    "$guard=Join-Path $PSScriptRoot 'sample-guard'",
    "$pending=Join-Path $PSScriptRoot 'StarRailNative/active/account-startup.pending'",
    "function Invoke-TestPreflight { & $ctl Connect -AllUserStartup -StartupTrial -Hold }",
    "function Assert-TestDenial([scriptblock]$TryIt,[string]$Why) {",
    "  try { $null=& $TryIt } catch { if ($_.Exception.Message.Contains($Why)) { return } throw }",
    "  throw ('Unexpected acceptance for '+$Why)",
    "}",
    "Assert-TestDenial { Invoke-TestPreflight } 'precondition failed'",
    "[IO.File]::WriteAllText($guard,'fixture')",
    "Assert-TestDenial { Invoke-TestPreflight } 'must match'",
    "[IO.File]::WriteAllText($prefs,'{\"pauseAllUserStartup\":true}')",
    "Assert-TestDenial { & $ctl Connect -AllUserStartup } 'explicitly protected'",
    "Assert-TestDenial { & $ctl Connect -AllUserStartup -StartupTrial -PauseStartupApps Chrome } 'explicitly protected'",
    "$env:FIXTURE_UNKNOWN='1'",
    "Assert-TestDenial { Invoke-TestPreflight } 'Unrecognized sign-in settings'",
    "$env:FIXTURE_UNKNOWN='0'",
    "if ((Invoke-TestPreflight) -cne 'connect-all-user startup-trial') {throw 'unexpected route'}",
    "function Invoke-PreparedPreflight { & $ctl Connect -AllUserStartup -StartupTrial -PrepareGame -Hold }",
    "$env:FIXTURE_SERVICE='absent'",
    "Assert-TestDenial { & $ctl Connect -AllUserStartup -StartupTrial -UseService } 'UseService requires'",
    "Assert-TestDenial { & $ctl CloseCiscoNotice } 'explicit approval'",
    "Assert-TestDenial { & $ctl Activate -ConfirmChildNotice } 'explicit approval'",
    "Assert-TestDenial { & $ctl Connect -AllUserStartup -StartupTrial -PrepareGame -UseService -Hold } 'No fallback'",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'requires vendor protection'",
    "Assert-TestDenial { & $ctl Status -PrepareGame } 'requires a protected'",
    "[IO.File]::WriteAllText($prefs,'{\"pauseAllUserStartup\":true,\"pauseVendorTasks\":true}')",
    "$env:FIXTURE_VENDOR='1'",
    "Assert-TestDenial { Invoke-TestPreflight } 'Unexpected vendor task'",
    "$env:FIXTURE_VENDOR='0'",
    "if ((Invoke-TestPreflight) -cne 'connect-all-user startup-trial vendor-once') {throw 'wrong one-time route'}",
    "[IO.File]::WriteAllText($prefs,'{\"pauseAllUserStartup\":true,\"pauseVendorTasks\":true,\"reuseVendorGuard\":true}')",
    "if ((Invoke-TestPreflight) -cne 'connect-all-user startup-trial vendor-batch') {throw 'wrong batch route'}",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'saved local game selection'",
    "$file=Join-Path $PSScriptRoot 'StarRailNative/active/game-path.txt'",
    "[IO.File]::WriteAllText($file,(Join-Path $PSScriptRoot 'other.exe'))",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'local fixed drive'",
    "$game=Join-Path $PSScriptRoot 'StarRail.exe'",
    "[IO.File]::WriteAllText($game,'inert test data')",
    "[IO.File]::WriteAllText($file,$game)",
    "$env:FIXTURE_SIGNED='Invalid';$env:FIXTURE_PUBLISHER='miHoYo Co.,Ltd.'",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'invalid signature'",
    "$env:FIXTURE_SIGNED='Valid';$env:FIXTURE_PUBLISHER='other'",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'Unrecognized publisher'",
    "$env:FIXTURE_PUBLISHER='miHoYo Co.,Ltd.';$env:FIXTURE_ACTIVE='1'",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'fresh launcher'",
    "$env:FIXTURE_ACTIVE='0'",
    "if ((Invoke-PreparedPreflight) -cne 'connect-all-user startup-trial vendor-game') {throw 'incorrect prepared route'}",
    "$env:FIXTURE_SERVICE='changed'",
    "Assert-TestDenial { Invoke-PreparedPreflight } 'No fallback'",
    "$env:FIXTURE_SERVICE='ready'",
    "if ((Invoke-PreparedPreflight) -cne 'service connect-all-user startup-trial vendor-game') {throw 'missing service route'}",
    "if ((& $ctl Connect -AllUserStartup -StartupTrial -PrepareGame -UseService -Hold) -cne 'service connect-all-user startup-trial vendor-game') {throw 'missing bound service route'}",
    "$env:FIXTURE_SERVICE='absent'",
    "if ((Invoke-TestPreflight) -cne 'connect-all-user startup-trial vendor-batch') {throw 'changed preference'}",
    "[IO.File]::WriteAllText($prefs,'{\"pauseAllUserStartup\":true,\"reuseVendorGuard\":true}')",
    "Assert-TestDenial { Invoke-TestPreflight } 'Batch reuse requires'",
    "[IO.File]::WriteAllText($prefs,'{\"pauseAllUserStartup\":true,\"pauseVendorTasks\":\"true\"}')",
    "Assert-TestDenial { Invoke-TestPreflight } 'boolean vendor guard'",
    "[IO.File]::WriteAllText($prefs,'{\"pauseAllUserStartup\":true}')",
    "[IO.File]::WriteAllText($pending,'fixture')",
    "Assert-TestDenial { Invoke-TestPreflight } 'startup recovery pending'",
    "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'StarRailNative/active/vendor-startup.pending'),'fixture')",
    "Assert-TestDenial { Invoke-TestPreflight } 'Vendor startup recovery pending'",
    "'verified'"
  ].join('\n'))
  const {stdout}=await run(ps,['-NoProfile','-NonInteractive','-File',fixture],
    {cwd:dir,env:{...psEnv(ps),LOCALAPPDATA:dir},windowsHide:true,timeout:15000})
  assert.equal(stdout.trim(),'verified')
})
