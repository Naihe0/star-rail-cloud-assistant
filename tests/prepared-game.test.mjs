import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,readdir,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const native=fileURLToPath(new URL('../native/windows/',import.meta.url))
const src=name=>readFile(join(native,name),'utf8')
const run=promisify(execFile)
const windows=process.platform==='win32' && process.arch==='x64'

test('prepared launch pairs one explicit protected Connect with ordinary Play, never a batch grant',async()=>{
  const [ps,worker,game,host,guard,prep]=await Promise.all(['control.ps1','Worker.cs','Worker.Game.cs',
    'Host.cs','Host.Vendor.cs','Worker.Prepared.cs'].map(src))
  assert.match(ps,/\$preparedPlay -ne \[bool\]\$PrepareGame/)
  assert.ok(ps.includes("if (($Mode -eq 'Play' -and -not $preparedPlay) -or $resumeOnly) { $startArgs.Verb = 'RunAs' }"))
  assert.ok(ps.includes("if ($preparedPlay) { $startArgs.ArgumentList = 'prepared-test' }"))
  assert.match(guard,/prepareGame && \(batch \|\| reuse\)/)
  assert.match(guard,/prepareGame \? "RailWorker\.exe":"RailVendorGuard\.exe"/)
  assert.ok(host.indexOf('RestoreStartup();',host.indexOf('child-shell-startup-complete'))<host.indexOf('game-prepared pid='))
  assert.match(host,/vendors\.CancelGame\(\);\s*File\.WriteAllText\(Manual/)
  assert.match(worker,/token\.Length!=10[\s\S]*reader\.ReadByte\(\)!=0x42/)
  assert.match(worker,/prepared-play"\)RequirePreparedBinding\(CheckMeasuredSession\(false,true\)\)/)
  assert.match(game,/CheckMeasuredSession\(true,prepared\)[\s\S]*game=Process.Start/)
  assert.match(prep,/SelfTest\(\);\s*Guard\(\);[\s\S]*VendorLink\.VerifyServer\(signal,launcher\)/)
  assert.match(prep,/VendorGuard\.Serve\(host,tasks\)[\s\S]*PreparedTestGate.Wait\([\s\S]*Dispatch\("prepared-play"\)/)
  assert.doesNotMatch(prep,/RegisterTask|Process\.Start|Verb=|WriteAllText|LaunchCommand|ReadLine|\.Kill\(/)
})

test('ordinary peers validate a fresh single-use gate and reject interrupted or incorrect tests',
  {skip:!windows},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'rail-gate-'))
    const exe=join(dir,'GateFixture.exe')
    try{
      const csc=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
      const names=(await readdir(native)).filter(n=>/^Worker(\.[a-z]+)?\.cs$/i.test(n))
      names.push('Isolation.cs','Host.Reconnect.cs','VendorTasks.cs','VendorLink.cs','VendorGuard.cs')
      await run(csc,['/nologo','/platform:x64','/codepage:65001','/target:exe','/main:PreparedGateTests','/out:'+exe,
        ...names.map(n=>join(native,n)),fileURLToPath(new URL('windows/PreparedGateTests.cs',import.meta.url))],{windowsHide:true})
      const {stdout}=await run(exe,[],{windowsHide:true,timeout:30000})
      assert.deepEqual(stdout.trim().split(/\r?\n/),['success','timeout','drop','unexpected','other','stale',
        'different-image','wrong-server','wrong-byte','nonzero'].map(m=>'pass '+m))
    }finally{
      if((await readdir(dir)).includes('GateFixture.exe'))await unlink(exe)
      await rmdir(dir)
    }
})
