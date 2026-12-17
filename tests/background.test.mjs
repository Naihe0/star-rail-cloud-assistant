import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {compressViewport} from '../automation/tab-observer.mjs';
import {verifyCapture,compareState} from '../native/background/check.mjs';

const root=new URL('../native/background/',import.meta.url);
const run=promisify(execFile);
const state={steam:'1'.repeat(16),audio:Array(6).fill('2'.repeat(16))};
async function example(level) {
  const data=new Uint8Array(4*640*360);
  data.fill(level,0,data.length/2);
  return (await compressViewport({width:640,height:360,data})).toString('base64');
}
const jpeg=await example(210);
const shot={frameTime:'90071992547409920',atMs:65,jpeg,cursorUnchanged:true};
const next={...shot,frameTime:'90071992547409921',atMs:108};
const batch={width:640,height:360,background:true,visibleOf25:0,focusStable:true,clipStable:true,
  pid:123,born:'133000000000000000',hwnd:'8123',elapsedMs:140,cursorUnchanged:true,frames:[shot,next]};

test('different timestamps can carry the same static image, without authorizing input',async()=>{
  const {images,receipt}=await verifyCapture(batch,123,2);
  assert.equal(images.length,2);
  assert.equal(receipt.distinctImages,1);
  assert.equal(receipt.meanIntervalMs,43);
  assert.equal(receipt.background,true);
  assert.equal(receipt.readOnly,true);
  assert.equal(receipt.gameInputVerified,false);
  assert.ok(!JSON.stringify(receipt).includes(jpeg));
});

test('black, malformed, mismatched and out-of-order frames fail closed',async()=>{
  for(const [patch,reason] of [
    [{pid:999},/window-receipt/],[{born:''},/window-receipt/],[{hwnd:0},/window-receipt/],
    [{focusStable:false},/desktop-changed/],[{clipStable:false},/desktop-changed/],
    [{width:1280},/client-size/],[{frames:[shot,shot]},/frame-receipt/],
    [{frames:[next,shot]},/frame-receipt/],[{frames:[{...shot,jpeg:'abc'},next]},/invalid-jpeg/],
    [{frames:[{...shot,jpeg:await example(0)},next]},/blank-frame/],
    [{elapsedMs:2},/invalid-elapsed/],
  ]) await assert.rejects(verifyCapture({...batch,...patch},123,2),reason);
  await assert.rejects(verifyCapture(batch,123,1),/window-receipt/);
});

test('foreground and cursor motion stay visible in capture results',async()=>{
  const data={...batch,background:false,frames:[shot,{...next,cursorUnchanged:false,jpeg:await example(82)}]};
  const {receipt}=await verifyCapture(data,123,2);
  assert.equal(receipt.background,false);
  assert.equal(receipt.cursorUnchanged,false);
  assert.equal(receipt.distinctImages,2);
});

test('Steam restart and each audio role are checked independently',()=>{
  const next={...state,steam:'A'.repeat(16),audio:state.audio.with(4,'absent')};
  assert.deepEqual(compareState(state,next),{steamProcessUnchanged:false,
    defaultAudioUnchanged:[true,true,true,true,false,true]});
  assert.throws(()=>compareState(state,{...state,audio:[]}),/incomplete/);
});

test('background diagnostic cannot drive the game or invoke desktop-wide input',async()=>{
  const files=(await readdir(root)).filter(n=>/\.(cs|mjs|ps1)$/.test(n));
  const all=(await Promise.all(files.map(name=>readFile(new URL(name,root),'utf8')))).join('\n');
  assert.doesNotMatch(all,/\b(SendInput|SetForegroundWindow|SetCursorPos|SetFocus|BlockInput|SetCapture|ClipCursor|CopyFromScreen|InjectMouseInput|InjectKeyboardInput|keybd_event|mouse_event|RunAs|Start-Process)\b/i);
  const fixture=await readFile(new URL('SelfTest.cs',root),'utf8');
  assert.match(fixture,/owner!=Process.GetCurrentProcess\(\).Id/);
  assert.match(fixture,/PostMessageW\(Handle,/);
  assert.doesNotMatch(all.replace(fixture,''),/PostMessage|SetWindowPos/);
  assert.match(all,/SendMessageTimeoutW\(t.window,0,IntPtr.Zero,IntPtr.Zero,/);
  assert.doesNotMatch(all,/InputInjector|Gamepad|XInput|Windows\.Gaming/i);
});

test('CLI rejects an unrecognized verb or unbounded capture before building on Windows',async()=>{
  for(const args of [['play'],['capture','0'],['capture','123','13'],['neutral'],['ping','12','more'],
    ['stick','123'],['stick','0'],['stick','123','other']]){
    await assert.rejects(run(process.execPath,[fileURLToPath(new URL('probe.mjs',root)),...args],
      {windowsHide:true}),/Usage:/);
  }
});

test('Windows probe compiles and denies arbitrary commands without touching the game',
  {skip:process.platform!=='win32'},async()=>{
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-File',
      fileURLToPath(new URL('build.ps1',root))],{windowsHide:true});
    await assert.rejects(run(stdout.trim(),['act','123'],{windowsHide:true}),
      e=>e.code===1 && JSON.parse(e.stdout).error==='unsupported-probe');
  });
