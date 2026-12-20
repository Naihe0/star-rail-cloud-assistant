#!/usr/bin/env node
// Local MCP over newline-delimited stdio. No socket, browser automation or
// arbitrary command/path input. Only the separate Chrome skill can play.
import { createInterface } from 'node:readline'
import { tools,callTool,panelURI,panelMime } from './lib/tools.mjs'
import { panelHTML } from './lib/panel.mjs'
import { version } from './lib/settings.mjs'
const release=await version()
const supported=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
const send=message=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n')
const error=(id,code,message)=>send({id,error:{code,message}})
const safe=e=>/^[a-z][a-z-]{1,60}$/.test(e.message)?e.message:'local-state-error'
let initialized=false
async function handle(msg){
  if(msg?.jsonrpc!=='2.0'||typeof msg.method!=='string')return error(null,-32600,'Invalid request')
  const {method,params={},id}=msg
  if(id===undefined)return
  if(typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'Invalid id')
  const ok=result=>send({id,result})
  if(method==='ping')return ok({})
  if(method==='initialize'){
    if(!params?.protocolVersion)return error(id,-32602,'Missing protocol version')
    initialized=true
    return ok({protocolVersion:supported.includes(params.protocolVersion)?params.protocolVersion:supported[0],
      capabilities:{tools:{listChanged:false},resources:{listChanged:false,subscribe:false}},
      serverInfo:{name:'star-rail',version:release},instructions:'按 setup 自动准备视觉辅助。云游戏先选目标、核对已登记任务并绑定 Chrome。Windows 本机委托使用独立 desktop 技能。'})
  }
  if(!initialized)return error(id,-32002,'Not initialized')
  if(method==='tools/list')return ok({tools})
  if(method==='resources/list')return ok({resources:[{uri:panelURI,name:'星轨助手',mimeType:panelMime}]})
  if(method==='resources/templates/list')return ok({resourceTemplates:[]})
  if(method==='resources/read'){
    if(params?.uri!==panelURI)return error(id,-32002,'Unknown resource')
    return ok({contents:[{uri:panelURI,mimeType:panelMime,text:await panelHTML(),
      _meta:{ui:{prefersBorder:false,csp:{connectDomains:[],resourceDomains:[]}}}}]})
  }
  if(method==='tools/call'){
    if(!tools.some(t=>t.name===params?.name))return error(id,-32602,'Unknown tool')
    try{
      const value=await callTool(params.name,params.arguments)
      return ok({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value})
    }catch(e){
      return ok({isError:true,content:[{type:'text',text:safe(e)}]})
    }
  }
  return error(id,-32601,'Method not found')
}
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(line.length>65536){error(null,-32600,'Request too large');continue}
  let msg
  try{msg=JSON.parse(line)}catch{error(null,-32700,'Parse error');continue}
  try{await handle(msg)}catch{error(msg?.id??null,-32603,'Internal error')}
}
