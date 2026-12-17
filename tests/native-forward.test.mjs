import test from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

test('child forward actuator holds, steers, renews and releases on a separate timer', {
  skip:process.platform!=='win32',
}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'rail-actuator-'));
  const exe = join(dir,'Test.exe');
  const run = promisify(execFile);
  const path = name=>fileURLToPath(new URL(name,import.meta.url));
  try {
    const compiler = join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    await run(compiler, ['/nologo','/target:exe','/platform:x64','/out:'+exe,
      path('../native/windows/Worker.Forward.cs'),path('windows/ForwardTests.cs')], {windowsHide:true});
    const result=await run(exe,[],{windowsHide:true,timeout:8000});
    assert.match(result.stdout,/simulated keys, actual clock ms/);
    t.diagnostic(result.stdout.trim());
  } finally {
    await unlink(exe).catch(e=>{if(e.code!=='ENOENT')throw e;});
    await rmdir(dir);
  }
});
