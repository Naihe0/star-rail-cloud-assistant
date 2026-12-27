// Called only after control.ps1 checked the live host and endpoint.
import { closeBehindGuide, disconnectChild } from './client.mjs';

const [mode, parent, session, epoch, pid, kind] = process.argv.slice(2);
if (!['stopworker', 'closegame','closebehindguide'].includes(mode?.toLowerCase()) || !['True', 'False'].includes(kind)) {
  throw Error('Use control.ps1 StopWorker, CloseGame or CloseBehindGuide');
}
const replay = kind === 'True';
const expected={ parent: Number(parent), session: Number(session), epoch, pid: Number(pid), replay };
if(mode.toLowerCase()==='closebehindguide')await closeBehindGuide(expected);
else await disconnectChild({replay, closeGame: mode.toLowerCase() === 'closegame',expected});
