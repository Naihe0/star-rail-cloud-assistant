// Installer only. This module is never imported by the browser session.
import { createHash,randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir,readFile,writeFile,mkdtemp,unlink,rmdir,chmod,rename,stat } from 'node:fs/promises'
import { platform,arch } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { atomicJSON,readJSON,dataHome,setup } from './settings.mjs'
import { visionHome,exists,python,screenFile,config,fetchPack,models,selectModel,importScreen } from './models.mjs'

const run=promisify(execFile)
const sha=buf=>createHash('sha256').update(buf).digest('hex')
const targets={
  'win32-x64':['x86_64-pc-windows-msvc','eb02fd95d8e0eed462b4a67ecdd320d865b38c560bffcda9a0b87ec944bdf036'],
  'darwin-arm64':['aarch64-apple-darwin','fcf0a9ea6599c6ae28a4c854ac6da76f2c889354d7c36ce136ef071f7ab9721f'],
  'linux-x64':['x86_64-unknown-linux-gnu','30ccbf0a66dc8727a02b0e245c583ee970bdafecf3a443c1686e1b30ec4939e8'],
}
export const machine=()=>platform()+'-'+arch()
export const supported=()=>Object.hasOwn(targets,machine())
const runtimeFile=name=>fileURLToPath(new URL('../runtime/vision/'+name,import.meta.url))
const statusFile=home=>join(home,'provision.json')
const lockFile=root=>join(root,'.rail-install.lock')
const failure=e=>/^[a-z][a-z-]{2,55}$/.test(e.message)?e.message:'setup-failed'

export async function installation(home=dataHome(),root=visionHome()){
  const data=await readJSON(statusFile(home)).catch(()=>null)
  if(!data)return {state:'new'}
  if(data.state==='running'&&!await installing(root))return {...data,state:'interrupted'}
  return data
}
async function installing(root){
  const file=lockFile(root)
  const info=await readJSON(file).catch(()=>null)
  if(!info)return (await stat(file).catch(()=>null))?.mtimeMs>Date.now()-10000
  try{process.kill(info.pid,0);return true}catch(e){return e.code!=='ESRCH'}
}
export async function download(url,digest,max,timeout=120000) {
  const response=await fetch(url,{signal:AbortSignal.timeout(timeout)})
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>max)throw Error('download-failed')
  const chunks=[]
  let size=0
  for await(const part of response.body){
    size+=part.length
    if(size>max)throw Error('download-too-large')
    chunks.push(part)
  }
  const buf=Buffer.concat(chunks)
  if(sha(buf)!==digest)throw Error('download-integrity-failed')
  return buf
}
async function retry(work){
  for(let i=1;;i++){
    try{return await work()}catch(e){
      if(i>=3||/integrity|invalid|existing|changed/.test(e.message))throw e
      await sleep(900*i)
    }
  }
}
const command=async(file,args,opts,reason)=>{
  try{return await run(file,args,{windowsHide:true,maxBuffer:2**21,timeout:900000,...opts})}
  catch(e){throw Error(reason,{cause:e})}
}
export async function preparePython(root,report){
  const py=python(root)
  const managed=join(root,'managed-env.json')
  const check=()=>command(py,['-I','-c','import torch,torchvision,numpy,cv2,yaml,PIL,ultralytics; assert ultralytics.__version__=="8.4.225"'],
    {cwd:root,env:{...process.env,YOLO_CONFIG_DIR:join(root,'plugin_config'),YOLO_OFFLINE:'true',YOLO_AUTOINSTALL:'false'},timeout:90000},'runtime-incompatible')
  if(await exists(py)){
    try{await check();return}catch(e){
      if(!(await readJSON(managed).catch(()=>null))?.owned)throw e
    }
  }
  if(!supported())throw Error('runtime-unsupported')
  const [triple,digest]=targets[machine()]
  const windows=platform()==='win32'
  const name='uv-'+triple
  const file=name+(windows?'.zip':'.tar.gz')
  const dir=await mkdtemp(join(root,'uv-install-'))
  const archive=join(dir,file),uv=join(dir,windows?'uv.exe':'uv')
  const cache=join(root,'uv-cache')
  const opts={cwd:dir,env:{...process.env,UV_CACHE_DIR:cache,UV_PYTHON_INSTALL_DIR:join(root,'python'),
    UV_NO_PROGRESS:'1',UV_NO_CONFIG:'1',UV_HTTP_TIMEOUT:'100',UV_LINK_MODE:'copy',UV_NO_MODIFY_PATH:'1'}}
  try{
    await report('bootstrap')
    const bytes=await retry(()=>download('https://github.com/astral-sh/uv/releases/download/0.9.26/'+file,digest,40*1024*1024))
    await writeFile(archive,bytes,{flag:'wx',mode:0o600})
    await command(windows?join(process.env.SystemRoot,'System32','tar.exe'):'/usr/bin/tar',
      ['-xf',archive,'-C',dir,...(windows?['uv.exe']:['--strip-components','1',name+'/uv'])],opts,'unpack-failed')
    if(!windows)await chmod(uv,0o700)
    await report('python')
    const venv=join(root,'venv')
    if(!await exists(py)){
      // An existing unrecognized venv belongs to its creator, never clear it.
      if(await stat(venv).catch(()=>null))throw Error('existing-venv')
      await atomicJSON(managed,{owned:true,runtime:'3.12.12'})
      await retry(()=>command(uv,['--no-config','python','install','3.12.12','--no-bin'],opts,'python-download-failed'))
      await command(uv,['--no-config','venv','--managed-python','--python','3.12.12',venv],opts,'venv-failed')
    }
    await report('dependencies')
    const apple=platform()==='darwin'
    const args=['--no-config','pip','install','--python',py,'--require-hashes','--only-binary',':all:',
      ...(apple?[]:['--index','https://download.pytorch.org/whl/cpu','--index-strategy','unsafe-best-match']),
      '-r',runtimeFile(apple?'apple.lock':'cpu.lock')]
    await retry(()=>command(uv,args,opts,'packages-failed'))
    await check()
  }finally{
    await unlink(archive).catch(()=>{})
    await unlink(uv).catch(()=>{})
    await rmdir(dir).catch(()=>{})
  }
}
async function screen(home){
  if(!await exists(screenFile(home))){
    const path=runtimeFile('pages.srl')
    if(sha(await readFile(path))!=='2a719d9c90f7b4d449365708c36d51d3b9d2b39db60407e7ce7dd30c95f0d6cc')throw Error('screen-integrity')
    await importScreen(path,home)
  }
  return selectModel('screen',true,home)
}

// One installer per device. It never replaces an existing private model or
// enables a model that the user explicitly switched off.
export async function prepare(home=dataHome(),{root=visionHome(),only='all',background=false}={}){
  if(!['all','screen','ui','du','jade'].includes(only))throw Error('unknown-model')
  await setup(home)
  await mkdir(root,{recursive:true,mode:0o700})
  const id=randomUUID(),file=lockFile(root)
  if(await exists(file)&&!await installing(root)){
    try{await rename(file,file+'.old-'+id)}catch(e){if(e.code!=='ENOENT')throw e}
  }
  try{await writeFile(file,JSON.stringify({pid:process.pid,id}),{flag:'wx',mode:0o600})}
  catch(e){if(e.code!=='EEXIST')throw e;return {state:'running',step:'other-installer'}}
  const errors={},started=Date.now()
  const report=async(step,state='running')=>{
    const status={state,step,only,started,updated:Date.now(),errors}
    await atomicJSON(statusFile(home),status)
    return status
  }
  const action=async()=>{
    try{
      const initial=await models(home,root)
      const wanted=[]
      for(const m of initial){
        if(only!=='all'&&m.id!==only)continue
        const saved=await readJSON(config(home,m.id)).catch(e=>e.code==='ENOENT'?null:{broken:true})
        if(saved?.broken||['invalid','changed'].includes(m.state)){errors[m.id]='check-existing-model';continue}
        if(saved?.enabled===false&&only==='all')continue
        if(m.id==='screen'){
          try{await screen(home)}catch(e){errors.screen=failure(e)}
        }else wanted.push(m.id)
      }
      if(wanted.length){
        await report('runtime')
        try{await preparePython(root,report)}catch(e){errors.runtime=failure(e)}
        for(const key of wanted){
          await report(key)
          try{
            await retry(()=>fetchPack(key,root))
            if(only==='all'&&(await readJSON(config(home,key)).catch(()=>null))?.enabled===false)continue
            if(!errors.runtime)await selectModel(key,true,home,root)
          }catch(e){errors[key]=failure(e)}
        }
      }
      return await report('done',Object.keys(errors).length?'partial':'ready')
    }catch(e){errors.install=failure(e);return await report('done','partial')}
    finally{if((await readJSON(file).catch(()=>null))?.id===id)await unlink(file)}
  }
  let status
  try{status=await report('screen')}catch(e){await unlink(file);throw e}
  const worker=action()
  if(!background)return worker
  worker.catch(()=>{})
  return status
}
