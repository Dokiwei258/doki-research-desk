import {pad} from './ui.js'
import {request} from './client.js'
const days=new Map(), reverse=new Map(), byYear=new Map()
const months='正 二 三 四 五 六 七 八 九 十 冬 腊'.split(' ')
export const iso=date=>date.toISOString().slice(0,10)
export const utc=day=>new Date(day+'T00:00:00Z')
export const monthName=m=>(m.leap?'闰':'')+months[m.month-1]+'月'
export const dayName=d=>d===10?'初十':d===20?'二十':d===30?'三十':['初','十','廿'][Math.floor(d/10)]+'一二三四五六七八九'[(d%10)-1]
const key=m=>[m.year,m.month,m.leap,m.day].join('-')
export async function load(){
  const rows=await request('/portal/months.json')
  for(const row of rows){
    let stamp=utc(row.start).getTime()
    const options=[]
    row.lengths.forEach((size,i)=>{
      const m={year:row.year,month:i+1-(row.leap>0&&i+1>=row.leap?1:0),leap:row.leap===i+1}
      options.push({...m,size})
      for(let day=1;day<=size;day++){
        const date=iso(new Date(stamp)),parts={...m,day}
        days.set(date,parts)
        reverse.set(key(parts),date)
        stamp+=86400000
      }
    })
    byYear.set(row.year,options)
  }
}
export const yearMonths=y=>byYear.get(y)||[]
export const toSolar=m=>reverse.get(key(m))
export const lunar=day=>days.get(day)
export const lunarText=day=>{
  const d=lunar(day)
  return d?'农历'+monthName(d)+dayName(d.day):''
}
export const dayText=day=>{
  const d=lunar(day)
  if(!d)return ''
  return d.day===1?monthName(d):dayName(d.day)
}
export const human=day=>{
  const d=utc(day)
  return (d.getUTCMonth()+1)+'月'+d.getUTCDate()+'日　星期'+'日一二三四五六'[d.getUTCDay()]
}
export function matches(item,day){
  if(item.date===day)return true
  if(!item.annual||day<item.date)return false
  if(!item.lunar)return item.date.slice(5)===day.slice(5)
  const d=lunar(day)
  return d&&d.month===item.lunar.month&&d.day===item.lunar.day&&d.leap===item.lunar.leap
}
export function upcoming(item,day){
  if(!item.annual||!item.date||item.date>=day)return item.date
  for(let y=Number(day.slice(0,4))-1;y<=2100;y++){
    const t=item.lunar?toSolar({...item.lunar,year:y}):y+item.date.slice(4)
    if(t&&t>=day&&t<='2100-12-31'&&iso(utc(t))===t)return t
  }
  return ''
}
