import test from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

test('discard broken frame tickets, accept a fresh read, stop on missing action acknowledgement', {
  skip: process.platform !== 'win32',
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rail-pipe-'));
  const exe = join(dir, 'PipeTests.exe');
  const run = promisify(execFile);
  const local = name => fileURLToPath(new URL(name, import.meta.url));
  try {
    const csc = join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    await run(csc, ['/nologo','/target:exe','/platform:x64','/out:'+exe,
      local('../native/windows/Worker.Pipe.cs'), local('windows/PipeTests.cs')], {windowsHide:true});
    const probe = await run(exe, [], {windowsHide:true, timeout:12000});
    assert.equal(probe.stdout.trim(), 'verified');
  } finally {
    for (const file of [exe, join(dir,'pipe.json')]) {
      await unlink(file).catch(e=>{if(e.code!=='ENOENT') throw e;});
    }
    await rmdir(dir);
  }
});
