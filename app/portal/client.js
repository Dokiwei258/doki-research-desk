const records=new Map()
const listeners=new Set()
let revision=-1, instance='', pending, online=false
export const state={now:'',cloud:{},alerts:[],today:{},busy:'',error:''}
export const all=kind=>Array.from(records.values()).filter(x=>x.kind===kind).sort((a,b)=>b.rev-a.rev)
export const item=id=>records.get(id)
export const today=()=>state.now.slice(0,10)
export const watch=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
export const connected=()=>online

export async function request(url,body,timeout=18000){
  const options={cache:'no-store',signal:AbortSignal.timeout(timeout)}
  if(body!==undefined){
    const file=body instanceof File
    Object.assign(options,{method:'POST',headers:{'X-Desk-Editor':'1','Content-Type':file?body.type:'application/json'},
      body:file?body:JSON.stringify(body)})
  }
  const res=await fetch(url,options)
  const result=await res.json().catch(()=>({}))
  if(!res.ok)throw Object.assign(new Error(result.error||'主机请求失败，请重试。'),{status:res.status})
  return result
}
function notify(changes){
  for(const fn of listeners){
    try{fn(changes)}catch(e){console.error(e)}
  }
}
async function poll(){
  let data
  try{
    data=await request('/api/desk/state?since='+revision+'&instance='+instance)
  }catch(e){
    if(online||revision<0){online=false;notify(new Set(['connection']))}
    return false
  }
  const changed=new Set()
  if(!online)changed.add('connection')
  online=true
  if(data.full){
    records.clear()
    changed.add('full')
  }
  for(const x of data.rows){
    changed.add(item(x.id)?.kind||x.kind)
    if(x.kind==='deleted')records.delete(x.id)
    else records.set(x.id,x)
  }
  if(data.now.slice(0,16)!==state.now.slice(0,16))changed.add('minute')
  for(const key of ['cloud','alerts','today','busy','error']){
    if(JSON.stringify(state[key])!==JSON.stringify(data[key]))changed.add(key)
    state[key]=data[key]
  }
  revision=data.rev
  instance=data.instance
  state.now=data.now
  if(changed.size)notify(changed)
  return true
}
export function refresh(){
  if(!pending)pending=poll().finally(()=>{pending=null})
  return pending
}
export async function post(action,data){
  try{
    const result=await request('/api/desk/'+action,data)
    if(pending)await pending
    const ok=await refresh()
    if(!ok&&result.id&&result.rev){
      if(result.kind==='deleted')records.delete(result.id)
      else records.set(result.id,result)
      notify(new Set(['full']))
    }
    return result
  }catch(e){
    if(e.status===409)await refresh()
    if(!e.status)throw new Error('未确认保存，主机暂时不可达。请保留输入并检查连接。')
    throw e
  }
}
export function start(){
  refresh()
  addEventListener('online',refresh)
  addEventListener('focus',refresh)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
  setInterval(()=>{if(!document.hidden)refresh()},2500)
}
