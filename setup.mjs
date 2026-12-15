import { constants } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--entry')) {
  throw new Error('Usage: node setup.mjs [--entry]');
}
if (Number(process.versions.node.split('.')[0]) < 24) {
  throw new Error('此项目需要 Node.js 24 或更高版本。');
}
if (!args.length) {
  const dir = new URL('automation/', root);
  const windows = process.platform === 'win32';
  const installed = spawnSync(windows ? 'cmd.exe' : 'npm',
    windows ? ['/d', '/c', 'npm ci --no-audit --no-fund'] : ['ci', '--no-audit', '--no-fund'],
    { cwd: fileURLToPath(dir), stdio: 'inherit' });
  if (installed.error) throw installed.error;
  if (installed.status !== 0) process.exit(installed.status ?? 1);

  await mkdir(new URL('.local/', root), { recursive: true });
  for (const [source, target] of [
    ['config/profile.example.json', '.local/profile.json'],
    ['config/CONTEXT.example.md', '.local/CONTEXT.md'],
  ]) {
    try {
      await copyFile(new URL(source, root), new URL(target, root), constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  console.log('本机设置在 .local/profile.json，任务偏好与进度在 .local/CONTEXT.md。');
}
console.log('若使用 Windows 本地分身，请先读 native/README.md，在普通 PowerShell 运行 .\\native\\windows\\control.ps1 Check。');
console.log('云游戏请在已绑定游戏标签页的 Agent 会话中导入');
console.log('const sessionUrl = ' + JSON.stringify(new URL('session.mjs', root).href) + ';');
console.log('const { openGameSession } = await import(sessionUrl);');
