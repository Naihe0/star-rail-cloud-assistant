// This file is also used with the checkout's reader when the installed
// runtime predates the standard-mode effects journal.
const scope={version:'4.8',runMode:'standard',season:'Voyage Into the Canvas'}
const labels=new Map(Object.entries({
  角色:'lineup-character',羁绊:'bond',装备:'currency-equipment',消耗品:'consumable',
  策略:'investment',环境:'investment-environment',光环:'plot-armor',
  商店:'shop-effect',事件:'encounter',词缀:'node-rule'
}))
export const currencyCategories=[...labels.keys()]
const names=new Map([...labels].map(([k,v])=>[v,k]))
const normalize=s=>s.normalize('NFKC').replaceAll('•','·').replace(/\s/gu,'').toLowerCase()

export async function currencyPage(reader,items){
  if(!Array.isArray(items)||!items.length||items.length>100)throw Error('invalid-index-query')
  const queries=items.map(label=>{
    if(typeof label!=='string')throw Error('invalid-index-query')
    const [category,name,...extra]=label.split('/')
    if(!labels.has(category)||!name||extra.length)throw Error('invalid-index-query')
    return {kind:labels.get(category),name}
  })
  const rows=await reader({...scope,op:'lookupMany',items:queries})
  return rows.map(row=>row && {kind:row.kind,name:row.name,...row.fields,
    ...(row.standard?{effect:row.standard.effect}:{})})
}

// The displayed count includes facts outside the five catalogue tabs. It
// must never be combined with an account's unlock percentage.
export async function searchCurrency(reader,{query='',offset=0,category,items,detail=false}){
  if(items!==undefined){
    if(category!==undefined||offset||detail||query)throw Error('invalid-search')
    return {...scope,results:await currencyPage(reader,items)}
  }
  if(category!==undefined&&!labels.has(category))throw Error('invalid-search')
  if(typeof query!=='string'||query.length>80||!Number.isSafeInteger(offset)||offset<0||offset>10000)
    throw Error('invalid-search')
  const rows=await reader({...scope,op:'directory'})
  const term=normalize(query),selected=labels.get(category)
  const result=[]
  for(const {kind,name,fields,effect} of rows){
    if(selected&&kind!==selected)continue
    const group=names.get(kind),id=group+'/'+name
    const exact=normalize(name)===term||normalize(id)===term
    const inName=normalize(id).includes(term)
    if(!inName&&!normalize([effect,...Object.values(fields)].join(' ')).includes(term))continue
    result.push({rank:exact?0:inName?1:2,row:{id,zh:name,kind,category:group,fields,...(effect?{effect}:{})}})
  }
  result.sort((a,b)=>a.rank-b.rank||a.row.zh.localeCompare(b.row.zh,'zh-CN')||a.row.kind.localeCompare(b.row.kind))
  return {...scope,entries:rows.length,effects:rows.filter(r=>r.effect).length,
    total:result.length,offset,results:result.slice(offset,offset+10).map(r=>r.row)}
}
