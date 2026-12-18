import {box,button,el,row,sub,surface,popup,grow,shortTime} from './ui.js'
import {state,post,item,watch} from './client.js'
import {reportBody,projectNames} from './reports.js'

export function notices(){
  let active=null
  function check(){
    if(active){
      const valid=state.alerts.some(a=>a.key===active.key)
      const updated=item(active.item)?.rev!==active.rev
      if(!valid||updated)active.d.close()
      return
    }
    if(document.hidden||!state.alerts.length||document.querySelector('dialog[open]')||
       surface.querySelector('dialog.sheet[open]'))return
    const alert=state.alerts[0]
    const x=item(alert.item)
    if(!x)return
    const report=x.kind==='report'
    const label=report?'每日总结':(x.kind==='event'?'重点日期':'待办')+(alert.early?' · 提前提醒':' · 到期提醒')
    const d=popup(label,'sheet notice')
    active={d,key:alert.key,item:x.id,rev:x.rev}
    const respond=async later=>{
      await post('respond',{key:alert.key,later})
      d.close()
    }
    const actions=row(grow(),button('知道了',()=>respond(false),'solid'))
    if(!report){
      actions.prepend(button('10 分钟后提醒',()=>respond(true),'soft'))
      if(x.kind==='task')actions.prepend(button('已完成',async()=>{
        await post('save',{...x,done:true})
        d.close()
      }))
    }
    const body=report?reportBody(x):box('stack',el('h3','',x.title),sub(shortTime(alert.due)+'　北京时间'),el('p','reportText',x.body))
    if(report)projectNames().then(()=>body.replaceChildren(...reportBody(x).childNodes)).catch(()=>{})
    d.append(row(el('h2','',label),grow(),sub('待查看 '+state.alerts.length+' 项')),body,actions)
    d.oncancel=e=>{e.preventDefault();actions.querySelector('.solid').click()}
    d.onclose=()=>{d.remove();active=null;setTimeout(check,80)}
    d.showModal()
  }
  watch(check)
  setInterval(check,1800)
}
