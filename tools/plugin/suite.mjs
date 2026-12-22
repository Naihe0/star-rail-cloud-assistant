// Build an auditable source-only companion. No local profiles or executable images.
import { execFileSync } from 'node:child_process'
import { readFile,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync,gunzipSync } from 'node:zlib'
const digest=data=>createHash('sha256').update(data).digest('hex')

export async function pack(root,output,check){
  const names=execFileSync('git',['ls-files','-z','--','automation','config','native','vision','docs','session.mjs','LICENSE'],{cwd:root,encoding:'utf8'}).split('\0')
    .filter(file=>/^(?:automation\/(?:content\/)?|native\/(?:(?:background|windows(?:\/service)?|lumine)\/)?|vision\/)[\w.-]+\.(?:json|mjs|txt|md|ps1|py|cs)$/.test(file)||
      /^(?:LICENSE|session\.mjs|docs\/(?:playbook\.md|AGPL-3.0\.txt)|config\/profile\.example\.json)$/.test(file))
    .filter(file=>!/(?:\.test\.|\/test_|package-lock|\.local[./])/.test(file))
  for(const extra of ['index.js','lib/encoder.js','lib/decoder.js','LICENSE'])names.push('automation/node_modules/jpeg-js/'+extra)
  const files={},index={}
  for(const name of names.sort()){
    const raw=(await readFile(join(root,name),'utf8')).replaceAll('\r\n','\n')
    if(!raw||raw.includes('\0')||raw.includes('\uFFFD'))throw Error('Unexpected non-source file '+name)
    files[name]=raw
    index[name]=digest(raw)
  }
  const text=JSON.stringify(files)
  const meta=JSON.stringify({sha256:digest(text),files:index},null,2)+'\n'
  const archive=join(output,'suite.json.gz'),manifest=join(output,'suite.json')
  if(check){
    if(gunzipSync(await readFile(archive)).toString()!==text||await readFile(manifest,'utf8')!==meta)throw Error('Stale plugin components')
  }else{
    await writeFile(archive,gzipSync(text,{level:9}))
    await writeFile(manifest,meta)
  }
}
