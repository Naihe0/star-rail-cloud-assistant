// No input capability is requested. Keep the preview outside the training inbox.
import { writeFile, mkdir } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { connectChild } from './client.mjs';
import { decodeTrainingJpeg } from '../automation/decode-jpeg.mjs';
import { observationDirectory } from './observation-directory.mjs';

const [mode, option, folder, ...extra] = process.argv.slice(2);
const full=mode==='--route'||mode==='--currency';
if ((mode !== undefined && mode!=='--replay' && !full) ||
    (option !== undefined && (option !== '--observation' || !full || !folder || extra.length))) {
  throw Error('Expected --replay or (--route | --currency) [--observation <name>]');
}
const dir = folder ? observationDirectory(folder) : new URL('../.local/native/', import.meta.url);
const tab = await connectChild({ replay: mode === '--replay' });
try {
  const { state, screenshot } = await tab.getAXStateAndScreenshot({
    preferredWidth: full ? 1280 : 1200, captureOnly: true,
  });
  const image = await decodeTrainingJpeg(screenshot);
  if (image.width !== state.jpegWidth || image.height !== state.jpegHeight) throw Error('Window size changed');
  await mkdir(dir, { recursive: true });
  const name = state.replay ? 'replay' : 'preview';
  const preview = new URL(name + '.jpg', dir);
  const reviewId = randomBytes(12).toString('hex');
  await writeFile(preview, screenshot);
  await writeFile(new URL(name + '.json', dir), JSON.stringify({ ...state, reviewId,
    sha256: createHash('sha256').update(screenshot).digest('hex') }));
  let cardHints,boardHints,boardNotes;
  if(mode==='--currency'){
    const {openCurrencyCardReader}=await import('./currency-cards.mjs');
    const {openPortraitHints}=await import('./currency-portraits.mjs');
    const {createCurrencyIndex,currencyIndexFile}=await import('../automation/currency-index.mjs');
    const path=currencyIndexFile(new URL('../.local/profile.json',import.meta.url),undefined,'4.8');
    const plan={version:'4.8',season:'Voyage Into the Canvas',runMode:'standard'};
    const reader=openCurrencyCardReader({...plan,index:createCurrencyIndex(path,'4.8')});
    try {cardHints=await reader.read(screenshot,image)}
    finally {reader.close()}
    if(!cardHints){
      const {inspectBattleFrame}=await import('../automation/battle-vision.mjs');
      const {currencyBoardNotes}=await import('../automation/currency-prep.mjs');
      const board=inspectBattleFrame(image);
      boardNotes=currencyBoardNotes(board,plan);
      boardHints=(await openPortraitHints(plan,path))?.(image,board);
    }
  }
  console.log(JSON.stringify({ ...state, reviewId, preview: fileURLToPath(preview), bytes: screenshot.length,cardHints,boardHints,boardNotes }));
} finally { tab.stop(); }
