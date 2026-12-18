import {el,box,button,input,row,field,check,select,sub,flash,sheet,grow,confirmAction} from './ui.js'
import {today,all,item,post,state} from './client.js'
import {lunar,monthName,dayName,yearMonths,toSolar,lunarText,upcoming,matches} from './lunar.js'

const reminders=[[-1,'不提醒'],[0,'到点提醒'],[10,'提前 10 分钟'],[30,'提前 30 分钟'],[60,'提前 1 小时'],
  [1440,'提前 1 天'],[4320,'提前 3 天'],[10080,'提前 1 周']]
export function edit(kind,old={},date){
  const event=kind==='event',label=event?'重点日期':'待办'
  const name=input('text',old.title||'',label+'名称')
  const body=input('textarea',old.body||'','备注（可选）',4000)
  const [starBox,star]=check('标为重要',old.star)
  const [yearBox,annual]=check('每年重复',old.annual)
  const source=old.date||date||(event?today():'')
  const day=input('date',source,'公历日期')
  day.min='1901-02-19'
  day.max='2100-12-31'
  const time=input('time',old.time|| (event?'09:00':'18:00'),'时间')
  const lead=select(reminders,old.date?old.lead:0,'提醒方式')
  const type=select([['solar','公历'],['lunar','农历']],old.lunar?'lunar':'solar','历法')
  const y=input('number','','农历年')
  y.min=1901
  y.max=2100
  let m,d
  const lunarRow=box('grid3'),tip=sub(''),when=row(field('北京时间',time),field('提醒',lead))
  const info=sub(''),solarRow=field(event?'公历日期':'截止日期（可选）',day)
  function change(){
    const alt=event&&type.value==='lunar'
    solarRow.hidden=alt
    lunarRow.hidden=!alt
    if(alt){
      const month=yearMonths(+y.value)[+m.value]
      day.value=month?toSolar({...month,day:+d.value})||'':''
    }
    tip.textContent=day.value?(alt?'公历 '+day.value:lunarText(day.value)):(event?'请检查年份和日期':'未设截止日期')
    when.hidden=!day.value
    info.textContent=(lead.value>0?'提前和到点各提醒一次。':'')+(annual.checked?'仅在该日期存在的年份重复，闰月仅匹配闰月。':'')
  }
  function days(n){
    const month=yearMonths(+y.value)[+m.value]
    const count=month?.size||0
    d=select(Array.from({length:count},(_,i)=>[i+1,dayName(i+1)]),Math.min(n,count),'农历日')
    d.onchange=change
    lunarRow.replaceChildren(field('农历年',y),field('月',m),field('日',d))
    change()
  }
  function months(value){
    const months=yearMonths(+y.value)
    const index=Math.max(0,months.findIndex(x=>x.month===value.month&&x.leap===value.leap))
    m=select(months.map((x,i)=>[i,monthName(x)]),index,'农历月')
    m.onchange=()=>days(+d.value||1)
    days(value.day||1)
  }
  function reset(){
    const v=lunar(day.value)||lunar(today())
    y.value=v.year
    months(v)
  }
  reset()
  type.onchange=reset
  y.onchange=()=>months({month:1,day:1,leap:false})
  day.onchange=time.onchange=lead.onchange=annual.onchange=change
  const submit=button(old.id?'保存修改':'添加'+label,async()=>{
    const parts=event&&type.value==='lunar'?yearMonths(+y.value)[+m.value]:null
    if(event&&!day.value)throw Error('请选择有效日期。')
    if(!day.value&&day.validity.badInput)throw Error('请补全日期。')
    const data={...old,kind,title:name.value,body:body.value,date:day.value,time:time.value,
      lead:+lead.value,star:star.checked,annual:annual.checked,lunar:parts?{...parts,day:+d.value}:null}
    submit.disabled=true
    try{
      await post('save',data)
      dialog.close()
    }catch(e){
      if(e.status===409){
        if(remove)remove.hidden=true
        old={}
        submit.textContent='另存为新'+label
      }
      throw e
    }finally{submit.disabled=false}
  },'solid')
  submit.dataset.save=''
  const remove=old.id?button('删除',()=>confirmAction('删除'+label,'将从所有设备移除这项记录。',async()=>{
    await post('delete',old)
    dialog.close()
  }),'red'):null
  const form=box('stack',name,body,row(starBox,event&&yearBox,grow(),event&&type),solarRow,lunarRow,tip,when,info,
    row(remove,grow(),submit))
  const dialog=sheet((old.id?'编辑':'新建')+label,form)
  name.focus()
  name.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit.click()}
}
export const tasks=()=>all('task').sort((a,b)=>Number(a.done)-Number(b.done)||Number(b.star)-Number(a.star)||
  ((a.date||'z')+a.time).localeCompare((b.date||'z')+b.time))
export const agenda=day=>[...all('event'),...tasks()].filter(x=>matches(x,day)).sort((a,b)=>a.time.localeCompare(b.time))
export function line(x,date){
  const day=date||upcoming(x,today())
  const late=x.kind==='task'&&day&&!x.done&&day+'T'+x.time<state.now
  const label=(x.star?'★　':'')+x.title
  const desc=[late?'已逾期':'',day?day+' '+x.time:(x.annual?'暂无匹配日期':'无截止日期'),
    x.lunar?lunarText(x.date):'',x.annual?'每年':'',x.lead>=0?'提醒已开':''].filter(Boolean).join(' · ')
  const btn=button('',()=>edit(x.kind,x),'text')
  btn.append(el('strong','',label),sub(desc))
  if(x.body)btn.append(el('p','',x.body))
  const tag=x.kind==='task'?button(x.done?'✓':'',async e=>{
    e.currentTarget.disabled=true
    try{await post('save',{...x,done:!x.done})}finally{tag.disabled=false}
  },'round'):el('i','dot')
  if(x.kind==='task')tag.setAttribute('aria-label',(x.done?'重新打开':'完成')+x.title)
  return box('line'+(x.done?' done':'')+(late?' late':''),tag,btn)
}
