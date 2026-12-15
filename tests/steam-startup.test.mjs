import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
test('Steam startup opt-in, single-field changes, user changes and crash recovery use only a stub',
  { skip: process.platform !== 'win32' }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rail-startup-test-'));
    const exe = join(dir, 'TestStartup.exe');
    const compiler = join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    try {
      await run(compiler, ['/nologo','/target:exe','/platform:x64','/out:'+exe,
        fileURLToPath(new URL('../native/windows/Host.Steam.cs', import.meta.url)),
        fileURLToPath(new URL('./windows/SteamStartupTests.cs', import.meta.url))],
        { windowsHide:true });
      const {stdout} = await run(exe, [], { windowsHide:true });
      assert.equal(stdout.trim(), 'verified');
    } finally {
      for (const path of [exe, join(dir, 'steam-startup.pending')]) {
        try { await unlink(path); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      await rmdir(dir);
    }
  });
