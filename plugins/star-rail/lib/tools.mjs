import { controlJob,planJob,recentJobs,statusJob,goals } from './jobs.mjs'
import { dataHome,deviceHome,getPreferences,setKinds,version,setBehavior } from './settings.mjs'
import { models,selectModel } from './models.mjs'
import { prepare,installation } from './provision.mjs'
import { platformInfo,lookup } from './suite.mjs'
import { operate,latest,schedules } from './operations.mjs'
import { currencyCategories } from './currency-library.mjs'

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
  tool('rail_plan','登记本机云游戏任务。只有 daily 和 stage 可设置普通开拓力上限。du、simulated、weekly、currency 用 universe 技能，events、adventure、companion、story 用 quests 技能。主线须明确指定。',object({
    goal:{type:'string',enum:goals},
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
    id:{type:'string',enum:['screen','ui','du','jade']},enabled:{type:'boolean'}
  },['id','enabled'])),
  tool('rail_prepare','初次设置自动配置本机分类器及适用的视觉运行环境，下载并试载校验过的 YOLO。异步进度读 rail_overview。all 保留用户关闭选项。',object({
    only:{type:'string',enum:['all','ui','du','screen','jade']}
  })),
  tool('rail_behavior','保存本机差分宇宙策略及压缩训练采样选择。仅用户选择后开启采样。',object({
    captureTraining:{type:'boolean'},duStrategyMode:{type:'string',enum:['hybrid','agent','default']}
  })),
  tool('rail_library','默认查双语快照。source 选 currency48 时只读本机 4.8 标准博弈资料。用 query 搜名字和效果，或只传 source 和 items 按顺序批查整页，如「策略/买断制」「角色/灵砂」。未收录的位置返回 null。',object({
    source:{type:'string',enum:['wiki','currency48']},
    category:{type:'string',enum:currencyCategories},
    items:{type:'array',maxItems:100,minItems:1,items:{type:'string',pattern:'^[^/\\x00-\\x1f]{1,4}/[^/\\x00-\\x1f]{1,60}$'}},
    query:{type:'string',pattern:'^[^\\x00-\\x1f]{0,80}$'},offset:{type:'integer',minimum:0,maximum:10000},detail:{type:'boolean'}
  })),
  tool('rail_lab','本机训练、采集和验证。collect 归档已获准的采样。triage 仅预标。train 只处理人工核过的样本，不会部署。',object({
    action:{type:'string',enum:['status','collect','triage','train','validate']},
    session:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:-[a-z0-9_-]{1,48})?$'}
  },['action'])),
  tool('rail_desktop','Windows 分身检查与构建。check 只读核对自启保护、服务与 startup.livePreview。preview-on/off 设置主桌面自动只读预览，开启后每次新建或重连都显示 720p 30 帧窗口。preview-open 仅对已启用且已连接的分身重新开窗。新建分身并启动游戏时按 startup.gameLaunch 选择流程。service 时 Connect 和 Play 都加 -PrepareGame -UseService，combined 默认合并确认，都加 -PrepareGame。失败不降级。只开分身时不加。仅按用户选择用 startup-on/off 设置自启保护。可选 vendor-once 每次确认、vendor-batch 短时复用、vendor-off 关闭华硕降噪与技嘉内存任务保护、vendor-stop 结束本次复用。服务安装与卸载按 desktop 技能单独操作。install 专指 Lumine 2 安装，约 19.3 GB。',object({
    action:{type:'string',enum:['check','build','verify','install','on','off','startup-on','startup-off','vendor-once','vendor-batch','vendor-off','vendor-stop','preview-on','preview-off','preview-open']}
  },['action'])),
  tool('rail_schedule','查看当前设备已有的星铁 Codex 计划数量及插件绑定情况。编辑原任务使用宿主计划工具。',object({}),true),
]

function valid(value,schema){
  if(schema.enum)return schema.enum.includes(value)
  if(schema.type==='object')return value&&typeof value==='object'&&!Array.isArray(value)&&
    schema.required.every(p=>Object.hasOwn(value,p))&&
    Object.keys(value).every(k=>Object.hasOwn(schema.properties,k)&&valid(value[k],schema.properties[k]))
  if(schema.type==='array')return Array.isArray(value)&&value.length<=schema.maxItems&&value.length>=(schema.minItems??0)&&
    [...value].every(v=>valid(v,schema.items))&&(!schema.uniqueItems||new Set(value).size===value.length)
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
    case 'rail_prepare':return {version:release,installation:await prepare(home,{...args,background:true})}
    case 'rail_behavior':return {version:release,behavior:await setBehavior(args,home)}
    case 'rail_library':return {version:release,library:await lookup(args,home)}
    case 'rail_schedule':return {version:release,schedule:await schedules()}
    case 'rail_lab':
    case 'rail_desktop':return {version:release,operation:await operate(name.slice(5),args,home,['train','triage','collect','install','verify','on'].includes(args.action))}
    case 'rail_overview':
    case 'rail_panel':{
      const [history,profile,vision,device,install,operation,schedule]=await Promise.all([recentJobs(12,home),getPreferences(home),models(home),platformInfo(home),installation(home),latest(home),schedules()])
      const {preferredStageKinds:kinds,captureTraining,duStrategyMode}=profile.profile
      return {version:release,history,job:history[0]??null,kinds,models:vision,device,installation:install,
        operation,schedule,captureTraining,duStrategyMode,storage:home===deviceHome()&&!home.endsWith('plugin-state')?'device':'workspace'}
    }
  }
}
