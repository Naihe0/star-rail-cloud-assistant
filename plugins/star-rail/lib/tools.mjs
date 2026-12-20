import { controlJob,planJob,recentJobs,statusJob } from './jobs.mjs'
import { dataHome,getPreferences,setKinds,version } from './settings.mjs'
import { models,selectModel } from './models.mjs'

const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const id={type:'string',pattern:'^[0-9a-f-]{36}$',description:'本机任务编号'}
const kind={type:'string',enum:['relic','ornament','calyx']}
const preference={type:'array',items:kind,maxItems:3,uniqueItems:true}
const limit={type:'integer',minimum:1,maximum:50}
export const panelURI='ui://rail/dashboard-v1.html'
export const panelMime='text/html;profile=mcp-app'
const tool=(name,description,inputSchema,readOnlyHint=false,destructiveHint=false)=>({
  name,description,inputSchema,annotations:{readOnlyHint,destructiveHint,openWorldHint:false,idempotentHint:readOnlyHint}
})
export const tools=[
  tool('rail_status','查看本机当前或指定任务的预算、已确认回执和待核对批次。无任务时返回空。',object({id}),true),
  tool('rail_plan','按用户本次委托登记一个云游戏任务。只读 inspect，日常 daily，单独刷本 stage。budget 为普通开拓力总上限，默认为零。返回任务编号，需由 daily 技能绑定 Chrome 后执行。',object({
    goal:{type:'string',enum:['inspect','daily','stage']},
    budget:{type:'integer',minimum:0,multipleOf:10},
    kinds:preference
  },['goal'])),
  tool('rail_control','暂停、重新排队或终止指定任务。恢复后需要重新绑定并核对账号和周期。终止保留待核对批次。',object({
    id,action:{type:'string',enum:['pause','resume','stop']}
  },['id','action']),false,true),
  tool('rail_history','查看本机近期云游戏任务的用量和已确认收入。',object({limit}),true),
  {...tool('rail_panel','打开星轨助手控制面板，展示当前进度、用量、任务历史、偏好和本机视觉辅助。',object({}),true),
    _meta:{ui:{resourceUri:panelURI},'openai/outputTemplate':panelURI}},
  tool('rail_overview','读取本机当前任务、最近记录、关卡偏好及可选的离线模型状态。',object({}),true),
  tool('rail_preferences','按用户选择保存今后刷本时的关卡类型偏好，不创建任务或授权消耗。',object({kinds:preference},['kinds'])),
  tool('rail_set_model','仅在用户指定时启用或关闭该设备已有的视觉辅助。启用会先实测本地加载，不会下载。下一次连接生效。',object({
    id:{type:'string',enum:['screen','ui','du']},enabled:{type:'boolean'}
  },['id','enabled'])),
]

function valid(value,schema){
  if(schema.enum)return schema.enum.includes(value)
  if(schema.type==='object')return value&&typeof value==='object'&&!Array.isArray(value)&&
    schema.required.every(p=>Object.hasOwn(value,p))&&
    Object.keys(value).every(k=>Object.hasOwn(schema.properties,k)&&valid(value[k],schema.properties[k]))
  if(schema.type==='array')return Array.isArray(value)&&value.length<=schema.maxItems&&
    value.every(v=>valid(v,schema.items))&&new Set(value).size===value.length
  if(schema.type==='integer')return Number.isSafeInteger(value)&&value>=schema.minimum&&
    (schema.maximum===undefined||value<=schema.maximum)&&(!schema.multipleOf||value%schema.multipleOf===0)
  if(schema.type==='boolean')return typeof value==='boolean'
  return schema.type==='string'&&typeof value==='string'&&new RegExp(schema.pattern).test(value)
}

export async function callTool(name,args={},home=dataHome()){
  const spec=tools.find(t=>t.name===name)
  if(!spec||!valid(args,spec.inputSchema))throw Error('invalid-tool-or-arguments')
  const release=await version()
  switch(name){
    case 'rail_plan':return {version:release,job:await planJob(args,home)}
    case 'rail_status':return {version:release,job:await statusJob(args.id,home)}
    case 'rail_control':return {version:release,job:await controlJob(args.id,args.action,home)}
    case 'rail_history':return {version:release,history:await recentJobs(args.limit,home)}
    case 'rail_preferences':return {version:release,kinds:await setKinds(args.kinds,home)}
    case 'rail_set_model':return {version:release,model:await selectModel(args.id,args.enabled,home)}
    case 'rail_overview':
    case 'rail_panel':{
      const [history,profile,vision]=await Promise.all([recentJobs(12,home),getPreferences(home),models(home)])
      return {version:release,history,job:history[0]??null,kinds:profile.profile.preferredStageKinds,models:vision}
    }
  }
}
