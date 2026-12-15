// Called only after control.ps1 checked the live host and endpoint.
import { disconnectChild } from './client.mjs';

const [mode, parent, session, epoch, pid, kind] = process.argv.slice(2);
if (!['stopworker', 'closegame'].includes(mode?.toLowerCase()) || !['True', 'False'].includes(kind)) {
  throw Error('Use control.ps1 StopWorker or CloseGame');
}
const replay = kind === 'True';
await disconnectChild({
  replay, closeGame: mode.toLowerCase() === 'closegame',
  expected: { parent: Number(parent), session: Number(session), epoch, pid: Number(pid), replay },
});
