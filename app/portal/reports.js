import {el,box,row,sub,title,button,check,select,input,field,grow,flash,shortTime} from './ui.js'
import {state,all,item,post,today,request,watch} from './client.js'

let papers={}
export async function projectNames(){
  const data=await request('/api/library')
  papers=Object.fromEntries(data.items.map(x=>[x.id,x.title]))
}
function projectList(groups){
  const holder=box('stack')
  for(const [id,name] of Object.entries(groups)){
    if(!id)continue
    holder.append(sub(name+' · '+(papers[id]||id)))
  }
  return holder
}
export function reportBody(x){
  const body=box('stack',sub(x.day+'　'+(x.auto?'自动日报':'手动生成')+' · '+x.model),
      el('p','reportText',x.text),x.note&&sub(x.note),projectList(x.projects))
  if(x.detail!==x.text&&x.model!=='本机统计'){
    const more=el('details')
    more.append(el('summary','','查看原始统计'),el('p','reportText',x.detail))
    body.append(more)
  }
  return body
}
function mount(area,initial){
  const list=box('stack'),metrics=box('stack'),status=sub('')
  const day=input('date',today(),'总结日期')
  day.max=today()
  day.min='1901-02-19'
  const run=button('生成总结',async()=>{
    await post('report',{day:day.value})
    if(state.busy)flash('已提交到主机，完成后将弹出总结。')
  },'solid')
  const timer=button('定时与模型',()=>settings(area),'soft')
  area.append(title('每日总结',timer),metrics,row(day,run),status,el('h3','','历史回顾'),list)
  function render(){
    const s=item('schedule')
    run.disabled=!!state.busy
    day.max=today()
    status.textContent=state.busy?'正在总结 '+state.busy:state.error||(s.enabled?'每天 '+s.at+' 汇总前一天 · 北京时间':'自动总结已暂停')
    metrics.replaceChildren()
    const data=state.today
    if(!Object.keys(data).length)metrics.append(sub('今天还没有修改记录。'))
    else for(const [key,counts] of Object.entries(data)){
      metrics.append(box('summary',el('strong','',papers[key]||key||'个人事务'),
        sub(Object.entries(counts).map(([k,n])=>k+' '+n+' 次').join('　'))))
    }
    const expanded=new Set([...list.querySelectorAll('details[open]')].map(d=>d.dataset.id))
    list.replaceChildren()
    for(const x of all('report')){
      const d=el('details','history')
      d.append(el('summary','',x.day+'　'+(x.auto?'日报':'手动')+' · '+x.model),reportBody(x))
      d.dataset.id=x.id
      if(x.id===initial||expanded.has(x.id))d.open=true
      list.append(d)
    }
    if(!list.childElementCount)list.append(sub('生成后的总结会保存在这里。'))
  }
  render()
  projectNames().then(render).catch(()=>{})
  return {dispose:watch(ch=>{if(['full','report','busy','error','today','schedule','minute'].some(k=>ch.has(k)))render()})}
}
import {sheet} from './ui.js'
async function settings(){
  const s=item('schedule')
  const [wrapper,enabled]=check('每日自动总结',s.enabled)
  const at=input('time',s.at,'北京时间')
  const options=[['','跟随工作台默认 AI'],['local','仅使用本机统计']]
  let manage=null
  try{
    const models=await request('/api/ai/status')
    if(!models.remote&&typeof PaperUI!=='undefined')manage=button('检查 AI 连接',async()=>{
      d.close()
      await PaperUI.profiles()
    },'soft')
    const current=models.profiles.find(p=>p.id===models.default)
    if(current)options[0][1]+=' · '+current.label
    for(const p of models.profiles)options.push([p.id,p.label+(p.model?' · '+p.model:'')])
  }catch{}
  if(!options.some(([id])=>id===s.provider))options.push([s.provider,'原配置不可用'])
  const profile=select(options,s.provider,'总结模型')
  const save=button('保存设置',async()=>{
    await post('settings',{rev:s.rev,at:at.value,enabled:enabled.checked,provider:profile.value})
    d.close()
    flash('已保存每日总结设置')
  },'solid')
  save.dataset.save=''
  const d=sheet('定时与模型',box('stack',wrapper,field('北京时间 · 汇总上一自然日',at),field('总结模型',profile),
    sub('AI 仅接收匿名统计和修改类别，不发送正文、笔记、标题或文件名。模型可能产生费用。无活动或模型不可用时使用本机统计。'),
    sub('主机运行时自动生成，重启后补算有修改的日期。手动总结按日期更新，不覆盖自动日报。'),row(manage,grow(),save)))
}
export default {id:'reports',label:'每日总结',mount,hint:()=>state.busy?'正在生成':all('report')[0]?.day||'今日记录'}
