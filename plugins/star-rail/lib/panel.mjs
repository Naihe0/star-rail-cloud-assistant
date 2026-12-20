import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { callTool } from './tools.mjs'

export const panelHTML=()=>readFile(new URL('../panel.html',import.meta.url),'utf8')

// Explicit CLI fallback for hosts that do not display an MCP Apps resource.
// The bearer is in the URL fragment. No application data is in the HTML.
export async function localPanel({home,idleMs=900000}={}){
  const html=await panelHTML()
  const key=randomBytes(32).toString('hex')
  let host,origin,idle
  const stop=()=>{clearTimeout(idle);server.close();server.closeAllConnections()}
  const touch=()=>{clearTimeout(idle);idle=setTimeout(stop,idleMs);idle.unref()}
  const server=createServer({requestTimeout:12000,headersTimeout:10000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    const json=(code,value)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
    if(req.headers.host!==host)return json(403,{error:'host'})
    if(req.url==='/'&&req.method==='GET'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
      return res.end(html)
    }
    if(req.url!=='/api'||req.method!=='POST')return json(404,{error:'route'})
    if(req.headers.origin!==origin||req.headers['x-rail']!==key||
       req.headers['content-type']!=='application/json')return json(403,{error:'session-expired'})
    try{
      const chunks=[]
      let size=0
      for await(const bytes of req){
        if((size+=bytes.length)>8192)return json(413,{error:'size'})
        chunks.push(bytes)
      }
      const {name,args}=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      touch()
      json(200,await callTool(name,args,home))
    }catch(e){
      json(400,{error:/^[a-z][a-z-]{1,60}$/.test(e.message)?e.message:'local-state-error'})
    }
  })
  await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  host='127.0.0.1:'+server.address().port
  origin='http://'+host
  touch()
  return {url:origin+'/#'+key,close:stop}
}
