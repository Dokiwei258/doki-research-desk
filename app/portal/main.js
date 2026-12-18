import {el,box,row,sub,grow,icon,button,glyph,surface,popup,css,flash} from './ui.js'
import {state,watch,item,all,start,connected,today} from './client.js'
import {load,upcoming} from './lunar.js'
import {tasks} from './planner.js'
import notes from './notes.js'
import checklist from './tasks.js'
import calendar from './calendar.js'
import reports from './reports.js'
import settings from './settings.js'
import {notices} from './notices.js'
import news from './news.js'
import papers from './papers.js'
import phd from './phd.js'
import {makeClock} from './clock.js'

// Module contract: mount(container, optionalSelection) -> { leave?(), dispose?() }.
const modules=new Map()
function register(module){
  if(modules.has(module.id))throw Error('Duplicate desk module')
  modules.set(module.id,module)
}
;[calendar,checklist,notes,phd,papers,news,reports,settings].forEach(register)

const dashboard=document.getElementById('personalHome')?.attachShadow({mode:'open'})
if(dashboard)css(dashboard)
const launcher=document.getElementById('deskOpen')
const panel=popup(PaperUI.brand(),'panel'),heading=el('strong','',PaperUI.brand())
const rail=box('rail'),area=box('area'),cloud=button('',()=>show('settings'),'cloud')
const frame=box('frame',rail,area)
panel.append(row(heading,grow(),cloud,glyph('close','关闭终端',()=>show())),frame)
let current,changing=false,ready=false,autoOpen=new URLSearchParams(location.search).get('desk')
async function show(id,selection){
  if(changing)return
  if(!ready){flash('正在连接主机，稍后再试。');return}
  changing=true
  try{
    if(current?.leave&&!await current.leave())return
    current?.dispose?.()
    current=null
    area.replaceChildren()
    if(!modules.has(id)){panel.close();return}
    if(!panel.open)panel.showModal()
    for(const b of rail.children)b.classList.toggle('selected',b.dataset.module===id)
    current=modules.get(id).mount(area,selection)
    area.scrollTop=0
  }finally{changing=false}
}
panel.oncancel=e=>{e.preventDefault();show()}
panel.onclick=e=>{if(e.target===panel){
  const r=panel.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)show()
}}
for(const m of modules.values()){
  const b=button(m.label,()=>show(m.id))
  b.dataset.module=m.id
  b.prepend(icon(m.id))
  rail.append(b)
}
if(launcher){
  launcher.onclick=()=>show('tasks')

}
let clock
function renderHome(){
  PaperUI.rename(item('identity')?.name)
  const name=PaperUI.brand()
  panel.setAttribute('aria-label',name)
  heading.textContent=name
  if(launcher){
    launcher.setAttribute('aria-label',name)
    launcher.title=name+' · 日历、待办、笔记、博士文件台、论文库、资讯与日报'
  }
  const date=today()
  const pending=tasks().filter(x=>!x.done)
  if(launcher){
    launcher.textContent='个人终端'+(pending.length?' '+pending.length:'')
    launcher.classList.toggle('offline',!connected())
  }
  cloud.replaceChildren(icon('cloud'),connected()?state.cloud.message:'主机未连接')
  cloud.classList.toggle('offline',!connected()||!state.cloud.mounted)
  const bg=item('background')
  if(bg?.custom)document.documentElement.style.setProperty('--wallpaper','url("/api/desk/wallpaper?v='+bg.rev+'")')
  else document.documentElement.style.removeProperty('--wallpaper')
  if(!dashboard)return
  dashboard.querySelector('.dashboard')?.remove()
  const hero=box('hero')
  clock??=makeClock(()=>show('calendar'))
  const entries=[...pending,...all('event')].map(x=>({x,day:upcoming(x,date)})).filter(x=>x.day)
    .sort((a,b)=>(a.day+a.x.time).localeCompare(b.day+b.x.time))
  const next=entries.find(({x,day})=>x.kind==='task'||day+'T'+x.time>=state.now.slice(0,16))
  const focus=button('',()=>show(next?'calendar':'tasks',next?.day),'focus')
  if(next)focus.append(sub(next.day<date||next.day===date&&next.x.time<state.now.slice(11,16)?'已到期':'最近安排'),
      el('strong','',(next.day===date?'今天':next.day.slice(5))+' '+next.x.time+'　'+next.x.title))
  else focus.append(sub('今日安排'),el('strong','',pending.length?pending[0].title:'暂无日程，添加待办 ›'))
  hero.append(clock,focus)
  const tools=box('shortcuts')
  for(const mod of modules.values()){
    const b=button('',()=>show(mod.id),'shortcut')
    b.append(icon(mod.id),box('caption',el('strong','',mod.label),sub(mod.id==='settings'&&!connected()?'主机未连接':mod.hint?.()||'')))
    tools.append(b)
  }
  dashboard.append(box('dashboard',hero,tools))
}
async function init(){
  try{
    await load()
    notices()
    watch(ch=>{
      if(!today()){
        if(dashboard&&!dashboard.querySelector('.error'))dashboard.append(el('small','error','正在重连'+PaperUI.brand()+'…'))
        return
      }
      dashboard?.querySelector('.error')?.remove()
      ready=true
      renderHome()
      if(modules.has(autoOpen)){
        const id=autoOpen
        autoOpen=null
        show(id)
      }
    })
    start()
  }catch(e){
    if(dashboard)dashboard.append(sub('日历数据加载失败，请刷新重试。'))
    console.error(e)
  }
}
init()
