import {box,button,el,row,sub,sheet} from './ui.js'
import {request} from './client.js'
import {human,lunarText} from './lunar.js'

// One clock node survives incremental dashboard renders. Clients never need direct external access.
export function makeClock(openCalendar){
  const group=box('timeBlock')
  const dateBox=button('',openCalendar,'dateBox'),date=el('h1'),moon=sub('')
  const digits=el('time'),label=sub('北京时间'),clock=button('',details,'bjClock')
  dateBox.append(moon,date)
  clock.append(label,digits)
  group.append(dateBox,clock)
  let epoch=Date.now(),anchor=performance.now(),lastDay='',sample=null,timer,loading=false
  function tick(){
    const local=new Date(epoch+performance.now()-anchor+8*3600000).toISOString()
    const day=local.slice(0,10)
    if(lastDay!==day){
      lastDay=day
      moon.textContent=day.slice(0,4)+' 年　·　'+lunarText(day)
      date.textContent=human(day)
    }
    digits.dateTime=local.slice(0,19)+'+08:00'
    digits.textContent=local.slice(11,19)
  }
  function status(){
    if(!sample)return '暂未连接主机，按设备时间显示北京时间。'
    if(!sample.source)return sample.pending?'正在向公开接口校时，当前按主机时间显示。':'公开接口暂不可用，当前按主机时间显示。'
    return '时间源 '+sample.source+'　'+sample.synced+' 校准'+(sample.stale?' · 暂用上次校时结果':'')
  }
  async function sync(){
    if(loading)return
    loading=true
    clearTimeout(timer)
    const start=performance.now()
    try{
      sample=await request('/api/desk/clock')
      anchor=performance.now()
      epoch=sample.ms+Math.min(1500,(anchor-start)/2)
    }catch{
      sample=null
      epoch=Date.now()
      anchor=performance.now()
    }finally{
      loading=false
      clock.classList.toggle('synced',!!sample?.source&&!sample.stale)
      label.textContent='北京时间'+(sample?.source?(sample.stale?' · 缓存':''):sample?.pending?' · 校时中':sample?' · 主机':' · 设备')
      clock.title=status()
      tick()
      timer=setTimeout(sync,sample?.pending?2000:60000)
    }
  }
  function details(){
    const n=sub(status())
    const refresh=button('更新显示',async()=>{await sync();n.textContent=status()},'soft')
    sheet('北京时间',box('stack',n,sub('UTC+8 · 主机每 10 分钟向公开接口校时，多台设备共享结果。仅用于首页显示，系统时间、截止提醒和自动日报保持原有设置。'),row(refresh)))
  }
  tick()
  sync()
  setInterval(tick,250)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()})
  addEventListener('online',sync)
  addEventListener('pageshow',e=>{if(e.persisted)sync()})
  return group
}
