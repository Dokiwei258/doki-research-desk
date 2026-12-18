import {el,button,box,row,select,sub,grow,glyph,pad} from './ui.js'
import {all,today,watch} from './client.js'
import {dayText,lunarText,human,utc,iso,lunar,upcoming} from './lunar.js'
import {edit,line,agenda} from './planner.js'

function mount(area,initial){
  let day=initial||today(),view='当天'
  const grid=box('grid7'),panel=box('agenda'),nav=box('row calNav')
  function change(delta){
    const d=utc(day)
    d.setUTCDate(1)
    d.setUTCMonth(d.getUTCMonth()+delta)
    const next=iso(d)
    if(next>'2100-12-31'||next<'1901-02-01')return
    day=lunar(next)?next:'1901-02-19'
    render()
  }
  function render(){
    const y=+day.slice(0,4),m=+day.slice(5,7)
    const ys=select(Array.from({length:200},(_,i)=>[i+1901,i+1901+' 年']),y,'公历年')
    const ms=select(Array.from({length:12},(_,i)=>[i+1,i+1+' 月']),m,'公历月')
    ys.onchange=ms.onchange=()=>change((ys.value-y)*12+(ms.value-m))
    nav.replaceChildren(ys,ms,grow(),glyph('left','上个月',()=>change(-1)),
      button('今天',()=>{day=today();view='当天';render()},'soft'),glyph('right','下个月',()=>change(1)))
    grid.replaceChildren()
    for(const w of '一二三四五六日')grid.append(sub(w))
    const first=new Date(Date.UTC(y,m-1,1))
    const offset=(first.getUTCDay()+6)%7
    for(let i=0;i<42;i++){
      const date=new Date(Date.UTC(y,m-1,1-offset+i))
      const key=iso(date)
      const events=agenda(key)
      const b=button('',()=>{day=key;view='当天';render()},'day'+(date.getUTCMonth()===m-1?'':' muted')+
        (key===today()?' current':'')+(key===day?' chosen':''))
      b.disabled=!lunar(key)||key>'2100-12-31'
      b.setAttribute('aria-label',[key,lunarText(key),events.length+' 项'].join(' '))
      b.append(el('b','',date.getUTCDate()),sub(dayText(key)))
      if(events.some(x=>!x.done))b.append(el('i',events.some(x=>x.kind==='event')?'pink':''))
      grid.append(b)
    }
    const tabs=box('tabs')
    for(const k of ['当天','全部重点日期'])tabs.append(button(k,()=>{view=k;render()},view===k?'on':''))
    const list=box('entries')
    const items=view==='当天'?agenda(day):all('event').sort((a,b)=>(upcoming(a,today())||'z').localeCompare(upcoming(b,today())||'z'))
    for(const x of items)list.append(line(x,view==='当天'?day:null))
    if(!items.length)list.append(el('p','empty',view==='当天'?'当天没有安排':'尚未添加重点日期'))
    panel.replaceChildren(el('h3','',human(day)),sub(day+'　'+lunarText(day)),
      row(button('＋ 重点日期',()=>edit('event',{},day),'solid'),button('＋ 待办',()=>edit('task',{},day),'soft')),tabs,list)
  }
  area.append(box('calendarLayout',box('calendar',nav,grid),panel))
  render()
  return {dispose:watch(ch=>{if(['full','task','event','minute'].some(k=>ch.has(k)))render()})}
}
export default {id:'calendar',label:'日历',mount,hint:()=>agenda(today()).filter(x=>!x.done).length+' 项日程'}
